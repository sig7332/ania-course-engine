// The small devices every film needs and every episode of the first series typed again for itself (the shot wrapper in 9
// versions, the cue wrapper in 14, five counters): one copy here, used by name. A library of what repeats, not a framework.
//
//   import { shot, SHOTS, camera, cue, counter, counted, lamp, find, seen } from '@engine/page/devices.js';
//
//   shot(id, when, build)      one shot. when: 'start', a take id (the shot starts a little before its first word) or a
//                              function of the engine's api that returns seconds. build(ctx) returns { camera, update(t, u,
//                              dur, v), hold }. hold: { from, seconds } (or holds: [...]): from `from` seconds into the shot
//                              the world stands still for `seconds`; v is the shot's time with the holds taken out, so
//                              whatever moves on v is still during a hold. A hold that does not fit in its shot, or two
//                              that overlap, is an error. SHOTS is the list the episode hands to the engine.
//   camera({ lens, keys })     a camera on a path. lens: focal length in mm for a frame 36 mm wide (the film's picture is
//                              16:9). keys: [{ t, p: [x, y, z], l: [x, y, z], ease }], t in seconds into the shot or 'end'.
//                              Optional focus (metres, or [[t, metres], ...]) and fstop. Returns { cam, move(v, dur) };
//                              move() poses the camera and returns the camState for the world. A film has at most two
//                              lenses (lenses(n) changes that): a third is an error, not a habit.
//   cue(take, say, o)          when the voice says a phrase, in seconds on the clock the caller is on. say: the phrase, or
//                              { es: '...', en: '...' } when the languages differ. A phrase that is not said in that take in
//                              the language being built is an error that names the take: there is no fallback.
//   counter(steps, from)       a number that changes on cues: steps [{ at, value }] -> value(t). counted(take, say, value)
//                              makes one step and refuses a value that is not the number the voice says in that phrase
//                              (figures, or the number words of Spanish and English up to twenty, with hundred and thousand).
//   lamp(W, name, { at })      an emitter that is dark until `at` (seconds on the world's clock: cue(take, phrase)) and lit
//                              after it, in every shot made with shot(): declared once, never set by hand in a shot.
//   find(W, name)              an object of the world by name: a prop ('motor') or a named node inside one ('bench/label').
//   seen(W, cam, obj, anchor)  where the object is on the stage and whether a viewer can see it there:
//                              { p: [x, y] | null, shown, onScreen, occluded, by }.
// For the text plan (page/plan.js) and the checks: built(), timeline(api), shotAt(tw), stateAt(W, tw), current(), and
// window.__devices().
//
// A film's own code runs while its page loads. If it throws there (a shot declared twice, film() without a plan, a slip of
// the keyboard at the top of episode.js) the engine's boot() never runs, and without the lines below nothing would set
// window.__ready or window.__error: every tool would wait out its ten minutes and say nothing. The page says what went wrong.
import { THREE, makeCam, camPath, key, ramp } from './kit.js';
import { line, setTime } from './type.js';

const STAGE = [1920, 1080];

if (typeof window !== 'undefined') {
  const tell = what => {
    if (!window.__ready && !window.__error) {
      window.__error = String((what && (what.stack || what.message)) || what);
    }
  };
  window.addEventListener('error', e => tell(e.error || e.message));
  window.addEventListener('unhandledrejection', e => tell(e.reason));
}

// ---- Words: when the voice says a phrase

// A word as it is compared: lower case, no accents, no punctuation.
export const plain = word => String(word).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');

// The words of `phrase` as the voice says them in the take `L` (a line of time.json), the nth time: { s, e, words } or null.
export function spoken(L, phrase, nth = 0) {
  const want = String(phrase).split(/\s+/).map(plain).filter(Boolean);
  if (!want.length) {
    return null;
  }
  let found = 0;
  for (let i = 0; i + want.length <= L.words.length; i++) {
    if (want.every((w, k) => plain(L.words[i + k].w) === w) && found++ === nth) {
      const words = L.words.slice(i, i + want.length);
      return { s: words[0].s, e: words[words.length - 1].e, words };
    }
  }
  return null;
}

// The phrase of the language being built: `say` is one phrase for every language, or { es: '...', en: '...' }.
export const phraseFor = (say, lang) => (say && typeof say === 'object' ? say[lang] : say);

