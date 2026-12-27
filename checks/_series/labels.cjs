// The judging of in-world labels (ported from the series' tools/labels.cjs, analyse(), lines 35-60). It takes the samples of
// page.cjs labelsPass() and finds:
//   blank    a label in frame, lit and seen, that carries nothing: no texture, or marks too faint or small to show (the frame
//            there is nearly uniform). It reads as text that failed to appear.
//   sheets   the same on a piece larger than a label (a sheet of paper): listed, not counted
//   under    in-world words the voice is talking about whose letters are under the floor while no page text carries them
//   focus    the same words outside the sharp range of the shot's depth of field
//   covered  the same words hidden behind something solid (not in the series' gate: its cold reviews found it, FAULTS_es.md 3)
// A label counts when it offends for `min_dur` seconds or more in all. Used by checks/labels_blank.cjs and inworld_legible.cjs.
'use strict';
const C = require('./common.cjs');
const { DEFAULT_PARAMS } = require('../_look.cjs');
const { talkers, LABELS_PASS } = require('./page.cjs');

const LABELS = {
  ...LABELS_PASS,
  label_max: 0.16,      // labels.cjs:15    LABEL_MAX: a blank piece longer than 16 cm is a sheet, listed and not counted
  lit: 0.22,            // labels.cjs:15    LIT: the brightest quarter of the label's pixels, 0..1; darker is not judged
  blank_spread: 0.08,   // labels.cjs:15    BLANK_SPREAD: marks whose pixels spread less than this do not show
  blank_mean: 0.3,      // labels.cjs:15    BLANK_MEAN: a blank label is at least this bright on average
  min_dur: 1.0,         // labels.cjs:15    MIN_DUR: seconds in all before a label counts
  seen: 0.6,            // labels.cjs:15    SEEN: share of a label's points with nothing solid in front
  infrac: 0.5,          // labels.cjs:15    INFRAC: share of the label inside the frame
  coc_px: 3,            // labels.cjs:15    COC_PX: a blur circle over 3 px
  coc_share: 0.15,      // labels.cjs:15    COC_FRAC: and over 15 % of the letters' em is out of focus
  floor_world: DEFAULT_PARAMS.floor_world,   // gatelib.cjs:117  FLOOR.world: in-world letters, em in px at 1080p (owner, 9 Dec: readable on a phone); the theme's type.floors.label, 44 in the default theme
  phone_width: 400,     // gatelib.cjs:117  FLOOR.phone_width
};

