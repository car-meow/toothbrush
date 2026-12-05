/* Nexus storage shim for pages that do not load bgm-manager.js.
 *
 * Native localStorage is used when it works. If it is blocked or full, values
 * live in a JSON envelope in window.name, which survives reloads in the same
 * browsing context. The envelope matches bgm-manager.js, so tabs that already
 * have a fallback can read the same values.
 */
(function () {
    'use strict';
    if (window.nexusStorage) return;

    var WINDOW_NAME_FALLBACK_KEY = '__nexusStorageFallbackV1';
    var mockStore = null;
    var useProxy = false;
    var isWindowNameFallback = false;
    var fallbackOriginalWindowName = '';
    var fallbackStore = {};

    try {
        if (window.name && window.name.startsWith('{')) {
            var parsedWindowName = JSON.parse(window.name);
            var fallbackEnvelope = parsedWindowName && parsedWindowName[WINDOW_NAME_FALLBACK_KEY];
            if (fallbackEnvelope && fallbackEnvelope.values && typeof fallbackEnvelope.values === 'object') {
                mockStore = fallbackEnvelope.values;
                fallbackStore = mockStore;
                fallbackOriginalWindowName = String(fallbackEnvelope.originalWindowName || '');
                useProxy = true;
                isWindowNameFallback = true;
            } else if (window.name.includes('tb_')) {
                mockStore = parsedWindowName;
                useProxy = true;
            }
        }
    } catch (e) {}

    function serializeWindowNameStore() {
        if (isWindowNameFallback) {
            return JSON.stringify({
                [WINDOW_NAME_FALLBACK_KEY]: {
                    values: mockStore || fallbackStore,
                    originalWindowName: fallbackOriginalWindowName
                }
            });
        }
        return JSON.stringify(mockStore);
    }

    function persistFallbackStore() {
        try {
            if (!isWindowNameFallback) fallbackOriginalWindowName = window.name || '';
            mockStore = fallbackStore;
            useProxy = true;
            isWindowNameFallback = true;
            window.name = serializeWindowNameStore();
            return true;
        } catch (e) {
            return false;
        }
    }

    var nativeStorage = null;
    try {
        nativeStorage = window.localStorage;
    } catch (e) {}

    var storageObj = {
        getItem: function (key) {
            if (useProxy && mockStore) return mockStore[key] !== undefined ? mockStore[key] : null;
            if (nativeStorage) {
                try {
                    var value = nativeStorage.getItem(key);
                    if (value !== null) return value;
                } catch (e) {}
            }
            return fallbackStore[key] !== undefined ? fallbackStore[key] : null;
        },
        setItem: function (key, val) {
            var strVal = String(val);
            if (useProxy && mockStore) {
                mockStore[key] = strVal;
                try { window.name = serializeWindowNameStore(); } catch (e) {}
                if (!isWindowNameFallback) {
                    try {
                        window.parent.postMessage({ type: 'nexus-storage-save', key: key, value: strVal }, '*');
                    } catch (e) {}
                }
                return;
            }
            if (nativeStorage) {
                try {
                    nativeStorage.setItem(key, strVal);
                    delete fallbackStore[key];
                    return;
                } catch (e) {}
            }
            fallbackStore[key] = strVal;
            persistFallbackStore();
        },
        removeItem: function (key) {
            if (useProxy && mockStore) {
                delete mockStore[key];
                try { window.name = serializeWindowNameStore(); } catch (e) {}
                if (!isWindowNameFallback) {
                    try {
                        window.parent.postMessage({ type: 'nexus-storage-delete', key: key }, '*');
                    } catch (e) {}
                }
                return;
            }
            if (nativeStorage) {
                try {
                    nativeStorage.removeItem(key);
                    delete fallbackStore[key];
                    return;
                } catch (e) {}
            }
            delete fallbackStore[key];
            persistFallbackStore();
        },
        key: function (index) {
            if (useProxy && mockStore) return Object.keys(mockStore)[index] || null;
            if (nativeStorage) {
                try { return nativeStorage.key(index); } catch (e) {}
            }
            return Object.keys(fallbackStore)[index] || null;
        },
        clear: function () {
            if (useProxy && mockStore) {
                mockStore = {};
                fallbackStore = mockStore;
                try { window.name = serializeWindowNameStore(); } catch (e) {}
                if (!isWindowNameFallback) {
                    try {
                        window.parent.postMessage({ type: 'nexus-storage-clear' }, '*');
                    } catch (e) {}
                }
                return;
            }
            if (nativeStorage) {
                try {
                    nativeStorage.clear();
                    fallbackStore = {};
                    return;
                } catch (e) {}
            }
            fallbackStore = {};
            persistFallbackStore();
        }
    };

    Object.defineProperty(storageObj, 'length', {
        get: function () {
            if (useProxy && mockStore) return Object.keys(mockStore).length;
            if (nativeStorage) {
                try { return nativeStorage.length; } catch (e) {}
            }
            return Object.keys(fallbackStore).length;
        }
    });

    window.nexusStorage = storageObj;
})();
