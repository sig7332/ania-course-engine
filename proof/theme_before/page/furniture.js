// Course furniture, the same in all 29 episodes (DIRECCION.md, section 3), in the film's type:
//   mark      the small mono «FICTIONAL» in the upper right corner for as long as the case runs (text from the script)
//   title     title card: mono «MODULE 1 · VIDEO 1.2» and the headline, over the picture
//   progress  a thin line along the foot of the frame that fills with the episode, a tick at every part, and a mono label
//             with the guide section of the part being shown (taken from the script's headings, «Guide 1.1.2»)
//   think     «Think for a moment»: mono label and an 8 second timer line; the episode locks its frame and the sound drops out
//   headlines the one sentence worth keeping, heavy, sentence case. Opt-in plate: true (README «Reading pass»): a soft dark plate
//             behind the words that darkens only as much as the picture behind them is bright, measured on the drawn frame
// An episode gives EP.furniture(api) -> { mark, title, progress, think: [...], headlines: [...] } with times from the voice.
import { headline, mono, rule, box, keyText, backCaption } from './type.js';
import { ramp, clamp } from './kit.js';

// how bright the drawn picture is behind a stage rectangle: the mean of its brightest quarter of pixels, mapped to 0..1
// (0 below a dim grey, 1 from a light grey up). Read back from the canvas the frame was just drawn on, so it is the same every time.
let rb = null;
function behind(x, y, w, h) { const c = document.getElementById('c'); if (!c) return 0; const s = c.width / 1920, n = 160, m = 36;
  if (!rb) { rb = document.createElement('canvas'); rb.width = n; rb.height = m; rb.g = rb.getContext('2d', { willReadFrequently: true }); }
  rb.g.clearRect(0, 0, n, m); rb.g.drawImage(c, x * s, y * s, w * s, h * s, 0, 0, n, m); const d = rb.g.getImageData(0, 0, n, m).data, L = [];
  for (let i = 0; i < d.length; i += 4) L.push((.2126 * d[i] + .7152 * d[i + 1] + .0722 * d[i + 2]) / 255); L.sort((a, b) => b - a);
  let sum = 0; const q = L.length >> 2; for (let i = 0; i < q; i++) sum += L[i]; return clamp((sum / q - .1) / .25); }

