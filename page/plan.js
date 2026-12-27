// The text plan: ONE source for everything the page writes over the picture, given by a film as data.
//
//   import { boot } from '@engine/page/engine.js';
//   import { film } from '@engine/page/plan.js';
//   boot(film({ id, read: true, accent: true, world, plan: PLAN }));       shots come from shot() of page/devices.js
//
// The plan is an object in the episode, or plan: 'file' for <episode>/<lang>/plan.json (one per language, beside script.json):
//   { entries: [...], inworld: [[section, index], ...], unused: [[section, index, 'why'], ...], zones: { name: {...} } }
// An entry says WHICH text, never the words: text: [section, index] of the script's TEXTO. The words are typed once, in
// the script.
//   id       a name, [a-z][a-z0-9_]*, used in every message and by the checks
//   kind     title (with eyebrow: [s, i]) | headline | key | list (items: [{ text, cue }]) | marker | mono | counter |
//            pin | ring | pause (seconds) | progress (labels: [{ text, cue }])
//   cue      { take, say }            when the voice says the phrase in that take. say: 'phrase', or { es: '...', en: '...' }
//            { take }                 the entry's own words, as the voice says them in that take
//            { take, start: true }    the take's start         { take, end: true }  the take's end
//            { shot: id }             that shot's start        { film: 'start' }
//            lead: seconds before the word it appears (0.15); plus: seconds later; nth: the nth time the phrase is said
//   until    'take' the end of its take | 'shot' the end of the shot on screen at its cue | 'film' | 'group' (a list's lines)
//            { take } that take's start | { take, say } that phrase | { take, end: true } | { seconds } | { entry: id }
//            the moment another entry appears | { group: id } with a list
//   zone     where it goes (each kind has its own by default); slot: a line of the zone (0 is the first), when the first
//            free one is not wanted
//   object   pin, ring: the object of the world it is bound to, by name ('motor', 'bench/label'); anchor 'center' | 'top' |
//            'bottom'; side (pin) 't' | 'b' | 'l' | 'r'
//   counter  from: the number it starts on; steps: [{ say, value }]: the number it shows from the moment the voice says it
// A key the plan or an entry does not have (a slip such as "untill") is an error too; a key that starts with _ is a note.
//
// What cannot be built (each is an error of the page, with the entry's name; nothing falls back in silence):
//   a cue phrase that is not said in its take, in the language being built
//   a text of the script that no entry uses and the plan does not declare in-world or unused
//   a text declared in-world that the world never took
//   a headline whose words the voice does not say in its take
//   a pin or ring whose object does not exist, is hidden, is off screen or is behind another object at its cue
//   two entries alive at the same time in the same line of a zone, or in places of two zones that overlap
//   a counter step whose number is not the number in the spoken phrase
//   a line that is not a line of its zone, a time that is not a number, a key nobody knows
//
// A text declared unused is still a text of the script the page never takes: until checks/text_used.cjs reads the plan,
// list it in the standard as well (checks.text_used.params.except), or that check fails on it.
//
// Looking at one shot (tools/shot.cjs --only=<ids>): the page then builds only those shots. Every text of the plan is
// still made, at its own time; a pin or a ring cued in a shot that was not built is left out, without an error, and
// window.__plan().partial says so.
//
// Zones are fixed places with reserved lines, so two texts cannot lie over each other: title, marker (upper left), corner
// (upper right), left (the left column), lower (the lower third), progress (the label on the progress line), pause (the
// pause card). A text takes the first free line of its zone for as long as it lives; a long text takes as many lines as
// it measures. Nothing here fixes a size: the font size of each kind is the page's own style for it (the theme's type
// sizes), the zones sit where the theme's furniture puts each piece, and a film or a theme may also set
// --plan-size-<kind>, --plan-gap, --plan-plate and --zone-<name>-<x|right|y|w|h|lines> on #type, or give zones of its
// own in the plan. Key lines, list lines and headlines stand on a soft dark plate that is never lighter than --plan-plate
// (0.5; 0 takes the plates away) and darkens as far as the picture behind the words is bright (the theme's
// furniture.plate), measured on the frame as it is drawn.
//
// For the checks: window.__plan() returns every entry with its resolved times, zone and box; window.__planAt() says what
// each entry shows at the moment the page was last drawn (plan_coverage, plan_layout and cue_bound read both).
import { THREE, fetchJSON } from './kit.js';
import { tx, headline, keyText, mono, pin, ring, box, strictCues } from './type.js';
import { SHOTS, spoken, phraseFor, counted, counter, find, seen, built, timeline, stateAt, current } from './devices.js';

const STAGE = [1920, 1080];
const FADE_OUT = 0.3;

// The zones. Where the theme's furniture says where a piece sits (themes/ania.json "furniture"), the zone is there; the
// numbers written here are the same values, used only when the page has no theme.
function themeZones() {
  const F = (window.__theme && window.__theme.furniture) || {};
  const pick = (group, key, fallback) => (F[group] && typeof F[group][key] === 'number' ? F[group][key] : fallback);
  const keyX = pick('key', 'x', 160);
  const keyW = Math.min(pick('key', 'w_max', 1700), pick('key', 'right', 1860) - keyX);
  return {
    title: { x: pick('title', 'x', 160), y: pick('title', 'eyebrow_y_read', 356) - 16, w: pick('title', 'w', 1500), h: 470 },
    marker: { x: pick('chapter', 'rule_x', 150), y: pick('chapter', 'y', 56), w: 1000, lines: 1 },
    corner: { right: pick('mark', 'right', 88), y: pick('mark', 'y', 64), w: 640, lines: 1 },
    left: { x: keyX, y: pick('key', 'y', 160), w: keyW, lines: 6 },
    lower: { x: keyX, y: 740, w: keyW, lines: 2 },
    progress: { x: pick('progress', 'x0', 96), y: pick('progress', 'y', 1036) - 76, w: pick('progress', 'zone_w', 900), h: 64 },
    pause: { x: pick('think', 'x', 168), y: pick('think', 'y', 140) - 6, w: pick('think', 'w', 560) + 80, h: 84 },
  };
}
// The theme's safe area (furniture.safe): [left, top, right, bottom]. Its bottom is the line the progress label lives
// under, which is why plan_layout lets the class "guide" reach past it.
const themeSafe = () => {
  const s = (window.__theme && window.__theme.furniture && window.__theme.furniture.safe) || {};
  const edge = (key, fallback) => (typeof s[key] === 'number' ? s[key] : fallback);
  return [edge('left', 30), edge('top', 30), edge('right', STAGE[0] - 30), edge('bottom', STAGE[1] - 112)];
};
const chapter = key => {
  const c = (window.__theme && window.__theme.furniture && window.__theme.furniture.chapter) || {};
  return { rule_dy: (c.rule_y ?? 74) - (c.y ?? 56), rule_w: c.rule_w ?? 64, rule_h: c.rule_h ?? 4, text_dx: (c.x ?? 232) - (c.rule_x ?? 150), hold: c.hold ?? 3.6 }[key];
};

