// Lesson check: no large headline the voice does not say (RULES.md, rule 3). Ported from the series' tools/overtext.cjs (the
// LARGE TEXT rule; tools/gate.py:39 «every large text is said by the voice as it shows»).
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=en --only=big_text_spoken --project=<project.json>
//
// Every large text (a headline, or any page text of `large` px or more) must be words of a take that is being said while it
// is on screen: the take's line contains the headline's words in order, or `said_share` of them in order. Exempt, the film's
// fixed furniture: everything while the title card's scrim is up, the mark, the guide label, the chapter markers, the big
// labels. It reads the type layer only: no frame is drawn (it takes the samples of the labels pass if that already ran).
'use strict';
const C = require('./_series/common.cjs');
const { labelsPass, LABELS_PASS } = require('./_series/page.cjs');
const { LARGE, largeText } = require('./_series/overtext.cjs');

const DEFAULTS = {
  ...LABELS_PASS,   // step, from, to of the samples: checks/_series/page.cjs
  ...LARGE,         // large, text_opacity, exempt_kinds, said_share, before, after: checks/_series/overtext.cjs
};

async function run(ctx) {
  const p = C.settle(ctx, DEFAULTS);
  if (C.skipped(ctx, p)) return C.skip(ctx, 'big_text_spoken', p);
  const { T } = C.film(ctx);
  const D = await labelsPass(ctx, p, { draw: false });
  const R = largeText(D, T, p);
  const say = b => `${C.mm(b.from)} to ${C.mm(b.to)} «${b.text}»`;
  return C.verdict(ctx, 'big_text_spoken', {
    params: p,
    pass: R.bad.length === 0,
    count: R.bad.length,
    detail: `LARGE TEXT spoken ${R.all.length - R.bad.length} of ${R.all.length}` + C.scope(D),
    findings: R.bad.map(b => 'LARGE TEXT not spoken ' + say(b)),
    listed: R.all.filter(b => b.spoken).map(b => 'LARGE ok ' + say(b) + ' said in ' + b.spoken.take),
    lines: R.all.map(b => (b.spoken ? 'LARGE ok ' + say(b) + ' said in ' + b.spoken.take : 'LARGE TEXT not spoken ' + say(b))),
    data: { large: R.all, spoken: R.all.length - R.bad.length, of: R.all.length },
  });
}

module.exports = {
  id: 'big_text_spoken',
  about: 'Every headline or other large page text is words of a take the voice is saying while it shows.',
  DEFAULTS,
  run,
};
