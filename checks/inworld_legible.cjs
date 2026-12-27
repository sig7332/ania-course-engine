// Lesson check: in-world words that carry the lesson are large and sharp enough to read (RULES.md, rule 3). Ported from the
// series' tools/labels.cjs (the UNDER FLOOR and OUT OF FOCUS rules; tools/gate.py:36 «no in-world lesson text under the floor
// or out of focus without a page echo»).
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=en --only=inworld_legible --project=<project.json>
//
// It judges the same samples as labels_blank (taken once). In-world words count when the voice is talking about them: their
// words are in a take from `talk_before` seconds before to `talk_after` seconds after the moment. They are excused while a
// page text carries the same words (an echo).
//   under   their letters are under `floor_world` (em 44 px at 1080p, 9.2 px on a 400 px wide phone)
//   focus   they are outside the sharp range of the shot's depth of field as it goes to the path tracer: a blur circle over
//           `coc_px` px and over `coc_share` of the letters' em
// A label counts after `min_dur` seconds in all. Words already read large and echoed, which then only stay in the background,
// are waived for a span in <episode>/gate.json: { "read_ok": [{ "id": "<label id>", "span": [from, to], "reason": "..." }] }.
'use strict';
const C = require('./_series/common.cjs');
const { labelsPass } = require('./_series/page.cjs');
const { LABELS, analyse } = require('./_series/labels.cjs');

const DEFAULTS = {
  ...LABELS,   // every threshold, each with the series line it came from: checks/_series/labels.cjs and page.cjs
};

async function run(ctx) {
  const p = C.settle(ctx, DEFAULTS);
  if (C.skipped(ctx, p)) return C.skip(ctx, 'inworld_legible', p);
  const { T } = C.film(ctx);
  const D = await labelsPass(ctx, p);
  const A = analyse(D.samples, T, D.step, p, C.waivers(ctx, p));
  const count = A.under.length + A.focus.length;
  return C.verdict(ctx, 'inworld_legible', {
    params: p,
    pass: count === 0,
    count,
    detail: `under floor: ${A.under.length}, out of focus: ${A.focus.length} (floor: em ${p.floor_world} px at 1080p = ${C.phone(p.floor_world, p.phone_width)} px on a ${p.phone_width} px wide phone; `
      + `only words the voice is talking about, with no page text carrying them)`
      + (A.ignored.length ? `; waivers ignored for want of a reason: ${A.ignored.length}` : '') + C.scope(D),
    findings: [...A.text.under, ...A.text.focus],
    listed: A.text.words,
    lines: [...A.text.under, ...A.text.focus, 'in-world words seen (largest on screen; s = seconds the voice talks about them):', ...A.text.words, ...A.text.waived],
    data: { under: A.under, focus: A.focus, words: A.words, moments: D.samples.length, drawn: D.drawn, step: D.step, plates: D.plates },
  });
}

module.exports = {
  id: 'inworld_legible',
  about: 'In-world words the voice is talking about are over the type floor and in focus, or a page text carries them.',
  DEFAULTS,
  run,
};
