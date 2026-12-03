/* Busy/error page contract shared by sw.js and prox.html (classic script).
 *
 * One owner for:
 *   - the strings the service worker writes into its busy/error responses
 *   - the matcher the page uses to recognise those responses
 *   - the single error toast surface (.nexus-toast in prox.html)
 *   - the 22s boot guard that dismisses the loading overlay into that toast
 *     (page only; skipped in the service worker)
 *
 * Classic script so the service worker can importScripts() it and the page can
 * load it before any module runs. */

(function () {
  'use strict';
  if (self.__nexusProxyErrors) return;

  var BUSY = 'Still connecting';
  var FAILED = 'Could not load that page';
  var INTERNAL = 'Internal Service Worker Error';

  function startsWith(text, needle) {
    return String(text || '').slice(0, needle.length).toLowerCase() === needle.toLowerCase();
  }

  // The busy page appends its inline retry script to body.textContent, so the
  // reliable signature is a short body that starts with one of these markers.
  function isErrorPage(text, title) {
    var body = String(text || '');
    if (body.length > 0 && body.length < 900 &&
        (startsWith(body, BUSY) || startsWith(body, FAILED) || startsWith(body, INTERNAL))) {
      return true;
    }
    return startsWith(title, INTERNAL);
  }

  // Human message for a matched error page, or '' when it is not one.
  function message(text, title) {
    var body = String(text || '');
    if (startsWith(body, BUSY)) return 'The proxy service worker is still connecting. Try again in a moment.';
    if (startsWith(body, FAILED)) return 'The proxy could not load that page.';
    if (startsWith(body, INTERNAL) || startsWith(title, INTERNAL)) return 'The proxy service worker hit an internal error.';
    return '';
  }

  // The single error surface. Safe to call before the module loads: it only
  // touches the toast markup that is already in the document.
  function showError(msg, opts) {
    var el = document.getElementById('proxy-error');
    if (!el) return;
    var text = document.getElementById('proxy-error-text');
    if (text) text.textContent = msg || '';
    else el.textContent = msg || '';
    el.classList.toggle('on', !!msg);
    el.setAttribute('aria-hidden', String(!msg));
    var retry = document.getElementById('proxy-error-retry');
    if (retry) retry.hidden = !(opts && opts.retry);
  }

  // Boot guard (page only): the loading overlay is only removed from inside the
  // ES module, so a stalled boot would otherwise leave a black screen. It lives
  // here rather than in the temporary diagnostics because it is part of the
  // permanent error surface. Skipped in the service worker, which has no DOM.
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    var timer = null;
    var guard = {
      done: function () {
        if (timer) { clearTimeout(timer); timer = null; }
      },
      dismiss: function () {
        if (timer) { clearTimeout(timer); timer = null; }
        var overlay = document.getElementById('page-fade-overlay');
        if (!overlay) return;
        overlay.dataset.dismissed = '1';
        overlay.classList.remove('is-loading', 'fade-out');
        overlay.style.display = 'none';
      },
      fail: function (msg) {
        try { if (window.__nexusDiagLog) window.__nexusDiagLog('boot', 'boot guard fired: ' + (msg || '')); } catch (e) {}
        guard.dismiss();
        showError(msg || 'The proxy did not finish starting.', { retry: true });
      }
    };
    window.__nexusBootGuard = guard;

    try {
      var params = new URLSearchParams(location.search);
      if (params.has('url') || params.has('q')) {
        timer = setTimeout(function () {
          var overlay = document.getElementById('page-fade-overlay');
          if (overlay && overlay.classList.contains('is-loading')) {
            guard.fail('The proxy did not finish starting in 22 seconds.');
          }
        }, 22000);
      }
    } catch (e) {}
  }

  self.__nexusProxyErrors = {
    BUSY: BUSY,
    FAILED: FAILED,
    INTERNAL: INTERNAL,
    isErrorPage: isErrorPage,
    message: message,
    showError: showError,
    hideError: function () { showError(''); }
  };
})();
