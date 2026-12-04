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
    if (s.filter === 'opacity(0)') return true;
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

  // Text can be present in innerText but painted invisibly (transparent
  // color, zero font size, a clip/scale that hides it).
  function textInvisible(s) {
    if (!s) return false;
    var c = /rgba?\(([^)]+)\)/.exec(s.color || '');
    if (c) {
      var parts = c[1].split(',');
      if (parts.length > 3 && parseFloat(parts[3]) === 0) return true;
    }
    if (s.fontSize && parseFloat(s.fontSize) === 0) return true;
    if (s.clipPath && /inset\(\s*(100|50)%/.test(s.clipPath)) return true;
    if (s.transform && /matrix\(\s*0[,\s]/.test(s.transform)) return true;
    return false;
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
    return {
      html: hs,
      body: bs,
      size: Math.round(rect.width) + 'x' + Math.round(rect.height),
      styleHidden: hiddenStyle(hs) || hiddenStyle(bs) || textInvisible(hs) || textInvisible(bs)
    };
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
    out.blank = out.ready === 'complete' && (out.doc.styleHidden || (out.text === 0 && out.media === 0));
    return out;
  }

  // Undo document-level hiding. Content scripts can inject CSS into the proxied
  // document (it is same-origin with this page), so an invisible html/body is a
  // real possibility that no amount of network retrying would fix. Only the
  // outermost boxes are overridden; normal page styles are left alone.
  function fixHidden(iframe) {
    var changed = [];
    try {
      var win = iframe.ownerDocument.defaultView;
      var own = win.getComputedStyle(iframe);
      if (own.display === 'none' || own.visibility !== 'visible' || parseFloat(own.opacity) !== 1) {
        iframe.style.setProperty('display', 'block', 'important');
        iframe.style.setProperty('visibility', 'visible', 'important');
        iframe.style.setProperty('opacity', '1', 'important');
        iframe.style.setProperty('transform', 'none', 'important');
        iframe.style.setProperty('clip-path', 'none', 'important');
        iframe.style.setProperty('filter', 'none', 'important');
        changed.push('frame');
      }
      // A hidden ancestor hides the frame without changing the frame's own
      // computed style, so walk the containers too.
      try {
        var doc0 = iframe.ownerDocument;
        var up = iframe.parentElement;
        while (up && up !== doc0.body && up !== doc0.documentElement) {
          var us = win.getComputedStyle(up);
          if (us.display === 'none' || us.visibility === 'hidden' || parseFloat(us.opacity) === 0) {
            up.style.setProperty('display', 'block', 'important');
            up.style.setProperty('visibility', 'visible', 'important');
            up.style.setProperty('opacity', '1', 'important');
            changed.push('ancestor:' + up.tagName.toLowerCase() + (up.id ? '#' + up.id : ''));
          }
          up = up.parentElement;
        }
      } catch (e) {}
    } catch (e) {}

    try {
      var doc = iframe.contentDocument;
      if (!doc || !doc.documentElement) return changed;
      var dwin = doc.defaultView;
      var hs = dwin.getComputedStyle(doc.documentElement);
      var bs = doc.body ? dwin.getComputedStyle(doc.body) : null;
      var invisibleText = textInvisible(hs) || textInvisible(bs);
      var bad = hiddenStyle(hs) || hiddenStyle(bs) || invisibleText;
      if (!bad) return changed;
      var css = 'display:block!important;visibility:visible!important;opacity:1!important;' +
        'filter:none!important;content-visibility:visible!important' +
        (invisibleText ? ';color:#111!important;clip-path:none!important;transform:none!important' : '');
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
      changed.push('document');
    } catch (e) {}
    return changed;
  }

  window.__nexusInspectFrame = function (iframe) {
    return inspect(iframe);
  };
  window.__nexusInspectFrame.fixHidden = fixHidden;
})();
