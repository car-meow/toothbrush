// ASCII Flappy Bird. One implementation for both places it is used:
//   - the overlay that fades in during a slow page load
//   - the "nexus://flappy" tab opened from the chrome game button
// The game is only animated while it is actually visible (rAF is stopped when
// paused or when the bird has fallen), and destroy() removes every listener.

const HISCORE_KEY = 'nexus-flappy-hiscore';

// ---- ASCII art (all monospace, one cell per character) --------------------
const START_ART = [
  '      _ _      _      _              _             _   ',
  '  ___| (_) ___| | __ | |_ ___    ___| |_ __ _ _ __| |_ ',
  ' / __| | |/ __| |/ / | __/ _ \\  / __| __/ _` | \'__| __|',
  '| (__| | | (__|   <  | || (_) | \\__ \\ || (_| | |  | |_ ',
  ' \\___|_|_|\\___|_|\\_\\  \\__\\___/  |___/\\__\\__,_|_|   \\__|',
  '                                                       '
];

const RETRY_ART = [
  '      _ _      _      _                   _              ',
  '  ___| (_) ___| | __ | |_ ___    _ __ ___| |_ _ __ _   _ ',
  ' / __| | |/ __| |/ / | __/ _ \\  | \'__/ _ \\ __| \'__| | | |',
  '| (__| | | (__|   <  | || (_) | | | |  __/ |_| |  | |_| |',
  ' \\___|_|_|\\___|_|\\_\\  \\__\\___/  |_|  \\___|\\__|_|   \\__, |',
  '                                                   |___/ '
];

const SCORE_ART = [
  '                          ',
  ' ___  ___ ___  _ __ ___ _ ',
  '/ __|/ __/ _ \\| \'__/ _ (_)',
  '\\__ \\ (_| (_) | | |  __/_ ',
  '|___/\\___\\___/|_|  \\___(_)',
  '                          '
];

const HISCORE_ART = [
  ' _     _                                ',
  '| |__ (_)      ___  ___ ___  _ __ ___ _ ',
  '| \'_ \\| |_____/ __|/ __/ _ \\| \'__/ _ (_)',
  '| | | | |_____\\__ \\ (_| (_) | | |  __/_ ',
  '|_| |_|_|     |___/\\___\\___/|_|  \\___(_)',
  '                                        '
];

const DIGITS = {
  0: ['   ___  ', ' / _ \\ ', '| | | |', '| |_| |', ' \\___/ ', '       '],
  1: [' _ ', '/ |', '| |', '| |', '|_|', '   '],
  2: ['  ____  ', '|___ \\ ', '  __) |', ' / __/ ', '|_____|', '       '],
  3: ['  _____ ', '|___ / ', '  |_ \\ ', ' ___) |', '|____/ ', '       '],
  4: [' _  _   ', '| || |  ', '| || |_ ', '|__   _|', '   |_|  ', '        '],
  5: ['  ____  ', '| ___| ', '|___ \\ ', ' ___) |', '|____/ ', '       '],
  6: ['   __   ', ' / /_  ', '| \'_ \\ ', '| (_) |', ' \\___/ ', '       '],
  7: ['  _____ ', '|___  |', '   / / ', '  / /  ', ' /_/   ', '       '],
  8: ['   ___  ', ' ( _ ) ', ' / _ \\ ', '| (_) |', ' \\___/ ', '       '],
  9: ['   ___  ', ' / _ \\ ', '| (_) |', ' \\__, |', '   /_/ ', '       ']
};

// Three sprites. A click holds the flap sprite for FLAP_HOLD_MS; death wins
// over both until begin() restarts the run.
// Idle and flap are swapped by request: the wing-up art is the resting pose,
// and a click briefly shows the wing-down pose.
const BIRD_IDLE = [
  ' \\|/',
  '( ->',
  '  ^'
].join('\n');
const BIRD_FLAP = [
  ' __',
  '( ^>',
  ' /|\\'
].join('\n');
const BIRD_DEAD = [
  '  __',
  '/( x>\\',
  ' -^-'
].join('\n');

