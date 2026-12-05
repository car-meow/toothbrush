/* Nexus proxy diagnostics panel (TEMPORARY) ---------------------------------
   Classic script on purpose: it stays useful when app/proxy-engine.mjs (or any
   module) fails to load, so the panel can still report what happened.

   Temporary surface only: the panel. The error toast and the boot guard are
   permanent and live in app/proxy-errors.js.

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
    // One inspector pass per refresh: innerText, media rects and hit-testing
    // are not free on a low-end device.
    function frameSnapshot() {
      try {
        var t = document.querySelector('.proxy-frame.active');
        if (!t) return { info: 'no active frame', paint: null };
        var I = window.__nexusInspectFrame;
        if (!I) return { info: 'inspector missing', paint: null };
        var i = I(t);
        if (!i.readable) return { info: i.error || 'frame unreadable', paint: null };
        return {
          info: i.ready + ' | ' + (i.title || '(no title)') + ' | text ' + i.text +
            ' | media ' + i.media + ' | ' + (i.blank ? 'BLANK' : 'content') +
            ' | ' + (i.href || '').slice(0, 90),
          paint: { paint: i.paint, doc: i.doc, hit: i.hit, frameCovers: i.frameCovers }
        };
      } catch (e) {
        return { info: 'frame unreadable: ' + e.message, paint: null };
      }
    }
    function fmtPaint(p) {
      if (!p) return 'none';
      if (p.error) return p.error;
      var a = p.paint || {};
      var d = p.doc || {};
      var h = d.html || {};
      var b = d.body || {};
      return (a.rect || '?') + ' | ' + (a.display || '?') + '/' + (a.visibility || '?') + '/' + (a.opacity || '?') +
        ' | top ' + (a.top || '?') + ' | hiddenBy ' + (a.hiddenBy || 'none') +
        ' | html ' + (h.display || '?') + '/' + (h.visibility || '?') + '/' + (h.opacity || '?') +
        ' | body ' + (b.display || '?') + '/' + (b.visibility || '?') + '/' + (b.opacity || '?') +
        ' | hit ' + (p.hit || '?') +
        ' | covers ' + (a.covers && a.covers.length ? a.covers.map(function (c) { return c.el; }).join(',') : 'none') +
        ' | frame covers ' + (p.frameCovers && p.frameCovers.length ? p.frameCovers.map(function (c) { return c.el; }).join(',') : 'none');
    }
    function visibilitySnapshot() {
      var v = window.__nexusProxyVisibility;
      try { return v && v.getState ? v.getState() : null; } catch (e) { return null; }
    }
    function fmtVisibility(v) {
      if (!v) return 'guard unavailable';
      var out = (v.status || '?') +
        ' | tab ' + (v.activeTabId == null ? '-' : v.activeTabId) +
        ' | visible ' + (v.visible === null ? '?' : (v.visible ? 'yes' : 'no')) +
        ' | checks ' + (v.checks || 0) +
        ' | restores ' + (v.repairs || 0) +
        ' | fails ' + (v.failures || 0);
      if (v.lastRepair) out += ' | last restore ' + ago(v.lastRepair) + ' (' + (v.lastRepairReason || '?') + ')';
      return out;
    }
    function snapshot() {
      var p = window.__nexusProxy;
      var fs = frameSnapshot();
      return {
        url: location.href,
        ua: navigator.userAgent,
        mode: p && p.mode || 'unknown',
        sw: swState(),
        wisp: p && p.wispUrl || 'none',
        health: p && p.lastHealth
          ? (p.lastHealth.ok ? 'ok' : 'FAILED') + ' ' + ago(p.lastHealth.at) + (p.lastHealth.ms ? ' (' + p.lastHealth.ms + 'ms)' : '')
          : 'not checked',
        frame: fs.info,
        paint: fs.paint,
        visibility: visibilitySnapshot(),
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
        'paint   ' + fmtPaint(s.paint),
        'vis     ' + fmtVisibility(s.visibility),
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
    // The readout is only refreshed while the panel is open: an always-on
    // interval builds a full frame snapshot (innerText, rects, hit-testing)
    // every 1.5s even when nobody is looking.
    var renderTimer = null;
    function show(on) {
      panel.hidden = !on;
      btn.setAttribute('aria-pressed', String(!!on));
      try { localStorage.setItem('nexus-proxy-diag', on ? '1' : '0'); } catch (e) {}
      if (on) {
        render();
        log('diag', 'panel opened');
        if (!renderTimer) renderTimer = setInterval(render, 1500);
      } else if (renderTimer) {
        clearInterval(renderTimer);
        renderTimer = null;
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

    // Service-worker events ("local asset stalled, using CDN", ...) land here.
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', function (e) {
        var d = e.data;
        if (d && d.type === 'nexus-diag') log(d.kind || 'sw', d.msg || '', d.extra || undefined);
      });
    }

    try {
      if (new URLSearchParams(location.search).has('diag') || localStorage.getItem('nexus-proxy-diag') === '1') show(true);
    } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initPanel, { once: true });
  else initPanel();
})();
