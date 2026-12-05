// Shared search-bar intelligence for the Nexus launcher and proxy URL bar.
//
// - Visited URLs are persisted with a visit count; an inline completion always
//   uses the most-visited match for the typed prefix.
// - The rest of the matching link is painted as highlighted ghost text inside
//   the bar. Tab accepts it; Enter accepts it and submits the form.
// - Search-like input is completed with a search provider's JSONP autocomplete
//   and falls back to the exact search row when the network/endpoint is
//   unavailable. (DuckDuckGo's autocomplete endpoint is JSON-only and does not
//   send CORS headers, so Google's JSONP suggest endpoint is the browser-safe
//   source; the actual search still goes to DuckDuckGo.)
// - The badge beside the bar switches to World.svg for a URL and back to the
//   search provider icon whenever the current text would be a web search.
//
// No framework or network dependency is required; the external suggestion
// endpoint is JSONP so it works without CORS.

const VISITS_KEY = 'nexus-proxy-visits';
const MAX_VISITS = 80;
const MAX_SUGGESTIONS = 6;
const SUGGEST_DELAY_MS = 120;
const SUGGEST_TIMEOUT_MS = 2400;
const ENDPOINT = 'https://suggestqueries.google.com/complete/search';
const SEARCH_HOSTS = new Set([
  'duckduckgo.com',
  'google.com',
  'bing.com',
  'search.yahoo.com',
  'search.brave.com',
  'ecosia.org',
  'startpage.com',
  'qwant.com',
  'yandex.com',
  'baidu.com'
]);

let cachedVisits = null;
let memoryVisits = {};
let jsonpSeq = 0;

function getWindow() {
  try {
    return typeof window !== 'undefined' ? window : null;
  } catch (e) {
    return null;
  }
}

function getStorage() {
  const win = getWindow();
  if (!win) return null;
  try {
    return win.nexusStorage || win.localStorage || null;
  } catch (e) {
    return null;
  }
}

function readStoredVisits() {
  const storage = getStorage();
  if (!storage) return memoryVisits;
  try {
    const parsed = JSON.parse(storage.getItem(VISITS_KEY) || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const clean = {};
      for (const key of Object.keys(parsed)) {
        const value = parsed[key];
        const count = Math.max(0, Math.min(999999, Number(value && value.n) || 0));
        const seen = Math.max(0, Number(value && value.t) || 0);
        if (key && count > 0) clean[key] = { n: count, t: seen };
      }
      return clean;
    }
  } catch (e) {}
  return {};
}

function persistVisits(visits) {
  cachedVisits = visits;
  const storage = getStorage();
  if (storage) {
    try { storage.setItem(VISITS_KEY, JSON.stringify(visits)); } catch (e) {}
  } else {
    memoryVisits = visits;
  }
}

function loadVisits() {
  if (!cachedVisits) cachedVisits = readStoredVisits();
  return cachedVisits;
}

function isSearchEngineResultUrl(url) {
  const host = url.hostname.toLowerCase().replace(/^www\./i, '');
  if (!SEARCH_HOSTS.has(host)) return false;
  const resultPath = /^\/(?:search|html|s|webhp|sp\/search|do\/search)(?:\/|$)/i.test(url.pathname);
  const resultParam = ['q', 'p', 'text', 'wd', 'query', 'search_query']
    .some(name => url.searchParams.has(name));
  return resultPath || resultParam;
}

