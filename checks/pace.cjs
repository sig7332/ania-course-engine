// Lesson check: there is air between sentences and the narration is not too fast (RULES.md, rule 3). Ported from the series'
// tools/pace.py (tools/gate.py:43 «pace»).
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=en --only=pace --project=<project.json>
//
// From time.json, the film's clock, alone (no page, no frame):
//   the film's pace in words a minute over its whole length          at most `wpm_max`
//   the median gap between takes                                     at least `median_gap_min` seconds
//   the share of the running time the voice fills                    at most `voice_max`
//   gaps between takes under `gap_short` seconds                     none
//   the longest run of takes with no gap of `run_gap` seconds        at most `run_max` takes
// The silence the voice leaves after sentences inside a take is reported, not judged. A pause to think counts as a gap like
// any other silence.
'use strict';
const C = require('./_series/common.cjs');

const DEFAULTS = {
  wpm_max: 130,          // pace.py:11  WPM_MAX: 130 words a minute or less over the whole film
  median_gap_min: 1.6,   // pace.py:12  MEDIAN_GAP_MIN: the median gap between takes 1.6 s or more
  voice_max: 0.82,       // pace.py:13  VOICE_MAX: the voice under about 82 % of the running time
  gap_short: 0.4,        // pace.py:14  GAP_SHORT: no gap under this (the base breath is 0.5 s after every take)
  run_gap: 0.7,          // pace.py:15  RUN_GAP: a breath is a gap of at least this
  run_max: 4,            // pace.py:15  RUN_MAX: no more takes in a row without one
  inside_short: 0.3,     // pace.py:35  a silence after a sentence inside a take under this is counted in the note
  sentence_ends: ['.', '?', '!', ':'],   // pace.py:34
};

function median(v) {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// T: time.json. Returns { rules: [{text, ok}], info, numbers }.
function measure(T, p) {
  const L = T.lines;
  const words = L.reduce((n, l) => n + l.text.split(/\s+/).filter(Boolean).length, 0);
  const total = T.total;
  const voice = L.reduce((n, l) => n + (l.end - l.start), 0);
  const gaps = [];
  for (let i = 0; i < L.length - 1; i++) gaps.push({ a: L[i].id, b: L[i + 1].id, d: L[i + 1].start - L[i].end });
  const g = gaps.map(x => x.d);
  let best = { n: 1, from: L[0].id, to: L[0].id };
  let cur = [L[0].id];
  for (const x of gaps) {
    if (x.d < p.run_gap) cur.push(x.b);
    else cur = [x.b];
    if (cur.length > best.n) best = { n: cur.length, from: cur[0], to: cur[cur.length - 1] };
  }
  const wpm = words / (total / 60);
  const med = median(g);
  const short = gaps.filter(x => x.d < p.gap_short - 1e-3);
  const rules = [
    { text: `film pace ${wpm.toFixed(1)} words a minute (at most ${p.wpm_max})`, ok: wpm <= p.wpm_max },
    { text: `median gap ${med.toFixed(2)} s (at least ${p.median_gap_min})`, ok: med >= p.median_gap_min },
    { text: `voice fills ${(100 * voice / total).toFixed(1)} % of the running time (at most ${Math.round(100 * p.voice_max)} %)`, ok: voice / total <= p.voice_max },
    { text: `gaps under ${p.gap_short} s: ${short.length} ${short.map(x => `${x.a}>${x.b} ${x.d.toFixed(2)}`).join(' ')}`.trim(), ok: !short.length },
    { text: `longest run without a ${p.run_gap} s gap: ${best.n} takes (${best.from} to ${best.to}; at most ${p.run_max})`, ok: best.n <= p.run_max },
  ];
  // inside a take: the silence the voice leaves between its own sentences (word timings), reported, not judged
  const sg = [];
  for (const l of L) {
    const W = l.words || [];
    for (let i = 0; i < W.length - 1; i++) {
      const w = W[i].w.replace(/[”"’»)]+$/, '');
      if (p.sentence_ends.some(e => w.endsWith(e))) sg.push(W[i + 1].s - W[i].e);
    }
  }
  const info = sg.length
    ? `inside takes: ${sg.length} sentence ends, median silence after them ${median(sg).toFixed(2)} s, ${sg.filter(x => x < p.inside_short).length} under ${p.inside_short} s`
    : null;
  return {
    rules, info,
    numbers: {
      words, takes: L.length, total, voice: +voice.toFixed(1), wpm: +wpm.toFixed(1), median_gap: +med.toFixed(2),
      voice_share: +(100 * voice / total).toFixed(1), shortest_gap: g.length ? +Math.min(...g).toFixed(2) : 0,
      short_gaps: short.length, longest_run: best.n, breaths: (T.pauses || []).length,
    },
  };
}

async function run(ctx) {
  const p = C.settle(ctx, DEFAULTS);
  if (C.skipped(ctx, p)) return C.skip(ctx, 'pace', p);
  const { T } = C.film(ctx);
  const M = measure(T, p);
  const failed = M.rules.filter(r => !r.ok);
  const n = M.numbers;
  return C.verdict(ctx, 'pace', {
    params: p,
    pass: failed.length === 0,
    count: failed.length,
    detail: `PACE ${failed.length ? 'FAIL' : 'PASS'}: ${n.words} words, ${n.takes} takes, ${n.wpm} words a minute, median gap ${n.median_gap.toFixed(2)} s, `
      + `voice ${n.voice_share} % of the running time, shortest gap ${n.shortest_gap.toFixed(2)} s, longest run ${n.longest_run}`,
    findings: failed.map(r => 'FAIL ' + r.text),
    listed: M.info ? [M.info] : [],
    lines: [...M.rules.map(r => (r.ok ? 'ok    ' : 'FAIL  ') + r.text), ...(M.info ? ['info  ' + M.info] : [])],
    data: n,
  });
}

module.exports = {
  id: 'pace',
  about: 'Air between sentences and a narration that is not too fast: words a minute, gaps between takes, the voice\'s share of the time.',
  DEFAULTS,
  measure,
  run,
};
