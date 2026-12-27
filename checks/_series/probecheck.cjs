// The frame every check on the probe pass shares: settle the params, take the probe (once for all of them), read the
// episode's data, run the rule, and give the verdict. A rule that the series only reported (a NOTE in its gate) passes
// whatever it finds, unless the standard sets params.blocks.
'use strict';
const C = require('./common.cjs');
const { PROBE, probePass } = require('./probe.cjs');

const INPUTS = {
  spoken_file: 'spoken.json',   // es_checks.cjs:210  the spoken list, in the episode's language folder
  cues_file: 'cues.json',       // es_checks.cjs:212  the language's cue table
};

// def: { id, about, defaults, blocks, rule(input, p) -> { findings, detail, listed, lines, data } }
//   input: { ctx, D (the probe), T, SC, spoken, cues, W (the episode's waivers) }
function make(def) {
  const DEFAULTS = { ...PROBE, ...INPUTS, blocks: def.blocks, ...(def.defaults || {}) };
  async function run(ctx) {
    const p = C.settle(ctx, DEFAULTS);
    if (C.skipped(ctx, p)) return C.skip(ctx, def.id, p);
    const { T, SC } = C.film(ctx);
    const D = await probePass(ctx, p);
    const input = {
      ctx, D, T, SC,
      spoken: C.spokenList(ctx, p.spoken_file) || [],
      cues: C.episodeJSON(ctx, p.cues_file, {}),
      W: C.waivers(ctx, p),
    };
    const r = await def.rule(input, p);
    const n = r.count ?? r.findings.length;
    return C.verdict(ctx, def.id, {
      params: p,
      pass: p.blocks ? n === 0 : true,
      count: n,
      detail: (p.blocks ? '' : 'NOTE (listed, does not block): ') + r.detail + C.scope(D),
      findings: r.findings,
      listed: r.listed || [],
      lines: r.lines || r.findings,
      data: r.data ?? null,
    });
  }
  return { id: def.id, about: def.about, DEFAULTS, run };
}

module.exports = { make, INPUTS };
