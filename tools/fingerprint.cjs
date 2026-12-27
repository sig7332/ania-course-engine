// Rule 4 (RULES.md): which shots of a film changed. A shot's fingerprint is a hash of what the page would draw at sampled
// moments of it. No pixel is read and nothing is traced, so a whole film takes well under a minute.
//
//   node tools/fingerprint.cjs <ep> [--lang=<language>] [--save=baseline] [--project=<project.json>]
//     -> {"shots":38,"file":"<work>/<ep>/<lang>/shots.fp.json"}          (with --save also "saved":".../shots.fp.baseline.json")
// The language is --lang, else the project's main one (project.json "main_lang"), else en: as tools/pipeline.cjs and
// tools/gate.cjs take it. tools/sheet.cjs reads its command through setUp() below, so it takes it the same way.
//
// What is hashed at each sampled moment of a shot:
//   world  what the path tracer would get: await window.__slots(t), every matrix, light and fade of the solid world
//   set    the things themselves: geometry, material and marked texture of every solid thing visible at that moment
//   live   the page's own layer: points of light and beams (their matrices and numbers), the fade veil, the exposure
//   type   every displayed child of #type: its class, text, rounded box and opacity, and the boxes of its parts; and, when
//          any type is displayed, the class and style of #type itself (the film's type floor and its accent colour)
// The moments: the shot's first and last frame, review.frames_per_shot or more evenly spaced moments between them (more when
// the shot is long, so that no gap is longer than review.fingerprint_gap_s, 2 s), and the middle of every breath that falls
// in the shot. They are counted on the FILM's clock, so a breath (a pause in the voice, during which the world stands still
// and only the type moves) is part of its shot. The page gives the world's time of each moment back, and that is the time
// __slots is asked for: __seek(t) takes film time, __slots(t) takes world time.
//
// The film's theme is part of every shot's fingerprint (lookOf below), so a change of the look shows every shot again.
// Not seen: a change that only touches a shot's own grade (its exposure, bloom or grain numbers, set in the film's code) and
// nothing else, and a colour typed into a film's own code or style sheet.
//
// The episode and the language must be given by their exact folder names: nothing else can be made into a path, so nothing
// is ever written outside the project's work folder. An option the tool does not know, or a second episode, is an error
// (exit 1) and is not ignored. A project without a standard is refused (exit 2), as the gate refuses it.
//
// sheet.cjs uses this file's functions to find the changed shots and to open the film.
const fs = require('fs');
const path = require('path');
const { ENGINE, project, serve, chrome, open, args, readJSON } = require('./lib.cjs');
const { sha, stamp, out1, run, standard, standardFile, standardHash, lock, lockFile, requireStandard, inputHash, canon } = require('./rules.cjs');
const { mainLang } = require('./gate.cjs');

const REVIEW_DEFAULTS = { tile_px: 400, frames_per_shot: 3, sheet_max_px: 1600, sheets_max: 6, fingerprint_gap_s: 2, jpeg_quality: 85 };
const FPS = 30;
// The version of what is hashed. A baseline made by another version cannot be compared: every shot would look changed.
const PROBE = 2;
// The longest result line a failure may print. The whole story goes to stderr.
const ERROR_MAX = 400;

// A message as one short line: line breaks become " | ", and what is over the limit is cut.
function oneLine(text, max = ERROR_MAX) {
  const flat = String(text).replace(/\s*[\r\n]+\s*/g, ' | ').trim();
  return flat.length > max ? flat.slice(0, max - 3) + '...' : flat;
}

// Runs a tool's main() as rules.run does, and keeps the result line of a failure short.
function runTool(main) {
  run(async () => {
    try {
      await main();
    } catch (e) {
      if (e && e.refused) {
        throw e;
      }
      const whole = String((e && e.message) || e);
      const short = oneLine(whole);
      if (short === whole) {
        throw e;
      }
      process.stderr.write(String((e && e.stack) || e) + '\n');
      const brief = new Error(short);
      brief.stack = 'Error: ' + short;
      throw brief;
    }
  });
}

