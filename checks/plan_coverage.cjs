// Check: every entry of the film's text plan (page/plan.js) is on screen, whole, from its cue for long enough to be read.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=<lang> --only=plan_coverage --project=<project.json>
//
// The largest class of faults reviewers found in finished films was a spoken item missing, late or half shown on screen.
// The plan gives every text its cue (the moment the voice says it) and the page says what each entry shows at any moment
// (window.__plan(), window.__planAt()), so this is measured, not read off a hand-written list:
//   time    from its cue to the moment it leaves, an entry has at least max(params.floor, words x params.min_seconds_per_word)
//   late    params.late_ok seconds after its cue it is on screen, opaque and with all its words (a label that types itself
//           on, a title whose words rise one by one)
//   held    it still is at the end of that reading time
// A headline of the plan shows each word as the voice says it, so it cannot be whole at its cue: its reading time, and
// both looks, count from the moment the voice begins its last word (the plan reports it as "whole").
// One finding per entry, with its id. A film without a text plan fails here unless params.optional is true.
//
// Params (standard.json, checks.plan_coverage.params)
//   min_seconds_per_word  0.3    reading time a word
//   floor                 1.2    the least reading time of any entry, in seconds
//   late_ok               1.0    seconds after its cue by which an entry must be whole on screen
//   min_opacity           0.5    fainter than this is not on screen
//   optional              false  true: a film without a text plan passes (a series that mixes old and new films)
//
// Also here, for the other two plan checks (plan_layout, cue_bound): settle(ctx, defaults), the check's params read
// strictly; planOf(ctx), the plan as the page reports it; and drawn(ctx, times, world), which draws the film at those
// moments once per gate run and keeps what the page showed.
'use strict';
const { cap, say, sec, facts, sampleTypeInPage } = require('./_generic.cjs');

const DEFAULTS = { min_seconds_per_word: 0.3, floor: 1.2, late_ok: 1.0, min_opacity: 0.5, optional: false };

// The check's params: its defaults with the standard's over them, read strictly. A name the check does not know (a slip of
// the keyboard would leave the default in force without a word) or a value of the wrong kind (a text where a number
// belongs makes every comparison false, and a check that compares nothing passes) is an error: the gate then reports
// that the check could not run. A name that starts with an underscore is a note.
function settle(ctx, defaults) {
  const given = ctx.params === undefined || ctx.params === null ? {} : ctx.params;
  if (typeof given !== 'object' || Array.isArray(given)) {
    throw new Error('the check\'s params must be an object, not ' + (Array.isArray(given) ? 'a list' : typeof given));
  }
  const p = { ...defaults };
  const amount = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  for (const [key, value] of Object.entries(given)) {
    if (key.startsWith('_')) {
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(defaults, key)) {
      throw new Error('unknown param «' + key + '» in the check\'s params (known: ' + Object.keys(defaults).sort().join(', ') + ')');
    }
    const model = defaults[key];
    let fault = null;
    if (key === 'samples' || key === 'every') {
      fault = amount(value) && value > 0 && (key === 'every' || Number.isInteger(value)) ? null : 'must be a' + (key === 'samples' ? ' whole' : '') + ' number over 0';
    } else if (model === null) {
      fault = value === null || amount(value) ? null : 'must be null or a number, 0 or more';
    } else if (typeof model === 'number') {
      fault = amount(value) ? null : 'must be a number, 0 or more';
    } else if (typeof model === 'boolean') {
      fault = typeof value === 'boolean' ? null : 'must be true or false';
    } else if (Array.isArray(model)) {
      fault = (Array.isArray(value) && value.every(v => typeof v === 'string' || typeof v === 'number')) || typeof value === 'string' ? null : 'must be a list of texts';
    }
    if (fault) {
      throw new Error('param «' + key + '» in the check\'s params ' + fault + ', not ' + String(JSON.stringify(value)).slice(0, 60));
    }
    p[key] = value;
  }
  return p;
}

// The film's plan as the page reports it, or null when the film has none.
async function planOf(ctx) {
  if (ctx.shared.plan === undefined) {
    const page = await ctx.page();
    ctx.shared.plan = await page.evaluate(() => (window.__plan ? window.__plan() : null));
    const unused = ctx.shared.plan && ctx.shared.plan.unused;
    if (page.__facts && Array.isArray(unused) && unused.length) page.__facts.unused = unused;
  }
  return ctx.shared.plan;
}

// The verdict of a plan check on a film that has no plan.
function noPlan(p) {
  if (p.optional) {
    return { pass: true, count: 0, detail: 'the film has no text plan (page/plan.js): nothing to judge', findings: [] };
  }
  return { pass: false, count: 1, detail: 'the film has no text plan', findings: ['the film has no text plan (page/plan.js film()): this check judges plan entries (params.optional lets such a film pass)'] };
}

