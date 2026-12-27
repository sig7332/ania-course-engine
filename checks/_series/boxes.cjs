// The judging of page text by its boxes (ported from the series' tools/page_boxes.cjs pairs() and judge(), tools/legible.cjs
// and tools/pageover.cjs). It takes the samples of page.cjs boxesPass():
//   pairs()      two texts whose letters share some area
//   judge()      for one moment: EDGE (letters closer than 24 px to an edge of the frame), SMALL (type under the floor),
//                BRIGHT (the ground behind the letters brighter than the threshold), OVERLAP (pairs)
//   stretches()  the offences of all moments merged into stretches of time
//   sustained()  pairs that last `min_samples` samples running or more
//
// The type floors are the theme's (type.floors.label and type.floors.list, less the series' half pixel): the numbers
// below are the default theme's, and a check's settle() lays the film's own over them (checks/_look.cjs).
'use strict';
const C = require('./common.cjs');
const { DEFAULT_PARAMS } = require('../_look.cjs');

const BOXES = {
  ground: 0.42,         // legible.cjs:11   LUM: the brightest quarter of the pixels behind the letters, 0..1, after any backing
  floor_page: DEFAULT_PARAMS.floor_page,   // gatelib.cjs:117  FLOOR.page: page type 44 px at 1080p (owner, 9 Dec: easy to read on a phone); 43.5 in the default theme
  floor_list: DEFAULT_PARAMS.floor_list,   // gatelib.cjs:117  FLOOR.list: list lines 48 px; 47.5 in the default theme
  edge_margin: 24,      // gatelib.cjs:122  px from the frame's edge
  bright_exempt: ['word'],      // page_boxes.cjs:112  dark words printed on paper are not judged for ground
  small_exempt: ['headline'],   // page_boxes.cjs:113  a headline is never small
  list_kinds: ['item'],         // page_boxes.cjs:113  the kinds that are list lines
};

const FRAME = [0, 0, C.STAGE.w, C.STAGE.h];

// page_boxes.cjs:96-106.  Only intersecting text boxes obscure one another; decorations and soft backings do not count.
function pairs(items) {
  const found = [];
  const ink = items.map(a => a.parts.filter(p => p.type === 'text'));
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (!ink[i].some(x => ink[j].some(y => C.cross(x.b, y.b)))) continue;
      const a = items[i];
      const b = items[j];
      found.push({
        key: [a.id, b.id].sort((x, y) => x - y).join('/'),
        kinds: [a.kind, b.kind],
        text: a.text + ' / ' + b.text,
        parts: ['text', 'text'],
      });
    }
  }
  return found;
}

// page_boxes.cjs:108-117.  Returns a list of [what, text, value...].
function judge(items, params) {
  const p = { ...BOXES, ...params };
  const bad = [];
  for (const a of items) {
    if (a.parts.some(q => q.type !== 'backing' && C.cross(q.b, FRAME) && C.edge(q.b, p.edge_margin))) bad.push(['EDGE', a.text]);
    if (a.lum > p.ground && !p.bright_exempt.includes(a.kind)) bad.push(['BRIGHT', a.text, a.lum, a.raw, a.plate]);
    if (a.size < (p.list_kinds.includes(a.kind) ? p.floor_list : p.floor_page) && !p.small_exempt.includes(a.kind)) bad.push(['SMALL', a.text, a.size]);
  }
  for (const q of pairs(items)) bad.push(['OVERLAP', q.text + ' (' + q.parts.join('/') + ')']);
  return bad;
}

// legible.cjs:20-21.  samples: [{t, id, items}]; an offence of the same text in the same shot at the next sample joins its stretch.
function stretches(samples, step, params) {
  const runs = {};
  for (const s of samples) {
    const bad = judge(s.items, params);
    for (const b of bad) {
      const k = b[0] + ' | ' + b[1] + ' | ' + s.id;
      const R = runs[k] || (runs[k] = { what: b[0], text: b[1], shot: s.id, from: s.t, to: s.t, worst: b[2] ?? null });
      if (s.t - R.to > step * 1.5) {
        runs[k + ' @' + s.t] = { what: b[0], text: b[1], shot: s.id, from: s.t, to: s.t, worst: b[2] ?? null };
        continue;
      }
      R.to = s.t;
      if (typeof b[2] === 'number') R.worst = Math.max(R.worst ?? 0, b[2]);
    }
  }
  return Object.values(runs).sort((a, b) => a.from - b.from);
}

function line(x) {
  return `${x.what} ${C.mm(x.from)} to ${C.mm(x.to)} ${x.shot} ${x.text}${x.worst !== null ? ' (' + x.worst + ')' : ''}`;
}

// pageover.cjs:4-18.  A pair of texts that collide at one sample and the next is one run; count is its number of samples.
function sustained(samples) {
  const runs = [];
  let active = new Map();
  for (const s of samples) {
    const next = new Map();
    for (const hit of pairs(s.items)) {
      let r = active.get(hit.key);
      if (!r) {
        r = { ...hit, shot: s.shot ?? s.id, from: s.t, count: 0 };
        runs.push(r);
      }
      r.to = s.t;
      r.count++;
      next.set(hit.key, r);
    }
    active = next;
  }
  return runs;
}

module.exports = { BOXES, FRAME, pairs, judge, stretches, line, sustained };