// Is this name exactly one entry of that folder? Nothing with a path in it, and no other spelling of an entry's name
// (Windows would open E13_3.2 or "e13_3.2." as e13_3.2, and what is built would go under the wrong name).
function isEntry(dir, name) {
  if (typeof name !== 'string' || name === '' || name === '.' || name === '..' || /[\\/:]/.test(name)) {
    return false;
  }
  try {
    return fs.readdirSync(dir).includes(name);
  } catch (e) {
    return false;
  }
}

// Writes a file whole or not at all: a reader never finds half of it, and a crash leaves the old one.
function writeWhole(file, text) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, text);
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      // Windows refuses for a moment while another program has the old file open
      if (attempt >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

// The review numbers of a project: its standard's, or the defaults when it has no standard yet.
function reviewParams(P) {
  const std = standard(P);
  const review = { ...REVIEW_DEFAULTS, ...((std && std.review) || {}) };
  for (const key of ['tile_px', 'frames_per_shot', 'sheet_max_px', 'sheets_max']) {
    if (!Number.isInteger(review[key]) || review[key] < 1) {
      throw new Error('standard.json: review.' + key + ' must be a whole number of 1 or more, not ' + JSON.stringify(review[key]));
    }
  }
  if (!(review.fingerprint_gap_s > 0)) {
    throw new Error('standard.json: review.fingerprint_gap_s must be more than 0');
  }
  return { review, hasStandard: !!std };
}

// Checks the command: its options, its one episode and its language by their exact names, and rule 6.
// known: the options this tool takes besides --project, --work and --lang.
function setUp(pos, opt, known) {
  const options = ['project', 'work', 'lang', ...known];
  const unknown = Object.keys(opt).filter(name => !options.includes(name));
  if (unknown.length) {
    throw new Error('unknown option --' + unknown.join(', --') + ' (this tool takes --' + options.join(', --') + ')');
  }
  if (pos.length > 1) {
    throw new Error('one episode at a time, and no spaces inside an option: got ' + pos.length + ' names (' + pos.join(' ') + ')');
  }
  // --lang, --project and --work name something: given bare (no =value) they are an error, never taken for the
  // default. A bare --lang would otherwise fall to the project's main language without a word. (An empty --lang= is
  // refused below as a language the film does not have.)
  for (const name of ['lang', 'project', 'work']) {
    if (opt[name] === true) {
      throw new Error('--' + name + ' needs a value, written --' + name + '=<value>');
    }
  }
  const ep = pos[0];
  if (!ep) {
    throw new Error('which episode? usage: <ep> [--lang=<language, default: the project\'s main_lang, else en>] [--project=<project.json>]');
  }
  const P = project(opt);
  if (!isEntry(P.episodes, ep) || !fs.existsSync(path.join(P.ep(ep), 'episode.js'))) {
    throw new Error('no episode ' + ep + ' in ' + P.episodes + ' (give the exact name of its folder)');
  }
  const named = opt.lang !== undefined;
  const lang = named ? String(opt.lang) : mainLang(P);
  if (!isEntry(P.ep(ep), lang) || !fs.existsSync(path.join(P.ep(ep), lang, 'time.json'))) {
    const has = fs.readdirSync(P.ep(ep)).filter(name => fs.existsSync(path.join(P.ep(ep), name, 'time.json')));
    throw new Error('episode ' + ep + ' has no language ' + lang + ' (no ' + lang + '/time.json; it has: ' + (has.join(', ') || 'none') + ')'
      + (named ? '' : '. Name it with --lang=<language>, or give the project its main one: project.json "main_lang"'));
  }
  // the standard and its lock, read with care: a file a crash cut short gets a message that names it
  try {
    standard(P);
    standardHash(P);
  } catch (e) {
    throw new Error('the standard cannot be read (' + standardFile(P) + '): ' + oneLine((e && e.message) || e, 160));
  }
  try {
    lock(P);
  } catch (e) {
    throw new Error('the lock of the standard cannot be read (' + lockFile(P) + '): ' + oneLine((e && e.message) || e, 160));
  }
  // rule 6: refuses a project without a standard, and before the freeze any episode but the pilot
  requireStandard(P, [ep]);
  const { review } = reviewParams(P);
  return { P, ep, lang, review };
}

const safeName = s => String(s).replace(/[^A-Za-z0-9_.-]/g, '_');

// <work>/<ep>/<lang>/shots.fp.json, or shots.fp.<name>.json for a named baseline.
function fpFile(P, ep, lang, name) {
  return P.out(ep, lang, name ? 'shots.fp.' + safeName(name) + '.json' : 'shots.fp.json');
}

// Opens the film's page. plates false: the page draws everything itself. Returns { page, close() }.
async function openFilm(P, ep, lang, o = {}) {
  const server = await serve(P, ep, 0, { lang });      // the language's own bundle, which inputHash has just built
  let browser = null;
  const close = async () => {
    if (browser) {
      await browser.close().catch(() => {});
    }
    server.close();
  };
  try {
    browser = await chrome({ steady: !P.legacy.length });      // as the capture draws (lib.cjs chrome)
    const page = await open(browser, server.address().port, { pr: 1, lang, plates: o.plates ? undefined : 0 });
    // The page only waits for the fonts in use when it starts, and its type is still hidden then. Without this the first
    // frames would be measured and drawn in a fallback font, and two runs would not agree.
    await page.evaluate(async () => {
      await Promise.allSettled([...document.fonts].map(f => f.load()));
      await document.fonts.ready;
    });
    return { page, close };
  } catch (e) {
    await close();
    // the page's own error comes with its whole stack: all of it goes to stderr, its first line into the one-line result
    process.stderr.write(String((e && e.stack) || e) + '\n');
    const first = String((e && e.message) || e).split('\n')[0].slice(0, 300);
    if (/Timeout \d+ ?ms exceeded/.test(first)) {
      throw new Error('the page of ' + ep + ' ' + lang + ' neither got ready nor reported an error (does its episode.js call boot?): ' + first);
    }
    throw new Error(first);
  }
}

// A shot's first and last frame on the film's clock. The page gives t0f and t1f when the film has breaths.
function filmSpan(shot) {
  const a = shot.t0f === undefined ? shot.t0 : shot.t0f;
  const b = shot.t1f === undefined ? shot.t1 : shot.t1f;
  const first = Math.ceil(a * FPS - 1e-6);
  const last = Math.max(first, Math.ceil(b * FPS - 1e-6) - 1);
  return { first, last };
}

// n moments evenly spread inside a shot, away from its ends: the frames a reviewer is shown.
function insideFrames(shot, n) {
  const { first, last } = filmSpan(shot);
  const frames = [];
  for (let i = 0; i < n; i++) {
    frames.push(first + Math.round((i + 0.5) / n * (last - first)));
  }
  return [...new Set(frames)];
}

// The frames a shot is fingerprinted at: both ends, evenly spaced moments between them, the middle of each breath.
function sampleFrames(shot, holds, review) {
  const { first, last } = filmSpan(shot);
  const byGap = Math.ceil((last - first) / (review.fingerprint_gap_s * FPS)) - 1;
  const n = Math.max(review.frames_per_shot, byGap);
  const frames = new Map([[first, false], [last, false]]);
  for (let i = 0; i < n; i++) {
    const f = first + Math.round((i + 1) / (n + 1) * (last - first));
    if (!frames.has(f)) {
      frames.set(f, false);
    }
  }
  for (const H of holds) {
    if (H.id !== shot.id) {
      continue;
    }
    // a held breath shows film frames F0+1 .. F0+P; a flowing one runs from F0 for Df frames
    const mid = H.flow ? H.F0 + Math.round(H.Df / 2) : H.F0 + Math.ceil(H.P / 2);
    if (mid >= first && mid <= last) {
      frames.set(mid, true);
    }
  }
  return [...frames.entries()].sort((a, b) => a[0] - b[0]).map(([f, breath]) => ({ f, breath }));
}

// Runs in the page: puts window.__fp there, which reads the state of one moment.
function installProbe() {
  const encoder = new TextEncoder();
  const digest = async data => {
    const bytes = typeof data === 'string' ? encoder.encode(data) : data;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
    return [...hash].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
  };
  const round3 = v => Math.round(parseFloat(v) * 1000) / 1000;
  const box = r => [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  const shown = style => style.display !== 'none' && style.visibility !== 'hidden';

  // the type: every displayed child of #type, and the parts inside it (a headline's words, a pin's leader)
  function readType() {
    const list = [];
    const root = document.getElementById('type');
    for (const el of root.children) {
      const style = getComputedStyle(el);
      if (!shown(style)) {
        continue;
      }
      const parts = [];
      for (const part of el.querySelectorAll('*')) {
        const partStyle = getComputedStyle(part);
        if (shown(partStyle)) {
          parts.push([part.tagName, part.className, ...box(part.getBoundingClientRect()), round3(partStyle.opacity)]);
        }
      }
      list.push({ c: el.className, t: el.textContent, b: box(el.getBoundingClientRect()), o: round3(style.opacity), p: parts });
    }
    if (list.length) {
      // what #type itself says about all its type: the type floor (class read) and the accent colour (class accent, --acc)
      list.push({ root: [root.className, root.getAttribute('style') || ''] });
    }
    return list;
  }

  // the set, once: a key for every solid thing (its geometry, its material, its marked texture) and one for the lights
  let setKeys = null;
  async function readSet() {
    const S = window.__set();
    const geometry = [];
    for (const g of S.geoms) {
      geometry[g.id] = await digest([g.pos, g.idx, g.uv || '', g.nor || ''].join('|'));
    }
    const texture = {};
    for (const [id, url] of Object.entries(S.tex)) {
      texture[id] = await digest(url);
    }
    const things = [];
    for (const d of S.defs) {
      things.push(await digest(geometry[d.g] + '|' + JSON.stringify(d.mat) + '|' + (d.mat && d.mat.tex ? texture[d.mat.tex] : '')));
    }
    setKeys = { things, lights: await digest(JSON.stringify(S.lights)), firstThing: 1 + S.lights.length };
  }

  // which things are visible in a slots array (20 numbers a slot; number 16 of a thing's slot is its fade)
  async function visibleSet(b64) {
    const text = atob(b64);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      bytes[i] = text.charCodeAt(i);
    }
    const A = new Float32Array(bytes.buffer);
    const meshes = window.__world.meshes;
    const seen = [];
    let k = setKeys.firstThing;
    for (let i = 0; i < meshes.length; i++) {
      const many = meshes[i].userData.many;
      const n = many ? many.n : 1;
      let visible = false;
      for (let j = 0; j < n; j++, k++) {
        if (A[k * 20 + 16] > 0) {
          visible = true;
        }
      }
      if (visible) {
        seen.push(setKeys.things[i]);
      }
    }
    if (k * 20 !== A.length) {
      throw new Error('the slots do not match the set: ' + A.length / 20 + ' slots, ' + k + ' expected');
    }
    return digest(setKeys.lights + seen.join(''));
  }

  // the live layer: every visible thing the page draws itself over the picture, and the veil the page fades with
  const arrayHash = new WeakMap();
  async function attributeHash(attribute) {
    const known = arrayHash.get(attribute);
    if (known && known.version === attribute.version) {
      return known.hash;
    }
    const a = attribute.array;
    const hash = await digest(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    arrayHash.set(attribute, { version: attribute.version, hash });
    return hash;
  }
  const plain = v => {
    if (typeof v === 'number' || typeof v === 'boolean') {
      return v;
    }
    if (v && v.isColor) {
      return [v.r, v.g, v.b];
    }
    if (v && typeof v.toArray === 'function' && !v.isTexture) {
      return v.toArray();
    }
    return null;
  };
  async function readLive() {
    const W = window.__world;
    const things = [];
    W.scene.traverse(o => {
      if (o.userData.live && (o.isMesh || o.isPoints || o.isLine || o.isSprite)) {
        things.push(o);
      }
    });
    const list = [];
    const materials = [];
    for (let i = 0; i < things.length; i++) {
      const o = things[i];
      let visible = true;
      for (let p = o; p; p = p.parent) {
        if (!p.visible) {
          visible = false;
          break;
        }
      }
      if (!visible) {
        continue;
      }
      const record = { i, m: Array.from(o.matrixWorld.elements) };
      const group = [].concat(o.material || []);
      for (const [slot, material] of group.entries()) {
        record.o = material.opacity;
        if (material.color) {
          record.c = plain(material.color);
        }
        if (material.uniforms) {
          record.u = Object.keys(material.uniforms).sort().map(name => [name, plain(material.uniforms[name].value)]);
        }
        // Preserve the established live hash. Compare point settings and individual slots alongside it.
        if (group.length > 1 || material.size !== undefined || material.sizeAttenuation !== undefined) {
          materials.push([i, slot, material.type, material.visible, material.size, material.sizeAttenuation,
            material.opacity, plain(material.color), material.uniforms ? record.u : null]);
        }
      }
      if (o.geometry) {
        record.r = [o.geometry.drawRange.start, o.geometry.drawRange.count];
        record.a = [];
        for (const name of Object.keys(o.geometry.attributes).sort()) {
          record.a.push([name, await attributeHash(o.geometry.attributes[name])]);
        }
      }
      if (o.isInstancedMesh) {
        record.n = o.count;
        record.im = await attributeHash(o.instanceMatrix);
      }
      list.push(record);
    }
    const veil = document.getElementById('veil');
    const live = await digest(JSON.stringify({ list, veil: veil ? round3(getComputedStyle(veil).opacity) : null, exposure: W.exposure }));
    return materials.length ? { live, materials: await digest(JSON.stringify(materials)) } : { live };
  }

  // one moment, by its frame on the film's clock
  async function moment(frame) {
    if (!setKeys) {
      await readSet();
    }
    await window.__seek(frame / 30, { raster: true });
    const state = { ...window.__state };
    const type = readType();
    const slots = await window.__slots(state.tw);
    return {
      id: state.id,
      tw: Math.round(state.tw * 1e6) / 1e6,
      world: await digest(slots),
      set: await visibleSet(slots),
      ...await readLive(),
      type,
    };
  }

  if (!crypto.subtle) {
    throw new Error('this page cannot hash (no crypto.subtle): it must be served from 127.0.0.1');
  }
  window.__fp = { moment };
}

// The fingerprint of every shot of the film the page shows. onShot(done, total) is called after each shot.
// The film's look (its theme: palette, type sizes, grade, furniture, material tints, light colours) as a short hash, or ''
// when it is the engine's default look (themes/ania.json) as that file stands. It is part of every shot's fingerprint, so
// a film whose theme changed shows its shots to the reviewer again; the fingerprints of films with the default look are
// what they were before the themes.
async function lookOf(page) {
  const theme = await page.evaluate(() => window.__theme || null);
  if (!theme) {
    return '';
  }
  const strip = v => Array.isArray(v) ? v.map(strip)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('_')).map(([k, x]) => [k, strip(x)])) : v;
  const pick = t => canon(['palette', 'type', 'grade', 'furniture', 'materials', 'lights'].map(g => strip(t[g] === undefined ? null : t[g])));
  const mine = pick(theme);
  return mine === pick(readJSON(path.join(ENGINE, 'themes', 'ania.json'))) ? '' : sha(mine).slice(0, 16);
}

