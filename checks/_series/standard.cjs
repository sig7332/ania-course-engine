// The checks of this folder as the course series ran them, in the shape of a project's standard.json (RULES.md, rule 6):
//   "checks": { "<id>": { "on": true, "params": {...} } }
// Copy SERIES.checks into a project's standard.json to gate it as the series was gated. Params left out take the check's
// defaults, which are the series' values. The series ran a second set of rules on its Spanish films only; here that is
// said with params.langs, and what differs by language with params.by_lang.
//
//   node -e "console.log(JSON.stringify(require('./checks/_series/standard.cjs').SERIES, null, 2))"
'use strict';

const ES_ONLY = { langs: ['es'] };

const SERIES = {
  checks: {
    // the gate of every film (the series' tools/gate.py)
    spoken_coverage: { on: true, params: {} },
    labels_blank: { on: true, params: {} },
    inworld_legible: { on: true, params: {} },
    overtext: { on: true, params: { by_lang: { es: { sustained: { on: true } } } } },
    big_text_spoken: { on: true, params: {} },
    count_consistent: { on: true, params: {} },
    chapter_early: { on: true, params: {} },
    page_legible: { on: true, params: {} },
    pace: { on: true, params: {} },
    // the rules added for the Spanish films (the series' tools/pipeline.cjs:170): these fail the gate
    cues_resolved: { on: true, params: { ...ES_ONLY } },
    think_clear: { on: true, params: { ...ES_ONLY } },
    timing_literal: { on: true, params: { ...ES_ONLY } },
    count_covered: { on: true, params: { ...ES_ONLY } },
    summary_words: { on: true, params: { ...ES_ONLY } },
    // and these are listed for the reviewer and never fail it (set params.blocks to make one fail)
    take_text: { on: true, params: { ...ES_ONLY } },
    caption_over_world: { on: true, params: { ...ES_ONLY } },
    accent_hits: { on: true, params: { ...ES_ONLY } },
    shown_early: { on: true, params: { ...ES_ONLY } },
    duplicate_text: { on: true, params: { ...ES_ONLY } },
  },
};

// A draft, before any frame is path-traced: the same checks over the raster picture (the series' gate.py --draft). Lay it
// over the params of the checks that draw (labels_blank, inworld_legible, overtext, page_legible). Params are read strictly:
// a check that has no «plates» param (pace, the probe's checks) refuses it.
const DRAFT = { plates: false };

module.exports = { SERIES, DRAFT };
