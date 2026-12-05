// Frame inspector: "load fired" and "readyState complete" do not mean the page
// painted anything. This is the one place that answers both questions, shared
// by the load handler, the watchdog and the diagnostics panel.
(function () {
  if (window.__nexusInspectFrame) return;

  var FIX_STYLE_ID = '__nexus_force_visible';

  function styleOf(win, el) {
    try {
      var s = win.getComputedStyle(el);
      return {
        display: s.display,
        visibility: s.visibility,
        opacity: s.opacity,
        filter: s.filter,
        contentVisibility: s.contentVisibility || '',
        position: s.position,
        backgroundColor: s.backgroundColor,
        backgroundImage: s.backgroundImage,
        backdropFilter: s.backdropFilter,
        pointerEvents: s.pointerEvents,
        zIndex: s.zIndex,
        color: s.color,
        fontSize: s.fontSize,
        clipPath: s.clipPath,
        transform: s.transform
      };
    } catch (e) {
      return null;
    }
  }

  function hiddenStyle(s) {
    if (!s) return false;
    if (s.display === 'none') return true;
    if (s.visibility === 'hidden' || s.visibility === 'collapse') return true;
    if (parseFloat(s.opacity) === 0) return true;
    if (s.filter && /opacity\(\s*0(?:\.0+)?\s*\)/.test(s.filter)) return true;
    if (s.contentVisibility === 'hidden') return true;
    return false;
  }

  function visibleText(doc) {
    try {
      // innerText, not textContent: it skips text that is not rendered, which
      // is exactly the difference between "has HTML" and "shows something".
      return doc.body ? String(doc.body.innerText || '').replace(/\s+/g, ' ').trim() : '';
    } catch (e) {
      return '';
    }
  }

  function countMedia(doc) {
    var n = 0;
    var list;
    try {
      list = doc.querySelectorAll('img,canvas,video,svg,iframe,object,embed,picture');
    } catch (e) {
      return 0;
    }
    for (var i = 0; i < list.length && i < 600; i++) {
      try {
        var r = list[i].getBoundingClientRect();
        if (r.width > 8 && r.height > 8) {
          n++;
          // One painted image/canvas is already content; no need to measure
          // the rest of a media-heavy page on every diagnostics refresh.
          if (n > 3) break;
        }
      } catch (e) {}
    }
    return n;
  }

  // A transform can hide an element without touching display/visibility.
  // Parse the matrix instead of pattern-matching a leading zero: a normal
  // rotation has a value like 0.707 and must not be treated as hidden.
  function transformHidden(s) {
    var value = s && s.transform;
    if (!value || value === 'none') return false;
    var m = /matrix\(([^)]+)\)/.exec(value);
    if (!m) return false;
    var v = m[1].split(',').map(function (part) { return parseFloat(part); });
    if (v.length < 4 || v.some(function (part) { return isNaN(part); })) return false;
    // No horizontal basis means scaleX(0); no vertical basis means scaleY(0).
    return (Math.abs(v[0]) < 0.001 && Math.abs(v[1]) < 0.001) ||
      (Math.abs(v[2]) < 0.001 && Math.abs(v[3]) < 0.001);
  }

  // Geometry-only hiding matters for an iframe and its ancestors. A parent's
  // transparent text colour or zero font size does not hide an iframe, so do
  // not use the text checks there.
  function geometricInvisible(s) {
    if (!s) return false;
    if (transformHidden(s)) return true;
    if (s.clipPath && /inset\(\s*100%/.test(s.clipPath)) return true;
    if (s.clipPath && /(?:circle|ellipse)\(\s*0(?:\.0+)?(?:px|%|,)/.test(s.clipPath)) return true;
    return false;
  }

  // Text can be present in innerText but painted invisibly (transparent
  // color, zero font size, or a fully clipped/scaled-away paint box).
  function textInvisible(s) {
    if (!s) return false;
    var c = /rgba?\(([^)]+)\)/.exec(s.color || '');
    if (c) {
      var parts = c[1].split(',');
      if (parts.length > 3 && parseFloat(parts[3]) === 0) return true;
    }
    if (s.fontSize && parseFloat(s.fontSize) === 0) return true;
    return geometricInvisible(s);
  }

  // A background image or gradient is visible content even with no text or
  // media. A flat background colour is not: a blank white body must still be
  // reported as a failed load. Covered/hidden pages are handled separately and
  // are never fatal.
  function paintedBackground(s) {
    return !!(s && s.backgroundImage && s.backgroundImage !== 'none');
  }

  // A zero-sized element is not necessarily off-screen: an empty body can be
  // zero-height while its children overflow visibly. Only call a roughly
  // painted box off-screen when it exists and lies wholly outside the viewport.
  function elementOffscreen(el, win) {
    if (!el || !win) return false;
    var rect;
    try { rect = el.getBoundingClientRect(); } catch (e) { return false; }
    if (rect.width < 2 || rect.height < 2) return false;
    var vw = win.innerWidth || 0;
    var vh = win.innerHeight || 0;
    return rect.bottom <= 0 || rect.right <= 0 ||
      (vw > 0 && rect.left >= vw) || (vh > 0 && rect.top >= vh);
  }

  function docState(doc) {
    var win = doc.defaultView;
    var html = doc.documentElement;
    var body = doc.body;
    var hs = html ? styleOf(win, html) : null;
    var bs = body ? styleOf(win, body) : null;
    var rect = { width: 0, height: 0 };
    try {
      if (html) rect = html.getBoundingClientRect();
    } catch (e) {}
    var htmlGeo = geometricInvisible(hs);
    var bodyGeo = geometricInvisible(bs);
    var offscreen = elementOffscreen(html, win) || elementOffscreen(body, win);
    return {
      html: hs,
      body: bs,
      size: Math.round(rect.width) + 'x' + Math.round(rect.height),
      // Text colour/font is a content problem, not a reason to call the tab
      // hidden. styleHidden is the guard's geometry-only answer; textHidden is
      // kept for the post-load blank diagnostic.
      styleHidden: hiddenStyle(hs) || hiddenStyle(bs) || htmlGeo || bodyGeo || offscreen,
      textHidden: textInvisible(hs) || textInvisible(bs)
    };
  }

  // The full parentState() below also scans for click-through covers, which is
  // useful for a post-load report but too expensive for a visibility guard
  // that runs while the user works. This is the cheap half: the frame and its
  // ancestors only.
  function topCover(iframe, rect, doc) {
    try {
      var win = doc.defaultView || window;
      var vw = win.innerWidth || 1;
      var vh = win.innerHeight || 1;
      var cx = Math.min(Math.max(rect.left + rect.width / 2, 0), vw - 1);
      var cy = Math.min(Math.max(rect.top + rect.height / 2, 0), vh - 1);
      var el = doc.elementFromPoint(cx, cy);
      if (!el || el === iframe) return '';
      // Our own chrome/loader/home are not page covers; parentState() makes the
      // same distinction.
      if (el.closest && el.closest('#proxy-chrome, #url-row, #nexus-diag, #error-inbox, #proxy-loader, #page-fade-overlay, #proxy-home')) return '';
      return el.tagName.toLowerCase() +
        (el.id ? '#' + el.id : '') +
        (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    } catch (e) {
      return '';
    }
  }

  function parentVisibility(iframe) {
    var doc = iframe.ownerDocument;
    var win = doc && doc.defaultView;
    if (!win) {
      return { hidden: true, display: '?', visibility: '?', opacity: '?', hiddenBy: 'unreadable', offscreen: true };
    }
    var rect = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
    try { rect = iframe.getBoundingClientRect(); } catch (e) {}
    var own = styleOf(win, iframe);
    var hiddenBy = '';
    if (own && (hiddenStyle(own) || geometricInvisible(own))) hiddenBy = 'frame';
    if (!hiddenBy) {
      try {
        var el = iframe.parentElement;
        while (el && el !== doc.body && el !== doc.documentElement) {
          var s = styleOf(win, el);
          if (hiddenStyle(s) || geometricInvisible(s) || elementOffscreen(el, win)) {
            hiddenBy = el.tagName.toLowerCase() +
              (el.id ? '#' + el.id : '') +
              (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
            break;
          }
          el = el.parentElement;
        }
      } catch (e) {}
    }
    var vw = win.innerWidth || 0;
    var vh = win.innerHeight || 0;
    var offscreen = rect.width < 2 || rect.height < 2 ||
      rect.bottom <= 0 || rect.right <= 0 ||
      (vw > 0 && rect.left >= vw) || (vh > 0 && rect.top >= vh);
    var coveredBy = topCover(iframe, rect, doc);
    return {
      rect: Math.round(rect.width) + 'x' + Math.round(rect.height) +
        ' @' + Math.round(rect.left) + ',' + Math.round(rect.top),
      display: own ? own.display : '?',
      visibility: own ? own.visibility : '?',
      opacity: own ? own.opacity : '?',
      hiddenBy: hiddenBy,
      offscreen: offscreen,
      covered: !!coveredBy,
      coveredBy: coveredBy,
      hidden: !!hiddenBy || offscreen
    };
  }

  function frameVisibility(iframe) {
    var out = {
      visible: false, readable: false, href: '', error: '',
      paint: null, doc: null
    };
    if (!iframe || typeof iframe.getBoundingClientRect !== 'function' || iframe.isConnected === false) {
      out.error = 'no frame';
      return out;
    }
    try { out.href = (iframe.contentWindow && iframe.contentWindow.location.href) || ''; } catch (e) {}
    try { out.paint = parentVisibility(iframe); } catch (e) { out.error = 'parent unreadable: ' + e.message; }
    try {
      var doc = iframe.contentDocument;
      if (doc) {
        out.readable = true;
        try { out.doc = docState(doc); } catch (e) { out.error = 'document unreadable: ' + e.message; }
      }
    } catch (e) {
      out.error = 'frame unreadable: ' + e.message;
    }
    // A frame can be outside the viewport while its document is healthy, a
    // healthy document can be display:none even when the frame is on-screen,
    // and another surface can cover the frame without changing either style.
    out.visible = !!(out.paint && !out.paint.hidden && !out.paint.covered &&
      (!out.doc || !out.doc.styleHidden));
    return out;
  }

  function parentState(iframe) {
    var doc = iframe.ownerDocument;
    var win = doc.defaultView;
    var rect = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
    try {
      rect = iframe.getBoundingClientRect();
    } catch (e) {}
    var own = styleOf(win, iframe);
    var hiddenBy = '';
    try {
      var el = iframe.parentElement;
      while (el && el !== doc.body && el !== doc.documentElement) {
        var s = styleOf(win, el);
        if (hiddenStyle(s)) {
          hiddenBy = el.tagName.toLowerCase() +
            (el.id ? '#' + el.id : '') +
            (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
          break;
        }
        el = el.parentElement;
      }
    } catch (e) {}
    var top = '';
    var topOwnUI = false;
    var covers = [];
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    try {
      var list = doc.elementsFromPoint(cx, cy);
      var first = list && list[0];
      if (first) {
        top = first.tagName.toLowerCase() +
          (first.id ? '#' + first.id : '') +
          (typeof first.className === 'string' && first.className ? '.' + first.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
        topOwnUI = !!(first.closest && first.closest('#proxy-chrome, #url-row, #nexus-diag, #error-inbox, #proxy-loader, #page-fade-overlay, #proxy-home'));
      }
      // elementsFromPoint skips pointer-events:none elements, which is exactly
      // how a click-through overlay can hide a frame. Scan fixed/absolute
      // surfaces that paint over the frame center instead.
      var nodes = doc.body ? doc.body.querySelectorAll('*') : [];
      for (var i = 0; i < nodes.length && i < 1500; i++) {
        var el2 = nodes[i];
        if (el2 === iframe || el2.contains(iframe) || iframe.contains(el2)) continue;
        if (el2.closest && el2.closest('#proxy-chrome, #url-row, #nexus-diag, #error-inbox, #proxy-loader, #page-fade-overlay, #proxy-home')) continue;
        // Cheap geometry first: most nodes on a heavy page are nowhere near the
        // frame center, and getComputedStyle on thousands of them is what made
        // the post-load check stutter on Chromebooks.
        var r2;
        try { r2 = el2.getBoundingClientRect(); } catch (e) { continue; }
        if (r2.width < 8 || r2.height < 8) continue;
        if (!(r2.left <= cx && r2.right >= cx && r2.top <= cy && r2.bottom >= cy)) continue;
        var cs = styleOf(win, el2);
        if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.02) continue;
        if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
        var alpha = 1;
        var m = /rgba?\(([^)]+)\)/.exec(cs.backgroundColor || '');
        if (m) {
          var parts = m[1].split(',');
          if (parts.length > 3) alpha = parseFloat(parts[3]);
        }
        var tag2 = el2.tagName.toLowerCase();
        var paints = (m && alpha > 0.05) ||
          (cs.backgroundImage && cs.backgroundImage !== 'none') ||
          (cs.backdropFilter && cs.backdropFilter !== 'none') ||
          /^(img|canvas|video|svg|picture)$/.test(tag2) ||
          (tag2 === 'iframe' && el2 !== iframe);
        if (!paints) continue;
        covers.push({
          el: tag2 + (el2.id ? '#' + el2.id : '') +
            (typeof el2.className === 'string' && el2.className ? '.' + el2.className.trim().split(/\s+/).slice(0, 2).join('.') : ''),
          rect: Math.round(r2.width) + 'x' + Math.round(r2.height),
          pe: cs.pointerEvents,
          z: cs.zIndex
        });
        if (covers.length >= 3) break;
      }
    } catch (e) {}
    return {
      rect: Math.round(rect.width) + 'x' + Math.round(rect.height) +
        ' @' + Math.round(rect.left) + ',' + Math.round(rect.top),
      display: own ? own.display : '?',
      visibility: own ? own.visibility : '?',
      opacity: own ? own.opacity : '?',
      hiddenBy: hiddenBy,
      top: top,
      topOwnUI: topOwnUI,
      covers: covers,
      offscreen: rect.width < 2 || rect.height < 2 || rect.bottom <= 0 || rect.right <= 0
    };
  }

  function frameHit(doc) {
    try {
      var win = doc.defaultView;
      var list = doc.elementsFromPoint(Math.round(win.innerWidth / 2), Math.round(win.innerHeight / 2));
      var el = list && list[0];
      if (!el) return '';
      return el.tagName.toLowerCase() +
        (el.id ? '#' + el.id : '') +
        (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    } catch (e) {
      return '';
    }
  }

  // A click-through cover inside the proxied document: fixed/absolute, opaque,
  // pointer-events:none, over the middle of the frame. Replaced elements
  // (canvas/video) are excluded because a canvas page is content, not a cover.
  function frameCovers(doc) {
    var out = [];
    try {
      var win = doc.defaultView;
      var cx = Math.round(win.innerWidth / 2);
      var cy = Math.round(win.innerHeight / 2);
      var nodes = doc.body ? doc.body.querySelectorAll('*') : [];
      for (var i = 0; i < nodes.length && i < 1500; i++) {
        var el = nodes[i];
        var tag = el.tagName.toLowerCase();
        if (/^(html|body|script|style|link|meta|head|title|img|canvas|video|svg|picture|iframe|object|embed)$/.test(tag)) continue;
        // Geometry before style, for the same reason as parentState().
        var r;
        try { r = el.getBoundingClientRect(); } catch (e) { continue; }
        if (r.width < 8 || r.height < 8) continue;
        if (!(r.left <= cx && r.right >= cx && r.top <= cy && r.bottom >= cy)) continue;
        var s = styleOf(win, el);
        if (!s || (s.position !== 'fixed' && s.position !== 'absolute')) continue;
        if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.02) continue;
        if (s.pointerEvents !== 'none') continue;
        var alpha = 1;
        var m = /rgba?\(([^)]+)\)/.exec(s.backgroundColor || '');
        if (m) {
          var parts = m[1].split(',');
          if (parts.length > 3) alpha = parseFloat(parts[3]);
        }
        var paints = (m && alpha > 0.05) ||
          (s.backgroundImage && s.backgroundImage !== 'none') ||
          (s.backdropFilter && s.backdropFilter !== 'none');
        if (!paints) continue;
        out.push({
          el: tag + (el.id ? '#' + el.id : '') +
            (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''),
          rect: Math.round(r.width) + 'x' + Math.round(r.height),
          z: s.zIndex
        });
        if (out.length >= 3) break;
      }
    } catch (e) {}
    return out;
  }

  function inspect(iframe) {
    var out = {
      readable: false, href: '', ready: '', title: '', text: 0, media: 0,
      blank: false, doc: null, paint: null, hit: '', error: ''
    };
    if (!iframe) {
      out.error = 'no frame';
      return out;
    }
    var doc = null;
    try {
      out.href = (iframe.contentWindow && iframe.contentWindow.location.href) || '';
    } catch (e) {}
    try {
      doc = iframe.contentDocument;
    } catch (e) {
      out.error = 'frame unreadable: ' + e.message;
      return out;
    }
    if (!doc) {
      out.error = 'no document';
      return out;
    }
    out.readable = true;
    out.ready = doc.readyState || '';
    out.title = doc.title || '';
    out.text = visibleText(doc).length;
    out.media = countMedia(doc);
    out.doc = docState(doc);
    out.paint = parentState(iframe);
    out.hit = frameHit(doc);
    out.frameCovers = frameCovers(doc);
    var painted = paintedBackground(out.doc.html) || paintedBackground(out.doc.body);
    out.blank = out.ready === 'complete' &&
      (out.doc.styleHidden || out.doc.textHidden || (out.text === 0 && out.media === 0 && !painted));
    return out;
  }

  // The active frame's emergency override. Inline !important is deliberately
  // used because the rule that hid the frame may also be an author !important
  // rule. Only the active frame gets this; the tab switcher clears it from the
  // frames it is hiding.
  function applyFrameOverride(iframe) {
    try {
      var style = iframe.style;
      style.setProperty('display', 'block', 'important');
      style.setProperty('visibility', 'visible', 'important');
      style.setProperty('opacity', '1', 'important');
      style.setProperty('pointer-events', 'auto', 'important');
      style.setProperty('position', 'absolute', 'important');
      style.setProperty('inset', '0', 'important');
      style.setProperty('width', '100%', 'important');
      style.setProperty('height', '100%', 'important');
      style.setProperty('transform', 'none', 'important');
      style.setProperty('clip-path', 'none', 'important');
      style.setProperty('filter', 'none', 'important');
      style.setProperty('content-visibility', 'visible', 'important');
      style.setProperty('z-index', '1', 'important');
      if (iframe.hidden) iframe.hidden = false;
      if (iframe.getAttribute('aria-hidden') === 'true') iframe.removeAttribute('aria-hidden');
    } catch (e) {}
  }

  function clearFrameOverride(iframe) {
    try {
      var style = iframe.style;
      [
        'display', 'visibility', 'opacity', 'pointer-events', 'position',
        'inset', 'width', 'height', 'transform', 'clip-path', 'filter',
        'content-visibility', 'z-index'
      ].forEach(function (name) { style.removeProperty(name); });
    } catch (e) {}
  }

  // Undo frame, ancestor and document-level hiding. This is the one strong
  // repair path: it applies the active override when requested, repairs a
  // hidden ancestor, and repairs an invisible proxied html/body. The return
  // value includes the state after the repair so callers can tell whether it
  // actually worked instead of assuming a style write was enough.
  function ensureVisible(iframe, opts) {
    var result = { before: null, after: null, changed: [], visible: false, forced: false };
    if (!iframe || typeof iframe.getBoundingClientRect !== 'function' || iframe.isConnected === false) {
      result.before = frameVisibility(iframe);
      result.after = result.before;
      return result;
    }
    var force = !!(opts && opts.force);
    result.before = frameVisibility(iframe);
    if (!force && result.before.visible) {
      result.after = result.before;
      result.visible = true;
      return result;
    }

    if (force) {
      applyFrameOverride(iframe);
      result.forced = true;
      if (!result.before.visible) result.changed.push('frame');
    } else {
      try {
        var win0 = iframe.ownerDocument.defaultView;
        var own = styleOf(win0, iframe);
        if (own && (hiddenStyle(own) || geometricInvisible(own))) {
          applyFrameOverride(iframe);
          result.changed.push('frame');
        }
      } catch (e) {}
    }

    // A hidden ancestor hides the frame without changing the frame's own
    // computed style, so walk the containers too.
    try {
      var doc0 = iframe.ownerDocument;
      var win = doc0.defaultView;
      var up = iframe.parentElement;
      while (up && up !== doc0.body && up !== doc0.documentElement) {
        var us = styleOf(win, up);
        var offscreen = elementOffscreen(up, win);
        if (hiddenStyle(us) || geometricInvisible(us) || offscreen) {
          if (us.display === 'none') up.style.setProperty('display', 'block', 'important');
          if (us.visibility !== 'visible') up.style.setProperty('visibility', 'visible', 'important');
          if (parseFloat(us.opacity) === 0) up.style.setProperty('opacity', '1', 'important');
          if (us.filter && us.filter !== 'none') up.style.setProperty('filter', 'none', 'important');
          if (us.contentVisibility === 'hidden') up.style.setProperty('content-visibility', 'visible', 'important');
          if (geometricInvisible(us) || offscreen) {
            up.style.setProperty('transform', 'none', 'important');
            up.style.setProperty('clip-path', 'none', 'important');
            if (offscreen && (us.position === 'relative' || us.position === 'absolute' || us.position === 'fixed')) {
              up.style.setProperty('left', '0', 'important');
              up.style.setProperty('top', '0', 'important');
            }
          }
          result.changed.push('ancestor:' + up.tagName.toLowerCase() + (up.id ? '#' + up.id : ''));
        }
        up = up.parentElement;
      }
    } catch (e) {}

    // Content scripts can inject CSS into the proxied document (it is
    // same-origin with this page), so an invisible html/body is a real
    // possibility that no amount of network retrying would fix. Only the
    // outermost boxes are overridden; normal page styles are left alone.
    try {
      var doc = iframe.contentDocument;
      if (doc && doc.documentElement) {
        var dwin = doc.defaultView;
        var hs = dwin.getComputedStyle(doc.documentElement);
        var bs = doc.body ? dwin.getComputedStyle(doc.body) : null;
        var geometryBad = geometricInvisible(hs) || geometricInvisible(bs) ||
          elementOffscreen(doc.documentElement, dwin) || elementOffscreen(doc.body, dwin);
        var bad = hiddenStyle(hs) || hiddenStyle(bs) || geometryBad;
        if (bad) {
          var css = 'display:block!important;visibility:visible!important;opacity:1!important;' +
            'filter:none!important;content-visibility:visible!important' +
            (geometryBad ? ';clip-path:none!important;transform:none!important;left:0!important;top:0!important' : '');
          try {
            doc.documentElement.style.cssText += ';' + css;
            if (doc.body) doc.body.style.cssText += ';' + css;
          } catch (e) {}
          try {
            var st = doc.getElementById(FIX_STYLE_ID);
            if (!st) {
              st = doc.createElement('style');
              st.id = FIX_STYLE_ID;
              (doc.head || doc.documentElement).appendChild(st);
            }
            st.textContent = 'html,body{' + css + '}';
          } catch (e) {}
          result.changed.push('document');
        }
      }
    } catch (e) {}

    result.after = frameVisibility(iframe);
    result.visible = !!(result.after && result.after.visible);
    return result;
  }

  function fixHidden(iframe) {
    return ensureVisible(iframe, { force: false }).changed;
  }

  window.__nexusInspectFrame = function (iframe) {
    return inspect(iframe);
  };
  window.__nexusInspectFrame.fixHidden = fixHidden;
  window.__nexusInspectFrame.ensureVisible = ensureVisible;
  window.__nexusInspectFrame.visibility = frameVisibility;
  window.__nexusInspectFrame.clearOverride = clearFrameOverride;
})();
