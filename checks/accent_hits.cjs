// Lesson check: the word a headline is asked to accent is a word of that headline (RULES.md, rule 3). Ported from the series'
// tools/es_checks.cjs (the ACCENT rule, which the series lists and does not block on). It fits none of the six named checks.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=es --only=accent_hits --project=<project.json>
//
// An episode names the key word of a recap headline; the page colours the word of the headline that equals it. When the
// headline's text comes from another language's script, the named word may not be in it and nothing is coloured.
// It lists and passes unless params.blocks is set.
'use strict';
const { make } = require('./_series/probecheck.cjs');
const { accents } = require('./_series/takes.cjs');

module.exports = make({
  id: 'accent_hits',
  about: 'Every accent word asked for a headline is a word of that headline in this language.',
  blocks: false,   // es_checks.cjs:204  report only
  rule({ D }) {
    const bad = accents(D);
    return { findings: bad.map(x => 'accent word not in its headline: ' + x), detail: `ACCENT ${bad.length} (${(D.accents || []).length} headlines with an accent)` };
  },
});
