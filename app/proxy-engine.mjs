// Nexus Proxy Engine (Dual-Mode: Scramjet Experimental + Ultraviolet Standard)
// Self-hosted, base-path aware for GitHub Pages (root or subpath).

const BASE_URL = new URL('../', import.meta.url);
const BASE_PATH = BASE_URL.pathname; // '/' or '/toothbrush/'

const SJ_VER = '8.7';
const CTL_VER = '8.8e33';
const IO_VER = '4.13';
// Fallback sources for the Scramjet runtime scripts, tried in order after the
// local copy. raw.githubusercontent is deliberately absent: it serves JS as
// text/plain with nosniff, so a <script> tag refuses to execute it.
const SCRAMJET_SCRIPT_MIRRORS = [
    'https://cdn.jsdelivr.net/gh/devmidnightst/noc-cdn@main/',
    'https://cdn.statically.io/gh/devmidnightst/noc-cdn/main/',
    'https://cdn.jsdelivr.net/gh/car-meow/toothbrush@main/'
];

const PUBLIC_WISP_HOSTS = [
    'ao.soccer',
    'olive-fun.com',
    'anura.pro',
    'wisp.mercurywork.shop'
];
// Nocturne's relay is the intended primary. Keeping a browser on one egress
// matters more than choosing the fastest handshake: Reddit and TikTok rate
// limit an IP, so a device that happened to cache a different relay could be
// blocked while another device on the same network worked.
const PRIMARY_WISP_HOST = 'ao.soccer';

const STORAGE_KEYS = {
    mode: 'tb_nexus_proxy_mode',       // 'exp' | 'std'
    adblock: 'tb_nexus_proxy_adblock', // '1' | '0'
    cache: 'tb_nexus_proxy_cache',     // '1' | '0'
    customWisp: 'tb_nexus_proxy_wisp',
    lastWisp: 'tb_nexus_proxy_wisp_last'
};

// Game-save restore treats every non-tb_ key as disposable, which used to
// reset the proxy mode, adblock state, cache flag and custom relay between
// sessions. Read the old keys once and copy them forward; writing the new keys
// makes the choice survive the wipe.
const LEGACY_STORAGE_KEYS = {
    [STORAGE_KEYS.mode]: 'nexus-proxy-mode',
    [STORAGE_KEYS.adblock]: 'nexus-proxy-adblock',
    [STORAGE_KEYS.cache]: 'nexus-proxy-cache',
    [STORAGE_KEYS.customWisp]: 'nexus-proxy-wisp',
    [STORAGE_KEYS.lastWisp]: 'nexus-proxy-wisp-last'
};

// Diagnostics bus. prox.html owns the buffer and the panel; this only appends,
// so the engine works whether or not the diagnostic UI is present.
function diag(kind, msg, extra) {
    try {
        const list = self.__nexusDiagEvents || (self.__nexusDiagEvents = []);
        list.push({ t: Date.now(), kind, msg: String(msg), extra: extra || undefined });
        if (list.length > 250) list.splice(0, list.length - 250);
    } catch {}
}

function hostOfUrl(url) {
    try { return new URL(url).host.toLowerCase(); } catch { return ''; }
}

// A managed Chromebook can block localStorage entirely or expose it only
// through Nexus's window.name-backed wrapper. Reading the raw API made
// getSettings() throw before the proxy could boot, and made relay preferences
// disappear between sessions. Prefer the wrapper, but still read native
// storage so data written by an older page is not stranded.
function settingStores() {
    const stores = [];
    try { if (self.nexusStorage) stores.push(self.nexusStorage); } catch {}
    try {
        if (self.localStorage && self.localStorage !== self.nexusStorage) stores.push(self.localStorage);
    } catch {}
    return stores;
}

function readSetting(key) {
    for (const store of settingStores()) {
        try {
            const value = store.getItem(key);
            if (value !== null && value !== undefined) {
                // Keep the old key current even for values written before this
                // mirror existed. A system backup restore removes tb_ keys but
                // leaves legacy keys alone, and the next boot would otherwise
                // migrate back whatever stale value happened to be there.
                const legacyKey = LEGACY_STORAGE_KEYS[key];
                if (legacyKey) {
                    try { store.setItem(legacyKey, value); } catch {}
                }
                return value;
            }
        } catch {}
    }
    const legacyKey = LEGACY_STORAGE_KEYS[key];
    if (legacyKey) {
        for (const store of settingStores()) {
            try {
                const value = store.getItem(legacyKey);
                if (value !== null && value !== undefined) {
                    writeSetting(key, value);
                    return value;
                }
            } catch {}
        }
    }
    return null;
}

function writeSetting(key, value) {
    let ok = false;
    const legacyKey = LEGACY_STORAGE_KEYS[key];
    for (const store of settingStores()) {
        try { store.setItem(key, String(value)); ok = true; } catch {}
        // Keep the old key in step too. A system backup restore removes the
        // tb_ keys but leaves non-tb_ keys alone; a stale legacy value would
        // otherwise be migrated back as if it were the user's current choice.
        if (legacyKey) {
            try { store.setItem(legacyKey, String(value)); ok = true; } catch {}
        }
    }
    return ok;
}

function removeSetting(key) {
    let ok = false;
    const keys = [key];
    if (LEGACY_STORAGE_KEYS[key]) keys.push(LEGACY_STORAGE_KEYS[key]);
    for (const store of settingStores()) {
        for (const name of keys) {
            try { store.removeItem(name); ok = true; } catch {}
        }
    }
    return ok;
}

// Nocturne normalises the request identity instead of inventing a new one.
// Nexus keeps the real browser user agent (so a Chromebook stays a Chromebook
// and a current Chrome is not reported as an old one), and fills only the
// client hints and language header that a rewritten fetch can lose. That keeps
// navigator, HTTP headers and the Wisp connection describing the same device.
function identityHeaders() {
    const out = [];
    const nav = self.navigator || {};
    const uaData = nav.userAgentData;
    if (uaData && Array.isArray(uaData.brands) && uaData.brands.length) {
        const brands = uaData.brands
            .filter(item => item && item.brand)
            .map(item => `"${String(item.brand).replace(/["\\]/g, '')}";v="${String(item.version || '').replace(/[^0-9.]/g, '')}"`)
            .join(', ');
        if (brands) out.push(['sec-ch-ua', brands]);
        out.push(['sec-ch-ua-mobile', uaData.mobile ? '?1' : '?0']);
        if (uaData.platform) {
            out.push(['sec-ch-ua-platform', `"${String(uaData.platform).replace(/["\\]/g, '')}"`]);
        }
    }
    const languages = Array.isArray(nav.languages) ? nav.languages.filter(Boolean) : (nav.language ? [nav.language] : []);
    if (languages.length) out.push(['accept-language', languages.join(',')]);
    return out;
}

