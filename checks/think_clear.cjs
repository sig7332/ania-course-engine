// Lesson check: during a pause to think, nothing is on screen but the question (RULES.md, rule 3). Ported from the series'
// tools/es_checks.cjs (the THINK rule; tools/pipeline.cjs:170-179 fails the gate on it). It fits none of the six named
// checks, so it has its own name.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=es --only=think_clear --project=<project.json>
//
// The pauses are the page's own (its think furniture), the silences of time.json marked as a pause or of `think_min` seconds
// or more, and any take that ends on a question mark and is followed by `question_gap` seconds of silence. In a pause, a page
// text is allowed when it is furniture (the mark, chapter markers, the guide label, the pause's own label), a whole question
// (`question_pattern`), or a pin that was already there with the question and names one of the cases the question is about.
// The words of the language (how a question is written, how the voice says «%») are params; the defaults are Spanish.
'use strict';
const { make } = require('./_series/probecheck.cjs');
const { THINK, think } = require('./_series/takes.cjs');

module.exports = make({
  id: 'think_clear',
  about: 'During a pause to think only the question, its cases and the fixed furniture are on screen.',
  blocks: true,   // pipeline.cjs:177  a PASS line is required
  defaults: { ...THINK, furniture_kinds: ['mark', 'chapter', 'chapcard', 'guide'] },   // es_checks.cjs:100
  rule({ D, T }, p) {
    const R = think(T, D, p);
    return {
      findings: R.bad.map(x => 'on screen in the pause from ' + x),
      detail: `THINK ${R.bad.length} (${R.pauses.length} pauses)`,
      data: { pauses: R.pauses },
    };
  },
});
