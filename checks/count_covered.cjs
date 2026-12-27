// Lesson check: every count the voice says has its marker on screen, and every marker belongs to a take that says it
// (RULES.md, rule 3). Ported from the series' tools/es_checks.cjs (the COUNT rule of its Spanish films; tools/pipeline.cjs:
// 170-179 fails the gate on it). It is stricter than count_consistent and fits none of the six named checks.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=es --only=count_covered --project=<project.json>
//
// A count is an ordinal with a noun («tercer paso»), a noun with a number («paso 3», «paso 3 de 7») or a number of things
// («siete pasos»). Findings: a marker whose number is over its total; a marker of the script that never shows; a take that
// counts while the screen shows no marker with that number and total, or shows another; a marker shown during a take that
// counts something else; a marker no take matches. The words of the language are params.tables; the defaults are Spanish.
'use strict';
const { make } = require('./_series/probecheck.cjs');
const { TABLES, counts } = require('./_series/takes.cjs');

module.exports = make({
  id: 'count_covered',
  about: 'Every count the voice says is on screen as a marker with the same number and total, and no marker is left unmatched.',
  blocks: true,   // pipeline.cjs:177  a PASS line is required
  defaults: {
    tables: TABLES,               // es_checks.cjs:7-11
    text_opacity: 0.5,            // es_checks.cjs:30
    skip_kinds: ['guide', 'mark'],   // es_checks.cjs:30
    lead_numbers: {},             // {section: noun}: there, a take that opens «Uno: ...» counts that noun
  },
  rule({ ctx, D, T, SC }, p) {
    const R = counts(T, D.samples, SC, ctx.window ? { ...p, window: ctx.window } : p);
    return {
      findings: R.bad,
      detail: `COUNT ${R.bad.length} issues, ${R.checked.length} references`,
      data: { checked: R.checked },
    };
  },
});
