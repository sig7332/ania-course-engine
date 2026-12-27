// Lesson check: no chapter marker announces the next part while the last take of the part before it is still being said
// (RULES.md, rule 3). Ported from the series' tools/overtext.cjs (the CHAPTER EARLY rule; tools/gate.py:38). It fits none of
// the six named checks, so it has its own name.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=en --only=chapter_early --project=<project.json>
//
// A marker is the marker card or the label beside the progress line. Its part is the script section whose on-screen texts
// carry the marker's words; the takes of a part are those whose `part` is that section (s01, s02 ...). It reads the type layer
// only: no frame is drawn.
'use strict';
const C = require('./_series/common.cjs');
const { labelsPass, LABELS_PASS } = require('./_series/page.cjs');
const { EARLY, chapterEarly } = require('./_series/overtext.cjs');

const DEFAULTS = {
  ...LABELS_PASS,   // step, from, to of the samples: checks/_series/page.cjs
  ...EARLY,         // text_opacity, slack, kinds: checks/_series/overtext.cjs
};

async function run(ctx) {
  const p = C.settle(ctx, DEFAULTS);
  if (C.skipped(ctx, p)) return C.skip(ctx, 'chapter_early', p);
  const { T, SC } = C.film(ctx);
  const D = await labelsPass(ctx, p, { draw: false });
  const R = chapterEarly(D, T, SC, p);
  const findings = R.early.map(x => `EARLY ${C.mm(x.at)} ${x.shot} ${x.kind === 'chapcard' ? 'marker card' : 'progress label'} «${x.text}» while ${x.prev} (the last take before part ${x.part}) runs to ${C.mm(x.prevEnd)}`);
  return C.verdict(ctx, 'chapter_early', {
    params: p,
    pass: R.early.length === 0,
    count: R.early.length,
    detail: `CHAPTER EARLY: ${R.early.length} (${R.markers} markers seen)` + C.scope(D),
    findings,
    data: { early: R.early, markers: R.markers },
  });
}

module.exports = {
  id: 'chapter_early',
  about: 'A chapter marker does not come on screen while the last take of the part before it is still being said.',
  DEFAULTS,
  run,
};