function withIdentityHeaders(headers) {
    const list = [];
    if (headers && typeof headers.forEach === 'function' && !Array.isArray(headers)) {
        headers.forEach((value, key) => list.push([key, value]));
    } else if (headers) {
        for (const pair of (Array.isArray(headers) ? headers : Object.entries(headers))) {
            if (Array.isArray(pair) && pair.length >= 2) list.push([pair[0], pair[1]]);
        }
    }
    const seen = new Set(list.map(pair => String(pair[0] || '').toLowerCase()));
    for (const pair of identityHeaders()) {
        if (!seen.has(pair[0])) list.push(pair);
    }
    return list;
}

// Base64-XOR codec matching app/proxy-path.js
function encodeB64Xor(url) {
    const s = url == null ? '' : String(url);
    if (!s || s === 'undefined') return '';
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i] ^ 90);
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeB64Xor(raw) {
    const s = raw == null ? '' : String(raw);
    if (!s || s === 'undefined') return '';
    try {
        let t = s.replace(/-/g, '+').replace(/_/g, '/');
        while (t.length % 4) t += '=';
        const bin = atob(t);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i) ^ 90;
        }
        return new TextDecoder().decode(bytes);
    } catch {
        return '';
    }
}

// Alternating XOR codec for Ultraviolet (/view/)
function encodeUvXor(str) {
    if (!str) return str;
    let out = '';
    for (let i = 0; i < str.length; i++) {
        out += i % 2 ? String.fromCharCode(str.charCodeAt(i) ^ 2) : str[i];
    }
    return encodeURIComponent(out);
}

function decodeUvXor(str) {
    if (!str) return '';
    try {
        const s = decodeURIComponent(str);
        let out = '';
        for (let i = 0; i < s.length; i++) {
            out += i % 2 ? String.fromCharCode(s.charCodeAt(i) ^ 2) : s[i];
        }
        return out;
    } catch {
        return '';
    }
}

