// Lesson check: no moment of the film is written as a bare number of seconds (RULES.md, rule 3). Ported from the series'
// tools/es_checks.cjs and tools/es_probe.cjs (the LITERAL rule; tools/pipeline.cjs:170-179 fails the gate on it). It fits
// none of the six named checks, so it has its own name.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=es --only=timing_literal --project=<project.json>
//
// The recorded voice sets the clock, and it is another clock in every language. An `at:` or `out:` in the episode's sources
// that is a bare number over `literal_min` seconds is a moment of one language's film; in another language it lands on the
// wrong word. The probe logs each such number when the page really uses that expression (the other branch of a choice
// between languages is not counted). Each finding names the file, the line, the field and the number.
'use strict';
const { make } = require('./_series/probecheck.cjs');

module.exports = make({
  id: 'timing_literal',
  about: 'No `at:` or `out:` of the episode is a bare number of seconds: every moment comes from the voice.',
  blocks: true,   // pipeline.cjs:177  a PASS line is required
  rule({ D }) {
    const bad = D.literal || [];
    return { findings: bad.map(x => 'a moment written as a number: ' + x), detail: `LITERAL ${bad.length}` };
  },
});
