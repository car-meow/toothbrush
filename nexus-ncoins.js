// nexus-version: 4.58.1
// N-Coins wallet, Loot Crates, N-Token unlocks, and the legolooper cheat menu.
// The loot table is intentionally data-driven: add an entry with
// NexusLoot.addItem({...}) or append to LOOT_ITEMS below and it becomes a drop.
(function (global) {
    'use strict';
    if (global.NexusWallet && global.NexusLoot) return;

    const storage = global.nexusStorage || global.localStorage;
    const doc = global.document;

    const KEYS = {
        wallet: 'tb_ncoins_wallet_v1',
        heartbeat: 'tb_ncoins_heartbeat_v1',
        lastAward: 'tb_ncoins_last_award_v1',
        token: 'tb_ncoins_token_v1',
        unlocked: 'tb_ncoins_unlocked_items_v1',
        background: 'tb_nexus_background_v1',
        customBackground: 'tb_nexus_background_custom_v1',
        pending: 'tb_ncoins_pending_v1',
        crate: 'tb_ncoins_crate_pending_v1',
        dailyCrate: 'tb_ncoins_daily_crate_v1',
        tutorialAward: 'tb_ncoins_tutorial_award_v1'
    };

    const STARTING_BALANCE = 69;
    const CRATE_COST = 500;
    const ONLINE_REWARD = 100;
    const TOKEN_REWARD_COINS = 69420;
    const ONLINE_INTERVAL = 5 * 60 * 1000;
    const HEARTBEAT_INTERVAL = 20000;
    const HEARTBEAT_WRITE_INTERVAL = 10000;
    const SESSION_GRACE = 2 * 60 * 1000;
    const TOKEN_CHANCE = 1 / 13750;

    const COIN_IMAGES = Object.freeze({
        uncommon: 'Assets/n-coin.png?v=2',
        rare: 'Assets/Rare.png?v=2',
        epic: 'Assets/Epic.png?v=2',
        legendary: 'Assets/Legendary.png?v=2'
    });

    const CHEST_ART = Object.freeze({
        closed: 'Assets/closed.png?v=2',
        open: 'Assets/open.png?v=2'
    });

    // Coins paid when a non-coin item is rolled again. Override per item with
    // a `duplicateCoins` number in NexusLoot.addItem({...}).
    const DUPLICATE_COINS = Object.freeze({
        uncommon: 150,
        rare: 300,
        epic: 1000,
        legendary: 2500
    });

    const COMPACT_UNITS = Object.freeze([
        [1e15, 'Q'],
        [1e12, 'T'],
        [1e9, 'B'],
        [1e6, 'M'],
        [1e3, 'K']
    ]);

    const RARITIES = Object.freeze({
        uncommon: { key: 'uncommon', label: 'Uncommon', color: '#35d07f' },
        rare: { key: 'rare', label: 'Rare', color: '#3b9dff' },
        epic: { key: 'epic', label: 'Epic', color: '#ff4646' },
        legendary: { key: 'legendary', label: 'Legendary', color: '#ffd93b' },
        token: { key: 'token', label: 'N-Token', color: 'rainbow' }
    });
    const EMPTY_RARITY_COUNTS = Object.freeze({ legendary: 0, epic: 0, rare: 0, uncommon: 0 });
    function formatSignedCoins(value) {
        const number = Math.trunc(Number(value) || 0);
        return `${number > 0 ? '+' : number < 0 ? '-' : ''}${formatNumber(Math.abs(number))}`;
    }

    // Weights are relative. Coins currently own the whole table, so the four
    // rarity tiers split it 50 / 30 / 15 / 5. Future themes, backgrounds or
    // cosmetics can be appended with any weight and they will be rolled too.
    const LOOT_ITEMS = [
        { id: 'coins-uncommon', type: 'coins', rarity: 'uncommon', weight: 50, min: 150, max: 299 },
        { id: 'coins-rare', type: 'coins', rarity: 'rare', weight: 30, min: 300, max: 400 },
        { id: 'coins-epic', type: 'coins', rarity: 'epic', weight: 15, min: 700, max: 1250 },
        { id: 'coins-legendary', type: 'coins', rarity: 'legendary', weight: 5, min: 1250, max: 4000 }
    ];

    let wallet = null;
    let onlineTimer = 0;

    function readJSON(key, fallback) {
        try {
            const raw = storage.getItem(key);
            if (!raw) return fallback;
            const value = JSON.parse(raw);
            return value == null ? fallback : value;
        } catch (_) { return fallback; }
    }

    function writeJSON(key, value) {
        try { storage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; }
    }

    function emit(name, detail) {
        try { global.dispatchEvent(new CustomEvent(name, { detail })); } catch (_) {}
    }

    function formatNumber(value) {
        const number = Number(value);
        return (Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0).toLocaleString();
    }

    function formatCompact(value) {
        const number = Number(value);
        if (!Number.isFinite(number) || number <= 0) return '0';
        if (number > 1e18) return 'Too many!!!';
        for (const [size, suffix] of COMPACT_UNITS) {
            if (number < size) continue;
            const scaled = number / size;
            // Truncate rather than round so the widget never shows more
            // N-coins than the user actually owns.
            const truncated = Math.floor(scaled * 10) / 10;
            const text = scaled >= 100
                ? String(Math.floor(scaled))
                : (Number.isInteger(truncated) ? String(truncated) : truncated.toFixed(1));
            return text + suffix;
        }
        return Math.floor(number).toLocaleString();
    }

    function localDayStamp() {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }

    function dailyCrateOpened() {
        try { return storage.getItem(KEYS.dailyCrate) === localDayStamp(); } catch (_) { return false; }
    }

    function markDailyCrateOpened() {
        try { storage.setItem(KEYS.dailyCrate, localDayStamp()); } catch (_) {}
    }

    function readStoredWallet() {
        const parsed = readJSON(KEYS.wallet, null);
        if (!parsed || !Number.isFinite(Number(parsed.balance))) return null;
        return { balance: Math.max(0, Math.floor(Number(parsed.balance))) };
    }

    function writeWallet(balance) {
        writeJSON(KEYS.wallet, { balance, updatedAt: Date.now() });
    }

    function ensureWallet() {
        if (wallet) return wallet;
        wallet = readStoredWallet();
        if (!wallet) {
            wallet = { balance: STARTING_BALANCE };
            writeWallet(wallet.balance);
            const now = String(Date.now());
            try { storage.setItem(KEYS.lastAward, now); storage.setItem(KEYS.heartbeat, now); } catch (_) {}
            emit('nexus-ncoins-change', { balance: wallet.balance, delta: STARTING_BALANCE, source: 'start' });
        }
        return wallet;
    }

    function getBalance() {
        return ensureWallet().balance;
    }

    function setBalance(next, delta, source) {
        const amount = Math.max(0, Math.floor(Number(next) || 0));
        wallet = ensureWallet();
        if (wallet.balance === amount) return amount;
        wallet.balance = amount;
        writeWallet(amount);
        emit('nexus-ncoins-change', { balance: amount, delta: delta || 0, source: source || 'wallet' });
        return amount;
    }

    function addCoins(amount, source) {
        const value = Math.max(0, Math.floor(Number(amount) || 0));
        if (!value) return getBalance();
        return setBalance(ensureWallet().balance + value, value, source || 'earn');
    }

    function spendCoins(amount) {
        const value = Math.max(0, Math.floor(Number(amount) || 0));
        const current = ensureWallet().balance;
        if (current < value) return false;
        setBalance(current - value, -value, 'spend');
        return true;
    }

    // ── Online accrual ────────────────────────────────────────────────
    // A shared heartbeat means several open tabs still pay only 100 per five
    // minutes. A stale heartbeat means every tab was closed, so the clock
    // restarts instead of paying out offline time.
    function tickOnline() {
        const now = Date.now();
        let last = Number(storage.getItem(KEYS.lastAward) || 0);
        let heartbeat = Number(storage.getItem(KEYS.heartbeat) || 0);
        if (!Number.isFinite(last) || last <= 0) {
            last = now;
            try { storage.setItem(KEYS.lastAward, String(last)); } catch (_) {}
        }
        if (Number.isFinite(heartbeat) && heartbeat > 0 && now - heartbeat > SESSION_GRACE) {
            last = now;
            try { storage.setItem(KEYS.lastAward, String(last)); } catch (_) {}
        }
        // Focus and visibility events fire often; only refresh the shared clock
        // when it is actually stale so ordinary interactions never touch storage.
        if (!Number.isFinite(heartbeat) || heartbeat <= 0 || now - heartbeat >= HEARTBEAT_WRITE_INTERVAL) {
            try { storage.setItem(KEYS.heartbeat, String(now)); } catch (_) {}
        }
        const elapsed = now - last;
        if (elapsed < ONLINE_INTERVAL) return;
        const chunks = Math.floor(elapsed / ONLINE_INTERVAL);
        if (chunks < 1) return;
        try { storage.setItem(KEYS.lastAward, String(last + chunks * ONLINE_INTERVAL)); } catch (_) {}
        addCoins(chunks * ONLINE_REWARD, 'online');
    }

    function startOnlineClock() {
        if (onlineTimer) return;
        tickOnline();
        onlineTimer = global.setInterval(tickOnline, HEARTBEAT_INTERVAL);
        doc.addEventListener('visibilitychange', tickOnline, { passive: true });
        global.addEventListener('focus', tickOnline, { passive: true });
    }

    // ── N-Token + unlocks ─────────────────────────────────────────────
    function hasToken() {
        try { return storage.getItem(KEYS.token) === 'true'; } catch (_) { return false; }
    }

    function unlockedItems() {
        const list = readJSON(KEYS.unlocked, []);
        return Array.isArray(list) ? list.filter(id => typeof id === 'string') : [];
    }

    function unlockItem(id) {
        if (!id) return false;
        const list = unlockedItems();
        if (list.includes(id)) return false;
        list.push(id);
        writeJSON(KEYS.unlocked, list);
        emit('nexus-item-unlocked', { itemId: id });
        return true;
    }

    function grantToken() {
        const firstUnlock = !hasToken();
        try { storage.setItem(KEYS.token, 'true'); } catch (_) {}
        addCoins(TOKEN_REWARD_COINS, 'token');
        unlockItem('ntoken-background');
        if (firstUnlock) setBackground('token');
        emit('nexus-ntoken-change', { hasToken: true, firstUnlock });
        return firstUnlock;
    }

    // ── Backgrounds ───────────────────────────────────────────────────
    function customBackground() {
        try { return storage.getItem(KEYS.customBackground) || ''; } catch (_) { return ''; }
    }

    function getBackground() {
        let mode = 'default';
        try { mode = storage.getItem(KEYS.background) || 'default'; } catch (_) {}
        if (mode !== 'token' && mode !== 'custom') return 'default';
        if (!hasToken()) return 'default';
        return mode;
    }

    function setBackground(mode) {
        let next = mode === 'token' || mode === 'custom' ? mode : 'default';
        if (next !== 'default' && !hasToken()) next = 'default';
        try { storage.setItem(KEYS.background, next); } catch (_) {}
        applyBackground();
        emit('nexus-background-change', { background: next });
        return next;
    }

    function applyBackground() {
        if (!doc.body) return;
        const mode = getBackground();
        let layer = doc.getElementById('nexus-background-layer');
        if (!doc.body.classList.contains('home-screen') || mode === 'default') {
            if (layer) layer.remove();
            doc.documentElement.removeAttribute('data-nexus-background');
            return;
        }
        if (!layer) {
            layer = doc.createElement('div');
            layer.id = 'nexus-background-layer';
            layer.setAttribute('aria-hidden', 'true');
            doc.body.insertBefore(layer, doc.body.firstChild);
        }
        layer.classList.toggle('nexus-token-rainbow', mode === 'token');
        if (mode === 'token') {
            // A tiled HSL-style gradient has matching edge colors, so the
            // animated N-Token backdrop has no visible image seam.
            layer.style.backgroundImage = '';
        } else {
            const data = customBackground();
            layer.style.backgroundImage = data ? `url("${data}")` : 'none';
        }
        doc.documentElement.setAttribute('data-nexus-background', mode);
    }

    function saveCustomBackground(file) {
        return new Promise((resolve, reject) => {
            if (!file || !/^image\//i.test(String(file.type || ''))) {
                reject(new Error('Choose an image file.'));
                return;
            }
            const objectUrl = global.URL.createObjectURL(file);
            const image = new global.Image();
            image.onload = () => {
                try {
                    const maxWidth = 1920;
                    const maxHeight = 1200;
                    const scale = Math.min(1, maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
                    const width = Math.max(1, Math.round(image.naturalWidth * scale));
                    const height = Math.max(1, Math.round(image.naturalHeight * scale));
                    const canvas = doc.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const context = canvas.getContext('2d');
                    context.fillStyle = '#05040a';
                    context.fillRect(0, 0, width, height);
                    context.drawImage(image, 0, 0, width, height);
                    const data = canvas.toDataURL('image/jpeg', 0.84);
                    storage.setItem(KEYS.customBackground, data);
                    resolve(data);
                } catch (error) {
                    reject(new Error('This background could not be saved. The browser storage may be full.'));
                } finally {
                    global.URL.revokeObjectURL(objectUrl);
                }
            };
            image.onerror = () => {
                global.URL.revokeObjectURL(objectUrl);
                reject(new Error('This image could not be read.'));
            };
            image.src = objectUrl;
        });
    }

    // ── Pending loot (cheat menu) ─────────────────────────────────────
    function getPending() {
        const pending = readJSON(KEYS.pending, {});
        const result = {};
        if (pending && (pending.rarity === 'uncommon' || pending.rarity === 'rare' || pending.rarity === 'epic' || pending.rarity === 'legendary' || pending.rarity === 'token')) {
            result.rarity = pending.rarity;
        }
        if (pending && pending.token === true) result.token = true;
        return result;
    }

    function writePending(next) {
        if (!next || (!next.rarity && next.token !== true)) {
            try { storage.removeItem(KEYS.pending); } catch (_) {}
            return;
        }
        writeJSON(KEYS.pending, next);
    }

    function setPending(next) {
        const merged = Object.assign({}, getPending(), next || {});
        if (merged.rarity === 'none' || merged.rarity === '') delete merged.rarity;
        if (merged.token === false) delete merged.token;
        writePending(merged);
        emit('nexus-loot-pending-change', { pending: merged });
        return merged;
    }

    function clearPending() {
        writePending(null);
        emit('nexus-loot-pending-change', { pending: {} });
    }

    // ── Loot table ────────────────────────────────────────────────────
    function addItem(definition) {
        if (!definition || typeof definition !== 'object') throw new Error('A loot item needs a definition.');
        if (!RARITIES[definition.rarity]) throw new Error('Unknown loot rarity: ' + definition.rarity);
        const item = Object.assign({}, definition);
        item.id = String(item.id || '').trim();
        if (!item.id) item.id = 'item-' + Math.random().toString(36).slice(2, 9);
        if (!['coins', 'theme', 'background', 'cosmetic', 'token'].includes(item.type)) item.type = 'cosmetic';
        item.weight = Math.max(0, Number(item.weight) || 0);
        LOOT_ITEMS.push(item);
        return item.id;
    }

    // Coin rolls are deliberately bottom-heavy: squaring the random value
    // makes the minimum more common than the maximum inside every rarity band.
    function randomCoinAmount(min, max) {
        const low = Math.ceil(Number(min) || 0);
        const high = Math.floor(Number(max) || low);
        if (high <= low) return low;
        return low + Math.floor(Math.pow(Math.random(), 2) * (high - low + 1));
    }

    function pickWeighted(pool) {
        let total = 0;
        for (const item of pool) total += Math.max(0, Number(item.weight) || 0);
        if (total <= 0) return pool[0] || null;
        let roll = Math.random() * total;
        for (const item of pool) {
            roll -= Math.max(0, Number(item.weight) || 0);
            if (roll < 0) return item;
        }
        return pool[pool.length - 1] || null;
    }

    function resolveItem(item) {
        if (!item) {
            return { type: 'coins', rarity: 'uncommon', amount: 150, name: 'N-coins' };
        }
        if (item.type === 'coins') {
            return {
                type: 'coins',
                rarity: item.rarity,
                amount: randomCoinAmount(item.min, item.max),
                name: 'N-coins',
                itemId: item.id
            };
        }
        return {
            type: item.type,
            rarity: item.rarity,
            amount: 0,
            name: item.name || 'Loot',
            itemId: item.id,
            item
        };
    }

    function tokenDrop() {
        return { type: 'token', rarity: 'token', amount: TOKEN_REWARD_COINS, name: 'N-Token', itemId: 'ntoken' };
    }

    function applyDuplicateCompensation(drop) {
        if (!drop || drop.type === 'coins' || drop.type === 'token') return drop;
        if (!drop.itemId || !unlockedItems().includes(drop.itemId)) return drop;
        const configured = drop.item && Number(drop.item.duplicateCoins);
        const amount = Number.isFinite(configured) && configured > 0
            ? Math.floor(configured)
            : (DUPLICATE_COINS[drop.rarity] || DUPLICATE_COINS.uncommon);
        return {
            type: 'coins',
            rarity: drop.rarity,
            amount,
            name: 'N-coins',
            itemId: 'duplicate-' + drop.itemId,
            duplicateOf: drop.name
        };
    }

    function rollDrop() {
        const pending = getPending();
        if (pending.token) {
            clearPending();
            return tokenDrop();
        }
        if (pending.rarity) {
            clearPending();
            if (pending.rarity === 'token') return tokenDrop();
            const pool = LOOT_ITEMS.filter(item => item.rarity === pending.rarity);
            return applyDuplicateCompensation(resolveItem(pickWeighted(pool)));
        }
        if (!hasToken() && Math.random() < TOKEN_CHANCE) return tokenDrop();
        return applyDuplicateCompensation(resolveItem(pickWeighted(LOOT_ITEMS)));
    }

    function grantDrop(drop) {
        if (!drop) return;
        if (drop.type === 'coins') {
            addCoins(drop.amount, 'crate');
            return;
        }
        if (drop.type === 'token') {
            grantToken();
            return;
        }
        if (drop.itemId) unlockItem(drop.itemId);
        if (drop.item && drop.item.type === 'background' && drop.item.image) {
            try {
                storage.setItem('tb_ncoins_unlocked_background_' + drop.itemId, drop.item.image);
            } catch (_) {}
        }
        if (drop.item && typeof drop.item.onGrant === 'function') {
            try { drop.item.onGrant(drop); } catch (_) {}
        }
        emit('nexus-loot-item-granted', { drop });
    }

    // ── Loot Crates popup ─────────────────────────────────────────────
    let cratesOverlay = null;
    let cratesBuying = false;
    let cratesCloseTimer = 0;
    let cratesShakeTimer = 0;
    let crateLaunchTimer = 0;
    let crateQuantity = 1;

    function buildCrates() {
        if (cratesOverlay) return cratesOverlay;
        cratesOverlay = doc.createElement('div');
        cratesOverlay.className = 'nexus-loot-overlay';
        cratesOverlay.hidden = true;
        cratesOverlay.innerHTML = `
            <section class="nexus-loot-panel" role="dialog" aria-modal="true" aria-label="Loot Crates">
                <div class="nexus-loot-topline">
                    <span aria-hidden="true"></span>
                    <div class="nexus-loot-heading">Loot Crates</div>
                    <p class="nexus-loot-balance">You have <img src="Assets/n-coin.png?v=2" alt="N-coin"><span data-loot-balance>0</span></p>
                </div>
                <div class="nexus-loot-crate-art"><img src="Assets/closed.png?v=2" alt="A closed Loot Crate"></div>
                <div class="nexus-loot-controls">
                    <div class="nexus-loot-qty" role="group" aria-label="How many Loot Crates to buy">
                        <button class="nexus-loot-min" type="button" data-qty="min" aria-label="Set quantity to one Loot Crate">Min</button>
                        <button class="nexus-loot-qty-button" type="button" data-qty="-1" aria-label="One fewer Loot Crate">&minus;</button>
                        <span data-loot-qty aria-live="polite" title="Double-click to enter an exact quantity">1</span>
                        <input class="nexus-loot-qty-input" data-loot-qty-input type="number" min="0" step="1" inputmode="numeric" aria-label="Exact number of Loot Crates" hidden>
                        <button class="nexus-loot-qty-button" type="button" data-qty="1" aria-label="One more Loot Crate">+</button>
                        <button class="nexus-loot-max" type="button" data-qty="max" aria-label="Buy the most Loot Crates you can afford">Max</button>
                    </div>
                    <div class="nexus-loot-actions">
                        <button class="nexus-loot-buy" type="button"><img src="Assets/n-coin.png?v=2" alt="N-coin"><span data-loot-price>${formatNumber(CRATE_COST)}</span></button>
                        <button class="nexus-loot-open-all-shop" type="button" data-loot-open-all-shop hidden>Open All</button>
                    </div>
                </div>
            </section>`;
        doc.body.appendChild(cratesOverlay);
        cratesOverlay.addEventListener('click', event => {
            if (event.target === cratesOverlay) closeCrates(true);
        });
        cratesOverlay.querySelector('.nexus-loot-buy').addEventListener('click', buyCrate);
        cratesOverlay.querySelector('[data-loot-open-all-shop]').addEventListener('click', buyAllCrates);
        cratesOverlay.querySelectorAll('[data-qty]').forEach(button => {
            button.addEventListener('click', () => {
                if (button.dataset.qty === 'min') setMinCrateQuantity();
                else if (button.dataset.qty === 'max') setMaxCrateQuantity();
                else changeCrateQuantity(Number(button.dataset.qty));
            });
        });
        const qtyValue = cratesOverlay.querySelector('[data-loot-qty]');
        const qtyInput = cratesOverlay.querySelector('[data-loot-qty-input]');
        if (qtyValue) qtyValue.addEventListener('dblclick', beginCrateQuantityEdit);
        if (qtyInput) {
            qtyInput.addEventListener('keydown', event => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    event.stopPropagation();
                    commitCrateQuantityEdit();
                } else if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    cancelCrateQuantityEdit();
                }
            });
            qtyInput.addEventListener('blur', commitCrateQuantityEdit);
        }
        return cratesOverlay;
    }

    function updateCratesBalance() {
        if (!cratesOverlay) return;
        const value = cratesOverlay.querySelector('[data-loot-balance]');
        if (value) value.textContent = formatNumber(getBalance());
    }

    function updateCrateOrderUI() {
        if (!cratesOverlay) return;
        const quantity = cratesOverlay.querySelector('[data-loot-qty]');
        const quantityInput = cratesOverlay.querySelector('[data-loot-qty-input]');
        const price = cratesOverlay.querySelector('[data-loot-price]');
        const buy = cratesOverlay.querySelector('.nexus-loot-buy');
        const shopOpenAll = cratesOverlay.querySelector('[data-loot-open-all-shop]');
        const min = cratesOverlay.querySelector('[data-qty="min"]');
        const minus = cratesOverlay.querySelector('[data-qty="-1"]');
        const plus = cratesOverlay.querySelector('[data-qty="1"]');
        const max = cratesOverlay.querySelector('[data-qty="max"]');
        const affordable = Math.floor(getBalance() / CRATE_COST);
        const total = CRATE_COST * crateQuantity;
        if (quantity) quantity.textContent = String(crateQuantity);
        if (quantityInput && !quantityInput.hidden && doc.activeElement !== quantityInput) {
            quantityInput.value = String(crateQuantity);
        }
        if (price) price.textContent = formatNumber(total);
        if (buy) {
            buy.disabled = crateQuantity < 1 || cratesBuying || buy.classList.contains('is-shaking');
            buy.setAttribute('aria-label', crateQuantity < 1
                ? 'Not enough N-coins for a Loot Crate'
                : `Buy ${crateQuantity} Loot Crate${crateQuantity === 1 ? '' : 's'} for ${formatNumber(total)} N-coins`);
        }
        if (shopOpenAll) {
            shopOpenAll.hidden = crateQuantity < 2;
            shopOpenAll.disabled = cratesBuying || crateQuantity < 2;
        }
        if (min) min.disabled = crateQuantity === 1 || cratesBuying;
        if (minus) minus.disabled = crateQuantity <= 1 || cratesBuying;
        if (plus) plus.disabled = cratesBuying;
        if (max) max.disabled = cratesBuying || crateQuantity === affordable;
    }

    function changeCrateQuantity(delta) {
        if (cratesBuying || !Number.isFinite(delta)) return;
        if (delta < 0 && crateQuantity <= 1) return;
        crateQuantity = Math.max(0, crateQuantity + delta);
        updateCrateOrderUI();
    }

    function setMinCrateQuantity() {
        if (cratesBuying) return;
        crateQuantity = 1;
        updateCrateOrderUI();
    }

    function setMaxCrateQuantity() {
        if (cratesBuying) return;
        const affordable = Math.floor(getBalance() / CRATE_COST);
        crateQuantity = Math.max(0, affordable);
        updateCrateOrderUI();
    }

    function beginCrateQuantityEdit() {
        if (cratesBuying || !cratesOverlay) return;
        const value = cratesOverlay.querySelector('[data-loot-qty]');
        const input = cratesOverlay.querySelector('[data-loot-qty-input]');
        if (!value || !input) return;
        input.value = String(crateQuantity);
        value.hidden = true;
        input.hidden = false;
        requestAnimationFrame(() => {
            input.focus({ preventScroll: true });
            input.select();
        });
    }

    function commitCrateQuantityEdit() {
        if (!cratesOverlay) return;
        const value = cratesOverlay.querySelector('[data-loot-qty]');
        const input = cratesOverlay.querySelector('[data-loot-qty-input]');
        if (!value || !input || input.hidden) return;
        const raw = input.value.trim();
        const next = Number(raw);
        if (raw !== '' && Number.isFinite(next)) crateQuantity = Math.max(0, Math.floor(next));
        input.hidden = true;
        value.hidden = false;
        updateCrateOrderUI();
    }

    function cancelCrateQuantityEdit() {
        if (!cratesOverlay) return;
        const value = cratesOverlay.querySelector('[data-loot-qty]');
        const input = cratesOverlay.querySelector('[data-loot-qty-input]');
        if (!value || !input) return;
        input.hidden = true;
        value.hidden = false;
        updateCrateOrderUI();
    }

    function openCrates() {
        const overlay = buildCrates();
        preloadCrateArt();
        global.clearTimeout(cratesCloseTimer);
        overlay.hidden = false;
        overlay.classList.remove('is-leaving', 'is-handing-off');
        cratesBuying = false;
        global.clearTimeout(cratesShakeTimer);
        cratesShakeTimer = 0;
        const buy = overlay.querySelector('.nexus-loot-buy');
        if (buy) {
            buy.classList.remove('is-shaking');
            buy.disabled = false;
        }
        const shopOpenAll = overlay.querySelector('[data-loot-open-all-shop]');
        if (shopOpenAll) shopOpenAll.classList.remove('is-shaking');
        const qtyValue = overlay.querySelector('[data-loot-qty]');
        const qtyInput = overlay.querySelector('[data-loot-qty-input]');
        if (qtyValue) qtyValue.hidden = false;
        if (qtyInput) qtyInput.hidden = true;
        crateQuantity = 1;
        updateCratesBalance();
        updateCrateOrderUI();
        // Read lazily so the first open does not pay for the DOM before it is needed.
        requestAnimationFrame(() => {
            overlay.classList.add('is-open');
            const buy = overlay.querySelector('.nexus-loot-buy');
            if (buy) buy.focus({ preventScroll: true });
        });
    }

    function closeCrates(animate, handoff) {
        if (!cratesOverlay || cratesOverlay.hidden) return;
        if (!animate) {
            cratesOverlay.hidden = true;
            cratesOverlay.classList.remove('is-open', 'is-leaving', 'is-handing-off');
            return;
        }
        if (handoff) cratesOverlay.classList.add('is-handing-off');
        cratesOverlay.classList.add('is-leaving');
        cratesOverlay.classList.remove('is-open');
        cratesCloseTimer = global.setTimeout(() => {
            if (!cratesOverlay) return;
            cratesOverlay.hidden = true;
            cratesOverlay.classList.remove('is-leaving', 'is-handing-off');
        }, 280);
    }

    function primeCrateBackdrop() {
        const scene = buildCrateScene();
        if (!scene) return;
        if (!scene.hidden && !scene.classList.contains('is-leaving') && !scene.classList.contains('is-preparing')) return;
        global.clearTimeout(crateCloseTimer);
        crateCloseTimer = 0;
        cancelAnimations(scene);
        scene.classList.remove('is-token', 'is-leaving', 'is-open-all', 'is-summary');
        scene.classList.add('is-preparing');
        scene.hidden = false;
        scene.style.opacity = '';
        scene.setAttribute('aria-hidden', 'true');
        const stage = scene.querySelector('.nexus-loot-stage');
        const summary = scene.querySelector('.nexus-loot-summary');
        if (stage) stage.hidden = true;
        if (summary) summary.hidden = true;
    }

    function buyAllCrates() {
        if (!cratesOverlay || cratesBuying || crateQuantity < 2) return;
        const quantity = crateQuantity;
        const total = CRATE_COST * quantity;
        const button = cratesOverlay.querySelector('[data-loot-open-all-shop]');
        if (!spendCoins(total)) {
            shakeBuyButton(button);
            return;
        }
        cratesBuying = true;
        global.clearTimeout(crateResumeTimer);
        crateResumeTimer = 0;
        const previous = readJSON(KEYS.crate, null);
        const previousCount = previous ? Math.max(1, Math.floor(Number(previous.count) || 1)) : 0;
        const previousTotal = previous ? Math.max(previousCount, Math.floor(Number(previous.total) || previousCount)) : 0;
        const rawOpened = previous ? Number(previous.opened) : NaN;
        const previousOpened = previous && Number.isFinite(rawOpened)
            ? Math.max(0, Math.min(previousTotal - previousCount, Math.floor(rawOpened)))
            : Math.max(0, previousTotal - previousCount);
        const openCount = previousCount + quantity;
        const queueTotal = previousTotal + quantity;
        const drops = [];
        for (let i = 0; i < openCount; i += 1) {
            const drop = rollDrop();
            grantDrop(drop);
            drops.push(drop);
        }
        try { storage.removeItem(KEYS.crate); } catch (_) {}
        updateCratesBalance();
        updateCrateOrderUI();
        primeCrateBackdrop();
        closeCrates(true, true);
        crateLaunchTimer = global.setTimeout(() => {
            crateLaunchTimer = 0;
            startOpenAllSummary(drops, queueTotal, previousOpened, true);
        }, 300);
    }

    function shakeBuyButton(button) {
        if (!button) return;
        global.clearTimeout(cratesShakeTimer);
        button.classList.remove('is-shaking');
        // Force a reflow so the same class can restart the animation.
        void button.offsetWidth;
        button.classList.add('is-shaking');
        button.disabled = true;
        cratesShakeTimer = global.setTimeout(() => {
            button.classList.remove('is-shaking');
            button.disabled = crateQuantity < 1;
            cratesShakeTimer = 0;
        }, 500);
    }

    function buyCrate() {
        if (cratesBuying || crateQuantity < 1) return;
        const button = cratesOverlay && cratesOverlay.querySelector('.nexus-loot-buy');
        const quantity = crateQuantity;
        const total = CRATE_COST * quantity;
        if (!spendCoins(total)) {
            shakeBuyButton(button);
            return;
        }
        cratesBuying = true;
        global.clearTimeout(crateResumeTimer);
        crateResumeTimer = 0;
        updateCrateOrderUI();
        // Remember every paid-for crate until its reward is actually granted,
        // so a reload or navigation during the queue cannot eat the purchase.
        // Merge with unopened crates from an interrupted queue instead of
        // replacing them.
        const previous = readJSON(KEYS.crate, null);
        const previousCount = previous ? Math.max(1, Math.floor(Number(previous.count) || 1)) : 0;
        const previousTotal = previous ? Math.max(previousCount, Math.floor(Number(previous.total) || previousCount)) : 0;
        const rawOpened = previous ? Number(previous.opened) : NaN;
        const previousOpened = previous && Number.isFinite(rawOpened)
            ? Math.max(0, Math.min(previousTotal - previousCount, Math.floor(rawOpened)))
            : Math.max(0, previousTotal - previousCount);
        const queue = previousCount + quantity;
        const queueTotal = previousTotal + quantity;
        writeJSON(KEYS.crate, { count: queue, total: queueTotal, opened: previousOpened, at: Date.now() });
        updateCratesBalance();
        primeCrateBackdrop();
        closeCrates(true, true);
        crateLaunchTimer = global.setTimeout(() => {
            crateLaunchTimer = 0;
            dropCrate(queue, queueTotal, previousOpened);
        }, 300);
    }

    // ── Crate opening scene ───────────────────────────────────────────
    let crateScene = null;
    let crateGeneration = 0;
    let crateLanded = false;
    let crateOpening = false;
    let crateRevealed = false;
    let crateDrop = null;
    let crateRemaining = 0;
    let crateTotal = 0;
    let crateOpened = 0;
    let crateTransitioning = false;
    let crateClosing = false;
    let crateDaily = false;
    let crateSummary = false;
    let crateSummaryComplete = false;
    let crateSummaryStarted = false;
    let crateOpenRequested = false;
    let crateCloseTimer = 0;
    let crateResumeTimer = 0;
    let crateSummaryTimer = 0;
    let crateLandTimer = 0;
    let crateSummaryFailsafeTimer = 0;
    let crateRevealTimer = 0;
    let crateProceedTimer = 0;
    let crateSummaryRowCount = 0;
    let crateSummaryUI = null;
    let summaryScrollFrame = 0;
    let dailyDropTimer = 0;
    let dailyMidnightTimer = 0;
    const SUMMARY_VISIBLE_ROWS = 9;
    const SUMMARY_ROW_STEP_MS = 250;
    const SUMMARY_SCROLL_MS = 250;

    function waitForCrateImage(image) {
        if (!image) return Promise.resolve();
        const decoded = () => {
            if (!image.naturalWidth || typeof image.decode !== 'function') return Promise.resolve();
            return image.decode().catch(() => {});
        };
        if (image.complete) return decoded();
        return new Promise(resolve => {
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                global.clearTimeout(timer);
                image.removeEventListener('load', finish);
                image.removeEventListener('error', finish);
                decoded().then(resolve);
            };
            const timer = global.setTimeout(finish, 1200);
            image.addEventListener('load', finish, { once: true });
            image.addEventListener('error', finish, { once: true });
        });
    }

    async function playChestOpen(chestButton, chest, glow, glowClass, glowBackground, generation) {
        if (!chestButton || !chest || !glow) return false;
        chest.src = CHEST_ART.open;
        await waitForCrateImage(chest);
        if (generation !== crateGeneration || (crateSummary && crateSummaryStarted)) return false;
        cancelAnimations(chestButton);
        chest.style.opacity = '1';
        chestButton.style.opacity = '1';
        chestButton.style.transform = '';
        const openAnimation = chestButton.animate([
            { transform: 'scale(1, 1)' },
            { transform: 'scale(1.06, 1)', offset: .22 },
            { transform: 'scale(.98, 1)', offset: .72 },
            { transform: 'scale(1, 1)', offset: 1 }
        ], { duration: 500, easing: 'linear', fill: 'forwards' });
        glow.hidden = false;
        glow.className = glowClass;
        glow.style.background = glowBackground;
        glow.animate([
            { transform: 'translate(-50%, -50%) scale(.12)', opacity: 1 },
            { transform: 'translate(-50%, -50%) scale(1.4)', opacity: 1 }
        ], { duration: 500, easing: 'cubic-bezier(.12,.62,.25,1)', fill: 'forwards' });
        await waitAnimation(openAnimation, 620);
        if (generation !== crateGeneration || (crateSummary && crateSummaryStarted)) return false;
        chest.style.opacity = '1';
        chestButton.style.opacity = '1';
        return true;
    }

    function fadeGlowOut(glow, generation, duration) {
        if (!glow) return null;
        const fade = playAnimation(glow, [
            { opacity: 1 },
            { opacity: 0 }
        ], { duration: duration || 650, easing: 'ease-out', fill: 'forwards' });
        waitAnimation(fade, (duration || 650) + 80).then(() => {
            if (generation === crateGeneration) glow.hidden = true;
        });
        return fade;
    }

    function showDailyLabel(scene) {
        const label = scene && scene.querySelector('.nexus-loot-daily-label');
        if (!label) return;
        label.hidden = false;
        void label.offsetWidth;
        global.requestAnimationFrame(() => {
            if (!label.hidden) label.classList.add('is-visible');
        });
    }

    function hideDailyLabel(scene) {
        const label = scene && scene.querySelector('.nexus-loot-daily-label');
        if (!label) return;
        label.classList.remove('is-visible');
        global.setTimeout(() => {
            if (!label.classList.contains('is-visible')) label.hidden = true;
        }, 180);
    }

    function ensureCrateVisible(scene) {
        if (!scene || scene.hidden || scene.classList.contains('is-leaving') || crateOpening || crateClosing || crateSummary || crateRevealed) return;
        const stage = scene.querySelector('.nexus-loot-stage');
        const chest = scene.querySelector('.nexus-loot-chest');
        const button = scene.querySelector('.nexus-loot-chest-button');
        if (!stage || !chest || !button) return;
        stage.hidden = false;
        chest.hidden = false;
        button.hidden = false;
        chest.style.visibility = 'visible';
        button.style.visibility = 'visible';
        const buttonStyle = global.getComputedStyle(button);
        if (buttonStyle.opacity === '0' || buttonStyle.visibility === 'hidden' || buttonStyle.display === 'none') {
            cancelAnimations(button);
            button.style.opacity = '1';
            button.style.transform = '';
        }
        chest.style.opacity = '1';
    }

    function cancelAnimations(root) {
        if (!root) return;
        const cancel = node => {
            if (!node || typeof node.getAnimations !== 'function') return;
            try { node.getAnimations().forEach(animation => animation.cancel()); } catch (_) {}
        };
        cancel(root);
        if (typeof root.querySelectorAll === 'function') {
            root.querySelectorAll('*').forEach(cancel);
        }
    }

    function waitAnimation(animation, timeoutMs) {
        if (!animation) return Promise.resolve();
        return Promise.race([
            animation.finished.catch(() => {}),
            new Promise(resolve => global.setTimeout(resolve, timeoutMs))
        ]);
    }

    function playAnimation(element, frames, options) {
        if (!element || typeof element.animate !== 'function') return null;
        try { return element.animate(frames, options); } catch (_) { return null; }
    }

    function getSummaryUI(scene) {
        if (crateSummaryUI) return crateSummaryUI;
        const summary = scene.querySelector('.nexus-loot-summary');
        if (!summary) return null;
        crateSummaryUI = {
            summary,
            list: summary.querySelector('.nexus-loot-summary-list'),
            button: summary.querySelector('.nexus-loot-summary-continue'),
            crates: summary.querySelector('[data-loot-stat-crates]'),
            economy: summary.querySelector('[data-loot-stat-economy]'),
            counts: {
                legendary: summary.querySelector('[data-loot-stat-rarity="legendary"]'),
                epic: summary.querySelector('[data-loot-stat-rarity="epic"]'),
                rare: summary.querySelector('[data-loot-stat-rarity="rare"]'),
                uncommon: summary.querySelector('[data-loot-stat-rarity="uncommon"]')
            }
        };
        return crateSummaryUI;
    }

    function syncSummaryRowHeight() {
        if (!crateSummary || !crateSummaryUI || !crateSummaryRowCount) return;
        setSummaryRowHeight(crateSummaryUI.summary, crateSummaryRowCount);
        fitSummaryPhrases(crateSummaryUI);
    }

    global.addEventListener('resize', syncSummaryRowHeight, { passive: true });
    if (global.visualViewport) global.visualViewport.addEventListener('resize', syncSummaryRowHeight, { passive: true });

    function buildCrateScene() {
        if (crateScene) return crateScene;
        crateScene = doc.createElement('div');
        crateScene.id = 'nexus-loot-scene';
        crateScene.className = 'nexus-loot-scene';
        crateScene.hidden = true;
        crateScene.tabIndex = -1;
        crateScene.setAttribute('role', 'dialog');
        crateScene.setAttribute('aria-modal', 'true');
        crateScene.setAttribute('aria-label', 'Loot Crate');
        crateScene.innerHTML = `
            <div class="nexus-loot-glow" hidden></div>
            <div class="nexus-loot-stage">
                <button class="nexus-loot-chest-button" type="button" aria-label="Open Loot Crate">
                    <span class="nexus-loot-daily-label" aria-hidden="true" hidden>Daily Loot Crate!</span>
                    <img class="nexus-loot-chest" src="${CHEST_ART.closed}" alt="A closed Loot Crate" draggable="false" loading="eager" decoding="sync">
                </button>
                <div class="nexus-loot-reward" hidden></div>
                <div class="nexus-loot-proceed-row" hidden>
                    <button class="nexus-loot-open-all" type="button" hidden>Open All</button>
                    <button class="nexus-loot-continue" type="button" hidden>Continue</button>
                </div>
            </div>
            <div class="nexus-loot-summary" hidden>
                <div class="nexus-loot-summary-list" role="list" aria-label="All crate rewards" tabindex="0"></div>
                <div class="nexus-loot-summary-foot">
                    <div class="nexus-loot-summary-stats" aria-live="polite">
                        <span class="nexus-loot-stat-line is-crates"><span class="nexus-loot-crates-stat">Crates opened: <span data-loot-stat-crates>0</span></span><span class="nexus-loot-economy"><img src="Assets/n-coin.png?v=2" alt="N-coins"><span data-loot-stat-economy aria-label="0 net N-coins">0</span></span></span>
                        <span class="nexus-loot-stat-line">Rarities obtained:
                            <span class="nexus-loot-rarity-count is-legendary" data-loot-stat-rarity="legendary" aria-label="0 legendaries" title="Legendary">0</span>;
                            <span class="nexus-loot-rarity-count is-epic" data-loot-stat-rarity="epic" aria-label="0 epics" title="Epic">0</span>;
                            <span class="nexus-loot-rarity-count is-rare" data-loot-stat-rarity="rare" aria-label="0 rares" title="Rare">0</span>;
                            <span class="nexus-loot-rarity-count is-uncommon" data-loot-stat-rarity="uncommon" aria-label="0 uncommons" title="Uncommon">0</span>
                        </span>
                    </div>
                    <button class="nexus-loot-summary-continue" type="button" aria-label="Skip crate reveal animations">Skip</button>
                </div>
            </div>`;
        doc.body.appendChild(crateScene);
        crateScene.querySelector('.nexus-loot-chest-button').addEventListener('click', requestCrateOpen);
        const chestImage = crateScene.querySelector('.nexus-loot-chest');
        chestImage.addEventListener('error', () => {
            if (chestImage.getAttribute('src') !== CHEST_ART.closed) chestImage.src = CHEST_ART.closed;
        });
        crateScene.querySelector('.nexus-loot-continue').addEventListener('click', handleCrateProceed);
        crateScene.querySelector('.nexus-loot-open-all').addEventListener('click', handleCrateOpenAll);
        crateScene.addEventListener('click', event => {
            if (event.target.closest && event.target.closest('button')) return;
            requestCrateOpen();
        });
        const summary = getSummaryUI(crateScene);
        if (summary && summary.button) summary.button.addEventListener('click', handleSummaryAction);
        if (summary && summary.list) {
            summary.list.addEventListener('wheel', cancelSummaryScroll, { passive: true });
            summary.list.addEventListener('touchstart', cancelSummaryScroll, { passive: true });
        }
        return crateScene;
    }

    function resetCrateScene() {
        const scene = buildCrateScene();
        global.clearTimeout(crateCloseTimer);
        crateCloseTimer = 0;
        global.clearTimeout(crateSummaryTimer);
        crateSummaryTimer = 0;
        global.clearTimeout(crateLandTimer);
        crateLandTimer = 0;
        global.clearTimeout(crateSummaryFailsafeTimer);
        crateSummaryFailsafeTimer = 0;
        global.clearTimeout(crateRevealTimer);
        crateRevealTimer = 0;
        global.clearTimeout(crateProceedTimer);
        crateProceedTimer = 0;
        cancelSummaryScroll();
        crateClosing = false;
        crateTransitioning = false;
        crateSummary = false;
        crateSummaryComplete = false;
        crateSummaryStarted = false;
        crateOpenRequested = false;
        crateDaily = false;
        crateSummaryRowCount = 0;
        cancelAnimations(scene);
        scene.classList.remove('is-token', 'is-leaving', 'is-open-all', 'is-summary', 'is-preparing');
        scene.removeAttribute('aria-hidden');
        scene.hidden = true;
        const glow = scene.querySelector('.nexus-loot-glow');
        glow.hidden = true;
        glow.className = 'nexus-loot-glow';
        glow.style.background = '';
        const chest = scene.querySelector('.nexus-loot-chest');
        chest.src = CHEST_ART.closed;
        chest.hidden = false;
        chest.style.transform = '';
        chest.style.opacity = '';
        chest.style.visibility = '';
        const chestButton = scene.querySelector('.nexus-loot-chest-button');
        chestButton.hidden = false;
        chestButton.style.transform = '';
        chestButton.style.opacity = '1';
        chestButton.style.visibility = 'visible';
        chestButton.disabled = false;
        chestButton.classList.remove('is-breathing');
        const dailyLabel = scene.querySelector('.nexus-loot-daily-label');
        if (dailyLabel) {
            dailyLabel.classList.remove('is-visible');
            dailyLabel.hidden = true;
        }
        const reward = scene.querySelector('.nexus-loot-reward');
        reward.hidden = true;
        reward.innerHTML = '';
        const proceed = scene.querySelector('.nexus-loot-continue');
        proceed.hidden = true;
        proceed.disabled = false;
        proceed.textContent = 'Continue';
        proceed.style.opacity = '';
        const proceedRow = scene.querySelector('.nexus-loot-proceed-row');
        proceedRow.hidden = true;
        const openAll = scene.querySelector('.nexus-loot-open-all');
        openAll.hidden = true;
        openAll.classList.remove('is-reserved');
        openAll.style.opacity = '';
        openAll.disabled = false;
        const summaryUI = getSummaryUI(scene);
        if (summaryUI) {
            summaryUI.summary.hidden = true;
            summaryUI.summary.style.transform = '';
            summaryUI.summary.style.removeProperty('--nexus-summary-row-h');
            summaryUI.summary.style.removeProperty('--nexus-summary-list-h');
            summaryUI.summary.classList.remove('is-scrollable');
            summaryUI.list.scrollTop = 0;
            summaryUI.list.replaceChildren();
            summaryUI.crates.textContent = '0';
            if (summaryUI.economy) {
                summaryUI.economy.textContent = '0';
                summaryUI.economy.setAttribute('aria-label', '0 net N-coins');
            }
            Object.keys(summaryUI.counts).forEach(key => {
                summaryUI.counts[key].textContent = '0';
            });
            summaryUI.button.textContent = 'Skip';
            summaryUI.button.disabled = false;
            summaryUI.button.setAttribute('aria-label', 'Skip crate reveal animations');
        }
        const stage = scene.querySelector('.nexus-loot-stage');
        stage.style.transform = '';
        stage.hidden = false;
        return scene;
    }

    function dropCrate(count, total, opened, daily) {
        const scene = resetCrateScene();
        crateDaily = daily === true;
        crateRemaining = Math.max(1, Math.floor(Number(count) || 1));
        crateTotal = Math.max(crateRemaining, Math.floor(Number(total) || crateRemaining));
        const rawOpened = Number(opened);
        crateOpened = Number.isFinite(rawOpened)
            ? Math.max(0, Math.min(crateTotal - crateRemaining, Math.floor(rawOpened)))
            : Math.max(0, crateTotal - crateRemaining);
        crateTransitioning = false;
        const generation = ++crateGeneration;
        crateLanded = false;
        crateOpening = false;
        crateRevealed = false;
        crateOpenRequested = false;
        crateDrop = null;
        const chest = scene.querySelector('.nexus-loot-chest');
        const chestButton = scene.querySelector('.nexus-loot-chest-button');
        const stage = scene.querySelector('.nexus-loot-stage');
        chest.src = CHEST_ART.closed;
        chest.hidden = false;
        chest.style.visibility = '';
        chestButton.style.opacity = '1';
        chestButton.style.transform = '';
        chestButton.style.visibility = 'visible';
        chestButton.hidden = false;
        stage.hidden = false;
        scene.hidden = false;
        scene.focus({ preventScroll: true });
        let fall = null;
        const land = () => {
            if (generation !== crateGeneration || crateLanded || crateClosing) return;
            global.clearTimeout(crateLandTimer);
            crateLandTimer = 0;
            if (fall) { try { fall.cancel(); } catch (_) {} }
            chestButton.style.transform = '';
            chestButton.style.opacity = '1';
            crateLanded = true;
            chestButton.classList.add('is-breathing');
            global.setTimeout(() => {
                if (generation === crateGeneration && crateLanded && !crateOpening && !crateClosing && !crateSummary && !crateRevealed) {
                    ensureCrateVisible(scene);
                }
            }, 80);
            try {
                stage.animate([
                    { transform: 'translate(0, 0)' },
                    { transform: 'translate(-5px, 3px)' },
                    { transform: 'translate(5px, -2px)' },
                    { transform: 'translate(-3px, 2px)' },
                    { transform: 'translate(3px, -1px)' },
                    { transform: 'translate(0, 0)' }
                ], { duration: 280, easing: 'linear' });
            } catch (_) {}
            if (crateOpenRequested) {
                crateOpenRequested = false;
                beginCrateOpen();
            }
            if (crateDaily && !crateOpening) showDailyLabel(scene);
        };
        try {
            fall = chestButton.animate([
                { transform: 'translateY(-120vh)' },
                { transform: 'translateY(0)' }
            ], { duration: 720, easing: 'linear', fill: 'both' });
        } catch (_) {
            land();
            return;
        }
        crateLandTimer = global.setTimeout(land, 820);
        fall.finished.then(land).catch(land);
        global.setTimeout(() => {
            if (generation === crateGeneration && !crateLanded && !crateClosing) land();
        }, 1200);
        global.setTimeout(() => {
            if (generation === crateGeneration && crateLanded && !crateOpening && !crateClosing && !crateSummary && !crateRevealed) {
                ensureCrateVisible(scene);
            }
        }, 1500);
    }

    function requestCrateOpen() {
        if (!crateScene || crateScene.hidden || crateClosing || crateTransitioning || crateSummary || crateRevealed || crateOpening) return;
        if (!crateLanded) {
            crateOpenRequested = true;
            return;
        }
        void beginCrateOpen();
    }

    async function beginCrateOpen() {
        if (!crateLanded || crateOpening || crateClosing || crateRevealed || crateSummary) return;
        const scene = crateScene;
        const generation = crateGeneration;
        if (crateDaily) hideDailyLabel(scene);
        const chestButton = scene.querySelector('.nexus-loot-chest-button');
        crateOpening = true;
        chestButton.disabled = true;
        const currentTransform = global.getComputedStyle(chestButton).transform;
        chestButton.classList.remove('is-breathing');
        const settle = chestButton.animate([
            { transform: currentTransform === 'none' ? 'scale(1, 1)' : currentTransform },
            { transform: 'scale(1, 1)' }
        ], { duration: 140, easing: 'ease-out', fill: 'forwards' });
        await waitAnimation(settle, 240);
        if (generation !== crateGeneration) return;
        settle.cancel();
        chestButton.style.transform = '';
        crateDrop = rollDrop();
        const squish = chestButton.animate([
            { transform: 'scale(1, 1)', offset: 0, easing: 'cubic-bezier(.25,.7,.5,1)' },
            { transform: 'scale(.95, .9)', offset: .28, easing: 'linear' },
            { transform: 'scale(.9, .75)', offset: 1 }
        ], { duration: 1000, easing: 'linear', fill: 'forwards' });
        waitAnimation(squish, 1120).then(() => {
            if (generation !== crateGeneration) return;
            void openCrateDrop(crateDrop, generation);
        });
    }

    async function openCrateDrop(drop, generation) {
        const scene = crateScene;
        const rarity = RARITIES[drop.rarity] || RARITIES.uncommon;
        const chestButton = scene.querySelector('.nexus-loot-chest-button');
        const chest = scene.querySelector('.nexus-loot-chest');
        const glow = scene.querySelector('.nexus-loot-glow');
        const squishedTransform = global.getComputedStyle(chestButton).transform;
        chestButton.getAnimations().forEach(animation => animation.cancel());
        chestButton.style.transform = '';
        chestButton.classList.remove('is-breathing');
        if (squishedTransform !== 'none') {
            const settleBack = playAnimation(chestButton, [
                { transform: squishedTransform },
                { transform: 'scale(1, 1)' }
            ], { duration: 120, easing: 'ease-out', fill: 'forwards' });
            await waitAnimation(settleBack, 220);
            if (generation !== crateGeneration) return;
            if (settleBack) settleBack.cancel();
            chestButton.style.transform = '';
        }
        const glowClass = drop.rarity === 'token' ? 'nexus-loot-glow is-token' : 'nexus-loot-glow';
        const glowBackground = drop.rarity === 'token'
            ? ''
            : `radial-gradient(circle, ${rarity.color} 0%, ${rarity.color} 48%, transparent 72%)`;
        const opened = await playChestOpen(chestButton, chest, glow, glowClass, glowBackground, generation);
        if (!opened) return;
        if (drop.rarity === 'token') {
            glow.hidden = true;
            scene.classList.add('is-token');
        } else {
            fadeGlowOut(glow, generation, 650);
        }
        revealCrateDrop(drop, generation);
    }

    // Edit nexus-loot-phrases.js to add or remove lines without touching this file.
    const FALLBACK_PHRASES = Object.freeze({
        taunt: ['The crate is laughing at you.', 'You call that a haul?', 'Try again, maybe with feeling.'],
        compliment: ['Now that is a proper haul.', 'The crate decided to be generous.', 'A fine addition to your collection.'],
        surprised: ['Wait, that actually happened?', 'The crate has outdone itself.', 'You might want to sit down for this one.'],
        token: "You finally found it. Bask in your glory; you've earned it."
    });
    let lastPhrase = '';

    function phraseFor(rarityKey) {
        const source = global.NexusLootPhrases && typeof global.NexusLootPhrases === 'object'
            ? global.NexusLootPhrases
            : null;
        if (rarityKey === 'token') {
            const tokenPhrase = source && typeof source.token === 'string' ? source.token.trim() : '';
            return tokenPhrase || FALLBACK_PHRASES.token;
        }
        const category = rarityKey === 'epic' ? 'compliment' : (rarityKey === 'legendary' ? 'surprised' : 'taunt');
        const external = source && Array.isArray(source[category]) ? source[category].filter(item => typeof item === 'string' && item.trim()) : [];
        const list = external.length ? external : FALLBACK_PHRASES[category];
        if (!list.length) return '';
        let index = Math.floor(Math.random() * list.length);
        if (list.length > 1 && list[index] === lastPhrase) index = (index + 1) % list.length;
        lastPhrase = list[index];
        return lastPhrase;
    }

    function rewardMarkup(drop, rarity) {
        if (drop.type === 'token') {
            return `
                <img class="nexus-loot-reward-image is-token" src="Assets/nexus token.png?v=2" alt="N-Token">
                <div class="nexus-loot-reward-name">N-Token</div>
                <div class="nexus-loot-reward-note">${phraseFor('token')}</div>`;
        }
        if (drop.type === 'coins') {
            const coinImage = COIN_IMAGES[rarity.key] || COIN_IMAGES.uncommon;
            return `
                <img class="nexus-loot-reward-image" src="${coinImage}" alt="${rarity.label} N-coins">
                <div class="nexus-loot-reward-name">+${formatNumber(drop.amount)} N-coins</div>
                <div class="nexus-loot-reward-note">${phraseFor(rarity.key)}</div>`;
        }
        const image = drop.item && drop.item.image ? drop.item.image : 'Assets/closed.png?v=2';
        return `
            <img class="nexus-loot-reward-image" src="${image}" alt="${String(drop.name || 'Loot')}">
            <div class="nexus-loot-reward-name">${String(drop.name || 'Loot')}</div>
            <div class="nexus-loot-reward-note">${phraseFor(rarity.key)}</div>`;
    }

    function revealCrateDrop(drop, generation) {
        if (generation !== crateGeneration) return;
        const scene = crateScene;
        const rarity = RARITIES[drop.rarity] || RARITIES.uncommon;
        grantDrop(drop);
        const wasDaily = crateDaily;
        if (wasDaily) {
            markDailyCrateOpened();
            crateDaily = false;
        }
        // Each chest is consumed the moment its reward is granted. The marker
        // keeps only the chests that are still unopened, so a reload resumes
        // exactly the rest of a multi-crate purchase.
        crateRemaining = Math.max(0, crateRemaining - 1);
        crateOpened = Math.min(crateTotal, crateOpened + 1);
        if (!wasDaily) {
            if (crateRemaining > 0) {
                writeJSON(KEYS.crate, {
                    count: crateRemaining,
                    total: crateTotal,
                    opened: crateOpened,
                    at: Date.now()
                });
            } else { try { storage.removeItem(KEYS.crate); } catch (_) {} }
        }
        crateRevealed = true;
        const chestButton = scene.querySelector('.nexus-loot-chest-button');
        const reward = scene.querySelector('.nexus-loot-reward');
        const proceed = scene.querySelector('.nexus-loot-continue');
        const proceedRow = scene.querySelector('.nexus-loot-proceed-row');
        const openAll = scene.querySelector('.nexus-loot-open-all');
        chestButton.animate([
            { transform: 'translateY(0)', opacity: 1 },
            { transform: 'translateY(58vh)', opacity: 0 }
        ], { duration: 620, easing: 'cubic-bezier(.4,0,.8,.4)', fill: 'forwards' });

        const hasNext = crateRemaining > 0;
        const countText = `${crateOpened}/${crateTotal}`;
        // Wait 300ms after the chest finishes opening before the reward starts
        // fading in, then leave the proceed button a moment behind it.
        crateRevealTimer = global.setTimeout(() => {
            crateRevealTimer = 0;
            if (generation !== crateGeneration) return;
            reward.innerHTML = rewardMarkup(drop, rarity);
            reward.hidden = false;
            reward.animate([
                { transform: 'translate(-50%, -50%) translateY(38px) scale(.55)', opacity: 0 },
                { transform: 'translate(-50%, -50%) translateY(-92px) scale(1)', opacity: 1 }
            ], { duration: 700, easing: 'cubic-bezier(.16,.84,.3,1)', fill: 'forwards' });
            proceed.textContent = hasNext
                ? `Next (${countText})`
                : (crateTotal > 1 ? `Continue (${countText})` : 'Continue');
            const showOpenAll = crateRemaining > 1;
            openAll.hidden = !showOpenAll;
            openAll.classList.toggle('is-reserved', !showOpenAll && crateTotal > 2);
            openAll.style.opacity = showOpenAll ? '0' : '';
            if (showOpenAll) openAll.disabled = true;
            crateProceedTimer = global.setTimeout(() => {
                crateProceedTimer = 0;
                if (generation !== crateGeneration) return;
                proceedRow.hidden = false;
                proceed.hidden = false;
                const fadeOptions = { duration: 240, easing: 'ease-out', fill: 'forwards' };
                playAnimation(proceed, [{ opacity: 0 }, { opacity: 1 }], fadeOptions);
                if (showOpenAll) {
                    openAll.disabled = false;
                    if (!playAnimation(openAll, [{ opacity: 0 }, { opacity: 1 }], fadeOptions)) {
                        openAll.style.opacity = '1';
                    }
                }
                proceed.focus({ preventScroll: true });
            }, 780);
        }, 300);
    }

    function buildSummaryRow(drop) {
        const rarity = RARITIES[drop.rarity] || RARITIES.uncommon;
        const row = doc.createElement('div');
        row.className = 'nexus-loot-summary-row';
        row.setAttribute('role', 'listitem');
        row.dataset.rarity = rarity.key;
        row.dataset.coins = String(dropCoinValue(drop));
        let imageSrc = CHEST_ART.closed;
        let label = String(drop.name || 'Loot');
        let alt = label;
        if (drop.type === 'token') {
            imageSrc = 'Assets/nexus token.png?v=2';
            label = 'N-Token';
            alt = 'N-Token';
            row.classList.add('is-token');
        } else if (drop.type === 'coins') {
            imageSrc = COIN_IMAGES[rarity.key] || COIN_IMAGES.uncommon;
            label = `+${formatNumber(drop.amount)} N-coins`;
            alt = `${rarity.label} N-coins`;
            row.style.backgroundColor = rarity.color;
        } else {
            imageSrc = drop.item && drop.item.image ? drop.item.image : imageSrc;
            row.style.backgroundColor = rarity.color;
        }
        if (drop.rarity !== 'token') {
            row.style.color = rarity.key === 'uncommon' || rarity.key === 'legendary' ? '#10131a' : '#ffffff';
        }
        const image = doc.createElement('img');
        image.src = imageSrc;
        image.alt = alt;
        image.draggable = false;
        const name = doc.createElement('span');
        name.className = 'nexus-loot-summary-name';
        name.textContent = label;
        const phrase = doc.createElement('span');
        phrase.className = 'nexus-loot-summary-phrase';
        phrase.textContent = phraseFor(rarity.key);
        phrase.title = phrase.textContent;
        row.append(image, name, phrase);
        row.setAttribute('aria-label', `${label}, ${rarity.label}: ${phrase.textContent}`);
        return row;
    }

    function dropCoinValue(drop) {
        if (!drop || (drop.type !== 'coins' && drop.type !== 'token')) return 0;
        return Math.max(0, Math.floor(Number(drop.amount) || 0));
    }

    function summaryEconomy(rows) {
        let total = -CRATE_COST * rows.length;
        rows.forEach(row => { total += Number(row.dataset.coins) || 0; });
        return total;
    }

    function shakeSummaryScene(scene, generation) {
        if (generation !== crateGeneration || !crateSummary || crateSummaryRowCount > SUMMARY_VISIBLE_ROWS + 1) return;
        const ui = getSummaryUI(scene);
        const summary = ui && ui.summary;
        if (!summary) return;
        try {
            summary.animate([
                { transform: 'translate(0, 0)' },
                { transform: 'translate(-4px, 2px)' },
                { transform: 'translate(4px, -2px)' },
                { transform: 'translate(0, 0)' }
            ], { duration: 180, easing: 'linear' });
        } catch (_) {}
    }

    function summaryRarityCounts(rows) {
        const counts = { legendary: 0, epic: 0, rare: 0, uncommon: 0 };
        rows.forEach(row => {
            const rarity = row.dataset.rarity;
            if (Object.prototype.hasOwnProperty.call(counts, rarity)) counts[rarity] += 1;
        });
        return counts;
    }

    function updateSummaryStats(ui, crates, counts, economy) {
        if (!ui) return;
        ui.crates.textContent = String(crates);
        if (ui.economy) {
            const net = Math.trunc(Number(economy) || 0);
            ui.economy.textContent = formatSignedCoins(net);
            ui.economy.setAttribute('aria-label', `${net < 0 ? 'minus ' : net > 0 ? 'plus ' : ''}${formatNumber(Math.abs(net))} net N-coins`);
        }
        Object.keys(counts).forEach(key => {
            const node = ui.counts[key];
            if (!node) return;
            node.textContent = String(counts[key]);
            node.setAttribute('aria-label', `${counts[key]} ${RARITIES[key].label}`);
        });
    }

    function completeOpenAllSummary(scene, generation) {
        if (generation !== crateGeneration || !crateSummary || crateSummaryComplete) return;
        crateSummaryTimer = 0;
        crateSummaryComplete = true;
        crateTransitioning = false;
        const ui = getSummaryUI(scene);
        if (!ui || !ui.button) return;
        const rows = Array.from(ui.list.children);
        rows.forEach(row => {
            cancelAnimations(row);
            row.classList.remove('is-revealing');
            row.classList.add('is-revealed');
        });
        updateSummaryStats(ui, rows.length, summaryRarityCounts(rows), summaryEconomy(rows));
        ui.button.textContent = 'Continue';
        ui.button.disabled = false;
        ui.button.setAttribute('aria-label', 'Continue from crate rewards');
        ui.button.focus({ preventScroll: true });
    }

    function skipOpenAllSummary(scene, generation) {
        if (generation !== crateGeneration || !crateSummary || !crateScene || crateScene.hidden) return;
        global.clearTimeout(crateSummaryTimer);
        crateSummaryTimer = 0;
        const ui = getSummaryUI(scene);
        if (!ui) return;
        const rows = Array.from(ui.list.children);
        cancelSummaryScroll();
        cancelAnimations(ui.summary);
        rows.forEach(row => {
            cancelAnimations(row);
            row.classList.remove('is-revealing');
            row.classList.add('is-revealed');
        });
        updateSummaryStats(ui, rows.length, summaryRarityCounts(rows), summaryEconomy(rows));
        ui.list.scrollTop = ui.list.scrollHeight;
        completeOpenAllSummary(scene, generation);
    }

    function handleSummaryAction() {
        if (!crateScene || crateScene.hidden || !crateSummary) return;
        if (!crateSummaryComplete) {
            skipOpenAllSummary(crateScene, crateGeneration);
            return;
        }
        closeCrateScene();
    }

    function runSummaryRows(scene, rows, generation) {
        if (!rows.length) {
            completeOpenAllSummary(scene, generation);
            return;
        }
        let index = 0;
        const counts = { legendary: 0, epic: 0, rare: 0, uncommon: 0 };
        let economy = -CRATE_COST * rows.length;
        const ui = getSummaryUI(scene);
        const revealNext = () => {
            crateSummaryTimer = 0;
            if (generation !== crateGeneration || !crateSummary || crateSummaryComplete) return;
            if (index >= rows.length) {
                completeOpenAllSummary(scene, generation);
                return;
            }
            const row = rows[index];
            row.classList.add('is-revealing');
            const animation = playAnimation(row, [
                { transform: 'translateX(-100%)', opacity: 0 },
                { transform: 'translateX(0)', opacity: 1 }
            ], { duration: 500, easing: 'linear', fill: 'forwards' });
            if (animation) {
                animation.finished.then(() => {
                    row.classList.add('is-revealed');
                    row.classList.remove('is-revealing');
                    animation.cancel();
                }).catch(() => {});
            } else {
                row.classList.remove('is-revealing');
                row.classList.add('is-revealed');
            }
            scrollSummaryRowIntoView(ui, row);
            const rarity = row.dataset.rarity;
            if (Object.prototype.hasOwnProperty.call(counts, rarity)) counts[rarity] += 1;
            economy += Number(row.dataset.coins) || 0;
            updateSummaryStats(ui, index + 1, counts, economy);
            shakeSummaryScene(scene, generation);
            index += 1;
            if (index >= rows.length) {
                crateSummaryTimer = global.setTimeout(() => {
                    completeOpenAllSummary(scene, generation);
                }, 540);
            } else {
                crateSummaryTimer = global.setTimeout(revealNext, SUMMARY_ROW_STEP_MS);
            }
        };
        revealNext();
    }

    function setSummaryRowHeight(summary, rowCount) {
        if (!summary) return;
        const viewportHeight = global.innerHeight || (doc.documentElement && doc.documentElement.clientHeight) || 800;
        const totalRows = Math.max(1, Math.floor(Number(rowCount) || 1));
        const rewardRows = Math.max(0, totalRows - 1);
        const visibleRows = Math.min(rewardRows, SUMMARY_VISIBLE_ROWS);
        const visibleSlots = Math.min(totalRows, SUMMARY_VISIBLE_ROWS + 1);
        const rowHeight = viewportHeight / Math.max(1, visibleSlots);
        summary.style.setProperty('--nexus-summary-row-h', `${rowHeight}px`);
        summary.style.setProperty('--nexus-summary-list-h', `${rowHeight * visibleRows}px`);
        summary.classList.toggle('is-scrollable', rewardRows > SUMMARY_VISIBLE_ROWS);
    }

    function fitSummaryPhrases(ui) {
        if (!ui || !ui.list) return;
        Array.from(ui.list.children).forEach(row => {
            const phrase = row.querySelector('.nexus-loot-summary-phrase');
            if (!phrase) return;
            phrase.style.fontSize = '';
            if (!phrase.clientWidth) return;
            for (let attempt = 0; attempt < 4; attempt += 1) {
                if (phrase.scrollWidth <= phrase.clientWidth + 1) break;
                const current = parseFloat(global.getComputedStyle(phrase).fontSize) || 12;
                const next = Math.max(7, Math.floor((current * phrase.clientWidth / phrase.scrollWidth) * 100) / 100);
                if (next >= current) break;
                phrase.style.fontSize = `${next}px`;
            }
        });
    }

    function cancelSummaryScroll() {
        if (summaryScrollFrame) global.cancelAnimationFrame(summaryScrollFrame);
        summaryScrollFrame = 0;
    }

    function animateSummaryScroll(list, target) {
        if (!list) return;
        cancelSummaryScroll();
        const maxTop = Math.max(0, list.scrollHeight - list.clientHeight);
        const endTop = Math.max(0, Math.min(maxTop, target));
        const startTop = list.scrollTop;
        if (Math.abs(endTop - startTop) < 1) return;
        const reduceMotion = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduceMotion || typeof global.requestAnimationFrame !== 'function') {
            list.scrollTop = endTop;
            return;
        }
        const startTime = global.performance.now();
        const step = now => {
            const progress = Math.min(1, (now - startTime) / SUMMARY_SCROLL_MS);
            list.scrollTop = startTop + (endTop - startTop) * progress;
            summaryScrollFrame = progress < 1 ? global.requestAnimationFrame(step) : 0;
        };
        summaryScrollFrame = global.requestAnimationFrame(step);
    }

    function scrollSummaryRowIntoView(ui, row) {
        if (!ui || !row || crateSummaryRowCount <= SUMMARY_VISIBLE_ROWS + 1) return;
        const list = ui.list;
        const rowIndex = Array.prototype.indexOf.call(list.children, row);
        if (rowIndex < SUMMARY_VISIBLE_ROWS) return;
        // Once the first nine are laid out, every new row is pulled up into the
        // fifth visible slot. That keeps four earlier rows in view above it;
        // the lower half fills in as the remaining rows arrive. Clamping at the
        // end naturally lets the last rows settle into the bottom of the list.
        const target = row.offsetTop - row.offsetHeight * 4;
        animateSummaryScroll(list, target);
    }

    function startSummaryRows(scene, generation) {
        if (generation !== crateGeneration || !crateSummary || crateSummaryStarted) return;
        crateSummaryStarted = true;
        global.clearTimeout(crateSummaryFailsafeTimer);
        crateSummaryFailsafeTimer = 0;
        const ui = getSummaryUI(scene);
        if (!ui) return;
        const stage = scene.querySelector('.nexus-loot-stage');
        if (stage) stage.hidden = true;
        const glow = scene.querySelector('.nexus-loot-glow');
        if (glow) glow.hidden = true;
        ui.summary.hidden = false;
        cancelSummaryScroll();
        ui.list.scrollTop = 0;
        fitSummaryPhrases(ui);
        ui.button.textContent = 'Skip';
        ui.button.disabled = false;
        ui.button.setAttribute('aria-label', 'Skip crate reveal animations');
        ui.button.focus({ preventScroll: true });
        runSummaryRows(scene, Array.from(ui.list.children), generation);
    }

    function scheduleSummaryFailsafe(scene, generation) {
        global.clearTimeout(crateSummaryFailsafeTimer);
        crateSummaryFailsafeTimer = global.setTimeout(() => {
            crateSummaryFailsafeTimer = 0;
            if (generation !== crateGeneration || !crateSummary || crateSummaryStarted) return;
            startSummaryRows(scene, generation);
        }, 2400);
    }

    async function runOpenAllSummary(scene, generation) {
        const chest = scene.querySelector('.nexus-loot-chest');
        const chestButton = scene.querySelector('.nexus-loot-chest-button');
        const glow = scene.querySelector('.nexus-loot-glow');
        chest.src = CHEST_ART.closed;
        chestButton.style.opacity = '1';
        chestButton.classList.remove('is-breathing');
        chestButton.disabled = true;
        const enter = playAnimation(chestButton, [
            { transform: 'translateY(16vh) scale(.9)', opacity: 1 },
            { transform: 'translateY(0) scale(1)', opacity: 1 }
        ], { duration: 240, easing: 'linear', fill: 'forwards' });
        await waitAnimation(enter, 340);
        if (generation !== crateGeneration || !crateSummary || crateSummaryStarted) return;
        if (enter) enter.cancel();
        chestButton.style.transform = '';
        chestButton.style.opacity = '1';
        const opened = await playChestOpen(
            chestButton,
            chest,
            glow,
            'nexus-loot-glow is-open-all',
            'radial-gradient(circle, #d3d3da 0%, #8d8d99 48%, transparent 72%)',
            generation
        );
        if (!opened || generation !== crateGeneration || !crateSummary || crateSummaryStarted) return;
        // Keep the fully-open crate solid while the gray fill is at full opacity.
        await new Promise(resolve => global.setTimeout(resolve, 180));
        if (generation !== crateGeneration || !crateSummary || crateSummaryStarted) return;
        const glowFade = playAnimation(glow, [{ opacity: 1 }, { opacity: 0 }], {
            duration: 420, easing: 'ease-out', fill: 'forwards'
        });
        await waitAnimation(glowFade, 480);
        if (generation !== crateGeneration || !crateSummary || crateSummaryStarted) return;
        glow.hidden = true;
        chestButton.style.opacity = '1';
        startSummaryRows(scene, generation);
    }

    function startOpenAllSummary(drops, total, opened, fresh) {
        if (!Array.isArray(drops) || !drops.length) return;
        const scene = fresh ? resetCrateScene() : crateScene;
        if (!scene) return;
        if (fresh) {
            scene.hidden = false;
            scene.focus({ preventScroll: true });
        }
        const generation = ++crateGeneration;
        global.clearTimeout(crateSummaryTimer);
        crateSummaryTimer = 0;
        global.clearTimeout(crateLandTimer);
        crateLandTimer = 0;
        global.clearTimeout(crateSummaryFailsafeTimer);
        crateSummaryFailsafeTimer = 0;
        global.clearTimeout(crateRevealTimer);
        crateRevealTimer = 0;
        global.clearTimeout(crateProceedTimer);
        crateProceedTimer = 0;
        cancelAnimations(scene);
        crateSummary = true;
        crateSummaryComplete = false;
        crateSummaryStarted = false;
        crateTransitioning = true;
        crateDaily = false;
        crateOpenRequested = false;
        crateClosing = false;
        crateLanded = false;
        crateOpening = false;
        crateRevealed = true;
        crateDrop = null;
        crateRemaining = 0;
        crateTotal = Math.max(drops.length, Math.floor(Number(total) || 0));
        const rawOpened = Number(opened);
        crateOpened = Number.isFinite(rawOpened)
            ? Math.max(0, Math.min(crateTotal, Math.floor(rawOpened)))
            : crateTotal;
        crateTotal = Math.max(crateTotal, crateOpened + drops.length);
        crateOpened = crateTotal;

        scene.classList.remove('is-token', 'is-leaving', 'is-summary');
        scene.classList.add('is-open-all', 'is-summary');
        const stage = scene.querySelector('.nexus-loot-stage');
        stage.style.transform = '';
        const reward = scene.querySelector('.nexus-loot-reward');
        reward.hidden = true;
        reward.innerHTML = '';
        const proceedRow = scene.querySelector('.nexus-loot-proceed-row');
        proceedRow.hidden = true;
        const proceed = scene.querySelector('.nexus-loot-continue');
        proceed.hidden = true;
        proceed.disabled = false;
        proceed.textContent = 'Continue';
        proceed.style.opacity = '';
        const openAll = scene.querySelector('.nexus-loot-open-all');
        openAll.hidden = true;
        openAll.classList.remove('is-reserved');
        openAll.style.opacity = '';
        openAll.disabled = false;
        const ui = getSummaryUI(scene);
        if (!ui) return;
        ui.summary.hidden = true;
        ui.summary.style.transform = '';
        cancelSummaryScroll();
        ui.list.scrollTop = 0;
        ui.list.replaceChildren();
        const fragment = doc.createDocumentFragment();
        const rows = drops.map(drop => {
            const row = buildSummaryRow(drop);
            fragment.appendChild(row);
            return row;
        });
        ui.list.appendChild(fragment);
        crateSummaryRowCount = rows.length + 1;
        setSummaryRowHeight(ui.summary, crateSummaryRowCount);
        updateSummaryStats(ui, 0, EMPTY_RARITY_COUNTS, -CRATE_COST * rows.length);
        ui.button.textContent = 'Skip';
        ui.button.disabled = false;
        ui.button.setAttribute('aria-label', 'Skip crate reveal animations');
        const chest = scene.querySelector('.nexus-loot-chest');
        chest.src = CHEST_ART.closed;
        const chestButton = scene.querySelector('.nexus-loot-chest-button');
        chestButton.style.transform = '';
        chestButton.style.opacity = '1';
        chestButton.disabled = true;
        chestButton.classList.remove('is-breathing');
        const glow = scene.querySelector('.nexus-loot-glow');
        glow.hidden = true;
        glow.className = 'nexus-loot-glow is-open-all';
        glow.style.background = '';
        scheduleSummaryFailsafe(scene, generation);
        void runOpenAllSummary(scene, generation);
    }

    function handleCrateOpenAll() {
        if (!crateScene || crateScene.hidden || crateClosing || crateTransitioning || crateSummary) return;
        if (crateRemaining <= 1) return;
        const drops = [];
        const remaining = crateRemaining;
        const total = crateTotal;
        const opened = crateOpened;
        for (let i = 0; i < remaining; i += 1) {
            const drop = rollDrop();
            grantDrop(drop);
            drops.push(drop);
        }
        crateRemaining = 0;
        crateOpened = total;
        try { storage.removeItem(KEYS.crate); } catch (_) {}
        startOpenAllSummary(drops, total, opened, false);
    }

    function handleCrateProceed() {
        if (!crateScene || crateScene.hidden || crateClosing || crateTransitioning) return;
        if (crateRemaining > 0) {
            void contractIntoCrateScene();
            return;
        }
        closeCrateScene();
    }

    async function contractIntoCrateScene() {
        if (!crateScene || crateScene.hidden || crateClosing || crateTransitioning || crateRemaining <= 0) return;
        const scene = crateScene;
        const generation = crateGeneration;
        const reward = scene.querySelector('.nexus-loot-reward');
        const proceed = scene.querySelector('.nexus-loot-continue');
        const proceedRow = scene.querySelector('.nexus-loot-proceed-row');
        const openAll = scene.querySelector('.nexus-loot-open-all');
        crateTransitioning = true;
        if (proceed) proceed.disabled = true;
        if (openAll) openAll.disabled = true;
        const rewardFade = playAnimation(reward, [{ opacity: 1 }, { opacity: 0 }], {
            duration: 280, easing: 'ease-in', fill: 'forwards'
        });
        playAnimation(proceedRow, [{ opacity: 1 }, { opacity: 0 }], {
            duration: 220, easing: 'ease-in', fill: 'forwards'
        });
        await waitAnimation(rewardFade, 340);
        if (generation !== crateGeneration || crateClosing) return;
        crateTransitioning = false;
        dropCrate(crateRemaining, crateTotal, crateOpened);
    }

    function closeCrateScene() {
        if (!crateScene || crateScene.hidden || crateClosing) return;
        crateClosing = true;
        crateTransitioning = false;
        crateSummary = false;
        crateSummaryComplete = false;
        crateSummaryStarted = false;
        crateOpenRequested = false;
        crateDaily = false;
        crateGeneration += 1;
        crateLanded = false;
        crateOpening = false;
        crateRevealed = false;
        const scene = crateScene;
        const chestButton = scene.querySelector('.nexus-loot-chest-button');
        const proceed = scene.querySelector('.nexus-loot-continue');
        const proceedRow = scene.querySelector('.nexus-loot-proceed-row');
        const openAll = scene.querySelector('.nexus-loot-open-all');
        const summary = scene.querySelector('.nexus-loot-summary');
        const dailyLabel = scene.querySelector('.nexus-loot-daily-label');
        global.clearTimeout(crateSummaryTimer);
        crateSummaryTimer = 0;
        global.clearTimeout(crateLandTimer);
        crateLandTimer = 0;
        global.clearTimeout(crateSummaryFailsafeTimer);
        crateSummaryFailsafeTimer = 0;
        global.clearTimeout(crateRevealTimer);
        crateRevealTimer = 0;
        global.clearTimeout(crateProceedTimer);
        crateProceedTimer = 0;
        cancelSummaryScroll();
        if (chestButton) chestButton.disabled = true;
        if (proceed) proceed.disabled = true;
        if (proceedRow) proceedRow.hidden = true;
        if (openAll) openAll.disabled = true;
        if (openAll) openAll.style.opacity = '';
        if (summary) summary.hidden = true;
        if (dailyLabel) {
            dailyLabel.classList.remove('is-visible');
            dailyLabel.hidden = true;
        }
        scene.classList.remove('is-summary');
        scene.classList.add('is-leaving');
        global.clearTimeout(crateCloseTimer);
        crateCloseTimer = global.setTimeout(() => {
            if (!crateScene) return;
            crateScene.hidden = true;
            crateScene.classList.remove('is-leaving');
            crateScene.classList.remove('is-open-all');
            crateScene.style.opacity = '';
            cancelAnimations(crateScene);
            if (crateSummaryUI) {
                crateSummaryUI.summary.style.removeProperty('--nexus-summary-row-h');
                crateSummaryUI.summary.style.removeProperty('--nexus-summary-list-h');
                crateSummaryUI.summary.classList.remove('is-scrollable');
                crateSummaryUI.list.scrollTop = 0;
                crateSummaryUI.list.replaceChildren();
            }
            crateSummaryRowCount = 0;
            crateClosing = false;
        }, 380);
    }

    doc.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (crateScene && !crateScene.hidden) {
            // Do not hide paid, unopened chests behind a reload; the Next button
            // is the only exit until the queue reaches the final reward.
            if (crateRevealed && crateRemaining === 0) closeCrateScene();
            return;
        }
        if (cratesOverlay && !cratesOverlay.hidden) closeCrates(true);
    });

    // ── Cheat menu (legolooper + active rainbow only) ─────────────────
    let cheatMenu = null;

    function cheatsAllowed() {
        const profile = global.NexusProfile && global.NexusProfile.get();
        return !!profile &&
            profile.username.toLowerCase() === 'legolooper' &&
            !!global.NexusProfile.isRainbowActive();
    }

    function syncCheatControls() {
        if (!cheatMenu) return;
        const pending = getPending();
        const select = cheatMenu.querySelector('.nexus-cheat-rarity');
        if (select) select.value = pending.rarity || 'none';
    }

    function buildCheatMenu() {
        if (cheatMenu) return cheatMenu;
        cheatMenu = doc.createElement('div');
        cheatMenu.id = 'nexus-cheat-menu';
        cheatMenu.className = 'nexus-cheat-menu';
        cheatMenu.hidden = true;
        cheatMenu.innerHTML = `
            <div class="nexus-cheat-panel" role="dialog" aria-modal="true" aria-label="Cheat Menu">
                <button type="button" class="nexus-cheat-button" data-cheat="coins">Give Coins</button>
                <span class="nexus-cheat-separator" aria-hidden="true"></span>
                <button type="button" class="nexus-cheat-button" data-cheat="token">Get Token</button>
                <span class="nexus-cheat-separator" aria-hidden="true"></span>
                <label class="nexus-cheat-rarity-wrap">Rarity Next
                    <select class="nexus-cheat-rarity" aria-label="Force the next crate rarity">
                        <option value="none">None</option>
                        <option value="uncommon">Uncommon</option>
                        <option value="rare">Rare</option>
                        <option value="epic">Epic</option>
                        <option value="legendary">Legendary</option>
                        <option value="token">Token</option>
                    </select>
                </label>
            </div>`;
        doc.body.appendChild(cheatMenu);
        cheatMenu.addEventListener('click', event => {
            if (event.target === cheatMenu) closeCheatMenu();
        });
        cheatMenu.querySelector('[data-cheat="coins"]').addEventListener('click', () => addCoins(500, 'cheat'));
        cheatMenu.querySelector('[data-cheat="token"]').addEventListener('click', () => setPending({ token: true }));
        cheatMenu.querySelector('.nexus-cheat-rarity').addEventListener('change', event => {
            const value = event.target.value;
            setPending({ rarity: value === 'none' ? 'none' : value });
        });
        return cheatMenu;
    }

    function openCheatMenu() {
        if (!cheatsAllowed()) return;
        const menu = buildCheatMenu();
        syncCheatControls();
        menu.hidden = false;
        menu.classList.add('is-open');
        menu.querySelector('.nexus-cheat-button').focus({ preventScroll: true });
    }

    function closeCheatMenu() {
        if (!cheatMenu) return;
        cheatMenu.hidden = true;
        cheatMenu.classList.remove('is-open');
    }

    doc.addEventListener('keydown', event => {
        if (event.key === 'Escape' && cheatMenu && !cheatMenu.hidden) closeCheatMenu();
    });

    function toggleCheatMenu() {
        if (cheatMenu && !cheatMenu.hidden) closeCheatMenu();
        else openCheatMenu();
    }

    doc.addEventListener('keydown', event => {
        if (!event.shiftKey || event.key !== 'F1') return;
        if (!cheatsAllowed()) return;
        event.preventDefault();
        toggleCheatMenu();
    }, true);

    global.addEventListener('nexus-legolooper-rainbow-change', () => {
        if (!cheatsAllowed()) closeCheatMenu();
    });

    // ── Cross-tab + tutorial hooks ────────────────────────────────────
    global.addEventListener('storage', event => {
        if (!event.key) return;
        if (event.key === KEYS.wallet) {
            const next = readStoredWallet();
            if (next) {
                wallet = next;
                emit('nexus-ncoins-change', { balance: next.balance, delta: 0, source: 'sync' });
            }
        } else if (event.key === KEYS.background || event.key === KEYS.customBackground) {
            applyBackground();
        } else if (event.key === KEYS.token) {
            emit('nexus-ntoken-change', { hasToken: hasToken() });
        }
    });

    global.addEventListener('nexus-tutorial-complete', () => {
        const profile = global.NexusProfile && global.NexusProfile.get();
        const profileId = profile && profile.id ? profile.id : 'guest';
        let awarded = '';
        try { awarded = storage.getItem(KEYS.tutorialAward) || ''; } catch (_) {}
        if (awarded === profileId) return;
        try { storage.setItem(KEYS.tutorialAward, profileId); } catch (_) {}
        addCoins(1000, 'tutorial');
        scheduleDailyDrop(900);
    });

    global.addEventListener('nexus-welcome-complete', () => scheduleDailyDrop(800));
    doc.addEventListener('visibilitychange', () => {
        if (!doc.hidden) scheduleDailyDrop(700);
    });
    global.addEventListener('focus', () => scheduleDailyDrop(700));

    global.addEventListener('nexus-ncoins-change', () => {
        updateCratesBalance();
        if (cratesOverlay && !cratesOverlay.hidden && !cratesBuying) updateCrateOrderUI();
    });

    let crateArtPreloaded = false;
    function preloadCrateArt() {
        // The open chest and token art swap in mid-animation; decode them ahead
        // of time so the frame change never waits on the network. Crates only
        // exist on Home, so chat and settings never pay for this art.
        if (!global.Image || !doc.body || !doc.body.classList.contains('home-screen')) return;
        if (crateArtPreloaded) return;
        crateArtPreloaded = true;
        ['Assets/closed.png?v=2', 'Assets/open.png?v=2', 'Assets/nexus token.png?v=2', 'Assets/n-coin.png?v=2', 'Assets/Rare.png?v=2', 'Assets/Epic.png?v=2', 'Assets/Legendary.png?v=2'].forEach(src => {
            const image = new global.Image();
            image.decoding = 'async';
            image.src = src;
        });
    }

    function isWelcomeComplete() {
        try {
            if (storage.getItem('tb_welcome_v2_complete') !== 'true') return false;
            const overlay = doc.getElementById('nexus-welcome-overlay');
            return !overlay || global.getComputedStyle(overlay).display === 'none';
        } catch (_) { return false; }
    }

    function tutorialInProgress() {
        try {
            const step = storage.getItem('tb_tutorial_step');
            if (!step) return false;
            if (step === 'home_welcome') return false;
            if (storage.getItem('tb_tutorial_played') === 'true' || storage.getItem('tb_tutorial_skipped') === 'true') return false;
            return true;
        } catch (_) { return false; }
    }

    function tutorialOverlayVisible() {
        const overlay = doc.getElementById('tutorial-overlay');
        if (!overlay) return false;
        const style = global.getComputedStyle(overlay);
        return style.display !== 'none' && style.visibility !== 'hidden';
    }

    function scheduleDailyDrop(delay) {
        global.clearTimeout(dailyDropTimer);
        dailyDropTimer = global.setTimeout(attemptDailyDrop, Math.max(0, Number(delay) || 0));
    }

    function attemptDailyDrop() {
        dailyDropTimer = 0;
        if (!doc.body || !doc.body.classList.contains('home-screen')) return;
        if (!isWelcomeComplete() || dailyCrateOpened()) return;
        if (tutorialInProgress() || tutorialOverlayVisible()) {
            scheduleDailyDrop(1600);
            return;
        }
        if (doc.hidden || crateDaily) return;
        if (cratesOverlay && !cratesOverlay.hidden) {
            scheduleDailyDrop(1600);
            return;
        }
        if (crateScene && !crateScene.hidden) {
            scheduleDailyDrop(1600);
            return;
        }
        if (crateLaunchTimer) {
            scheduleDailyDrop(1600);
            return;
        }
        if (readJSON(KEYS.crate, null)) {
            scheduleDailyDrop(1600);
            return;
        }
        dropCrate(1, 1, 0, true);
    }

    function scheduleDailyMidnightCheck() {
        global.clearTimeout(dailyMidnightTimer);
        const now = new Date();
        const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
        dailyMidnightTimer = global.setTimeout(() => {
            scheduleDailyDrop(700);
            scheduleDailyMidnightCheck();
        }, Math.max(1000, next.getTime() - now.getTime()));
    }

    function init() {
        ensureWallet();
        applyBackground();
        startOnlineClock();
        if (global.requestIdleCallback) global.requestIdleCallback(preloadCrateArt, { timeout: 2500 });
        else global.setTimeout(preloadCrateArt, 1200);
        const pendingCrate = readJSON(KEYS.crate, null);
        const welcomeDone = (() => { try { return storage.getItem('tb_welcome_v2_complete') === 'true'; } catch (_) { return false; } })();
        if (pendingCrate && doc.body && doc.body.classList.contains('home-screen') && welcomeDone) {
            const resumeCount = Math.max(1, Math.floor(Number(pendingCrate.count) || 1));
            const resumeTotal = Math.max(resumeCount, Math.floor(Number(pendingCrate.total) || resumeCount));
            const rawResumeOpened = Number(pendingCrate.opened);
            const resumeOpened = Number.isFinite(rawResumeOpened)
                ? Math.max(0, Math.min(resumeTotal - resumeCount, Math.floor(rawResumeOpened)))
                : Math.max(0, resumeTotal - resumeCount);
            const resumeCrate = () => {
                crateResumeTimer = 0;
                if (cratesOverlay && !cratesOverlay.hidden) {
                    crateResumeTimer = global.setTimeout(resumeCrate, 800);
                    return;
                }
                if (!crateScene || crateScene.hidden) dropCrate(resumeCount, resumeTotal, resumeOpened);
            };
            crateResumeTimer = global.setTimeout(resumeCrate, 500);
        }
        if (doc.body && doc.body.classList.contains('home-screen')) {
            scheduleDailyDrop(1200);
            scheduleDailyMidnightCheck();
        }
    }

    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init, { once: true });
    else init();

    global.NexusWallet = {
        STARTING_BALANCE,
        CRATE_COST,
        ONLINE_REWARD,
        ONLINE_INTERVAL,
        KEYS,
        getBalance,
        addCoins,
        spendCoins,
        formatNumber,
        formatCompact,
        hasToken,
        grantToken,
        unlockedItems,
        unlockItem,
        getBackground,
        setBackground,
        applyBackground,
        customBackground,
        saveCustomBackground,
        getPending,
        setPending,
        clearPending
    };

    global.NexusLoot = {
        RARITIES,
        items: LOOT_ITEMS,
        addItem,
        roll: rollDrop,
        grant: grantDrop,
        openCrates,
        getPending,
        setPending,
        clearPending
    };
})(window);
