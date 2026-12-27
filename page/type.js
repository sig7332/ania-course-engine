// The series' type, in the film's system: heavy Satoshi headlines in sentence case, small uppercase Roboto Mono labels.
// Live vector type in a 1920 x 1080 layer over the render; every element's state is a pure function of the film's time.
// Language layer: a scene never types a word. On-screen text is tx(section, i): the i-th «…» of that section's TEXTO in the
// script of the language being shown; moments are at(take, 'english phrase', fallback): when the voice says it, or, in a
// language whose cue table (episodes/<ep>/<lang>/cues.json) does not give the phrase, a fraction of the take.
// Look values (the accent, the phone floor, the plate colour, the safe edges) come from the film's theme (theme.js).
//
// A frame is the same picture from any history. Every style here is set from the time alone, but the browser keeps what it
// painted, and two of its habits made a frame depend on the frames the page had drawn before it (frame 50 of the template
// film: up to 100 levels in the title's words, by where its capture worker had started):
//   a layer of its own   a word with will-change: transform (page.html) is painted once, at the fraction of a pixel it
//                        stood on when it was first shown, and that painting is only moved afterwards
//   a kept group         an element drawn with an opacity under 1 is painted as a group, and stays one after its opacity
//                        is back at 1 (one level of difference in everything it holds)
// In a new project no word asks for a layer of its own (splitWords), and after every draw the page layers are taken out
// of the render tree and put back (repaint, called by engine.js seek), so the browser lays them out and paints them as on
// a page that never drew another frame. A legacy film keeps both habits: its frames were approved with them.
// proof/pure.cjs draws frames in several orders and compares them byte for byte.
import { clamp, ramp, smoother, outCubic, outExpo } from './kit.js';
import { THEME, LEGACY, hexRgb } from './theme.js';
const PLATE = hexRgb(THEME.palette.plate), FUR = THEME.furniture;      // the colour of plates, bands and dimming; where the furniture sits

let TIME = null, SCRIPT = null, LANG = 'en', CUES = null; const items = [], missing = { cues: new Set() }, used = new Set();
let footerBand, captionBands;
const captions = [];
// The footer band under a guide label and the bands behind caption lines. In a new project they belong to the theme, in
// every language: furniture.footer says from where a label gets the band (a `from` past the foot of the frame, 1080,
// means no band) and furniture.caption how strong a caption band is. A legacy film has them in Spanish only, as the
// series was approved.
let BANDS = false;
export const bands = () => BANDS;
export function initType(time, script, lang = 'en', cues = null) { TIME = time; SCRIPT = script; LANG = lang; CUES = cues; window.__missing = () => [...missing.cues]; window.__textUsed = () => [...used];
  BANDS = LEGACY ? window.__lang === 'es' : true;
  if (BANDS) {
    // Both backgrounds paint below the registered type, including during crossfades.
    footerBand = el('footer-band', '');
    footerBand.hidden = true;
    captionBands = el('caption-bands', '');
  }
}
// Reading pass (README): an episode with breaths has two clocks. The world (shots, and the pins they make) runs on the clock the
// shots were built on and stands still during a breath; the furniture (headlines, guide, mark) runs on the film's clock. setTime
// swaps the clock line/at read; itemClock(1) marks the items made from then on as the world's. Without breaths both are the same.
// The series' one accent, for type AND cues (owner, 7 Dec), opt-in with EP.accent: a muted amber, the warm end of the signal
// colour of episode 1.4's picture. Its one meaning in all 29 episodes: «this is what we are talking about now». README «Reading pass».
// The colour is the theme's (palette.accent); theme.js gives its other forms (the CSS variable --acc, accentLinear() for lights).
export const ACCENT = THEME.palette.accent;
let CLK = 0; export const setTime = time => { TIME = time; }; export const itemClock = w => { CLK = w ? 1 : 0; };
export const line = id => { const l = TIME.lines.find(l => l.id === id); if (!l) throw new Error('no take ' + id); return l; };
export const sectionStart = n => { const l = TIME.lines.find(l => l.part === 's' + String(n).padStart(2, '0')); return l ? l.start : null; };
export const section = n => SCRIPT.sections.find(s => s.n === n);
export function tx(sec, i) { const s = section(sec); if (!s || s.texto[i] === undefined) throw new Error(`section ${sec} has no text ${i}`); used.add(sec + ':' + i); return s.texto[i]; }
const nrm = w => w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');
function find(L, phrase, nth, edge) { const want = phrase.split(/\s+/).map(nrm).filter(Boolean); let seen = 0;
  for (let i = 0; i < L.words.length; i++) { let ok = true; for (let k = 0; k < want.length; k++) if (!L.words[i + k] || nrm(L.words[i + k].w) !== want[k]) { ok = false; break; }
    if (ok && seen++ === nth) return edge === 'e' ? L.words[i + want.length - 1].e : L.words[i].s; } return null; }