// What each kind is by default: its zone, how long it stays, the page style its size is read from.
const KINDS = {
  title: { zone: 'title' },
  headline: { zone: 'left', until: 'take', style: 'headline' },
  key: { zone: 'left', until: 'take', style: 'keyline' },
  list: { zone: 'left', until: 'take' },
  item: { zone: 'left', until: 'group', style: 'keyline item' },
  marker: { zone: 'marker', style: 'mono big' },
  mono: { zone: 'corner', until: 'take', style: 'mono big' },
  counter: { zone: 'corner', until: 'shot', style: 'mono big' },
  pin: { until: 'take', bound: true },
  ring: { until: { seconds: 2.5 }, bound: true },
  pause: { zone: 'pause' },
  progress: { zone: 'progress', until: 'film' },
};

// ---------------------------------------------------------------------------------------------------------------------
// The film: an episode with a plan
// ---------------------------------------------------------------------------------------------------------------------

export function film(EP) {
  if (!EP.plan) {
    throw new Error('film(): the episode gives no text plan (plan: { entries: [...] } or plan: \'file\')');
  }
  if (EP.furniture) {
    throw new Error('film(): an episode with a text plan gives no furniture of its own: every page text is an entry of the plan');
  }
  strictCues();      // in a film with a text plan no cue falls back in silence: type.js at() refuses a phrase the voice does not say, as devices.js cue() does
  let W = null;
  let PLAN = EP.plan;
  let LINE = [];
  const shots = EP.shots || SHOTS;
  return {
    ...EP,
    shots,
    async world(ctx) {
      // every font the page names is loaded before anything is measured
      await Promise.all([...document.fonts].map(face => face.load().catch(() => null)));
      if (PLAN === 'file') {
        try {
          PLAN = await fetchJSON('/ep/' + ctx.LANG + '/plan.json');
        } catch (err) {
          throw new Error('text plan: plan: \'file\' reads <episode>/' + ctx.LANG + '/plan.json, which could not be read (' + err.message + ')');
        }
      }
      W = await EP.world(ctx);
      LINE = timeline(ctx, shots);      // on the world's clock, which is the one the type layer reads while the world is built
      return W;
    },
    furniture(api) {
      return compile(PLAN, api, W, LINE);
    },
  };
}

// The keys the plan, an entry, a cue and an `until` may have. Anything else is a slip of the keyboard, and an error.
const KEYS = {
  plan: ['entries', 'inworld', 'unused', 'zones'],
  entry: ['id', 'kind', 'text', 'eyebrow', 'cue', 'until', 'zone', 'slot', 'object', 'anchor', 'side', 'len', 'accent', 'from', 'steps', 'seconds', 'labels', 'items', 'case'],
  item: ['text', 'cue', 'zone', 'slot'],
  cue: ['take', 'say', 'start', 'end', 'shot', 'film', 'lead', 'plus', 'nth'],
  until: ['take', 'say', 'end', 'nth', 'seconds', 'entry', 'group'],
};
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const strange = (obj, allowed) => Object.keys(obj).filter(k => !k.startsWith('_') && !allowed.includes(k));

// The film's clock and the world's. A breath of the voice (time.json "pauses") stops the world, so after it the film's
// clock is ahead by its length. Exact for breaths that hold the picture; a breath that flows (time.json "pause_flow")
// slows the world across a window instead, and inside that window these are off by part of the breath. So the plan
// itself does not use them when the engine hands it its own mapping (api.toWorld, api.toFilm: what seek() draws by,
// flowing breaths included); they are what it falls back to, and what a film or a proof may ask by name.
export function clocks(T) {
  const breaths = (T.pauses || []).map(p => ({ at: p.at, dur: p.dur }));
  const toWorld = tf => {
    let before = 0;
    for (const b of breaths) {
      if (tf <= b.at) {
        break;
      }
      if (tf < b.at + b.dur) {
        return b.at - before;
      }
      before += b.dur;
    }
    return tf - before;
  };
  const toFilm = tw => {
    let before = 0;
    for (const b of breaths) {
      if (tw <= b.at - before) {
        break;
      }
      before += b.dur;
    }
    return tw + before;
  };
  return { toWorld, toFilm, breaths: breaths.length };
}

// ---------------------------------------------------------------------------------------------------------------------
// The theme: sizes and zones as the page has them
// ---------------------------------------------------------------------------------------------------------------------

const stage = () => document.getElementById('type');

function cssNumber(name, fallback) {
  const raw = getComputedStyle(stage()).getPropertyValue(name).trim();
  const n = parseFloat(raw);
  return raw === '' || Number.isNaN(n) ? fallback : n;
}

// The font size and line height the page's style gives a class of text, in stage pixels.
function styleOf(cls) {
  const probe = document.createElement('div');
  probe.className = cls;
  probe.textContent = 'x';
  stage().appendChild(probe);
  const cs = getComputedStyle(probe);
  const size = parseFloat(cs.fontSize);
  const lineHeight = parseFloat(cs.lineHeight) || size * 1.2;
  probe.remove();
  return { size, lineHeight };
}

