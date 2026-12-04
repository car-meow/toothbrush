// Shared Breathing ASCII Cursor-Follower & Target-Oval Effect
// Renders boldened ASCII thickness layers (@, B, O, o) behind the Nexus wordmark.
// The light and the ASCII field follow the actual smoothed mouse path (a short
// trail), grow with pointer speed, and return to the wordmark when the pointer
// leaves the area.

export function initAsciiEffect({
  canvas,
  container,
  targetEl,
  headerEl,
  excludeEls = () => [],
  isHidden = () => false,
  // Element whose class/style changes when the effect becomes visible. The
  // loop stops entirely while hidden, so this is how it is woken again.
  wakeEl = null
}) {
  if (!canvas || !container || !targetEl) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const CELL = 16;
  // Long enough for a visible trail at speed, short enough that the ASCII
  // distance loop stays cheap on a low-end machine.
  const MAX_TRAIL = 18;

  let inArea = false;
  let cursorX = 0;
  let cursorY = 0;
  let lastCursorX = 0;
  let lastCursorY = 0;
  let headX = 0;
  let headY = 0;
  let trail = [];
  let energy = 0;
  let ovalBlend = 1; // 1 = oval around targetEl, 0 = following cursor
  let initialized = false;
  let lastFrameNow = 0;

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = container.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!initialized) {
      headX = rect.width * 0.5;
      headY = rect.height * 0.5;
      cursorX = headX;
      cursorY = headY;
      lastCursorX = headX;
      lastCursorY = headY;
      initialized = true;
    } else {
      headX = Math.max(0, Math.min(rect.width, headX));
      headY = Math.max(0, Math.min(rect.height, headY));
      cursorX = Math.max(0, Math.min(rect.width, cursorX));
      cursorY = Math.max(0, Math.min(rect.height, cursorY));
    }
    trail.length = 0;
  }

  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  container.addEventListener('mousemove', e => {
    const rect = container.getBoundingClientRect();
    cursorX = e.clientX - rect.left;
    cursorY = e.clientY - rect.top;
    // If cursor is over the top header bar, treat as outside main area
    if (headerEl) {
      const hr = headerEl.getBoundingClientRect();
      if (e.clientY <= hr.bottom && hr.height > 0 && headerEl.offsetParent !== null) {
        inArea = false;
        return;
      }
    }
    inArea = true;
  });

  container.addEventListener('mouseleave', () => {
    inArea = false;
  });

  if (headerEl) {
    headerEl.addEventListener('mouseenter', () => {
      inArea = false;
    });
  }

  /**
   * Collect tight bounding boxes for an element in container coordinates.
   * For text elements, uses Range.getClientRects() so width:100% block containers
   * wrap tightly around actual glyphs rather than the full row.
   */
  function collectElementZones(el, cRect, zones, fadeDist) {
    if (!el || !el.getClientRects().length) return;
    const isButton = el.tagName === 'BUTTON' || el.classList.contains('home-btn');
    if (!isButton) {
      try {
        const range = document.createRange();
        range.selectNodeContents(el);
        const rects = range.getClientRects();
        if (rects && rects.length) {
          // Merge rects on the same visual line into one tight line box
          const lines = [];
          for (const r of rects) {
            if (r.width < 0.5 || r.height < 0.5) continue;
            const match = lines.find(l => Math.abs((l.top + l.bottom) * 0.5 - (r.top + r.bottom) * 0.5) < Math.min(l.height, r.height) * 0.55);
            if (match) {
              match.left = Math.min(match.left, r.left);
              match.top = Math.min(match.top, r.top);
              match.right = Math.max(match.right, r.right);
              match.bottom = Math.max(match.bottom, r.bottom);
              match.height = match.bottom - match.top;
            } else {
              lines.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, height: r.height });
            }
          }
          if (lines.length) {
            for (const l of lines) {
              const halfW = (l.right - l.left) * 0.5;
              const halfH = (l.bottom - l.top) * 0.5;
              zones.push({
                cx: (l.left + l.right) * 0.5 - cRect.left,
                cy: (l.top + l.bottom) * 0.5 - cRect.top,
                rx: halfW * 1.18 + 10,
                ry: halfH * 1.26 + 8,
                fadeDist,
                isPill: false
              });
            }
            return;
          }
        }
      } catch {}
    }

    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    const halfW = r.width * 0.5;
    const halfH = r.height * 0.5;
    zones.push({
      cx: (r.left + r.right) * 0.5 - cRect.left,
      cy: (r.top + r.bottom) * 0.5 - cRect.top,
      rx: halfW + 6,
      ry: halfH + 4,
      fadeDist,
      isPill: isButton
    });
  }

  /**
   * Returns 0 inside the rounded exclusion shape, and smoothly ramps 0..1
   * over `zone.fadeDist` outside it so non-cover areas form smooth circles/ovals.
   */
  function getZoneFade(px, py, zone) {
    if (zone.isPill) {
      const capR = zone.ry;
      const innerHalfW = Math.max(0, zone.rx - capR);
      const dxC = Math.max(0, Math.abs(px - zone.cx) - innerHalfW);
      const dyC = Math.abs(py - zone.cy);
      const d = Math.hypot(dxC, dyC) - capR;
      if (d <= 0) return 0;
      return d < zone.fadeDist ? Math.pow(d / zone.fadeDist, 2.2) : 1;
    }

    const dx = px - zone.cx;
    const dy = py - zone.cy;
    const rx = zone.rx;
    const ry = zone.ry;
    const e = Math.hypot(dx / rx, dy / ry);
    if (e <= 1) return 0;
    const grad = Math.hypot(dx / (rx * rx), dy / (ry * ry));
    const d = grad > 1e-6 ? ((e - 1) * e) / grad : 0;
    return d < zone.fadeDist ? Math.pow(d / zone.fadeDist, 2.2) : 1;
  }

  function distToSegment(px, py, ax, ay, bx, by) {
    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    if (lenSq < 1e-5) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
    return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
  }

  /**
   * Stroke the same smoothed trail points used by the ASCII distance field, so
   * the light curve and the letters trace one path. A single point becomes a
   * round dot (the round line cap on a 0.1px segment).
   */
  function strokePathLayers(points, layers, colorPrefix, alphaScale) {
    if (alphaScale <= 0.005 || !points.length) return;
    const single = points.length < 2;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const layer of layers) {
      const a = Math.min(1, layer.alpha * alphaScale);
      if (a <= 0.004) continue;
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      if (single) {
        ctx.lineTo(points[0].x + 0.1, points[0].y);
      } else {
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
      }
      ctx.strokeStyle = `${colorPrefix}${a.toFixed(3)})`;
      ctx.lineWidth = layer.width;
      ctx.stroke();
    }
    ctx.restore();
  }

  let rafId = 0;

  function wake() {
    if (rafId) return;
    if (isHidden() || document.hidden) return;
    rafId = requestAnimationFrame(render);
  }

  function render(now) {
    rafId = 0;
    // Stop scheduling while the home screen is not on screen. A permanent rAF
    // loop keeps the compositor awake on low-end devices and costs frames on
    // the proxied page for pixels nobody can see.
    if (isHidden() || document.hidden) return;

    const cRect = container.getBoundingClientRect();
    const w = cRect.width;
    const h = cRect.height;
    if (w <= 0 || h <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width === 0 || Math.abs(canvas.width / dpr - w) > 2 || Math.abs(canvas.height / dpr - h) > 2) {
      resizeCanvas();
    }

    ctx.clearRect(0, 0, w, h);

    // Target box (Nexus wordmark) in container coords
    const wmRect = targetEl.getBoundingClientRect();
    const wmW = wmRect.width;
    const wmH = wmRect.height;
    const wmCx = wmRect.left - cRect.left + wmW * 0.5;
    const wmCy = wmRect.top - cRect.top + wmH * 0.5;

    // Collect rounded-edge opacity zones around targetEl and all excludeEls
    const zones = [];
    collectElementZones(targetEl, cRect, zones, 48);
    const extraList = typeof excludeEls === 'function' ? excludeEls() : (excludeEls || []);
    for (const el of extraList) {
      collectElementZones(el, cRect, zones, 42);
    }

    // Normalize easing by elapsed frame time so a 30fps device gets the same
    // catch-up and recenter feel as a 60fps one, rather than a slower trail.
    const frameMs = lastFrameNow ? Math.min(48, Math.max(8, now - lastFrameNow)) : 16.667;
    lastFrameNow = now;
    const frameScale = frameMs / 16.667;

    // Smooth the mouse into the path head. Faster pointer movements raise the
    // follow strength, so quick flicks do not trail far behind the pointer;
    // slow movements stay buttery. Outside the area, return to the wordmark
    // quickly instead of waiting for a full easing tail.
    const targetX = inArea ? cursorX : wmCx;
    const targetY = inArea ? cursorY : wmCy;
    const rawSpeed = Math.hypot(cursorX - lastCursorX, cursorY - lastCursorY);
    lastCursorX = cursorX;
    lastCursorY = cursorY;
    const speedNorm = inArea ? Math.min(1, rawSpeed / (24 * frameScale)) : 0;
    // Fast attack, slow release: the trail lengthens and brightens while the
    // mouse is moving and settles down when it stops.
    const attack = 1 - Math.pow(1 - 0.45, frameScale);
    const release = 1 - Math.pow(1 - 0.06, frameScale);
    energy += (speedNorm - energy) * (speedNorm > energy ? attack : release);
    const baseFollow = inArea ? 0.32 + 0.30 * speedNorm : 0.26;
    const follow = 1 - Math.pow(1 - baseFollow, frameScale);
    headX += (targetX - headX) * follow;
    headY += (targetY - headY) * follow;

    // Record the smoothed head as the path history. This is the trail that
    // both the light stroke and the ASCII distance field use.
    const trailMs = 210 + 230 * energy;
    trail.push({ x: headX, y: headY, t: now });
    const cutoff = now - trailMs;
    while (trail.length && trail[0].t < cutoff) trail.shift();
    if (trail.length > MAX_TRAIL) trail.splice(0, trail.length - MAX_TRAIL);

    // The oval around the wordmark appears as soon as the pointer leaves and
    // clears quickly when the pointer comes back.
    const targetBlend = inArea ? 0 : 1;
    const blendAlpha = targetBlend > ovalBlend ? 0.18 : 0.22;
    ovalBlend += (targetBlend - ovalBlend) * (1 - Math.pow(1 - blendAlpha, frameScale));

    // Breathing modulation on the ASCII field
    const t = now * 0.001;
    const breathe = 1 + 0.09 * Math.sin(t * 1.5);

    const isLight = document.documentElement.classList.contains('light-mode');
    const baseRgb = isLight ? '15, 10, 26' : '236, 236, 242';

    // Oval radii around targetEl
    const ovalRx = (wmW * 0.5 + 110) * breathe;
    const ovalRy = (wmH * 0.5 + 76) * breathe;
    const ringHalfWidth = 86 * breathe;

    // Cursor blob radius: bigger than before, plus a small speed bonus.
    const baseBlobR = 172 * breathe * (0.96 + 0.16 * energy);
    const lightR = baseBlobR * 1.42;

    // The spine is the same path for the ASCII field and the light strokes.
    // It tapers toward the tail and is widest at the pointer.
    const trailN = trail.length;
    const spinePts = new Array(trailN);
    for (let i = 0; i < trailN; i++) {
      const u = trailN > 1 ? i / (trailN - 1) : 1;
      spinePts[i] = { x: trail[i].x, y: trail[i].y, r: baseBlobR * (0.58 + 0.42 * u) };
    }

    // 1) Darken background subtly, keeping a glow around the pointer and
    //    considerably lightening along the path (or oval around targetEl).
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = isLight ? 'rgba(10, 6, 20, 0.22)' : 'rgba(4, 2, 10, 0.34)';
    ctx.fillRect(0, 0, w, h);

    ctx.globalCompositeOperation = 'destination-out';
    if (inArea) {
      const cursorGlowR = baseBlobR * 1.12;
      const curGrad = ctx.createRadialGradient(cursorX, cursorY, 0, cursorX, cursorY, cursorGlowR);
      curGrad.addColorStop(0, 'rgba(0, 0, 0, 0.46)');
      curGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.20)');
      curGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = curGrad;
      ctx.beginPath();
      ctx.arc(cursorX, cursorY, cursorGlowR, 0, Math.PI * 2);
      ctx.fill();
    }

    const speedLift = 0.86 + 0.42 * energy;
    if (ovalBlend < 0.99) {
      strokePathLayers(
        spinePts,
        [
          { width: lightR * 2.15, alpha: 0.19 * speedLift },
          { width: lightR * 1.70, alpha: 0.24 * speedLift },
          { width: lightR * 1.32, alpha: 0.30 * speedLift },
          { width: lightR * 0.95, alpha: 0.38 * speedLift },
          { width: lightR * 0.60, alpha: 0.48 * speedLift },
          { width: lightR * 0.30, alpha: 0.60 * speedLift }
        ],
        'rgba(0, 0, 0, ',
        1 - ovalBlend
      );
    }

    if (ovalBlend > 0.01) {
      ctx.save();
      ctx.translate(wmCx, wmCy);
      ctx.scale(ovalRx + ringHalfWidth * 1.15, ovalRy + ringHalfWidth * 1.15);
      const ovalGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      ovalGrad.addColorStop(0, `rgba(0, 0, 0, ${(0.96 * ovalBlend).toFixed(3)})`);
      ovalGrad.addColorStop(0.55, `rgba(0, 0, 0, ${(0.65 * ovalBlend).toFixed(3)})`);
      ovalGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = ovalGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.globalCompositeOperation = 'source-over';

    // Soft additive lift shaped with the curved light / oval field
    if (ovalBlend < 0.99) {
      const liftAlpha = (isLight ? 0.20 : 0.105) * speedLift;
      strokePathLayers(
        spinePts,
        [
          { width: lightR * 1.90, alpha: liftAlpha * 0.42 },
          { width: lightR * 1.30, alpha: liftAlpha * 0.66 },
          { width: lightR * 0.75, alpha: liftAlpha * 0.88 },
          { width: lightR * 0.34, alpha: liftAlpha }
        ],
        'rgba(255, 255, 255, ',
        1 - ovalBlend
      );
    }

    if (ovalBlend > 0.01) {
      ctx.save();
      ctx.translate(wmCx, wmCy);
      ctx.scale((ovalRx + ringHalfWidth * 1.15) * 0.9, (ovalRy + ringHalfWidth * 1.15) * 0.9);
      const liftGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      liftGrad.addColorStop(0, `rgba(255, 255, 255, ${((isLight ? 0.36 : 0.18) * ovalBlend).toFixed(3)})`);
      liftGrad.addColorStop(0.6, `rgba(255, 255, 255, ${((isLight ? 0.15 : 0.06) * ovalBlend).toFixed(3)})`);
      liftGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = liftGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.font = '900 14px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const cols = Math.ceil(w / CELL);
    const rows = Math.ceil(h / CELL);

    for (let r = 0; r < rows; r++) {
      const py = r * CELL + CELL * 0.5;
      for (let c = 0; c < cols; c++) {
        const px = c * CELL + CELL * 0.5;

        // Smooth rounded-edge exclusion & opacity falloff around text blocks and buttons
        let combinedFade = 1;
        let skip = false;
        for (const zone of zones) {
          const f = getZoneFade(px, py, zone);
          if (f <= 0) {
            skip = true;
            break;
          }
          if (f < combinedFade) combinedFade = f;
        }
        if (skip) continue;

        // 1) ASCII intensity along the same smoothed mouse path
        let minNormDist = Infinity;
        if (spinePts.length === 1) {
          const p = spinePts[0];
          minNormDist = Math.hypot(px - p.x, py - p.y) / p.r;
        } else {
          for (let i = 0; i < spinePts.length - 1; i++) {
            const a = spinePts[i];
            const b = spinePts[i + 1];
            const dSeg = distToSegment(px, py, a.x, a.y, b.x, b.y);
            const avgR = (a.r + b.r) * 0.5;
            const nd = dSeg / avgR;
            if (nd < minNormDist) minNormDist = nd;
          }
        }
        const cursorIntensity = Math.max(0, 1 - minNormDist);

        // 2) Oval-around-target intensity (peaks along ellipse ring)
        const ex = (px - wmCx) / ovalRx;
        const ey = (py - wmCy) / ovalRy;
        const ellDist = Math.abs(Math.hypot(ex, ey) - 1) * Math.min(ovalRx, ovalRy);
        const ovalIntensity = Math.max(0, 1 - ellDist / ringHalfWidth);

        const intensity = cursorIntensity * (1 - ovalBlend) + ovalIntensity * ovalBlend;
        if (intensity <= 0.04) continue;

        // Map intensity -> thickness character: @ (innermost) -> B -> O -> o
        // (outermost). Raising only the inner thresholds makes the bright
        // source a little smaller without moving the outer o ring/cutoff.
        let ch;
        if (intensity > 0.76) ch = '@';
        else if (intensity > 0.50) ch = 'B';
        else if (intensity > 0.24) ch = 'O';
        else ch = 'o';

        // Cap only the very centre; the multiplier stays at 0.95 so the outer
        // edge keeps exactly the opacity it had before.
        const alpha = Math.min(0.82, intensity * 0.95 * combinedFade);
        if (alpha <= 0.02) continue;

        ctx.fillStyle = `rgba(${baseRgb}, ${alpha.toFixed(3)})`;
        ctx.fillText(ch, px, py);
      }
    }

    rafId = requestAnimationFrame(render);
  }

  // Wake again when the container (or the element that hides it) changes, when
  // the tab becomes visible, and when the viewport is resized.
  function observeWake(target) {
    if (!target || !window.MutationObserver) return;
    try {
      const observer = new MutationObserver(wake);
      observer.observe(target, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
    } catch {}
  }
  observeWake(container);
  if (wakeEl && wakeEl !== container) observeWake(wakeEl);
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('focus', wake);
  container.addEventListener('mouseenter', wake);
  wake();
}
