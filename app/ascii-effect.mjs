// Shared Breathing ASCII Cursor-Follower & Target-Oval Effect
// Renders boldened ASCII thickness layers (@, B, O, o) behind the Nexus wordmark
// with speed-based shrinking/elongation and shaped background lighting.

export function initAsciiEffect({
  canvas,
  container,
  targetEl,
  headerEl,
  excludeEls = () => [],
  isHidden = () => false
}) {
  if (!canvas || !container || !targetEl) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const CELL = 16;
  let inArea = false;
  let cursorX = 0;
  let cursorY = 0;
  let smoothX = 0;
  let smoothY = 0;
  let midX = 0;
  let midY = 0;
  let tailX = 0;
  let tailY = 0;
  let ovalBlend = 1; // 1 = oval around targetEl, 0 = following cursor
  let initialized = false;

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = container.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!initialized) {
      smoothX = rect.width * 0.5;
      smoothY = rect.height * 0.5;
      midX = smoothX;
      midY = smoothY;
      tailX = smoothX;
      tailY = smoothY;
      cursorX = smoothX;
      cursorY = smoothY;
      initialized = true;
    }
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

  function strokeBezierLayers(p0x, p0y, p1x, p1y, p2x, p2y, layers, colorPrefix, alphaScale) {
    if (alphaScale <= 0.005) return;
    // Ensure a non-zero path length so round lineCaps always render a circle when stationary
    const segLen = Math.hypot(p1x - p0x, p1y - p0y) + Math.hypot(p2x - p1x, p2y - p1y);
    const endX = segLen < 0.5 ? p0x + 0.1 : p2x;
    const endY = p2y;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const layer of layers) {
      const a = layer.alpha * alphaScale;
      if (a <= 0.004) continue;
      ctx.beginPath();
      ctx.moveTo(p0x, p0y);
      ctx.quadraticCurveTo(p1x, p1y, endX, endY);
      ctx.strokeStyle = `${colorPrefix}${a.toFixed(3)})`;
      ctx.lineWidth = layer.width;
      ctx.stroke();
    }
    ctx.restore();
  }

  function render(now) {
    requestAnimationFrame(render);
    if (isHidden()) return;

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

    // Smooth lag chain toward cursor (or targetEl center when cursor leaves)
    const targetX = inArea ? cursorX : wmCx;
    const targetY = inArea ? cursorY : wmCy;
    const dx = targetX - smoothX;
    const dy = targetY - smoothY;
    const stepX = dx * 0.085;
    const stepY = dy * 0.085;
    smoothX += stepX;
    smoothY += stepY;
    midX += (smoothX - midX) * 0.20;
    midY += (smoothY - midY) * 0.20;
    tailX += (midX - tailX) * 0.16;
    tailY += (midY - tailY) * 0.16;

    // Speed of the globule
    const speed = Math.hypot(stepX, stepY);

    // Faster speeds -> slightly smaller core radius, curving toward mouse
    const speedShrink = Math.max(0.58, 1 / (1 + speed * 0.028));

    // Shape into the oval around targetEl as the globule arrives there
    const distToTarget = Math.hypot(smoothX - wmCx, smoothY - wmCy);
    const arrivalFactor = Math.max(0, 1 - distToTarget / 140);
    const targetBlend = inArea ? 0 : arrivalFactor;
    ovalBlend += (targetBlend - ovalBlend) * 0.08;

    // Breathing modulation on the ASCII field
    const t = now * 0.001;
    const breathe = 1 + 0.09 * Math.sin(t * 1.5);

    const isLight = document.documentElement.classList.contains('light-mode');
    const baseRgb = isLight ? '15, 10, 26' : '236, 236, 242';

    // Oval radii around targetEl
    const ovalRx = (wmW * 0.5 + 78) * breathe;
    const ovalRy = (wmH * 0.5 + 52) * breathe;
    const ringHalfWidth = 58 * breathe;

    // Cursor blob radius (scaled by speedShrink & breathing)
    const baseBlobR = 122 * breathe * speedShrink;

    // Curved quadratic Bezier spine: tail (P0) -> body (P1) -> lead toward mouse (P2)
    const tailDx = tailX - smoothX;
    const tailDy = tailY - smoothY;
    const tailDist = Math.hypot(tailDx, tailDy);
    const maxTail = 125;
    const tailScale = tailDist > maxTail ? maxTail / tailDist : 1;
    const p0x = smoothX + tailDx * tailScale;
    const p0y = smoothY + tailDy * tailScale;

    const p1x = smoothX;
    const p1y = smoothY;

    const toTargetDist = Math.hypot(dx, dy);
    const leadPull = Math.min(toTargetDist * 0.36, 95);
    const p2x = smoothX + (toTargetDist > 0.001 ? (dx / toTargetDist) * leadPull : 0);
    const p2y = smoothY + (toTargetDist > 0.001 ? (dy / toTargetDist) * leadPull : 0);

    // Sample Bezier spine segments for the curved ASCII globule
    const N_PTS = 7;
    const spinePts = [];
    for (let i = 0; i < N_PTS; i++) {
      const u = i / (N_PTS - 1);
      const inv = 1 - u;
      spinePts.push({
        x: inv * inv * p0x + 2 * inv * u * p1x + u * u * p2x,
        y: inv * inv * p0y + 2 * inv * u * p1y + u * u * p2y,
        r: baseBlobR * (0.72 + 0.32 * u)
      });
    }

    // 1) Darken background subtly, keeping subtle glow around cursor and
    //    considerably lightening along the curved path (or oval around targetEl).
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = isLight ? 'rgba(10, 6, 20, 0.22)' : 'rgba(4, 2, 10, 0.34)';
    ctx.fillRect(0, 0, w, h);

    ctx.globalCompositeOperation = 'destination-out';
    if (inArea) {
      const curGrad = ctx.createRadialGradient(cursorX, cursorY, 0, cursorX, cursorY, 140);
      curGrad.addColorStop(0, 'rgba(0, 0, 0, 0.32)');
      curGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = curGrad;
      ctx.beginPath();
      ctx.arc(cursorX, cursorY, 140, 0, Math.PI * 2);
      ctx.fill();
    }

    const lightR = baseBlobR * 1.24;
    if (ovalBlend < 0.99) {
      strokeBezierLayers(
        p0x, p0y, p1x, p1y, p2x, p2y,
        [
          { width: lightR * 2.15, alpha: 0.16 },
          { width: lightR * 1.72, alpha: 0.20 },
          { width: lightR * 1.32, alpha: 0.25 },
          { width: lightR * 0.94, alpha: 0.32 },
          { width: lightR * 0.58, alpha: 0.40 },
          { width: lightR * 0.28, alpha: 0.50 }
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
      const liftAlpha = isLight ? 0.12 : 0.055;
      strokeBezierLayers(
        p0x, p0y, p1x, p1y, p2x, p2y,
        [
          { width: lightR * 1.85, alpha: liftAlpha * 0.45 },
          { width: lightR * 1.25, alpha: liftAlpha * 0.70 },
          { width: lightR * 0.72, alpha: liftAlpha * 0.90 },
          { width: lightR * 0.32, alpha: liftAlpha }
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
      liftGrad.addColorStop(0, `rgba(255, 255, 255, ${((isLight ? 0.30 : 0.14) * ovalBlend).toFixed(3)})`);
      liftGrad.addColorStop(0.6, `rgba(255, 255, 255, ${((isLight ? 0.12 : 0.05) * ovalBlend).toFixed(3)})`);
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

        // 1) Curved cursor-following globule intensity along Bezier spine
        let minNormDist = Infinity;
        for (let i = 0; i < N_PTS - 1; i++) {
          const a = spinePts[i];
          const b = spinePts[i + 1];
          const dSeg = distToSegment(px, py, a.x, a.y, b.x, b.y);
          const avgR = (a.r + b.r) * 0.5;
          const nd = dSeg / avgR;
          if (nd < minNormDist) minNormDist = nd;
        }
        const cursorIntensity = Math.max(0, 1 - minNormDist);

        // 2) Oval-around-target intensity (peaks along ellipse ring)
        const ex = (px - wmCx) / ovalRx;
        const ey = (py - wmCy) / ovalRy;
        const ellDist = Math.abs(Math.hypot(ex, ey) - 1) * Math.min(ovalRx, ovalRy);
        const ovalIntensity = Math.max(0, 1 - ellDist / ringHalfWidth);

        const intensity = cursorIntensity * (1 - ovalBlend) + ovalIntensity * ovalBlend;
        if (intensity <= 0.04) continue;

        // Map intensity -> thickness character: @ (innermost) -> B -> O -> o (outermost)
        let ch;
        if (intensity > 0.72) ch = '@';
        else if (intensity > 0.48) ch = 'B';
        else if (intensity > 0.25) ch = 'O';
        else ch = 'o';

        const alpha = Math.min(0.85, intensity * 0.85 * combinedFade);
        if (alpha <= 0.02) continue;

        ctx.fillStyle = `rgba(${baseRgb}, ${alpha.toFixed(3)})`;
        ctx.fillText(ch, px, py);
      }
    }
  }

  requestAnimationFrame(render);
}
