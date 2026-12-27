// Check: the page's texts keep to their places. No two texts lie over each other at any moment looked at, none reaches
// past the safe area, and every entry of the text plan (page/plan.js) stays inside the place its zone reserved for it.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=<lang> --only=plan_layout --project=<project.json>
//
// The plan puts every text in a line of a zone, so that texts cannot overlap by construction. This check measures that the
// page did what the plan says, on the words as they are drawn, for ALL texts of the type layer (the plan's and the
// furniture's). The moments looked at: the film every params.every seconds and at each shot's start and middle (the pass
// the generic checks share), and for every plan entry the moment it is fully in, the middle of its life and its last
// moment, which is where two texts that hand over a place would meet.
//   overlap  the words of two texts share more than params.max_overlap_px2 square pixels
//   safe     a text's words reach past the safe area: the theme's (furniture.safe, as the page reports it), or
//            params.safe_px from every edge of the 1920 x 1080 stage when that is given. The theme's safe area ends
//            above the progress line, where the guide label lives: the class "guide" is let past it by default
//   place    a plan entry's words reach more than params.box_tol pixels out of the place reserved for it. Only words
//            that have come to rest are measured: a headline's word that is still rising is drawn inside its own
//            clipped box, lower than where it lands
// One finding per text or pair, with the entry's id where it has one. A film without a text plan fails unless
// params.optional is true.
//
// Params (standard.json, checks.plan_layout.params)
//   every            2      seconds between the moments of the shared pass
//   max_overlap_px2  200    the most two texts may share (a touch of two corners is not a fault)
//   min_opacity      0.5    a text fainter than this is on its way in or out and is not judged
//   safe_px          null   a number: the safe area is this far from every edge; null: the theme's
//   box_tol          12     pixels a plan entry's words may reach out of its place
//   pairs_ok         []     pairs of classes that may overlap, each "classA+classB" (for example "pin+keyline")
//   outside_ok       ["guide"]  classes that may reach past the safe area (checks/type_floor.cjs still keeps every
//                           text on the stage)
//   optional         false  true: a film without a text plan passes
'use strict';
const { cap, say, sec, listOf, typeSamples, unseen, visibleText, DECORATIVE } = require('./_generic.cjs');
const { settle, planOf, noPlan, drawn } = require('./plan_coverage.cjs');

const DEFAULTS = { every: 2, max_overlap_px2: 200, min_opacity: 0.5, safe_px: null, box_tol: 12, pairs_ok: [], outside_ok: ['guide'], ignore: DECORATIVE, optional: false };
const STAGE = [1920, 1080];
const AT_REST = 0.95;      // a word this opaque inside its element has finished rising

// The area the words of two texts share.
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

// The plan entry a sampled text belongs to (the page gives its element the class plan-<id>), or null.
function entryOf(el, byId) {
  const cls = el.classes.find(c => c.startsWith('plan-'));
  return cls ? byId[cls.slice(5)] || null : null;
}

module.exports = {
  id: 'plan_layout',
  about: 'no two page texts overlap, none leaves the safe area, and every plan entry stays in its reserved place',
  DEFAULTS,
  async run(ctx) {
    const p = settle(ctx, DEFAULTS);
    p.ignore = listOf(p.ignore);
    p.pairs_ok = listOf(p.pairs_ok);
    p.outside_ok = listOf(p.outside_ok);
    const R = await planOf(ctx);
    if (!R) {
      return noPlan(p);
    }
    const byId = Object.fromEntries(R.entries.map(e => [e.id, e]));
    const safe = typeof p.safe_px === 'number' ? [p.safe_px, p.safe_px, STAGE[0] - p.safe_px, STAGE[1] - p.safe_px] : R.safe;

    // the moments: the shared pass, then each entry's own
    const S = await typeSamples(ctx, p.every);
    const own = [];
    for (const e of R.entries) {
      const leaves = e.out === null ? R.total : e.out;
      own.push(e.at + 0.7, (e.at + leaves) / 2, leaves - 0.05);
    }
    const mine = await drawn(ctx, own.filter(t => t >= 0 && t < R.total));
    const moments = [...S.moments, ...mine.filter(m => !m.error)];
    const errors = [...S.errors, ...mine.filter(m => m.error).map(m => ({ t: m.t, error: m.error }))];

    const label = el => {
      const e = entryOf(el, byId);
      return e ? 'entry "' + e.id + '" ("' + el.text + '")' : '"' + el.text + '" (' + el.cls + ')';
    };
    const allowed = (a, b) => p.pairs_ok.some(pair => {
      const [x, y] = String(pair).split('+');
      return (a.classes.includes(x) && b.classes.includes(y)) || (a.classes.includes(y) && b.classes.includes(x));
    });
    const found = new Map();
    const note = (key, t, shot, text, size) => {
      const seen = found.get(key);
      if (!seen) {
        found.set(key, { t, shot, text, size, moments: 1 });
      } else {
        seen.moments++;
        seen.size = Math.max(seen.size, size);
      }
    };
    let compared = 0;
    for (const m of moments) {
      const els = visibleText(m.els, p.min_opacity, p.ignore);
      for (let i = 0; i < els.length; i++) {
        const a = els[i];
        // safe area
        const out = Math.max(safe[0] - a.box[0], safe[1] - a.box[1], a.box[2] - safe[2], a.box[3] - safe[3]);
        if (out > 0.5 && !a.classes.some(c => p.outside_ok.includes(c))) {
          note('safe|' + a.cls + '|' + a.text, m.t, m.shot, label(a) + ' reaches ' + Math.round(out) + ' px past the safe area (' + safe.join(', ') + ')', out);
        }
        // its reserved place
        const e = entryOf(a, byId);
        const rest = a.rects.filter(r => r[4] >= AT_REST);
        if (e && e.box && rest.length) {
          const spill = Math.max(e.box[0] - Math.min(...rest.map(r => r[0])), e.box[1] - Math.min(...rest.map(r => r[1])), Math.max(...rest.map(r => r[2])) - e.box[2], Math.max(...rest.map(r => r[3])) - e.box[3]);
          if (spill > p.box_tol) {
            note('place|' + e.id, m.t, m.shot, label(a) + ' reaches ' + Math.round(spill) + ' px out of its place in zone "' + e.zone + '" (' + e.box.map(Math.round).join(', ') + ')', spill);
          }
        }
        // overlap with every other text
        for (let j = i + 1; j < els.length; j++) {
          compared++;
          const b = els[j];
          const area = shared(a, b);
          if (area > p.max_overlap_px2 && !allowed(a, b)) {
            note('pair|' + [a.cls + a.text, b.cls + b.text].sort().join('&'), m.t, m.shot, label(a) + ' and ' + label(b) + ' overlap by ' + Math.round(area) + ' px2', area);
          }
        }
      }
    }
    const list = [...found.values()].sort((a, b) => a.t - b.t);
    const findings = list.map(f => sec(f.t) + ', shot ' + f.shot + ': ' + f.text + (f.moments > 1 ? ' (at ' + f.moments + ' moments)' : ''));
    const blind = unseen({ moments, errors });
    if (blind) {
      findings.unshift(blind);
    }
    const detail = moments.length + ' moments (' + mine.length + ' of them the plan\'s own), ' + compared + ' pairs of texts compared: ' + list.length + ' faults of place' + (blind ? ', ' + (errors.length || 'all') + ' moments not drawn' : '');
    return { pass: findings.length === 0, count: findings.length, detail: say(detail), findings: cap(findings) };
  },
};
