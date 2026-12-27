// Lesson check: the same words are not on screen twice (RULES.md, rule 3). Ported from the series' tools/es_checks.cjs (the
// DUP rule, which the series lists and does not block on; FAULTS_es.md 8). It fits none of the six named checks.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=es --only=duplicate_text --project=<project.json>
//
// A page text whose words are also another page text at the same moment, or also readable in-world words, for `min_dur`
// seconds or more. In-world words are read only when frames are drawn (params.draw 'all' or 'needed').
// It lists and passes unless params.blocks is set.
'use strict';
const { make } = require('./_series/probecheck.cjs');
const { duplicates } = require('./_series/takes.cjs');

module.exports = make({
  id: 'duplicate_text',
  about: 'No words are on screen twice at once, as two page texts or as a page text over the same in-world words.',
  blocks: false,   // es_checks.cjs:204  report only
  defaults: {
    text_opacity: 0.5,   // es_checks.cjs:139
    min_dur: 1,          // es_checks.cjs:143
  },
  rule({ D }, p) {
    const bad = duplicates(D, null, p);
    return { findings: bad.map(x => 'twice on screen from ' + x), detail: `DUP ${bad.length}` };
  },
});
