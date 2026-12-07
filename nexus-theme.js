// nexus-version: 4.60.0
// Nexus colour themes.
//
// One theme owns the whole look: page surfaces, button outlines, text, the
// transparent pill fills, the proxy chrome and (for image themes) the Home and
// proxy backdrop. Every page loads this file before its stylesheet paint, so a
// stored theme applies without a flash of the default purple.
//
// Theme ids double as loot item ids. A normal Loot Crate roll gives coins 50%,
// a theme 25% and a nameplate 25%; see nexus-ncoins.js.
(function (global) {
    'use strict';
    if (global.NexusTheme) return;

    const storage = global.nexusStorage || global.localStorage;
    const doc = global.document;

    const THEME_KEY = 'tb_nexus_theme_v1';
    const LEGACY_BACKGROUND_KEY = 'tb_nexus_background_v1';
    const CUSTOM_BACKGROUND_KEY = 'tb_nexus_background_custom_v1';
    const UNLOCK_KEY = 'tb_ncoins_unlocked_items_v1';
    const TOKEN_KEY = 'tb_ncoins_token_v1';
    const MODE_KEY = 'tb_theme';
    const FONT_KEY = 'tb_font_choice';
    const DEFAULT_THEME = 'nexus';

    // Core UI variables a theme may override. Keeping the list in one place is
    // what lets switching back to Nexus remove every inline value cleanly.
    const APPLIED_VARIABLES = [];

    const COLORS = Object.freeze([
        { key: 'red', name: 'Red', hue: 356, sat: 76 },
        { key: 'orange', name: 'Orange', hue: 27, sat: 88 },
        { key: 'yellow', name: 'Yellow', hue: 45, sat: 88 },
        { key: 'green', name: 'Green', hue: 142, sat: 56 },
        { key: 'cyan', name: 'Cyan', hue: 187, sat: 74 },
        { key: 'blue', name: 'Blue', hue: 214, sat: 74 },
        { key: 'purple', name: 'Purple', hue: 272, sat: 60 },
        { key: 'pink', name: 'Pink', hue: 333, sat: 70 }
    ]);

    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }

    function hsl(hue, sat, light) {
        const h = ((Number(hue) % 360) + 360) % 360;
        return `hsl(${Math.round(h)}, ${Math.round(clamp(sat, 0, 100))}%, ${Math.round(clamp(light, 0, 100))}%)`;
    }

    function hslRgb(hue, sat, light) {
        const h = ((Number(hue) % 360) + 360) % 360;
        const s = clamp(sat, 0, 100) / 100;
        const l = clamp(light, 0, 100) / 100;
        const c = (1 - Math.abs(2 * l - 1)) * s;
        const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
        const m = l - c / 2;
        let r = 0;
        let g = 0;
        let b = 0;
        if (h < 60) { r = c; g = x; }
        else if (h < 120) { r = x; g = c; }
        else if (h < 180) { g = c; b = x; }
        else if (h < 240) { g = x; b = c; }
        else if (h < 300) { r = x; b = c; }
        else { r = c; b = x; }
        return [
            Math.round((r + m) * 255),
            Math.round((g + m) * 255),
            Math.round((b + m) * 255)
        ];
    }

    function rgba(hue, sat, light, alpha) {
        const [r, g, b] = hslRgb(hue, sat, light);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }

    function rgbTriplet(hue, sat, light) {
        const [r, g, b] = hslRgb(hue, sat, light);
        return `${r}, ${g}, ${b}`;
    }

    function englishArticle(word) {
        return /^[aeiou]/i.test(String(word || '')) ? 'an' : 'a';
    }

    function buildThemes() {
        const themes = [];

        themes.push({
            id: DEFAULT_THEME,
            name: 'Nexus',
            kind: 'default',
            rarity: 'default',
            weight: 0,
            droppable: false,
            description: 'The classic Nexus look: lavender light, deep purple dark.',
            images: null,
            hue: 272,
            sat: 60
        });

        COLORS.forEach(color => {
            const lower = color.name.toLowerCase();
            themes.push({
                id: 'theme-solid-' + color.key,
                name: 'Solid ' + color.name,
                kind: 'solid',
                colorKey: color.key,
                colorName: color.name,
                hue: color.hue,
                sat: color.sat,
                rarity: 'uncommon',
                weight: 225,
                droppable: true,
                images: null,
                description: `It's solid, but not that solid at all. It's in a nice ${lower} color.`
            });
            themes.push({
                id: 'theme-gradient-' + color.key,
                name: 'Color Gradient ' + color.name,
                kind: 'gradient',
                colorKey: color.key,
                colorName: color.name,
                hue: color.hue,
                sat: color.sat,
                rarity: 'rare',
                weight: 144,
                droppable: true,
                images: null,
                description: `This is pretty clean! Minimalism at its finest. It's coated in ${englishArticle(lower)} ${lower} layer.`
            });
            themes.push({
                id: 'theme-picture-' + color.key,
                name: color.name + ' Picture Background',
                kind: 'picture',
                colorKey: color.key,
                colorName: color.name,
                hue: color.hue,
                sat: color.sat,
                rarity: 'epic',
                weight: 63,
                droppable: true,
                images: {
                    light: `Backdrops/${color.key}Light.jpg`,
                    dark: `Backdrops/${color.key}Dark.jpg`
                },
                description: `Now this is awesome! What a beautiful ${lower}-tinged backdrop.`
            });
        });

        themes.push({
            id: 'theme-moneybags',
            name: 'Mr. Moneybags',
            kind: 'picture',
            colorKey: 'green',
            colorName: 'Green',
            hue: 145,
            sat: 60,
            rarity: 'epic',
            weight: 63,
            droppable: true,
            images: {
                light: 'Backdrops/moneyBGlight.png',
                dark: 'Backdrops/moneyBG.png'
            },
            description: 'Money, money, money! A lavish green theme to show off to the world just how rich you really are.'
        });

        themes.push({
            id: 'theme-ntoken',
            name: 'N-Token',
            kind: 'special',
            colorKey: 'purple',
            colorName: 'Rainbow',
            hue: 285,
            sat: 72,
            rarity: 'legendary',
            weight: 0,
            droppable: false,
            images: null,
            description: 'The whole rainbow in one theme. Shiny enough to make a dragon jealous.'
        });

        themes.push({
            id: 'theme-midnight',
            name: 'Midnight',
            kind: 'midnight',
            colorKey: 'midnight',
            colorName: 'Midnight',
            hue: 0,
            sat: 0,
            rarity: 'legendary',
            weight: 144,
            droppable: true,
            images: null,
            description: "Shhhhhh... they're sleeping!"
        });

        themes.push({
            id: 'theme-custom',
            name: 'Custom Backdrop',
            kind: 'custom',
            colorKey: 'purple',
            colorName: 'Purple',
            hue: 272,
            sat: 60,
            rarity: 'special',
            weight: 0,
            droppable: false,
            images: null,
            description: 'Your own image, wearing the classic Nexus palette.'
        });

        return themes;
    }

    const THEMES = buildThemes();
    const THEME_BY_ID = new Map(THEMES.map(theme => [theme.id, theme]));
    const DROPPABLE_THEMES = THEMES.filter(theme => theme.droppable && theme.weight > 0);

    function byId(id) {
        return THEME_BY_ID.get(String(id || '')) || null;
    }

    function readUnlocked() {
        try {
            const raw = storage.getItem(UNLOCK_KEY);
            if (!raw) return [];
            const value = JSON.parse(raw);
            return Array.isArray(value) ? value.filter(id => typeof id === 'string') : [];
        } catch (_) {
            return [];
        }
    }

    function writeUnlocked(list) {
        try { storage.setItem(UNLOCK_KEY, JSON.stringify(list)); } catch (_) {}
    }

    function ensureUnlocked(id) {
        if (!id) return false;
        const list = readUnlocked();
        if (list.includes(id)) return false;
        list.push(id);
        writeUnlocked(list);
        return true;
    }

    function hasToken() {
        try { return storage.getItem(TOKEN_KEY) === 'true'; } catch (_) { return false; }
    }

    function customBackground() {
        try { return storage.getItem(CUSTOM_BACKGROUND_KEY) || ''; } catch (_) { return ''; }
    }

    function isUnlocked(id) {
        const theme = byId(id);
        if (!theme) return false;
        if (theme.id === DEFAULT_THEME) return true;
        if (theme.id === 'theme-custom') return hasToken() || readUnlocked().includes(theme.id);
        if (theme.id === 'theme-ntoken') return hasToken() || readUnlocked().includes(theme.id);
        if (theme.id === 'theme-moneybags') return hasToken() || readUnlocked().includes(theme.id);
        return readUnlocked().includes(theme.id);
    }

    function migrateLegacySelection() {
        let legacy = null;
        try { legacy = storage.getItem(LEGACY_BACKGROUND_KEY); } catch (_) {}
        let next = DEFAULT_THEME;
        if (legacy === 'token') {
            ensureUnlocked('theme-ntoken');
            next = 'theme-ntoken';
        } else if (legacy === 'money') {
            ensureUnlocked('theme-moneybags');
            next = 'theme-moneybags';
        } else if (legacy === 'custom') {
            ensureUnlocked('theme-custom');
            next = 'theme-custom';
        }
        // A token holder keeps the two bonus looks they already had. The themes
        // still drop for everybody else, but nobody loses an unlock here.
        if (hasToken()) {
            ensureUnlocked('theme-ntoken');
            ensureUnlocked('theme-moneybags');
            ensureUnlocked('theme-custom');
        }
        try { storage.setItem(THEME_KEY, next); } catch (_) {}
        return next;
    }

    let legacyChecked = false;
    function getEquipped() {
        let stored = null;
        try { stored = storage.getItem(THEME_KEY); } catch (_) {}
        if (stored === 'token') stored = 'theme-ntoken';
        else if (stored === 'money') stored = 'theme-moneybags';
        else if (stored === 'custom') stored = 'theme-custom';
        else if (stored === 'default') stored = DEFAULT_THEME;
        if (stored === null && !legacyChecked) {
            legacyChecked = true;
            stored = migrateLegacySelection();
        }
        if (stored && byId(stored) && isUnlocked(stored)) return stored;
        return DEFAULT_THEME;
    }

    function resolveMode() {
        let saved = null;
        try { saved = storage.getItem(MODE_KEY); } catch (_) {}
        if (saved === 'light' || saved === 'dark') return saved;
        const query = global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)');
        return query && !query.matches ? 'light' : 'dark';
    }

    function getMode() {
        return resolveMode();
    }

    function isAlwaysDark(theme) {
        return !!(theme && (theme.id === 'theme-midnight' || theme.id === 'theme-ntoken'));
    }

    function getEffectiveMode() {
        const theme = byId(getEquipped());
        return isAlwaysDark(theme) ? 'dark' : resolveMode();
    }

    function nameColorFor(theme, mode) {
        if (!theme) return '#7b1fa2';
        if (theme.id === DEFAULT_THEME) return mode === 'light' ? '#7b1fa2' : '#D083DE';
        if (theme.id === 'theme-midnight') return mode === 'light' ? '#1b1b1b' : '#e4e4e4';
        const h = theme.hue;
        const s = theme.sat;
        return mode === 'light'
            ? hsl(h, Math.min(90, s * 0.9), 30)
            : hsl(h, Math.min(90, s * 0.8), 74);
    }

    function backdropOverlay(mode) {
        return mode === 'light' ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.34)';
    }

    function backdropImageFor(theme, mode) {
        if (!theme || theme.id === DEFAULT_THEME) return 'none';
        if (theme.id === 'theme-custom') {
            const data = customBackground();
            return data ? `url("${data}")` : 'none';
        }
        if (theme.id === 'theme-ntoken') {
            return 'linear-gradient(90deg, #ff1744 0%, #ff9100 14.2857%, #ffea00 28.5714%, #00e676 42.8571%, #00b0ff 57.1429%, #651fff 71.4286%, #f500d4 85.7143%, #ff1744 100%)';
        }
        if (theme.kind === 'picture' && theme.images) {
            return `url("${theme.images[mode] || theme.images.dark}")`;
        }
        if (theme.kind === 'gradient') {
            const outer = mode === 'light'
                ? hsl(theme.hue, theme.sat * 0.55, 86)
                : hsl(theme.hue, theme.sat * 0.65, 18);
            const inner = mode === 'light'
                ? hsl(theme.hue, theme.sat * 0.45, 98)
                : hsl(theme.hue, theme.sat * 0.55, 7);
            return `radial-gradient(circle at 50% 36%, ${inner} 0%, ${outer} 74%)`;
        }
        return 'none';
    }

    function backdropColorFor(theme, mode) {
        if (!theme || theme.id === DEFAULT_THEME) return '';
        if (theme.id === 'theme-midnight') return '#000000';
        if (theme.id === 'theme-ntoken') return '#0b0613';
        if (theme.kind === 'gradient') {
            return mode === 'light'
                ? hsl(theme.hue, theme.sat * 0.55, 86)
                : hsl(theme.hue, theme.sat * 0.65, 18);
        }
        if (theme.kind === 'solid') {
            return mode === 'light'
                ? hsl(theme.hue, theme.sat * 0.45, 92)
                : hsl(theme.hue, theme.sat * 0.55, 8);
        }
        return mode === 'light'
            ? hsl(theme.hue, theme.sat * 0.4, 94)
            : hsl(theme.hue, theme.sat * 0.45, 7);
    }

    function newtabBackgroundFor(theme, mode) {
        if (!theme || theme.id === DEFAULT_THEME) return '';
        const image = backdropImageFor(theme, mode);
        if (image === 'none') return 'none';
        if (theme.kind === 'gradient' || theme.id === 'theme-ntoken') return image;
        const overlay = backdropOverlay(mode);
        return `linear-gradient(${overlay}, ${overlay}), ${image}`;
    }

    function previewFor(theme, mode) {
        const target = theme || byId(DEFAULT_THEME);
        if (target.id === DEFAULT_THEME) {
            return mode === 'light'
                ? 'linear-gradient(135deg, #f4effa 0%, #cbb7e2 55%, #7b4fa4 100%)'
                : 'linear-gradient(135deg, #1b1230 0%, #4a366e 55%, #D083DE 100%)';
        }
        if (target.id === 'theme-custom') {
            const data = customBackground();
            return data ? `url("${data}") center / cover no-repeat` : previewFor(byId(DEFAULT_THEME), mode);
        }
        const image = backdropImageFor(target, mode);
        if (image !== 'none') {
            if (target.kind === 'picture') return `${image} center / cover no-repeat`;
            return image;
        }
        return backdropColorFor(target, mode) || previewFor(byId(DEFAULT_THEME), mode);
    }

    function midnightPalette() {
        // Midnight is the one theme with no light variant: it is always the
        // black/grey look described in the collection, even when the global
        // Light/Dark choice is Light. getEffectiveMode() reports that to the UI.
        const p = {
            '--bg-color': '#000000',
            '--text-color': '#e7e7e7',
            '--title-color': '#ffffff',
            '--panel-bg': '#0c0c0c',
            '--panel-bg-alt': '#151515',
            '--border-color': '#343434',
            '--zigzag-bg': '#080808',
            '--zigzag-line': '#111111',
            '--input-bg': '#050505',
            '--modal-bg': '#111111',
            '--settings-row-bg': '#1a1a1a',
            '--settings-label-color': '#ffffff',
            '--splash-color': '#bdbdbd',
            '--theme-heading-color': '#d7d7d7',
            '--accent-btn-bg': 'rgba(189, 189, 189, 0.09)',
            '--accent-btn-bg-hover': 'rgba(224, 224, 224, 0.16)',
            '--accent-btn-border': 'rgba(224, 224, 224, 0.92)',
            '--accent-btn-border-hover': '#ffffff',
            '--accent-btn-text': '#f5f5f5',
            '--icon-filter': 'brightness(0) invert(1)',
            '--logo-filter': 'drop-shadow(4px 4px 15px rgba(0, 0, 0, 0.8))',
            '--white-outline': '#d7d7d7',
            '--accent-border': '#bdbdbd',
            '--card-border': '#343434',
            '--hud-bg': 'rgba(0, 0, 0, 0.72)',
            '--version-color': '#bdbdbd',
            '--muted-text': '#9a9a9a',
            '--glass-panel': 'rgba(10, 10, 10, 0.86)',
            '--glass-pill': 'rgba(18, 18, 18, 0.90)',
            '--glass-scrim': 'rgba(0, 0, 0, 0.90)',
            '--accent-color': '#bdbdbd',
            '--drop-indicator-color': '#bdbdbd',
            '--drop-indicator-glow': 'rgba(189, 189, 189, 0.65)',
            '--theme-accent-rgb': '189, 189, 189',
            '--mode-switch-bg': '#4a4a4a',
            '--theme-name-color': '#e4e4e4',
            '--theme-backdrop-color': '#000000',
            '--theme-backdrop-image': 'none',
            '--theme-backdrop-overlay': 'transparent',
            '--newtab-bg': 'none',
            '--proxy-chrome-bg': '#0c0c0c',
            '--proxy-url-bg': '#050505',
            '--proxy-text': '#e7e7e7',
            '--proxy-muted': '#9a9a9a',
            '--proxy-border': '#343434',
            '--proxy-tab-bg': 'rgba(255, 255, 255, 0.06)',
            '--proxy-tab-hover': 'rgba(255, 255, 255, 0.14)',
            '--proxy-tab-active-outline': '#d7d7d7',
            '--proxy-icon-filter': 'brightness(0) invert(1)',
            '--proxy-icon-ink': '#e7e7e7',
            '--proxy-adblock-on': '#7dff9b',
            '--proxy-adblock-off': '#ff7b7b'
        };
        return p;
    }

    function colorPalette(theme, mode) {
        const light = mode === 'light';
        const h = theme.hue;
        const s = theme.sat;
        const bg = light ? hsl(h, s * 0.55, 93) : hsl(h, s * 0.55, 6);
        const panel = light ? hsl(h, s * 0.45, 88) : hsl(h, s * 0.45, 9);
        const panelAlt = light ? hsl(h, s * 0.40, 84) : hsl(h, s * 0.42, 13);
        const border = light ? hsl(h, s * 0.42, 38) : hsl(h, s * 0.38, 31);
        const text = light ? hsl(h, s * 0.45, 12) : hsl(h, s * 0.28, 92);
        const title = light ? hsl(h, s * 0.40, 7) : hsl(h, s * 0.22, 98);
        const muted = light ? hsl(h, s * 0.30, 34) : hsl(h, s * 0.22, 68);
        const input = light ? '#ffffff' : hsl(h, s * 0.55, 4.5);
        const modal = light ? hsl(h, s * 0.35, 98) : hsl(h, s * 0.42, 11);
        const row = light ? hsl(h, s * 0.35, 85) : hsl(h, s * 0.40, 15);
        const zigBg = light ? hsl(h, s * 0.40, 92) : hsl(h, s * 0.45, 6.8);
        const zigLine = light ? hsl(h, s * 0.35, 86) : hsl(h, s * 0.35, 10);
        const accent = light ? hsl(h, s * 0.80, 32) : hsl(h, Math.min(92, s * 0.95), 72);
        const accentStrong = light ? hsl(h, s * 0.85, 22) : hsl(h, Math.min(95, s * 0.98), 80);
        // Keep the splash clearly related to the accent while staying legible
        // at its 18px/700 size on pale light surfaces (yellow was borderline).
        const splash = light ? hsl(h, s * 0.80, 28) : accent;
        const heading = accentStrong;
        const accentRgb = rgbTriplet(h, light ? s * 0.80 : s * 0.95, light ? 32 : 72);
        const accentSoft = light ? `rgba(${accentRgb}, 0.07)` : `rgba(${accentRgb}, 0.10)`;
        const accentSofter = light ? `rgba(${accentRgb}, 0.15)` : `rgba(${accentRgb}, 0.18)`;
        const backdropColor = backdropColorFor(theme, mode);
        const backdropImage = backdropImageFor(theme, mode);
        const overlay = theme.kind === 'picture' ? backdropOverlay(mode) : 'transparent';
        const proxyPanelRgb = light ? rgbTriplet(h, s * 0.40, 84) : rgbTriplet(h, s * 0.42, 11);
        const proxyTabRgb = light ? rgbTriplet(h, s * 0.4, 15) : '255, 255, 255';

        return {
            '--bg-color': bg,
            '--text-color': text,
            '--title-color': title,
            '--panel-bg': panel,
            '--panel-bg-alt': panelAlt,
            '--border-color': border,
            '--zigzag-bg': zigBg,
            '--zigzag-line': zigLine,
            '--input-bg': input,
            '--modal-bg': modal,
            '--settings-row-bg': row,
            '--settings-label-color': title,
            '--splash-color': splash,
            '--theme-heading-color': heading,
            '--accent-btn-bg': accentSoft,
            '--accent-btn-bg-hover': accentSofter,
            '--accent-btn-border': light ? accent : `rgba(${accentRgb}, 0.92)`,
            '--accent-btn-border-hover': accentStrong,
            // A darker tone keeps the menu text and matching masks legible on
            // light surfaces, especially for yellow/orange themes.
            '--accent-btn-text': light ? accentStrong : accent,
            '--icon-filter': light ? 'brightness(0) invert(0.08)' : 'brightness(0) invert(1)',
            '--logo-filter': light
                ? `brightness(0) invert(0.08) drop-shadow(2px 2px 8px ${rgba(h, s, 20, 0.25)})`
                : `drop-shadow(4px 4px 15px ${rgba(h, s, 4, 0.8)})`,
            '--white-outline': accent,
            '--accent-border': accent,
            '--card-border': border,
            '--hud-bg': light ? `rgba(${rgbTriplet(h, s * 0.3, 96)}, 0.88)` : `rgba(${rgbTriplet(h, s * 0.4, 6)}, 0.72)`,
            '--version-color': accent,
            '--muted-text': muted,
            '--glass-panel': light ? `rgba(${rgbTriplet(h, s * 0.3, 99)}, 0.88)` : `rgba(${rgbTriplet(h, s * 0.4, 7)}, 0.86)`,
            '--glass-pill': light ? `rgba(${rgbTriplet(h, s * 0.3, 99)}, 0.92)` : `rgba(${rgbTriplet(h, s * 0.4, 8)}, 0.90)`,
            '--glass-scrim': light ? `rgba(${rgbTriplet(h, s * 0.4, 20)}, 0.60)` : `rgba(${rgbTriplet(h, s * 0.4, 3)}, 0.90)`,
            '--accent-color': accent,
            '--drop-indicator-color': accent,
            '--drop-indicator-glow': light ? `rgba(${accentRgb}, 0.45)` : `rgba(${accentRgb}, 0.65)`,
            '--theme-accent-rgb': accentRgb,
            '--mode-switch-bg': hsl(h, Math.min(90, s * 0.85), light ? 30 : 34),
            '--theme-name-color': nameColorFor(theme, mode),
            '--theme-backdrop-color': backdropColor,
            '--theme-backdrop-image': backdropImage,
            '--theme-backdrop-overlay': overlay,
            '--newtab-bg': newtabBackgroundFor(theme, mode),
            '--proxy-chrome-bg': light ? panel : panelAlt,
            '--proxy-url-bg': input,
            '--proxy-text': text,
            '--proxy-muted': muted,
            '--proxy-border': border,
            '--proxy-tab-bg': light ? `rgba(${proxyTabRgb}, 0.06)` : 'rgba(255, 255, 255, 0.06)',
            '--proxy-tab-hover': light ? `rgba(${proxyTabRgb}, 0.14)` : `rgba(${accentRgb}, 0.14)`,
            '--proxy-tab-active-outline': accent,
            '--proxy-icon-filter': light ? 'brightness(0) invert(0.08)' : 'brightness(0) invert(1)',
            '--proxy-icon-ink': text,
            '--proxy-adblock-on': light ? '#2e9e4f' : '#7dff9b',
            '--proxy-adblock-off': light ? '#d94444' : '#ff7b7b'
        };
    }

    function paletteFor(theme, mode) {
        if (!theme || theme.id === DEFAULT_THEME) return null;
        if (theme.id === 'theme-midnight') return midnightPalette();
        if (theme.id === 'theme-custom') {
            // Custom keeps the stock Nexus palette and only swaps the backdrop.
            return {
                '--theme-backdrop-color': backdropColorFor(theme, mode),
                '--theme-backdrop-image': backdropImageFor(theme, mode),
                '--theme-backdrop-overlay': backdropOverlay(mode),
                '--newtab-bg': newtabBackgroundFor(theme, mode)
            };
        }
        return colorPalette(theme, mode);
    }

    function clearPalette() {
        const root = doc.documentElement;
        while (APPLIED_VARIABLES.length) {
            root.style.removeProperty(APPLIED_VARIABLES.pop());
        }
    }

    function setVariable(name, value) {
        if (value === undefined || value === null || value === '') return;
        doc.documentElement.style.setProperty(name, value);
        if (!APPLIED_VARIABLES.includes(name)) APPLIED_VARIABLES.push(name);
    }

    function applyFont() {
        let choice = 'google-sans-flex';
        try { choice = storage.getItem(FONT_KEY) || 'google-sans-flex'; } catch (_) {}
        if (choice === 'space-grotesk') doc.documentElement.setAttribute('data-font', 'space-grotesk');
        else if (choice === 'phikeqe') doc.documentElement.setAttribute('data-font', 'phikeqe');
        else doc.documentElement.removeAttribute('data-font');
    }

    function dispatchThemeChange(theme, mode) {
        try {
            global.dispatchEvent(new CustomEvent('nexus:themechange', {
                detail: { theme: mode, mode, themeId: theme.id, themeName: theme.name }
            }));
            global.dispatchEvent(new CustomEvent('nexus-theme-change', {
                detail: { theme: mode, mode, themeId: theme.id, themeName: theme.name }
            }));
        } catch (_) {}
    }

    function apply() {
        const mode = resolveMode();
        const theme = byId(getEquipped()) || byId(DEFAULT_THEME);
        // These themes have a permanently dark backdrop, so a light-mode
        // palette would put dark brand/heading ink on a dark surface.
        const effectiveMode = isAlwaysDark(theme) ? 'dark' : mode;
        const root = doc.documentElement;
        root.classList.toggle('light-mode', effectiveMode === 'light');
        root.setAttribute('data-resolved-theme', effectiveMode);
        root.setAttribute('data-nexus-theme', theme.id);
        root.setAttribute('data-nexus-theme-kind', theme.kind);
        root.setAttribute('data-nexus-theme-mode', mode);
        clearPalette();
        const palette = paletteFor(theme, effectiveMode);
        if (palette) Object.keys(palette).forEach(name => setVariable(name, palette[name]));
        // The old background layer is owned by the theme runtime now.
        const legacyLayer = doc.getElementById('nexus-background-layer');
        if (legacyLayer) legacyLayer.remove();
        dispatchThemeChange(theme, effectiveMode);
        return theme.id;
    }

    function setEquipped(id) {
        const theme = byId(id);
        if (!theme || !isUnlocked(theme.id)) return false;
        try { storage.setItem(THEME_KEY, theme.id); } catch (_) {}
        apply();
        return true;
    }

    function setMode(mode) {
        if (mode === 'light' || mode === 'dark') {
            try { storage.setItem(MODE_KEY, mode); } catch (_) {}
        } else {
            try { storage.removeItem(MODE_KEY); } catch (_) {}
        }
        apply();
        return resolveMode();
    }

    function unlock(id) {
        const theme = byId(id);
        if (!theme || isUnlocked(theme.id)) return false;
        ensureUnlocked(theme.id);
        try {
            global.dispatchEvent(new CustomEvent('nexus-theme-unlocked', { detail: { themeId: theme.id } }));
        } catch (_) {}
        return true;
    }

    applyFont();
    apply();

    const themeQuery = global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)');
    const onSchemeChange = () => {
        let saved = null;
        try { saved = storage.getItem(MODE_KEY); } catch (_) {}
        if (saved !== 'light' && saved !== 'dark') apply();
    };
    if (themeQuery) {
        if (themeQuery.addEventListener) themeQuery.addEventListener('change', onSchemeChange);
        else if (themeQuery.addListener) themeQuery.addListener(onSchemeChange);
    }

    global.addEventListener('storage', event => {
        if (!event.key) {
            applyFont();
            apply();
            return;
        }
        if (event.key === MODE_KEY || event.key === THEME_KEY || event.key === UNLOCK_KEY ||
            event.key === TOKEN_KEY || event.key === CUSTOM_BACKGROUND_KEY ||
            event.key === LEGACY_BACKGROUND_KEY) {
            apply();
        }
        if (event.key === FONT_KEY) applyFont();
    });

    // The old settings code and any other tab still call this name.
    global.__nexusApplyTheme = apply;
    global.__nexusApplyFont = applyFont;

    global.NexusTheme = {
        THEME_KEY,
        LEGACY_BACKGROUND_KEY,
        CUSTOM_BACKGROUND_KEY,
        MODE_KEY,
        DEFAULT_THEME,
        catalog: THEMES,
        themes: THEMES,
        droppable: DROPPABLE_THEMES,
        byId,
        getEquipped,
        setEquipped,
        getMode,
        getEffectiveMode,
        isAlwaysDark,
        resolveMode,
        setMode,
        isUnlocked,
        unlock,
        apply,
        applyFont,
        hasToken,
        customBackground,
        nameColorFor,
        previewFor,
        backdropColorFor,
        backdropImageFor
    };
})(window);