// A compact, safe identity for a real page visit. Search-engine result pages
// are deliberately excluded: they are not sites the user wants completed.
export function canonicalVisitUrl(value) {
  let url;
  try {
    url = new URL(String(value || ''));
  } catch (e) {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  if (url.username || url.password) return '';
  if (isSearchEngineResultUrl(url)) return '';
  let host = url.hostname.toLowerCase().replace(/^www\./i, '');
  let path = url.pathname || '';
  if (path === '/') path = '';
  const out = host + path + (url.search || '');
  return out.length > 300 ? out.slice(0, 300) : out;
}

export function recordVisit(value) {
  const key = canonicalVisitUrl(value);
  if (!key) return false;
  const visits = loadVisits();
  const previous = visits[key] || { n: 0, t: 0 };
  visits[key] = {
    n: Math.min(999999, (Number(previous.n) || 0) + 1),
    t: Date.now()
  };
  const keys = Object.keys(visits);
  if (keys.length > MAX_VISITS) {
    keys.sort((a, b) => (Number(visits[a].t) || 0) - (Number(visits[b].t) || 0));
    while (keys.length > MAX_VISITS) delete visits[keys.shift()];
  }
  persistVisits(visits);
  return true;
}

function siteOfVisitUrl(url) {
  return String(url || '').split('/')[0].split('?')[0];
}

function rankedVisits(visits) {
  const siteTotals = {};
  for (const key of Object.keys(visits)) {
    const site = siteOfVisitUrl(key);
    siteTotals[site] = (siteTotals[site] || 0) + (Number(visits[key].n) || 0);
  }
  return Object.keys(visits)
    .map(key => ({
      url: key,
      n: Number(visits[key].n) || 0,
      t: Number(visits[key].t) || 0,
      siteN: siteTotals[siteOfVisitUrl(key)] || 0
    }))
    // Rank the whole site first so a handful of deep pages cannot make a
    // less-visited host beat a site the user actually returns to.
    .sort((a, b) => b.siteN - a.siteN || b.n - a.n || b.t - a.t);
}

// Return the best visited-link completion for the exact text in the bar.
// Matching is case-insensitive, strips a typed protocol/www only for matching,
// and ranks by the site's total visits before the individual URL's count.
export function pickVisitedCompletion(value, visits) {
  const raw = String(value == null ? '' : value);
  if (!raw || raw !== raw.trim() || /\s/.test(raw)) return null;
  const schemeMatch = raw.match(/^(https?:\/\/)/i);
  const scheme = schemeMatch ? schemeMatch[1] : '';
  let rest = raw.slice(scheme.length);
  if (!rest) return null;
  const www = /^www\./i.test(rest) ? rest.slice(0, 4) : '';
  const needle = rest.slice(www.length);
  if (!needle) return null;
  const lowerNeedle = needle.toLowerCase();
  const entries = rankedVisits(visits || loadVisits());
  for (const entry of entries) {
    if (!entry.url || entry.url.length <= needle.length) continue;
    if (!entry.url.toLowerCase().startsWith(lowerNeedle)) continue;
    const completion = scheme + www + entry.url;
    if (!completion.toLowerCase().startsWith(raw.toLowerCase())) continue;
    return {
      value: completion,
      tail: completion.slice(raw.length),
      url: entry.url,
      visits: entry.n,
      siteVisits: entry.siteN
    };
  }
  return null;
}

export function isSearchText(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return false;
  if (/^https?:\/\//i.test(raw)) return false;
  if (/^[^\s]+\.[^\s]{2,}(\/.*)?$/i.test(raw) && !raw.includes(' ')) return false;
  return true;
}

// A resolved DuckDuckGo search is still search state for badge purposes, even
// though the bar now contains a URL. This keeps the duck visible after Enter
// instead of flipping to World until the user edits the bar again.
function isDuckDuckGoSearchUrl(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw || /\s/.test(raw)) return false;
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : 'https://' + raw);
  } catch (e) {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase().replace(/^www\./i, '');
  if (host !== 'duckduckgo.com') return false;
  return url.pathname === '/' || /^\/html\/?$/i.test(url.pathname) || url.searchParams.has('q');
}

