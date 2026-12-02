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

function lockGlobal(name) {
    try {
        const val = self[name];
        if (val == null) return;
        Object.defineProperty(self, name, {
            configurable: true,
            enumerable: true,
            get: () => val,
            set: () => {}
        });
    } catch {}
}

function loadScriptOnce(src, checkGlobal, lockName) {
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
        const el = document.createElement('script');
        el.src = src;
        el.async = true;
        el.fetchPriority = 'high';
        const timer = setTimeout(() => {
            el.onload = el.onerror = null;
            reject(new Error('Timeout loading ' + src));
        }, 10000);
        el.onload = () => {
            clearTimeout(timer);
            if (!checkGlobal || checkGlobal()) finish();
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

    const last = localStorage.getItem(STORAGE_KEYS.lastWisp);
    if (last && last !== excludeHost && await testWisp(last, 2000)) {
        return last;
    }

    const candidates = PUBLIC_WISP_HOSTS
        .map(buildWispUrl)
        .filter(url => url !== excludeHost);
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

function wrapTransportHeaders(transport) {
    try {
        const defaults = [
            ['user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'],
            ['sec-ch-ua', '"Chromium";v="130", "Google Chrome";v="130", "Not?A_Brand";v="99"'],
            ['sec-ch-ua-mobile', '?0'],
            ['sec-ch-ua-platform', '"Windows"'],
            ['accept-language', 'en-US,en;q=0.9']
        ];
        const origRequest = transport.request.bind(transport);
        transport.request = async function (url, method, body, headers, signal) {
            const list = Array.isArray(headers) ? [...headers] : headers ? [...Object.entries(headers)] : [];
            const seen = new Set(list.map(pair => (Array.isArray(pair) ? pair[0] : '').toLowerCase()));
            for (const pair of defaults) {
                if (!seen.has(pair[0])) list.push(pair);
            }
            return origRequest(url, method, body, list, signal);
        };
    } catch {}
}

async function probeTunnel(transport, timeoutMs = 3500) {
    try {
        await Promise.race([
            (async () => {
                if (!transport.ready) await transport.init();
                const res = await transport.request(
                    new URL('https://www.gstatic.com/generate_204'),
                    'GET',
                    null,
                    [],
                    undefined
                );
                try { res && res.body && res.body.cancel && res.body.cancel(); } catch {}
            })(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('probe timeout')), timeoutMs))
        ]);
        return true;
    } catch {
        return false;
    }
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

    let noiseSeed = 0;
    try {
        const saved = sessionStorage.getItem('_v');
        if (saved) noiseSeed = parseInt(saved, 36) || 0;
        else {
            const arr = new Uint32Array(1);
            crypto.getRandomValues(arr);
            noiseSeed = arr[0] >>> 0;
            sessionStorage.setItem('_v', noiseSeed.toString(36));
        }
    } catch {}

    function prng(x) {
        x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
        x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
        return ((x ^ (x >>> 16)) >>> 0) / 0x100000000;
    }

    function markNative(fn, name) {
        try {
            const str = 'function ' + (name || fn.name || '') + '() { [native code] }';
            Object.defineProperty(fn, 'toString', {
                value: function () { return str; },
                writable: false,
                enumerable: false,
                configurable: true
            });
        } catch {}
    }

    function defineGetter(obj, prop, val) {
        try {
            Object.defineProperty(obj, prop, { get: () => val, configurable: true });
        } catch {}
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
                markNative(Wrapped, 'RTCPeerConnection');
                win.RTCPeerConnection = win.webkitRTCPeerConnection = win.mozRTCPeerConnection = Wrapped;
            }, this);
        }
    }

    class CanvasNoisePlugin extends ManagedPlugin {
        dependencies = [];
        get name() { return 'cn'; }
        install(frame) {
            onPreInit(frame, win => {
                const ctxProto = win.CanvasRenderingContext2D && win.CanvasRenderingContext2D.prototype;
                if (!ctxProto) return;
                const origGetImageData = ctxProto.getImageData;
                ctxProto.getImageData = function (...args) {
                    const img = origGetImageData.apply(this, args);
                    for (let i = 0; i < img.data.length; i += 4) {
                        const r = prng(noiseSeed ^ (i >>> 2));
                        if (r < 0.02) img.data[i] = Math.max(0, Math.min(255, img.data[i] + (r < 0.01 ? 1 : -1)));
                    }
                    return img;
                };
                markNative(ctxProto.getImageData, 'getImageData');

                const canvasProto = win.HTMLCanvasElement && win.HTMLCanvasElement.prototype;
                if (canvasProto) {
                    const origToDataURL = canvasProto.toDataURL;
                    canvasProto.toDataURL = function (...args) {
                        const ctx = this.getContext && this.getContext('2d');
                        if (ctx) {
                            const data = ctx.getImageData(0, 0, this.width, this.height);
                            ctx.putImageData(data, 0, 0);
                        }
                        return origToDataURL.apply(this, args);
                    };
                    markNative(canvasProto.toDataURL, 'toDataURL');
                }
            }, this);
        }
    }

    const SAFE_FONTS = new Set([
        'Arial', 'Helvetica', 'Times New Roman', 'Times', 'Courier New', 'Courier',
        'Verdana', 'Georgia', 'Impact', 'Trebuchet MS', 'Comic Sans MS',
        'sans-serif', 'serif', 'monospace'
    ]);

    class FontFaceSetPlugin extends ManagedPlugin {
        dependencies = [];
        get name() { return 'fs'; }
        install(frame) {
            onPreInit(frame, win => {
                const ffsProto = win.FontFaceSet && win.FontFaceSet.prototype;
                if (!ffsProto) return;
                const origCheck = ffsProto.check;
                ffsProto.check = function (font, ...rest) {
                    const m = String(font).match(/(?:^|[\s,])["']?([A-Za-z][^"',]*)["']?/);
                    return SAFE_FONTS.has(m ? m[1].trim() : '') ? true : origCheck.call(this, font, ...rest);
                };
                markNative(ffsProto.check, 'check');
            }, this);
        }
    }

    class NativeToStringPlugin extends ManagedPlugin {
        dependencies = [];
        get name() { return 'nv'; }
        install(frame) {
            onPreInit(frame, win => {
                const orig = win.Function && win.Function.prototype && win.Function.prototype.toString;
                if (!orig) return;
                win.Function.prototype.toString = function () {
                    if (this.__nc_n) return 'function ' + this.__nc_n + '() { [native code] }';
                    return orig.call(this);
                };
            }, this);
        }
    }

    class IdentitySpoofPlugin extends ManagedPlugin {
        dependencies = [];
        get name() { return 'id'; }
        install(frame) {
            onPreInit(frame, win => {
                const nav = win.navigator;
                const scr = win.screen;
                defineGetter(nav, 'userAgent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36');
                defineGetter(nav, 'appVersion', '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36');
                defineGetter(nav, 'platform', 'Win32');
                defineGetter(nav, 'hardwareConcurrency', 8);
                if ('deviceMemory' in nav) defineGetter(nav, 'deviceMemory', 8);
                defineGetter(nav, 'languages', Object.freeze(['en-US', 'en']));
                defineGetter(nav, 'language', 'en-US');
                defineGetter(scr, 'width', 1920);
                defineGetter(scr, 'height', 1080);
                defineGetter(scr, 'availWidth', 1920);
                defineGetter(scr, 'availHeight', 1040);
                defineGetter(scr, 'colorDepth', 24);
                defineGetter(scr, 'pixelDepth', 24);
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

    return [
        new WebRtcRelayPlugin(),
        new CanvasNoisePlugin(),
        new FontFaceSetPlugin(),
        new NativeToStringPlugin(),
        new IdentitySpoofPlugin(),
        new PopupInterceptPlugin()
    ];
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
        this.onStatus('Connected (' + new URL(this.wispUrl).host + ')');

        if (this.mode === 'exp') {
            await this._initScramjet(swController);
        } else {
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
            loadScriptOnce(rtUrl, () => !!self.$_rt, '$_rt').then(() =>
                loadScriptOnce(ctlUrl, () => !!findScramjetController())
            ),
            import(ioUrl)
        ]);

        const Epoxy = ioMod.default;
        let transport = new Epoxy({ wisp: this.wispUrl });
        wrapTransportHeaders(transport);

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

        // Verify Wisp tunnel actually proxies HTTPS; if a cached public Wisp is dead, fail over once.
        if (!getSettings().customWisp) {
            setTimeout(async () => {
                const ok = await probeTunnel(transport);
                if (!ok && this.sjController) {
                    const bad = this.wispUrl;
                    try {
                        if (localStorage.getItem(STORAGE_KEYS.lastWisp) === bad) {
                            localStorage.removeItem(STORAGE_KEYS.lastWisp);
                        }
                        const alt = await resolveWispServer(bad);
                        if (alt && alt !== bad) {
                            this.wispUrl = alt;
                            const nextTransport = new Epoxy({ wisp: alt });
                            wrapTransportHeaders(nextTransport);
                            transport = nextTransport;
                            this.sjController.setTransport(nextTransport);
                            this.onStatus('Connected (' + new URL(alt).host + ')');
                        }
                    } catch {}
                }
            }, 300);
        }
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
