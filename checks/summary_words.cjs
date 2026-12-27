// Lesson check: a summary is on screen in the voice's own words (RULES.md, rule 3). Ported from the series'
// tools/es_page_checks.cjs and tools/es_waivers.cjs (the SUMMARY_WORDS rule, which blocks the series' draft gate; a fault its
// cold reviews found: FAULTS_es.md 4 and 8). It fits none of the six named checks, so it has its own name.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=es --only=summary_words --project=<project.json>
//
// A summary take is a take marked `recap` in time.json, or a take of a section titled summary, recap or resumen. During the
// take, the captions on screen, read one after another, must give every word the voice says (the lead-in «en resumen» and a
// joining «y» aside). A take is waived by a line in <episode>/<lang>/waivers.txt: «<take id> <reason>». A line where only a
// short header before a colon is absent from the screen is listed and does not block. With params.blocks false the rule only
// lists, as the series' gate does once a film is traced.
'use strict';
const path = require('path');
const { make } = require('./_series/probecheck.cjs');
const { SUMMARY, takeChecks, takeWaivers, summaryGate } = require('./_series/takes.cjs');

module.exports = make({
  id: 'summary_words',
  about: 'While the voice sums up, the captions on screen give the voice\'s own words, all of them.',
  blocks: true,   // es_waivers.cjs:2  blocks the draft gate
  defaults: {
    ...SUMMARY,
    take_waivers: 'waivers.txt',   // es_waivers.cjs:45  in the episode's language folder
    in_opacity: 0.5,               // es_page_checks.cjs:67  a caption counts from this opacity
  },
  rule({ ctx, D, T, SC, spoken }, p) {
    const all = takeChecks(T, SC, spoken, D, p).SUMMARY_WORDS;
    const file = path.isAbsolute(p.take_waivers) ? p.take_waivers : path.join(ctx.P.ep(ctx.ep), ctx.lang, p.take_waivers);
    const G = summaryGate(all, takeWaivers(file), p);
    return {
      count: G.blocking.length,
      findings: G.blocking,
      listed: G.lines,
      lines: G.lines,
      detail: `SUMMARY_WORDS ${all.length} (${G.blocking.length} blocking, ${all.length - G.blocking.length} waived or header only)`,
      data: { all },
    };
  },
});
