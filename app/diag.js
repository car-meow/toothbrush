/* Nexus proxy diagnostics + boot guard (TEMPORARY) --------------------------
   Classic script on purpose: it has to keep working when app/proxy-engine.mjs
   (or any module) fails to load, which is one of the ways prox.html ends up as
   a black screen.

   Temporary surface only: the panel and the 22s boot guard. The error toast
   itself is permanent and lives in app/proxy-errors.js.

   Remove by deleting this file, app/diag.css, their two tags in prox.html and
   the TEMPORARY markup blocks. */

(function () {
  'use strict';
  if (window.__nexusDiagLoaded) return;
  window.__nexusDiagLoaded = true;

  // ---- event bus -----------------------------------------------------------
  window.__nexusDiagEvents = window.__nexusDiagEvents || [];
  function log(kind, msg, extra) {
    try {
      var list = window.__nexusDiagEvents;
      list.push({ t: Date.now(), kind: kind, msg: String(msg), extra: extra || undefined });
      if (list.length > 250) list.splice(0, list.length - 250);
    } catch (e) {}
  }
  window.__nexusDiagLog = log;

  // ---- capture slow and failed requests ------------------------------------
  // A TLS-inspecting filter stalls requests instead of failing them, so record
  // duration as well as errors: a slow entry names the request that is stuck.
  try {
    if (window.PerformanceObserver) {
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (e) {
          if (e.duration > 2500) log('slow', e.name + ' ' + Math.round(e.duration) + 'ms', { bytes: e.transferSize || 0 });
        });
      }).observe({ type: 'resource', buffered: true });
    }
  } catch (e) {}
  window.addEventListener('error', function (e) {
    log('error', e.message || 'script error', { src: e.filename || '', line: e.lineno || 0 });
  });
  // Capture phase catches <script>/<link>/<img> load failures that never reach
  // window.onerror.
  document.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t !== window && (t.src || t.href)) {
      log('resource', 'failed ' + String(t.tagName || 'element').toLowerCase() + ' ' + (t.src || t.href));
    }
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    log('reject', (e.reason && (e.reason.message || e.reason)) || 'unhandled rejection');
  });

  // ---- boot guard ----------------------------------------------------------
  // The overlay is only removed from inside the ES module, so a stalled boot
  // would otherwise leave a black screen. On timeout: drop the overlay and use
  // the single error toast.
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
      log('boot', 'boot guard fired: ' + (msg || ''));
      guard.dismiss();
      var E = window.__nexusProxyErrors;
      if (E && E.showError) E.showError(msg || 'The proxy did not finish starting.', { retry: true });
    }
  };
  window.__nexusBootGuard = guard;

  var params = new URLSearchParams(location.search);
  if (params.has('url') || params.has('q')) {
    timer = setTimeout(function () {
      var overlay = document.getElementById('page-fade-overlay');
      if (overlay && overlay.classList.contains('is-loading')) {
        guard.fail('The proxy did not finish starting in 22 seconds.');
      }
    }, 22000);
  }

  // ---- diagnostics panel ---------------------------------------------------
  function initPanel() {
    var panel = document.getElementById('nexus-diag');
    var body = document.getElementById('diag-body');
    var btn = document.getElementById('btn-diag');
    if (!panel || !body || !btn) return;

    function swState() {
      if (!('serviceWorker' in navigator)) return 'unsupported';
      var c = navigator.serviceWorker.controller;
      return c ? 'controlled (' + String(c.scriptURL || '').split('/').pop() + ')' : 'NOT controlled';
    }
    function ago(ts) {
      var d = Date.now() - ts;
      return d < 1000 ? 'now' : (d < 60000 ? Math.round(d / 1000) + 's' : Math.round(d / 60000) + 'm');
    }
    function frameInfo() {
      try {
        var t = document.querySelector('.proxy-frame.active');
        if (!t) return 'no active frame';
        var doc = t.contentDocument;
        // textContent, not innerText: this runs on a timer and innerText forces
        // layout inside the proxied document.
        var text = doc && doc.body ? (doc.body.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90) : '';
        return (doc && doc.readyState || '?') + ' | ' + (doc && doc.title || '') + ' | ' + (text || '(empty)');
      } catch (e) {
        return 'frame unreadable: ' + e.message;
      }
    }
    function snapshot() {
      var p = window.__nexusProxy;
      return {
        url: location.href,
        ua: navigator.userAgent,
        mode: p && p.mode || 'unknown',
        sw: swState(),
        wisp: p && p.wispUrl || 'none',
        health: p && p.lastHealth
          ? (p.lastHealth.ok ? 'ok' : 'FAILED') + ' ' + ago(p.lastHealth.at) + (p.lastHealth.ms ? ' (' + p.lastHealth.ms + 'ms)' : '')
          : 'not checked',
        frame: frameInfo(),
        online: navigator.onLine,
        visible: document.visibilityState,
        events: (window.__nexusDiagEvents || []).slice(-45)
      };
    }
    function readout() {
      var s = snapshot();
      var lines = [
        'url     ' + s.url,
        'mode    ' + s.mode,
        'sw      ' + s.sw,
        'wisp    ' + s.wisp,
        'health  ' + s.health,
        'frame   ' + s.frame,
        'online  ' + s.online + ' | ' + s.visible,
        '',
        '-- events (newest last) --'
      ];
      s.events.forEach(function (e) {
        lines.push('[' + ago(e.t) + '] ' + e.kind + ': ' + e.msg + (e.extra ? ' ' + JSON.stringify(e.extra) : ''));
      });
      return lines.join('\n');
    }
    function copyReport() {
      var text = JSON.stringify(snapshot(), null, 2);
      var fallback = function () {
        try {
          var ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        } catch (e) {}
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(fallback);
      else fallback();
    }
    function render() {
      if (!panel.hidden) body.textContent = readout();
    }
    function show(on) {
      panel.hidden = !on;
      btn.setAttribute('aria-pressed', String(!!on));
      try { localStorage.setItem('nexus-proxy-diag', on ? '1' : '0'); } catch (e) {}
      if (on) {
        render();
        log('diag', 'panel opened');
      }
    }
    window.__nexusDiagShow = show;

    btn.addEventListener('click', function () { show(panel.hidden); });
    document.getElementById('diag-close').addEventListener('click', function () { show(false); });
    document.getElementById('diag-copy').addEventListener('click', function () {
      copyReport();
      var el = document.getElementById('diag-copy');
      el.textContent = 'Copied';
      setTimeout(function () { el.textContent = 'Copy'; }, 1200);
    });

    var retry = document.getElementById('proxy-error-retry');
    if (retry) {
      retry.addEventListener('click', function () {
        if (typeof window.__nexusRetry === 'function') window.__nexusRetry();
        else location.reload();
      });
    }
    var errorDiag = document.getElementById('proxy-error-diag');
    if (errorDiag) errorDiag.addEventListener('click', function () { show(true); });

    // Service-worker events ("local asset stalled, using CDN", ...) land here.
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', function (e) {
        var d = e.data;
        if (d && d.type === 'nexus-diag') log(d.kind || 'sw', d.msg || '', d.extra || undefined);
      });
    }

    setInterval(render, 1500);
    try {
      if (new URLSearchParams(location.search).has('diag') || localStorage.getItem('nexus-proxy-diag') === '1') show(true);
    } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initPanel, { once: true });
  else initPanel();
})();