export function buildFurniture(EP, api, plan) {
  const F = EP.furniture ? EP.furniture(api) : {}, T = api.TIME, ups = [], RD = !!EP.read;      /* EP.read: the type floor (page.html #type.read) */
  if (F.mark) { box('<i></i><span>' + F.mark.text + '</span>', { cls: 'mark', right: 88, y: 64, at: F.mark.at, out: F.mark.out, fade: .6 }); }
  if (F.title) { const t = F.title; box('', { cls: 'scrim', x: 0, y: 0, w: 1920, h: 1080, at: t.at - .15, out: t.out - .1, fade: .5 });
    mono(t.eyebrow, { x: 168, y: RD ? 356 : 398, at: t.at + .1, out: t.out, cls: 'big' }); if (!t.plate) headline(t.headline, { x: 160, y: 446, w: 1500, size: 138, at: t.at + .25, out: t.out, gap: .07 }); }      /* title.plate (opt-in): the headline is made below, on its plate */
  if (F.progress) { const p = F.progress, X0 = 96, X1 = 1824, Wd = X1 - X0, Y = 1036, t0 = p.at, t1 = p.out ?? T.total, fx = t => X0 + Wd * clamp((t - t0) / (t1 - t0));
    // opt-in (progress.plate = true): a soft dark plate under the guide label that darkens only as much as the picture behind it is
    // bright, measured on the frame itself; over a dark picture it is not there. Page layer only: nothing the path tracer sees.
    const plates = p.plate && window.__lang !== 'es' ? p.parts.filter(q => q.label).map(q => { const next = p.parts.find(r => r.t > q.t + .01), w = q.label.length * 20 + 260, o = {};
      box('', { cls: 'guideplate', x: X0 - 110, y: Y - 96, w, h: 160, at: Math.max(q.t, t0 + .3), out: (next ? next.t : (p.fade ?? t1)) - .3, fade: .3, update: (t, d) => { const k = behind(X0 - 16, Y - 56, w - 150, 70);
        d.style.setProperty('--k', k.toFixed(3)); if (o.lab) o.lab.style.color = `rgb(${Array(3).fill(Math.round(RD ? 214 + 36 * k : 154 + 50 * k)).join(',')})`; } }); return o; }) : [];
    box('', { cls: 'track', x: X0, y: Y, w: Wd, h: 2, at: t0, out: p.fade ?? t1, fade: .8 });
    rule({ x: X0, y: Y, w: Wd, h: 2, at: t0, out: p.fade ?? t1, k: t => clamp((t - t0) / (t1 - t0)) });
    const parts = p.parts.filter(q => q.t > t0 + .5);
    for (const q of parts) box('', { cls: 'tick', x: fx(q.t) - 1, y: Y - 5, w: 2, h: 12, at: t0 + .4, out: p.fade ?? t1, fade: .8 });
    // the guide label rides above the line at the start of its part
    const lab = p.parts.filter(q => q.label); lab.forEach((q, i) => { const next = p.parts.find(r => r.t > q.t + .01); const m = mono(q.label, { x: X0, ...(RD ? { bottom: 1080 - (Y - 14), w: 760 } : { y: Y - 44 }), at: Math.max(q.t, t0 + .3), out: (next ? next.t : (p.fade ?? t1)) - .3, cls: 'guide' }); if (plates[i]) plates[i].lab = m.el; }); }
  // Reading pass, ORIENT (opt-in): chapters [{ text, at, out?, card? }]: where we are in the lesson. At each chapter's start a marker
  // card (mono, upper left, about 3.5 s, with an accent rule: this is where we are now); for the whole chapter the same words stay
  // beside the progress line, right-aligned, opposite the guide reference. Words from the script (a TEXTO such as «PART 3 OF 9 · ...»).
  (F.chapters || []).forEach((c, i) => { const nx = F.chapters[i + 1], end = c.out ?? (nx ? nx.at : (F.progress && F.progress.fade) ?? T.total) - .3;
    if (c.card !== false) { box('', { cls: 'chaprule', x: 150, y: 74, w: 64, h: 4, at: c.at, out: c.at + (c.hold ?? 3.6), fade: .4 }); mono(c.text, { x: 232, y: 56, at: c.at + .1, out: c.at + (c.hold ?? 3.6), cls: 'big chapter' }); }
    mono(c.text, { right: 96, ...(RD ? { bottom: 1080 - (1036 - 14), w: 860 } : { y: 1036 - 44 }), at: c.at + (c.card === false ? 0 : 3.2), out: end, cls: 'guide chapter', align: 'right' }); });
  for (const th of F.think || []) { const X = th.x ?? 168, Y = th.y ?? 140, Wd = th.w ?? 560;
    mono(th.label, { x: X, y: Y, at: th.label_at ?? th.at - 1.2, out: th.at + th.dur + .4, cls: 'big' });
    box('', { cls: 'track', x: X, y: Y + 58, w: Wd, h: 3, at: th.at - .3, out: th.at + th.dur + .4 });
    rule({ x: X, y: Y + 58, w: Wd, h: 3, at: th.at - .3, out: th.at + th.dur + .4, k: t => clamp((t - th.at) / th.dur) }); }
  // opt-in backing (plate: true, or a number = the least darkness): a soft dark plate behind the letters that darkens as much as the
  // picture behind them is bright, measured on the drawn frame. Made before the text so it lies under it.
  const backed = (o, sel, make) => { const g = {}, lineBands = o.plate && sel === 'span' && window.__lang === 'es';
    if (o.plate && !lineBands) box('', { cls: 'hlplate', x: 0, y: 0, w: 10, h: 10, at: o.at - .1, hold: o.hold, end: o.end, out: o.out, fade: .5, update: (t, d) => {
      if (!g.w) { const hd = g.el.style.display, tr = g.el.style.transform; g.el.style.display = ''; g.el.style.transform = g.el.style.textAlign === 'center' ? 'translateX(-50%)' : ''; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const s of g.el.querySelectorAll(sel)) { const r = s.getBoundingClientRect(); x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom); } g.el.style.display = hd; g.el.style.transform = tr;
        const px = Math.max(60, (y1 - y0) * .5), py = Math.max(36, (y1 - y0) * .45); Object.assign(g, { w: x1 - x0 + 2 * px, bx: x0, by: y0, bw: x1 - x0, bh: y1 - y0 }); Object.assign(d.style, { left: (x0 - px) + 'px', top: (y0 - py) + 'px', width: g.w + 'px', height: (y1 - y0 + 2 * py) + 'px' }); }
      d.style.setProperty('--k', Math.max(o.plate === true ? .2 : +o.plate, behind(g.bx, g.by, g.bw, g.bh)).toFixed(3)); } });
    g.el = make().el;
    if (lineBands) backCaption(g.el, (x, y, w, h) => Math.max(o.plate === true ? .2 : +o.plate, behind(x, y, w, h)));
    return g.el; };
  // opt-in (title.plate = true or a number, README «Reading pass»): the title card's headline on the same soft plate as a recap headline,
  // for a title over a bright picture. Without it the title is made above, exactly as before.
  if (F.title && F.title.plate) { const t = F.title; backed({ at: t.at + .25, out: t.out, plate: t.plate }, '.w', () => headline(t.headline, { x: 160, y: 446, w: 1500, size: 138, at: t.at + .25, out: t.out, gap: .07 })); }
  for (const h of F.headlines || []) backed(h, '.w', () => headline(h.text, { x: h.x ?? 160, y: h.y ?? 420, w: h.w ?? 1300, size: h.size ?? 150, at: h.at, out: h.out, align: h.align, cls: h.cls, accent: h.accent, times: h.times }));
  // Reading pass, opt-in: key lines (a term, a name, a figure, as the voice says it) and lists that build line by line and stay
  // together until the list is done. keys: [{ text, at, out, x, y, size, w, cls, plate }]; lists: [{ items: [{ text, at }], out, x, y,
  // step (line pitch), size, plate }]. Positions are the episode's: a calm, dark part of the frame, never over the subject.
  for (const k of F.keys || []) backed(k, 'span', () => keyText(k.text, { x: k.x ?? 160, y: k.y ?? 160, w: k.w ?? (RD ? Math.min(1700, 1860 - (k.x ?? 160)) : undefined), size: k.size, at: k.at, out: k.out, cls: k.cls, align: k.align }));
  // read mode (owner, 9 Dec: easy to read on a phone): list lines at 48 px or more, wrapped in the list's width; when the next line
  // would pass the foot of the frame (950 px) the list starts again at its top and the earlier lines leave as it appears
  if (RD) for (const L of F.lists || []) { const sz = Math.max(L.size || 0, 48), x = L.x ?? 160, w = L.w ?? Math.min(1700, 1860 - x - 46), y0 = L.y ?? 300, gap = Math.max(10, (L.step ?? 0) - sz * 1.15);
    const est = t => Math.max(1, Math.ceil(t.length * .52 * sz / w)) * sz * 1.4 + Math.max(gap, 22); let y = y0, page = []; const slots = L.items.map(it => ({ it, out: L.out }));
    slots.forEach(s => { const h = est(s.it.text); if (y + h > 950 && page.length) { page.forEach(p => { p.out = Math.min(p.out ?? 1e9, s.it.at - .15); }); page = []; y = y0; } s.y = y; page.push(s); y += h; });
    slots.forEach((s, i) => backed({ ...L, at: s.it.at, out: s.out }, 'span', () => keyText(s.it.text, { x, y: s.y, w, size: sz, at: s.it.at, out: s.out, cls: 'item ' + (L.cls || ''),
      update: (t, d) => { const nx = L.items[i + 1], now = !nx || t < nx.at; if (d._now !== now) { d._now = now; d.classList.toggle('now', now); } } }))); }
  else for (const L of F.lists || []) L.items.forEach((it, i) => backed({ ...L, at: it.at }, 'span', () => keyText(it.text, { x: L.x ?? 160, y: (L.y ?? 300) + i * (L.step ?? 72), w: L.w, size: L.size, at: it.at, out: L.out, cls: 'item ' + (L.cls || ''),
    update: (t, d) => { const nx = L.items[i + 1], now = !nx || t < nx.at; if (d._now !== now) { d._now = now; d.classList.toggle('now', now); } } })));      /* the item being said is marked (accent); the others keep a white rule */
  return { update(t) { for (const u of ups) u(t); }, think: F.think || [] };
}
