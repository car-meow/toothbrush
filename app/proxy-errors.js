/* Busy/error page contract shared by sw.js and prox.html (classic script).
 *
 * One owner for:
 *   - the strings the service worker writes into its busy/error responses
 *   - the matcher the page uses to recognise those responses
 *   - the proxy error inbox (Error.svg + count + dropdown in prox.html)
 *   - the 22s boot guard that dismisses the loading overlay into that inbox
 *     (page only; skipped in the service worker)
 *
 * There is no pop-up toast in the proxy anymore: every message goes to the
 * inbox and stays there until the user dismisses it. The inbox button only
 * exists while it has messages, and flashes until it has been opened.
 *
 * Classic script so the service worker can importScripts() it and the page can
 * load it before any module runs. */ 

(function () {
  'use strict';
  if (self.__nexusProxyErrors) return;

  var BUSY = 'Still connecting';
  var FAILED = 'Could not load that page';
  var INTERNAL = 'Internal Service Worker Error';
  var MAX_MESSAGES = 30;

  var items = [];
  var nextId = 1;
  var seen = false;
  var open = false;
  var wired = false;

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

  // ---- error inbox (page only) -------------------------------------------
  function byId(id) {
    try { return document.getElementById(id); } catch (e) { return null; }
  }

  function setOpen(next) {
    open = !!next;
    if (open) seen = true;
    render();
    if (open) {
      var list = byId('error-inbox-list');
      if (list && list.scrollTo) list.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function makeItem(entry) {
    var wrap = document.createElement('div');
    wrap.className = 'error-item';
    wrap.dataset.errorId = String(entry.id);

    var msg = document.createElement('p');
    msg.className = 'error-msg';
    msg.textContent = entry.text;

    var actions = document.createElement('div');
    actions.className = 'error-actions';

    var dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'error-dismiss';
    dismiss.textContent = 'Dismiss';
    dismiss.addEventListener('click', function () {
      dismissError(entry.id);
    });

    var diag = document.createElement('button');
    diag.type = 'button';
    diag.className = 'error-diag';
    diag.title = 'Open diagnostics';
    diag.setAttribute('aria-label', 'Open diagnostics');
    var icon = document.createElement('img');
    icon.src = 'Assets/Diag.svg';
    icon.alt = '';
    diag.appendChild(icon);
    diag.addEventListener('click', function () {
      try {
        if (typeof window.__nexusDiagShow === 'function') window.__nexusDiagShow(true);
      } catch (e) {}
    });

    actions.append(dismiss, diag);
    wrap.append(msg, actions);
    return wrap;
  }

  function render() {
    var btn = byId('btn-errors');
    var count = byId('errors-count');
    var panel = byId('error-inbox');
    var list = byId('error-inbox-list');
    if (!btn || !count) return;

    var n = items.length;
    btn.hidden = n === 0;
    count.textContent = String(n);
    if (n === 0) {
      open = false;
      seen = false;
    }
    btn.classList.toggle('is-new', n > 0 && !seen);
    btn.setAttribute('aria-expanded', String(open && n > 0));

    if (panel) {
      panel.hidden = !(open && n > 0);
      panel.classList.toggle('is-open', open && n > 0);
    }
    if (btn.hidden) btn.blur();

    if (!list) return;
    // Rebuild only when the message set changed; render() also runs on open.
    var key = items.map(function (m) { return m.id; }).join(',');
    if (list.dataset.key === key) return;
    list.dataset.key = key;
    list.textContent = '';
    for (var i = 0; i < items.length; i++) list.appendChild(makeItem(items[i]));
  }

  function pushError(msg, opts) {
    var text = String(msg || '').trim();
    if (!text) return;
    for (var i = 0; i < items.length; i++) {
      // The same failure can be reported by the watchdog and the load handler;
      // one line in the inbox is enough.
      if (items[i].text === text) return;
    }
    items.push({ id: nextId++, text: text, at: Date.now() });
    if (items.length > MAX_MESSAGES) items.splice(0, items.length - MAX_MESSAGES);
    if (!open) seen = false;
    render();
    try { if (window.__nexusDiagLog) window.__nexusDiagLog('ui', 'error: ' + text); } catch (e) {}
  }

  function dismissError(id) {
    for (var i = 0; i < items.length; i++) {
      if (items[i].id === id) {
        items.splice(i, 1);
        break;
      }
    }
    var list = byId('error-inbox-list');
    if (list) delete list.dataset.key;
    render();
  }

  function wire() {
    if (wired) return;
    var btn = byId('btn-errors');
    var panel = byId('error-inbox');
    if (!btn || !panel) return;
    wired = true;

    btn.addEventListener('click', function () {
      setOpen(!open);
    });

    var close = byId('error-inbox-close');
    if (close) close.addEventListener('click', function () { setOpen(false); });

    document.addEventListener('pointerdown', function (e) {
      if (!open) return;
      var t = e.target;
      if (panel.contains(t) || btn.contains(t)) return;
      setOpen(false);
    }, true);

    document.addEventListener('keydown', function (e) {
      if (!open) return;
      if (e.key === 'Escape') {
        setOpen(false);
        try { btn.focus(); } catch (err) {}
      }
    });

    render();
  }

  // The legacy error surface name. A message always goes to the inbox; there is
  // no separate toast to show or hide.
  function showError(msg, opts) {
    if (msg) pushError(msg, opts);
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
        pushError(msg || 'The proxy did not finish starting.');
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

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire, { once: true });
    else wire();
  }

  self.__nexusProxyErrors = {
    BUSY: BUSY,
    FAILED: FAILED,
    INTERNAL: INTERNAL,
    isErrorPage: isErrorPage,
    message: message,
    showError: showError,
    pushError: pushError,
    dismiss: dismissError,
    hideError: function () {},
    count: function () { return items.length; },
    list: function () { return items.slice(); },
    clear: function () {
      items = [];
      var list = byId('error-inbox-list');
      if (list) delete list.dataset.key;
      render();
    }
  };
})();