export function normalizeUrl(input) {
    const raw = String(input || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (/^[^\s]+\.[^\s]{2,}(\/.*)?$/i.test(raw) && !raw.includes(' ')) {
        return 'https://' + raw;
    }
    return 'https://duckduckgo.com/?q=' + encodeURIComponent(raw);
}

// The plugin may see a URL Scramjet already rewrote (a proxy path on this
// origin). Posting that to the parent would proxy our own proxy URL, so decode
// it back to the site URL first. A real http(s) URL is returned unchanged.
function popupRealUrl(raw, base) {
    try {
        const abs = new URL(raw, base).href;
        if (!/^https?:/i.test(abs)) return '';
        return decodeProxyFrameUrl(abs) || abs;
    } catch { return ''; }
}

function popupStub(notify, base) {
    // Sign-in flows often touch more than .closed on the popup: they read
    // .location, write into .document, or attach an onload. Returning an object
    // without those members made the caller throw and blank the whole page.
    // The handle stays inert, but every common member is safe to read or call.
    // A URL assigned to .location or .location.href is forwarded to the parent
    // so a blank popup that is navigated later still opens a Nexus tab.
    const noop = () => {};
    const openUrl = value => {
        try {
            const abs = popupRealUrl(String(value == null ? '' : value), base || location.href);
            if (abs && typeof notify === 'function') notify(abs);
        } catch {}
    };
    let locationHref = 'about:blank';
    const locationObj = { assign: openUrl, replace: openUrl, reload: noop };
    Object.defineProperty(locationObj, 'href', {
        enumerable: true,
        get: () => locationHref,
        set: value => { locationHref = String(value == null ? '' : value); openUrl(value); }
    });
    const inertBody = { innerHTML: '', style: {}, appendChild: noop, addEventListener: noop };
    const inertDocument = {
        readyState: 'complete',
        title: '',
        body: inertBody,
        documentElement: { style: {}, appendChild: noop },
        write: noop,
        writeln: noop,
        open: noop,
        close: noop,
        createElement: () => ({ style: {}, setAttribute: noop, appendChild: noop }),
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: noop,
        removeEventListener: noop,
        location: locationObj
    };
    const handle = {
        closed: false,
        name: '',
        length: 0,
        document: inertDocument,
        focus: noop,
        blur: noop,
        close() { handle.closed = true; },
        postMessage: noop,
        addEventListener: noop,
        removeEventListener: noop,
        dispatchEvent: () => false
    };
    Object.defineProperty(handle, 'location', {
        enumerable: true,
        get: () => locationObj,
        set: value => { if (!value || typeof value !== 'object') openUrl(value); }
    });
    // Self-references are what popup code expects when it walks the window
    // tree; pointing them back at the inert handle keeps that traversal safe.
    // Keep them non-enumerable so JSON.stringify/structured clone of the handle
    // does not hit a cycle.
    for (const key of ['self', 'parent', 'top', 'opener', 'frames']) {
        Object.defineProperty(handle, key, { value: handle, enumerable: false });
    }
    return handle;
}

export function decodeProxyFrameUrl(frameSrc) {
    if (!frameSrc || frameSrc === 'about:blank') return '';
    try {
        const u = new URL(frameSrc, location.origin);
        // Only this proxy's own paths are encoded. A real site URL that happens
        // to contain /c/<a>/<b>/ must not be decoded into a different address.
        if (u.origin !== location.origin) return '';
        const p = u.pathname;
        const viewPrefix = BASE_PATH + 'view/';
        if (p.startsWith(viewPrefix)) {
            return decodeUvXor(p.slice(viewPrefix.length));
        }
        const m = p.match(/\/(?:c|sj)\/[^/]+\/[^/]+\/(.+)$/);
        if (m) {
            return decodeB64Xor(m[1]) || decodeUvXor(m[1]);
        }
    } catch {}
    return '';
}

function lockGlobal(name) {
    try {
        const value = self[name];
        if (value == null) return;
        Object.defineProperty(self, name, {
            configurable: true,
            enumerable: true,
            get: () => value,
            set: () => {}
        });
    } catch {}
}

function loadScriptOnce(src, checkGlobal, fallbacks = [], lockName = '') {
    return new Promise((resolve, reject) => {
        const finish = () => {
            if (lockName) lockGlobal(lockName);
            resolve();
        };
        if (checkGlobal && checkGlobal()) return finish();
        for (const s of document.scripts) {
            if (s.src && s.src.includes(src) && (!checkGlobal || checkGlobal())) {
                return finish();
            }
        }
        const sources = [src, ...fallbacks];
        let index = 0;
        const tryNext = () => {
            if (index >= sources.length) {
                diag('asset', 'all sources failed ' + src);
                reject(new Error('Failed to load Scramjet script: ' + src));
                return;
            }
            const source = sources[index++];
            const startedAt = Date.now();
            diag('asset', 'load ' + source, { attempt: index });
            const el = document.createElement('script');
            el.src = source;
            el.async = true;
            if (source === src || index === sources.length) {
                el.fetchPriority = 'high';
            }
            const timer = setTimeout(() => {
                el.onload = el.onerror = null;
                diag('asset', 'timeout ' + source, { attempt: index, ms: Date.now() - startedAt });
                tryNext();
            }, source === src ? 15000 : 10000);
            el.onload = () => {
                clearTimeout(timer);
                const ready = !checkGlobal || !!checkGlobal();
                diag('asset', (ready ? 'loaded ' : 'loaded without global ') + source, { ms: Date.now() - startedAt });
                if (ready) finish();
                else tryNext();
            };
            el.onerror = () => {
                clearTimeout(timer);
                diag('asset', 'error ' + source, { ms: Date.now() - startedAt });
                tryNext();
            };
            document.head.appendChild(el);
        };
        tryNext();
    });
}

function findScramjetController() {
    if (self.$_8e29 && self.$_8e29.Controller) return self.$_8e29;
    for (const k of Object.keys(self)) {
        if (/^\$_[0-9a-f]{4}$/.test(k) && self[k] && self[k].Controller) {
            return self[k];
        }
    }
    return null;
}

function testWisp(url, timeoutMs = 5000) {
    return new Promise(resolve => {
        let settled = false;
        let ws;
        const done = ok => {
            if (settled) return;
            settled = true;
            resolve(ok);
        };
        const timer = setTimeout(() => {
            try { ws?.close(); } catch {}
            done(false);
        }, timeoutMs);
        try {
            ws = new WebSocket(url);
            ws.onopen = () => { clearTimeout(timer); ws.close(); done(true); };
            ws.onerror = () => { clearTimeout(timer); done(false); };
        } catch {
            clearTimeout(timer);
            done(false);
        }
    });
}

function buildWispUrl(host) {
    // The public relays are TLS-only: ws:// gets a 3xx redirect, and a browser
    // does not complete a WebSocket handshake across that redirect. This page
    // is normally https, but a http:// origin (LAN IP, local test) would fail
    // every relay with only a redirect to show for it.
    return `wss://${host}/wisp/`;
}

export function getSettings() {
    return {
        mode: readSetting(STORAGE_KEYS.mode) === 'std' ? 'std' : 'exp',
        adblock: readSetting(STORAGE_KEYS.adblock) !== '0',
        proxyCache: readSetting(STORAGE_KEYS.cache) !== '0',
        customWisp: readSetting(STORAGE_KEYS.customWisp) || ''
    };
}

export function saveSettings(partial) {
    if (partial.mode !== undefined) {
        writeSetting(STORAGE_KEYS.mode, partial.mode === 'std' ? 'std' : 'exp');
    }
    if (partial.adblock !== undefined) {
        writeSetting(STORAGE_KEYS.adblock, partial.adblock ? '1' : '0');
        syncWorkerFlags();
    }
    if (partial.proxyCache !== undefined) {
        writeSetting(STORAGE_KEYS.cache, partial.proxyCache ? '1' : '0');
        syncWorkerFlags();
    }
    if (partial.customWisp !== undefined) {
        const v = String(partial.customWisp || '').trim();
        if (v) writeSetting(STORAGE_KEYS.customWisp, v);
        else removeSetting(STORAGE_KEYS.customWisp);
    }
}

export function syncWorkerFlags() {
    const sw = navigator.serviceWorker && navigator.serviceWorker.controller;
    if (!sw) return;
    const s = getSettings();
    sw.postMessage({ type: 'nocturne-adblock', on: s.adblock });
    sw.postMessage({ type: 'nocturne-proxy-cache', on: s.proxyCache });
}

async function ensureServiceWorker() {
    if (!('serviceWorker' in navigator)) {
        throw new Error('Service Workers are not supported in this browser.');
    }
    const swUrl = BASE_PATH + 'sw.js';
    const reg = await navigator.serviceWorker.register(swUrl, {
        scope: BASE_PATH,
        updateViaCache: 'none'
    });

    const hasController = () => (navigator.serviceWorker.controller?.scriptURL || '').indexOf('sw.js') !== -1;
    const sendClaim = target => {
        try {
            if (target) target.postMessage({ type: 'nocturne-claim' });
        } catch {}
    };
    const waitForController = timeoutMs => new Promise(resolve => {
        if (hasController()) return resolve(true);
        const timer = setTimeout(done, timeoutMs);
        function done() {
            clearTimeout(timer);
            navigator.serviceWorker.removeEventListener('controllerchange', onChange);
            resolve(hasController());
        }
        function onChange() {
            if (hasController()) done();
            else sendClaim(reg.waiting || reg.installing || reg.active);
        }
        navigator.serviceWorker.addEventListener('controllerchange', onChange);
        sendClaim(reg.installing);
        sendClaim(reg.waiting);
        sendClaim(reg.active);
        onChange();
    });

    await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Service Worker ready timeout')), 25000))
    ]);

    sendClaim(reg.active || reg.waiting || reg.installing);
    await waitForController(8000);

    if (!hasController()) {
        let reloaded = false;
        try { reloaded = sessionStorage.getItem('sj-sw-claim') === '1'; } catch {}
        if (!reloaded) {
            try { sessionStorage.setItem('sj-sw-claim', '1'); } catch {}
            location.reload();
            await new Promise(() => {});
        }
        await waitForController(12000);
    }

    if (!hasController()) {
        throw new Error('Service Worker did not take control. Reload the page to activate.');
    }
    try { sessionStorage.removeItem('sj-sw-claim'); } catch {}

    syncWorkerFlags();
    startServiceWorkerKeepAlive();
    return navigator.serviceWorker.controller;
}