function readZones(own) {
  const gap = cssNumber('--plan-gap', 24);
  const keySize = cssNumber('--plan-size-key', styleOf('keyline').size);
  const pitch = Math.ceil(keySize * styleOf('keyline').lineHeight / styleOf('keyline').size + gap);
  const zones = {};
  for (const [name, base] of Object.entries({ ...themeZones(), ...(own || {}) })) {
    const z = { ...base };
    for (const key of ['x', 'right', 'y', 'w', 'h', 'lines']) {
      const v = cssNumber('--zone-' + name + '-' + key, z[key]);
      if (v !== undefined) {
        z[key] = v;
      }
    }
    z.name = name;
    z.gap = gap;
    z.pitch = z.lines === undefined ? z.h : pitch;
    z.left = z.right !== undefined ? STAGE[0] - z.right - z.w : z.x;
    zones[name] = z;
  }
  return zones;
}

// The place a zone keeps for `span` lines from line `slot`: [x0, y0, x1, y1].
function placeOf(z, slot, span) {
  if (z.lines === undefined) {
    return [z.left, z.y, z.left + z.w, z.y + z.h];
  }
  return [z.left, z.y + slot * z.pitch, z.left + z.w, z.y + (slot + span) * z.pitch - z.gap];
}

const overlap = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const sec = t => (t === undefined ? 'the end' : t.toFixed(2) + ' s');

// ---------------------------------------------------------------------------------------------------------------------
// The plan, compiled: every entry resolved, checked and made; one error that lists every fault
// ---------------------------------------------------------------------------------------------------------------------

