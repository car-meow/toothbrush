/* Busy/error page contract shared by sw.js and prox.html (classic script).
 *
 * One owner for:
 *   - the strings the service worker writes into its busy/error responses
 *   - the matcher the page uses to recognise those responses
 *   - the proxy error inbox (Error.svg + count + dropdown in prox.html)
 *   - the fatal-error bottom popup (page only)
 *   - the 45s boot guard that dismisses the loading overlay into that inbox
 *     (page only; skipped in the service worker)
 *
 * Every message goes to the inbox for the session; the inbox has no
 * per-message dismiss or diagnostics controls. Fatal page-load failures also
 * raise a compact popup at the bottom center; non-fatal post-load findings
 * stay inbox-only. The inbox button only exists while it has messages, and
 * flashes until it has been opened. A dismissed popup suppresses later ones
 * (inbox-only) until Reload; its six-second line dismisses it automatically.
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

    wrap.append(msg);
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

  // ---- fatal popup (page only) -------------------------------------------
  var fatalPopup = null;
  var fatalMain = null;
  var fatalTimer = null;
  var fatalSwitchTimer = null;
  var fatalReplaceTimer = null;
  var fatalCountdownTimer = null;
  var fatalText = '';
  // Once a fatal has been dismissed (X or the six-second line), new fatals go
  // only to the inbox until a Reload restores normal popup behavior.
  var fatalSuppressed = false;
  // Which proxy tab produced the visible fatal. Reload must target that tab,
  // not whichever tab happens to be active when the button is clicked.
  var fatalTabId = null;

  function fatalSentence(msg) {
    var text = String(msg || '').trim();
    if (!text) return '';
    if (!/[.!?]$/.test(text)) text += '.';
    return 'Oops! ' + text + " Reload to try again.";
  }

  function ensureFatalPopup() {
    if (fatalPopup || typeof document === 'undefined' || !document.body) return fatalPopup;
    var el = document.createElement('div');
    el.className = 'proxy-fatal-popup';
    el.setAttribute('role', 'alertdialog');
    el.setAttribute('aria-live', 'assertive');
    el.setAttribute('aria-label', 'Page load error');

    var body = document.createElement('div');
    body.className = 'proxy-fatal-body';
    var copy = document.createElement('div');
    copy.className = 'proxy-fatal-copy';
    fatalMain = document.createElement('p');
    fatalMain.className = 'proxy-fatal-main';
    var hint = document.createElement('p');
    hint.className = 'proxy-fatal-hint';
    hint.textContent = "If everything's fine, dismiss this message. Otherwise, click 'Reload'.";
    copy.append(fatalMain, hint);

    var actions = document.createElement('div');
    actions.className = 'proxy-fatal-actions';
    var dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'proxy-fatal-dismiss';
    dismiss.textContent = '×';
    dismiss.title = 'Dismiss';
    dismiss.setAttribute('aria-label', 'Dismiss this message');
    dismiss.addEventListener('click', function () { hideFatalPopup('dismiss'); });
    var reload = document.createElement('button');
    reload.type = 'button';
    reload.className = 'proxy-fatal-reload';
    reload.title = 'Reload';
    reload.setAttribute('aria-label', 'Reload');
    var reloadIcon = document.createElement('img');
    reloadIcon.src = 'Assets/Reload.svg';
    reloadIcon.alt = '';
    reload.appendChild(reloadIcon);
    reload.addEventListener('click', function () { hideFatalPopup('reload'); });
    actions.append(dismiss, reload);
    body.append(copy, actions);
    var progress = document.createElement('span');
    progress.className = 'proxy-fatal-progress';
    progress.setAttribute('aria-hidden', 'true');
    el.append(body, progress);
    document.body.appendChild(el);
    fatalPopup = el;
    return el;
  }

  function clearFatalCountdown() {
    if (fatalCountdownTimer) {
      clearTimeout(fatalCountdownTimer);
      fatalCountdownTimer = null;
    }
  }

  // The line is a six-second countdown; when it empties, use the same dismiss
  // path as the X, including suppression of later popups until Reload.
  function startFatalCountdown() {
    clearFatalCountdown();
    if (fatalSuppressed) return;
    fatalCountdownTimer = setTimeout(function () {
      fatalCountdownTimer = null;
      hideFatalPopup('dismiss');
    }, 6000);
  }

  function hideFatalPopup(mode) {
    if (!fatalPopup) return;
    if (fatalTimer) { clearTimeout(fatalTimer); fatalTimer = null; }
    if (fatalSwitchTimer) { clearTimeout(fatalSwitchTimer); fatalSwitchTimer = null; }
    if (fatalReplaceTimer) { clearTimeout(fatalReplaceTimer); fatalReplaceTimer = null; }
    clearFatalCountdown();
    // X and the line dismiss suppress future popups; Reload restores them.
    fatalSuppressed = mode !== 'reload';
    fatalPopup.classList.remove('is-on', 'is-switching', 'is-replacing');
    fatalPopup.classList.add(mode === 'reload' ? 'is-reloading' : 'is-dismissing');
    var wait = mode === 'reload' ? 280 : 430;
    fatalTimer = setTimeout(function () {
      fatalTimer = null;
      fatalPopup.classList.remove('is-dismissing', 'is-reloading');
      if (mode === 'reload') {
        try {
          if (typeof window.__nexusProxyFatalReload === 'function') {
            window.__nexusProxyFatalReload(fatalTabId);
            return;
          }
        } catch (e) {}
        try { window.location.reload(); } catch (e) {}
      }
    }, wait);
  }

  function showFatalPopup(msg, tabId) {
    if (typeof document === 'undefined' || !msg || fatalSuppressed) return;
    var el = ensureFatalPopup();
    if (!el) return;
    var sentence = fatalSentence(msg);
    var nextTabId = tabId != null ? tabId : null;
    var active = el.classList.contains('is-on') || el.classList.contains('is-switching');
    if (active && fatalText === sentence) {
      // The same wording can come from another tab; keep the newest target.
      fatalTabId = nextTabId;
      return;
    }
    fatalText = sentence;
    fatalTabId = nextTabId;
    if (fatalTimer) { clearTimeout(fatalTimer); fatalTimer = null; }
    if (fatalSwitchTimer) { clearTimeout(fatalSwitchTimer); fatalSwitchTimer = null; }
    if (fatalReplaceTimer) { clearTimeout(fatalReplaceTimer); fatalReplaceTimer = null; }
    clearFatalCountdown();
    el.classList.remove('is-dismissing', 'is-reloading', 'is-replacing');

    if (active) {
      // Replace a visible fatal: the old card leaves quickly, then the new
      // text slides in from the bottom at a shorter, matching speed.
      el.classList.remove('is-on');
      el.classList.add('is-switching');
      fatalSwitchTimer = setTimeout(function () {
        fatalSwitchTimer = null;
        if (!fatalMain) return;
        fatalMain.textContent = sentence;
        el.classList.remove('is-switching');
        el.classList.add('is-replacing');
        void el.offsetWidth;
        el.classList.add('is-on');
        fatalReplaceTimer = setTimeout(function () {
          fatalReplaceTimer = null;
          el.classList.remove('is-replacing');
        }, 260);
        startFatalCountdown();
      }, 170);
      return;
    }

    if (fatalMain) fatalMain.textContent = sentence;
    el.classList.remove('is-switching', 'is-replacing');
    void el.offsetWidth;
    el.classList.add('is-on');
    startFatalCountdown();
  }

  function pushError(msg, opts) {
    var text = String(msg || '').trim();
    if (!text) return;
    if (opts && opts.fatal) showFatalPopup(text, opts.tabId);
    for (var i = 0; i < items.length; i++) {
      // The same failure can be reported by the watchdog and the load handler;
      // one line in the inbox is enough. The fatal popup is replaced above even
      // when the inbox already has that line.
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

  // The legacy error surface name. Every message goes to the inbox; fatal
  // load failures also use the bottom popup through opts.fatal.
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
        pushError(msg || 'The proxy did not finish starting.', { fatal: true });
      }
    };
    window.__nexusBootGuard = guard;

    try {
      var params = new URLSearchParams(location.search);
      if (params.has('url') || params.has('q')) {
        timer = setTimeout(function () {
          var overlay = document.getElementById('page-fade-overlay');
          if (overlay && overlay.classList.contains('is-loading')) {
            guard.fail('The proxy did not finish starting in 90 seconds.');
          }
        }, 90000);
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
