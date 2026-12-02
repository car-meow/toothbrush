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

    // Target box (Nexus wordmark or combined Nexus + Proxy wrapper) in container coords
    const wmRect = targetEl.getBoundingClientRect();
    const wmLeft = wmRect.left - cRect.left;
    const wmTop = wmRect.top - cRect.top;
    const wmW = wmRect.width;
    const wmH = wmRect.height;
    const wmCx = wmLeft + wmW * 0.5;
    const wmCy = wmTop + wmH * 0.5;

    // Additional exclusion boxes (e.g. homescreen buttons) in container coords
    const extraList = typeof excludeEls === 'function' ? excludeEls() : (excludeEls || []);
    const extraBoxes = [];
    for (const el of extraList) {
      if (!el || !el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      extraBoxes.push({
        left: r.left - cRect.left,
        top: r.top - cRect.top,
        right: r.right - cRect.left,
        bottom: r.bottom - cRect.top
      });
    }

    // Smooth lag toward cursor (or targetEl center when cursor leaves)
    const targetX = inArea ? cursorX : wmCx;
    const targetY = inArea ? cursorY : wmCy;
    const dx = targetX - smoothX;
    const dy = targetY - smoothY;
    const stepX = dx * 0.075;
    const stepY = dy * 0.075;
    smoothX += stepX;
    smoothY += stepY;

    // Speed & direction of the globule
    const speed = Math.hypot(stepX, stepY);
    const ux = speed > 0.001 ? stepX / speed : 1;
    const uy = speed > 0.001 ? stepY / speed : 0;

    // Faster speeds -> smaller & more elongated along travel axis
    const speedShrink = Math.max(0.55, 1 / (1 + speed * 0.03));
    const stretch = 1 + Math.min(1.25, speed * 0.055);
    const squash = 1 / Math.sqrt(stretch);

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
    const baseBlobR = 125 * breathe * speedShrink;
    const blobRPar = baseBlobR * stretch;
    const blobRPerp = baseBlobR * squash;

    // Blended light center & radii matching the ASCII shape
    const lightCx = smoothX * (1 - ovalBlend) + wmCx * ovalBlend;
    const lightCy = smoothY * (1 - ovalBlend) + wmCy * ovalBlend;
    const lightRx = (blobRPar * 1.28) * (1 - ovalBlend) + (ovalRx + ringHalfWidth * 1.15) * ovalBlend;
    const lightRy = (blobRPerp * 1.28) * (1 - ovalBlend) + (ovalRy + ringHalfWidth * 1.15) * ovalBlend;
    const lightAngle = Math.atan2(uy, ux) * (1 - ovalBlend);

    // 1) Darken background subtly, keeping subtle glow around cursor and
    //    considerably lightening the area shaped with the ASCII globule/oval.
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

    ctx.save();
    ctx.translate(lightCx, lightCy);
    ctx.rotate(lightAngle);
    ctx.scale(lightRx, lightRy);
    const asciiGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    asciiGrad.addColorStop(0, 'rgba(0, 0, 0, 0.96)');
    asciiGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.65)');
    asciiGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = asciiGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.globalCompositeOperation = 'source-over';

    // Soft additive lift shaped with the ASCII field
    ctx.save();
    ctx.translate(lightCx, lightCy);
    ctx.rotate(lightAngle);
    ctx.scale(lightRx * 0.9, lightRy * 0.9);
    const liftGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    liftGrad.addColorStop(0, isLight ? 'rgba(255, 255, 255, 0.30)' : 'rgba(255, 255, 255, 0.14)');
    liftGrad.addColorStop(0.6, isLight ? 'rgba(255, 255, 255, 0.12)' : 'rgba(255, 255, 255, 0.05)');
    liftGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = liftGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.font = '900 14px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const cols = Math.ceil(w / CELL);
    const rows = Math.ceil(h / CELL);

    for (let r = 0; r < rows; r++) {
      const py = r * CELL + CELL * 0.5;
      for (let c = 0; c < cols; c++) {
        const px = c * CELL + CELL * 0.5;

        // Strict non-overlap exclusion with targetEl box
        const padX = 6;
        const padY = 2;
        if (
          px >= wmLeft - padX &&
          px <= wmLeft + wmW + padX &&
          py >= wmTop - padY &&
          py <= wmTop + wmH + padY
        ) {
          continue;
        }

        // Strict non-overlap & aggressive fade near extra exclusion elements
        let extraFade = 1;
        let skipExtra = false;
        for (const box of extraBoxes) {
          if (px >= box.left - 4 && px <= box.right + 4 && py >= box.top - 2 && py <= box.bottom + 2) {
            skipExtra = true;
            break;
          }
          const dxE = Math.max(box.left - px, 0, px - box.right);
          const dyE = Math.max(box.top - py, 0, py - box.bottom);
          const dE = Math.hypot(dxE, dyE);
          if (dE < 36) extraFade = Math.min(extraFade, Math.pow(dE / 36, 2.6));
        }
        if (skipExtra) continue;

        // Distance to targetEl box (used to fade opacity near text)
        const dxBox = Math.max(wmLeft - px, 0, px - (wmLeft + wmW));
        const dyBox = Math.max(wmTop - py, 0, py - (wmTop + wmH));
        const distToText = Math.hypot(dxBox, dyBox);

        // 1) Elongated cursor-following globule intensity
        const rx = px - smoothX;
        const ry = py - smoothY;
        const par = rx * ux + ry * uy;
        const perp = -rx * uy + ry * ux;
        const normDist = Math.hypot(par / blobRPar, perp / blobRPerp);
        const cursorIntensity = Math.max(0, 1 - normDist);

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

        // Aggressive opacity curve near Nexus text and excluded elements
        const nearTextFade = Math.pow(Math.min(1, distToText / 48), 2.6);
        const combinedFade = Math.min(nearTextFade, extraFade);
        const alpha = Math.min(0.85, intensity * 0.85 * combinedFade);
        if (alpha <= 0.02) continue;

        ctx.fillStyle = `rgba(${baseRgb}, ${alpha.toFixed(3)})`;
        ctx.fillText(ch, px, py);
      }
    }
  }

  requestAnimationFrame(render);
}