// when a phrase is spoken in a take. nth picks a repeat, edge 'e' its end. Without a phrase: the fraction frac (0..1) of the take.
// In a film with a text plan (plan.js film() calls strictCues) it is strict in every language, as devices.js cue() is: the
// phrase is the one the cue table gives for it (cues.json), else the phrase as written, and a phrase the voice does not say
// in that take is an error that names the take. Any other film (the series, and a film in the old style with furniture of
// its own) in a language other than English still falls back to the fraction frac of the take and lists the cue in
// window.__missing(): proof/plan.cjs shows that on purpose, as what the old style lets through.
let STRICT = false;
export const strictCues = (on = true) => { STRICT = !!on; };
export function at(id, phrase, frac = 0, nth = 0, edge = 's') { const L = line(id);
  if (phrase == null) return L.start + (L.end - L.start) * frac;
  let ph = phrase; if (LANG !== 'en') { ph = CUES && CUES[id] && CUES[id][phrase.toLowerCase()]; if (ph === undefined || ph === null) { if (STRICT) ph = phrase; else { missing.cues.add(id + ' | ' + phrase.toLowerCase()); return L.start + (L.end - L.start) * frac; } } }
  const t = find(L, ph, nth, edge); if (t === null) { if (LANG === 'en') throw new Error(`"${phrase}" is not said in take ${id}`);
    if (STRICT) throw new Error(`"${ph}" is not said in take ${id} (${LANG}): "${L.text ?? L.words.map(w => w.w).join(' ')}". Write the phrase as this language says it, or give it in the film's ${LANG}/cues.json`);
    missing.cues.add(id + ' | ' + phrase.toLowerCase() + ' (not in the take)'); return L.start + (L.end - L.start) * frac; } return t; }
const stage = () => document.getElementById('type');
function el(cls, html, css = {}) { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; Object.assign(d.style, css); stage().appendChild(d); return d; }
const px = v => (typeof v === 'number' ? v + 'px' : v), esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
function place(d, { x, y, w, align = 'left', size, color, right, bottom }) {
  if (x !== undefined) d.style.left = px(x); if (right !== undefined) d.style.right = px(right); if (y !== undefined) d.style.top = px(y); if (bottom !== undefined) d.style.bottom = px(bottom);
  if (w !== undefined) d.style.width = px(w); if (size) d.style.fontSize = px(size); if (color) d.style.color = color; d.style.textAlign = align;
  if (align === 'center' && x !== undefined) d.style.transform = 'translateX(-50%)'; }
function register(o, text) { o.w = CLK; if (text) o.el.dataset.t = text; items.push(o); o.el.style.opacity = 0; o.el.style.display = 'none'; return o; }
function splitWords(d, text) { d.innerHTML = ''; const out = []; text.split('\n').forEach((ln, li) => { if (li) d.appendChild(document.createElement('br'));
    ln.split(' ').forEach(w => { if (!w) return; const o = document.createElement('span'); o.className = 'w'; const i = document.createElement('span'); i.className = 'wi'; i.textContent = w; if (!LEGACY) i.style.willChange = 'auto';      /* no layer of its own (the head of this file) */ o.appendChild(i); d.appendChild(o); d.appendChild(document.createTextNode(' ')); out.push({ o, i, w }); }); }); return out; }