// ---- helpers -------------------------------------------------------------
function joinBlocks(blocks, gap) {
  const widthOf = block => block.reduce((max, line) => Math.max(max, line.length), 0);
  const height = blocks.reduce((max, block) => Math.max(max, block.length), 0);
  const widths = blocks.map(widthOf);
  const out = [];
  for (let i = 0; i < height; i++) {
    out.push(blocks.map((block, b) => String(block[i] || '').padEnd(widths[b], ' ')).join(gap || ' '));
  }
  return out.join('\n');
}

function digitBlock(value) {
  const chars = String(Math.max(0, value | 0)).split('');
  const lines = [];
  for (let i = 0; i < 6; i++) {
    lines.push(chars.map(d => (DIGITS[d] || DIGITS[0])[i].padEnd(8, ' ')).join(' '));
  }
  return lines;
}

function readHiscore() {
  try {
    const n = parseInt(localStorage.getItem(HISCORE_KEY) || '0', 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch (e) {
    return 0;
  }
}

function writeHiscore(value) {
  try { localStorage.setItem(HISCORE_KEY, String(value)); } catch (e) {}
}

function nowMs() {
  return (typeof performance !== 'undefined' && performance.now)
    ? performance.now()
    : Date.now();
}

function detectLowPowerDevice() {
  try {
    const ua = String(navigator.userAgent || '');
    const cores = Number(navigator.hardwareConcurrency) || 8;
    const memory = Number(navigator.deviceMemory) || 8;
    return /CrOS/i.test(ua) || cores <= 4 || memory <= 4;
  } catch (e) {
    return false;
  }
}

// ---- game ----------------------------------------------------------------
export function createAsciiFlappy(mount, options = {}) {
  if (!mount) return null;
  const doc = mount.ownerDocument;
  const isActive = typeof options.isActive === 'function' ? options.isActive : () => true;
  // The loading overlay is a window over live UI; the game tab fills its tab.
  const loaderMode = options.mode === 'loading';
  // 30fps is enough for ASCII and leaves headroom for the page load. The
  // low-power path also drops the full-screen frosted backdrop and shrinks the
  // playfield, which are the two costs that hurt Chromebook-class hardware.
  const targetFps = Math.min(30, Math.max(24, Number(options.fps) || 30));
  const lowPower = options.lowPower != null
    ? !!options.lowPower
    : detectLowPowerDevice();

  // Low-power devices get a smaller scene: fewer glyphs and pipes to paint
  // without changing the play area's proportions or the 30fps loop.
  const COLS = lowPower ? 56 : 88;
  const ROWS = lowPower ? 14 : 22;
  // Reserved, empty band above the playfield for the score/high-score art.
  const HEADER_ROWS = 6;
  // The start/retry art sits below the playfield, never over it. Both messages
  // use the same six-row block so the playfield does not move when one swaps
  // for the other or when both hide during a run.
  const ACTION_TEXT_ROWS = 6;
  const ACTION_FONT_EM = 0.8;
  const ACTION_LINE_HEIGHT = 1.15;
  const FLAP_HOLD_MS = 200;
  const FRAME_MS = 1000 / targetFps;
  const GRAVITY = 26;
  const JUMP = -8.6;
  const PIPE_SPEED = 11;
  const PIPE_GAP = 7.2;
  const PIPE_EVERY = 25;
  const PIPE_W = 6;
  const BIRD_COL = 16;
  const BIRD_W = 4.2;
  const BIRD_H = 2.1;

  const root = doc.createElement('div');
  root.className = 'flappy';
  root.tabIndex = 0;
  root.setAttribute('role', 'application');
  root.setAttribute('aria-label', 'ASCII Flappy Bird');
  root.classList.toggle('flappy-loader', loaderMode);
  root.classList.toggle('flappy-low-power', lowPower);

  const world = doc.createElement('div');
  world.className = 'flappy-world';
  const field = doc.createElement('div');
  field.className = 'flappy-field';
  const pipesBox = doc.createElement('div');
  pipesBox.className = 'flappy-pipes';

  const birdEl = doc.createElement('pre');
  birdEl.className = 'flappy-bird';
  birdEl.textContent = BIRD_IDLE;

  const hud = doc.createElement('div');
  hud.className = 'flappy-hud';
  const scoreEl = doc.createElement('pre');
  scoreEl.className = 'flappy-score';
  const hiscoreEl = doc.createElement('pre');
  hiscoreEl.className = 'flappy-hiscore';
  hud.append(scoreEl, hiscoreEl);

  const startEl = doc.createElement('pre');
  startEl.className = 'flappy-start';
  const startText = doc.createElement('span');
  startText.className = 'flappy-start-text';
  startText.textContent = START_ART.join('\n');
  startEl.appendChild(startText);
  const retryEl = doc.createElement('pre');
  retryEl.className = 'flappy-retry';
  const retryText = doc.createElement('span');
  retryText.className = 'flappy-retry-text';
  retryText.textContent = RETRY_ART.join('\n');
  retryEl.appendChild(retryText);

  // The start/retry messages are a sibling of the playfield, so they need no
  // opaque cover and no gap cut into the scene. They occupy their own band
  // below the field, mirroring the score/high-score band above it.
  const messagesEl = doc.createElement('div');
  messagesEl.className = 'flappy-messages';
  messagesEl.append(startEl, retryEl);

  field.append(pipesBox, birdEl);
  world.append(field, hud, messagesEl);
  root.appendChild(world);
  mount.appendChild(root);

  let cellW = 8;
  let cellH = 15;
  // Characters in the bundled typewriter face are not necessarily 0.6em wide.
  // Measure the real advance so a sprite column lines up with its art; the
  // fallback is used until the font is ready.
  let advanceRatio = 0.6;
  let birdY = ROWS / 2;
  let vy = 0;
  let state = 'idle'; // idle | playing | dead | fallen
  let sprite = 'idle'; // idle | flap | dead
  let flapTimer = 0;
  let score = 0;
  let hi = readHiscore();
  let pipes = [];
  let rafId = 0;
  let lastTs = 0;
  let lastFrame = 0;
  let lastScoreShown = -1;
  let lastHiShown = -1;
  let destroyed = false;
  let paused = false;

  // Pipe art: same font size as the bird, generated once per pipe.
  function pipeArt(rows) {
    const top = '|____|';
    const body = '|    |';
    const bottom = '|____|';
    const count = Math.max(2, Math.round(rows));
    const lines = [top];
    for (let i = 1; i < count - 1; i++) lines.push(body);
    lines.push(bottom);
    return lines.join('\n');
  }

  function randomGapTop() {
    return 2 + Math.floor(Math.random() * Math.max(1, ROWS - PIPE_GAP - 4));
  }

  function updateHud() {
    if (lastScoreShown !== score) {
      scoreEl.textContent = joinBlocks([SCORE_ART, digitBlock(score)]);
      lastScoreShown = score;
    }
    if (lastHiShown !== hi) {
      hiscoreEl.textContent = joinBlocks([HISCORE_ART, digitBlock(hi)]);
      lastHiShown = hi;
    }
  }

  function setSprite(next) {
    if (sprite === next) return;
    sprite = next;
    birdEl.textContent = next === 'flap' ? BIRD_FLAP : next === 'dead' ? BIRD_DEAD : BIRD_IDLE;
  }

  function clearFlapTimer() {
    if (flapTimer) {
      clearTimeout(flapTimer);
      flapTimer = 0;
    }
  }

  // Every click restarts the 0.2s hold; when it runs out the bird is idle.
  function flap() {
    if (state === 'dead') return;
    setSprite('flap');
    clearFlapTimer();
    flapTimer = setTimeout(() => {
      flapTimer = 0;
      if (!destroyed && state !== 'dead') setSprite('idle');
    }, FLAP_HOLD_MS);
  }

  function setState(next) {
    state = next;
    root.classList.toggle('flappy-frozen', next === 'dead' || next === 'fallen');
    birdEl.classList.toggle('is-live', next === 'playing');
    startEl.style.display = next === 'idle' ? '' : 'none';
    retryEl.style.display = next === 'fallen' ? '' : 'none';
    scoreEl.style.display = next === 'playing' ? '' : 'none';
    hiscoreEl.style.display = next === 'playing' ? 'none' : '';
    updateHud();
  }

  function clearPipes() {
    for (const p of pipes) {
      p.topEl.remove();
      p.botEl.remove();
    }
    pipes = [];
  }

  function addPipe(x, gapTop, animate = false) {
    const topEl = doc.createElement('pre');
    topEl.className = 'flappy-pipe flappy-pipe-top';
    topEl.textContent = pipeArt(Math.max(1, Math.round(gapTop)));
    const botEl = doc.createElement('pre');
    botEl.className = 'flappy-pipe flappy-pipe-bottom';
    const bottomRows = Math.max(1, Math.round(ROWS - gapTop - PIPE_GAP));
    botEl.textContent = pipeArt(bottomRows);
    pipesBox.append(topEl, botEl);
    const p = {
      x,
      startX: x,
      startedAt: nowMs(),
      pausedAt: 0,
      gapTop,
      topEl,
      botEl,
      scored: false
    };
    pipes.push(p);
    if (animate) animatePipe(p);
    return p;
  }

  // Pipe motion is a compositor animation, not a style write every frame. The
  // game clock still derives p.x from the same start/time/speed, so collision
  // and scoring stay aligned even when a frame is late.
  function animatePipe(p) {
    const endX = -PIPE_W - 3;
    const duration = Math.max(250, ((p.startX - endX) / PIPE_SPEED) * 1000);
    for (const [el, y] of [[p.topEl, 0], [p.botEl, (p.gapTop + PIPE_GAP) * cellH]]) {
      el.style.setProperty('--pipe-from', (p.startX * cellW).toFixed(2) + 'px');
      el.style.setProperty('--pipe-to', (endX * cellW).toFixed(2) + 'px');
      el.style.setProperty('--pipe-y', y.toFixed(2) + 'px');
      el.style.setProperty('--pipe-duration', duration.toFixed(0) + 'ms');
      el.classList.add('is-animated');
    }
  }

  function settleFrozenPipes() {
    if (state !== 'dead' && state !== 'fallen') return;
    for (const p of pipes) {
      for (const el of [p.topEl, p.botEl]) {
        el.classList.remove('is-animated');
        el.style.animation = 'none';
      }
    }
  }

  function resyncPipeAnimations() {
    if (destroyed || paused || state !== 'playing' || !pipes.length) return;
    const now = nowMs();
    for (const p of pipes) {
      // Keep the clock position continuous, then restart the compositor
      // animation from that position with the new cell size.
      const currentX = p.startX - PIPE_SPEED * ((now - p.startedAt) / 1000);
      p.startX = currentX;
      p.x = currentX;
      p.startedAt = now;
      for (const el of [p.topEl, p.botEl]) {
        el.classList.remove('is-animated');
        el.style.animation = 'none';
      }
    }
    // Reflow once so re-adding the class restarts the keyframes instead of
    // leaving the old pixel offsets in place.
    if (pipes[0]) void pipes[0].topEl.offsetWidth;
    for (const p of pipes) {
      for (const el of [p.topEl, p.botEl]) el.style.animation = '';
      animatePipe(p);
    }
  }

  function place() {
    const tx = (x) => 'translate3d(' + (x * cellW).toFixed(2) + 'px,';
    for (const p of pipes) {
      if (p.topEl.classList.contains('is-animated')) continue;
      p.topEl.style.transform = tx(p.x) + '0px,0)';
      p.botEl.style.transform = tx(p.x) + (p.gapTop + PIPE_GAP) * cellH + 'px,0)';
    }
    birdEl.style.transform = tx(BIRD_COL) + (birdY * cellH).toFixed(2) + 'px,0)';
  }

  // A hidden 100px row of M's gives the font's real advance in em. The probe
  // inherits .flappy's family, so it measures exactly what the art uses.
  const probe = doc.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.textContent = 'MMMMMMMMMMMMMMMMMMMM';
  probe.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre;font-size:100px;line-height:1;';
  root.appendChild(probe);

  function measureAdvance() {
    try {
      // offsetWidth is a layout measurement, so an ancestor's transform (the
      // loader's entry scale animation) cannot shrink the measured advance.
      const width = probe.offsetWidth || probe.getBoundingClientRect().width;
      if (width > 0) {
        const ratio = width / 20 / 100;
        if (ratio > 0.3 && ratio < 1.2) advanceRatio = ratio;
      }
    } catch (e) {}
  }

  function layout() {
    measureAdvance();
    const w = mount.clientWidth || 800;
    const h = mount.clientHeight || 500;
    // While loading, keep the game a window that leaves the proxy UI and the
    // page around it usable instead of covering the whole viewport.
    const maxW = loaderMode ? Math.max(240, Math.min(w - 40, 760)) : w;
    const maxH = loaderMode ? Math.min(Math.max(220, h - 200), 440) : h;
    // The action band is sized as part of the game, not as an overlay, so the
    // font must shrink enough for the scene plus the message below it to fit.
    const actionCells = ACTION_TEXT_ROWS * ACTION_FONT_EM;
    const fs = Math.max(5, Math.min(26, (maxW - 20) / (COLS * advanceRatio), (maxH - 20) / ((HEADER_ROWS + ROWS + actionCells) * 1.15)));
    root.style.fontSize = fs.toFixed(2) + 'px';
    cellW = fs * advanceRatio;
    cellH = fs * 1.15;
    const width = (COLS * cellW).toFixed(2) + 'px';
    const fieldTop = HEADER_ROWS * cellH;
    const fieldHeight = ROWS * cellH;
    const actionHeight = ACTION_TEXT_ROWS * fs * ACTION_FONT_EM * ACTION_LINE_HEIGHT;
    world.style.width = width;
    world.style.height = (fieldTop + fieldHeight + actionHeight).toFixed(2) + 'px';
    field.style.top = fieldTop.toFixed(2) + 'px';
    field.style.width = width;
    field.style.height = fieldHeight.toFixed(2) + 'px';
    messagesEl.style.top = (fieldTop + fieldHeight).toFixed(2) + 'px';
    messagesEl.style.width = width;
    messagesEl.style.height = actionHeight.toFixed(2) + 'px';
    settleFrozenPipes();
    resyncPipeAnimations();
    place();
  }

  function resetIdle() {
    clearFlapTimer();
    clearPipes();
    score = 0;
    vy = 0;
    birdY = ROWS * 0.46;
    addPipe(COLS * 0.62, randomGapTop());
    addPipe(COLS * 0.62 + PIPE_EVERY, randomGapTop());
    setState('idle');
    setSprite('idle');
    place();
  }

  function begin() {
    clearFlapTimer();
    clearPipes();
    score = 0;
    vy = JUMP * 0.55;
    birdY = ROWS * 0.42;
    addPipe(COLS * 0.85, randomGapTop(), true);
    addPipe(COLS * 0.85 + PIPE_EVERY, randomGapTop(), true);
    setState('playing');
    setSprite('idle');
    paused = false;
    root.classList.remove('flappy-paused');
    ensureLoop();
  }

  function die() {
    if (state !== 'playing') return;
    if (score > hi) {
      hi = score;
      writeHiscore(hi);
    }
    state = 'dead';
    clearFlapTimer();
    setSprite('dead');
    setState('dead');
  }

  function update(dt, now) {
    if (state === 'playing') {
      vy += GRAVITY * dt;
      birdY += vy * dt;
      if (birdY < 0) { birdY = 0; vy = 0; }
      for (const p of pipes) {
        p.x = p.startX - PIPE_SPEED * ((now - p.startedAt) / 1000);
      }

      const newest = pipes[pipes.length - 1];
      if (!newest || newest.x < COLS - PIPE_EVERY) addPipe(COLS + 2, randomGapTop(), true);
      while (pipes.length && pipes[0].x + PIPE_W < -3) {
        pipes[0].topEl.remove();
        pipes[0].botEl.remove();
        pipes.shift();
      }

      for (const p of pipes) {
        if (!p.scored && p.x + PIPE_W < BIRD_COL) {
          p.scored = true;
          score++;
          updateHud();
        }
      }

      const left = BIRD_COL + 0.4;
      const right = BIRD_COL + BIRD_W;
      const top = birdY + 0.35;
      const bottom = birdY + BIRD_H;
      for (const p of pipes) {
        if (right > p.x + 0.2 && left < p.x + PIPE_W - 0.2 &&
            (top < p.gapTop || bottom > p.gapTop + PIPE_GAP)) {
          die();
          break;
        }
      }
      if (state === 'playing' && birdY > ROWS - 0.4) die();
    } else if (state === 'dead') {
      vy += GRAVITY * dt;
      birdY += vy * dt;
      if (birdY > ROWS + 2) {
        state = 'fallen';
        setState('fallen');
      }
    }
    place();
  }

  function tick(ts) {
    rafId = 0;
    if (destroyed || paused || !isActive() || !root.isConnected) return;
    // Aim for 30fps but tolerate the 144Hz/120Hz frame grid: a strict 33.3ms
    // gate rounds down to 28.8fps on a 144Hz display. Allowing one early frame
    // keeps the loop at 30+ on high-refresh panels and still at 30 on a 60Hz
    // Chromebook.
    if (ts - lastFrame < FRAME_MS * 0.8) {
      rafId = requestAnimationFrame(tick);
      return;
    }
    // Match the pipe clock's real elapsed time closely enough that bird and
    // pipes stay in sync down to the 10fps floor a loaded Chromebook can hit.
    const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0;
    lastTs = ts;
    lastFrame = ts;
    update(dt, ts);
    if (state === 'playing' || state === 'dead') {
      rafId = requestAnimationFrame(tick);
    }
  }

  function ensureLoop() {
    if (rafId || destroyed || paused || !isActive()) return;
    lastTs = 0;
    lastFrame = 0;
    rafId = requestAnimationFrame(tick);
  }

  function press() {
    if (!isActive()) return;
    if (state === 'idle' || state === 'fallen') begin();
    else if (state === 'playing') vy = JUMP;
    if (state === 'playing') flap();
  }

  function onPointer(e) {
    if (!isActive()) return;
    if (e.button != null && e.button !== 0) return;
    // The loading game sits on a full-viewport glass backdrop. A click outside
    // the card is not a flap: it dismisses the popup instead.
    if (typeof options.onOutsidePress === 'function' && !world.contains(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      options.onOutsidePress();
      return;
    }
    e.preventDefault();
    press();
    if (root.focus) root.focus({ preventScroll: true });
  }

  function onKey(e) {
    if (!isActive() || destroyed || !root.isConnected) return;
    if (e.key === 'Escape' && typeof options.onEscape === 'function') {
      e.preventDefault();
      options.onEscape();
      return;
    }
    const el = doc.activeElement;
    // A focused UI control keeps its own keys (Space on a button, typing in a
    // field); the game only owns keys when it has focus or nothing else does.
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' ||
        el.tagName === 'BUTTON' || el.tagName === 'A' || el.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ' || e.key === 'Spacebar' || e.key === 'ArrowUp' || (e.key && e.key.length === 1)) {
      e.preventDefault();
      press();
    }
  }

  root.addEventListener('pointerdown', onPointer);
  window.addEventListener('keydown', onKey);

  let resizeObserver = null;
  if (window.ResizeObserver) {
    resizeObserver = new ResizeObserver(() => layout());
    resizeObserver.observe(mount);
  }
  window.addEventListener('resize', layout);

  // The first layout can run before swap-fonts finishes; re-measure once the
  // typewriter face is actually available so later positions use its advance.
  try {
    if (doc.fonts && doc.fonts.load) {
      doc.fonts.load('16px "Monospace Typewriter"').then(() => {
        if (destroyed) return;
        layout();
      }).catch(() => {});
    }
  } catch (e) {}

  function pauseGame() {
    if (destroyed) return;
    paused = true;
    const now = nowMs();
    for (const p of pipes) {
      if (!p.pausedAt) p.pausedAt = now;
    }
    root.classList.add('flappy-paused');
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    lastTs = 0;
    lastFrame = 0;
  }

  function resumeGame() {
    if (destroyed || doc.hidden) return;
    paused = false;
    const now = nowMs();
    for (const p of pipes) {
      if (p.pausedAt) {
        p.startedAt += now - p.pausedAt;
        p.pausedAt = 0;
      }
    }
    root.classList.remove('flappy-paused');
    // A tab layer is display:none until it is switched to, so the first
    // layout happens with a zero-sized mount. Re-measure on resume.
    layout();
    if (state === 'playing' || state === 'dead') ensureLoop();
  }

  function onVisibilityChange() {
    if (doc.hidden) {
      if (!paused) pauseGame();
    } else if (paused && isActive()) {
      resumeGame();
    }
  }
  doc.addEventListener('visibilitychange', onVisibilityChange);

  layout();
  resetIdle();

  return {
    root,
    restart: begin,
    pause: pauseGame,
    resume: resumeGame,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearFlapTimer();
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      if (resizeObserver) resizeObserver.disconnect();
      window.removeEventListener('resize', layout);
      window.removeEventListener('keydown', onKey);
      doc.removeEventListener('visibilitychange', onVisibilityChange);
      root.removeEventListener('pointerdown', onPointer);
      root.remove();
    }
  };
}
