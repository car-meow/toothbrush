// Nexus Proxy Engine (Dual-Mode: Scramjet Experimental + Ultraviolet Standard)
// Self-hosted, base-path aware for GitHub Pages (root or subpath).

const BASE_URL = new URL('../', import.meta.url);
const BASE_PATH = BASE_URL.pathname; // '/' or '/toothbrush/'

const SJ_VER = '8';
const CTL_VER = '8.8e29';
const IO_VER = '4';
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

const STORAGE_KEYS = {
    mode: 'nexus-proxy-mode',       // 'exp' | 'std'
    adblock: 'nexus-proxy-adblock', // '1' | '0'
    cache: 'nexus-proxy-cache',     // '1' | '0'
    customWisp: 'nexus-proxy-wisp',
    lastWisp: 'nexus-proxy-wisp-last'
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

export function decodeProxyFrameUrl(frameSrc) {
    if (!frameSrc || frameSrc === 'about:blank') return '';
    try {
        const u = new URL(frameSrc, location.origin);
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
            }, source === src ? 6000 : 4000);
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

function testWisp(url, timeoutMs = 2000) {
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
        mode: localStorage.getItem(STORAGE_KEYS.mode) === 'std' ? 'std' : 'exp',
        adblock: localStorage.getItem(STORAGE_KEYS.adblock) !== '0',
        proxyCache: localStorage.getItem(STORAGE_KEYS.cache) !== '0',
        customWisp: localStorage.getItem(STORAGE_KEYS.customWisp) || ''
    };
}

export function saveSettings(partial) {
    if (partial.mode !== undefined) {
        localStorage.setItem(STORAGE_KEYS.mode, partial.mode === 'std' ? 'std' : 'exp');
    }
    if (partial.adblock !== undefined) {
        localStorage.setItem(STORAGE_KEYS.adblock, partial.adblock ? '1' : '0');
        syncWorkerFlags();
    }
    if (partial.proxyCache !== undefined) {
        localStorage.setItem(STORAGE_KEYS.cache, partial.proxyCache ? '1' : '0');
        syncWorkerFlags();
    }
    if (partial.customWisp !== undefined) {
        const v = String(partial.customWisp || '').trim();
        if (v) localStorage.setItem(STORAGE_KEYS.customWisp, v);
        else localStorage.removeItem(STORAGE_KEYS.customWisp);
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
        new Promise((_, reject) => setTimeout(() => reject(new Error('Service Worker ready timeout')), 8000))
    ]);

    sendClaim(reg.active || reg.waiting || reg.installing);
    await waitForController(3000);

    if (!hasController()) {
        let reloaded = false;
        try { reloaded = sessionStorage.getItem('sj-sw-claim') === '1'; } catch {}
        if (!reloaded) {
            try { sessionStorage.setItem('sj-sw-claim', '1'); } catch {}
            location.reload();
            await new Promise(() => {});
        }
        await waitForController(5000);
    }

    if (!hasController()) {
        throw new Error('Service Worker did not take control. Reload the page to activate.');
    }
    try { sessionStorage.removeItem('sj-sw-claim'); } catch {}

    syncWorkerFlags();
    return navigator.serviceWorker.controller;
}

