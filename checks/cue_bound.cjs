// Check: what points at something points at the right thing, and what counts or lights says what the voice says.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=<lang> --only=cue_bound --project=<project.json>
//
// Reviewers of finished films found a ring or a pointer on the wrong object more often than any other fault but one, and
// then a counter or a lamp that contradicts the voice. In a film with a text plan (page/plan.js) a pin or a ring is bound
// to an object of the world by name, a counter to the number the voice says, a lamp (page/devices.js) to its cue. The film
// is drawn at those moments and the page says where things are (window.__planAt(), window.__devices()):
//   pin, ring   params.settle seconds after its cue, and at params.samples moments of its life: it is on screen, its
//               object is shown, inside the picture and not behind another object, and the pin's foot or the ring's centre,
//               measured on the page as it is drawn, is within params.max_px of the object's place on the stage
//   counter     just after each step's cue it shows that step's number; just before, the number before it
//   lamp        just before its cue it is dark; once lit (its fade and 0.1 s after the cue) it gives at least
//               params.lamp_lit of its light and the camera sees it: in the picture, not behind another object
// One finding per entry or lamp. A film without a text plan fails unless params.optional is true.
//
// Params (standard.json, checks.cue_bound.params)
//   max_px     12     the most a pin's foot or a ring's centre may be from its object, in stage pixels
//   settle     0.6    seconds after the cue at which the first look is taken (a ring closes in, a pin's leader grows)
//   samples    3      more looks, spread over the entry's life
//   lamp_lit   0.5    the least share of its light a lamp gives once lit
//   optional   false  true: a film without a text plan passes
'use strict';
const { cap, say, sec } = require('./_generic.cjs');
const { settle, planOf, noPlan, drawn, name } = require('./plan_coverage.cjs');

const DEFAULTS = { max_px: 12, settle: 0.6, samples: 3, lamp_lit: 0.5, optional: false };

// What is wrong with the object a sample saw, or null.
function hidden(o) {
  if (!o) {
    return 'the page could not say where its object is';
  }
  if (!o.shown) {
    return 'its object is hidden';
  }
  if (!o.onScreen || !o.p) {
    return 'its object is outside the picture';
  }
  if (o.occluded) {
    return 'its object is behind "' + o.by + '"';
  }
  return null;
}

module.exports = {
  id: 'cue_bound',
  about: 'every pin and ring sits on its object while the object is in view; counters and lamps say what the voice says',
  DEFAULTS,
  async run(ctx) {
    const p = settle(ctx, DEFAULTS);
    const R = await planOf(ctx);
    if (!R) {
      return noPlan(p);
    }
    const findings = [];
    const at = S => sec(S.t) + ', shot ' + S.shot;

    // ---- pins and rings
    const bound = R.entries.filter(e => e.object);
    for (const e of bound) {
      const leaves = (e.out === null ? R.total : e.out) - 0.2;
      const first = Math.min(e.cue + p.settle, leaves);
      const times = [first];
      for (let k = 1; k <= p.samples; k++) {
        times.push(first + (leaves - first) * k / p.samples);
      }
      const samples = await drawn(ctx, times);
      for (let i = 0; i < samples.length; i++) {
        const S = samples[i];
        if (S.error) {
          findings.push(name(e) + ': the film could not be drawn at ' + sec(S.t) + ' and so it was not judged: ' + S.error);
          break;
        }
        const state = S.plan.find(x => x.id === e.id);
        const why = hidden(state && state.object);
        if (why) {
          findings.push(name(e) + ' bound to "' + e.object + '": ' + why + ' at ' + at(S) + (i === 0 ? ', ' + p.settle + ' s after its cue' : ', while the ' + e.kind + ' is still due on screen'));
          break;
        }
        if (!state.shown || !state.point) {
          findings.push(name(e) + ' bound to "' + e.object + '": the ' + e.kind + ' is not on screen at ' + at(S));
          break;
        }
        const d = Math.hypot(state.point[0] - state.object.p[0], state.point[1] - state.object.p[1]);
        if (d > p.max_px) {
          findings.push(name(e) + ' bound to "' + e.object + '": it is ' + Math.round(d) + ' px from its object at ' + at(S) + ' (at ' + state.point.map(Math.round).join(', ') + ', the object at ' + state.object.p.map(Math.round).join(', ') + '; ' + p.max_px + ' px allowed)');
          break;
        }
      }
    }

    // ---- counters
    const counters = R.entries.filter(e => e.steps);
    for (const e of counters) {
      let before = e.from;
      for (const step of e.steps) {
        const [early, late] = await drawn(ctx, [step.at - 0.1, step.at + 0.1]);
        const shows = S => {
          const state = S.plan.find(x => x.id === e.id);
          return state && state.shown ? state.value : null;
        };
        if (shows(late) !== step.value) {
          findings.push(name(e) + ': the voice says "' + step.phrase + '" (' + step.value + ') at ' + sec(step.at) + ' and the counter shows ' + (shows(late) === null ? 'nothing' : shows(late)) + ' at ' + at(late));
          break;
        }
        if (early.t >= e.at + 0.05 && shows(early) !== null && shows(early) !== before) {
          findings.push(name(e) + ': it shows ' + shows(early) + ' at ' + at(early) + ', before the voice says "' + step.phrase + '" (' + before + ' is due until then)');
          break;
        }
        before = step.value;
      }
    }

    // ---- lamps (their cues are on the world's clock)
    const page = await ctx.page();
    const lamps = (await page.evaluate(() => (window.__devices ? window.__devices().lamps : []))).map(l => ({ name: l.name, at: l.at, fade: l.fade }));
    for (const l of lamps) {
      const [dark, lit] = await drawn(ctx, [l.at - 0.15, l.at + l.fade + 0.1], true);
      const read = S => (S.devices ? S.devices.lamps.find(x => x.name === l.name) : null);
      const a = read(dark);
      const b = read(lit);
      if (!a || !b) {
        findings.push('lamp "' + l.name + '": the page could not say its state');
      } else if (dark.t >= 0 && a.emit > 0.1) {
        findings.push('lamp "' + l.name + '": it is already lit (' + a.emit.toFixed(2) + ') at ' + at(dark) + ', before its cue at ' + sec(l.at));
      } else if (!(b.emit >= p.lamp_lit)) {
        findings.push('lamp "' + l.name + '": it gives ' + b.emit.toFixed(2) + ' of its light at ' + at(lit) + ', after its cue at ' + sec(l.at));
      } else if (hidden(b.seen)) {
        findings.push('lamp "' + l.name + '": it lights at ' + sec(l.at) + ' but ' + hidden(b.seen).replace('its object', 'the lamp') + ' at ' + at(lit));
      }
    }

    const detail = bound.length + ' pins and rings, ' + counters.length + ' counters, ' + lamps.length + ' lamps: ' + findings.length + ' not on their object or not as the voice says';
    return { pass: findings.length === 0, count: findings.length, detail: say(detail), findings: cap(findings) };
  },
};
