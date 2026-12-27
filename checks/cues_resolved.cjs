// Lesson check: every moment the film takes from the voice is found in the language's cue table (RULES.md, rule 3). Ported
// from the series' tools/es_checks.cjs (the UNRESOLVED rule; tools/pipeline.cjs:170-179 fails the gate on it). It fits none
// of the six named checks, so it has its own name.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=es --only=cues_resolved --project=<project.json>
//
// A film cues its pictures on spoken words: at(take, 'phrase'). In a language other than the one the film was written in, the
// phrase comes from <episode>/<lang>/cues.json; a phrase the table does not give falls back to a fraction of the take, and
// the picture no longer lands on its word. The page lists the phrases it could not find; each is a finding unless the
// episode declares the cue wordless in <episode>/gate.json: { "nonverbal": { "<phrase>": "the reason" } }.
'use strict';
const { make } = require('./_series/probecheck.cjs');
const { unresolved } = require('./_series/takes.cjs');

module.exports = make({
  id: 'cues_resolved',
  about: 'Every cue phrase the film asks for is in the language\'s cue table, or is declared wordless with a reason.',
  blocks: true,   // pipeline.cjs:177  a PASS line is required
  rule({ D, W }) {
    const bad = unresolved(D, W);
    return { findings: bad.map(c => 'no cue for «' + c + '»'), detail: `UNRESOLVED ${bad.length}`, data: { missing: D.missing || [] } };
  },
});
