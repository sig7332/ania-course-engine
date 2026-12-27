// Lesson check: the screen counts as the voice counts (RULES.md, rule 3). Ported from the series' tools/overtext.cjs (the
// COUNT rule; tools/gate.py:40). It fits none of the six named checks, so it has its own name.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=en --only=count_consistent --project=<project.json>
//
// For every take whose narration counts (an ordinal with a noun, «the sixth type»; a noun with a number, «myth one»; a
// sentence that opens on an ordinal, «First:»; a number with a plural noun, «six types»): every marker on screen during the
// take («PART 4 OF 7», «TYPE 6 OF 6») must use the voice's noun and number, and numbered labels («4 · NATURAL LANGUAGE») must
// include the voice's ordinal. A competing «PART n OF m» is a mismatch. The word tables are params; their defaults are the
// series' English ones, which find nothing to count in another language (the series' own result there: 0 of 0). Give the
// language its tables under by_lang, or use count_covered, which the series wrote for Spanish.
'use strict';
const C = require('./_series/common.cjs');
const { labelsPass, LABELS_PASS } = require('./_series/page.cjs');
const { COUNT, counts } = require('./_series/overtext.cjs');

const DEFAULTS = {
  ...LABELS_PASS,   // step, from, to of the samples: checks/_series/page.cjs
  ...COUNT,         // numbers, ordinals, nouns, of_word, item_max, text_opacity, skip_kinds: checks/_series/overtext.cjs
};

async function run(ctx) {
  const p = C.settle(ctx, DEFAULTS);
  if (C.skipped(ctx, p)) return C.skip(ctx, 'count_consistent', p);
  const { T } = C.film(ctx);
  const D = await labelsPass(ctx, p, { draw: false });
  const R = counts(D, T, p);
  const voice = c => c.refs.map(r => '«' + r + '»').join(' ');
  return C.verdict(ctx, 'count_consistent', {
    params: p,
    pass: R.bad.length === 0,
    count: R.bad.length,
    detail: `COUNT consistent ${R.all.length - R.bad.length} of ${R.all.length}` + C.scope(D),
    findings: R.bad.map(c => `COUNT mismatch ${c.take} voice ${voice(c)}: ${c.bad.join('; ')}`),
    lines: R.all.map(c => (c.bad.length
      ? `COUNT mismatch ${c.take} voice ${voice(c)}: ${c.bad.join('; ')}`
      : `COUNT ok ${c.take} voice ${voice(c)}${c.shown.length ? '  screen ' + c.shown.map(s => '«' + s + '»').join(' ') : ''}`)),
    data: { counts: R.all, consistent: R.all.length - R.bad.length, of: R.all.length },
  });
}

module.exports = {
  id: 'count_consistent',
  about: 'Where the voice counts, every marker and numbered label on screen during that take uses the voice\'s noun and number.',
  DEFAULTS,
  run,
};
