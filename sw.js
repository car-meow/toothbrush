// nexus-version: 4.59.4
const CACHE_NAME = 'nexus-cache-v197';
self.__NEXUS_BASE = new URL('./', self.location).pathname;

// Proxy middleware & dual-engine (Scramjet + Ultraviolet) imports
importScripts(
    './app/proxy-path.js',
    './app/adblock-engine.js',
    './app/adblock.js',
    './app/proxy-escape.js',
    './app/probe.js',
    './app/proxy-errors.js',
    './app/proxy-cache.js?v=4',
    './app/proxy-priority.js',
    './edu/core/controller.sw.js?v=8.8e34',
    './app/modules/net/index.js',
    './app/modules/core/core.js',
    './app/settings.js',
    './app/modules/core/s.js?v=4'
);

// Single owner for the busy/error strings, shared with prox.html.
const ERR = self.__nexusProxyErrors;

// Initialize Ultraviolet SW instance (Standard mode)
let _uvSw = null;
try {
    if (self._NE && self._NM && self._NM._NC) {
        self._NE._NC = self._NM._NC;
    }
    if (self._NESW) {
        _uvSw = new self._NESW();
    }
} catch (e) {
    console.warn('UV SW init skipped:', e);
}

// Scramjet controller helper (Experimental mode)
function __nocRc() {
    if (self.$_8e29 && typeof self.$_8e29.shouldRoute === 'function') return self.$_8e29;
    return null;
}

function __nocSwReady(e) {
    try {
        const rc = __nocRc();
        return !!(rc && rc.shouldRoute(e));
    } catch (err) {
        return false;
    }
}

// A controller that has not registered yet (a frozen or very slow boot) can be
// woken while a request waits, the same way Nocturne's worker does. Once a
// controller has registered, reviving is unsafe: setupMessagePort() closes the
// live port.
let __nocLastRevive = 0;
const __nocKnownControllers = new Set();
function __nocSwRevive(force) {
    // Nocturne's worker only revives when it has never seen a controller:
    // setupMessagePort() closes the live port, so reviving a working controller
    // mid-request would be worse than the stall it tries to fix. The route
    // watchdog passes force after a real timeout: at that point the live port
    // is already presumed dead, and a fresh one is the only way forward.
    if (!force && __nocKnownControllers.size > 0) return;
    const now = Date.now();
    if (now - __nocLastRevive < 900) return;
    __nocLastRevive = now;
    try {
        self.clients.matchAll({ type: 'window' }).then(list => {
            for (const c of list) {
                try { c.postMessage({ $controller$swrevive: {} }); } catch (err) {}
            }
        }).catch(() => {});
    } catch (err) {}
}

function __nocSwWait(e) {
    // A managed Chromebook can take far longer than the old 8s to boot the
    // controller after the worker wakes. Waiting is invisible: the frame keeps
    // the previous document until this request is answered. Subresources keep
    // a shorter budget so a dead controller cannot stall a whole page.
    const max = e.request.mode === 'navigate' ? 15000 : 20000;
    return new Promise(resolve => {
        const t0 = Date.now();
        (function tick() {
            if (__nocSwReady(e)) return resolve(true);
            if (Date.now() - t0 > max) return resolve(false);
            __nocSwRevive(Date.now() - t0 > 1000);
            setTimeout(tick, Date.now() - t0 < 2000 ? 40 : 150);
        })();
    });
}

function __nocSwBusy(e) {
    const h = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' };
    if (e.request.mode !== 'navigate') {
        return new Response(ERR.BUSY + '. Try that page again.', { status: 503, headers: h });
    }
    return new Response(
        '<!doctype html><meta charset=utf-8><title>Connecting</title>' +
        '<body style="background:#0b0a14;color:#cfcfe6;font:14px system-ui,sans-serif;padding:24px">' +
        ERR.BUSY + '. Retrying...' +
        '<script>try{var k="noc-sc-retry",v=(sessionStorage.getItem(k)||"0|0").split("|"),n=+v[0];' +
        'if(Date.now()-(+v[1])>120000)n=0;if(n<4){sessionStorage.setItem(k,(n+1)+"|"+Date.now());' +
        'setTimeout(function(){location.reload()},2500)}else{document.body.textContent="' + ERR.BUSY + '. Try that page again."}}catch(x){}<\/script>',
        { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }
    );
}

