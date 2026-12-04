// Loading overlay for proxied pages.
//
// The page behind stays fully interactive: the overlay root is pointer-events:
// none and only the game bubble takes input. The roll, text, and bubble appear
// as soon as loading begins; the "Loading for / N seconds" text becomes
// "Loaded in / N seconds" when the frame finishes, and everything removes
// itself. If the user opens the game, the game fades out and is destroyed on
// load.

import { createAsciiFlappy } from './ascii-flappy.mjs';

const NOTE_AFTER_SECONDS = 10;
const BUBBLE_FADE_MS = 180;
const ROLL_FADE_DELAY_MS = 200;
const DOCK_DELAY_MS = 720;
const LOADED_HOLD_MS = 5000;
const LOADED_FADE_MS = 1200;

// The order in the original list is irregular (1, 2, 3, 5, 6, ...); this is
// every phrase, counted up, so a random pick is uniform.
const ENCOURAGEMENTS = [
  'Loading, hang tight.',
  'Getting things ready.',
  'One moment, please.',
  'Almost ready.',
  'Preparing your page.',
  'Just a little longer.',
  'Thanks for your patience.',
  'Getting everything set.',
  'Hold tight for a moment.',
  'Working on it.',
  'Loading in progress.',
  'Please stay with us.',
  'Your content is loading.',
  'Just getting started.',
  'Thanks for hanging in.',
  'Almost good to go.',
  'Loading behind the scenes.',
  'Please wait a bit.',
  "It's still working, hang on.",
  'Ready in a moment.',
  'Hang tight, please.',
  'This may take a moment.',
  "It's almost ready.",
  'Still getting ready.',
  'A moment more, thanks.',
  'Please bear with us.',
  'Your content is on its way.',
  'We’ll be ready shortly.',
  'Thanks for sticking around.',
  'Please hang in there.'
];

