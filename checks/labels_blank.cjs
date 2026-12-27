// Lesson check: no sign, plate or card in the picture is blank (RULES.md, rule 3). Ported from the series' tools/labels.cjs
// (the BLANK rule; tools/gate.py:34-35 «no blank in-world labels»).
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=en --only=labels_blank --project=<project.json>
//
// Every `step` seconds every in-world label in frame is found: a mesh whose texture carries words or marks, or a small flat
// piece of a label material (paper, manila, card) with no texture at all. Each is projected through the shot's camera, tested
// against the depth of the solid set and measured on the drawn frame (over its plates where they exist).
//   blank    a label that is lit, seen and big enough to show, and carries nothing: no texture, or marks too faint to show.
//            It reads as text that failed to appear. Counted after `min_dur` seconds in all.
//   sheets   the same on a piece longer than `label_max` (a sheet of paper): listed, not counted
//   covered  words the voice is talking about that sit behind something solid with no page text carrying them: listed; counted
//            only with params.covered_counts (the series' gate does not judge it; its cold reviews found it, FAULTS_es.md 3)
// A label that is blank on purpose is waived in <episode>/gate.json: { "blank_ok": { "<label id>": "the reason" } }.
'use strict';
const C = require('./_series/common.cjs');
const { labelsPass } = require('./_series/page.cjs');
const { LABELS, analyse } = require('./_series/labels.cjs');

const DEFAULTS = {
  ...LABELS,              // every threshold, each with the series line it came from: checks/_series/labels.cjs and page.cjs
  covered_counts: false,  // not a rule of the series' gate: listed only, unless the standard says it blocks
};

async function run(ctx) {
  const p = C.settle(ctx, DEFAULTS);
  if (C.skipped(ctx, p)) return C.skip(ctx, 'labels_blank', p);
  const { T } = C.film(ctx);
  const D = await labelsPass(ctx, p);
  const A = analyse(D.samples, T, D.step, p, C.waivers(ctx, p));
  const count = A.blank.length + (p.covered_counts ? A.covered.length : 0);
  return C.verdict(ctx, 'labels_blank', {
    params: p,
    pass: count === 0,
    count,
    detail: `LABELS blank: ${A.blank.length}; sheets that read blank (listed): ${A.sheets.length}; words covered while named (${p.covered_counts ? 'counted' : 'listed'}): ${A.covered.length}; `
      + `${D.samples.length} moments every ${D.step} s, plates ${D.plates ? 'on' : 'off'}${D.drawn === null ? '' : ', ' + D.drawn + ' drawn'}`
      + (A.ignored.length ? `; waivers ignored for want of a reason: ${A.ignored.length}` : '') + C.scope(D),
    findings: [...A.text.blank, ...(p.covered_counts ? A.text.covered : [])],
    listed: [...A.text.sheets, ...(p.covered_counts ? [] : A.text.covered), ...A.text.waived],
    lines: [...A.text.blank, ...A.text.covered, ...A.text.sheets, ...A.text.waived],
    data: { blank: A.blank, sheets: A.sheets, covered: A.covered, moments: D.samples.length, drawn: D.drawn, step: D.step, plates: D.plates },
  });
}

module.exports = {
  id: 'labels_blank',
  about: 'No sign, plate or card in the picture is blank while it is lit and in view; words covered while the voice names them are listed.',
  DEFAULTS,
  run,
};