function compile(PLAN, api, W, LINE) {
  const { TIME, LANG, SCRIPT } = api;
  if (!isObject(PLAN) || !Array.isArray(PLAN.entries)) {
    throw new Error('text plan: the plan is { entries: [...] } with a list of entries' + (isObject(PLAN) ? '' : ', not ' + (Array.isArray(PLAN) ? 'a list' : typeof PLAN)));
  }
  if (PLAN.zones !== undefined && (!isObject(PLAN.zones) || Object.values(PLAN.zones).some(z => !isObject(z)))) {
    throw new Error('text plan: zones is { name: { x or right, y, w, lines or h } }');
  }
  const C = typeof api.toWorld === 'function' && typeof api.toFilm === 'function' ? { toWorld: api.toWorld, toFilm: api.toFilm } : clocks(TIME);
  const Z = readZones(PLAN.zones);
  const plateStrength = cssNumber('--plan-plate', 0.5);
  const worldTook = new Set(window.__textUsed ? window.__textUsed() : []);
  const faults = [];
  const fault = (e, why) => {
    faults.push((e ? 'entry "' + e.id + '" (' + e.kind + '): ' : '') + why);
    if (e) {
      e.bad = true;
    }
  };
  for (const key of strange(PLAN, KEYS.plan)) {
    fault(null, 'the plan has no key "' + key + '" (its keys: ' + KEYS.plan.join(', ') + ')');
  }
  // A number of the plan: seconds, a line of a zone, the nth time a phrase is said. false (and a fault) when it is not one.
  const number = (e, value, what, { whole = false, min = -Infinity } = {}) => {
    if (typeof value === 'number' && Number.isFinite(value) && value >= min && (!whole || Number.isInteger(value))) {
      return true;
    }
    fault(e, what + ' must be a' + (whole ? ' whole' : '') + ' number' + (min > -Infinity ? ', ' + min + ' or more' : '') + ', not ' + JSON.stringify(value));
    return false;
  };
  // The shots of the whole film (world clock), and the ones this page built: fewer when it was opened with ?only=.
  const partial = new URLSearchParams(window.location.search).has('only');
  const shotOf = tw => LINE.filter(s => tw >= s.t0 - 1e-6).pop() || LINE[0] || null;
  for (const rec of built()) {
    const s = LINE.find(x => x.id === rec.id);
    if (!s || Math.abs(s.t0 - rec.t0) > 1e-6 || Math.abs(s.t1 - rec.t1) > 1e-6) {
      throw new Error('text plan: shot "' + rec.id + '" runs from ' + rec.t0 + ' to ' + rec.t1 + ' s in the engine and ' + (s ? 'from ' + s.t0 + ' to ' + s.t1 + ' s' : 'not at all') + ' in page/devices.js timeline(): the two must lay shots out the same way');
    }
  }
  const lineOf = id => TIME.lines.find(l => l.id === id) || null;
  const refs = new Set();
  const textOf = (e, ref, what = 'text') => {
    if (!Array.isArray(ref) || ref.length !== 2) {
      fault(e, 'its ' + what + ' is [section, index] of the script\'s TEXTO, never the words themselves');
      return null;
    }
    try {
      const words = tx(ref[0], ref[1]);
      refs.add(ref[0] + ':' + ref[1]);
      return words;
    } catch (err) {
      fault(e, 'its ' + what + ' [' + ref.join(', ') + '] is not in the script (' + err.message + ')');
      return null;
    }
  };

  // ---- 1. the entries, a list's lines among them
  const entries = [];
  const groups = new Map();
  const ids = new Set();
  const add = (e, keys = KEYS.entry) => {
    if (typeof e.id !== 'string' || !/^[a-z][a-z0-9_]*$/i.test(e.id)) {
      return fault(null, 'an entry has no usable id (' + JSON.stringify(e.id) + '): letters, figures and _ only');
    }
    if (ids.has(e.id)) {
      return fault(e, 'this id is used twice');
    }
    ids.add(e.id);
    if (!Object.prototype.hasOwnProperty.call(KINDS, e.kind)) {
      return fault(e, 'no such kind (kinds: ' + Object.keys(KINDS).filter(k => k !== 'item').join(', ') + ')');
    }
    if (e.case !== undefined && e.case !== 'keep' && e.case !== 'upper') {
      return fault(e, 'its case is \'keep\' or \'upper\', not ' + JSON.stringify(e.case));
    }
    const slips = strange(e, [...keys, 'id', 'kind', 'group']);
    if (slips.length) {
      return fault(e, 'has no key "' + slips.join('", "') + '" (the keys of an entry: ' + keys.join(', ') + ')');
    }
    entries.push(e);
    return e;
  };
  PLAN.entries.forEach((raw, n) => {
    if (!isObject(raw)) {
      fault(null, 'entry ' + (n + 1) + ' of the plan is not an entry ({ id, kind, text, cue, ... }) but ' + JSON.stringify(raw));
      return;
    }
    if (raw.kind !== 'list') {
      add({ ...raw });
      return;
    }
    const group = add({ ...raw, items: undefined });
    if (!group) {
      return;
    }
    const g = { id: raw.id, kind: 'list', until: raw.until === undefined ? KINDS.list.until : raw.until, items: [] };
    groups.set(raw.id, g);
    const items = Array.isArray(raw.items) ? raw.items : [];
    items.forEach((item, k) => {
      if (!isObject(item)) {
        fault(group, 'line ' + (k + 1) + ' of the list is not { text, cue } but ' + JSON.stringify(item));
        return;
      }
      const e = add({ ...item, id: raw.id + '_' + (k + 1), kind: 'item', zone: item.zone || raw.zone, group: raw.id }, KEYS.item);
      if (e) {
        g.items.push(e);
      }
    });
    if (!items.length) {
      fault(group, 'a list has lines: items: [{ text, cue }]');
    } else if (g.items.length !== items.length) {
      g.bad = true;
    }
  });
  const byId = new Map(entries.map(e => [e.id, e]));
  const shown = entries.filter(e => e.kind !== 'list');

  // ---- 2. words and cues
  for (const e of shown) {
    if (e.kind !== 'ring' && e.kind !== 'progress') {
      e.words = textOf(e, e.text);
    }
    if (e.kind === 'title' && e.eyebrow) {
      e.eyebrowWords = textOf(e, e.eyebrow, 'eyebrow');
    }
    if (!e.bad) {
      resolveCue(e);
    }
  }
  function resolveCue(e) {
    const c = e.cue;
    if (!isObject(c)) {
      return fault(e, 'has no cue: { take, say }, { take }, { take, start: true }, { take, end: true }, { shot } or { film: \'start\' }');
    }
    const slips = strange(c, KEYS.cue);
    if (slips.length) {
      return fault(e, 'its cue has no key "' + slips.join('", "') + '" (the keys of a cue: ' + KEYS.cue.join(', ') + ')');
    }
    if ((c.lead !== undefined && !number(e, c.lead, 'its cue\'s lead (seconds)')) || (c.plus !== undefined && !number(e, c.plus, 'its cue\'s plus (seconds)'))
      || (c.nth !== undefined && !number(e, c.nth, 'its cue\'s nth', { whole: true, min: 0 }))) {
      return null;
    }
    let t = 0;
    let lead = 0;
    if (c.take !== undefined) {
      const L = lineOf(c.take);
      if (!L) {
        return fault(e, 'its cue names take "' + c.take + '", which this film does not have');
      }
      e.take = c.take;
      t = c.end ? L.end : L.start;
      if (!c.start && !c.end) {
        const own = c.say === undefined;
        const phrase = own ? e.words : phraseFor(c.say, LANG);
        if (own && !phrase) {
          return fault(e, 'has no words of its own to be cued on: give the phrase the voice says (cue.say) or cue it on the take\'s start (cue.start)');
        }
        if (!own && (phrase === undefined || phrase === null)) {
          return fault(e, 'has no cue phrase for the language "' + LANG + '" (cue.say gives: ' + Object.keys(c.say).join(', ') + '): a language without the phrase needs its own');
        }
        const hit = phrase ? spoken(L, phrase, c.nth || 0) : null;
        if (!hit) {
          return fault(e, own
            ? 'its words "' + phrase + '" are not said in take ' + c.take + ' (' + LANG + ': "' + L.text + '"): give the phrase the voice says (cue.say) or cue it on the take\'s start (cue.start)'
            : 'the cue phrase "' + phrase + '" is not said ' + (c.nth ? (c.nth + 1) + ' times ' : '') + 'in take ' + c.take + ' (' + LANG + ': "' + L.text + '")');
        }
        t = hit.s;
        lead = 0.15;
        e.say = phrase;
      }
    } else if (c.shot !== undefined) {
      const rec = LINE.find(s => s.id === c.shot);
      if (!rec) {
        return fault(e, 'its cue names shot "' + c.shot + '", which this film does not have (shots: ' + LINE.map(s => s.id).join(', ') + ')');
      }
      t = C.toFilm(rec.t0);
    } else if (c.film !== 'start') {
      return fault(e, 'its cue is none of { take, say }, { take }, { take, start: true }, { shot }, { film: \'start\' }');
    }
    e.t = t + (c.plus || 0);
    e.at = Math.max(0, e.t - (c.lead === undefined ? lead : c.lead));
    return e;
  }

  // a headline shows only words of its take, each as the voice says it
  for (const e of shown.filter(x => x.kind === 'headline' && !x.bad)) {
    const L = e.take ? lineOf(e.take) : null;
    const hit = L ? spoken(L, e.words) : null;
    if (!L) {
      fault(e, 'a headline is cued on the take that says it');
    } else if (!hit) {
      fault(e, 'the voice does not say its words "' + e.words + '" in take ' + e.take + ' (' + LANG + ': "' + L.text + '"): a headline shows only words of its take');
    } else {
      e.times = hit.words.map(w => w.s - 0.08);
      e.whole = hit.words[hit.words.length - 1].s;      // the voice begins its last word: from here the headline is all there
    }
  }

  // a counter shows the number the voice says
  for (const e of shown.filter(x => x.kind === 'counter' && !x.bad)) {
    try {
      e.stepsAt = (e.steps || []).map(s => counted(s.take || e.take, s.say, s.value, { nth: s.nth }));
      if (!e.stepsAt.length) {
        fault(e, 'a counter has steps: [{ say, value }]');
      }
      e.value = counter(e.stepsAt, e.from || 0, e.id);
    } catch (err) {
      fault(e, err.message);
    }
  }

  // ---- 3. how long each stays
  function resolveUntil(e, u) {
    const L = e.take ? lineOf(e.take) : null;
    let out;
    if (isObject(u)) {
      const slips = strange(u, KEYS.until);
      if (slips.length) {
        return fault(e, 'its until has no key "' + slips.join('", "') + '" (the keys of an until: ' + KEYS.until.join(', ') + ')');
      }
    }
    if (u === 'film') {
      out = undefined;
    } else if (u === 'take') {
      if (!L) {
        return fault(e, 'until \'take\' needs a cue on a take');
      }
      out = L.end + 0.6;
    } else if (u === 'shot') {
      const rec = shotOf(C.toWorld(e.t));
      if (!rec) {
        return fault(e, 'until \'shot\': this film has no shots');
      }
      out = C.toFilm(rec.t1) - 0.35;
    } else if (u === 'group' || (u && u.group !== undefined)) {
      const g = groups.get(u === 'group' ? e.group : u.group);
      if (!g || g.bad) {
        return fault(e, 'until names a list (' + JSON.stringify(u === 'group' ? e.group : u.group) + ') that is not in the plan or has a fault');
      }
      out = g.out;
    } else if (u && u.entry !== undefined) {
      const other = byId.get(u.entry);
      if (!other || other.at === undefined || other.bad) {
        return fault(e, 'until names entry "' + u.entry + '", which is not in the plan or has a fault');
      }
      out = other.at - FADE_OUT - 0.02;
    } else if (u && u.seconds !== undefined) {
      if (!number(e, u.seconds, 'until: seconds')) {
        return null;
      }
      out = e.t + u.seconds;
    } else if (u && u.take !== undefined) {
      const X = lineOf(u.take);
      if (!X) {
        return fault(e, 'until names take "' + u.take + '", which this film does not have');
      }
      if (u.say !== undefined) {
        const phrase = phraseFor(u.say, LANG);
        const hit = phrase ? spoken(X, phrase, u.nth || 0) : null;
        if (!hit) {
          return fault(e, 'until: the phrase "' + phrase + '" is not said in take ' + u.take + ' (' + LANG + ': "' + X.text + '")');
        }
        out = hit.s - 0.42;
      } else {
        out = u.end ? X.end + 0.6 : X.start - 0.45;
      }
    } else {
      return fault(e, 'does not say how long it stays: until \'take\', \'shot\', \'film\', { take }, { take, say }, { seconds }, { entry } or { group }');
    }
    if (out !== undefined && out <= e.at + 0.05) {
      return fault(e, 'would leave (' + sec(out) + ') before it appears (' + sec(e.at) + ')');
    }
    e.out = out;
    return e;
  }
  for (const g of groups.values()) {
    const lines = g.items.filter(e => !e.bad);
    if (g.bad || lines.length !== g.items.length || !lines.length) {
      g.bad = true;
      continue;
    }
    for (let k = 1; k < lines.length; k++) {
      if (lines[k].t < lines[k - 1].t) {
        fault(lines[k], 'the list shows it before "' + lines[k - 1].id + '" but the voice names it after: a list\'s lines appear in the order they are said');
      }
    }
    const last = lines[lines.length - 1];
    const whole = { id: g.id, kind: 'list', take: last.take, t: last.t, at: lines[0].at };
    resolveUntil(whole, g.until);
    g.bad = !!whole.bad;
    g.out = whole.out;
  }
  for (const e of shown.filter(x => !x.bad)) {
    if (e.kind === 'pause') {
      if (!(typeof e.seconds === 'number' && e.seconds > 0 && Number.isFinite(e.seconds))) {
        fault(e, 'a pause says how long it lasts (seconds)');
      } else {
        e.out = e.t + e.seconds + 0.4;
      }
    } else {
      const u = e.until !== undefined ? e.until : e.kind === 'marker' ? { seconds: chapter('hold') } : KINDS[e.kind].until;
      resolveUntil(e, u === undefined ? null : u);
    }
  }

  // ---- 4. every text of the script is on the page, in the world, or left out on purpose
  // inworld: [[section, index], ...]; unused: [[section, index, 'why'], ...]
  const declared = (list, name) => {
    if (list !== undefined && !Array.isArray(list)) {
      fault(null, '"' + name + '" is a list of [section, index' + (name === 'unused' ? ', \'why\'' : '') + ']');
      return [];
    }
    return (list || []).filter(r => {
      const ok = Array.isArray(r) && r.length >= 2 && Number.isInteger(r[0]) && Number.isInteger(r[1]);
      if (!ok) {
        fault(null, '"' + name + '" holds ' + JSON.stringify(r) + ', which is not [section, index' + (name === 'unused' ? ', \'why\'' : '') + ']');
      }
      return ok;
    });
  };
  const inworld = new Set(declared(PLAN.inworld, 'inworld').map(r => r[0] + ':' + r[1]));
  const unused = new Map(declared(PLAN.unused, 'unused').map(r => [r[0] + ':' + r[1], r[2]]));
  for (const e of shown.filter(x => x.kind === 'progress')) {
    if (e.labels !== undefined && (!Array.isArray(e.labels) || e.labels.some(label => !isObject(label)))) {
      fault(e, 'its labels are [{ text, cue }]');
      continue;
    }
    e.labels = (e.labels || []).map(label => ({ ...label, words: textOf(e, label.text, 'label') }));
  }
  const inScript = new Set();
  for (const s of SCRIPT.sections || []) {
    (s.texto || []).forEach((words, i) => {
      const key = s.n + ':' + i;
      inScript.add(key);
      if (!String(words).trim() || refs.has(key)) {
        return;
      }
      if (inworld.has(key)) {
        if (!worldTook.has(key)) {
          fault(null, 'text ' + key + ' "' + words + '" is declared in-world but the world never took it (tx(' + s.n + ', ' + i + ')): the viewer would not see it');
        }
      } else if (unused.has(key)) {
        if (!String(unused.get(key) || '').trim()) {
          fault(null, 'text ' + key + ' "' + words + '" is declared unused without a reason: unused: [[' + s.n + ', ' + i + ', \'why\']]');
        }
      } else {
        fault(null, 'text ' + key + ' "' + words + '" of the script is used by no entry: give it an entry, or declare it in "inworld" or in "unused" with a reason');
      }
    });
  }
  for (const key of [...inworld, ...unused.keys()]) {
    if (!inScript.has(key)) {
      fault(null, 'the plan declares text ' + key + ', which the script does not have');
    }
  }

  // ---- 5. a pin or a ring points at its object, and the viewer sees that object at the cue
  for (const e of shown.filter(x => KINDS[x.kind].bound && !x.bad)) {
    if (!e.object) {
      fault(e, 'is bound to an object of the world by name (object: \'...\'), never to a place on the screen');
      continue;
    }
    try {
      e.obj = find(W, e.object);
    } catch (err) {
      fault(e, 'its object does not exist: ' + err.message);
      continue;
    }
    if (e.side !== undefined && (e.kind !== 'pin' || !['t', 'b', 'l', 'r'].includes(e.side))) {
      fault(e, e.kind === 'pin' ? 'its side is \'t\', \'b\', \'l\' or \'r\', not ' + JSON.stringify(e.side) : 'a ring has no side');
      continue;
    }
    e.anchor = e.anchor || (e.kind === 'pin' ? { t: 'top', b: 'bottom' }[e.side || 't'] || 'center' : 'center');
    const on = shotOf(C.toWorld(e.t));
    if (!on || !built().some(r => r.id === on.id)) {
      if (on && partial) {
        e.skip = true;      // this page was asked for other shots only: the entry is left out, not judged
      } else {
        fault(e, 'no shot is known at its cue (make the shots with shot() of page/devices.js)');
      }
      continue;
    }
    const rec = stateAt(W, C.toWorld(e.t));
    const s = seen(W, rec.camera, e.obj, e.anchor);
    const at = 'at its cue (' + sec(e.t) + ', shot ' + rec.id + ')';
    if (!s.shown) {
      fault(e, 'its object "' + e.object + '" is hidden ' + at);
    } else if (!s.onScreen) {
      fault(e, 'its object "' + e.object + '" is off screen ' + at + (s.p ? ': it would be at ' + Math.round(s.p[0]) + ', ' + Math.round(s.p[1]) + ' of the 1920 x 1080 stage' : ': it is behind the camera'));
    } else if (s.occluded) {
      fault(e, 'its object "' + e.object + '" is behind "' + s.by + '" ' + at);
    } else if (e.kind === 'ring') {
      e.size = screenSize(e.obj, rec.camera);
    }
  }

  // ---- 6. the elements, each in a free line of its zone
  const placed = [];
  const furniture = { think: [] };
  const alive = (a, b) => a.from < b.to && b.from < a.to;
  for (const e of shown.filter(x => !x.bad && !x.skip).sort((a, b) => a.at - b.at)) {
    const zoneName = e.zone || KINDS[e.kind].zone;
    const z = zoneName && Object.prototype.hasOwnProperty.call(Z, zoneName) ? Z[zoneName] : null;
    if (zoneName && !z) {
      fault(e, 'no zone ' + JSON.stringify(zoneName) + ' (zones: ' + Object.keys(Z).join(', ') + ')');
      continue;
    }
    if (z && KINDS[e.kind].bound) {
      fault(e, 'a ' + e.kind + ' follows its object and takes no zone');
      continue;
    }
    const lines = z && z.lines !== undefined ? z.lines : 1;
    if (z && e.slot !== undefined && !(Number.isInteger(e.slot) && e.slot >= 0 && e.slot < lines)) {
      fault(e, 'slot ' + JSON.stringify(e.slot) + ' is not a line of zone "' + zoneName + '": its lines are 0 to ' + (lines - 1));
      continue;
    }
    make(e, z);
    if (e.bad || !z) {
      continue;
    }
    if (z.lines !== undefined && e.height === undefined) {
      fault(e, 'a ' + e.kind + ' has a place of its own, not a line: zone "' + zoneName + '" has lines (leave its zone out)');
      continue;
    }
    if (z.lines === undefined && e.height > z.h + 1) {
      fault(e, 'its words are ' + Math.round(e.height) + ' px high and zone "' + zoneName + '" is ' + z.h + ' px: shorten the text in the script or put it in a zone with lines');
      continue;
    }
    const life = { from: e.at, to: e.out === undefined ? Infinity : e.out + FADE_OUT };
    const span = z.lines === undefined ? 1 : Math.max(1, Math.ceil((e.height + z.gap - 1) / z.pitch));
    const holders = placed.filter(p => p.zone === zoneName && alive(p, life));
    const others = placed.filter(p => p.zone !== zoneName && alive(p, life));
    const free = s => !holders.some(p => s < p.slot + p.span && p.slot < s + span) && !others.some(p => overlap(p.rect, placeOf(z, s, span)));
    let slot = e.slot;
    if (slot !== undefined) {
      const holder = holders.find(p => slot < p.slot + p.span && p.slot < slot + span);
      if (holder) {
        fault(e, 'line ' + slot + ' of zone "' + zoneName + '" is held by entry "' + holder.id + '" from ' + sec(holder.from) + ' to ' + sec(holder.out) + ': two entries cannot be alive in one line of a zone at the same time');
        continue;
      }
    } else {
      slot = 0;
      while (z.lines !== undefined && slot + span <= lines && !free(slot)) {
        slot++;
      }
      // a zone of one fixed height holds one entry: the next may come in while the last one fades, not while it still stands
      const stands = z.lines === undefined && holders.find(p => p.from < (e.out === undefined ? Infinity : e.out) && e.at < (p.out === undefined ? Infinity : p.out));
      if (stands) {
        fault(e, 'zone "' + zoneName + '" holds one entry and "' + stands.id + '" is in it from ' + sec(stands.from) + ' to ' + sec(stands.out) + ': end one before the other begins');
        continue;
      }
    }
    if (slot + span > lines) {
      fault(e, 'needs ' + span + (span === 1 ? ' line' : ' lines') + ' of zone "' + zoneName + '" at ' + sec(e.at) + ' and none is free (the zone has ' + lines + '; alive then: ' + ([...holders, ...others].map(p => p.id).join(', ') || 'nothing') + ')');
      continue;
    }
    const rect = placeOf(z, slot, span);
    const clash = others.find(p => overlap(p.rect, rect));
    if (clash) {
      fault(e, 'its place in zone "' + zoneName + '" overlaps the place of entry "' + clash.id + '" in zone "' + clash.zone + '" while both are on screen (' + sec(Math.max(e.at, clash.from)) + '): end one earlier or move one');
      continue;
    }
    Object.assign(e, { zone: zoneName, slot, span, rect });
    placed.push({ id: e.id, zone: zoneName, slot, span, rect, from: life.from, to: life.to, out: e.out });
    for (const it of e.made || []) {
      it.el.style.top = (rect[1] + (it.dy || 0)) + 'px';
    }
    if (e.plate) {
      const m = e.measured;
      const px = Math.max(60, m.h * 0.5);
      const py = Math.max(36, m.h * 0.45);
      Object.assign(e.plate.el.style, { left: (m.x - px) + 'px', top: (rect[1] + m.y - py) + 'px', width: (m.w + 2 * px) + 'px', height: (m.h + 2 * py) + 'px' });
      e.plate.el.style.setProperty('--k', plateStrength);
      e.lit = [m.x, rect[1] + m.y, m.w, m.h];      // where its words are: the plate darkens with the picture behind them
    }
  }

  // Makes the entry's elements with the type layer's own makers, at the top of the stage: its line is given afterwards.
  function make(e, z) {
    const tag = it => {
      if (e.case === 'keep') {
        it.el.classList.add('keep');      // a code name keeps its letters (page.html .keep)
      }
      it.el.classList.add('plan-' + e.id);
      it.el.dataset.plan = e.id;
      (e.made = e.made || []).push(it);
      return it;
    };
    const size = style => cssNumber('--plan-size-' + e.kind, styleOf(style).size);
    const side = z && z.right !== undefined ? { right: z.right, align: 'right' } : { x: z ? z.left : 0 };
    const timing = { at: e.at, out: e.out };
    // where the entry's object is on the stage now, or null while the viewer cannot see it there
    const point = () => {
      const rec = current();
      const s = rec ? seen(W, rec.camera, e.obj, e.anchor) : null;
      return s && s.shown && s.onScreen ? s.p : null;
    };
    if (e.kind === 'key' || e.kind === 'item' || e.kind === 'headline') {
      if (plateStrength > 0) {
        const darken = (t, d) => {
          if (e.lit) {
            d.style.setProperty('--k', Math.max(plateStrength, behind(e.lit[0], e.lit[1], e.lit[2], e.lit[3])).toFixed(3));
          }
        };
        e.plate = box('', { cls: 'hlplate', x: 0, y: 0, w: 10, h: 10, at: e.at - 0.1, out: e.out, fade: 0.5, update: darken });
      }
      if (e.kind === 'headline') {
        tag(headline(e.words, { x: z.left, y: 0, w: z.w, size: size('headline'), times: e.times, accent: e.accent, ...timing }));
      } else {
        const next = e.group ? groups.get(e.group).items[groups.get(e.group).items.indexOf(e) + 1] : null;
        const now = e.group ? (t, d) => d.classList.toggle('now', !next || t < next.at) : undefined;
        tag(keyText(e.words, { x: z.left, y: 0, w: z.w, size: size(KINDS[e.kind].style), cls: e.kind === 'item' ? 'item' : '', update: now, ...timing }));
      }
    } else if (e.kind === 'mono') {
      tag(mono(e.words, { ...side, y: 0, cls: 'big', ...timing }));
    } else if (e.kind === 'marker') {
      tag(box('', { cls: 'chaprule', x: z.left, y: 0, w: chapter('rule_w'), h: chapter('rule_h'), fade: 0.4, ...timing })).dy = chapter('rule_dy');
      tag(mono(e.words, { x: z.left + chapter('text_dx'), y: 0, cls: 'big chapter', at: e.at + 0.1, out: e.out }));
    } else if (e.kind === 'counter') {
      const show = (t, d) => {
        const text = e.words + ' ' + e.value(t);
        if (d.firstChild.textContent !== text) {
          d.firstChild.textContent = text;
        }
      };
      tag(box('<span>' + e.words + ' ' + (e.from || 0) + '</span>', { cls: 'mono big counter', ...side, y: 0, fade: 0.3, update: show, ...timing }));
    } else if (e.kind === 'pin') {
      tag(pin(e.words, { side: e.side || 't', len: e.len, pos: point, ...timing }));
    } else if (e.kind === 'ring') {
      tag(ring({ w: e.size[0], h: e.size[1], pos: point, ...timing }));
    } else if (e.kind === 'title') {
      furniture.title = { eyebrow: e.eyebrowWords || '', headline: e.words, at: e.at, out: e.out };
    } else if (e.kind === 'pause') {
      furniture.think.push({ label: e.words, at: e.t, dur: e.seconds, label_at: e.at, x: z.left, y: z.y, w: z.w - 80 });
    } else if (e.kind === 'progress') {
      const parts = (SCRIPT.sections || []).map(s => ({ t: api.sectionStart(s.n), label: '' })).filter(p => p.t !== null);
      for (const label of e.labels || []) {
        const sub = resolveCue({ id: e.id, kind: 'progress', cue: label.cue, words: label.words });
        if (sub && label.words) {
          parts.push({ t: sub.t, label: label.words, keep: (label.case || e.case) === 'keep' });
        }
      }
      furniture.progress = { at: e.at, out: e.out, parts: parts.sort((a, b) => a.t - b.t) };
    }
    if (e.bad || !e.made || !z || KINDS[e.kind].bound) {
      return;
    }
    // measured as it will be drawn: shown for a moment, with all its words
    const it = e.made[e.made.length - 1];
    const el = it.el;
    const typed = el.querySelector('span');
    const before = typed && !typed.children.length ? typed.textContent : null;
    if (before !== null && !before) {
      typed.textContent = e.words;
    }
    el.style.display = '';
    const r = wordsBox(el);
    e.height = el.offsetHeight;
    e.measured = { x: r[0], y: r[1], w: r[2] - r[0], h: r[3] - r[1] };
    const reach = z.right !== undefined ? z.left + z.w - r[0] : r[2] - z.left;
    el.style.display = 'none';
    if (before !== null) {
      typed.textContent = before;
    }
    if (reach > z.w + 1) {
      fault(e, 'its words are ' + Math.round(reach) + ' px wide and zone "' + z.name + '" is ' + z.w + ' px: shorten the text in the script or give it a wider zone');
    }
  }

  if (faults.length) {
    window.__planFaults = faults;
    throw new Error('text plan: ' + faults.length + (faults.length === 1 ? ' fault. ' : ' faults. ') + faults.slice(0, 12).join(' | '));
  }

  // ---- 7. for the checks
  const elementsOf = e => {
    if (e.made) {
      return e.made.map(it => it.el);
    }
    if (!e.words) {
      return [];
    }
    return [...stage().children].filter(d => d.dataset.t === e.words && (e.kind !== 'title' || d.classList.contains('headline')));
  };
  // (whole: for a headline whose words rise as the voice says them, the moment the voice begins the last one)
  const live = shown.filter(e => !e.skip);
  const report = live.map(e => ({
    id: e.id, kind: e.kind, text: e.words || '', words: e.words ? e.words.split(/\s+/).filter(Boolean).length : 0,
    zone: e.zone || null, slot: e.slot === undefined ? null : e.slot, span: e.span || null, box: e.rect || null,
    cue: e.t, at: e.kind === 'title' ? e.at + 0.25 : e.at, out: e.out === undefined ? null : e.out, take: e.take || null, say: e.say || null,
    whole: e.whole === undefined ? null : e.whole,
    group: e.group || null, object: e.object || null, anchor: e.anchor || null,
    steps: e.stepsAt ? e.stepsAt.map(s => ({ at: s.at, value: s.value, phrase: s.phrase })) : null, from: e.kind === 'counter' ? e.from || 0 : null,
  }));
  window.__plan = () => ({ lang: LANG, total: TIME.total, partial, left_out: shown.filter(e => e.skip).map(e => e.id), safe: themeSafe(), zones: Object.fromEntries(Object.values(Z).map(z => [z.name, placeOf(z, 0, z.lines || 1)])), entries: report, inworld: [...inworld], unused: [...unused.keys()] });
  window.__planAt = () => live.map(e => {
    const els = elementsOf(e).filter(d => !d.classList.contains('chaprule'));
    const el = els[els.length - 1];
    const on = !!el && el.style.display !== 'none' && el.style.visibility !== 'hidden';
    const state = { id: e.id, shown: on, opacity: on ? parseFloat(el.style.opacity) : 0, complete: 0, rect: null, point: null, object: null, value: null };
    if (on && e.kind !== 'ring') {
      const risen = [...el.querySelectorAll('.wi')];
      const letters = s => s.replace(/\s+/g, '').length;
      state.complete = risen.length ? risen.filter(w => parseFloat(w.style.opacity) >= 0.9).length / risen.length : Math.min(1, letters(el.textContent) / Math.max(1, letters(e.words || '')));
      state.rect = wordsBox(el).map(v => Math.round(v * 10) / 10);
    }
    if (e.obj) {
      const rec = current();
      state.object = rec ? seen(W, rec.camera, e.obj, e.anchor) : null;
      if (on) {
        // measured on the page as it is drawn, not read back from what the plan wrote: the centre of the ring, the foot
        // of the pin's leader (the edge of its box on the side of the object)
        const r = el.getBoundingClientRect();
        const cx = (r.left + r.right) / 2;
        const cy = (r.top + r.bottom) / 2;
        state.point = e.kind === 'ring' ? [cx, cy] : { t: [cx, r.bottom], b: [cx, r.top], r: [r.left, cy], l: [r.right, cy] }[e.side || 't'];
      }
    }
    if (e.kind === 'counter' && on) {
      state.value = Number((el.textContent.match(/-?\d+(?:\.\d+)?\s*$/) || [NaN])[0]);
    }
    return state;
  });
  return furniture;
}

