// What the checks take from a film's look. Not a check: the gate skips every file in checks/ whose name starts with an
// underscore.
//
// A check never types a colour or a type size of its own. The values come from the film's resolved theme (P.theme(ep) of
// tools/lib.cjs: the project's theme laid over the default one, then the episode's own theme.json), and the numbers a
// check has when no film is at hand (a judgement called on samples alone) are the default theme's, read from
// themes/ania.json. So the course series, which has the default theme, is judged with the numbers it was approved with,
// and a film with another theme is judged with its own.
//
//   look(ctx)         { name, accent, band, band_lum, floors: { key, list, label, phone_width }, palette }
//                       accent     palette.accent, '#rrggbb': the one colour that means "the voice is talking about this"
//                       band       palette.band, '#rrggbb': the dark the page puts behind a footer label
//                       band_lum   the band's brightness as the checks read a drawn frame (0..1, three decimals)
//                       floors     type.floors: the least sizes of key lines, list lines and labels, in stage pixels
//                       palette    every colour of the palette, for a check that names one
//   DEFAULT           the same of the default theme
//   themed(ctx, known) the params a lesson check takes from the theme, for the names it has in `known`:
//                       footer_lum   band_lum
//                       floor_page   floors.label - 0.5   (the half pixel is the series' own tolerance)
//                       floor_list   floors.list - 0.5
//                       floor_world  floors.label
//   luminance(hex)    0..1, the weights the checks use on a drawn frame (BT.709 on the 8 bit values)
//   hexOf(text)       '#rrggbb' of '#rgb', '#rrggbb', '#rrggbbaa', '0xrrggbb' or 'rgb(r, g, b)'; null when it is none
'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULT_FILE = path.join(__dirname, '..', 'themes', 'ania.json');

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

// A colour as it is typed, in one spelling: '#rrggbb' in lower case. Alpha is left out.
function hexOf(text) {
  const s = String(text).trim().toLowerCase();
  let m = s.match(/^(?:#|0x)([0-9a-f]{6})(?:[0-9a-f]{2})?$/);
  if (m) {
    return '#' + m[1];
  }
  m = s.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])[0-9a-f]?$/);
  if (m) {
    return '#' + m[1] + m[1] + m[2] + m[2] + m[3] + m[3];
  }
  m = s.match(/^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/);
  if (m && m.slice(1).every(v => Number(v) <= 255)) {
    return '#' + m.slice(1).map(v => Number(v).toString(16).padStart(2, '0')).join('');
  }
  return null;
}

function of(theme) {
  const palette = (theme && theme.palette) || {};
  const floors = (theme && theme.type && theme.type.floors) || {};
  const band = typeof palette.band === 'string' ? palette.band : null;
  return {
    name: (theme && theme.name) || null,
    accent: typeof palette.accent === 'string' ? palette.accent : null,
    band,
    band_lum: band ? Math.round(luminance(band) * 1000) / 1000 : null,
    floors: { key: floors.key, list: floors.list, label: floors.label, phone_width: floors.phone_width },
    palette: Object.fromEntries(Object.entries(palette).filter(([k, v]) => !k.startsWith('_') && typeof v === 'string')),
  };
}

const DEFAULT = of(JSON.parse(fs.readFileSync(DEFAULT_FILE, 'utf8').replace(/^\uFEFF/, '')));

// The look of the film a check is run on. A ctx without a project (a judgement called on samples alone) has the default
// theme. A value the film's theme does not give is the default theme's.
function look(ctx) {
  const P = ctx && ctx.P;
  if (!P || typeof P.theme !== 'function') {
    return DEFAULT;
  }
  const L = of(P.theme(ctx.ep));
  return {
    name: L.name || DEFAULT.name,
    accent: L.accent || DEFAULT.accent,
    band: L.band || DEFAULT.band,
    band_lum: L.band_lum === null ? DEFAULT.band_lum : L.band_lum,
    floors: Object.fromEntries(Object.keys(DEFAULT.floors).map(k => [k, Number.isFinite(L.floors[k]) ? L.floors[k] : DEFAULT.floors[k]])),
    palette: { ...DEFAULT.palette, ...L.palette },
  };
}

function paramsOf(L) {
  return {
    footer_lum: L.band_lum,
    floor_page: L.floors.label - 0.5,
    floor_list: L.floors.list - 0.5,
    floor_world: L.floors.label,
  };
}

// The params of the default theme: what a check's own DEFAULTS hold.
const DEFAULT_PARAMS = paramsOf(DEFAULT);

function themed(ctx, known) {
  const all = paramsOf(look(ctx));
  return Object.fromEntries(Object.entries(all).filter(([k]) => Object.prototype.hasOwnProperty.call(known || {}, k)));
}

module.exports = { look, DEFAULT, DEFAULT_PARAMS, themed, luminance, hexOf };
