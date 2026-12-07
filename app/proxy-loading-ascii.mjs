// Autonomous ASCII choreography for the proxy loading field.
//
// The loading field no longer runs Code Rain. It runs one continuous loop of
// four patterns. Every moving part is a synthetic pointer path fed through the
// same follow, trail and glyph math as the home screen's cursor field
// (app/ascii-effect.mjs); the ink colour, peak alpha and type size are the
// home field's too. The home effect is not imported here: this module owns the
// loading animation, and testa.html mounts this exact loop for inspection.
//
// Sequence (seconds, loops at 19.87):
//   0.00 -  0.80  Pattern 1 opens: the P4 circle grows the hole and a wide top
//                 gap (the loading roller), easing into the spinner
//   0.80 -  3.60  Pattern 1: two 1.4s spinner cycles
//   3.60 -  4.20  Pattern 1 closes: the gap and hole close while the spinner
//                 contracts into the pulse's base circle
//   4.20 - 10.20  Pattern 2: a full bounce (base -> huge -> tiny -> huge),
//                 then a final huge -> tiny -> base settle for Pattern 3
//  10.20 - 10.80  shrink the pulsing disc into the Pattern 3 hub
//  10.80 - 14.22  Pattern 3: 16 fast, staggered spokes, two octagon rounds
//  14.22 - 14.72  Pattern 4 lead-in: the hub dissolves as the globule rises
//                 from the centre to the top of the orbit
//  14.72 - 18.72  Pattern 4 (the old Pattern 1): two 2s orbits
//  18.72 - 19.27  Pattern 4 groups the trail into the centre
//  19.27 - 19.87  the centre expands into the full circle that opens Pattern 1
//   0.00          loop
//
// A moving pointer freezes the timeline and crossfades the pattern out as the
// cursor globule fades in and follows the pointer, exactly like the home
// screen's oval-to-cursor handover. There is no frame-to-cursor morph. Two idle
// seconds (or the pointer leaving) reverse the crossfade while the globule
// returns to the pattern, then the timeline resumes.

import {
  CELL,
  FONT,
  MAX_TRAIL,
  TRAIL_MS_BASE,
  TRAIL_MS_SPEED,
  TRAIL_TAPER_START,
  TRAIL_TAPER_RANGE,
  EDGE_INTENSITY,
  ALPHA_MIN,
  glyphFor,
  inkBase,
  alphaFor
} from './ascii-field.mjs?v=2';

const TAU = Math.PI * 2;
const IDLE_RESUME_MS = 2000;
const CURSOR_BREATHE = 0.06;
const SPINNER_GAP = 2.1;

const P1_OPEN_END = 0.8;
const P1_SPIN = 1.4;
const P1_SPIN_END = 3.6;
const P1_END = 4.2;
const P2_END = 10.2;
const P3_SHRINK = 0.6;
const P3_SHRINK_END = 10.8;
export const SPOKE_COUNT = 16;
export const SPOKE_GAP = 0.2;
export const SPOKE_DURATION = 0.42;
const P3_LEN = (SPOKE_COUNT - 1) * SPOKE_GAP + SPOKE_DURATION;
const P3_END = P3_SHRINK_END + P3_LEN;
const P4_START = P3_END;
const P4_LEAD = 0.5;
const P4_ORBIT = 4;
const P4_GROUP = 0.55;
const P4_EXPAND = 0.6;
const T_LOOP = 19.87;