self.addEventListener('message', event => {
    const data = event.data || {};
    if (data.$controller$init && typeof data.$controller$init === 'object') {
        try { __nocKnownControllers.add(data.$controller$init.id); } catch (err) {}
    }
    const t = data.type;
    if (t === 'nocturne-claim' || t === 'nocturne-skip-waiting') {
        self.skipWaiting();
        if (event.waitUntil) event.waitUntil(self.clients.claim());
    }
});

// ---------------------------------------------------------------------------
// App-shell cache policy.
//
// Repeat navigations used to go through the network-first handler at the bottom
// of this file: every sidebar click re-requested the stylesheet, every script
// and the 3.8 MB font, and how fast that felt depended entirely on how fresh the
// browser's HTTP cache happened to be. The pages below, plus /Assets/, /Backdrops/ and the
// CSS/JS they pull in, are now answered from CacheStorage first and refreshed in
// the background.
//
// Deliberately excluded: prox.html and the whole proxy runtime (handled above),
// /edu/ and /app/modules/ (their own versioned branch above), and every game
// folder, which is either huge or served by the proxy.
const SHELL_PAGES = [
    'index.html',
    'help.html',
    'settings.html',
    'chat.html',
    'carmeow.html',
    'media.html',
    'ai.html',
    'vus.html',
    'game-standby.html',
    'clSINGLEFILE.html'
];

function isShellAsset(url) {
    const base = self.__NEXUS_BASE || '/';
    const path = url.pathname;

    if (path.startsWith(base + 'Assets/')) return true;
    if (path.startsWith(base + 'Backdrops/')) return true;

    if (path.startsWith(base + 'app/')) {
        return /\.(css|js|mjs)$/.test(path);
    }

    if (!path.startsWith(base)) return false;

    const rel = path.slice(base.length);
    // The editable reward phrase list should be network-first so changing a
    // line takes effect on the next load instead of waiting for a cache bump.
    if (rel === 'nexus-loot-phrases.js') return false;
    // Anything in a subfolder (games, singlefile bundles) keeps the old policy.
    if (rel.includes('/')) return false;
    if (rel === '') return true;
    if (SHELL_PAGES.indexOf(rel) !== -1) return true;

    return /\.(css|js|mjs)$/.test(rel);
}

