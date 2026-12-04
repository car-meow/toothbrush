// Loading overlay for proxied pages.
//
// The page behind stays interactive: the overlay root is pointer-events: none
// and only an open game takes input. The roll and elapsed-time tab appear as
// soon as loading begins; a thin progress line crawls along the bottom edge.
// When the frame finishes, the timer tab pauses, flashes, and slides up into
// the top chrome. A load started from the URL bar (a typed search or URL)
// opens the ASCII Flappy on its frosted backdrop without a click; clicking
// outside the game (or pressing Escape) closes it and brings the loading UI
// back. The game fades out and is destroyed when the page arrives.

import { createAsciiFlappy } from './ascii-flappy.mjs';

const NOTE_AFTER_SECONDS = 10;
// Safety net if an animation event is missed; normal cleanup is event-driven.
const FINISH_FALLBACK_MS = 8000;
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
  const timerHud = root.querySelector('#loader-timer-hud');
  const timerEl = root.querySelector('#loader-timer');
  const progressFill = root.querySelector('#loader-progress-fill');
  const rollEl = root.querySelector('#loader-roll');
  const noteEl = root.querySelector('#loader-note');
  const noteLeadEl = root.querySelector('#loader-note-lead');
  const notePhraseEl = root.querySelector('#loader-note-phrase');
  const gameMount = root.querySelector('#loader-game');
  if (!center || !timerHud || !timerEl || !progressFill || !noteEl || !noteLeadEl || !notePhraseEl || !gameMount) return noop;

  let session = 0;
  let currentTab = null;
  let startedAt = 0;
  let searchLoad = false;
  let shown = false;
  let leaving = false;
  let clockTimer = null;
  let progressFrame = null;
  let progressStartedAt = 0;
  let finishAnimationListener = null;
  let finishFadeListener = null;
  let finishFallbackTimer = null;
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
    return Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  }

  function formatClock(secs) {
    const minutes = Math.floor(secs / 60);
    const seconds = secs % 60;
    return minutes + ':' + String(seconds).padStart(2, '0');
  }

  function updateClock() {
    if (!shown || leaving) return;
    const secs = secondsNow();
    timerEl.textContent = formatClock(secs);
    if (secs >= NOTE_AFTER_SECONDS && noteEl.hidden && !game) {
      showNote();
    }
  }

  // A load has no real percentage, so the line follows a monotonic easing
  // curve toward (but never onto) the end. It keeps moving even after a long
  // load; only end() snaps it to 100%. Frame updates avoid a width transition
  // that would lag behind and make the fill look stopped late in a load.
  function progressTick() {
    progressFrame = null;
    if (!shown || leaving) return;
    const elapsed = (Date.now() - progressStartedAt) / 1000;
    const pct = Math.min(99.9, 99.9 * (1 - Math.exp(-elapsed / 18)));
    progressFill.style.width = pct.toFixed(3) + '%';
    progressFrame = requestAnimationFrame(progressTick);
  }

  function startProgress() {
    stopProgress();
    progressStartedAt = Date.now();
    progressFill.style.width = '0%';
    progressFrame = requestAnimationFrame(progressTick);
  }

  function stopProgress() {
    if (progressFrame !== null) cancelAnimationFrame(progressFrame);
    progressFrame = null;
  }

  function clearFinishListeners() {
    if (finishAnimationListener) {
      timerHud.removeEventListener('animationend', finishAnimationListener);
    }
    if (finishFadeListener) {
      root.removeEventListener('transitionend', finishFadeListener);
    }
    finishAnimationListener = null;
    finishFadeListener = null;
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

  // The roll and encouragement are the loading state. The game covers them
  // while it is open; dismissing it restores that state in the center. The
  // timer tab lives at the top independently and never gets covered.
  function restoreLoaderUi() {
    if (!shown || leaving || game) return;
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

  // ---- game --------------------------------------------------------------
  function cancelAutoGame() {
    if (autoGameTimer) {
      clearTimeout(autoGameTimer);
      autoGameTimer = null;
    }
  }

  function openGame() {
    if (!shown || leaving || game) return;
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
    center.classList.remove('is-loaded');
    timerHud.classList.remove('is-finishing', 'is-leaving');
    rollEl.style.display = '';
    noteEl.hidden = true;
    notePhraseEl.textContent = '';
    notePhraseEl.classList.remove('is-fading-in');
    updateClock();
    startProgress();
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(updateClock, 250);
  }

  function clearTimers() {
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = null;
    stopProgress();
    if (finishFallbackTimer) clearTimeout(finishFallbackTimer);
    finishFallbackTimer = null;
  }

  function reset() {
    clearTimers();
    clearFinishListeners();
    cancelAutoGame();
    shown = false;
    closeGame(true);
    leaving = false;
    currentTab = null;
    autoGameUsed = false;
    root.classList.remove('on', 'is-fading');
    root.setAttribute('aria-hidden', 'true');
    center.classList.remove('is-loaded');
    noteEl.hidden = true;
    notePhraseEl.textContent = '';
    notePhraseEl.classList.remove('is-fading-in');
    timerEl.textContent = '0:00';
    timerHud.classList.remove('is-finishing', 'is-leaving');
    progressFill.style.width = '0%';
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
      // A redirect can report an earlier timestamp; never let the visible
      // elapsed time jump backwards while the bar keeps moving forward.
      startedAt = Math.min(startedAt, at);
      searchLoad = !!(opts && opts.search);
      updateClock();
      return;
    }
    ++session;
    reset();
    currentTab = tabId;
    startedAt = at;
    searchLoad = !!(opts && opts.search);
    // No start delay: the roll, timer tab, and loading state are useful the
    // moment a frame starts loading, not only after a fast page has finished.
    show();
    if (opts && opts.autoGame) scheduleAutoGame();
  }

  function end(tabId) {
    if (tabId != null && tabId !== currentTab) return;
    if (leaving) return;
    if (!shown) {
      reset();
      return;
    }
    const mySession = session;
    clearTimers();
    clearFinishListeners();
    cancelAutoGame();
    leaving = true;
    const secs = secondsNow();
    timerEl.textContent = formatClock(secs);
    noteEl.hidden = true;
    notePhraseEl.classList.remove('is-fading-in');
    // The line snaps to the end while the game and roll fade. The tab's CSS
    // animation pauses, flashes the final time, then slides up; the events
    // below chain the root fade to the actual animation ends.
    progressFill.style.width = '100%';
    closeGame(false);
    center.classList.add('is-loaded');
    timerHud.classList.add('is-finishing');
    finishAnimationListener = function (event) {
      if (session !== mySession) {
        clearFinishListeners();
        return;
      }
      if (event.animationName === 'loaderTimeFlash') {
        timerHud.classList.remove('is-finishing');
        timerHud.classList.add('is-leaving');
        return;
      }
      if (event.animationName !== 'loaderHudExit') return;
      timerHud.removeEventListener('animationend', finishAnimationListener);
      finishAnimationListener = null;
      root.classList.add('is-fading');
      root.setAttribute('aria-hidden', 'true');
      finishFadeListener = function (e) {
        if (e.target !== root || e.propertyName !== 'opacity') return;
        if (session !== mySession) {
          clearFinishListeners();
          return;
        }
        clearFinishListeners();
        reset();
      };
      root.addEventListener('transitionend', finishFadeListener);
    };
    timerHud.addEventListener('animationend', finishAnimationListener);
    finishFallbackTimer = setTimeout(() => {
      finishFallbackTimer = null;
      if (session !== mySession) return;
      clearFinishListeners();
      reset();
    }, FINISH_FALLBACK_MS);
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
