// nexus-version: 4.48.4
const CACHE_NAME = 'nexus-cache-v70';
self.__NEXUS_BASE = new URL('./', self.location).pathname;

// Proxy middleware & dual-engine (Scramjet + Ultraviolet) imports
importScripts(
    './app/proxy-path.js',
    './app/adblock-engine.js',
    './app/adblock.js',
    './app/proxy-escape.js',
    './app/proxy-cache.js',
    './app/proxy-priority.js',
    './edu/core/controller.sw.js?v=8.8e29',
    './app/modules/net/index.js',
    './app/modules/core/core.js',
    './app/settings.js',
    './app/modules/core/s.js'
);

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

function __nocSwWait(e) {
    const max = e.request.mode === 'navigate' ? 5000 : 12000;
    return new Promise(resolve => {
        const t0 = Date.now();
        (function tick() {
            if (__nocSwReady(e)) return resolve(true);
            if (Date.now() - t0 > max) return resolve(false);
            setTimeout(tick, Date.now() - t0 < 2000 ? 40 : 150);
        })();
    });
}

function __nocSwBusy(e) {
    const h = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' };
    if (e.request.mode !== 'navigate') {
        return new Response('Still connecting. Try that page again.', { status: 503, headers: h });
    }
    return new Response(
        '<!doctype html><meta charset=utf-8><title>Connecting</title>' +
        '<body style="background:#0b0a14;color:#cfcfe6;font:14px system-ui,sans-serif;padding:24px">' +
        'Still connecting. Retrying...' +
        '<script>try{var k="noc-sc-retry",v=(sessionStorage.getItem(k)||"0|0").split("|"),n=+v[0];' +
        'if(Date.now()-(+v[1])>60000)n=0;if(n<3){sessionStorage.setItem(k,(n+1)+"|"+Date.now());' +
        'setTimeout(function(){location.reload()},1500)}else{document.body.textContent="Still connecting. Try that page again."}}catch(x){}<\/script>',
        { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }
    );
}

self.addEventListener('message', event => {
    const t = event.data && event.data.type;
    if (t === 'nocturne-claim' || t === 'nocturne-skip-waiting') {
        self.skipWaiting();
        if (event.waitUntil) event.waitUntil(self.clients.claim());
    }
});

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
    './app/proxy-engine.mjs',
    './app/proxy-chrome.css',
    './app/ascii-effect.mjs',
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
    './style.css?v=64',
    './style.css?v=92',
    './style.css?v=93',
    './style.css?v=94',
    './style.css?v=96',
    './style.css?v=68',
    './style.css?v=69',
    './style.css?v=70',
    './home-widgets.css?v=11',
    './home-widgets.js?v=9',
    './online-presence.js?v=9',
    './app.js',
    './app.js?v=68',
    './app.js?v=74',
    './app.js?v=75',
    './app.js?v=76',
    './app.js?v=77',
    './app.js?v=78',
    './app.js?v=79',
    './app.js?v=80',
    './app.js?v=86',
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
    './Assets/Search.svg',
    './Assets/Up.svg',
    './Assets/Romes.ttf',
    './Assets/SpaceGrotesk-Regular.ttf',
    './Assets/SpaceGrotesk-Medium.ttf',
    './Assets/SpaceGrotesk-SemiBold.ttf',
    './Assets/SpaceGrotesk-Bold.ttf',
    './Assets/Phikeqe-Regular.ttf',
    './Assets/Romes.ttf',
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
    './Assets/performanceBG.jpg',
    './Assets/performanceBGlight.jpg'
];

const PROXY_CORE_ASSETS = [
    './prox.html',
    './app/proxy-engine.mjs',
    './app/proxy-chrome.css',
    './app/ascii-effect.mjs',
    './edu/res/rt.js?v=8',
    './edu/res/rt.wasm?v=8',
    './edu/core/controller.api.js?v=8.8e29',
    './edu/core/controller.inject.js?v=8.8e29',
    './app/modules/io/index.mjs?v=4',
    './Assets/loadingRoll.gif',
    './Assets/Proxy.svg'
];

// Install Event - Activate immediately without blocking on 100+ game assets
self.addEventListener('install', event => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => Promise.allSettled(
                PROXY_CORE_ASSETS.map(url => cache.add(url).catch(() => {}))
            ))
    );
});

// Activate Event - Clean Up Old Caches and claim clients immediately
self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(cacheNames => {
            return Promise.all(
                cacheNames.map(cache => {
                    if (cache.startsWith('nexus-cache-') && cache !== CACHE_NAME) {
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

// Fetch Event - Proxy routing first, then Nexus Network-First + Cache fallback
self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    if (!url.protocol.startsWith('http')) return;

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
                    return new Response('Could not load that page.', {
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
            try {
                const run = () => self.__nocPrioritize
                    ? self.__nocPrioritize(event, () => rc.route(event))
                    : rc.route(event);
                const res = self.__nocCachedRoute
                    ? await self.__nocCachedRoute(event, run)
                    : await run();
                return (self.__nocAdblock && self.__nocCosmetic)
                    ? self.__nocCosmetic(event.request, res)
                    : res;
            } catch (err) {
                return new Response('Could not load that page.', {
                    status: 502,
                    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
                });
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

    // Cache-first for versioned proxy runtime files (prevents blocking sync XHR on rt.wasm)
    if (url.origin === self.location.origin &&
        (url.pathname.includes('/edu/') || url.pathname.includes('/app/modules/')) &&
        url.search.includes('v=')) {
        event.respondWith(
            caches.match(event.request).then(cached => {
                if (cached) return cached;
                return fetch(event.request).then(networkResponse => {
                    if (networkResponse && networkResponse.status === 200) {
                        const copy = networkResponse.clone();
                        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
                    }
                    return networkResponse;
                });
            })
        );
        return;
    }

    event.respondWith(
        fetch(event.request)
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
