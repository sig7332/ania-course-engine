// Lesson check: a take's text is on screen from its start and gone when the voice moves on (RULES.md, rule 3). Ported from
// the series' tools/es_page_checks.cjs (the TAKE_IN and TAKE_OUT rules, which the series lists for the reviewer and does not
// block on; faults its cold reviews found: FAULTS_es.md 4 and 5). It fits none of the six named checks.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=es --only=take_text --project=<project.json>
//
//   in    no caption that carries the take's words (the narration, a stretch of it of three words or more, or a show string
//         of its spoken entries) within `in_by` seconds of the take's start
//   out   a caption the take brought, or one that carries its words, still visible at the take's end
// It lists and passes unless params.blocks is set.
'use strict';
const { make } = require('./_series/probecheck.cjs');
const { takeChecks } = require('./_series/takes.cjs');

module.exports = make({
  id: 'take_text',
  about: 'A take\'s words are on screen within a second of its start, and its captions are gone when the voice moves on.',
  blocks: false,   // es_checks.cjs:204  report only
  defaults: {
    in_by: 1,           // es_page_checks.cjs:86
    in_opacity: 0.5,    // es_page_checks.cjs:67
    out_opacity: 0.1,   // es_page_checks.cjs:91
  },
  rule({ D, T, SC, spoken }, p) {
    const R = takeChecks(T, SC, spoken, D, p);
    return {
      findings: [...R.TAKE_IN.map(x => 'IN ' + x), ...R.TAKE_OUT.map(x => 'OUT ' + x)],
      detail: `TAKE_IN ${R.TAKE_IN.length}, TAKE_OUT ${R.TAKE_OUT.length}`,
      data: { take_in: R.TAKE_IN, take_out: R.TAKE_OUT },
    };
  },
});
