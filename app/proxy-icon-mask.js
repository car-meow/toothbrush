/* Proxy HUD icon recolouring -----------------------------------------------
   ChromeOS does not consistently repaint `filter` on SVG images inside the
   proxy toolbar, which left every HUD icon stuck at the artwork's pale grey.
   The fix is to stop filtering: each themed SVG is painted as a CSS mask and
   filled with --proxy-icon-ink, which the shared theme runtime updates on every
   theme or light/dark change. The original <img> stays in the DOM (src, alt and
   any code that swaps it keep working) but is hidden by .proxy-icon-source. */
(function () {
  'use strict';

  var supportsMask = false;
  try {
    var probe = window.CSS && window.CSS.supports;
    supportsMask = !!(probe && (probe('mask-image', 'url("")') || probe('-webkit-mask-image', 'url("")')));
  } catch (error) {
    supportsMask = false;
  }
  // If masks are unavailable, keep the original <img> visible so the existing
  // filter fallback still paints a usable icon instead of a solid rectangle.
  if (!supportsMask) return;

  // Cover the whole proxy rather than a hand-picked list: every SVG image in
  // the chrome and the New Tab surface is themed, including controls added
  // later. Brand favicons and bookmark artwork stay untouched.
  var SELECTOR = [
    '#proxy-chrome img[src*=".svg"]',
    '#proxy-home img[src*=".svg"]',
    '.proxy-fatal-reload img[src*=".svg"]',
    '.proxy-fatal-dismiss img[src*=".svg"]'
  ].join(',');
  var EXCLUDE = [
    '#proxy-chrome .tab-favicon:not(.mono)',
    '#proxy-chrome .bookmark-icon',
    '#proxy-home .bookmark-icon',
    '.nexus-token-badge'
  ].join(',');

  function isSvg(img) {
    return /\.svg(?:[?#]|$)/i.test(img.getAttribute('src') || '');
  }

  // The mask-image declaration lives in app/proxy-chrome.css, so a relative
  // URL in the custom property resolves against /app/ instead of the page.
  // Resolve it here, before it reaches CSS, or every HUD icon 404s off-document.
  function iconUrl(img) {
    var src = img.getAttribute('src') || '';
    try { return new URL(src, document.baseURI).href; } catch (error) { return src; }
  }

  function shouldMask(img) {
    return !!(img && img.tagName === 'IMG' && img.matches(SELECTOR) && !img.matches(EXCLUDE) && isSvg(img));
  }

  function removeMask(img) {
    if (!img) return;
    img.classList.remove('proxy-icon-source');
    if (img.__nexusMask) {
      img.__nexusMask.remove();
      img.__nexusMask = null;
    }
    if (img.__nexusMaskObserver) {
      img.__nexusMaskObserver.disconnect();
      img.__nexusMaskObserver = null;
    }
    delete img.dataset.nexusMasked;
  }

  function updateMask(img) {
    if (!img) return;
    if (!shouldMask(img)) {
      removeMask(img);
      return;
    }
    var mask = img.__nexusMask;
    if (!mask) {
      if (!img.parentNode) return;
      var rect = img.getBoundingClientRect();
      var computed = window.getComputedStyle(img);
      var width = rect.width || parseFloat(computed.width) || img.naturalWidth || img.width || 18;
      var height = rect.height || parseFloat(computed.height) || img.naturalHeight || img.height || 18;
      mask = document.createElement('span');
      mask.className = 'proxy-icon-mask';
      mask.setAttribute('aria-hidden', 'true');
      mask.dataset.nexusMaskFor = img.getAttribute('src') || '';
      mask.style.width = Math.round(width) + 'px';
      mask.style.height = Math.round(height) + 'px';
      img.parentNode.insertBefore(mask, img);
      img.__nexusMask = mask;
      img.dataset.nexusMasked = '1';
      img.classList.add('proxy-icon-source');
    }
    mask.style.setProperty('--proxy-icon-src', 'url("' + iconUrl(img) + '")');
    mask.dataset.nexusMaskFor = img.getAttribute('src') || '';
    mask.style.display = '';
  }

  function refresh(img) {
    if (!img || img.tagName !== 'IMG') return;
    if (!img.matches(SELECTOR)) {
      if (img.__nexusMask) removeMask(img);
      return;
    }
    if (!isSvg(img) || !img.parentNode) {
      if (img.__nexusMask) removeMask(img);
      return;
    }
    updateMask(img);
    if (!img.__nexusMaskObserver && img.parentNode) {
      // Icons whose src changes (bookmark, hide-toolbar, DuckDuckGo badge) keep
      // their mask in sync without needing every caller to know about this file.
      var observer = new MutationObserver(function () { refresh(img); });
      observer.observe(img, { attributes: true, attributeFilter: ['src', 'class'] });
      img.__nexusMaskObserver = observer;
    }
  }

  function scan(root) {
    var scope = root && root.querySelectorAll ? root : document;
    if (scope.matches && scope.matches(SELECTOR)) refresh(scope);
    Array.prototype.forEach.call(scope.querySelectorAll(SELECTOR), refresh);
  }

  function start() {
    var chrome = document.getElementById('proxy-chrome');
    if (!chrome) return;
    // The fatal-error popup is appended to <body>, not to #proxy-chrome, so the
    // scan and the observers have to cover the whole document.
    scan(document);
    var observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i += 1) {
        var mutation = mutations[i];
        if (mutation.type === 'attributes') {
          if (mutation.target && mutation.target.tagName === 'IMG') refresh(mutation.target);
          continue;
        }
        for (var j = 0; j < mutation.addedNodes.length; j += 1) {
          var node = mutation.addedNodes[j];
          if (node && node.nodeType === 1) scan(node);
        }
      }
    });
    observer.observe(chrome, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['src', 'class']
    });
    if (document.body) {
      var bodyObserver = new MutationObserver(function (mutations) {
        for (var i = 0; i < mutations.length; i += 1) {
          var added = mutations[i].addedNodes;
          for (var j = 0; j < added.length; j += 1) {
            var node = added[j];
            if (node && node.nodeType === 1) scan(node);
          }
        }
      });
      bodyObserver.observe(document.body, { subtree: true, childList: true });
    }
    // Widths are copied from the hidden image once; a resize can change the
    // responsive New Tab icon, so remeasure the masks after the layout settles.
    var resizeTimer = 0;
    window.addEventListener('resize', function () {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(function () {
        Array.prototype.forEach.call(document.querySelectorAll('.proxy-icon-mask'), function (mask) {
          var img = mask.nextElementSibling;
          if (!img || !img.__nexusMask) return;
          img.__nexusMask = null;
          mask.remove();
          delete img.dataset.nexusMasked;
          img.classList.remove('proxy-icon-source');
          refresh(img);
        });
        scan(document);
      }, 180);
    }, { passive: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
