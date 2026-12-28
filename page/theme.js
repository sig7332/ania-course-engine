// The theme of the film on the page: every look value of the page and of the world comes from here.
//
// A theme is a JSON file (the engine's themes/ folder; themes/ania.json is the default and documents every key). The project
// names it (project.json "theme"), tools/lib.cjs resolves it (the default, the themes it extends, the episode's own
// theme.json) and serves it at /theme.json; page.html loads the same object as /theme.set.js before the film's bundle, so
// it is here when the first line of the film's code runs:
//   import { THEME, accentLinear } from '@engine/page/theme.js';
//   THEME.palette.accent          '#d9b25e'             THEME.grade.saturation     0
//   accentLinear()                [r, g, b] linear, for an emitter or a point of light in the accent: never type the numbers
// On loading, this file writes the theme's palette and type as CSS variables on the page (page.html says which) and
// declares the theme's fonts. Nothing else on the page holds a colour, a font or a type size.
const T = window.__theme;
if (!T) { const why = 'no theme on the page: it must be served by tools/lib.cjs serve(), which answers /theme.set.js'; window.__error = why; document.title = 'ERROR ' + why; throw new Error(why); }

export const THEME = T;
// A legacy project (project.json "legacy": films written against the series' own layout) keeps the behaviour its films were
// approved with, where a new project gets the corrected one (engine.js: the grain's clock, when the fonts are loaded).
export const LEGACY = !!(T.project && T.project.legacy);

// ---- colours
export const hexRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));                   // '#d9b25e' -> [217, 178, 94]
const toLinear = v => (v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4));
export const linear = hex => hexRgb(hex).map(v => toLinear(v / 255));                                // sRGB hex -> linear [r, g, b], 0..1
export const accentLinear = () => linear(T.palette.accent);
// a colour between two of the palette, k 0..1, as CSS (each channel rounded)
export const between = (a, b, k) => { const A = hexRgb(a), B = hexRgb(b); return 'rgb(' + A.map((v, i) => Math.round(v + (B[i] - v) * k)).join(',') + ')'; };
// the colour of the points of light, linear, or null when it is white (then the points' shaders stay as they were)
export const pointsTint = () => (T.palette.points.toLowerCase() === '#ffffff' ? null : linear(T.palette.points));

// ---- the CSS variables (page.html lists the names)
export function cssVars(t = T) {
  const v = {}, dash = k => k.replace(/_/g, '-');
  for (const [k, x] of Object.entries(t.palette)) {
    if (typeof x === 'string') { v['--c-' + dash(k)] = x; v['--c-' + dash(k) + '-rgb'] = hexRgb(x).join(','); }
    else if (typeof x === 'number') v['--c-' + dash(k)] = String(x);
  }
  v['--acc'] = t.palette.accent;
  const group = (o, prefix, unit) => { for (const [k, x] of Object.entries(o)) v[prefix + dash(k)] = x + unit; };
  group(t.type.family, '--font-', ''); group(t.type.weight, '--fw-', ''); group(t.type.leading, '--lh-', '');
  group(t.type.size, '--fs-', 'px'); group(t.type.read, '--fsr-', 'px');
  group(t.type.tracking, '--ls-', 'em'); group(t.type.tracking_read, '--lsr-', 'em');
  v['--tt'] = t.type.case === 'keep' ? 'none' : 'uppercase';      /* mono labels, the progress mark and pins: capitals unless the theme keeps the case */
  v['--list-indent'] = t.furniture.list.indent + 'px';
  const solid = t.furniture.plate && t.furniture.plate.solid;      /* opt-in: a solid plate behind plan text (page.html .plate-solid); --plan-plate makes it that strong at the least (plan.js) */
  if (typeof solid === 'number' && solid > 0) { v['--plate-solid'] = String(solid); v['--plan-plate'] = '1'; }
  const scrim = t.furniture.plate && t.furniture.plate.scrim;      /* opt-in: how strong the shade behind a film's title is (absent: 1, as always) */
  if (typeof scrim === 'number') v['--scrim'] = String(scrim);
  return v;
}
for (const [k, x] of Object.entries(cssVars())) document.documentElement.style.setProperty(k, x);
if ((T.furniture.plate && T.furniture.plate.solid) > 0) document.documentElement.classList.add('plate-solid');

// ---- the fonts: one @font-face per file of the theme, from the project's assets
// The file's address is written between quotes with every part of its path encoded, so a file name with a space, an accent
// or a bracket is found (written bare, such a name made the browser drop the whole rule, and the page went on in another font).
const FORMAT = { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' };
export const fontUrl = file => '/assets/' + file.split(/[\\/]/).map(encodeURIComponent).join('/');
const faces = document.createElement('style'); faces.id = 'theme-fonts';
faces.textContent = T.type.fonts.map(f => `@font-face{font-family:'${f.family}';font-weight:${f.weight};src:url("${fontUrl(f.file)}") format('${FORMAT[f.file.split('.').pop().toLowerCase()] || 'woff2'}')}`).join('\n');
document.head.appendChild(faces);

// Every font the theme and the page declare, loaded. The page is not ready before this (engine.js): type is measured once
// (a caption plate was sized 7 px low while its font was still loading), and a font that is still loading draws as another.
// A font that cannot be loaded is an error in a new project; a legacy film says so on the console and goes on as it did.
// Each font of the theme must be there as a loaded face of its own family and weight: the browser answers a font that was
// never declared with another weight or another family, and says nothing. A font that has not come after FONT_WAIT seconds
// counts as not loaded (a page that waits for ever keeps its tool waiting ten minutes for a reason nobody is told).
const FONT_WAIT = 60;
export async function fontsLoaded() {
  const bare = s => String(s).replace(/^['"]|['"]$/g, '');
  const all = (async () => {
    await Promise.all(T.type.fonts.map(f => document.fonts.load(`${f.weight} 40px "${f.family}"`).catch(() => { })));
    await Promise.all([...document.fonts].map(f => f.load().catch(() => { })));
    await document.fonts.ready;
  })();
  await Promise.race([all, new Promise(done => setTimeout(done, FONT_WAIT * 1000))]);
  const faces = [...document.fonts], bad = faces.filter(f => f.status !== 'loaded').map(f => bare(f.family) + ' ' + f.weight + ' (' + f.status + ')');
  for (const f of T.type.fonts) if (!faces.some(x => bare(x.family) === f.family && String(x.weight) === String(f.weight))) bad.push(f.family + ' ' + f.weight + ' (no font face was made from ' + f.file + ')');
  if (bad.length) { const why = 'fonts that did not load: ' + bad.join(', ') + ' (the theme\'s type.fonts, under the project\'s assets folder)'; if (!LEGACY) throw new Error(why); console.error(why); }
}