// Browsers terminate an idle service worker after roughly thirty seconds. A
// terminated worker wakes with an empty routing table, so the next proxied
// navigation is either not intercepted at all (the old page stays put) or
// stalls on a message port that belongs to the dead worker. Posting any
// message resets the idle timer; a plain string is the safest payload because
// every message listener ignores non-object data. Fifteen seconds leaves
// enough margin for a throttled background tab.
let serviceWorkerKeepAlive = null;
export function startServiceWorkerKeepAlive() {
    if (serviceWorkerKeepAlive) return serviceWorkerKeepAlive;
    if (!('serviceWorker' in navigator)) return null;
    const ping = () => {
        try {
            const controller = navigator.serviceWorker.controller;
            if (controller) controller.postMessage('keepalive');
        } catch {}
    };
    ping();
    serviceWorkerKeepAlive = setInterval(() => {
        try {
            if (!document.hidden) ping();
        } catch {}
    }, 15000);
    try {
        document.addEventListener('visibilitychange', () => { if (!document.hidden) ping(); });
        window.addEventListener('focus', ping);
        window.addEventListener('pageshow', ping);
    } catch {}
    return serviceWorkerKeepAlive;
}

async function resolveWispServer(excludeHost = '') {
    const custom = (readSetting(STORAGE_KEYS.customWisp) || '').trim();
    if (custom) {
        const u = new URL(custom);
        if (u.protocol !== 'wss:' && u.protocol !== 'ws:') {
            throw new Error('Custom Wisp URL must start with wss:// or ws://');
        }
        const t0 = Date.now();
        const ok = await testWisp(custom, 6000);
        diag('wisp', (ok ? 'ok ' : 'fail ') + custom, { ms: Date.now() - t0, custom: true });
        if (!ok) throw new Error('Custom Wisp server did not respond: ' + custom);
        return custom;
    }

    // excludeHost is a hostname, so compare hosts rather than raw URLs.
    const excluded = String(excludeHost || '').toLowerCase();
    const primary = buildWispUrl(PRIMARY_WISP_HOST);
    const last = readSetting(STORAGE_KEYS.lastWisp);
    const urls = [];
    const seen = new Set();
    const add = url => {
        if (!url || seen.has(url) || hostOfUrl(url) === excluded) return;
        seen.add(url);
        urls.push(url);
    };
    add(primary);
    if (last) add(last);
    for (const host of PUBLIC_WISP_HOSTS) add(buildWispUrl(host));
    if (!urls.length) {
        throw new Error('Could not connect to any public Wisp server. Try a custom Wisp URL in Settings.');
    }

    // Start every probe immediately. The old order waited six seconds for the
    // primary and five more for a cached fallback before trying the rest; a
    // network that blocks either host looked like an eleven-second boot and
    // could outlast the navigation budget. The primary still gets a short head
    // start so a healthy network stays on one egress.
    const probes = new Map();
    const probe = url => {
        if (!probes.has(url)) {
            const t0 = Date.now();
            probes.set(url, testWisp(url, 6000).then(ok => {
                diag('wisp', (ok ? 'ok ' : 'fail ') + url, {
                    ms: Date.now() - t0,
                    primary: url === primary,
                    last: url === last
                });
                return { url, ok };
            }));
        }
        return probes.get(url);
    };
    for (const url of urls) probe(url);

    const primaryProbe = urls.includes(primary)
        ? probe(primary)
        : Promise.resolve({ url: primary, ok: false });
    const headStart = await Promise.race([
        primaryProbe,
        new Promise(resolve => setTimeout(() => resolve(null), 1200))
    ]);
    if (headStart && headStart.ok) {
        writeSetting(STORAGE_KEYS.lastWisp, primary);
        return primary;
    }

    const winner = await new Promise(resolve => {
        let remaining = urls.length;
        let settled = false;
        for (const url of urls) {
            probe(url).then(result => {
                if (settled) return;
                if (result.ok) {
                    settled = true;
                    resolve(result);
                    return;
                }
                if (--remaining === 0) {
                    settled = true;
                    resolve(null);
                }
            });
        }
    });
    if (!winner) {
        throw new Error('Could not connect to any public Wisp server. Try a custom Wisp URL in Settings.');
    }
    writeSetting(STORAGE_KEYS.lastWisp, winner.url);
    return winner.url;
}

function requestBodyBranches(body, count) {
    if (count <= 1) return [body];
    if (body == null) return new Array(count).fill(null);
    try {
        if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
            const branches = [body];
            while (branches.length < count) {
                const last = branches.pop();
                const pair = last.tee();
                branches.push(pair[0], pair[1]);
            }
            return branches;
        }
    } catch {}
    // Strings, ArrayBuffers and Blobs are replayable as-is.
    return new Array(count).fill(body);
}

// A Wisp can accept the WebSocket and still fail target HTTP requests. That
// is the intermittent "Still connecting" / 503 page: the health check only
// proves the relay is listening, not that its egress is usable. This transport
// keeps the same primary relay for every device (so cookies, rate limits and
// reputation stay put) and only steps to the next relay after a real transport
// failure. Nocturne's model, adapted to Nexus's public relay set.
class WispFailoverTransport {
    constructor(Epoxy, urls) {
        const seen = new Set();
        this.entries = [];
        for (const raw of urls || []) {
            const url = String(raw || '').trim();
            if (!url || seen.has(url)) continue;
            seen.add(url);
            const transport = createTransport(Epoxy, url);
            this.entries.push({ url, transport, failed: false });
        }
        if (!this.entries.length) throw new Error('No Wisp relay available');
        // Leave `ready` unset: Scramjet calls init() before the first request and
        // an Epoxy transport is not usable until its Wisp client is initialised.
        this._initPromise = null;
    }

    init() {
        if (!this._initPromise) {
            this._initPromise = Promise.all(this.entries.map(entry => this._initEntry(entry).catch(error => {
                entry.failed = true;
                entry.failedAt = Date.now();
                diag('health', 'relay init failed: ' + entry.url, { error: String(error && error.message || error) });
            }))).then(() => {
                if (!this.entries.some(entry => entry.inited)) {
                    throw new Error('All Wisp relays failed to initialise.');
                }
            });
        }
        return this._initPromise;
    }

