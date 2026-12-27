// Lesson check: page text does not lie over in-world words or over other page text (RULES.md, rule 3). Ported from the
// series' tools/overtext.cjs (OVER WORDS; tools/gate.py:38), tools/legible.cjs with tools/page_boxes.cjs (OVERLAP;
// tools/gate.py:42) and tools/pageover.cjs (collisions that last, which the series ran on its Spanish films).
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=en --only=overtext --project=<project.json>
//
//   over words   a page text box (a headline's word, a key or list line, a chapter marker, a pin, a label) crossing the
//                screen box of in-world words that are lit, seen and big enough to show as letters, for `min_samples` samples
//                running or more. A single sample is listed as a note: a moving pin brushing past.
//   overlap      the letters of two page texts sharing some area at any sample (every `overlap.step` seconds)
//   sustained    with params.sustained.on: the same, at a lower opacity floor and with one box per line of text, counted when
//                it lasts `sustained.min_samples` samples running; shorter ones are listed
'use strict';
const C = require('./_series/common.cjs');
const { labelsPass, boxesPass, LABELS_PASS, BOXES_PASS } = require('./_series/page.cjs');
const { OVER, overWords, group } = require('./_series/overtext.cjs');
const B = require('./_series/boxes.cjs');

const DEFAULTS = {
  ...LABELS_PASS,       // the pass over in-world labels: checks/_series/page.cjs
  ...OVER,              // the crossing of page text and in-world words: checks/_series/overtext.cjs
  resolve_wrapped: true,    // overtext.cjs:64  wrapped type is judged by the boxes of its own lines, read from the page
  overlap: {
    on: true,
    step: BOXES_PASS.step,        // legible.cjs:11   0.5 s
    floor: BOXES_PASS.floor,      // legible.cjs:15   texts over 0.3 opaque
    line_boxes: false,
  },
  sustained: {
    on: false,                    // pipeline.cjs:171 the series ran it on its Spanish films only: by_lang turns it on
    step: 0.25,                   // pipeline.cjs:172 --step=0.25
    floor: 0.1,                   // es_probe.cjs:66  texts over 0.1 opaque
    line_boxes: true,             // es_probe.cjs:66  one box per line of a key or list line
    min_samples: 2,               // pageover.cjs:23  a collision at two samples running or more
  },
};

async function run(ctx) {
  const p = C.settle(ctx, DEFAULTS);
  if (C.skipped(ctx, p)) return C.skip(ctx, 'overtext', p);
  // the two page-text passes have their own params, read as strictly as the check's
  const ov = { ...DEFAULTS.overlap, ...C.checkParams(p.overlap, { ...DEFAULTS.overlap, samples: null }, 'overlap') };
  const su = { ...DEFAULTS.sustained, ...C.checkParams(p.sustained, { ...DEFAULTS.sustained, samples: null }, 'sustained') };
  const passes = [];
  const D = await labelsPass(ctx, p);
  passes.push(D);
  const O = await overWords(ctx, D, p);
  const over = group(O.bad);
  const notes = group(O.notes);
  const words = x => [...x.words].slice(0, 4).join(', ') + (x.words.size > 4 ? ' and ' + (x.words.size - 4) + ' more' : '');
  const findings = over.map(x => `OVER ${C.mm(x.from)} to ${C.mm(x.to)} ${x.shot} ${x.kind} «${x.text.slice(0, 50)}» over ${words(x)} (letters up to ${x.em} px)`);
  const listed = notes.map(x => `(note) ${C.mm(x.from)} to ${C.mm(x.to)} ${x.shot} ${x.kind} «${x.text.slice(0, 50)}» brushes ${[...x.words].slice(0, 3).join(', ')} in single samples`);
  if (O.outer) listed.push('NOTE some wrapped page texts could not be matched to the page: judged by their outer boxes');
  let overlap = [];
  if (ov.on) {
    const window = { from: p.from, to: p.to };
    const S = await boxesPass(ctx, { ...window, step: ov.step, floor: ov.floor, line_boxes: ov.line_boxes, bright: false, samples: ov.samples || null });
    passes.push(S);
    overlap = B.stretches(S.samples, S.step, p).filter(x => x.what === 'OVERLAP');
    findings.push(...overlap.map(B.line));
  }
  let lasting = [];
  let brief = [];
  if (su.on) {
    const window = { from: p.from, to: p.to };
    const S = await boxesPass(ctx, { ...window, step: su.step, floor: su.floor, line_boxes: su.line_boxes, bright: false, samples: su.samples || null });
    passes.push(S);
    const runs = B.sustained(S.samples);
    lasting = runs.filter(r => r.count >= su.min_samples);
    brief = runs.filter(r => r.count < su.min_samples);
    const say = r => `${r.shot} ${C.mm(r.from)} to ${C.mm(r.to)} ${r.kinds.join('/')} ${r.text}`;
    findings.push(...lasting.map(r => 'COLLISION ' + say(r)));
    listed.push(...brief.map(r => '(note) collision in a single sample ' + say(r)));
  }
  const count = over.length + overlap.length + lasting.length;
  return C.verdict(ctx, 'overtext', {
    params: p,
    pass: count === 0,
    count,
    detail: `OVER IN-WORLD WORDS: ${over.length} (${notes.length} single-sample notes); OVERLAP ${ov.on ? overlap.length : 'not run'}`
      + (su.on ? `; lasting collisions ${lasting.length}, single ${brief.length}` : '') + C.scope(...passes),
    findings, listed, lines: [...findings, ...listed],
    data: { over: O.bad, notes: O.notes, overlap, sustained: lasting, isolated: brief, moments: D.samples.length, drawn: D.drawn },
  });
}

module.exports = {
  id: 'overtext',
  about: 'Page text does not lie over lit in-world words, and the letters of two page texts never share the same place.',
  DEFAULTS,
  run,
};
