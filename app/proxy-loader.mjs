// Loading overlay for proxied pages.
//
// The page behind stays interactive: the overlay root is pointer-events: none
// and only an open game takes input. The roll, text, and timer appear as soon
// as loading begins; the "Loading for / N seconds" text becomes "Loaded in /
// N seconds" when the frame finishes, and everything removes itself. A load
// started from the URL bar (a typed search or URL) opens the ASCII Flappy on
// its frosted backdrop without a click; clicking outside the game (or pressing
// Escape) closes it and brings the loading UI back. The game fades out and is
// destroyed when the page arrives.

import { createAsciiFlappy } from './ascii-flappy.mjs';

const NOTE_AFTER_SECONDS = 10;
const ROLL_FADE_DELAY_MS = 200;
const DOCK_DELAY_MS = 720;
const LOADED_HOLD_MS = 5000;
const LOADED_FADE_MS = 1200;
const AUTO_GAME_DELAY_MS = 120;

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
  const noop = { begin() {}, end() {}, hide() {}, isShowing() { return false; } };
  if (!root) return noop;

  const center = root.querySelector('#loader-center');
  const labelEl = root.querySelector('#loader-label');
  const timerEl = root.querySelector('#loader-timer');
  const rollEl = root.querySelector('#loader-roll');
  const noteEl = root.querySelector('#loader-note');
  const noteLeadEl = root.querySelector('#loader-note-lead');
  const notePhraseEl = root.querySelector('#loader-note-phrase');
  const gameMount = root.querySelector('#loader-game');
  if (!center || !labelEl || !timerEl || !noteEl || !noteLeadEl || !notePhraseEl || !gameMount) return noop;

  let session = 0;
  let currentTab = null;
  let startedAt = 0;
  let searchLoad = false;
  let shown = false;
  let leaving = false;
  let clockTimer = null;
  let game = null;
  let lastPhrase = -1;
  // The auto-opened game is a one-shot per loading session: closing it must
  // not make it pop back up on a resize, a tab switch, or a redirect.
  let autoGameUsed = false;
  let autoGameTimer = null;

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
      showNote();
    }
  }

  function showNote() {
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

  // The roll, label, timer, and encouragement are the loading state. The game
  // covers them while it is open; dismissing it puts that state back, centered
  // again, instead of leaving only the docked timer behind.
  function restoreLoaderUi() {
    if (!shown || leaving || game) return;
    undockCenter();
    rollEl.style.display = '';
    if (!notePhraseEl.textContent) {
      showNote();
    } else {
      noteEl.hidden = false;
      notePhraseEl.classList.remove('is-fading-in');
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

  // Closing the game returns the loading card to the middle of the page, where
  // the roll and encouragement live, rather than leaving it docked top-right.
  function undockCenter() {
    if (!center.classList.contains('is-docked')) return;
    const first = center.getBoundingClientRect();
    center.classList.remove('is-docked');
    const last = center.getBoundingClientRect();
    if (typeof center.animate === 'function' && first.width && last.width) {
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      try {
        center.animate(
          [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'translate(0,0)' }],
          { duration: 520, easing: 'cubic-bezier(.2,.86,.25,1)' }
        );
      } catch (e) {}
    }
  }

  // ---- game --------------------------------------------------------------
  function cancelAutoGame() {
    if (autoGameTimer) {
      clearTimeout(autoGameTimer);
      autoGameTimer = null;
    }
  }

  function openGame() {
    if (!shown || leaving || game) return;
    dockCenter();
    noteEl.hidden = true;
    notePhraseEl.classList.remove('is-fading-in');
    rollEl.style.display = 'none';
    gameMount.classList.remove('is-leaving');
    gameMount.classList.add('on');
    game = createAsciiFlappy(gameMount, {
      mode: 'loading',
      isActive: () => !!game && shown && !leaving,
      onOutsidePress: () => closeGame(false),
      onEscape: () => closeGame(false)
    });
    // Let Space/arrow keys control the game immediately; clicking the URL bar
    // or any other UI control moves focus back out to that control.
    if (game && game.root && game.root.focus) {
      try { game.root.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  // A load started from the URL bar opens the game on its own. The short delay
  // keeps a cache-fast load from flashing the card for a single frame.
  function scheduleAutoGame() {
    if (autoGameUsed || autoGameTimer || !shown || leaving) return;
    const mySession = session;
    autoGameTimer = setTimeout(() => {
      autoGameTimer = null;
      if (session !== mySession || !shown || leaving || game) return;
      autoGameUsed = true;
      openGame();
    }, AUTO_GAME_DELAY_MS);
  }

  function closeGame(immediate) {
    const current = game;
    game = null;
    if (!current) return;
    if (immediate) {
      current.destroy();
      gameMount.classList.remove('on', 'is-leaving');
      restoreLoaderUi();
      return;
    }
    const mySession = session;
    gameMount.classList.add('is-leaving');
    setTimeout(() => {
      current.destroy();
      if (session !== mySession) return;
      gameMount.classList.remove('on', 'is-leaving');
      restoreLoaderUi();
    }, 340);
  }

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
    notePhraseEl.textContent = '';
    notePhraseEl.classList.remove('is-fading-in');
    updateClock();
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(updateClock, 250);
  }

  function clearTimers() {
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = null;
  }

  function reset() {
    clearTimers();
    cancelAutoGame();
    shown = false;
    closeGame(true);
    leaving = false;
    currentTab = null;
    autoGameUsed = false;
    root.classList.remove('on', 'is-fading');
    root.setAttribute('aria-hidden', 'true');
    center.classList.remove('is-docked', 'is-loaded');
    noteEl.hidden = true;
    notePhraseEl.textContent = '';
    notePhraseEl.classList.remove('is-fading-in');
    labelEl.textContent = 'Loading for';
    timerEl.textContent = '0 seconds';
    rollEl.style.display = '';
    gameMount.classList.remove('on', 'is-leaving');
  }

  function begin(opts) {
    const tabId = opts && opts.tabId != null ? opts.tabId : null;
    const at = opts && opts.startedAt ? opts.startedAt : Date.now();
    // A redirect or a tab switch reports the same load again and must keep the
    // running session. An explicit navigation is a new load: restart so the
    // timer and the one-shot auto game are fresh even if the old page is still
    // spinning in this tab.
    const restart = !!(opts && opts.restart);
    if (!restart && shown && !leaving && tabId === currentTab) {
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
    // No start delay: the roll, timer text, and the loading state are useful
    // the moment a frame starts loading, not only after a fast page has finished.
    show();
    if (opts && opts.autoGame) scheduleAutoGame();
  }

  function end(tabId) {
    if (tabId != null && tabId !== currentTab) return;
    const mySession = session;
    clearTimers();
    cancelAutoGame();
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
    // The game fades first, then the roll, then the loaded text docks.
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

  return {
    begin,
    end,
    hide,
    isShowing() { return shown; }
  };
}
