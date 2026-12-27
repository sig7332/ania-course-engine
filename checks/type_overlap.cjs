// Check: no two texts of the type layer lie over each other. At the moments type_floor samples, the words of two different
// visible texts may not share more than params.max_overlap_px2 square pixels.
//
// What is compared: the boxes of the words themselves (each cut to the height of its font), text against text. Decorative
// elements (plates, rules, scrims, the progress line, cues) carry no words and are left out, so a headline on its own dark
// plate is not an overlap. A text that is fading in or out (words fainter than params.min_opacity) is not judged.
// One finding per pair of texts, with the first moment they overlap, the largest overlap and how many sampled moments.
// A sampled moment the page could not draw was not judged: the check fails and says so (page_loads lists each of them).
//
// Params (standard.json, checks.type_overlap.params)
//   every            2      seconds between sampled moments; each shot's start and middle are always added
//   max_overlap_px2  200    the most two texts may share, in square stage pixels (a touch of two corners is not a fault)
//   min_opacity      0.5    a text fainter than this is not judged
//   ignore           (the decorative classes)   classes that are not text
//   pairs_ok         []     pairs of classes that may overlap, each "classA+classB" (for example a word pinned onto a label)
const { cap, say, sec, listOf, typeSamples, unseen, visibleText, DECORATIVE } = require('./_generic.cjs');

const DEFAULTS = { every: 2, max_overlap_px2: 200, min_opacity: 0.5, ignore: DECORATIVE, pairs_ok: [] };

// The area two lists of boxes share.
function shared(a, b) {
  if (a.box[2] <= b.box[0] || b.box[2] <= a.box[0] || a.box[3] <= b.box[1] || b.box[3] <= a.box[1]) {
    return 0;
  }
  let area = 0;
  for (const r of a.rects) {
    for (const q of b.rects) {
      const w = Math.min(r[2], q[2]) - Math.max(r[0], q[0]);
      const h = Math.min(r[3], q[3]) - Math.max(r[1], q[1]);
      if (w > 0 && h > 0) {
        area += w * h;
      }
    }
  }
  return area;
}

module.exports = {
  id: 'type_overlap',
  about: 'no two visible texts of the type layer overlap by more than max_overlap_px2',
  async run(ctx) {
    const p = { ...DEFAULTS, ...ctx.params };
    p.ignore = listOf(p.ignore);
    p.pairs_ok = listOf(p.pairs_ok);
    const S = await typeSamples(ctx, p.every);
    const allowed = (a, b) => p.pairs_ok.some(pair => {
      const [x, y] = String(pair).split('+');
      return (a.classes.includes(x) && b.classes.includes(y)) || (a.classes.includes(y) && b.classes.includes(x));
    });
    const pairs = new Map();
    let compared = 0;
    for (const m of S.moments) {
      const els = visibleText(m.els, p.min_opacity, p.ignore);
      for (let i = 0; i < els.length; i++) {
        for (let j = i + 1; j < els.length; j++) {
          compared++;
          const area = shared(els[i], els[j]);
          if (area <= p.max_overlap_px2 || allowed(els[i], els[j])) {
            continue;
          }
          const key = [els[i].cls + '|' + els[i].text, els[j].cls + '|' + els[j].text].sort().join(' & ');
          const seen = pairs.get(key);
          if (!seen) {
            pairs.set(key, { a: els[i], b: els[j], t: m.t, shot: m.shot, area, moments: 1 });
          } else {
            seen.moments++;
            seen.area = Math.max(seen.area, area);
          }
        }
      }
    }
    const list = [...pairs.values()].sort((a, b) => a.t - b.t);
    const findings = list.map(f => sec(f.t) + ', shot ' + f.shot + ': "' + f.a.text + '" (' + f.a.cls + ') and "' + f.b.text + '" (' + f.b.cls + ') overlap by ' + Math.round(f.area) + ' px2' + (f.moments > 1 ? ' (at ' + f.moments + ' sampled moments)' : ''));
    const blind = unseen(S);
    if (blind) {
      findings.unshift(blind);
    }
    const detail = S.moments.length + ' moments, ' + compared + ' pairs of texts compared: ' + list.length + ' pairs overlap by more than ' + p.max_overlap_px2 + ' px2' + (blind ? ', ' + (S.errors.length || 'all') + ' moments not drawn' : '');
    return { pass: findings.length === 0, count: findings.length, detail: say(detail), findings: cap(findings) };
  },
};
