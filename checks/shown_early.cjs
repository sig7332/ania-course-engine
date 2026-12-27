// Lesson check: a spoken item does not sit on screen long before the voice says it (RULES.md, rule 3). Ported from the
// series' tools/es_checks.cjs (the EARLY rule, which the series lists and does not block on). It fits none of the six named
// checks.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=es --only=shown_early --project=<project.json>
//
// For every entry of the spoken list, the moment its words are said is found in the take's word timings (its `word`, its show
// string, its item, the number of a numbered row, an authored cue, or the first long word shared with the take). A text that
// carries the show string and has been visible since more than `lead` seconds before that moment is a finding.
// It lists and passes unless params.blocks is set.
'use strict';
const { make } = require('./_series/probecheck.cjs');
const { TABLES, early } = require('./_series/takes.cjs');

module.exports = make({
  id: 'shown_early',
  about: 'A spoken item is not on screen more than a second before the voice says its words.',
  blocks: false,   // es_checks.cjs:204  report only
  defaults: {
    lead: 1,          // es_checks.cjs:116
    tail: 0.6,        // es_checks.cjs:110
    tables: TABLES,   // es_checks.cjs:7  the numbers by word, for numbered rows
    furniture_kinds: ['mark', 'chapter', 'chapcard', 'guide'],   // es_checks.cjs:100
  },
  rule({ D, T, spoken, cues }, p) {
    const bad = early(T, spoken, D, cues, p);
    return { findings: bad.map(x => 'early: ' + x), detail: `EARLY ${bad.length}` };
  },
});