const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './carmeow.html',
    './game-standby.html',
    './ai.html',
    './chat.html',
    './media.html',
    './settings.html',
    './prox.html',
    './prox.html?v=140',
    './nexus-storage.js?v=1',
    './nexus-theme.js',
    './nexus-theme.js?v=10',
    './nexus-icons.js?v=5',
    './app/proxy-icon-mask.js',
    './app/proxy-icon-mask.js?v=6',
    './app/proxy-engine.mjs',
    './app/proxy-engine.mjs?v=134',
    './app/proxy-chrome.css?v=145',
    './app/search-autocomplete.mjs?v=134',
    './app/ascii-effect.mjs',
    './app/ascii-effect.mjs?v=141',
    './app/ascii-field.mjs',
    './app/ascii-field.mjs?v=2',
    './app/proxy-loading-ascii.mjs',
    './app/proxy-loading-ascii.mjs?v=12',
    './app/proxy-loading-ascii.css',
    './app/proxy-loading-ascii.css?v=4',
    './app/proxy-theme.js',
    './app/proxy-theme.js?v=2',
    './testa.html',
    './clSINGLEFILE.html',
    './stash-manifest.json',
    './balatro.html',
    './balatro_love.js',
    './slope.html',
    './battlebeavers.html',
    './sfs.html',
    './SpaceflightSimulator/sfs.html',
    './SpaceflightSimulator/Build/sfsim.loader.js',
    './SpaceflightSimulator/Build/sfsim.framework.js',
    './SpaceflightSimulator/TemplateData/style.css',
    './SpaceflightSimulator/TemplateData/favicon.ico',
    './style.css',
    './style.css?v=96',
    './style.css?v=103',
    './style.css?v=108',
    './style.css?v=141',
    './style.css?v=152',
    './style.css?v=134',
    './home-widgets.css?v=13',
    './home-widgets.js?v=19',
    './nexus-ncoins.css?v=32',
    './nexus-ncoins.js?v=31',
    './perf-boot.js?v=1',
    './online-presence.js?v=9',
    './app.js',
    './app.js?v=135',
    './nexus-backup.js?v=3',
    './bgm-manager.js',
    './game-title-utils.js',
    './tutorial-engine.js',
    './games.json',
    './Assets/adblock.svg',
    './Assets/Back.svg',
    './Assets/ddg.png',
    './Assets/Down.svg',
    './Assets/Forward.svg',
    './Assets/Mark.svg',
    './Assets/Marked.svg',
    './Assets/Newtab.svg',
    './Assets/Refresh.svg',
    './Assets/Reload.svg',
    './Assets/Search.svg',
    './Assets/Up.svg',
    './Assets/Romes.ttf',
    './Assets/SpaceGrotesk-Regular.ttf',
    './Assets/SpaceGrotesk-Medium.ttf',
    './Assets/SpaceGrotesk-SemiBold.ttf',
    './Assets/SpaceGrotesk-Bold.ttf',
    './Assets/Phikeqe-Regular.ttf',
    // Assets SVGs
    './Assets/AI.svg',
    './Assets/Active%20Timer.svg',
    './Assets/Backup.svg',
    './Assets/Bolt.svg',
    './Assets/Chat.svg',
    './Assets/Cooldown.svg',
    './Assets/Custom.svg',
    './Assets/Delete.svg',
    './Assets/Drag.svg',
    './Assets/Fire.svg',
    './Assets/Fullscreen.svg',
    './Assets/Game.svg',
    './Assets/New%20Chat.svg',
    './Assets/Proxy.svg',
    './Assets/World.svg',
    './Assets/WorldGood.svg',
    './Assets/WorldBad.svg',
    './Assets/Edit.svg',
    './Assets/Rename.svg',
    './Assets/Restore.svg',
    './Assets/Robot.svg',
    './Assets/Saves.svg',
    './Assets/Settings.svg',
    './Assets/media-back-arrow.svg',
    './Assets/newFeature.svg',
    './Assets/nexus-ai.svg',
    './Assets/nexus-chat.svg',
    './Assets/nexus-drag.svg',
    './Assets/nexus-game.svg',
    './Assets/nexus-media.svg',
    './Assets/nexus-proxy.svg',
    './Assets/nexus-settings.svg',
    // Assets PNGs/GIFs
    './Assets/bookmark.png',
    './Assets/canvas_cloak.png',
    './Assets/cursor.png',
    './Assets/drive_cloak.png',
    './Assets/loadingRoll.gif',
    './Assets/mediaP.png',
    './Assets/notAdded.png?v=1',
    './Assets/nexusLogo.png',
    './Assets/photoIcon.png',
    './Assets/pop.gif',
    './Assets/yesAdded.png',
    './Assets/tutorial.pdf',
    './Backdrops/performanceBG.jpg',
    './Backdrops/performanceBGlight.jpg',
    './Assets/GoogleSansFlex.woff2'
];

// CDN mirror used only when the local copy of a runtime asset is slow or missing.
// NOTE: this is a branch URL, so jsDelivr may serve a copy up to its cache TTL
// behind the deploy. The runtime files are version-checked against each other,
// so a stale mix surfaces as a visible boot error rather than silent corruption;
// pin @main to a commit SHA here if that ever becomes a problem.
const CDN_BASE = 'https://cdn.jsdelivr.net/gh/car-meow/toothbrush@main/';

function diagToClients(kind, msg, extra) {
    try {
        self.clients.matchAll({ includeUncontrolled: true }).then(list => {
            for (const c of list) {
                c.postMessage({ type: 'nexus-diag', kind, msg, extra: extra || null });
            }
        }).catch(() => {});
    } catch (err) {}
}