async function resolveWispServer(excludeHost = '') {
    const custom = (localStorage.getItem(STORAGE_KEYS.customWisp) || '').trim();
    if (custom) {
        const u = new URL(custom);
        if (u.protocol !== 'wss:' && u.protocol !== 'ws:') {
            throw new Error('Custom Wisp URL must start with wss:// or ws://');
        }
        const t0 = Date.now();
        const ok = await testWisp(custom, 3000);
        diag('wisp', (ok ? 'ok ' : 'fail ') + custom, { ms: Date.now() - t0, custom: true });
        if (!ok) throw new Error('Custom Wisp server did not respond: ' + custom);
        return custom;
    }

    // excludeHost is a hostname, so compare hosts rather than raw URLs.
    const excluded = String(excludeHost || '').toLowerCase();
    const last = localStorage.getItem(STORAGE_KEYS.lastWisp);
    if (last && hostOfUrl(last) !== excluded) {
        const t0 = Date.now();
        const ok = await testWisp(last, 2500);
        diag('wisp', (ok ? 'ok ' : 'fail ') + last, { ms: Date.now() - t0, last: true });
        if (ok) return last;
    }

    const hosts = [...PUBLIC_WISP_HOSTS];
    const currentHostIndex = hosts.indexOf(location.hostname.toLowerCase());
    if (currentHostIndex > 0) {
        hosts.unshift(...hosts.splice(currentHostIndex, 1));
    }
    const candidates = hosts
        .map(buildWispUrl)
        .filter(url => url !== last && hostOfUrl(url) !== excluded);
    if (!candidates.length) {
        throw new Error('Could not connect to any public Wisp server. Try a custom Wisp URL in Settings.');
    }

    return new Promise((resolve, reject) => {
        let remaining = candidates.length;
        for (const url of candidates) {
            // 3s, not 2s: a managed network can need longer than 2s for a
            // WebSocket handshake, and a false negative skips a working relay.
            const t0 = Date.now();
            testWisp(url, 3000).then(ok => {
                diag('wisp', (ok ? 'ok ' : 'fail ') + url, { ms: Date.now() - t0 });
                if (ok) {
                    try { localStorage.setItem(STORAGE_KEYS.lastWisp, url); } catch {}
                    resolve(url);
                } else if (--remaining === 0) {
                    reject(new Error('Could not connect to any public Wisp server. Try a custom Wisp URL in Settings.'));
                }
            });
        }
    });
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
                    if (url && target !== '_self') {
                        try {
                            const abs = new URL(url, win.location.href).href;
                            if (/^https?:/i.test(abs)) {
                                parentWin.postMessage({ type: 'nexus:popup', url: abs }, '*');
                                return null;
                            }
                        } catch {}
                    }
                    return origOpen ? origOpen.call(this, url, target, features) : null;
                };
                if (win.document) {
                    win.document.addEventListener('click', e => {
                        const a = e.target && e.target.closest && e.target.closest('a');
                        if (!a || a.target !== '_blank' || !a.href) return;
                        try {
                            const abs = new URL(a.href, win.location.href).href;
                            if (/^https?:/i.test(abs)) {
                                e.preventDefault();
                                parentWin.postMessage({ type: 'nexus:popup', url: abs }, '*');
                            }
                        } catch {}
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
const PROXY_REQUEST_TIMEOUT = 25000;

function createTransport(EpoxyClass, wisp) {
    class NexusTransport extends EpoxyClass {
        request(url, method, body, headers, signal) {
            let timer;
            const timeout = new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('Proxy request timed out')), PROXY_REQUEST_TIMEOUT);
            });
            return Promise.race([super.request(url, method, body, headers, signal), timeout])
                .finally(() => clearTimeout(timer));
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
        diag('boot', 'proxy ready');
        return this.wispUrl;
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
        const transport = createTransport(Epoxy, this.wispUrl);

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
            new Promise((_, reject) => setTimeout(() => reject(new Error('Scramjet init timeout')), 10000))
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
                        o[k] = o[k] ? o[k] + ', ' + p[1] : p[1];
                    }
                }
                return o;
            }
            class NexusEpoxy extends Epoxy {
                async request(r, m, b, h, s) {
                    let timer;
                    const timeout = new Promise((_, reject) => {
                        timer = setTimeout(() => reject(new Error('Proxy request timed out')), 25000);
                    });
                    let res;
                    try {
                        res = await Promise.race([super.request(r, m, b, toEntries(h), s), timeout]);
                    } finally {
                        clearTimeout(timer);
                    }
                    res.headers = toObject(res.headers);
                    return res;
                }
                connect(u, p, rh, oo, om, oc, oe) {
                    return super.connect(u, p, toEntries(rh), oo, om, oc, oe);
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
    async checkTransport(timeoutMs = 6000) {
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
            this.sjController.setTransport(createTransport(this.Epoxy, this.wispUrl));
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
        if (await this.checkTransport(6000)) return true;
        await new Promise(resolve => setTimeout(resolve, 400));
        if (await this.checkTransport(6000)) return true;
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
