// Lesson check: every page text is inside the frame and at the type floor (RULES.md, rule 3). Ported from the series' reading
// pass, tools/legible.cjs with tools/page_boxes.cjs (EDGE, SMALL, BRIGHT; tools/gate.py:41-42 «legible: 0 overlap, 0 edge,
// 0 small»). The reading pass's OVERLAP is judged by the check overtext. EDGE and SMALL fit none of the six named checks, so
// they have their own name.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=en --only=page_legible --project=<project.json>
//
// Every `step` seconds, for every page text on screen (headline, key, list line, label, pin, mark, guide label):
//   EDGE     a visible part of it closer than `edge_margin` px to an edge of the frame
//   SMALL    its type under the floor (`floor_page`, list lines `floor_list`; a headline is never small)
//   BRIGHT   the ground behind its letters on the drawn frame, after any soft backing, over `ground`. Listed, never counted:
//            the series judges it by eye. With params.bright false nothing is drawn and BRIGHT is not read.
// Offences are merged into stretches of time.
'use strict';
const C = require('./_series/common.cjs');
const { boxesPass, BOXES_PASS } = require('./_series/page.cjs');
const B = require('./_series/boxes.cjs');

const DEFAULTS = {
  ...BOXES_PASS,    // step, from, to, plates, pr, floor, bright: checks/_series/page.cjs
  ...B.BOXES,       // ground, floor_page, floor_list, edge_margin and the exempt kinds: checks/_series/boxes.cjs
};

async function run(ctx) {
  const p = C.settle(ctx, DEFAULTS);
  if (C.skipped(ctx, p)) return C.skip(ctx, 'page_legible', p);
  const S = await boxesPass(ctx, p);
  const list = B.stretches(S.samples, S.step, p);
  const of = what => list.filter(x => x.what === what);
  const edge = of('EDGE');
  const small = of('SMALL');
  const bright = of('BRIGHT');
  const count = edge.length + small.length;
  return C.verdict(ctx, 'page_legible', {
    params: p,
    pass: count === 0,
    count,
    detail: `EDGE ${edge.length}, SMALL ${small.length}, BRIGHT ${S.bright ? bright.length + ' (listed, judged by eye)' : 'not read'}; `
      + `${S.samples.length} moments every ${S.step} s; type floor ${Math.ceil(p.floor_page)} px, lists ${Math.ceil(p.floor_list)} px` + C.scope(S),
    findings: [...edge, ...small].map(B.line),
    listed: bright.map(B.line),
    lines: [...edge, ...small, ...bright].map(B.line),
    data: { edge, small, bright, moments: S.samples.length, step: S.step, plates: S.plates, bright_read: S.bright },
  });
}

module.exports = {
  id: 'page_legible',
  about: 'Every page text is inside the frame and at the type floor; text over a bright ground is listed for the reviewer.',
  DEFAULTS,
  run,
};