export function cue(take, say, o = {}) {
  const lang = window.__lang || 'en';
  const L = line(take);
  const phrase = phraseFor(say, lang);
  if (phrase === undefined || phrase === null) {
    throw new Error('cue in take ' + take + ': no phrase for the language "' + lang + '" (given for: ' + Object.keys(say || {}).join(', ') + ')');
  }
  const hit = spoken(L, phrase, o.nth || 0);
  if (!hit) {
    throw new Error('cue: "' + phrase + '" is not said in take ' + take + ' (' + lang + '): "' + L.text + '"');
  }
  return (o.edge === 'end' ? hit.e : hit.s) - (o.lead || 0);
}

// ---- Shots and holds

export const SHOTS = [];
const BUILT = new Map();
const STATE = { shot: null };

// The shot's own time with its holds taken out: it stops at each hold's start for the hold's length, then runs on.
export function still(u, holds) {
  let v = u;
  for (const h of holds) {
    if (u <= h.from) {
      break;
    }
    v -= Math.min(u - h.from, h.seconds);
  }
  return v;
}

export function shot(id, when, build, o = {}) {
  if (SHOTS.some(s => s.id === id)) {
    throw new Error('shot "' + id + '" is declared twice');
  }
  const start = typeof when === 'function' ? { at: when } : { from: when };
  SHOTS.push({ id, ...start, ...o, async build(ctx) {
    const b = await build(ctx);
    if (!b || !b.camera || typeof b.update !== 'function') {
      throw new Error('shot "' + id + '": build() must return { camera, update }');
    }
    const holds = [].concat(b.holds || b.hold || []).sort((x, y) => x.from - y.from);
    const length = ctx.t1 - ctx.t0;
    holds.forEach((h, k) => {
      if (!(h.from >= 0) || !(h.seconds > 0)) {
        throw new Error('shot "' + id + '": a hold is { from, seconds }, both in seconds');
      }
      if (h.from + h.seconds > length + 1e-6) {
        throw new Error('shot "' + id + '": its hold from ' + h.from + ' s for ' + h.seconds + ' s does not fit in the shot, which lasts ' + length.toFixed(2) + ' s');
      }
      if (k && h.from < holds[k - 1].from + holds[k - 1].seconds) {
        throw new Error('shot "' + id + '": two of its holds overlap (from ' + holds[k - 1].from + ' s and from ' + h.from + ' s)');
      }
    });
    const rec = { id, t0: ctx.t0, t1: ctx.t1, camera: b.camera, holds, clock: ctx.TIME };
    const inner = b.update;
    b.update = (t, u, dur) => {
      STATE.shot = rec;
      const v = still(u, holds);
      if (ctx.W) {
        ctx.W.flowTime = t - u + v;      // what moves by itself (water, world/outdoor.js) stands still in a hold too
      }
      const done = inner(t, u, dur, v);
      for (const l of LAMPS) {
        l.light(t);
      }
      return done;
    };
    rec.update = b.update;
    BUILT.set(id, rec);
    return b;
  } });
}

// The shots as they were built, in the order they play (world clock).
export const built = () => [...BUILT.values()].sort((a, b) => a.t0 - b.t0);
export const current = () => STATE.shot;

// Every shot the film declares, with its start and end on the world's clock, whether or not this page built it (a page
// opened with ?only=<ids> builds some). The engine lays shots out the same way (engine.js: a shot starts a little before
// its take's first word and runs until the next begins); the text plan checks the two against each other.
export function timeline(api, shots = SHOTS) {
  const all = shots.map(S => ({ id: S.id, t0: S.from === 'start' ? 0 : S.at ? S.at(api) : api.line(S.from).start - (S.lead ?? 0.25) })).sort((a, b) => a.t0 - b.t0);
  all.forEach((s, k) => {
    s.t1 = all[k + 1] ? all[k + 1].t0 : api.TIME.total;
  });
  return all;
}

export const shotAt = tw => built().filter(rec => tw >= rec.t0 - 1e-6).pop() || built()[0] || null;

// Puts the world in the state of world time tw, as the engine's seek does, and returns the shot that is on. Shot code
// reads the voice on the world's clock, so the type layer's clock is swapped for the call and put back.
export function stateAt(W, tw) {
  const rec = shotAt(tw);
  if (!rec) {
    return null;
  }
  W.reset();
  setTime(rec.clock);
  try {
    rec.update(tw, tw - rec.t0, rec.t1 - rec.t0);
  } finally {
    setTime(window.__time);
  }
  W.sync(rec.camera);
  rec.camera.updateMatrixWorld(true);
  return rec;
}

// ---- Camera: a keyed path with a stated lens

const LENSES = new Set();
let lensLimit = 2;
export const lenses = n => { lensLimit = n; };