// Fetch with a hard deadline. TLS-inspecting filters can stall a request
// indefinitely, and a stall never fires onerror, so a timer is the only signal.
function fetchWithDeadline(request, ms) {
    return new Promise(resolve => {
        let settled = false;
        const done = value => {
            if (settled) return;
            settled = true;
            resolve(value);
        };
        const controller = new AbortController();
        const timer = setTimeout(() => {
            try { controller.abort(); } catch (err) {}
            done(null);
        }, ms);
        fetch(request, { signal: controller.signal }).then(res => {
            clearTimeout(timer);
            if (res && res.ok) done(res);
            else done(null);
        }).catch(() => {
            clearTimeout(timer);
            done(null);
        });
    });
}

const PROXY_CORE_ASSETS = [
    './prox.html',
    './prox.html?v=140',
    './nexus-storage.js?v=1',
    './nexus-theme.js',
    './nexus-theme.js?v=10',
    './app/proxy-icon-mask.js',
    './app/proxy-icon-mask.js?v=6',
    './app/proxy-engine.mjs',
    './app/proxy-engine.mjs?v=134',
    './app/proxy-inspect.js?v=134',
    './app/proxy-errors.js',
    './app/proxy-errors.js?v=134',
    './app/proxy-loader.mjs?v=137',
    './app/proxy-loader.css?v=135',
    './app/search-autocomplete.mjs?v=134',
    './app/proxy-chrome.css?v=145',
    './app/diag.js?v=134',
    './app/diag.css?v=136',
    './app/ascii-effect.mjs',
    './app/ascii-effect.mjs?v=141',
    './app/ascii-field.mjs',
    './app/ascii-field.mjs?v=2',
    './app/proxy-loading-ascii.mjs',
    './app/proxy-loading-ascii.mjs?v=12',
    './app/proxy-loading-ascii.css',
    './app/proxy-loading-ascii.css?v=4',
    './app/proxy-theme.js',
    './app/proxy-theme.js?v=2',
    './testa.html',
    './Assets/Error.svg',
    './Assets/Diag.svg',
    './Assets/Reload.svg',
    './edu/res/rt.js?v=8.7',
    './edu/res/rt.wasm?v=8.7',
    './edu/core/controller.api.js?v=8.8e33',
    './edu/core/controller.inject.js?v=8.8e33',
    './app/modules/io/index.mjs?v=4.13',
    './Assets/loadingRoll.gif',
    './Assets/Proxy.svg',
    './Assets/World.svg',
    './Assets/WorldGood.svg',
    './Assets/WorldBad.svg',
    './Assets/Edit.svg'
];

// Install Event - Activate immediately without blocking on 100+ game assets.
// Every pre-cache entry gets its own deadline: one stalled response would
// otherwise hold install open forever, the worker would never activate, and
// the fetch-handler CDN fallback below could never run at all.
self.addEventListener('install', event => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => {
            const addWithDeadline = url => Promise.race([
                cache.add(url).catch(() => {}),
                new Promise(resolve => setTimeout(resolve, 5000))
            ]);
            return Promise.allSettled(PROXY_CORE_ASSETS.map(addWithDeadline));
        })
    );
});

// Activate Event - Clean Up Old Caches and claim clients immediately
self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(cacheNames => {
            return Promise.all(
                cacheNames.map(cache => {
                    if ((cache.startsWith('nexus-cache-') && cache !== CACHE_NAME) ||
                        (cache.startsWith('nc-site-files-') && cache !== 'nc-site-files-v3') ||
                        (cache.startsWith('nc-rw-') && cache !== 'nc-rw-2')) {
                        return caches.delete(cache);
                    }
                })
            );
        }).then(() => self.clients.claim()).then(() => {
            // Warm remaining shell/app assets in background so low-end devices aren't stalled
            caches.open(CACHE_NAME).then(cache => {
                ASSETS_TO_CACHE.forEach(url => {
                    cache.match(url).then(hit => {
                        if (!hit) cache.add(url).catch(() => {});
                    }).catch(() => {});
                });
            }).catch(() => {});
        })
    );
});

