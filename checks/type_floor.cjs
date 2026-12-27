// Check: the type floor. At moments sampled across the whole film, every visible text of the type layer is large enough to
// read and lies inside the stage.
//
// What counts as visible text: a child of #type that is displayed, with words more opaque than params.min_opacity, and not
// of a decorative class (plates, rules, scrims, the progress line, cues: they carry no words).
//   size   the smallest computed font size of its words (with any scale transform applied) is at least params.min_px,
//          unless one of its classes is in params.exempt
//   place  the box around its words lies inside the stage less params.margin on every side, unless one of its classes is in
//          params.outside_ok
// One finding per text and fault, with the first moment it shows and how many sampled moments it lasts.
// A sampled moment the page could not draw was not judged: the check fails and says so (page_loads lists each of them).
//
// Params (standard.json, checks.type_floor.params)
//   every        2      seconds between sampled moments; each shot's start and middle are always added
//   min_px       the theme's type.floors.label (44 in the default theme): the least font size, in stage pixels (the
//                stage is 1920 x 1080). Leave it out of the standard and the floor is the film's theme's; a number
//                given here wins over the theme
//   min_opacity  0.5    a text fainter than this is on its way in or out and is not judged
//   margin       16     pixels kept free along every edge of the stage
//   exempt       []     classes that may be smaller than min_px
//   outside_ok   []     classes that may reach past the margin
//   ignore       (the decorative classes)   classes that are not text at all
//   stage        [1920, 1080]
const { cap, say, sec, listOf, typeSamples, unseen, visibleText, DECORATIVE } = require('./_generic.cjs');
const { look, DEFAULT } = require('./_look.cjs');

// min_px here is the default theme's floor: run() takes the film's own (checks/_look.cjs)
const DEFAULTS = { every: 2, min_px: DEFAULT.floors.label, min_opacity: 0.5, margin: 16, exempt: [], outside_ok: [], ignore: DECORATIVE, stage: [1920, 1080] };

module.exports = {
  id: 'type_floor',
  about: 'every visible text of the type layer is at least min_px and lies inside the stage less a margin',
  DEFAULTS,
  async run(ctx) {
    const p = { ...DEFAULTS, min_px: look(ctx).floors.label, ...ctx.params };
    p.exempt = listOf(p.exempt);
    p.outside_ok = listOf(p.outside_ok);
    p.ignore = listOf(p.ignore);
    const S = await typeSamples(ctx, p.every);
    const faults = new Map();
    const note = (el, kind, t, shot, value, words) => {
      const key = kind + '|' + el.cls + '|' + el.text;
      const seen = faults.get(key);
      if (!seen) {
        faults.set(key, { kind, el, t, shot, value, words, moments: 1 });
        return;
      }
      seen.moments++;
      if (value > seen.value) {
        seen.value = value;
        seen.words = words;
      }
    };
    let judged = 0;
    for (const m of S.moments) {
      for (const el of visibleText(m.els, p.min_opacity, p.ignore)) {
        judged++;
        if (el.font < p.min_px - 0.05 && !el.classes.some(c => p.exempt.includes(c))) {
          note(el, 'size', m.t, m.shot, p.min_px - el.font, el.font + ' px, under ' + p.min_px + ' px');
        }
        if (!el.classes.some(c => p.outside_ok.includes(c))) {
          const over = Math.max(p.margin - el.box[0], p.margin - el.box[1], el.box[2] - (p.stage[0] - p.margin), el.box[3] - (p.stage[1] - p.margin));
          if (over > 0.5) {
            const box = el.box.map(v => Math.round(v)).join(', ');
            note(el, 'place', m.t, m.shot, over, 'its words (box ' + box + ') reach ' + Math.round(over) + ' px past the stage less ' + p.margin + ' px');
          }
        }
      }
    }
    const list = [...faults.values()].sort((a, b) => a.t - b.t);
    const findings = list.map(f => sec(f.t) + ', shot ' + f.shot + ': "' + f.el.text + '" (' + f.el.cls + ') ' + f.words + (f.moments > 1 ? ' (at ' + f.moments + ' sampled moments)' : ''));
    const sizes = list.filter(f => f.kind === 'size').length;
    const blind = unseen(S);
    if (blind) {
      findings.unshift(blind);
    }
    const detail = S.moments.length + ' moments, ' + judged + ' texts judged: ' + sizes + ' under ' + p.min_px + ' px, ' + (list.length - sizes) + ' outside the stage less ' + p.margin + ' px' + (blind ? ', ' + (S.errors.length || 'all') + ' moments not drawn' : '');
    return { pass: findings.length === 0, count: findings.length, detail: say(detail), findings: cap(findings) };
  },
};