export const TIMELINE = Object.freeze({
  p1OpenEnd: P1_OPEN_END,
  p1SpinEnd: P1_SPIN_END,
  p1End: P1_END,
  p2End: P2_END,
  p3ShrinkEnd: P3_SHRINK_END,
  p3End: P3_END,
  p4Start: P4_START,
  p4OrbitStart: P4_START + P4_LEAD,
  p4GroupStart: P4_START + P4_LEAD + P4_ORBIT,
  p4ExpandStart: P4_START + P4_LEAD + P4_ORBIT + P4_GROUP,
  loop: T_LOOP
});

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (t) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
const easeInOut = (t) => {
  t = clamp(t, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 0) {
    t = ((px - ax) * dx + (py - ay) * dy) / len2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const qx = ax + dx * t;
  const qy = ay + dy * t;
  return Math.sqrt((px - qx) * (px - qx) + (py - qy) * (py - qy));
}

// Same low-power signal the proxy uses for the field.
export function detectLoadingLowPower() {
  try {
    return /CrOS/i.test(navigator.userAgent || '') ||
      (Number(navigator.hardwareConcurrency) || 8) <= 4 ||
      (Number(navigator.deviceMemory) || 8) <= 4;
  } catch (e) {
    return false;
  }
}

// Pure geometry for one field size. Everything that could leave the field is
// clamped here, once. The spinner's home radius and the old orbit share a
// radius so Pattern 4's expand lands exactly on Pattern 1's opening frame.
export function createGeometry(w, h) {
  const cx = w * 0.5;
  const cy = h * 0.5;
  const min = Math.min(w, h);
  // Keep the orbit outside the cursor blob and the expand start below the
  // ring at every aspect ratio. A flat 26% base made the old orbit sit inside
  // the blob (and the P4 expand contract) on tall narrow fields.
  const baseR = clamp(min * 0.18, 26, 172);
  const ringHalf = Math.max(9, baseR * 0.34);
  const orbitR = Math.max(18, Math.min(
    min * 0.30,
    cx - baseR - 14,
    cy - baseR - 14,
    Math.min(cx, cy) - ringHalf - 10
  ));
  const centerR = Math.max(18, baseR * 0.88);
  const lineR = Math.max(7, baseR * 0.34);
  const spokeR = Math.max(
    centerR + lineR * 1.6,
    Math.min(min * 0.36, cx - lineR - 16, cy - lineR - 16)
  );
  const pulseMaxR = Math.max(baseR, Math.min(min * 0.44, cx - 10, cy - 10));
  const pulseMinR = Math.max(22, baseR * 0.24);
  return {
    w, h, cx, cy,
    baseR, orbitR, centerR, lineR, spokeR,
    pulseMaxR, pulseMinR,
    ringR: orbitR, ringHalf
  };
}

// A spinner is a filled disc at u=0 and a band with a top gap at u=1. scale
// lets Pattern 1 close the band and contract the whole field to the pulse base
// without changing the profile math.
function spinnerAt(g, u, rotation, weight, scale = 1) {
  return {
    x: g.cx,
    y: g.cy,
    inner: scale * u * (g.ringR - g.ringHalf),
    outer: scale * (g.ringR + u * g.ringHalf),
    u,
    gap: u * SPINNER_GAP,
    gapCenter: -Math.PI / 2 + rotation,
    weight
  };
}

function pulseScale(local, g) {
  const max = g.pulseMaxR / g.baseR;
  const min = g.pulseMinR / g.baseR;
  // First 3s: base -> big -> small -> big. The return passes through normal
  // and keeps going; it never settles there.
  if (local < 1) return lerp(1, max, easeInOut(local));
  if (local < 2) return lerp(max, min, easeInOut(local - 1));
  if (local < 3) return lerp(min, max, easeInOut(local - 2));
  // Last 3s: big -> small -> normal, only because Pattern 3 follows.
  if (local < 4.5) return lerp(max, min, easeInOut((local - 3) / 1.5));
  return lerp(min, 1, easeInOut((local - 4.5) / 1.5));
}

// Pure pattern state. Exported for tests and for the diagnostics handle.
export function patternAt(time, g) {
  const t = ((time % T_LOOP) + T_LOOP) % T_LOOP;
  const frame = {
    cursor: { x: g.cx, y: g.cy },
    cursorWeight: 0,
    disc: null,
    spokes: null,
    ring: null
  };

  // ---- Pattern 1: the old transition, now the opening roller -------------
  if (t < P1_END) {
    if (t < P1_OPEN_END) {
      const u = smoothstep(t / P1_OPEN_END);
      frame.ring = spinnerAt(g, u, 0, 1, 1);
      return frame;
    }
    if (t < P1_SPIN_END) {
      const local = t - P1_OPEN_END;
      const idx = local < P1_SPIN ? 0 : 1;
      const c = (local - idx * P1_SPIN) / P1_SPIN;
      frame.ring = spinnerAt(g, 1, idx * TAU + easeInOut(c) * TAU, 1, 1);
      return frame;
    }
    const close = smoothstep((t - P1_SPIN_END) / (P1_END - P1_SPIN_END));
    frame.ring = spinnerAt(
      g,
      1 - close,
      TAU * 2,
      1,
      lerp(1, g.baseR / g.ringR, close)
    );
    return frame;
  }

  // ---- Pattern 2: bounce through big, settle at normal only for P3 ------
  if (t < P2_END) {
    const local = t - P1_END;
    frame.disc = {
      x: g.cx,
      y: g.cy,
      r: g.baseR * pulseScale(local, g),
      weight: 1
    };
    return frame;
  }

  // ---- Pattern 3: shrink, then sixteen fast overlapping spokes ----------
  if (t < P3_END) {
    const local = t - P2_END;
    const shrink = Math.min(1, local / P3_SHRINK);
    frame.disc = {
      x: g.cx,
      y: g.cy,
      r: lerp(g.baseR, g.centerR, easeInOut(shrink)),
      weight: 1
    };
    if (local >= P3_SHRINK) {
      const sp = local - P3_SHRINK;
      const spokes = [];
      for (let i = 0; i < SPOKE_COUNT; i++) {
        const p = (sp - i * SPOKE_GAP) / SPOKE_DURATION;
        // The wrap can leave a sub-picosecond residue at a boundary; never
        // emit a zero-length stroke there.
        if (p <= 0.001 || p >= 0.999) continue;
        const angle = -Math.PI / 2 + (i % 8) * (Math.PI / 4);
        const dirX = Math.cos(angle);
        const dirY = Math.sin(angle);
        const reach = p < 0.42
          ? easeOut(p / 0.42)
          : 1 - easeInOut((p - 0.42) / 0.58);
        // Start the full-opacity centreline at the hub's centre, not its
        // edge: the line is one continuous extension from there.
        const r1 = g.spokeR * reach;
        spokes.push({
          x1: g.cx,
          y1: g.cy,
          x2: g.cx + dirX * r1,
          y2: g.cy + dirY * r1,
          // Full stroke thickness is 2r; match it to the hub's diameter.
          r: g.centerR,
          weight: 1
        });
      }
      if (spokes.length) frame.spokes = spokes;
    }
    return frame;
  }

  // ---- Pattern 4: the old orbit, then group and expand into Pattern 1 ---
  const local = t - P4_START;
  if (local < P4_LEAD) {
    const u = smoothstep(local / P4_LEAD);
    const hubW = 1 - u;
    if (hubW > 0.001) {
      frame.disc = { x: g.cx, y: g.cy, r: g.centerR, weight: hubW };
    }
    const headU = smoothstep(Math.min(1, local / 0.4));
    frame.cursor.x = g.cx;
    frame.cursor.y = lerp(g.cy, g.cy - g.orbitR, headU);
    frame.cursorWeight = headU;
    return frame;
  }

  if (local < P4_LEAD + P4_ORBIT) {
    const orb = local - P4_LEAD;
    const angle = -Math.PI / 2 + (orb / 2) * TAU;
    frame.cursor.x = g.cx + Math.cos(angle) * g.orbitR;
    frame.cursor.y = g.cy + Math.sin(angle) * g.orbitR;
    frame.cursorWeight = 1;
    return frame;
  }

  if (local < P4_LEAD + P4_ORBIT + P4_GROUP) {
    const u = easeInOut((local - P4_LEAD - P4_ORBIT) / P4_GROUP);
    frame.cursor.x = g.cx;
    frame.cursor.y = lerp(g.cy - g.orbitR, g.cy, u);
    frame.cursorWeight = 1;
    return frame;
  }

  const expand = easeInOut((local - P4_LEAD - P4_ORBIT - P4_GROUP) / P4_EXPAND);
  frame.disc = {
    x: g.cx,
    y: g.cy,
    r: lerp(g.centerR, g.ringR, expand),
    weight: 1
  };
  frame.cursor.x = g.cx;
  frame.cursor.y = g.cy;
  frame.cursorWeight = 1 - smoothstep(Math.min(1, (local - P4_LEAD - P4_ORBIT - P4_GROUP) / 0.25));
  return frame;
}

// One shared field evaluator for the live draw.
function patternIntensityAt(px, py, frame, ringEdge) {
  let intensity = 0;

  const disc = frame.disc;
  if (disc && disc.weight > 0.001) {
    const dx = px - disc.x;
    const dy = py - disc.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < disc.r) {
      const v = (1 - d / disc.r) * disc.weight;
      if (v > intensity) intensity = v;
    }
  }

  const spokes = frame.spokes;
  if (spokes) {
    for (let i = 0; i < spokes.length; i++) {
      const s = spokes[i];
      if (px < Math.min(s.x1, s.x2) - s.r || px > Math.max(s.x1, s.x2) + s.r ||
          py < Math.min(s.y1, s.y2) - s.r || py > Math.max(s.y1, s.y2) + s.r) {
        continue;
      }
      const d = distToSegment(px, py, s.x1, s.y1, s.x2, s.y2);
      if (d < s.r) {
        const v = (1 - d / s.r) * s.weight;
        if (v > intensity) intensity = v;
      }
    }
  }

  const ring = frame.ring;
  if (ring && ring.weight > 0.001) {
    const dx = px - ring.x;
    const dy = py - ring.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > ring.inner - ringEdge && d < ring.outer + ringEdge) {
      const band = Math.min(
        ring.inner <= 0 ? 1 : (d - ring.inner) / ringEdge,
        (ring.outer - d) / ringEdge,
        1
      );
      const discProfile = Math.max(0, 1 - d / ring.outer);
      const u = ring.u || 0;
      let radial = band + ((discProfile - band) * (1 - smoothstep(u * 1.5)));
      if (radial < 0) radial = 0;
      let gapFade = 1;
      if (ring.gap > 0.001) {
        const ang = Math.atan2(dy, dx);
        let ad = Math.abs(((ang - ring.gapCenter + Math.PI) % TAU + TAU) % TAU - Math.PI);
        const half = ring.gap * 0.5;
        if (ad < half) gapFade = smoothstep(ad / half);
      }
      const v = radial * gapFade * ring.weight;
      if (v > intensity) intensity = v;
    }
  }

  return intensity;
}