export function camera({ lens, keys, focus, fstop, near = 0.05, far = 200 }) {
  if (!(lens > 0)) {
    throw new Error('camera: state the lens, a focal length in mm (for example lens: 50)');
  }
  LENSES.add(lens);
  if (LENSES.size > lensLimit) {
    throw new Error('camera: this film already has ' + lensLimit + ' lenses (' + [...LENSES].slice(0, -1).join(' and ') + ' mm); ' + lens + ' mm would be one more. Use one of them, or raise the limit with lenses(n)');
  }
  if (!Array.isArray(keys) || !keys.length || keys.some(k => !k.p || !k.l || (typeof k.t !== 'number' && k.t !== 'end'))) {
    throw new Error('camera: keys are [{ t, p: [x, y, z], l: [x, y, z] }], t in seconds into the shot or \'end\'');
  }
  const fov = 2 * Math.atan(20.25 / 2 / lens) * 180 / Math.PI;
  const cam = makeCam(fov, near, far);
  return { cam, lens, fov, move(v, dur) {
    const path = keys.map(k => ({ t: k.t === 'end' ? dur : k.t, p: k.p, l: k.l, f: fov, ease: k.ease }));
    if (path.some((k, i) => i && k.t < path[i - 1].t)) {
      throw new Error('camera: its keys are not in the order of their times (' + path.map(k => k.t).join(', ') + ' s)');
    }
    camPath(cam, path, v);
    const state = {};
    if (focus !== undefined) {
      state.focus = Array.isArray(focus) ? key(v, focus.map(([t, m]) => [t === 'end' ? dur : t, m])) : focus;
    }
    if (fstop !== undefined) {
      state.fstop = fstop;
    }
    return state;
  } };
}

// ---- Counter: a number that follows the voice

const WORDS = {
  es: ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciseis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte'],
  en: ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'],
};
const ONE = { es: ['un', 'una'], en: ['a', 'an'] };
const TIMES = { es: { cien: 100, ciento: 100, mil: 1000 }, en: { hundred: 100, thousand: 1000 } };

// The number a spoken phrase names: figures ("85", "23,000"), a number word of the language ("dos"), or one with hundred
// or thousand ("dos mil", "a hundred"). null when it names none; NaN when it names two, or one this cannot read ("ciento
// veinte"): the caller refuses both, so a counter is cued on words that say exactly its number.
export function numberIn(phrase, lang) {
  let total = null;
  for (const raw of String(phrase).split(/\s+/)) {
    const figures = raw.replace(/[.,](?=\d{3}\b)/g, '').match(/\d+(?:[.,]\d+)?/);
    const word = plain(raw);
    const times = figures ? undefined : (TIMES[lang] || {})[word];
    const n = (WORDS[lang] || []).indexOf(word);
    const unit = figures ? Number(figures[0].replace(',', '.')) : n >= 0 ? n : (ONE[lang] || []).includes(word) ? 1 : null;
    if (times !== undefined) {
      total = (total === null ? 1 : total) * times;
    } else if (unit !== null) {
      if (total !== null) {
        return NaN;
      }
      total = unit;
    }
  }
  return total;
}

// One step of a counter: the value it takes when the voice says the phrase. The value must be the number in the phrase.
export function counted(take, say, value, o = {}) {
  const lang = window.__lang || 'en';
  if (take === undefined || take === null) {
    throw new Error('counter: a step names the take its phrase is said in (take: \'...\')');
  }
  const at = cue(take, say, o);
  const phrase = phraseFor(say, lang);
  const said = numberIn(phrase, lang);
  if (said === null) {
    throw new Error('counter: "' + phrase + '" (take ' + take + ') names no number' + (WORDS[lang] ? '' : ' this can read (number words are known for ' + Object.keys(WORDS).join(' and ') + ', not for "' + lang + '": cue it on figures)') + ': cue a counter on the words that say its number');
  }
  if (Number.isNaN(said)) {
    throw new Error('counter: "' + phrase + '" (take ' + take + ') names more than one number, or one this cannot read: cue the counter on the words that say exactly its number');
  }
  if (said !== value) {
    throw new Error('counter: the plan states ' + value + ' but the voice says "' + phrase + '" (' + said + ') in take ' + take);
  }
  // the words as the take holds them: the phrase is matched without its punctuation, so "15" is found in "1.5"
  const words = spoken(line(take), phrase, o.nth || 0).words.map(w => w.w).join(' ');
  const heard = numberIn(words, lang);
  if (heard !== value) {
    throw new Error('counter: the plan states ' + value + ' but the voice says "' + words + '" (' + heard + ') in take ' + take);
  }
  return { at, value, take, phrase };
}