// Normalize the common autocomplete shapes:
//   [query, ["a", "b"]] or [query, [{ phrase: "a" }]] or [{ phrase: "a" }].
export function normalizeSearchSuggestions(data, query) {
  let list = [];
  if (Array.isArray(data)) {
    if (Array.isArray(data[1])) list = data[1];
    else if (data.every(item => typeof item === 'string' || (item && typeof item === 'object'))) list = data;
  } else if (data && typeof data === 'object' && Array.isArray(data.suggestions)) {
    list = data.suggestions;
  }
  const seen = new Set();
  const out = [];
  const exact = String(query || '').trim().toLowerCase();
  for (const item of list) {
    const text = String(typeof item === 'string' ? item : (item && (item.phrase || item.value)) || '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    if (!text) continue;
    const key = text.toLowerCase();
    if (key === exact || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}

function fetchSearchSuggestions(query, done) {
  const win = getWindow();
  const doc = win && win.document;
  const head = doc && doc.head;
  if (!win || !head) {
    done([]);
    return function () {};
  }
  let settled = false;
  let timer = null;
  let script = null;
  const callbackName = '__nexusSuggest' + (++jsonpSeq) + '_' + Date.now().toString(36);

  const cleanup = () => {
    if (settled) return;
    settled = true;
    if (timer) { clearTimeout(timer); timer = null; }
    try { delete win[callbackName]; } catch (e) { try { win[callbackName] = undefined; } catch (e2) {} }
    if (script && script.parentNode) {
      try { script.parentNode.removeChild(script); } catch (e) {}
    }
    script = null;
  };
  const finish = list => {
    if (settled) return;
    cleanup();
    done(list);
  };

  timer = setTimeout(() => finish([]), SUGGEST_TIMEOUT_MS);
  script = doc.createElement('script');
  script.async = true;
  script.charset = 'utf-8';
  script.referrerPolicy = 'no-referrer';
  script.onerror = () => finish([]);
  script.onload = () => {
    // The callback normally runs before load. If a proxy stripped the callback
    // wrapper, do not leave a ghost request alive until the timeout.
    setTimeout(() => finish([]), 30);
  };
  win[callbackName] = data => finish(normalizeSearchSuggestions(data, query));
  script.src = ENDPOINT + '?client=firefox&ie=utf-8&oe=utf-8' +
    '&q=' + encodeURIComponent(query.slice(0, 180)) +
    '&callback=' + encodeURIComponent(callbackName);
  head.appendChild(script);
  return cleanup;
}

export function initSearchAutocomplete(options = {}) {
  const form = options.form;
  const input = options.input;
  if (!form || !input || input.dataset.nexusAutocomplete === '1') return null;
  const doc = input.ownerDocument || (getWindow() && getWindow().document);
  if (!doc || !input.parentNode) return null;
  input.dataset.nexusAutocomplete = '1';

  const iconImg = options.iconImg || null;
  const iconBadge = iconImg ? (iconImg.closest('#ddg-badge') || iconImg.parentElement) : null;
  const searchIconSrc = options.searchIconSrc || 'Assets/ddg.png';
  const urlIconSrc = options.urlIconSrc || 'Assets/World.svg';
  const urlGoodIconSrc = options.urlGoodIconSrc || 'Assets/WorldGood.svg';
  const urlBadIconSrc = options.urlBadIconSrc || 'Assets/WorldBad.svg';
  let pageState = '';
  let pageUrl = '';

  const wrap = doc.createElement('div');
  wrap.className = 'proxy-url-input-wrap';
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);

  const inline = doc.createElement('div');
  inline.className = 'proxy-url-inline';
  inline.setAttribute('aria-hidden', 'true');
  inline.hidden = true;
  const prefix = doc.createElement('span');
  prefix.className = 'proxy-url-inline-prefix';
  const tail = doc.createElement('span');
  tail.className = 'proxy-url-inline-tail';
  inline.append(prefix, tail);
  wrap.appendChild(inline);

  const panel = doc.createElement('div');
  panel.className = 'proxy-search-suggestions';
  panel.id = 'proxy-search-suggestions-' + (++jsonpSeq);
  panel.setAttribute('role', 'listbox');
  panel.setAttribute('aria-label', 'Search suggestions');
  panel.hidden = true;
  form.appendChild(panel);
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', panel.id);
  input.setAttribute('aria-expanded', 'false');

  let completion = null;
  let completionSuppressed = '';
  let suggestionValues = [];
  let selectedIndex = -1;
  let suggestTimer = null;
  let suggestToken = 0;
  let cleanupRequest = null;

  function syncGhostScroll() {
    if (inline.hidden) return;
    inline.style.transform = 'translateX(' + (-(input.scrollLeft || 0)).toFixed(0) + 'px)';
  }

  function renderCompletion() {
    if (!completion) {
      inline.hidden = true;
      prefix.textContent = '';
      tail.textContent = '';
      return;
    }
    prefix.textContent = input.value;
    tail.textContent = completion.tail;
    inline.hidden = false;
    syncGhostScroll();
  }

  function normalizedPageUrl(value) {
    let raw = String(value || '').trim();
    if (!raw) return '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = 'https://' + raw;
    try {
      const url = new URL(raw);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      const host = url.hostname.toLowerCase().replace(/^www\./i, '');
      return host + (url.pathname || '').replace(/\/+$/, '') + (url.search || '');
    } catch (e) {
      return '';
    }
  }

  function samePageValue(value, loadedUrl) {
    const left = normalizedPageUrl(value);
    const right = normalizedPageUrl(loadedUrl);
    return !!left && left === right;
  }

  function syncIcon() {
    const effective = completion ? completion.value : input.value.trim();
    const urlLike = !!effective && !isSearchText(effective) && !isDuckDuckGoSearchUrl(effective);
    if (iconImg) {
      let next = searchIconSrc;
      if (urlLike) {
        const matchesLoaded = pageUrl && samePageValue(effective, pageUrl);
        next = matchesLoaded && pageState === 'good' ? urlGoodIconSrc
          : matchesLoaded && pageState === 'bad' ? urlBadIconSrc
          : urlIconSrc;
      }
      if (iconImg.getAttribute('src') !== next) iconImg.setAttribute('src', next);
    }
    if (iconBadge) iconBadge.classList.toggle('is-world', urlLike);
  }

  function setPageState(state, url) {
    pageState = state === 'good' ? 'good' : state === 'bad' ? 'bad' : '';
    pageUrl = String(url || '');
    syncIcon();
  }

  function setSelected(index) {
    const rows = panel.querySelectorAll('.proxy-search-suggestion');
    if (!rows.length || index < 0 || index >= rows.length) {
      selectedIndex = -1;
      rows.forEach(row => {
        row.classList.remove('is-selected');
        row.setAttribute('aria-selected', 'false');
      });
      return;
    }
    selectedIndex = index;
    rows.forEach((row, i) => {
      const on = i === index;
      row.classList.toggle('is-selected', on);
      row.setAttribute('aria-selected', String(on));
    });
    try { rows[index].scrollIntoView({ block: 'nearest' }); } catch (e) {}
  }

  function closeSuggestions() {
    if (suggestTimer) {
      clearTimeout(suggestTimer);
      suggestTimer = null;
    }
    if (cleanupRequest) {
      try { cleanupRequest(); } catch (e) {}
      cleanupRequest = null;
    }
    suggestToken++;
    suggestionValues = [];
    selectedIndex = -1;
    panel.hidden = true;
    panel.textContent = '';
    input.setAttribute('aria-expanded', 'false');
  }

  function renderSuggestions(query, list) {
    const all = [query].concat(list || []);
    const seen = new Set();
    suggestionValues = [];
    panel.textContent = '';
    for (const value of all) {
      const text = String(value || '').trim();
      const key = text.toLowerCase();
      if (!text || seen.has(key)) continue;
      seen.add(key);
      const index = suggestionValues.length;
      suggestionValues.push(text);
      const row = doc.createElement('button');
      row.type = 'button';
      row.className = 'proxy-search-suggestion' + (index === 0 ? ' is-exact' : '');
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      row.dataset.value = text;
      const img = doc.createElement('img');
      img.src = 'Assets/Search.svg';
      img.alt = '';
      img.draggable = false;
      const label = doc.createElement('span');
      label.className = 'proxy-search-suggestion-text';
      label.textContent = index === 0 ? 'Search DuckDuckGo for \u201c' + text + '\u201d' : text;
      row.append(img, label);
      row.addEventListener('mousedown', event => event.preventDefault());
      row.addEventListener('mouseenter', () => setSelected(index));
      row.addEventListener('click', () => commitSuggestion(text));
      panel.appendChild(row);
    }
    if (!suggestionValues.length) {
      panel.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    setSelected(-1);
  }

  function updateSuggestions() {
    const query = input.value.trim();
    if (completion || !query || !isSearchText(query)) {
      closeSuggestions();
      return;
    }
    // Show the exact-search row immediately; external completions replace the
    // stale list as soon as the endpoint answers.
    renderSuggestions(query, []);
    if (suggestTimer) clearTimeout(suggestTimer);
    if (cleanupRequest) {
      try { cleanupRequest(); } catch (e) {}
      cleanupRequest = null;
    }
    const token = ++suggestToken;
    suggestTimer = setTimeout(() => {
      suggestTimer = null;
      if (suggestToken !== token) return;
      cleanupRequest = fetchSearchSuggestions(query, list => {
        cleanupRequest = null;
        if (suggestToken !== token) return;
        if (input.value.trim() !== query) return;
        renderSuggestions(query, list);
      });
    }, SUGGEST_DELAY_MS);
  }

  function submitForm() {
    try {
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    } catch (e) {
      try { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); } catch (e2) {}
    }
  }

  function commitSuggestion(value) {
    completionSuppressed = '';
    completion = null;
    input.value = value;
    renderCompletion();
    closeSuggestions();
    syncIcon();
    try { input.setSelectionRange(value.length, value.length); } catch (e) {}
    submitForm();
  }

  function acceptCompletion() {
    if (!completion) return false;
    const value = completion.value;
    completionSuppressed = '';
    completion = null;
    input.value = value;
    renderCompletion();
    closeSuggestions();
    syncIcon();
    try { input.setSelectionRange(value.length, value.length); } catch (e) {}
    return true;
  }

  function recompute() {
    completionSuppressed = input.value === completionSuppressed ? completionSuppressed : '';
    completion = completionSuppressed === input.value ? null : pickVisitedCompletion(input.value);
    renderCompletion();
    if (completion) {
      closeSuggestions();
    } else {
      updateSuggestions();
    }
    syncIcon();
  }

  function onInput() {
    if (completionSuppressed && input.value !== completionSuppressed) completionSuppressed = '';
    completion = completionSuppressed === input.value ? null : pickVisitedCompletion(input.value);
    renderCompletion();
    if (completion) closeSuggestions();
    else updateSuggestions();
    syncIcon();
  }

  function onKeyDown(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      completionSuppressed = input.value;
      completion = null;
      renderCompletion();
      closeSuggestions();
      syncIcon();
      event.preventDefault();
      return;
    }
    if (event.key === 'Tab' && completion && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      acceptCompletion();
      return;
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !panel.hidden && suggestionValues.length) {
      event.preventDefault();
      const last = suggestionValues.length - 1;
      if (event.key === 'ArrowDown') setSelected(selectedIndex >= last ? 0 : selectedIndex + 1);
      else setSelected(selectedIndex <= 0 ? last : selectedIndex - 1);
      return;
    }
    if (event.key === 'Enter') {
      if (!panel.hidden && selectedIndex >= 0 && suggestionValues[selectedIndex] != null) {
        event.preventDefault();
        commitSuggestion(suggestionValues[selectedIndex]);
        return;
      }
      // Always submit explicitly. Relying on the browser's implicit form
      // submission meant Enter did nothing whenever there was no inline
      // completion or highlighted suggestion, so a fresh search never left
      // the current page and showed no error.
      event.preventDefault();
      if (completion) acceptCompletion();
      submitForm();
    }
  }

  function refresh() {
    completion = null;
    completionSuppressed = '';
    renderCompletion();
    closeSuggestions();
    syncIcon();
  }

  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKeyDown);
  input.addEventListener('scroll', syncGhostScroll);
  input.addEventListener('focus', () => {
    if (input.value) recompute();
    else syncIcon();
  });
  input.addEventListener('blur', () => {
    setTimeout(() => {
      if (doc.activeElement !== input && !form.contains(doc.activeElement)) {
        closeSuggestions();
        inline.hidden = true;
      }
    }, 120);
  });
  input.addEventListener('pointerdown', () => {
    // The ghost is only a visual aid; keep it in front of the caret.
    setTimeout(syncGhostScroll, 0);
  });
  form.addEventListener('submit', () => {
    if (completion) {
      input.value = completion.value;
      completion = null;
      renderCompletion();
    }
    closeSuggestions();
  }, true);
  doc.addEventListener('pointerdown', event => {
    if (!form.contains(event.target)) {
      closeSuggestions();
      inline.hidden = true;
    }
  }, true);

  const win = getWindow();
  if (win) {
    win.addEventListener('storage', event => {
      if (!event.key || event.key === VISITS_KEY) {
        cachedVisits = null;
        if (doc.activeElement === input && input.value) recompute();
      }
    });
    win.addEventListener('resize', syncGhostScroll);
  }

  refresh();
  return { refresh, recompute, acceptCompletion, closeSuggestions, setPageState };
}
