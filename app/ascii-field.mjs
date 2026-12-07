// Shared home/loading ASCII field rules ---------------------------------------
// The home cursor effect (app/ascii-effect.mjs) and the proxy loading field
// (app/proxy-loading-ascii.mjs) paint the same glyphs. Keeping the cell, type,
// ink, alpha, edge gate and trail taper here makes "match the home" structural
// instead of a value copied into two canvases.

export const CELL = 16;
export const FONT = '900 14px monospace';

export const MAX_TRAIL = 18;
export const TRAIL_MS_BASE = 210;
export const TRAIL_MS_SPEED = 230;
export const TRAIL_TAPER_START = 0.58;
export const TRAIL_TAPER_RANGE = 0.42;

export const GLYPH_STRONG = 0.76;
export const GLYPH_MID = 0.50;
export const GLYPH_LIGHT = 0.24;

export const ALPHA_CAP = 0.82;
export const ALPHA_SCALE = 0.95;
export const EDGE_INTENSITY = 0.04;
export const ALPHA_MIN = 0.02;

export const TINT_DARK = '236, 236, 242';
export const TINT_LIGHT = '15, 10, 26';

export function inkBase(light) {
  return light ? TINT_LIGHT : TINT_DARK;
}

// Normalizes any CSS colour (hex, rgb(), named, color()) to an "r, g, b"
// triplet so callers can build canvas rgba() strings. Returns '' when the value
// cannot be resolved, so callers fall back to their own ink.
let probeCtx = null;
function parseTriplet(text) {
  const parts = text.split(/[\s,/]+/).filter(Boolean).slice(0, 3).map(Number);
  if (parts.length !== 3 || !parts.every(n => Number.isFinite(n))) return '';
  return parts.map(n => Math.max(0, Math.min(255, Math.round(n)))).join(', ');
}

export function rgbTriplet(color) {
  if (!color) return '';
  const value = String(color).trim();
  if (!value) return '';
  const direct = value.match(/^rgba?\(([^)]*)\)$/i);
  if (direct) {
    const triplet = parseTriplet(direct[1]);
    if (triplet) return triplet;
  }
  if (!probeCtx) {
    try { probeCtx = document.createElement('canvas').getContext('2d'); } catch { probeCtx = null; }
  }
  if (!probeCtx) return '';
  probeCtx.fillStyle = '#000000';
  probeCtx.fillStyle = value;
  const normalized = String(probeCtx.fillStyle);
  const hex = normalized.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  }
  const rgb = normalized.match(/^rgba?\(([^)]*)\)$/i);
  return rgb ? parseTriplet(rgb[1]) : '';
}

// @ (innermost) -> B -> O -> o (outermost).
export function glyphFor(intensity) {
  if (intensity > GLYPH_STRONG) return '@';
  if (intensity > GLYPH_MID) return 'B';
  if (intensity > GLYPH_LIGHT) return 'O';
  return 'o';
}

// Cap only the very centre; the 0.95 multiplier leaves the outer edge at the
// opacity it has always had. fade folds in the home's zone fade or the loading
// field's pattern fade.
export function alphaFor(intensity, fade = 1) {
  return Math.min(ALPHA_CAP, intensity * ALPHA_SCALE * fade);
}