// a headline: each word rises into place, gap seconds apart, from `at`
export function headline(text, o) { const d = el('headline ' + (o.cls || ''), ''); place(d, o); const ws = splitWords(d, text), gap = o.gap ?? .09;
  if (o.accent) { const A = [].concat(o.accent).map(nrm); ws.forEach(w => { if (A.includes(nrm(w.w))) w.o.classList.add('acc'); }); }      /* opt-in: the key word(s) of a recap in the accent */
  return register({ el: d, hold: o.hold, end: o.end, at: o.at, out: o.out, fade: o.fade ?? .5, update(t) { ws.forEach((w, k) => { const a = o.times && o.times[k] !== undefined ? o.times[k] : o.at + k * gap, u = outExpo(ramp(t, a, a + .6));      /* times: each word as the voice says it (opt-in) */ w.i.style.transform = `translateY(${((1 - u) * 105).toFixed(2)}%)`; w.i.style.opacity = u.toFixed(3); }); } }, text); }
// Reading pass (opt-in: only episodes that call it): a key line, mid-size type for a term, a name, a figure or one item of a list,
// as the voice says it. cls 'item' is a list line (a short rule before it), 'name' a name or figure. It rises a little into place.
export function keyText(text, o) { if (stage().classList.contains('read')) o = { ...o, size: Math.max(o.size || 0, THEME.type.floors.key) };      /* the phone floor (owner, 9 Dec): no key or list line under 48 px (the theme's type.floors.key) */
  const d = el('keyline ' + (o.cls || ''), '<span>' + esc(text) + '</span>'); place(d, o);
  if (BANDS) captions.push(d);
  return register({ el: d, hold: o.hold, end: o.end, at: o.at, out: o.out, fade: o.fade ?? .45, rise: o.rise ?? 18, update: o.update && (t => o.update(t, d)) }, text); }
export function backCaption(el, strength) { el.captionStrength = strength; }

// The band stays while a guide exists, also in the frames where one label has gone and the next has not typed its first letter
// (.1 s each side of its life).
function updateBands(tf, tw) {
  let top = 1080;
  for (const it of items) {
    const el = it.el, t = it.w ? tw : tf;
    if (!el.classList.contains('guide') || t < it.at - .1 || (it.out !== undefined && t > it.out + (it.fo ?? .3) + .1) || (it.hold !== undefined && t < it.hold) || (it.end !== undefined && t >= it.end)) continue;
    const span = el.firstElementChild, shown = el.style.display, typed = span?.textContent;
    el.style.display = ''; if (span && (shown === 'none' || !typed.trim())) span.textContent = 'X';      // one line stands for a label not on screen
    if (el.textContent.trim() && getComputedStyle(el).visibility === 'visible') { const r = (span ?? el).getBoundingClientRect(); if (r.bottom >= FUR.footer.from) top = Math.min(top, FUR.footer.top, r.top - FUR.footer.margin); }
    el.style.display = shown; if (span) span.textContent = typed;
  }
  footerBand.hidden = top === 1080;
  footerBand.style.top = Math.floor(top) + 'px';

  let used = 0;
  for (const el of captions) {
    if (el.style.display === 'none') continue;
    const span = el.firstElementChild, style = getComputedStyle(span), opacity = Number(el.style.opacity);
    if (style.visibility !== 'visible') continue;
    if (!el.captionColor) {
      for (const node of [span, el]) {
        const color = getComputedStyle(node).backgroundColor;
        if (color === 'rgba(0, 0, 0, 0)' || color === 'transparent') continue;
        el.captionColor ||= color;
        node.style.backgroundColor = 'transparent';
      }
    }
    if (!el.captionColor && !el.captionStrength) continue;
    const range = document.createRange();
    range.selectNodeContents(span);
    const pitch = parseFloat(style.lineHeight);
    for (const r of range.getClientRects()) {
      if (!(r.width > 0 && r.height > 0)) continue;
      // Inline fragments include the font's full metrics. The line pitch bounds the painted band.
      const h = Math.min(r.height, pitch), y = r.top + (r.height - h) / 2;
      const k = el.captionStrength?.(r.left, r.top, r.width, r.height);
      let band = captionBands.children[used++];
      if (!band) band = captionBands.appendChild(document.createElement('div'));
      band.captionOwner = el;
      band.hidden = false;
      Object.assign(band.style, { left: (r.left - FUR.caption.pad) + 'px', top: y + 'px', width: (r.width + 2 * FUR.caption.pad) + 'px',
        height: h + 'px', opacity, backgroundColor: el.captionColor ?? `rgba(${PLATE.join(', ')}, ${FUR.caption.strength * k})` });
    }
  }
  for (let i = used; i < captionBands.children.length; i++) captionBands.children[i].hidden = true;
}
// Reading pass cues (opt-in: only episodes that call them), page layer, in the accent: they point at what the voice is talking
// about now. pos(t) -> [x, y] stage pixels or null, as for pin (P-style helpers project a world point).
//   ring: an ellipse w x h around the thing, closing in as it appears.   spot: everything else dimmed (dim 0..1) outside radius r.
export function ring(o) { const d = el('cue ring ' + (o.cls || ''), ''), w = o.w ?? 150, h = o.h ?? w; d.style.width = w + 'px'; d.style.height = h + 'px';
  return register({ el: d, hold: o.hold, end: o.end, at: o.at, out: o.out, fade: o.fade ?? .35, update(t) { const p = o.pos(t); if (!p) { d.style.visibility = 'hidden'; return; } d.style.visibility = 'visible'; const k = outCubic(ramp(t, o.at, o.at + .55));
    d.style.left = (p[0] - w / 2).toFixed(1) + 'px'; d.style.top = (p[1] - h / 2).toFixed(1) + 'px'; d.style.transform = `scale(${(1.4 - .4 * k).toFixed(4)})`; } }); }
