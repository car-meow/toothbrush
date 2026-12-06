// Loading overlay for proxied pages.
//
// The page behind stays interactive: the overlay root is pointer-events: none.
// A thin progress line and the elapsed-time rounded tab sit on the seam
// between the proxy toolbar and the page. The tab shows only the elapsed time
// until the encouragement note appears, then widens to fit it. When the frame
// finishes, the bar zooms to 100% while fading, and the timer lingers for a
// few seconds before sliding up behind the HUD. The loader is the single owner
// of the loading ASCII field's visibility, so no load path can leave that
// layer over the page.

const NOTE_AFTER_SECONDS = 10;
const TIMER_LINGER_MS = 3000;
// Safety net if an animation event is missed; normal cleanup is event-driven.
const FINISH_FALLBACK_MS = 9000;
// The bar finishes in two quick phases: current -> 90 with no fade (when it is
// still below 90), then 90 -> 100 over a fixed fade. At 99% it uses the same
// fixed fade, never a shorter one.
const BAR_ZOOM_TO_90_MS = 160;
const BAR_FADE_MS = 260;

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
  const noop = { begin() {}, end() {}, hide() {}, isShowing() { return false; }, syncSeam() {} };
  if (!root) return noop;

  const timerHud = root.querySelector('#loader-timer-hud');
  const shape = root.querySelector('.loader-timer-hud-shape');
  const shapeSvg = root.querySelector('.loader-timer-hud-svg');
  const shapePath = shapeSvg ? shapeSvg.querySelector('path') : null;
  const timerEl = root.querySelector('#loader-timer');
  const noteEl = root.querySelector('#loader-note');
  const noteLeadEl = root.querySelector('#loader-note-lead');
  const notePhraseEl = root.querySelector('#loader-note-phrase');
  const progressBar = root.querySelector('#loader-progress');
  const progressFill = root.querySelector('#loader-progress-fill');
  // The ASCII field lives in the page viewport, not inside the loader root.
  const loadingArt = document.getElementById('proxy-loading-ascii');
  if (!timerHud || !shape || !shapePath || !timerEl || !noteEl || !noteLeadEl || !notePhraseEl || !progressBar || !progressFill) {
    return noop;
  }

  let session = 0;
  let currentTab = null;
  let startedAt = 0;
  let searchLoad = false;
  let shown = false;
  let leaving = false;
  let finished = false;
  let finishedTab = null;
  let clockTimer = null;
  let progressFrame = null;
  let progressStartedAt = 0;
  let lastProgressPaint = 0;
  let currentProgress = 0;
  let barFinishFrame = null;
  let lingerTimer = null;
  let finishAnimationListener = null;
  let finishFallbackTimer = null;
  let lastPhrase = -1;

  // ---- ASCII field lifecycle ---------------------------------------------
  // The field is a separate layer in the page viewport. A load fades it in;
  // a finished load fades it over ART_FADE_MS, then removes .on so the player
  // stops and releases its canvas. The timer keeps a quick new load from
  // having its .on stripped by the previous load's exit.
  const ART_FADE_MS = 200;
  let artFadeTimer = null;

  function clearArtFade() {
    if (artFadeTimer) clearTimeout(artFadeTimer);
    artFadeTimer = null;
  }

  function showArt() {
    if (!loadingArt) return;
    clearArtFade();
    loadingArt.classList.remove('is-closing');
    loadingArt.classList.add('on');
  }

  function resetArt() {
    if (!loadingArt) return;
    clearArtFade();
    loadingArt.classList.remove('on', 'is-closing');
  }

  function fadeOutArt() {
    if (!loadingArt || !loadingArt.classList.contains('on')) return;
    clearArtFade();
    loadingArt.classList.add('is-closing');
    artFadeTimer = setTimeout(function () {
      artFadeTimer = null;
      loadingArt.classList.remove('on', 'is-closing');
    }, ART_FADE_MS);
  }

  // ---- geometry ----------------------------------------------------------
  // The timer tab's top edge must sit exactly on the chrome/page seam. The
  // chrome height changes with tabs, the URL row and auto-hide, so measure it
  // rather than hard-coding a top offset.
  const chromeEl = document.getElementById('proxy-chrome');
  const urlBarEl = document.getElementById('proxy-url-form');

  function syncSeam() {
    let seam = 0;
    let gap = 10;
    if (chromeEl) {
      try { seam = Math.max(0, chromeEl.getBoundingClientRect().bottom || 0); } catch (e) {}
    }
    if (urlBarEl) {
      try {
        const barBottom = urlBarEl.getBoundingClientRect().bottom || 0;
        gap = Math.max(0, seam - barBottom);
      } catch (e) {}
    }
    document.documentElement.style.setProperty('--proxy-seam-y', Math.round(seam) + 'px');
    // The progress track fills the chrome padding exactly. The 1px chrome
    // border at the seam stays exposed as the timer tab's top border.
    document.documentElement.style.setProperty('--proxy-url-gap', (Math.max(0, Math.round((gap - 1) * 100) / 100)) + 'px');
  }

  // Auto-hide moves the chrome with a transform, which does not resize it or
  // fire ResizeObserver. Follow the moving bottom for the length of the chrome
  // transition so the seam visuals never lag behind the HUD.
  let seamFollowFrame = null;
  function trackSeam() {
    syncSeam();
    if (seamFollowFrame !== null) cancelAnimationFrame(seamFollowFrame);
    const stopAt = Date.now() + 420;
    function follow() {
      syncSeam();
      if (Date.now() < stopAt) seamFollowFrame = requestAnimationFrame(follow);
      else seamFollowFrame = null;
    }
    seamFollowFrame = requestAnimationFrame(follow);
  }

  // Draw a normal rounded rectangle, not a hanging trapezoid. The SVG viewBox
  // is kept in pixels so every corner keeps the same radius when the note
  // expands the tab; a stretched fixed artboard would smear the corners.
  function updateTimerShape() {
    if (!shape || !shapeSvg || !shapePath) return;
    const w = Math.max(1, Math.round(shape.clientWidth || shape.offsetWidth || 1));
    const h = Math.max(1, Math.round(shape.clientHeight || shape.offsetHeight || 1));
    const x0 = 0.5;
    const y0 = 0.5;
    const x1 = w - 0.5;
    const y1 = h - 0.5;
    const radius = Math.min(9, Math.max(0, Math.min((x1 - x0) / 2, (y1 - y0) / 2)));
    const sideTop = y0 + radius;
    const sideBottom = y1 - radius;
    const topRight = x1 - radius;
    const topLeft = x0 + radius;
    shapeSvg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    shapePath.setAttribute('d', [
      'M ' + topLeft + ' ' + y0,
      'L ' + topRight + ' ' + y0,
      'Q ' + x1 + ' ' + y0 + ' ' + x1 + ' ' + sideTop,
      'L ' + x1 + ' ' + sideBottom,
      'Q ' + x1 + ' ' + y1 + ' ' + topRight + ' ' + y1,
      'L ' + topLeft + ' ' + y1,
      'Q ' + x0 + ' ' + y1 + ' ' + x0 + ' ' + sideBottom,
      'L ' + x0 + ' ' + sideTop,
      'Q ' + x0 + ' ' + y0 + ' ' + topLeft + ' ' + y0,
      'Z'
    ].join(' '));
  }

  let shapeObserver = null;
  let chromeObserver = null;
  if (typeof ResizeObserver === 'function') {
    try {
      shapeObserver = new ResizeObserver(updateTimerShape);
      shapeObserver.observe(shape);
    } catch (e) { shapeObserver = null; }
    if (chromeEl) {
      try {
        chromeObserver = new ResizeObserver(syncSeam);
        chromeObserver.observe(chromeEl);
      } catch (e) { chromeObserver = null; }
    }
  }
  window.addEventListener('resize', trackSeam);
  window.addEventListener('resize', updateTimerShape);
  document.addEventListener('transitionend', function (event) {
    if (event.target === chromeEl) trackSeam();
  });
  if (chromeEl) {
    chromeEl.addEventListener('transitionstart', trackSeam);
    chromeEl.addEventListener('transitioncancel', trackSeam);
  }
  syncSeam();
  updateTimerShape();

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
    if (secs >= NOTE_AFTER_SECONDS && noteEl.hidden) showNote();
  }

  function showNote() {
    noteLeadEl.textContent = searchLoad
      ? 'Loading is taking longer than normal.'
      : 'Loading pages can take up to two minutes.';
    notePhraseEl.textContent = pickPhrase();
    notePhraseEl.classList.remove('is-fading-in');
    noteEl.hidden = false;
    void notePhraseEl.offsetWidth;
    notePhraseEl.classList.add('is-fading-in');
    // The note changes the tab's max-content width; let the observer/shape
    // update after the browser has laid it out.
    requestAnimationFrame(updateTimerShape);
  }

  // ---- progress ----------------------------------------------------------
  // A load has no real percentage, so the line follows a monotonic easing
  // curve toward (but never onto) the end. It keeps moving even after a long
  // load; only end() hands it to the finish animation.
  function progressTick() {
    progressFrame = null;
    if (!shown || leaving) return;
    const now = Date.now();
    // The bar is a slow easing curve; repainting it at 10fps leaves the main
    // thread free for the page load and the ASCII field.
    if (now - lastProgressPaint < 100) {
      progressFrame = requestAnimationFrame(progressTick);
      return;
    }
    lastProgressPaint = now;
    const elapsed = (now - progressStartedAt) / 1000;
    currentProgress = Math.min(99.9, 99.9 * (1 - Math.exp(-elapsed / 18)));
    progressFill.style.width = currentProgress.toFixed(3) + '%';
    progressFrame = requestAnimationFrame(progressTick);
  }

  function startProgress() {
    stopProgress();
    progressStartedAt = Date.now();
    lastProgressPaint = 0;
    currentProgress = 0;
    progressFill.style.width = '0%';
    progressFrame = requestAnimationFrame(progressTick);
  }

  function stopProgress() {
    if (progressFrame !== null) cancelAnimationFrame(progressFrame);
    progressFrame = null;
  }

  function stopBarFinish() {
    if (barFinishFrame !== null) cancelAnimationFrame(barFinishFrame);
    barFinishFrame = null;
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  // Fast completion: if below 90%, race there first; then move 90 -> 100 over
  // one fixed fade. Starting above 90% goes straight to that same fade, so a
  // 99% load never gets a shortened fade.
  function finishBar(mySession) {
    stopBarFinish();
    const start = Math.max(0, Math.min(100, currentProgress || 0));
    const toNinety = start < 90;
    const fadeStart = toNinety ? BAR_ZOOM_TO_90_MS : 0;
    const total = fadeStart + BAR_FADE_MS;
    const beganAt = Date.now();

    function tick() {
      barFinishFrame = null;
      if (session !== mySession) return;
      const elapsed = Date.now() - beganAt;
      let pct;
      let opacity;
      if (toNinety && elapsed < fadeStart) {
        pct = start + (90 - start) * easeOutCubic(elapsed / fadeStart);
        opacity = 1;
      } else {
        const f = Math.min(1, (elapsed - fadeStart) / BAR_FADE_MS);
        const from = toNinety ? 90 : start;
        pct = from + (100 - from) * easeOutCubic(f);
        opacity = 1 - f;
      }
      currentProgress = pct;
      progressFill.style.width = pct.toFixed(3) + '%';
      progressBar.style.opacity = String(opacity);
      if (elapsed < total) {
        barFinishFrame = requestAnimationFrame(tick);
      } else {
        progressFill.style.width = '100%';
        progressBar.style.opacity = '0';
        progressBar.style.visibility = 'hidden';
      }
    }
    barFinishFrame = requestAnimationFrame(tick);
  }

  // ---- finish plumbing ---------------------------------------------------
  function clearFinishListeners() {
    if (finishAnimationListener) {
      timerHud.removeEventListener('animationend', finishAnimationListener);
    }
    finishAnimationListener = null;
  }

  function clearTimers() {
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = null;
    stopProgress();
    stopBarFinish();
    if (lingerTimer) clearTimeout(lingerTimer);
    lingerTimer = null;
    if (finishFallbackTimer) clearTimeout(finishFallbackTimer);
    finishFallbackTimer = null;
  }

  // ---- visibility --------------------------------------------------------
  function show() {
    if (shown || leaving) return;
    shown = true;
    root.classList.add('on');
    root.setAttribute('aria-hidden', 'false');
    // A load may never hide the toolbar, even when auto-hide is switched on.
    document.body.classList.add('proxy-loading');
    // The field sits inside the viewport, below the toolbar; showing it here
    // is the only place a load turns it on.
    showArt();
    timerHud.classList.remove('is-finishing', 'is-leaving');
    noteEl.hidden = true;
    noteLeadEl.textContent = '';
    notePhraseEl.textContent = '';
    notePhraseEl.classList.remove('is-fading-in');
    progressBar.style.opacity = '1';
    progressBar.style.visibility = '';
    progressFill.style.width = '0%';
    currentProgress = 0;
    updateClock();
    startProgress();
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(updateClock, 250);
    syncSeam();
    requestAnimationFrame(function () {
      syncSeam();
      updateTimerShape();
    });
  }

  function reset() {
    clearTimers();
    clearFinishListeners();
    shown = false;
    document.body.classList.remove('proxy-loading');
    resetArt();
    leaving = false;
    currentTab = null;
    root.classList.remove('on');
    root.setAttribute('aria-hidden', 'true');
    timerEl.textContent = '0:00';
    // Keep .is-leaving through the root's short fade. Removing it here would
    // snap the HUD back to its resting place for one frame while the overlay
    // fades, which is the split-second reappearance after a completed load.
    timerHud.classList.remove('is-finishing');
    noteEl.hidden = true;
    noteLeadEl.textContent = '';
    notePhraseEl.textContent = '';
    notePhraseEl.classList.remove('is-fading-in');
    progressFill.style.width = '0%';
    progressBar.style.opacity = '1';
    progressBar.style.visibility = '';
    currentProgress = 0;
    requestAnimationFrame(updateTimerShape);
  }

  function begin(opts) {
    const tabId = opts && opts.tabId != null ? opts.tabId : null;
    const at = opts && opts.startedAt ? opts.startedAt : Date.now();
    // A redirect or a tab switch reports the same load again and must keep the
    // running session. An explicit navigation is a new load: restart so the
    // timer and bar are fresh even if the old page is still spinning here.
    const restart = !!(opts && opts.restart);
    // A duplicate, non-restart report for a load that already finished must
    // not bring the finished timer tab back, including after its exit has
    // reset the visual tree. A genuinely new load passes restart:true.
    if (!restart && finished && tabId === finishedTab) return;
    if (!restart && shown && leaving && tabId === currentTab) return;
    if (!restart && shown && !leaving && tabId === currentTab) {
      // A redirect can report an earlier timestamp; never let the visible
      // elapsed time jump backwards while the bar keeps moving forward.
      startedAt = Math.min(startedAt, at);
      searchLoad = !!(opts && opts.search);
      updateClock();
      return;
    }
    ++session;
    finished = false;
    finishedTab = null;
    reset();
    currentTab = tabId;
    startedAt = at;
    searchLoad = !!(opts && opts.search);
    // No start delay: the timer, bar, and loading state are useful the moment
    // a frame starts loading, not only after a fast page has finished.
    show();
  }

  function end(tabId) {
    if (tabId != null && tabId !== currentTab) return;
    if (leaving) return;
    if (!shown) {
      reset();
      return;
    }
    // The page is usable now. Fade the field over 0.2s, then its module stops
    // and frees the canvas; the timer tab lingers below the chrome.
    document.body.classList.remove('proxy-loading');
    fadeOutArt();
    const mySession = session;
    clearTimers();
    clearFinishListeners();
    leaving = true;
    finished = true;
    finishedTab = currentTab;
    timerEl.textContent = formatClock(secondsNow());
    // The bar races to 100 and fades; the timer is independent and lingers.
    finishBar(mySession);
    timerHud.classList.add('is-finishing');

    lingerTimer = setTimeout(function () {
      lingerTimer = null;
      if (session !== mySession) return;
      timerHud.classList.remove('is-finishing');
      timerHud.classList.add('is-leaving');
    }, TIMER_LINGER_MS);

    finishAnimationListener = function (event) {
      if (event.animationName !== 'loaderHudExit') return;
      if (session !== mySession) {
        clearFinishListeners();
        return;
      }
      clearFinishListeners();
      reset();
    };
    timerHud.addEventListener('animationend', finishAnimationListener);
    finishFallbackTimer = setTimeout(function () {
      finishFallbackTimer = null;
      if (session !== mySession) return;
      clearFinishListeners();
      reset();
    }, FINISH_FALLBACK_MS);
  }

  function hide() {
    session++;
    // Keep the finished marker across a manual hide too: a late duplicate load
    // report must not raise the timer tab after it has been tucked away. Every
    // genuinely new load starts through begin({ restart: true }).
    reset();
  }

  return {
    begin,
    end,
    hide,
    isShowing() { return shown; },
    syncSeam: trackSeam
  };
}