// ---------------------------------------------------------------------------
// Renderer / pointer ownership
// ---------------------------------------------------------------------------

export function initProxyLoadingAscii({ canvas, container, isHidden, lowPower = false }) {
  if (!canvas || !container) return null;
  let ctx = null;
  try {
    ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
  } catch (e) {
    ctx = null;
  }
  const noop = { start() {}, stop() {}, seek() {}, step() { return null; }, state() { return null; } };
  if (!ctx) return noop;

  let dpr = 1;
  let cell = CELL;
  let w = 0;
  let h = 0;
  let cols = 0;
  let rows = 0;
  let g = createGeometry(1, 1);
  let patternT = 0;
  let running = false;
  let raf = 0;
  let lastDraw = 0;
  let headX = 0;
  let headY = 0;
  let lastTargetX = 0;
  let lastTargetY = 0;
  let trail = [];
  let cursorWeight = 1;
  let energy = 0;
  let following = false;
  let pointerInside = false;
  let idleTimer = 0;
  let mouseX = 0;
  let mouseY = 0;
  let observedOn = false;
  let retryTimer = 0;
  let tintLight = null;
  let baseRgb = '236, 236, 242';
  // Home-style crossfade: 1 = pattern, 0 = pointer. The pattern timeline is
  // frozen while the pointer owns the field, then resumes after the reverse
  // crossfade.
  let patternAlpha = 1;

  // Target 30fps on every profile; lowPower still cuts the backing-store DPR.
  const frameBudget = 1000 / 30 - 2;

  function resize() {
    const rect = container.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    w = Math.round(rect.width);
    h = Math.round(rect.height);
    dpr = lowPower ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    cell = CELL;
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    g = createGeometry(w, h);
    cols = Math.ceil(w / cell);
    rows = Math.ceil(h / cell);
    headX = clamp(headX, 0, w);
    headY = clamp(headY, 0, h);
    trail = [];
    lastTargetX = headX;
    lastTargetY = headY;
    return true;
  }

  function clearIdle() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = 0;
    }
  }

  function clearStartRetry() {
    if (retryTimer) {
      clearInterval(retryTimer);
      retryTimer = 0;
    }
  }

  // A loader may turn .on while the New Tab screen still covers the field
  // (display:none, 0x0). Retry until the field has a real box; the moment
  // start succeeds this clears itself.
  function scheduleStartRetry() {
    if (retryTimer || !observedOn) return;
    retryTimer = setInterval(() => {
      if (!observedOn) {
        clearStartRetry();
        return;
      }
      if (running) {
        clearStartRetry();
        return;
      }
      start();
    }, 120);
  }

  function resume() {
    idleTimer = 0;
    endFollow();
  }

  function wake() {
    lastDraw = 0;
  }

  function endFollow() {
    if (!following) return;
    following = false;
    pointerInside = false;
    clearIdle();
    wake();
  }

  function onPointerMove(e) {
    const rect = container.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < -6 || y < -6 || x > rect.width + 6 || y > rect.height + 6) return;
    mouseX = clamp(x, 0, rect.width);
    mouseY = clamp(y, 0, rect.height);
    pointerInside = true;
    if (!following) {
      following = true;
      // Put the cursor on the pointer. Carrying the paused pattern's trail
      // here drew a short bridge from the animation to the mouse.
      headX = mouseX;
      headY = mouseY;
      lastTargetX = mouseX;
      lastTargetY = mouseY;
      trail = [{ x: mouseX, y: mouseY, t: performance.now() }];
      energy = 0;
    }
    cursorWeight = 1;
    clearIdle();
    idleTimer = setTimeout(resume, IDLE_RESUME_MS);
    wake();
  }

  function onPointerLeave() {
    endFollow();
  }

  function seedHead() {
    const frame = patternAt(patternT, g);
    headX = frame.cursor.x;
    headY = frame.cursor.y;
    lastTargetX = headX;
    lastTargetY = headY;
    trail = [{ x: headX, y: headY, t: performance.now() }];
    cursorWeight = frame.cursorWeight;
    patternAlpha = 1;
  }

  // One cursor-field evaluator for the live draw. The taper matches the home
  // field: the whole trail is visible, thicker at the pointer.
  function cursorIntensityAt(px, py, headR, weight = cursorWeight) {
    if (weight <= 0.01 || !trail.length) return 0;
    let minNorm = Infinity;
    if (trail.length === 1) {
      const p = trail[0];
      const dx = px - p.x;
      const dy = py - p.y;
      minNorm = Math.sqrt(dx * dx + dy * dy) / headR;
    } else {
      const n = trail.length - 1;
      for (let i = 0; i < n; i++) {
        const a = trail[i];
        const b = trail[i + 1];
        if (px < Math.min(a.x, b.x) - headR || px > Math.max(a.x, b.x) + headR ||
            py < Math.min(a.y, b.y) - headR || py > Math.max(a.y, b.y) + headR) {
          continue;
        }
        const d = distToSegment(px, py, a.x, a.y, b.x, b.y);
        const nd = d / (headR * (TRAIL_TAPER_START + TRAIL_TAPER_RANGE * ((i + 0.5) / n)));
        if (nd < minNorm) minNorm = nd;
      }
    }
    return Math.max(0, 1 - minNorm) * weight;
  }

  function draw(now, frameScale) {
    if (!w || !h) return;
    const frame = patternAt(patternT, g);

    // Home-field handover: the pattern fades out under the pointer and fades
    // back in on idle, with no glyph capture in between.
    const targetAlpha = following ? 0 : 1;
    const blendRate = targetAlpha < patternAlpha ? 0.22 : 0.18;
    patternAlpha += (targetAlpha - patternAlpha) * (1 - Math.pow(1 - blendRate, frameScale));
    if (patternAlpha < 0.002) patternAlpha = 0;
    else if (patternAlpha > 0.998) patternAlpha = 1;

    const targetX = following ? mouseX : frame.cursor.x;
    const targetY = following ? mouseY : frame.cursor.y;

    const rawX = targetX - lastTargetX;
    const rawY = targetY - lastTargetY;
    lastTargetX = targetX;
    lastTargetY = targetY;
    const rawSpeed = Math.sqrt(rawX * rawX + rawY * rawY);
    const speedNorm = Math.min(1, rawSpeed / (26 * Math.max(0.5, cell / CELL)));
    const energyRate = speedNorm > energy ? 0.35 : 0.16;
    energy += (speedNorm - energy) * (1 - Math.pow(1 - energyRate, frameScale));

    const baseFollow = following ? 0.36 : 0.32;
    const follow = 1 - Math.pow(1 - (baseFollow + 0.30 * energy), frameScale);
    const headR = g.baseR * (1 + CURSOR_BREATHE * Math.sin(now * 0.0016));

    headX += (targetX - headX) * follow;
    headY += (targetY - headY) * follow;
    const trailMs = TRAIL_MS_BASE + TRAIL_MS_SPEED * energy;
    const cutoff = now - trailMs;
    trail.push({ x: headX, y: headY, t: now });
    while (trail.length > 2 && trail[0].t < cutoff) trail.shift();
    if (trail.length > MAX_TRAIL) trail.splice(0, trail.length - MAX_TRAIL);
    const last = trail[trail.length - 1];
    last.x = headX;
    last.y = headY;
    last.t = now;

    if (following) cursorWeight = 1;
    else {
      cursorWeight += (frame.cursorWeight - cursorWeight) * Math.min(1, 0.26 * frameScale);
      if (cursorWeight < 0.005) cursorWeight = 0;
      if (cursorWeight > 0.995) cursorWeight = 1;
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const include = (x0, y0, x1, y1) => {
      if (x0 < minX) minX = x0;
      if (y0 < minY) minY = y0;
      if (x1 > maxX) maxX = x1;
      if (y1 > maxY) maxY = y1;
    };
    if (cursorWeight > 0.01 && trail.length) {
      for (let i = 0; i < trail.length; i++) {
        const p = trail[i];
        if (p.x - headR < minX) minX = p.x - headR;
        if (p.y - headR < minY) minY = p.y - headR;
        if (p.x + headR > maxX) maxX = p.x + headR;
        if (p.y + headR > maxY) maxY = p.y + headR;
      }
    }
    const showPattern = patternAlpha > 0.001;
    let ringEdge = 0;
    if (showPattern) {
      if (frame.disc && frame.disc.weight > 0.001) {
        include(frame.disc.x - frame.disc.r, frame.disc.y - frame.disc.r,
          frame.disc.x + frame.disc.r, frame.disc.y + frame.disc.r);
      }
      if (frame.spokes) {
        for (let i = 0; i < frame.spokes.length; i++) {
          const s = frame.spokes[i];
          include(
            Math.min(s.x1, s.x2) - s.r, Math.min(s.y1, s.y2) - s.r,
            Math.max(s.x1, s.x2) + s.r, Math.max(s.y1, s.y2) + s.r
          );
        }
      }
      if (frame.ring && frame.ring.weight > 0.001) {
        ringEdge = Math.max(8, g.ringHalf * 0.34);
        const outer = frame.ring.outer + ringEdge;
        include(frame.ring.x - outer, frame.ring.y - outer,
          frame.ring.x + outer, frame.ring.y + outer);
      }
    }
    if (!isFinite(minX) || !isFinite(minY)) return;
    minX = Math.max(0, minX);
    minY = Math.max(0, minY);
    maxX = Math.min(w, maxX);
    maxY = Math.min(h, maxY);
    if (maxX <= minX || maxY <= minY) return;
    const c0 = Math.max(0, Math.floor(minX / cell) - 1);
    const c1 = Math.min(cols - 1, Math.ceil(maxX / cell) + 1);
    const r0 = Math.max(0, Math.floor(minY / cell) - 1);
    const r1 = Math.min(rows - 1, Math.ceil(maxY / cell) + 1);

    // The home field's ink and continuous alpha, cached per theme.
    const light = document.documentElement.classList.contains('light-mode');
    if (light !== tintLight) {
      tintLight = light;
      baseRgb = inkBase(light);
    }

    ctx.clearRect(0, 0, w, h);

    for (let r = r0; r <= r1; r++) {
      const py = r * cell + cell * 0.5;
      for (let c = c0; c <= c1; c++) {
        const px = c * cell + cell * 0.5;
        const pointerWeight = following ? 1 - patternAlpha : cursorWeight;
        let intensity = cursorIntensityAt(px, py, headR, pointerWeight);

        if (showPattern) {
          const pi = patternIntensityAt(px, py, frame, ringEdge) * patternAlpha;
          if (pi > intensity) intensity = pi;
        }

        if (intensity <= EDGE_INTENSITY) continue;
        const alpha = alphaFor(intensity);
        if (alpha <= ALPHA_MIN) continue;
        ctx.fillStyle = 'rgba(' + baseRgb + ', ' + alpha.toFixed(3) + ')';
        ctx.fillText(glyphFor(intensity), px, py);
      }
    }
  }

  function animate(now) {
    if (!running) return;
    raf = requestAnimationFrame(animate);
    if (isHidden() || (typeof document !== 'undefined' && document.hidden)) {
      following = false;
      pointerInside = false;
      clearIdle();
      lastDraw = 0;
      return;
    }
    if (lastDraw && now - lastDraw < frameBudget) return;
    const dt = lastDraw ? Math.min(120, Math.max(0, now - lastDraw)) : 16.7;
    lastDraw = now;
    if (!following) patternT = (patternT + dt / 1000) % T_LOOP;
    draw(now, clamp(dt / 16.67, 0.25, 3));
  }

  function start() {
    if (running) return;
    if (!resize()) {
      scheduleStartRetry();
      return;
    }
    clearStartRetry();
    patternT = 0;
    seedHead();
    running = true;
    lastDraw = 0;
    raf = requestAnimationFrame(animate);
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    clearStartRetry();
    clearIdle();
    following = false;
    pointerInside = false;
    patternAlpha = 1;
    lastDraw = 0;
    trail = [];
    // Free the backing bitmap while the field is off; the next start measures
    // again and recreates it. The listeners and observers stay cheap.
    if (canvas.width || canvas.height) {
      canvas.width = 0;
      canvas.height = 0;
    }
    w = 0;
    h = 0;
    cols = 0;
    rows = 0;
  }

  function syncVisibility() {
    const on = container.classList.contains('on');
    if (on === observedOn) return;
    observedOn = on;
    if (on) start();
    else stop();
  }

  const observer = new MutationObserver(syncVisibility);
  observer.observe(container, { attributes: true, attributeFilter: ['class'] });
  observedOn = container.classList.contains('on');

  // The loader can add .on while the field is still display:none because the
  // New Tab screen is covering it. The class observer cannot start a 0x0
  // field, so watch the box too: the first frame with a real size starts the
  // loop, and later size changes (fullscreen, toolbar height) reseat it.
  if (typeof ResizeObserver !== 'undefined') {
    const boxObserver = new ResizeObserver(() => {
      if (!observedOn) return;
      if (!running) start();
      else {
        resize();
        wake();
      }
    });
    boxObserver.observe(container);
  }

  container.addEventListener('mousemove', onPointerMove, { passive: true });
  container.addEventListener('mouseleave', onPointerLeave, { passive: true });
  container.addEventListener('mouseenter', () => {
    pointerInside = true;
  }, { passive: true });
  window.addEventListener('resize', () => {
    if (!resize()) return;
    if (observedOn && following) {
      mouseX = clamp(mouseX, 0, w);
      mouseY = clamp(mouseY, 0, h);
    }
    wake();
  });

  if (observedOn) start();

  // Diagnostics: seek/step draw synchronously even in a hidden tab, so a
  // pattern phase can be inspected without waiting on rAF scheduling.
  let manualNow = 0;
  function seek(t) {
    if (!resize()) return;
    following = false;
    pointerInside = false;
    patternAlpha = 1;
    clearIdle();
    patternT = ((Number(t) % T_LOOP) + T_LOOP) % T_LOOP;
    manualNow = performance.now();
    const frame = patternAt(patternT, g);
    headX = frame.cursor.x;
    headY = frame.cursor.y;
    lastTargetX = headX;
    lastTargetY = headY;
    trail = [{ x: headX, y: headY, t: performance.now() }];
    cursorWeight = frame.cursorWeight;
    lastDraw = 0;
    draw(performance.now(), 1);
  }

  function step(dtMs = 16.7) {
    if ((!w || !h) && !resize()) return null;
    const dt = clamp(Number(dtMs) || 16.7, 0, 120);
    manualNow = (manualNow || performance.now()) + dt;
    if (!following) patternT = (patternT + dt / 1000) % T_LOOP;
    draw(manualNow, clamp(dt / 16.67, 0.25, 3));
    return state();
  }

  function state() {
    return {
      time: patternT,
      following,
      pointerInside,
      cursorWeight,
      patternAlpha,
      head: { x: headX, y: headY },
      trail: trail.length,
      running,
      size: { w, h },
      geometry: g
    };
  }

  const controller = { start, stop, seek, step, state };
  window.__nexusLoadingAscii = controller;
  return controller;
}