async function fingerprint(page, review, onShot) {
  const look = await lookOf(page);
  await page.evaluate(installProbe);
  const shots = await page.evaluate(() => window.__shots);
  const holds = await page.evaluate(() => window.__holds || []);
  const total = await page.evaluate(() => window.__time.total);
  const result = [];
  let edges = 0;
  for (let k = 0; k < shots.length; k++) {
    const shot = shots[k];
    const { first, last } = filmSpan(shot);
    const samples = [];
    for (const { f, breath } of sampleFrames(shot, holds, review)) {
      const m = await page.evaluate(frame => window.__fp.moment(frame), f);
      const sample = { f, tw: m.tw, world: m.world, set: m.set, live: m.live, type: sha(JSON.stringify(m.type)).slice(0, 16), n: m.type.length };
      if (m.materials) sample.materials = m.materials;
      if (breath) {
        sample.breath = true;
      }
      if (m.id !== shot.id) {
        // the page shows another shot at this frame: only possible on a shot's very first or last frame
        sample.shows = m.id;
        edges++;
      }
      samples.push(sample);
    }
    const body = samples.map(s => [s.f - first, s.world, s.set, s.live, s.type, s.shows || '']);
    result.push({
      id: shot.id,
      t0: Math.round(first / FPS * 1000) / 1000,
      t1: Math.round((last + 1) / FPS * 1000) / 1000,
      f0: first,
      f1: last,
      fp: sha(JSON.stringify(look ? [last - first + 1, body, look] : [last - first + 1, body])).slice(0, 16),
      ...(samples.some(s => s.materials) ? { materials: sha(JSON.stringify(samples.map(s => s.materials))).slice(0, 16) } : {}),
      samples,
    });
    if (onShot) {
      onShot(k + 1, shots.length);
    }
  }
  return { probe: PROBE, frames_per_shot: review.frames_per_shot, gap_s: review.fingerprint_gap_s, total, holds: holds.length, edges, shots: result };
}