// S: the samples; T: time.json; step: seconds between samples; p: params; W: the episode's waivers
//   W.blank_ok  { "<label id>": "why it is blank on purpose" }
//   W.read_ok   [{ id, span: [from, to], reason }]  words already read large and echoed that then only stay in the background
// A waiver counts only with its reason in words (and a read_ok with its span): one without is listed as ignored and waives
// nothing.
function analyse(S, T, step, p, W = {}) {
  const ignored = [];
  const OK = {};
  for (const [k, v] of Object.entries(C.isObject(W.blank_ok) ? W.blank_ok : {})) {
    if (C.reason(v) && k.trim()) OK[k] = v;
    else ignored.push('waiver ignored (blank_ok «' + k + '» gives no reason in words)');
  }
  const READ = [];
  for (const x of Array.isArray(W.read_ok) ? W.read_ok : []) {
    const fits = C.isObject(x) && typeof x.id === 'string' && Array.isArray(x.span) && x.span.length === 2
      && x.span.every(Number.isFinite) && C.reason(x.reason);
    if (fits) READ.push(x);
    else ignored.push('waiver ignored (read_ok needs { id, span: [from, to], reason }): ' + JSON.stringify(x).slice(0, 100));
  }
  if (W.blank_ok !== undefined && !C.isObject(W.blank_ok)) ignored.push('waiver ignored (blank_ok must be { "<label id>": "the reason" })');
  if (W.read_ok !== undefined && !Array.isArray(W.read_ok)) ignored.push('waiver ignored (read_ok must be a list)');
  const wasRead = (id, t) => READ.some(x => x.id === id && t >= x.span[0] && t <= x.span[1]);
  const waived = id => Object.keys(OK).some(k => id === k || id.startsWith(k + '#') || id.startsWith(k + ' '));
  const { talk, echo } = talkers(T, p);
  const B = {};
  const SH = {};
  const U = {};
  const F = {};
  const CV = {};
  const seenText = {};
  const add = (M, k, o) => {
    const r = M[k] || (M[k] = { ...o, dur: 0, n: 0 });
    r.dur += step;
    r.n++;
    return r;
  };
  for (const s of S) {
    for (const l of s.labels) {
      const sideOk = Math.min(l.rect[2] - l.rect[0], l.rect[3] - l.rect[1]) >= p.min_side;
      const lit = l.lum && l.lum.top >= p.lit;
      const seen = (l.seen ?? 1) >= p.seen && l.infrac >= p.infrac;
      // covered: words in frame, depth-tested and found behind something, while the voice talks about them and no page text echoes
      if (l.kind === 'text' && l.seen !== undefined && l.seen < p.seen && l.infrac >= p.infrac) {
        const text = l.runs.map(r => r.s).join(' ');
        if (talk(s.t, text) && !echo(s.texts, text)) {
          const o = add(CV, l.id + ' | ' + text, { id: l.id, s: text, first: s.t });
          if (!o.worst || l.seen < o.worst.seen) o.worst = { t: s.t, shot: s.shot, seen: l.seen };
        }
      }
      if (!seen || !lit) continue;
      if ((l.kind === 'plain' || l.kind === 'marks') && sideOk && l.lum.mean >= p.blank_mean && (l.kind === 'plain' || l.lum.spread < p.blank_spread)) {
        const sheet = l.size_m[2] > p.label_max;
        const r = add(sheet ? SH : B, l.id, { id: l.id, kind: l.kind, mat: l.mat, size_m: l.size_m, first: s.t, shot: s.shot });
        if (!r.best || (l.rect[3] - l.rect[1]) > r.best.h) {
          r.best = { t: s.t, shot: s.shot, h: +(l.rect[3] - l.rect[1]).toFixed(0), rect: l.rect, lum: l.lum };
        }
      }
      if (l.kind !== 'text') continue;
      // one label = all the words its texture carries (the lines of a plate, a sheet's title): judged together
      const runs = l.runs.filter(r => r.at[0] >= 0 && r.at[0] <= C.STAGE.w && r.at[1] >= 0 && r.at[1] <= C.STAGE.h);
      if (!runs.length) continue;
      const text = l.runs.map(r => r.s).join(' ');
      const em = Math.min(...runs.map(r => r.em));
      const cc = Math.max(...runs.map(r => r.coc));
      const k = l.id + ' | ' + text;
      const rel = talk(s.t, text);
      const ech = echo(s.texts, text);
      const st = seenText[k] || (seenText[k] = { id: l.id, s: text, max: 0, rel: 0 });
      if (em > st.max) {
        st.max = em;
        st.tmax = s.t;
      }
      if (rel) st.rel += step;
      if (!rel || ech) continue;
      if (em < p.floor_world) {
        if (wasRead(l.id, s.t)) continue;
        const o = add(U, k, { id: l.id, s: text });
        if (!o.worst || em < o.worst.em) o.worst = { t: s.t, shot: s.shot, em };
      } else if (cc > Math.max(p.coc_px, p.coc_share * em)) {
        const o = add(F, k, { id: l.id, s: text });
        if (!o.worst || cc > o.worst.coc) {
          o.worst = { t: s.t, shot: s.shot, em, coc: cc, focus: s.cam.focus, fstop: s.cam.fstop, depth: Math.max(...runs.map(r => r.depth)) };
        }
      }
    }
  }
  // the places of one repeated mesh (ten alike cards) are one finding
  const fold = M => {
    const o = {};
    for (const x of Object.values(M)) {
      const k = x.id.split('#')[0];
      const r = o[k];
      if (!r) {
        o[k] = { ...x, id: k, inst: x.id.includes('#') ? 1 : 0 };
        continue;
      }
      r.inst++;
      r.dur = Math.max(r.dur, x.dur);
      if (x.best && (!r.best || x.best.h > r.best.h)) r.best = x.best;
      if (x.worst && (!r.worst || (x.worst.em ?? 0) < (r.worst.em ?? 0))) r.worst = x.worst;
      r.first = Math.min(r.first ?? 1e9, x.first ?? 1e9);
    }
    return o;
  };
  const keep = M => Object.values(fold(M))
    .filter(x => x.dur >= p.min_dur - 1e-6 && !waived(x.id))
    .sort((a, b) => (a.first ?? a.worst.t) - (b.first ?? b.worst.t));
  const ph = px => C.phone(px, p.phone_width);
  const blank = keep(B);
  const sheets = keep(SH);
  const under = keep(U);
  const focus = keep(F);
  const covered = keep(CV);
  const mmList = v => v.slice(1).map(x => Math.round(x * 1000)).join(' x ');
  const why = x => (x.kind === 'plain' ? 'no texture: a ' + x.mat + ' label ' + mmList(x.size_m) + ' mm' : 'marks too faint to show, spread ' + x.best.lum.spread);
  const text = {
    blank: blank.map(x => `BLANK ${C.mm(x.best.t)} ${x.best.shot} ${x.id}${x.inst > 1 ? ' (' + x.inst + ' alike)' : ''} (${why(x)}), ${x.best.h} px tall on screen, lit ${x.dur.toFixed(1)} s from ${C.mm(x.first)}`),
    sheets: sheets.map(x => `SHEET ${C.mm(x.best.t)} ${x.best.shot} ${x.id} reads blank (a sheet, not counted: ${x.kind === 'plain' ? 'no texture' : 'marks too faint to show, spread ' + x.best.lum.spread}), ${x.best.h} px tall, lit ${x.dur.toFixed(1)} s`),
    under: under.map(x => `UNDER ${C.mm(x.worst.t)} ${x.worst.shot} «${x.s}» on ${x.id}: in-world text ${x.worst.em} px at ${C.mm(x.worst.t)} (phone ${ph(x.worst.em)} px), ${x.dur.toFixed(1)} s unread with no page echo`),
    focus: focus.map(x => `FOCUS ${C.mm(x.worst.t)} ${x.worst.shot} «${x.s}» on ${x.id}: blur ${x.worst.coc} px on ${x.worst.em} px letters at ${x.worst.depth} m, focus ${(+x.worst.focus).toFixed(2)} m f/${x.worst.fstop}, ${x.dur.toFixed(1)} s with no page echo`),
    covered: covered.map(x => `COVERED ${C.mm(x.worst.t)} ${x.worst.shot} «${x.s}» on ${x.id}: behind something solid (${Math.round(x.worst.seen * 100)} % seen) while the voice talks about it, ${x.dur.toFixed(1)} s with no page echo`),
    words: Object.values(seenText).sort((a, b) => a.tmax - b.tmax).map(x => `  ${String(x.max).padStart(6)} px (phone ${String(ph(x.max)).padStart(5)}) at ${C.mm(x.tmax)}  ${x.rel.toFixed(1).padStart(5)} s  «${x.s.slice(0, 60)}» ${x.id}`),
    waived: [
      ...READ.map(x => `waived (already read, ${x.span.join('-')} s) ${x.id}: ${x.reason}`),
      ...Object.entries(OK).map(([k, v]) => `waived (blank on purpose) ${k}: ${v}`),
      ...ignored,
    ],
  };
  return { blank, sheets, under, focus, covered, words: Object.values(seenText), text, ignored };
}

module.exports = { LABELS, analyse };
