/* Shared themed SVG icon masks ------------------------------------------------
   `filter: brightness(0) invert(...)` can only produce black or white, and
   ChromeOS sometimes refuses to repaint those filters on SVG <img> elements at
   all. A CSS mask is painted through the normal background path, so it follows
   the surrounding button text colour, including on Chromebooks.

   The original <img> is kept in the DOM for src swaps, alt text and existing
   code. It is hidden only after a mask has been inserted. If masks are
   unsupported, nothing is hidden and the existing filter fallback stays in
   place. Brand images, posters, favicons, game icons and the proxy (which has
   its own mask runtime) are excluded.
--------------------------------------------------------------------------- */
(function (global) {
    'use strict';

    var SELECTOR = [
        'button img',
        '[role="button"] img',
        '.material-nav-btn img',
        '.home-btn img',
        '.app-action-btn img',
        '.sidebar-new-chat-btn img',
        '.backup-modal-btn img',
        '.settings-mode-switch .mode-switch-btn img',
        '.nexus-updates-tab img',
        '.modal-box h2 img',
        '.setting-row img',
        '.drag-handle-zone img',
        '.msg-action-btn img',
        '.saves-item-delete-toggle img'
    ].join(',');

    var EXCLUDE = [
        '#proxy-chrome img',
        '#proxy-home img',
        '.bookmark-icon',
        '.tab-favicon:not(.mono)',
        '.poster-img',
        'img.game-icon',
        '.media-card img',
        '.chat-image-preview-thumb',
        '.nexus-token-badge',
        'img[src*="report.svg"]',
        'img[src*="loadingRoll"]',
        'img[src*="yesAdded"]',
        'img[src*="notAdded"]',
        '.nexus-loot img',
        '.nexus-loot-summary-row img',
        '.nexus-loot-reward img'
    ].join(',');

    var supportsMask = false;
    try {
        var probe = global.CSS && global.CSS.supports;
        supportsMask = !!(probe && (probe('mask-image', 'url("")') || probe('-webkit-mask-image', 'url("")')));
    } catch (error) {
        supportsMask = false;
    }
    if (!supportsMask) return;

    function isSvg(img) {
        return /\.svg(?:[?#]|$)/i.test(img.getAttribute('src') || '');
    }

    function isProxy(img) {
        return !!(img.closest && img.closest('#proxy-chrome, #proxy-home'));
    }

    function shouldMask(img) {
        if (!img || img.tagName !== 'IMG' || !img.parentNode) return false;
        if (isProxy(img)) return false;
        if (img.matches(EXCLUDE)) return false;
        if (!img.matches(SELECTOR) || !isSvg(img)) return false;
        return true;
    }

    function iconUrl(img) {
        try {
            return new URL(img.getAttribute('src') || '', document.baseURI).href;
        } catch (error) {
            return img.getAttribute('src') || '';
        }
    }

    function removeMask(img) {
        if (!img) return;
        img.classList.remove('nexus-icon-source');
        if (img.__nexusIconMask) {
            img.__nexusIconMask.remove();
            img.__nexusIconMask = null;
        }
        if (img.__nexusIconObserver) {
            img.__nexusIconObserver.disconnect();
            img.__nexusIconObserver = null;
        }
        delete img.dataset.nexusIconMasked;
    }

    function sizeMask(img, mask) {
        var rect = img.getBoundingClientRect();
        var computed = global.getComputedStyle(img);
        // Hidden panels report a 0 x 0 box. Their CSS width/height or intrinsic
        // SVG size still gives the replacement a usable size for the moment the
        // panel is revealed. A load or resize event refreshes it again.
        var width = rect.width || parseFloat(computed.width) || img.naturalWidth || img.width || 18;
        var height = rect.height || parseFloat(computed.height) || img.naturalHeight || img.height || 18;
        mask.style.width = Math.round(width) + 'px';
        mask.style.height = Math.round(height) + 'px';
        // Spacing on the original image is part of the layout (for example the
        // gap after a modal heading icon); keep it on the replacement too.
        mask.style.margin = computed.margin;
        mask.style.verticalAlign = computed.verticalAlign;
    }

    function refresh(img) {
        if (!img || img.tagName !== 'IMG') return;
        if (!shouldMask(img)) {
            removeMask(img);
            return;
        }

        var mask = img.__nexusIconMask;
        if (!mask) {
            mask = document.createElement('span');
            mask.className = 'nexus-icon-mask';
            mask.dataset.nexusIconFor = img.getAttribute('src') || '';
            if (img.alt) {
                mask.setAttribute('role', 'img');
                mask.setAttribute('aria-label', img.alt);
            } else {
                mask.setAttribute('aria-hidden', 'true');
            }
            img.parentNode.insertBefore(mask, img);
            img.__nexusIconMask = mask;
            img.dataset.nexusIconMasked = '1';
            img.classList.add('nexus-icon-source');
        }

        sizeMask(img, mask);
        mask.style.setProperty('--nexus-icon-src', 'url("' + iconUrl(img) + '")');
        mask.dataset.nexusIconFor = img.getAttribute('src') || '';
        mask.style.display = '';
    }

    function watch(img) {
        if (!img || img.__nexusIconObserver) return;
        img.addEventListener('error', function () { removeMask(img); }, { once: true });
        // A lazy/hidden icon reports no layout box until it decodes; refresh its
        // size once the file arrives so the mask is not left at the fallback.
        img.addEventListener('load', function () { refresh(img); });
        // Icons whose source changes (bookmark/toolbar/custom app icons) keep
        // their mask URL in sync without page-specific code.
        var observer = new MutationObserver(function () { refresh(img); });
        observer.observe(img, { attributes: true, attributeFilter: ['src'] });
        img.__nexusIconObserver = observer;
    }

    function scan(root) {
        var scope = root && root.querySelectorAll ? root : document;
        if (scope.matches && scope.matches(SELECTOR)) {
            watch(scope);
            refresh(scope);
        }
        Array.prototype.forEach.call(scope.querySelectorAll(SELECTOR), function (img) {
            watch(img);
            refresh(img);
        });
    }

    function remeasure() {
        Array.prototype.forEach.call(document.querySelectorAll('.nexus-icon-mask'), function (mask) {
            var img = mask.nextElementSibling;
            if (!img || !img.__nexusIconMask) return;
            img.__nexusIconMask = null;
            mask.remove();
            img.classList.remove('nexus-icon-source');
            delete img.dataset.nexusIconMasked;
            refresh(img);
        });
    }

    function start() {
        scan(document);
        if (!document.body) return;
        var observer = new MutationObserver(function (mutations) {
            for (var i = 0; i < mutations.length; i += 1) {
                var mutation = mutations[i];
                for (var j = 0; j < mutation.addedNodes.length; j += 1) {
                    var node = mutation.addedNodes[j];
                    if (node && node.nodeType === 1) scan(node);
                }
            }
        });
        // Only child changes: observing class mutations here would feed our
        // own `nexus-icon-source` class change back into refresh and could
        // spin on hidden images that have not finished loading yet. Source
        // swaps are watched per image instead.
        observer.observe(document.body, { subtree: true, childList: true });
        var resizeTimer = 0;
        global.addEventListener('resize', function () {
            global.clearTimeout(resizeTimer);
            resizeTimer = global.setTimeout(remeasure, 180);
        }, { passive: true });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();

    global.NexusIcons = {
        refresh: refresh,
        scan: scan,
        supportsMask: supportsMask
    };
})(window);