    async _initEntry(entry) {
        if (entry.inited) return;
        let timer;
        try {
            await Promise.race([
                Promise.resolve(entry.transport.init?.()),
                new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Wisp init timeout')), 20000); })
            ]);
            entry.inited = true;
        } finally {
            clearTimeout(timer);
        }
    }

    async _ensure(entry) {
        await this._initEntry(entry);
    }

    _usable(response) {
        const status = Number(response && response.status);
        return !(status === 403 || status === 429 || status === 451 || status === 502 || status === 503 || status === 504);
    }

    async request(url, method, body, headers, signal) {
        let lastResponse = null;
        let lastError = null;
        const upper = String(method || 'GET').toUpperCase();
        const safeToRetry = upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS';
        const deadline = Date.now() + 60000;
        const usableEntries = this.entries.filter(entry => !entry.failed || Date.now() - (entry.failedAt || 0) > 30000);
        const candidates = usableEntries.length ? usableEntries : this.entries;
        // A non-idempotent request gets one alternate relay, not all four. The
        // body is split up front so the fallback never reads a consumed stream.
        const limit = safeToRetry ? candidates.length : 1;
        const branches = requestBodyBranches(body, limit);
        const attempts = Math.min(limit, branches.length);
        for (let index = 0; index < attempts; index++) {
            if (Date.now() > deadline) break;
            const entry = candidates[index];
            try {
                await this._ensure(entry);
                const response = await entry.transport.request(url, method, branches[index], headers, signal);
                if (this._usable(response)) {
                    if (entry.failed) {
                        entry.failed = false;
                        diag('health', 'relay recovered: ' + entry.url);
                    }
                    return response;
                }
                lastResponse = response;
                if (!entry.failed) {
                    entry.failed = true;
                    entry.failedAt = Date.now();
                    diag('health', 'relay egress failed (' + Number(response && response.status) + '), trying next: ' + entry.url);
                }
                // A non-idempotent request only gets here with a second body
                // branch. GET/HEAD/OPTIONS can safely use every relay.
                if (!safeToRetry && index + 1 >= attempts) return response;
            } catch (error) {
                lastError = error;
                if (!entry.failed) {
                    entry.failed = true;
                    entry.failedAt = Date.now();
                    diag('health', 'relay request failed, trying next: ' + entry.url, { error: String(error && error.message || error) });
                }
                if (!safeToRetry && index + 1 >= attempts) throw error;
            }
        }
        if (lastResponse) return lastResponse;
        throw lastError || new Error('All Wisp relays failed this request.');
    }

    connect(url, protocols, requestHeaders, onOpen, onData, onClose, onError) {
        // Scramjet's WebSocket wrapper destructures [send, close] synchronously,
        // so return a pair immediately. Queue sends until a relay opens; if an
        // asynchronous handshake fails, transparently try the next relay.
        const ordered = this.entries.filter(entry => entry.inited).concat(this.entries.filter(entry => !entry.inited));
        // Scramjet hands WebSocket headers as an array of pairs; accept a
        // Headers instance too, but never pass a non-iterable object to Wisp.
        const wsHeaders = requestHeaders && !Array.isArray(requestHeaders) && typeof requestHeaders[Symbol.iterator] === 'function'
            ? [...requestHeaders]
            : requestHeaders;
        let current = null;
        let index = 0;
        let opened = false;
        let closed = false;
        const pending = [];
        const tryNext = (error) => {
            if (closed) return;
            const entry = ordered[index++];
            if (!entry) {
                onError?.(error || new Error('All Wisp relays failed the WebSocket handshake.'));
                return;
            }
            try {
                const pair = entry.transport.connect(url, protocols, wsHeaders,
                    (...args) => {
                        if (opened) return;
                        opened = true;
                        onOpen?.(...args);
                        while (pending.length) {
                            try { current?.send(pending.shift()); } catch { break; }
                        }
                    },
                    (...args) => { if (current && current.entry === entry) onData?.(...args); },
                    (...args) => { if (current && current.entry === entry) onClose?.(...args); },
                    (reason) => {
                        if (current && current.entry === entry) tryNext(reason);
                    }
                );
                current = { entry, send: pair[0], close: pair[1] };
                if (closed) { try { pair[1](1000, 'closed'); } catch {} }
            } catch (reason) {
                tryNext(reason);
            }
        };
        const send = (data) => {
            if (current) return current.send(data);
            pending.push(data);
            return undefined;
        };
        const close = (code, reason) => {
            closed = true;
            pending.length = 0;
            return current ? current.close(code, reason) : undefined;
        };
        tryNext(null);
        return [send, close];
    }

    dispose() {
        for (const entry of this.entries) {
            try { entry.transport.close?.(); } catch {}
            try { entry.transport.dispose?.(); } catch {}
        }
    }
}

function failoverWispUrls(primary) {
    const urls = [primary];
    for (const host of PUBLIC_WISP_HOSTS) urls.push(buildWispUrl(host));
    return urls;
}