export function spot(o) { const d = el('cue spot', ''), r = o.r ?? 260, dm = o.dim ?? .5; Object.assign(d.style, { left: '0px', top: '0px', width: '1920px', height: '1080px' });
  return register({ el: d, hold: o.hold, end: o.end, at: o.at, out: o.out, fade: o.fade ?? .7, update(t) { const p = o.pos(t); if (!p) { d.style.visibility = 'hidden'; return; } d.style.visibility = 'visible';
    d.style.background = `radial-gradient(circle at ${p[0].toFixed(1)}px ${p[1].toFixed(1)}px, rgba(${PLATE},0) ${r}px, rgba(${PLATE},${dm}) ${(r * 1.9).toFixed(0)}px)`; } }); }
// a mono label that types itself on
export function mono(text, o) { const d = el('mono ' + (o.cls || ''), '<span></span>'); place(d, o); const sp = d.firstChild, dur = Math.min(.8, text.length * .024);
  return register({ el: d, hold: o.hold, end: o.end, at: o.at, out: o.out, fade: o.fade ?? .3, update(t) { const n = Math.round(text.length * ramp(t, o.at, o.at + dur)); if (sp._n !== n) { sp._n = n; sp.textContent = text.slice(0, n); } } }, text); }
export function rule(o) { const d = el('rule', ''); place(d, o); d.style.height = px(o.h ?? 2); return register({ el: d, hold: o.hold, end: o.end, at: o.at, out: o.out, fade: .3, update(t) { d.style.transform = `scaleX(${(o.k ? o.k(t) : smoother(ramp(t, o.at, o.at + (o.dur ?? .8)))).toFixed(5)})`; } }); }
export function box(html, o) { const d = el('box ' + (o.cls || ''), html); place(d, o); if (o.h) d.style.height = px(o.h); return register({ el: d, hold: o.hold, end: o.end, at: o.at, out: o.out, fade: o.fade ?? .45, rise: o.rise ?? 0, update: o.update && (t => o.update(t, d)) }); }
// hold / end: hard limits (a label that lives across a cut is made once per shot: end at the cut, hold from the cut, at before it).
// a mono label fixed to a point of the world, with a hairline leader. pos(t) -> [x, y] in stage pixels or null; side: where the
// label sits from the point ('t' above, 'b' below, 'l', 'r'); dy/dx: the leader's length
export function pin(text, o) { const side = o.side || 't', d = el('pin ' + side + ' ' + (o.cls || ''), '<i></i><span></span>'), sp = d.lastChild, ld = d.firstChild, len = o.len ?? 46, dur = Math.min(.7, text.length * .022);
  if (side === 't' || side === 'b') ld.style.height = len + 'px'; else ld.style.width = len + 'px';
  const RD = stage().classList.contains('read'), fit = {};
  if (RD) { if (side === 't') d.style.paddingBottom = (len + 12) + 'px'; else if (side === 'b') d.style.paddingTop = (len + 12) + 'px'; else d.style[side === 'r' ? 'paddingLeft' : 'paddingRight'] = (len + 16) + 'px'; }      /* opt-in (read): the text sits at the end of its own leader, so leaders of different lengths stagger the labels */
  return register({ el: d, hold: o.hold, end: o.end, at: o.at, out: o.out, fade: o.fade ?? .3, update(t) { const p = o.pos(t); if (!p) { d.style.visibility = 'hidden'; return; } d.style.visibility = 'visible'; d.style.left = p[0].toFixed(1) + 'px'; d.style.top = p[1].toFixed(1) + 'px';
    const n = Math.round(text.length * ramp(t, o.at + .12, o.at + .12 + dur)); if (sp._n !== n) { sp._n = n; sp.textContent = text.slice(0, n); } ld.style.transform = (side === 't' || side === 'b' ? 'scaleY(' : 'scaleX(') + outCubic(ramp(t, o.at, o.at + .3)).toFixed(3) + ')';
    if (p[2] !== undefined) d.style.opacity = (+d.style.opacity * p[2]).toFixed(3);
    if (RD) { if (!fit.w) { const n0 = sp.textContent; sp.textContent = text; const r = sp.getBoundingClientRect(); fit.w = r.width; fit.h = r.height; sp.textContent = n0; }      /* opt-in (read): the words stay inside the frame and above the guide line; the leader stays on its point */
      const g = side === 't' || side === 'b' ? len + 12 : len + 16, cx = side === 't' || side === 'b' ? p[0] : side === 'r' ? p[0] + g + fit.w / 2 : p[0] - g - fit.w / 2, cy = side === 't' ? p[1] - g - fit.h / 2 : side === 'b' ? p[1] + g + fit.h / 2 : p[1];
      const dx = Math.max(0, FUR.safe.left + fit.w / 2 - cx) - Math.max(0, cx + fit.w / 2 - FUR.safe.right), dy = Math.max(0, FUR.safe.top + fit.h / 2 - cy) - Math.max(0, cy + fit.h / 2 - FUR.safe.bottom); sp.style.transform = dx || dy ? `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px)` : ''; } } }, text); }