export function initProxyLoader(root) {
  const noop = { begin() {}, end() {}, hide() {}, dismissBubble() {}, isShowing() { return false; } };
  if (!root) return noop;

  const center = root.querySelector('#loader-center');
  const labelEl = root.querySelector('#loader-label');
  const timerEl = root.querySelector('#loader-timer');
  const rollEl = root.querySelector('#loader-roll');
  const noteEl = root.querySelector('#loader-note');
  const noteLeadEl = root.querySelector('#loader-note-lead');
  const notePhraseEl = root.querySelector('#loader-note-phrase');
  const bubble = root.querySelector('#loader-bubble');
  const gameMount = root.querySelector('#loader-game');
  if (!center || !labelEl || !timerEl || !noteEl || !noteLeadEl || !notePhraseEl || !bubble || !gameMount) return noop;

  let session = 0;
  let currentTab = null;
  let startedAt = 0;
  let searchLoad = false;
  let shown = false;
  let leaving = false;
  let clockTimer = null;
  let game = null;
  let lastPhrase = -1;

  // ---- bubble motion -----------------------------------------------------
  let bubbleRaf = 0;
  let bubbleLast = 0;
  let bx = 0;
  let by = 0;
  let vx = 0;
  let vy = 0;
  let bubbleTop = 8;
  let bubbleDismissed = false;
  let bubbleFadeTimer = null;

  // The bubble lives in the page, below the proxy HUD, never over the tabs and
  // address bar. The bottom edge is the browser window, less an 8px margin.
  function bubbleTopLimit() {
    const chrome = document.getElementById('proxy-chrome');
    const bottom = chrome ? chrome.getBoundingClientRect().bottom : 0;
    return Math.max(8, bottom + 8);
  }

  function bubbleTick(ts) {
    bubbleRaf = 0;
    if (!shown || leaving || !bubble.classList.contains('is-visible')) return;
    const dt = bubbleLast ? Math.min(0.05, (ts - bubbleLast) / 1000) : 0;
    bubbleLast = ts;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const size = bubble.offsetWidth || 72;
    const maxX = Math.max(8, w - size - 8);
    const maxY = Math.max(8, h - size - 8);
    const minY = Math.min(bubbleTop, maxY);
    bx += vx * dt;
    by += vy * dt;
    if (bx < 8) { bx = 8; vx = Math.abs(vx); }
    if (by < minY) { by = minY; vy = Math.abs(vy); }
    if (bx > maxX) { bx = maxX; vx = -Math.abs(vx); }
    if (by > maxY) { by = maxY; vy = -Math.abs(vy); }
    bubble.style.transform = 'translate3d(' + bx.toFixed(1) + 'px,' + by.toFixed(1) + 'px,0)';
    bubbleRaf = requestAnimationFrame(bubbleTick);
  }

  function startBubble() {
    if (bubbleDismissed) return;
    if (bubbleFadeTimer) { clearTimeout(bubbleFadeTimer); bubbleFadeTimer = null; }
    bubble.classList.remove('is-fading');
    bubble.hidden = false;
    bubble.classList.add('is-visible');
    const w = window.innerWidth;
    const h = window.innerHeight;
    const size = bubble.offsetWidth || 72;
    const maxY = Math.max(8, h - size - 8);
    bubbleTop = Math.min(bubbleTopLimit(), maxY);
    bx = Math.max(16, Math.min(w - size - 16, w * 0.18));
    by = Math.max(bubbleTop, Math.min(maxY, h * 0.68));
    const angle = Math.random() * Math.PI * 2;
    const speed = 30 + Math.random() * 14;
    vx = Math.cos(angle) * speed;
    vy = Math.sin(angle) * speed;
    if (Math.abs(vx) < 14) vx = vx < 0 ? -14 : 14;
    if (Math.abs(vy) < 14) vy = vy < 0 ? -14 : 14;
    bubble.style.transform = 'translate3d(' + bx.toFixed(1) + 'px,' + by.toFixed(1) + 'px,0)';
    bubbleLast = 0;
    if (!bubbleRaf) bubbleRaf = requestAnimationFrame(bubbleTick);
  }

  function stopBubble() {
    if (bubbleFadeTimer) { clearTimeout(bubbleFadeTimer); bubbleFadeTimer = null; }
    bubble.classList.remove('is-visible', 'is-fading');
    bubble.hidden = true;
    if (bubbleRaf) cancelAnimationFrame(bubbleRaf);
    bubbleRaf = 0;
  }

  // The game bubble leaves first on load; keep it displayed for the opacity
  // transition instead of hiding it in the same frame as the other elements.
  function fadeBubbleOut() {
    if (!bubble.classList.contains('is-visible')) {
      stopBubble();
      return;
    }
    if (bubbleRaf) cancelAnimationFrame(bubbleRaf);
    bubbleRaf = 0;
    bubble.classList.add('is-fading');
    if (bubbleFadeTimer) clearTimeout(bubbleFadeTimer);
    bubbleFadeTimer = setTimeout(() => {
      bubbleFadeTimer = null;
      stopBubble();
    }, BUBBLE_FADE_MS);
  }

  // The game tab is a game that has started; the loader bubble is no longer a
  // shortcut. Keep it hidden for this loading session (resizes must not bring
  // it back).
  function dismissBubble() {
    bubbleDismissed = true;
    stopBubble();
  }

  // ---- text --------------------------------------------------------------
  function pickPhrase() {
    if (ENCOURAGEMENTS.length === 1) return ENCOURAGEMENTS[0];
    let i = lastPhrase;
    while (i === lastPhrase) i = Math.floor(Math.random() * ENCOURAGEMENTS.length);
    lastPhrase = i;
    return ENCOURAGEMENTS[i];
  }

  function secondsNow() {
    return Math.max(1, Math.floor((Date.now() - startedAt) / 1000));
  }

  function updateClock() {
    if (!shown) return;
    const secs = secondsNow();
    timerEl.textContent = secs + ' seconds';
    if (secs >= NOTE_AFTER_SECONDS && noteEl.hidden && !game) {
      const lead = searchLoad
        ? 'Loading is taking longer than normal.'
        : 'Loading pages can take up to two minutes.';
      noteLeadEl.textContent = lead;
      notePhraseEl.textContent = pickPhrase();
      notePhraseEl.classList.remove('is-fading-in');
      noteEl.hidden = false;
      void notePhraseEl.offsetWidth;
      notePhraseEl.classList.add('is-fading-in');
    }
  }

  function dockCenter() {
    if (center.classList.contains('is-docked')) return;
    const first = center.getBoundingClientRect();
    center.classList.add('is-docked');
    const last = center.getBoundingClientRect();
    if (typeof center.animate === 'function' && first.width && last.width) {
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      try {
        center.animate(
          [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'translate(0,0)' }],
          { duration: 720, easing: 'cubic-bezier(.2,.86,.25,1)' }
        );
      } catch (e) {}
    }
  }

  // ---- game --------------------------------------------------------------
  function openGame() {
    if (!shown || leaving || game) return;
    dockCenter();
    noteEl.hidden = true;
    rollEl.style.display = 'none';
    // The game is a window now, so the docked loading timer stays visible and
    // useful; only the floating bubble needs to stop while the card is up.
    stopBubble();
    gameMount.classList.remove('is-leaving');
    gameMount.classList.add('on');
    game = createAsciiFlappy(gameMount, {
      mode: 'loading',
      isActive: () => !!game && shown && !leaving,
      onEscape: closeGame
    });
    // Let Space/arrow keys control the game immediately; clicking the URL bar
    // or any other UI control moves focus back out to that control.
    if (game && game.root && game.root.focus) {
      try { game.root.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function resumeLoaderUi() {
    if (!shown || leaving) return;
    startBubble();
  }

  function closeGame(immediate) {
    const current = game;
    game = null;
    if (!current) return;
    if (immediate) {
      current.destroy();
      gameMount.classList.remove('on', 'is-leaving');
      resumeLoaderUi();
      return;
    }
    gameMount.classList.add('is-leaving');
    setTimeout(() => {
      current.destroy();
      gameMount.classList.remove('on', 'is-leaving');
      resumeLoaderUi();
    }, 340);
  }

  bubble.addEventListener('click', openGame);
  bubble.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openGame();
    }
  });

  // ---- visibility --------------------------------------------------------
  function show() {
    if (shown || leaving) return;
    shown = true;
    root.classList.remove('is-fading');
    root.classList.add('on');
    root.setAttribute('aria-hidden', 'false');
    center.classList.remove('is-docked', 'is-loaded');
    rollEl.style.display = '';
    labelEl.textContent = 'Loading for';
    noteEl.hidden = true;
    notePhraseEl.classList.remove('is-fading-in');
    delete noteEl.dataset.ready;
    updateClock();
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(updateClock, 250);
    startBubble();
  }

  function clearTimers() {
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = null;
  }

  function reset() {
    clearTimers();
    stopBubble();
    bubbleDismissed = false;
    shown = false;
    closeGame(true);
    leaving = false;
    currentTab = null;
    root.classList.remove('on', 'is-fading');
    root.setAttribute('aria-hidden', 'true');
    center.classList.remove('is-docked', 'is-loaded');
    noteEl.hidden = true;
    notePhraseEl.classList.remove('is-fading-in');
    delete noteEl.dataset.ready;
    labelEl.textContent = 'Loading for';
    timerEl.textContent = '0 seconds';
    rollEl.style.display = '';
    gameMount.classList.remove('on', 'is-leaving');
  }

  function begin(opts) {
    const tabId = opts && opts.tabId != null ? opts.tabId : null;
    const at = opts && opts.startedAt ? opts.startedAt : Date.now();
    if (shown && !leaving && tabId === currentTab) {
      startedAt = at;
      searchLoad = !!(opts && opts.search);
      updateClock();
      return;
    }
    ++session;
    reset();
    currentTab = tabId;
    startedAt = at;
    searchLoad = !!(opts && opts.search);
    // No start delay: the roll, timer text, and game bubble are useful the
    // moment a frame starts loading, not only after a fast page has finished.
    show();
  }

  function end(tabId) {
    if (tabId != null && tabId !== currentTab) return;
    const mySession = session;
    clearTimers();
    if (leaving) return;
    if (!shown) {
      reset();
      return;
    }
    leaving = true;
    const secs = secondsNow();
    labelEl.textContent = 'Loaded in';
    timerEl.textContent = secs + ' seconds';
    noteEl.hidden = true;
    notePhraseEl.classList.remove('is-fading-in');
    // The game bubble fades first, then the roll, then the loaded text docks.
    fadeBubbleOut();
    closeGame(false);
    setTimeout(() => {
      if (session !== mySession) return;
      center.classList.add('is-loaded');
    }, ROLL_FADE_DELAY_MS);
    setTimeout(() => {
      if (session !== mySession) return;
      dockCenter();
    }, DOCK_DELAY_MS);
    // Keep "Loaded in" up for five seconds before the slow fade.
    setTimeout(() => {
      if (session !== mySession) return;
      root.classList.add('is-fading');
      root.setAttribute('aria-hidden', 'true');
    }, LOADED_HOLD_MS);
    setTimeout(() => {
      if (session !== mySession) return;
      reset();
    }, LOADED_HOLD_MS + LOADED_FADE_MS);
  }

  function hide() {
    session++;
    reset();
  }

  window.addEventListener('resize', () => {
    if (shown && !leaving && !game && !bubbleDismissed) startBubble();
  });

  return {
    begin,
    end,
    hide,
    dismissBubble,
    isShowing() { return shown; }
  };
}