function buildScramjetPlugins(ctlModule) {
    const ManagedPlugin = ctlModule && ctlModule.ManagedPlugin;
    if (!ManagedPlugin) return [];

    function onPreInit(frame, fn, plugin) {
        const list = frame.hooks.init.pre.tap.callbacks;
        const key = frame.hooks.init.pre.key;
        (list[key] = list[key] || []).push({
            callback: (...args) => { try { return fn(...args); } catch {} },
            plugin,
            order: {}
        });
    }

    class WebRtcRelayPlugin extends ManagedPlugin {
        dependencies = [];
        get name() { return 'wr'; }
        install(frame) {
            onPreInit(frame, win => {
                const Orig = win.RTCPeerConnection;
                if (!Orig) return;
                function Wrapped(cfg, ...rest) {
                    return new Orig(Object.assign({}, cfg, { iceTransportPolicy: 'relay' }), ...rest);
                }
                Wrapped.prototype = Orig.prototype;
                if (Orig.generateCertificate) {
                    Wrapped.generateCertificate = Orig.generateCertificate.bind(Orig);
                }
                win.RTCPeerConnection = win.webkitRTCPeerConnection = win.mozRTCPeerConnection = Wrapped;
            }, this);
        }
    }

    class PopupInterceptPlugin extends ManagedPlugin {
        dependencies = [];
        get name() { return 'pp'; }
        install(frame) {
            onPreInit(frame, win => {
                const parentWin = win.parent;
                const origOpen = win.open;
                win.open = function (url, target, features) {
                    // Every non-_self popup gets a handle, even '' or
                    // about:blank. The common OAuth pattern opens a blank
                    // window first and assigns its location later; falling
                    // through to the blocked native open returned null there,
                    // and touching null.closed blanked the whole page.
                    if (target !== '_self') {
                        const frameUrl = win.location.href;
                        const base = decodeProxyFrameUrl(frameUrl) || frameUrl;
                        const raw = String(url == null ? '' : url).trim();
                        const notify = abs => {
                            try { parentWin.postMessage({ type: 'nexus:popup', url: abs }, '*'); } catch {}
                        };
                        const abs = raw ? popupRealUrl(raw, base) : '';
                        if (abs) notify(abs);
                        return popupStub(notify, base);
                    }
                    return origOpen ? origOpen.call(this, url, target, features) : null;
                };
                if (win.document) {
                    win.document.addEventListener('click', e => {
                        const a = e.target && e.target.closest && e.target.closest('a');
                        if (!a || a.target !== '_blank' || !a.href) return;
                        const abs = popupRealUrl(a.href, win.location.href);
                        if (abs) {
                            e.preventDefault();
                            parentWin.postMessage({ type: 'nexus:popup', url: abs }, '*');
                        }
                    }, true);
                }
            }, this);
        }
    }

    return [new WebRtcRelayPlugin(), new PopupInterceptPlugin()];
}

// A single proxied request can hang forever on a stalled network, and the
// controller can only show its error page if the promise settles. Cap the wait
// for response headers; bodies still stream normally after that. The transport
// does not honour abort signals, so this settles the promise, not the socket.
// Epoxy 3.x can reuse a keep-alive socket that the site or a NAT has already
// closed; the request then never settles. The old race rejected after 20s but
// left the socket and request running, and could spend most of the route
// budget before trying another relay. Abort it so the failover transport can
// move to the next egress. A slow first byte from a real site still gets a
// generous deadline.
const PROXY_REQUEST_TIMEOUT = 15000;

function createTransport(EpoxyClass, wisp) {
    class NexusTransport extends EpoxyClass {
        request(url, method, body, headers, signal) {
            const timeoutMs = /^(GET|HEAD|OPTIONS)$/i.test(String(method || 'GET'))
                ? PROXY_REQUEST_TIMEOUT
                : PROXY_REQUEST_TIMEOUT + 5000;
            const controller = new AbortController();
            const onAbort = () => {
                try { controller.abort(signal && signal.reason); } catch { try { controller.abort(); } catch {} }
            };
            if (signal) {
                if (signal.aborted) onAbort();
                else signal.addEventListener('abort', onAbort, { once: true });
            }
            let timer;
            const timeout = new Promise((_, reject) => {
                timer = setTimeout(() => {
                    onAbort();
                    reject(new Error('Proxy request timed out'));
                }, timeoutMs);
            });
            const pending = Promise.resolve().then(() => super.request(url, method, body, withIdentityHeaders(headers), controller.signal));
            // The timeout can win the race; keep a late rejection from becoming
            // an unhandled rejection after that.
            pending.catch(() => {});
            return Promise.race([pending, timeout])
                .finally(() => {
                    clearTimeout(timer);
                    if (signal) signal.removeEventListener('abort', onAbort);
                });
        }
    }
    return new NexusTransport({ wisp });
}

export class NexusProxy {
    constructor(onStatus) {
        this.onStatus = typeof onStatus === 'function' ? onStatus : () => {};
        this.wispUrl = null;
        this.mode = getSettings().mode;
        this.sjController = null;
        this.sjFrames = new WeakMap();
        this.bmConnection = null;
        this._initPromise = null;
        this.Epoxy = null;
        this.lastHealth = null;
        this.needsHealth = false;
        this._healthPromise = null;
    }

    async init(forceReconnect = false) {
        if (this._initPromise && !forceReconnect) return this._initPromise;
        this._initPromise = this._boot().catch(err => {
            this._initPromise = null;
            throw err;
        });
        return this._initPromise;
    }

    async _boot() {
        this.mode = getSettings().mode;
        diag('boot', 'mode ' + this.mode);
        this.onStatus('Starting Service Worker...');
        const t0 = Date.now();
        const swController = await ensureServiceWorker();
        diag('boot', 'service worker ready', { ms: Date.now() - t0, script: swController.scriptURL });

        this.onStatus('Connecting to Wisp relay...');
        this.wispUrl = await resolveWispServer();
        this.lastHealth = { at: Date.now(), ok: true, wisp: this.wispUrl, ms: 0 };
        diag('boot', 'transport selected: ' + this.wispUrl);
        if (this.mode === 'exp') {
            this.onStatus('Loading Scramjet runtime...');
            await this._initScramjet(swController);
        } else {
            this.onStatus('Connected (' + new URL(this.wispUrl).host + ')');
            await this._initUltraviolet();
        }
        startServiceWorkerKeepAlive();
        diag('boot', 'proxy ready');
        return this.wispUrl;
    }

    // A Scramjet frame and its message port can outlive the worker that owned
    // them. Dropping the frame makes the next navigation build a fresh one
    // instead of reusing a routing table that no longer answers. This is the
    // same recovery as reloading the frame, without losing the Nexus tab.
    resetFrame(iframe) {
        if (!iframe) return;
        const frame = this.sjFrames.get(iframe);
        this.sjFrames.delete(iframe);
        try { if (frame && typeof frame.destroy === 'function') frame.destroy(); } catch {}
        try { iframe.src = 'about:blank'; } catch {}
    }