export function project(v, cam) { const p = v.clone().project(cam); if (p.z > 1 || p.z < -1) return null; return [(p.x * .5 + .5) * 1920, (-p.y * .5 + .5) * 1080]; }
export function updateType(tf, tw = tf) {
  for (const it of items) { const t = it.w ? tw : tf, a = ramp(t, it.at, it.at + it.fade), b = it.out === undefined ? 0 : ramp(t, it.out, it.out + (it.fo ?? .3)), o = Math.min(a, 1 - b);
    if (o <= 0 || (it.hold !== undefined && t < it.hold) || (it.end !== undefined && t >= it.end)) { if (it.el.style.display !== 'none') it.el.style.display = 'none'; continue; }
    if (it.el.style.display === 'none') it.el.style.display = ''; it.el.style.opacity = o.toFixed(3);
    if (it.rise) { const base = it.el.style.textAlign === 'center' ? 'translateX(-50%) ' : ''; it.el.style.transform = base + `translateY(${((1 - outCubic(a)) * it.rise).toFixed(2)}px)`; }
    if (it.update) it.update(t); }
  if (BANDS) updateBands(tf, tw);
}
// Takes page layers out of the render tree and puts them back, so the browser paints them from nothing at the next
// picture: what it kept from earlier draws (layers, groups) is gone. Nothing of their state changes. See the head of this file.
export function repaint(...layers) { const els = layers.filter(Boolean); if (!els.length) return;
  const was = els.map(e => e.style.display); for (const e of els) e.style.display = 'none';
  void els[0].offsetHeight;      // the style is worked out here, with the layers gone: without this read the two changes cancel out and nothing is painted again
  els.forEach((e, k) => { e.style.display = was[k]; }); }
export const typeItems = () => items;