// Throws unless the baseline was made the way fingerprints are made now: the same version of what is hashed, the same
// number of frames a shot and the same longest gap. Otherwise every shot would look changed.
function sameSampling(base, framesPerShot, gap) {
  if ((base.probe || 1) !== PROBE) {
    throw new Error('the baseline was made by another version of fingerprint.cjs (' + (base.probe || 1) + ', now ' + PROBE +
      '): save a new baseline with fingerprint.cjs --save');
  }
  if (base.frames_per_shot !== framesPerShot || base.gap_s !== gap) {
    throw new Error('the baseline was sampled another way (' + base.frames_per_shot + ' frames a shot, a gap of ' + base.gap_s +
      ' s; now ' + framesPerShot + ' and ' + gap + ' s): save a new baseline with fingerprint.cjs --save');
  }
}

// Reads a baseline and checks it before any work is done: that it is a whole fingerprint file, of this film, made the way
// fingerprints are made now. A file cut short by a crash, or the baseline of another film, gets a message that names it.
function readBaseline(file, ep, lang, review) {
  let base;
  try {
    base = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error('the baseline cannot be read (' + file + '): ' + oneLine((e && e.message) || e, 160));
  }
  const isShot = s => s && typeof s.id === 'string' && typeof s.fp === 'string' && Number.isInteger(s.f0) && Number.isInteger(s.f1) && Array.isArray(s.samples);
  if (!base || typeof base !== 'object' || !Array.isArray(base.shots) || !base.shots.every(isShot)) {
    throw new Error('the baseline is not a fingerprint file (' + file + '): save one with fingerprint.cjs --save');
  }
  if (base.ep !== ep || base.lang !== lang) {
    throw new Error('the baseline is the fingerprint of ' + oneLine(base.ep, 40) + ' ' + oneLine(base.lang, 20) + ', not of ' + ep + ' ' + lang + ' (' + file + ')');
  }
  sameSampling(base, review.frames_per_shot, review.fingerprint_gap_s);
  return base;
}