// Helper for HTTP Range Requests (needed for mp3/mp4 playback offline)
function returnRangeResponse(request, cachedResponse) {
    return cachedResponse.arrayBuffer().then(arrayBuffer => {
        const rangeHeader = request.headers.get('range');
        if (!rangeHeader) {
            return new Response(arrayBuffer, {
                status: 200,
                headers: cachedResponse.headers
            });
        }

        const match = rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
        if (!match) {
            return new Response(arrayBuffer, {
                status: 200,
                headers: cachedResponse.headers
            });
        }

        const start = parseInt(match[1], 10);
        const end = match[2] ? parseInt(match[2], 10) : arrayBuffer.byteLength - 1;
        const chunk = arrayBuffer.slice(start, end + 1);

        const headers = new Headers(cachedResponse.headers);
        headers.set('Content-Range', `bytes ${start}-${end}/${arrayBuffer.byteLength}`);
        headers.set('Content-Length', chunk.byteLength);

        return new Response(chunk, {
            status: 206,
            statusText: 'Partial Content',
            headers: headers
        });
    });
}

// Route watchdog. Scramjet's controller route() waits on a message port with
// no deadline. If the worker was terminated and restarted, the page's old port
// belongs to the dead instance and the promise never settles: the frame then
// sits on the previous page forever with no error. A deadline, a revive and a
// single retry turn that silent hang into either a working page or an honest
// error the tab loader can retry.
const ROUTE_ATTEMPT_TIMEOUT = 45000;

function __nocDelay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function __nocRouteOnce(event, rc) {
    const run = () => self.__nocPrioritize
        ? self.__nocPrioritize(event, () => rc.route(event))
        : rc.route(event);
    return self.__nocCachedRoute
        ? self.__nocCachedRoute(event, run)
        : run();
}

function __nocRouteTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            reject(new Error('Proxy route timed out after ' + ms + 'ms'));
        }, ms);
        Promise.resolve(promise).then(value => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        }, error => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(error);
        });
    });
}

async function __nocRouteFailed(res) {
    if (!res) return true;
    if (res.type === 'error') return true;
    if (res.status !== 502) return false;
    // The controller's failure page is a short plain-text body. A site's own
    // 502 is usually HTML and may stream, so never read it just to classify it.
    const type = res.headers.get('content-type') || '';
    if (!/text\/plain/i.test(type)) return false;
    try {
        // Only the controller's own failure page starts with this marker. A real
        // site 502 keeps its own body and must not be retried. Bound the read:
        // a streaming plain-text 502 must not hold the whole route open.
        const text = await Promise.race([
            res.clone().text().catch(() => ''),
            __nocDelay(2000).then(() => '')
        ]);
        return /^\s*Could not load that page/i.test(String(text).slice(0, 200));
    } catch (err) {
        return false;
    }
}

function __nocRouteFailurePage(event, error) {
    const navigation = event.request.mode === 'navigate';
    diagToClients('route', 'proxy route failed' + (navigation ? ' (navigation)' : ''), {
        path: event.request.url.slice(0, 180),
        error: String(error && error.message || error || 'unknown')
    });
    if (!navigation) return Response.error();
    return new Response(ERR.FAILED + '. The proxy request did not complete. Reload to try again.', {
        status: 502,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
    });
}

async function __nocRouteWithRecovery(event, rc, url) {
    const navigation = event.request.mode === 'navigate';
    // One attempt only. The tab already owns navigation recovery (it rebuilds
    // the frame and can switch relays), and a second route inside the worker
    // made a navigation run for up to 105s while the tab retried at 90s. A
    // navigation timeout still revives the controller so the tab's retry gets
    // a fresh port; subresources fail fast and are re-requested by the page.
    try {
        const res = await __nocRouteTimeout(
            __nocRouteOnce(event, rc),
            navigation ? ROUTE_ATTEMPT_TIMEOUT : 20000
        );
        if (!await __nocRouteFailed(res)) return res;
        if (navigation) __nocSwRevive(true);
        return __nocRouteFailurePage(event, new Error('Proxy route returned its failure response'));
    } catch (error) {
        diagToClients('route', 'route attempt failed', {
            path: url.pathname.slice(0, 140),
            error: String(error && error.message || error)
        });
        if (navigation) __nocSwRevive(true);
        return __nocRouteFailurePage(event, error);
    }
}