const COUNTERS = [];
export function counter(steps, from = 0, name = 'counter') {
  const order = [...steps].sort((a, b) => a.at - b.at);
  const value = t => order.reduce((v, s) => (t >= s.at ? s.value : v), from);
  COUNTERS.push({ name, from, steps: order.map(s => ({ at: s.at, value: s.value })) });
  return value;
}

// ---- Lamp: lights on a cue

const LAMPS = [];
export function lamp(W, name, { at, fade = 0.25, level = 1 }) {
  const obj = find(W, name);
  const emitters = [];
  obj.traverse(o => {
    if (o.isMesh && o.material.userData && o.material.userData.v !== undefined) {
      emitters.push(o);
    }
  });
  if (!emitters.length) {
    throw new Error('lamp "' + name + '": the object has no emitter (world.js emitter())');
  }
  if (typeof at !== 'number') {
    throw new Error('lamp "' + name + '": at is the moment it lights, in seconds (cue(take, phrase))');
  }
  const light = t => {
    const k = level * ramp(t, at, at + fade);
    for (const e of emitters) {
      e.userData.emit = k;
    }
    return k;
  };
  LAMPS.push({ name, at, fade, obj, emitters, light });
  return light;
}

// ---- Objects: found by name, and where a viewer sees them

export function find(W, name) {
  const [first, ...rest] = String(name).split('/');
  let obj = W.props[first] || W.scene.getObjectByName(first);
  for (const part of rest) {
    obj = obj && obj.getObjectByName(part);
  }
  if (!obj) {
    throw new Error('no object "' + name + '" in the world (props: ' + Object.keys(W.props).join(', ') + ')');
  }
  return obj;
}

const _box = new THREE.Box3();
const _ray = new THREE.Raycaster();
const _v = new THREE.Vector3();
const _c = new THREE.Vector3();

// A point of an object, in the world: the centre of its box, the middle of its top or bottom, or the centre moved by [x, y, z].
export function where(obj, anchor = 'center', out = new THREE.Vector3()) {
  _box.setFromObject(obj);
  _box.getCenter(out);
  if (anchor === 'top') {
    out.y = _box.max.y;
  } else if (anchor === 'bottom') {
    out.y = _box.min.y;
  } else if (Array.isArray(anchor)) {
    out.x += anchor[0];
    out.y += anchor[1];
    out.z += anchor[2];
  }
  return out;
}

const inside = (obj, root) => obj === root || (!!obj.parent && inside(obj.parent, root));

// Call after the world was put in a state (W.sync): it reads the effective visibility that sync leaves on every node.
// What can stand in front of an object is a solid thing the page draws: sync puts glass and things that are still
// arriving (fade under one half) on layers of their own, and the ray, which looks at the solid set only, passes them.
export function seen(W, cam, obj, anchor = 'center') {
  const at = where(obj, anchor, _v);
  const shown = obj._ev !== false && (obj._ef === undefined || obj._ef >= 0.5) && obj.visible !== false;
  const ndc = _c.copy(at).project(cam);
  const front = ndc.z > -1 && ndc.z < 1;
  const p = front ? [(ndc.x * 0.5 + 0.5) * STAGE[0], (-ndc.y * 0.5 + 0.5) * STAGE[1]] : null;
  const onScreen = !!p && p[0] >= 0 && p[0] <= STAGE[0] && p[1] >= 0 && p[1] <= STAGE[1];
  let by = null;
  if (shown && onScreen) {
    const eye = cam.getWorldPosition(_c);
    const far = eye.distanceTo(at);
    _ray.set(eye, at.clone().sub(eye).normalize());
    _ray.near = cam.near;
    _ray.far = far - 0.002;
    for (const hit of _ray.intersectObjects(W.meshes || [], false)) {
      if (hit.object._ev !== false && !inside(hit.object, obj)) {
        by = hit.object.name || (hit.object.parent && hit.object.parent.name) || 'another object';
        break;
      }
    }
  }
  return { p, shown, onScreen, occluded: by !== null, by };
}

// What the devices of this film are, for the checks: the shots with their holds, the lenses, the counters, and every lamp
// with its light and whether the camera sees it right now.
window.__devices = () => ({
  shots: built().map(r => ({ id: r.id, t0: r.t0, t1: r.t1, holds: r.holds })),
  lenses: [...LENSES],
  counters: COUNTERS,
  lamps: LAMPS.map(l => ({ name: l.name, at: l.at, fade: l.fade, emit: l.emitters[0].userData.emit, seen: STATE.shot && window.__world ? seen(window.__world, STATE.shot.camera, l.obj) : null })),
});