// Draws the film at each of `times` (the film's clock, or the world's with world = true), each on a whole frame, and
// returns for each what the page showed: { t, shot, els (the type layer, as _generic.cjs samples it), plan (__planAt()),
// devices (__devices()), error }. A frame is drawn once per gate run whichever check asks for it.
async function drawn(ctx, times, world = false) {
  const page = await ctx.page();
  const F = await facts(ctx);
  const fps = F.fps || 30;
  const last = Math.max(0, Math.round(F.total * fps) - 1);
  const kept = ctx.shared.planFrames || (ctx.shared.planFrames = new Map());
  if (!ctx.shared.planSampler) {
    await page.evaluate('window.__gateSample = ' + sampleTypeInPage.toString());
    ctx.shared.planSampler = true;
  }
  const out = [];
  for (const time of times) {
    const frame = Math.min(last, Math.max(0, Math.round(time * fps)));
    const key = (world ? 'w' : 'f') + frame;
    if (!kept.has(key)) {
      let sample;
      try {
        sample = await page.evaluate(async a => {
          await window.__seek(a.t, a.world ? { raster: true, world: true } : { raster: true });
          return {
            shot: window.__state ? window.__state.id : null,
            els: window.__gateSample(),
            plan: window.__planAt ? window.__planAt() : [],
            devices: window.__devices ? window.__devices() : null,
          };
        }, { t: frame / fps, world });
      } catch (e) {
        sample = { shot: null, els: [], plan: [], devices: null, error: String(e && e.message || e).split('\n')[0].slice(0, 200) };
      }
      sample.t = frame / fps;
      kept.set(key, sample);
    }
    out.push(kept.get(key));
  }
  return out;
}

const name = e => 'entry "' + e.id + '" (' + e.kind + (e.text ? ', "' + e.text.slice(0, 50) + '"' : '') + ')';

module.exports = {
  id: 'plan_coverage',
  about: 'every entry of the text plan is whole on screen from its cue for at least a readable time',
  DEFAULTS,
  settle,
  planOf,
  noPlan,
  drawn,
  name,
  async run(ctx) {
    const p = settle(ctx, DEFAULTS);
    const R = await planOf(ctx);
    if (!R) {
      return noPlan(p);
    }
    const findings = [];
    const texts = R.entries.filter(e => e.words > 0);
    const asked = [];
    for (const e of texts) {
      const need = Math.max(p.floor, e.words * p.min_seconds_per_word);
      const leaves = e.out === null ? R.total : e.out;
      // the moment the reading time counts from: the cue, or for a headline the voice's last word of it
      const spoken = typeof e.whole === 'number' && e.whole > e.cue;
      const from = spoken ? e.whole : e.cue;
      const have = leaves - from;
      if (have < need - 1e-6) {
        findings.push(name(e) + ': on screen ' + have.toFixed(2) + ' s from ' + (spoken ? 'its last word' : 'its cue') + ' (' + sec(from) + '), a viewer needs ' + need.toFixed(2) + ' s to read its ' + e.words + (e.words === 1 ? ' word' : ' words'));
        continue;
      }
      asked.push({ e, from, spoken, t: from + Math.min(p.late_ok, need), what: 'late' });
      asked.push({ e, from, spoken, t: from + need - 1 / 30, what: 'held' });
    }
    const samples = await drawn(ctx, asked.map(a => a.t));
    const failed = new Set();
    asked.forEach((a, i) => {
      const S = samples[i];
      if (failed.has(a.e.id)) {
        return;
      }
      if (S.error) {
        failed.add(a.e.id);
        findings.push(name(a.e) + ': the film could not be drawn at ' + sec(S.t) + ' and so it was not judged: ' + S.error);
        return;
      }
      const state = S.plan.find(x => x.id === a.e.id);
      let why = null;
      if (!state || !state.shown) {
        why = 'it is not on screen';
      } else if (!(state.opacity >= p.min_opacity)) {
        why = 'it is too faint (opacity ' + state.opacity + ')';
      } else if (!(state.complete >= 0.99)) {
        why = 'only ' + Math.round(state.complete * 100) + ' % of its words are there';
      }
      if (why) {
        failed.add(a.e.id);
        findings.push(name(a.e) + ': ' + (S.t - a.from).toFixed(2) + ' s after ' + (a.spoken ? 'the voice began its last word' : 'its cue') + ' (' + sec(S.t) + ', shot ' + S.shot + ') ' + why + (a.what === 'late' ? ': it comes too late for the words it shows' : ': it leaves or is hidden before it can be read'));
      }
    });
    const detail = texts.length + ' entries with words, ' + asked.length + ' moments looked at: ' + findings.length + ' not readable from their cue';
    return { pass: findings.length === 0, count: findings.length, detail: say(detail), findings: cap(findings) };
  },
};