// What differs between two fingerprints of a film. changed: [{shot, what}] in the film's order, what being any of
// "new", "timing" (its length or its sampled frames moved), "world", "set", "live", "type".
function compare(now, base) {
  sameSampling(base, now.frames_per_shot, now.gap_s);
  const before = new Map(base.shots.map(s => [s.id, s]));
  const changed = [];
  for (const shot of now.shots) {
    const old = before.get(shot.id);
    if (!old) {
      changed.push({ shot: shot.id, what: ['new'] });
      continue;
    }
    if (old.fp === shot.fp && old.materials === shot.materials) {
      continue;
    }
    const what = new Set();
    if (old.materials !== shot.materials) what.add('live');
    const sameFrames = old.samples.length === shot.samples.length && shot.samples.every((s, i) => s.f - shot.f0 === old.samples[i].f - old.f0);
    if (!sameFrames || old.f1 - old.f0 !== shot.f1 - shot.f0) {
      what.add('timing');
    }
    if (old.samples.length === shot.samples.length) {
      shot.samples.forEach((s, i) => {
        for (const part of ['world', 'set', 'live', 'type']) {
          if (s[part] !== old.samples[i][part]) {
            what.add(part);
          }
        }
      });
    }
    changed.push({ shot: shot.id, what: [...what] });
  }
  const nowIds = new Set(now.shots.map(s => s.id));
  const removed = base.shots.filter(s => !nowIds.has(s.id)).map(s => s.id);
  return { changed, removed };
}