    async _initScramjet(swController) {
        const rtUrl = BASE_PATH + 'edu/res/rt.js?v=' + SJ_VER;
        const ctlUrl = BASE_PATH + 'edu/core/controller.api.js?v=' + CTL_VER;
        const injUrl = BASE_PATH + 'edu/core/controller.inject.js?v=' + CTL_VER;
        const wasmUrl = BASE_PATH + 'edu/res/rt.wasm?v=' + SJ_VER;
        const ioUrl = BASE_PATH + 'app/modules/io/index.mjs?v=' + IO_VER;
        diag('asset', 'runtime paths', { rt: rtUrl, ctl: ctlUrl, inject: injUrl, wasm: wasmUrl, io: ioUrl });

        const importStartedAt = Date.now();
        diag('asset', 'import ' + ioUrl);
        const [, ioMod] = await Promise.all([
            loadScriptOnce(
                rtUrl,
                () => !!self.$_rt,
                SCRAMJET_SCRIPT_MIRRORS.map(base => base + 'rt.js'),
                '$_rt'
            ).then(() =>
                loadScriptOnce(
                    ctlUrl,
                    () => !!findScramjetController(),
                    SCRAMJET_SCRIPT_MIRRORS.map(base => base + 'controller.api.js')
                )
            ),
            import(ioUrl)
        ]);
        diag('asset', 'imported ' + ioUrl, { ms: Date.now() - importStartedAt });

        const Epoxy = ioMod.default;
        this.Epoxy = Epoxy;
        const transport = new WispFailoverTransport(Epoxy, failoverWispUrls(this.wispUrl));
        this._activeTransport = transport;

        const ctlMod = findScramjetController();
        if (!ctlMod || typeof ctlMod.Controller !== 'function') {
            throw new Error('Scramjet controller failed to load.');
        }

        const { Controller } = ctlMod;
        this.sjController = new Controller({
            transport,
            serviceworker: swController,
            config: {
                prefix: BASE_PATH + 'c/',
                _rtPath: rtUrl,
                injectPath: injUrl,
                wasmPath: wasmUrl,
                virtualWasmPath: 'rt.wasm.js',
                codec: { encode: encodeB64Xor, decode: decodeB64Xor }
            }
        });

        await Promise.race([
            this.sjController.wait(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Scramjet init timeout')), 40000))
        ]);
        this.sjController.setTransport(transport);
        diag('boot', 'scramjet controller ready');

        const syncControllerPort = () => {
            const ctrl = navigator.serviceWorker.controller;
            if (!ctrl || !this.sjController) return;
            try {
                this.sjController.serviceWorkerController = ctrl;
                // Leave guardServiceWorkerRevive to the controller: it clears
                // it 5s after ready, so an early revive cannot close a port
                // that is still being set up on a slow device.
                if (typeof this.sjController.setupMessagePort === 'function') {
                    this.sjController.setupMessagePort();
                }
            } catch {}
            syncWorkerFlags();
        };
        navigator.serviceWorker.addEventListener('controllerchange', syncControllerPort);
        syncControllerPort();

    }

    async _initUltraviolet() {
        const netMod = await import(BASE_PATH + 'app/modules/net/index.mjs');
        const BareMuxConnection = netMod._NMC || netMod.BareMuxConnection || netMod.default;
        if (!this.bmConnection) {
            this.bmConnection = new BareMuxConnection(BASE_PATH + 'app/worker.js');
        }

        const ioUrl = BASE_PATH + 'app/modules/io/index.mjs?v=' + IO_VER;
        const transportCode = `
            const { default: Epoxy } = await import(${JSON.stringify(ioUrl)});
            function toEntries(h) {
                if (!h || typeof h[Symbol.iterator] === 'function') return h;
                return Object.entries(h);
            }
            function toObject(h) {
                if (!h || typeof h !== 'object' || !Array.isArray(h)) return h;
                const o = {};
                for (const p of h) {
                    if (Array.isArray(p) && p.length >= 2) {
                        const k = p[0].toLowerCase();
                        // Set-Cookie is not a comma-separated list. UV parses
                        // the array itself and deletes the header before it
                        // builds the page response, so keep every cookie.
                        if (k === 'set-cookie') {
                            if (!Array.isArray(o[k])) o[k] = [];
                            o[k].push(p[1]);
                        } else {
                            o[k] = o[k] ? o[k] + ', ' + p[1] : p[1];
                        }
                    }
                }
                return o;
            }
            function withIdentityHeaders(h) {
                const list = Array.from(toEntries(h) || []).map(p => [p[0], p[1]]);
                const seen = new Set(list.map(p => String(p[0] || '').toLowerCase()));
                const nav = self.navigator || {};
                const ua = nav.userAgentData;
                const extra = [];
                if (ua && Array.isArray(ua.brands) && ua.brands.length) {
                    const brands = ua.brands.filter(x => x && x.brand)
                        .map(x => '"' + String(x.brand).replace(/"/g, '') + '";v="' + String(x.version || '').replace(/[^0-9.]/g, '') + '"')
                        .join(', ');
                    if (brands) extra.push(['sec-ch-ua', brands]);
                    extra.push(['sec-ch-ua-mobile', ua.mobile ? '?1' : '?0']);
                    if (ua.platform) extra.push(['sec-ch-ua-platform', '"' + String(ua.platform).replace(/"/g, '') + '"']);
                }
                const langs = Array.isArray(nav.languages) ? nav.languages.filter(Boolean) : (nav.language ? [nav.language] : []);
                if (langs.length) extra.push(['accept-language', langs.join(',')]);
                for (const p of extra) if (!seen.has(p[0])) list.push(p);
                return list;
            }
            const WISPS = ${JSON.stringify(failoverWispUrls(this.wispUrl))};
            class NexusEpoxy extends Epoxy {
                constructor(config) {
                    super(config);
                    this.__nexusPool = WISPS.map(w => new Epoxy({ wisp: w }));
                }
                async request(r, m, b, h, s) {
                    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(String(m || 'GET').toUpperCase());
                    const pool = unsafe ? this.__nexusPool.slice(0, 1) : this.__nexusPool;
                    let last = null;
                    let lastError = null;
                    for (const transport of pool) {
                        let timer;
                        const controller = new AbortController();
                        const onAbort = () => {
                            try { controller.abort(s && s.reason); } catch { try { controller.abort(); } catch {} }
                        };
                        if (s && typeof s.addEventListener === 'function') {
                            if (s.aborted) onAbort();
                            else s.addEventListener('abort', onAbort, { once: true });
                        }
                        try {
                            if (!transport.__nexusInit) transport.__nexusInit = transport.init?.();
                            await transport.__nexusInit;
                            const timeout = new Promise((_, reject) => {
                                timer = setTimeout(() => {
                                    onAbort();
                                    reject(new Error('Proxy request timed out'));
                                }, 15000);
                            });
                            const pending = Promise.resolve().then(() => transport.request(r, m, b, withIdentityHeaders(h), controller.signal));
                            pending.catch(() => {});
                            const res = await Promise.race([pending, timeout]);
                            res.headers = toObject(res.headers);
                            if (![403, 429, 451, 502, 503, 504].includes(Number(res.status))) return res;
                            last = res;
                        } catch (error) {
                            lastError = error;
                        } finally {
                            clearTimeout(timer);
                            if (s && typeof s.removeEventListener === 'function') s.removeEventListener('abort', onAbort);
                        }
                    }
                    if (last) return last;
                    throw lastError || new Error('All Wisp relays failed this request.');
                }
                connect(u, p, rh, oo, om, oc, oe) {
                    const relays = this.__nexusPool;
                    let current = null;
                    let next = 0;
                    let opened = false;
                    let closed = false;
                    const pending = [];
                    const tryNext = (error) => {
                        if (closed) return;
                        const transport = relays[next++];
                        if (!transport) {
                            oe?.(error || new Error('All Wisp relays failed the WebSocket handshake.'));
                            return;
                        }
                        try {
                            const pair = transport.connect(u, p, toEntries(rh),
                                (...args) => {
                                    if (opened) return;
                                    opened = true;
                                    oo?.(...args);
                                    while (pending.length) {
                                        try { current?.send(pending.shift()); } catch { break; }
                                    }
                                },
                                (...args) => { if (current && current.transport === transport) om?.(...args); },
                                (...args) => { if (current && current.transport === transport) oc?.(...args); },
                                (reason) => { if (current && current.transport === transport) tryNext(reason); }
                            );
                            current = { transport, send: pair[0], close: pair[1] };
                            if (closed) { try { pair[1](1000, 'closed'); } catch {} }
                        } catch (reason) {
                            tryNext(reason);
                        }
                    };
                    const send = (data) => {
                        if (current) return current.send(data);
                        pending.push(data);
                        return undefined;
                    };
                    const close = (code, reason) => {
                        closed = true;
                        pending.length = 0;
                        return current ? current.close(code, reason) : undefined;
                    };
                    tryNext(null);
                    return [send, close];
                }
            }
            return [NexusEpoxy, ${JSON.stringify(ioUrl)}];
        `;

        await this.bmConnection.setManualTransport(transportCode, [{ wisp: this.wispUrl }]);
        diag('boot', 'ultraviolet transport ready');
    }

    // Transport health check: a single Wisp handshake with a deadline. Used by
    // the watchdog and by a retry after a failure, in both modes. Never on a
    // timer while a page is open: a second handshake can fail while the live
    // relay is still working, which is not a dropped transport.
    async checkTransport(timeoutMs = 10000) {
        if (!this.wispUrl) return false;
        if (this._healthPromise) return this._healthPromise;
        this._healthPromise = (async () => {
            const t0 = Date.now();
            const ok = await testWisp(this.wispUrl, timeoutMs);
            const ms = Date.now() - t0;
            this.lastHealth = { at: Date.now(), ok, wisp: this.wispUrl, ms };
            diag('health', (ok ? 'ok ' : 'FAILED ') + this.wispUrl, { ms });
            return ok;
        })().finally(() => { this._healthPromise = null; });
        return this._healthPromise;
    }

    async _applyTransport() {
        if (this.mode === 'exp') {
            if (!this.sjController || !this.Epoxy) {
                throw new Error('The Scramjet runtime is not ready.');
            }
            this._activeTransport?.dispose?.();
            const nextTransport = new WispFailoverTransport(this.Epoxy, failoverWispUrls(this.wispUrl));
            this._activeTransport = nextTransport;
            this.sjController.setTransport(nextTransport);
            return;
        }
        await this._initUltraviolet();
    }

    // Replace the transport with the next Wisp that answers. Only reports
    // failure when every candidate is unreachable.
    async reconnect() {
        const failedHost = hostOfUrl(this.wispUrl);
        diag('health', 'reconnecting, excluding ' + (failedHost || 'none'));
        const next = await resolveWispServer(failedHost);
        if (next === this.wispUrl) throw new Error('No alternate Wisp relay responded.');
        this.wispUrl = next;
        await this._applyTransport();
        this.lastHealth = { at: Date.now(), ok: true, wisp: next, ms: 0 };
        diag('health', 'transport replaced: ' + next);
        return next;
    }

    async ensureHealth() {
        if (!this.wispUrl) return false;
        // Two attempts with a generous deadline: one stalled handshake is not
        // evidence that the relay carrying this page is dead.
        if (await this.checkTransport(10000)) return true;
        await new Promise(resolve => setTimeout(resolve, 400));
        if (await this.checkTransport(10000)) return true;
        try {
            await this.reconnect();
            return true;
        } catch (err) {
            diag('health', 'reconnect failed: ' + (err && err.message ? err.message : err));
            return false;
        }
    }

    async navigate(iframe, input) {
        const target = normalizeUrl(input);
        if (!target) return '';
        await this.init();

        // Only pay for a health check after a failure or a dropped transport.
        // Both modes use a Wisp relay, and _applyTransport can replace it in
        // either one, so this is not mode-gated.
        if (this.needsHealth) {
            // An unreachable alternate is not a reason to block the attempt:
            // the page load itself is the real test, and the watchdog reports
            // a genuine failure without a second false alarm in front of it.
            this.needsHealth = false;
            this.preflighting = true;
            let ok = false;
            try {
                ok = await this.ensureHealth();
            } finally {
                this.preflighting = false;
            }
            if (!ok) diag('health', 'no alternate relay answered; navigating anyway');
        }

        diag('nav', 'navigate ' + target, { mode: this.mode });
        // The UI watchdog counts from here, not from the retry's health check.
        this.lastNavigateAt = Date.now();
        if (this.mode === 'exp') {
            let frame = this.sjFrames.get(iframe);
            if (!frame) {
                const plugins = buildScramjetPlugins(findScramjetController());
                try {
                    frame = this.sjController.createFrame(iframe, plugins.length ? { plugins } : undefined);
                } catch {
                    frame = this.sjController.createFrame(iframe, undefined);
                }
                this.sjFrames.set(iframe, frame);
            }
            frame.go(target);
        } else {
            iframe.src = BASE_PATH + 'view/' + encodeUvXor(target);
        }
        return target;
    }
}
