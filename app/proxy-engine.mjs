// Nexus Proxy Engine (Dual-Mode: Scramjet Experimental + Ultraviolet Standard)
// Self-hosted, base-path aware for GitHub Pages (root or subpath).

const BASE_URL = new URL('../', import.meta.url);
const BASE_PATH = BASE_URL.pathname; // '/' or '/toothbrush/'

const SJ_VER = '8';
const CTL_VER = '8.8e29';
const IO_VER = '4';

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

function loadScriptOnce(src, checkGlobal) {
    return new Promise((resolve, reject) => {
        if (checkGlobal && checkGlobal()) return resolve();
        for (const s of document.scripts) {
            if (s.src && s.src.includes(src) && (!checkGlobal || checkGlobal())) {
                return resolve();
            }
        }
        const el = document.createElement('script');
        el.src = src;
        el.async = true;
        const timer = setTimeout(() => {
            el.onload = el.onerror = null;
            reject(new Error('Timeout loading ' + src));
        }, 10000);
        el.onload = () => {
            clearTimeout(timer);
            if (!checkGlobal || checkGlobal()) resolve();
            else reject(new Error('Global missing after loading ' + src));
        };
        el.onerror = () => {
            clearTimeout(timer);
            reject(new Error('Failed to load ' + src));
        };
        document.head.appendChild(el);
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
        const done = ok => {
            if (settled) return;
            settled = true;
            resolve(ok);
        };
        const timer = setTimeout(() => done(false), timeoutMs);
        try {
            const ws = new WebSocket(url);
            ws.onopen = () => { clearTimeout(timer); ws.close(); done(true); };
            ws.onerror = () => { clearTimeout(timer); done(false); };
        } catch {
            clearTimeout(timer);
            done(false);
        }
    });
}

function buildWispUrl(host) {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${host}/wisp/`;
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
        const ok = await testWisp(custom, 3000);
        if (!ok) throw new Error('Custom Wisp server did not respond: ' + custom);
        return custom;
    }

    // Prefer Nocturne's own relay first. A WebSocket handshake alone is not
    // enough to prove a relay can carry proxied HTTPS requests; the selected
    // relay is checked with the Epoxy transport before the first navigation.
    const primary = buildWispUrl(PUBLIC_WISP_HOSTS[0]);
    if (primary !== excludeHost && await testWisp(primary, 2500)) {
        localStorage.setItem(STORAGE_KEYS.lastWisp, primary);
        return primary;
    }

    const last = localStorage.getItem(STORAGE_KEYS.lastWisp);
    if (last && last !== primary && last !== excludeHost && await testWisp(last, 2000)) {
        return last;
    }

    const candidates = PUBLIC_WISP_HOSTS
        .map(buildWispUrl)
        .filter(url => url !== primary && url !== excludeHost);
    try {
        const winner = await Promise.any(
            candidates.map(url => testWisp(url, 2500).then(ok => {
                if (!ok) throw new Error('unreachable');
                return url;
            }))
        );
        localStorage.setItem(STORAGE_KEYS.lastWisp, winner);
        return winner;
    } catch {
        throw new Error('Could not connect to any public Wisp server. Try a custom Wisp URL in Settings.');
    }
}

async function probeTunnel(transport, timeoutMs = 3500) {
    const controller = new AbortController();
    let timer;
    try {
        const request = (async () => {
            if (!transport.ready) await transport.init();
            return transport.request(
                new URL('https://ao.soccer/'),
                'GET',
                null,
                [],
                controller.signal
            );
        })();
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => {
                controller.abort();
                reject(new Error('Wisp tunnel probe timed out'));
            }, timeoutMs);
        });
        const response = await Promise.race([request, timeout]);
        try { await response?.body?.cancel(); } catch {}
        return Number(response?.status) >= 200 && Number(response?.status) < 500;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

async function createVerifiedTransport(Epoxy, preferredUrl) {
    const custom = (localStorage.getItem(STORAGE_KEYS.customWisp) || '').trim();
    const last = localStorage.getItem(STORAGE_KEYS.lastWisp);
    const candidates = custom
        ? [custom]
        : [...new Set([
            preferredUrl,
            buildWispUrl(PUBLIC_WISP_HOSTS[0]),
            last,
            ...PUBLIC_WISP_HOSTS.map(buildWispUrl)
        ].filter(Boolean))];

    for (const url of candidates) {
        if (url !== preferredUrl && !await testWisp(url, 1800)) continue;
        const transport = new Epoxy({ wisp: url });
        if (await probeTunnel(transport)) {
            if (!custom) localStorage.setItem(STORAGE_KEYS.lastWisp, url);
            return { url, transport };
        }
        if (!custom && localStorage.getItem(STORAGE_KEYS.lastWisp) === url) {
            localStorage.removeItem(STORAGE_KEYS.lastWisp);
        }
    }

    throw new Error('No Wisp relay completed an HTTPS request. Check the relay connection and try again.');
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

export class NexusProxy {
    constructor(onStatus) {
        this.onStatus = typeof onStatus === 'function' ? onStatus : () => {};
        this.wispUrl = null;
        this.mode = getSettings().mode;
        this.sjController = null;
        this.sjFrames = new WeakMap();
        this.bmConnection = null;
        this._initPromise = null;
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
        this.onStatus('Starting Service Worker...');
        const swController = await ensureServiceWorker();

        this.onStatus('Connecting to Wisp relay...');
        this.wispUrl = await resolveWispServer();
        if (this.mode === 'exp') {
            this.onStatus('Verifying Wisp relay...');
            await this._initScramjet(swController);
        } else {
            this.onStatus('Connected (' + new URL(this.wispUrl).host + ')');
            await this._initUltraviolet();
        }
        return this.wispUrl;
    }

    async _initScramjet(swController) {
        const rtUrl = BASE_PATH + 'edu/res/rt.js?v=' + SJ_VER;
        const ctlUrl = BASE_PATH + 'edu/core/controller.api.js?v=' + CTL_VER;
        const injUrl = BASE_PATH + 'edu/core/controller.inject.js?v=' + CTL_VER;
        const wasmUrl = BASE_PATH + 'edu/res/rt.wasm?v=' + SJ_VER;
        const ioUrl = BASE_PATH + 'app/modules/io/index.mjs?v=' + IO_VER;

        const [, ioMod] = await Promise.all([
            loadScriptOnce(rtUrl, () => !!self.$_rt).then(() =>
                loadScriptOnce(ctlUrl, () => !!findScramjetController())
            ),
            import(ioUrl)
        ]);

        const Epoxy = ioMod.default;
        const { url: workingWispUrl, transport } = await createVerifiedTransport(Epoxy, this.wispUrl);
        this.wispUrl = workingWispUrl;
        this.onStatus('Connected (' + new URL(workingWispUrl).host + ')');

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

        const syncControllerPort = () => {
            const ctrl = navigator.serviceWorker.controller;
            if (!ctrl || !this.sjController) return;
            try {
                this.sjController.serviceWorkerController = ctrl;
                this.sjController.guardServiceWorkerRevive = false;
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
        this.bmConnection = new BareMuxConnection(BASE_PATH + 'app/worker.js');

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
                    const res = await super.request(r, m, b, toEntries(h), s);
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
    }

    async navigate(iframe, input) {
        const target = normalizeUrl(input);
        if (!target) return '';
        await this.init();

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