// Fetch Event - Proxy routing first, then Nexus Network-First + Cache fallback
self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    if (!url.protocol.startsWith('http')) return;

    // Filter-probe decoy: a classroom filter framing the proxy from a known
    // probe host gets an ordinary page instead of the proxy app. `?__probe=1`
    // on a navigation forces the same page, for manual checks.
    const probe = self.__nexusProbe;
    if (probe && event.request.mode === 'navigate') {
        if (url.searchParams.has('__probe') || probe.matches(event.request.referrer)) {
            event.respondWith(new Response(probe.html, {
                status: 200,
                headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
            }));
            return;
        }
    }

    const isProxy = url.origin === self.location.origin &&
        self.__nocIsProxyPath && self.__nocIsProxyPath(url.pathname);

    if (isProxy) {
        event.respondWith((async () => {
            try {
                const esc = self.__nocEscapedProxy && self.__nocEscapedProxy(event.request, event.clientId);
                if (esc) {
                    if (esc.stop) return new Response(null, { status: 204 });
                    return Response.redirect(esc.url, event.request.mode === 'navigate' ? 302 : 307);
                }
            } catch (err) {}

            if (self.__nocAdblock && self.__nocMaybeBlock) {
                const blocked = await self.__nocMaybeBlock(event.request);
                if (blocked) return blocked;
            }

            // Standard Mode (Ultraviolet on /view/)
            if (url.pathname.startsWith(self.__NEXUS_BASE + 'view/') && _uvSw && _uvSw.route(event)) {
                try {
                    return await _uvSw.fetch(event);
                } catch (err) {
                    return new Response(ERR.FAILED + '.', {
                        status: 502,
                        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
                    });
                }
            }

            // Experimental Mode (Scramjet on /c/ or /sj/)
            let ok = __nocSwReady(event);
            if (!ok) ok = await __nocSwWait(event);
            if (!ok) return __nocSwBusy(event);

            const rc = __nocRc();
            // A routed request that never settles is the one failure mode a
            // completed-resource observer cannot see. Report (do not abort) it
            // after 8s so the diagnostics panel can name it.
            const stuckTimer = setTimeout(() => {
                diagToClients('stuck', 'still pending after 8s: ' + url.pathname, {
                    host: url.host,
                    search: url.search.slice(0, 80)
                });
            }, 8000);
            try {
                const res = await __nocRouteWithRecovery(event, rc, url);
                return (self.__nocAdblock && self.__nocCosmetic)
                    ? self.__nocCosmetic(event.request, res)
                    : res;
            } catch (err) {
                return __nocRouteFailurePage(event, err);
            } finally {
                clearTimeout(stuckTimer);
            }
        })());
        return;
    }

    // Catch root-relative requests that escaped a proxied iframe
    try {
        const esc0 = self.__nocEscapedProxy && self.__nocEscapedProxy(event.request, event.clientId);
        if (esc0) {
            event.respondWith(
                esc0.stop
                    ? new Response(null, { status: 204 })
                    : Response.redirect(esc0.url, event.request.mode === 'navigate' ? 302 : 307)
            );
            return;
        }
    } catch (err) {}

    if (event.request.method !== 'GET') return;

    // The original Unity loader still requests the original WASM filename.
    // Reassemble the two storage parts transparently so the game and its
    // loader remain byte-for-byte unchanged.
    if (url.pathname.endsWith('/survivalrace/Build/2af43bcf95e2c5402294f39cb5883fcb.wasm.unityweb')) {
        event.respondWith(Promise.all([
            fetch(new URL('./survivalrace/Build/2af43bcf95e2c5402294f39cb5883fcb.wasm.unityweb.part1', self.location)),
            fetch(new URL('./survivalrace/Build/2af43bcf95e2c5402294f39cb5883fcb.wasm.unityweb.part2', self.location))
        ]).then(async ([first, second]) => {
            if (!first.ok || !second.ok) throw new Error('Survival Race WASM part unavailable');
            return new Response(new Blob([await first.arrayBuffer(), await second.arrayBuffer()], { type: 'application/wasm' }), {
                status: 200,
                headers: { 'Content-Type': 'application/wasm' }
            });
        }));
        return;
    }

    // Cache-first for versioned proxy runtime files (prevents blocking sync XHR on rt.wasm).
    // A miss is raced against a 6s deadline and then answered from the CDN mirror, so a
    // stalled local fetch cannot hold up the controller, the inject script or rt.wasm.
    if (url.origin === self.location.origin &&
        (url.pathname.includes('/edu/') || url.pathname.includes('/app/modules/')) &&
        url.search.includes('v=')) {
        event.respondWith((async () => {
            const cached = await caches.match(event.request).catch(() => null);
            if (cached) return cached;

            const fresh = await fetchWithDeadline(event.request, 6000);
            if (fresh) {
                const copy = fresh.clone();
                caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy)).catch(() => {});
                return fresh;
            }

            const rel = url.pathname.slice(self.__NEXUS_BASE.length);
            const mirror = CDN_BASE + rel + url.search;
            diagToClients('cdn', 'local asset stalled or missing, using CDN', { path: rel });
            const alt = await fetchWithDeadline(new Request(mirror), 8000);
            if (alt) {
                const copy = alt.clone();
                caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy)).catch(() => {});
                return alt;
            }

            diagToClients('cdn', 'asset unavailable locally and on CDN', { path: rel });
            return new Response('Proxy asset unavailable.', {
                status: 504,
                headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
            });
        })());
        return;
    }

    // Cache-first for the app shell, with a background refresh so the next
    // visit picks up a deploy without ever waiting on one.
    if (url.origin === self.location.origin && isShellAsset(url)) {
        // Backdrop art changes only with a cache bump, so serve it from cache
        // without re-downloading hundreds of KB in the background on every
        // Home visit. CSS/JS still refresh in the background below.
        const isBackdrop = url.pathname.startsWith((self.__NEXUS_BASE || '/') + 'Backdrops/');
        event.respondWith((async () => {
            const cache = await caches.open(CACHE_NAME);
            const cached = await cache.match(event.request).catch(() => null);

            if (cached) {
                if (!isBackdrop) event.waitUntil((async () => {
                    try {
                        const fresh = await fetch(event.request);
                        if (fresh && fresh.status === 200) {
                            await cache.put(event.request, fresh.clone());
                        }
                    } catch (err) {}
                })());
                return cached;
            }

            try {
                const fresh = await fetch(event.request);
                if (fresh && fresh.status === 200) {
                    cache.put(event.request, fresh.clone()).catch(() => {});
                }
                return fresh;
            } catch (err) {
                const anyCache = await caches.match(event.request).catch(() => null);
                if (anyCache) return anyCache;
                return new Response('Offline content not available', {
                    status: 503,
                    statusText: 'Service Unavailable'
                });
            }
        })());
        return;
    }

    const phraseRequest = url.origin === self.location.origin &&
        url.pathname === (self.__NEXUS_BASE || '/') + 'nexus-loot-phrases.js';

    event.respondWith(
        fetch(event.request, phraseRequest ? { cache: 'no-store' } : undefined)
            .then(networkResponse => {
                // Cache a copy of the response if valid and not a range request
                if (networkResponse && networkResponse.status === 200 && !event.request.headers.has('range')) {
                    const responseToCache = networkResponse.clone();
                    caches.open(CACHE_NAME).then(cache => {
                        cache.put(event.request, responseToCache);
                    });
                }
                return networkResponse;
            })
            .catch(() => {
                // Offline fallback - retrieve from cache
                return caches.match(event.request).then(cachedResponse => {
                    if (cachedResponse) {
                        if (event.request.headers.has('range')) {
                            return returnRangeResponse(event.request, cachedResponse);
                        }
                        return cachedResponse;
                    }
                    return new Response('Offline content not available', {
                        status: 503,
                        statusText: 'Service Unavailable'
                    });
                });
            })
    );
});