// Makes the fingerprint with an open page and writes <work>/<ep>/<lang>/shots.fp.json.
async function fingerprintToFile(P, ep, lang, review, page, hash) {
  const fp = await fingerprint(page, review, (done, total) => {
    process.stderr.write('@progress ' + JSON.stringify({ done, total }) + '\n');
  });
  const file = fpFile(P, ep, lang);
  const whole = { ep, lang, at: stamp(), input_hash: hash, ...fp };
  const text = JSON.stringify(whole, null, 1) + '\n';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeWhole(file, text);
  return { fp: whole, file, text };
}

async function main() {
  const { pos, opt } = args();
  const { P, ep, lang, review } = setUp(pos, opt, ['save']);
  let saveName = null;
  if (opt.save !== undefined) {
    saveName = opt.save === true ? 'baseline' : String(opt.save);
    if (safeName(saveName) !== saveName || !saveName) {
      throw new Error('--save takes a plain name (letters, digits, _ . -), not ' + JSON.stringify(saveName));
    }
  }
  const hash = await inputHash(P, ep, lang);      // this also bundles the film's page
  const film = await openFilm(P, ep, lang, { plates: false });
  let made;
  try {
    made = await fingerprintToFile(P, ep, lang, review, film.page, hash);
  } finally {
    await film.close();
  }
  const result = { shots: made.fp.shots.length, file: made.file };
  if (saveName) {
    result.saved = fpFile(P, ep, lang, saveName);
    // the very text of this run, not a copy of a file another run may be writing at this moment
    writeWhole(result.saved, made.text);
  }
  if (made.fp.edges) {
    result.edges = made.fp.edges;
    process.stderr.write(made.fp.edges + ' sampled frames show another shot than the one they were counted in (see "shows" in the file)\n');
  }
  out1(result);
}

module.exports = {
  REVIEW_DEFAULTS, FPS, PROBE, setUp, runTool, oneLine, writeWhole, reviewParams, fpFile, safeName, openFilm, filmSpan, insideFrames,
  sampleFrames, fingerprint, fingerprintToFile, readBaseline, compare,
};

if (require.main === module) {
  runTool(main);
}