// How bright the drawn picture is behind a stage rectangle, 0 to 1: the mean of its brightest quarter of pixels, 0 below
// the theme's furniture.plate.dark and 1 from dark + span up. It is read back from the frame the page has just drawn, so
// it is the same every time, and it is what page/furniture.js measures for its own plates. A plate of the plan is never
// lighter than --plan-plate and darkens up to full strength over a bright picture.
let probe = null;
function behind(x, y, w, h) {
  const canvas = document.getElementById('c');
  if (!canvas || !(w > 0) || !(h > 0)) {
    return 0;
  }
  const plate = (window.__theme && window.__theme.furniture && window.__theme.furniture.plate) || {};
  const dark = typeof plate.dark === 'number' ? plate.dark : 0.1;
  const span = typeof plate.span === 'number' && plate.span > 0 ? plate.span : 0.25;
  const scale = canvas.width / STAGE[0];
  const [n, m] = [160, 36];
  if (!probe) {
    probe = document.createElement('canvas');
    probe.width = n;
    probe.height = m;
    probe.pen = probe.getContext('2d', { willReadFrequently: true });
  }
  probe.pen.clearRect(0, 0, n, m);
  probe.pen.drawImage(canvas, x * scale, y * scale, w * scale, h * scale, 0, 0, n, m);
  const data = probe.pen.getImageData(0, 0, n, m).data;
  const light = [];
  for (let i = 0; i < data.length; i += 4) {
    light.push((0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255);
  }
  light.sort((a, b) => b - a);
  const quarter = light.length >> 2;
  let sum = 0;
  for (let i = 0; i < quarter; i++) {
    sum += light[i];
  }
  return Math.min(1, Math.max(0, (sum / quarter - dark) / span));
}

// The box around an element's words on the stage: [x0, y0, x1, y1].
function wordsBox(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const r = range.getBoundingClientRect();
  return [r.left, r.top, r.right, r.bottom];
}

// How large an object is on the stage, with room around it: the size of the ring that goes around it.
function screenSize(obj, cam) {
  const b = new THREE.Box3().setFromObject(obj);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const x of [b.min.x, b.max.x]) {
    for (const y of [b.min.y, b.max.y]) {
      for (const z of [b.min.z, b.max.z]) {
        const p = new THREE.Vector3(x, y, z).project(cam);
        x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
      }
    }
  }
  return [Math.max(90, (x1 - x0) * STAGE[0] / 2 * 1.3), Math.max(90, (y1 - y0) * STAGE[1] / 2 * 1.3)];
}
