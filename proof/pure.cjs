// Proof that a frame of a film is a pure function of its time: the same picture from any history.
//
//   node proof/pure.cjs [<ep>] [--project=<project.json or its folder>] [--lang=<language>] [--frames=50,120,...]
//                       [--count=24] [--pr=2] [--plates=both|0|1] [--orders=forward,backward,...] [--seed=1]
//                       [--defect=<name>] [--strict] [--work=<folder>] [--backend=steady|default]
//   Run it as a job (about two minutes on the template film):
//     node tools/job.cjs start --name=pure --dir=proof/work/jobs -- node proof/pure.cjs      then ONE job.cjs wait
//   stdout: ONE line of JSON {ok, project, ep, lang, legacy, pr, frames, modes, orders, pictures, differ, differing,
//           unsteady, unsteady_draws, driver_noise, noise_bound, seconds, log}.
//   exit 0: every picture of a frame is the same file, byte for byte, in every order; 1: a frame differs ("differ" names
//   the order, the frame, how many pixels, by how many levels at most, and the band they lie in) or the proof could
//   not run ({"error"}).
//
// UNSTEADY DRAWS. On this kind of machine the graphics card does not always draw one frame twice the same: now and then
// a dozen pixels come out one level apart, by themselves, with the same history (page/engine.js, "A settled card", tells what is
// known and what makes it rare). That is not what this proof is about, and it would make it fail by chance. So a
// picture that is not the forward one is not yet a failure: both histories are drawn again, each on a page of its own,
// up to twice. If a history is seen to give both pictures, it was not the history ("unsteady": counted, named and kept
// in the unsteady folder, exit 0; with --strict it fails the proof). If each history keeps its own picture every
// time, the frame depends on its history: "differ", exit 1. A defect of the page comes back every time (--defect).
// For the frames drawn again the proof also reads the canvas's own pixels and says where the difference lies ("in": the
// canvas, the world's picture, or the page's layers over it). And when the forward history itself never gives one
// picture twice, it says so ("every_page_differs"): then it is not the history, the film is not the same picture on
// two pages (found on a film with large signs: words drawn into textures by an accelerated 2D canvas; tools/lib.cjs
// chrome). It still fails: a frame drawn again later would not be the frame the capture made.
// DRIVER NOISE (--strict). With the page's antialiasing on, the multisampled half float buffer resolves with a pixel of one
// level of difference between two draws of the same frame (project.json render.multisampling 0 draws identically to the bit).
// So under --strict an unsteady draw that differs in at most 4 pixels by at most 2 levels, measured on PNG pictures
// (proof/noise.cjs), is counted apart as driver_noise and does not fail; any larger one still does. The line carries both
// counts (unsteady, driver_noise) and the bound (noise_bound). Without --strict nothing is classified: as before.
// On the steady browser (THE BROWSER, below) no unsteady draw was seen in 480 compared pictures of the template film.
//
// WHY. A film is captured by several workers that each seek to the start of their own range, and single frames are
// drawn again later (tools/recapture.cjs, a capture that is taken up again, tools/shot.cjs). If a frame's picture
// depended on what its page drew before it, a film's pixels would depend on where each worker started. Found on the
// template film: frame 50 (1.667 s) differed by up to 100 levels in 4,129 pixels of the title's words between a page that
// came from 1.333 s and one that came from anywhere else (page/type.js tells why, and what was changed).
//
// WHAT IT DRAWS. A set of frames of one film, each through the capture's own route (tools/lib.cjs loadFonts, warmUp,
// seekTo, picture: what tools/captura.cjs calls), in these orders, each order on pages of its own:
//   forward    one page, the frames from first to last, as a capture worker draws them
//   backward   one page, from last to first
//   jumps      one page, in a shuffled order (--seed); jumps2 another shuffle
//   fresh      every frame on a page that has drawn nothing else (a worker that starts on that frame)
//   far        one page; before every frame it is sent to the far end of the film
//   run        one page; before every frame it captures the ten frames before it (a short range drawn again)
//   back       one page; before every frame it draws the ten frames after it, last first (backwards across the end and
//              the start of whatever arrives or leaves there)
//   twice      one page; every frame is drawn two times in a row, and both pictures are judged
//   cold       every frame on a page that has drawn nothing: no font call and no warm-up draw, the first thing after
//              the page says it is ready (what tools/shot.cjs does for its first frame)
// Every picture of a frame must be the same file as the forward one. It is done over the page's own raster
// (plates=0) and, when the film has path-traced plates, over them too.
//
// WHICH FRAMES. --frames, or up to --count chosen from the film itself: its first and last frame, each shot's first
// and last, and for each entry of its text plan a frame while it arrives, one when it has just settled and one while
// it leaves. (Frames in the middle of an arrival are the ones that leave something behind on a page; settled frames
// are the ones that showed it.) For the default film, frame 50 is always among them.
//
// THE PROOF OF THE PROOF. --defect puts the defect back in a copy of the engine's page and world (proof/work/pure/mutant;
// the engine's own files are not touched) and draws the film with that copy: the proof must then FAIL (exit 1).
//   --defect=kept   the page layers are no longer painted from nothing after a draw (page/engine.js seek, type.js
//                   repaint): a settled text keeps the group it was painted in while it arrived, one level of difference
//   --defect=all    and a headline's words are layers of their own again (type.js splitWords): the defect as it was
//                   found, up to about 100 levels in the words
// A line of the fix that is no longer in the page's files is an error: the proof then says it cannot put the defect back.
// More defects, one of each kind (DEFECTS below says what each changes): transition, eased, counter, lazy, typed, drawn,
// same; and transition_fixed, a change that must NOT fail (the repaint ends a CSS transition before a picture sees it).
// proof/pure_mutants.cjs runs them all and checks each outcome.
//
// THE BROWSER. The capture's own: for a new project tools/lib.cjs chrome({ steady: true }), which on Windows draws
// through Direct3D 11 on 12, where the template film's frames come out one way (lib.cjs tells what was measured, and
// what is left on another film). The variable FILM_STEADY_BACKEND picks another backend for a run. --backend=default
// draws with the browser's default backend instead, to see the unsteady draws; --backend=steady forces the steady one.
// --work=<folder>: where this proof keeps its project file, bundle, log and pictures for the film (default: a folder
// under proof/work/pure named after the film).
//
// WHICH FILM. --project and an episode; default: the template film as proof/sample.cjs sets it up (proof/work/sample,
// with its plates) or, when that is not there, a project made now from the template (proof/work/pure/project). The film
// is read where it is; everything this proof writes is under proof/work/pure. A legacy film is expected to fail here:
// its grain runs on a clock of the frames its page drew (page/engine.js).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { NOISE, isDriverNoise } = require('./noise.cjs');
const lib = require('../tools/lib.cjs');

const OPTIONS = ['project', 'lang', 'frames', 'count', 'pr', 'plates', 'orders', 'seed', 'defect', 'strict', 'work', 'backend'];
// The lines of the fix, as they stand in the page's files: --defect takes them out of a copy.
// Each is a list of [file, the text as it stands, what is put in its place]. A file under page/ or world/ is changed in
// a copy of the engine's; a file under film/ is the film's own episode folder, changed in a copy of it (those defects
// name lines of the template film, so they need the default film).
const REPAINT = ' if (!LEGACY) repaint(veil, typeLayer);';
const DEFECTS = {
  // the defect as it was found (the builder's two)
  kept: [['page/engine.js', REPAINT, '']],
  all: [['page/engine.js', REPAINT, ''], ['page/type.js', ' if (!LEGACY) i.style.willChange = \'auto\';', '']],
  // other impurities, one of each kind (the tester's, 26 Dec 2026): each must fail the proof
  //   transition  every text of the page eases to its new opacity and place over 0.6 s of the wall clock, and nothing
  //               clears it (the repaint is out too: with the repaint in, a transition never runs, see "transition_fixed")
  transition: [['page/engine.js', REPAINT, ''], ['page/type.js', 'o.el.style.opacity = 0; o.el.style.display = \'none\'; return o; }', 'o.el.style.opacity = 0; o.el.style.display = \'none\'; o.el.style.transition = \'opacity 0.6s linear, transform 0.6s linear\'; return o; }']],
  //   eased       a prop of the film's own shot eases toward its place from where the last draw left it
  eased: [['film/episode.js', 'W.shaft.rotation.x = v * 1.6;', 'W.shaft.rotation.x = W.easedWas = (W.easedWas ?? 0) + (v * 1.6 - (W.easedWas ?? 0)) * 0.5;']],
  //   counter     a counter that never shows less than the most it has shown
  counter: [['page/plan.js', 'const text = e.words + \' \' + e.value(t);', 'const text = e.words + \' \' + (e.most = Math.max(e.most ?? -Infinity, e.value(t)));']],
  //   lazy        a layout value measured the first time it is needed and kept: where the footer band begins
  lazy: [['page/type.js', 'footerBand.hidden = top === 1080;', 'if (footerBand.dataset.top === undefined) footerBand.dataset.top = top; top = +footerBand.dataset.top; footerBand.hidden = top === 1080;']],
  //   typed       a label that types itself on and never takes a letter back
  typed: [['page/type.js', 'const n = Math.round(text.length * ramp(t, o.at, o.at + dur)); if (sp._n !== n)', 'const n = Math.round(text.length * ramp(t, o.at, o.at + dur)); if (sp._n === undefined || n > sp._n)']],
  //   drawn       the grain of a frame follows how many frames its page has drawn (the legacy grain's clock)
  drawn: [['page/engine.js', 'grain.uniforms.get(\'uFrame\').value = Math.round(tf * 30);', 'grain.uniforms.get(\'uFrame\').value = (window.__drawn = (window.__drawn || 0) + 1);']],
  //   same        a label shows all its letters when two draws in a row ask for the same number of them
  same: [['page/type.js', 'const n = Math.round(text.length * ramp(t, o.at, o.at + dur)); if (sp._n !== n) { sp._n = n; sp.textContent = text.slice(0, n); }', 'const n = Math.round(text.length * ramp(t, o.at, o.at + dur)); if (sp._n !== n) { sp._n = n; sp.textContent = text.slice(0, n); } else if (n) { sp.textContent = text; }']],
};
// Not a defect: a change that must NOT fail the proof, because the fix takes its effect away (the proof of that).
const HARMLESS = {
  //   transition_fixed   the same CSS transition with the repaint in place: taking the layers out of the render tree
  //                      after every draw ends a transition before a picture can see it
  transition_fixed: [['page/type.js', 'o.el.style.opacity = 0; o.el.style.display = \'none\'; return o; }', 'o.el.style.opacity = 0; o.el.style.display = \'none\'; o.el.style.transition = \'opacity 0.6s linear, transform 0.6s linear\'; return o; }']],
};
const CHANGES = { ...DEFECTS, ...HARMLESS };
const ORDERS = ['forward', 'backward', 'jumps', 'jumps2', 'fresh', 'far', 'run', 'back', 'twice', 'cold'];
const USAGE = 'usage: node proof/pure.cjs [<ep>] [--project=<project.json or folder>] [--lang=..] [--frames=a,b,c] [--count=24] [--pr=2] [--plates=both|0|1] [--orders=' + ORDERS.join(',') + '] [--seed=1] [--defect=' + Object.keys(CHANGES).join('|') + '] [--strict] [--work=<folder>] [--backend=steady|default]';
const WORK = path.join(lib.ENGINE, 'proof', 'work', 'pure');
const SAMPLE = path.join(lib.ENGINE, 'proof', 'work', 'sample');
const OWN = path.join(WORK, 'project');
const KNOWN_FRAME = 50;          // where the defect was found, on the template film
const RUN_BEFORE = 10;           // order "run": the frames captured before each frame
const SHOWN = 8;                 // differing frames named on the result line (all are in the log)
const AGAIN = 4;                 // how many times each history is drawn again before a difference counts
const CONFIRM = 3;               // after this many frames shown to depend on their history, the rest are not drawn again

const say = text => process.stderr.write(text + '\n');
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');

function readOptions() {
  const { pos, opt } = lib.args();
  for (const k of Object.keys(opt)) {
    if (!OPTIONS.includes(k)) {
      throw new Error('no such option: --' + k + '. ' + USAGE);
    }
    if (opt[k] === true && k !== 'strict') {
      throw new Error('--' + k + ' needs a value (--' + k + '=...). ' + USAGE);
    }
  }
  if (pos.length > 1) {
    throw new Error('one episode at most. ' + USAGE);
  }
  return { ep: pos[0], opt };
}

// The film to prove. Without --project: the sample proof's project when its film is there, else a project made from the
// template (as the sample proof makes it: theme taller, Spanish).
function findProject(opt, ep) {
  if (opt.project) {
    return { file: path.resolve(opt.project), ep, own: false };
  }
  const film = dir => {
    try {
      const cfg = lib.readJSON(path.join(dir, 'project.json'));
      const name = ep || cfg.pilot;
      const lang = opt.lang || cfg.main_lang || 'es';
      return name && fs.existsSync(path.join(dir, 'episodes', name, 'episode.js')) && fs.existsSync(path.join(dir, 'episodes', name, lang, 'time.json')) ? name : null;
    } catch (e) {
      return null;
    }
  };
  for (const dir of [SAMPLE, OWN]) {
    const name = film(dir);
    if (name) {
      return { file: dir, ep: name, own: true };
    }
  }
  if (fs.existsSync(OWN)) {
    throw new Error('the project in ' + OWN + ' is not whole: remove that folder and run the proof again');
  }
  fs.mkdirSync(WORK, { recursive: true });
  const r = spawnSync(process.execPath, [path.join(lib.ENGINE, 'tools', 'new.cjs'), OWN, '--name=Pure', '--lang=es', '--theme=taller'], { encoding: 'utf8', cwd: lib.ENGINE });
  if (r.status !== 0) {
    throw new Error('tools/new.cjs could not make the project from the template: ' + String(r.stdout || r.stderr || '').trim().split(/\r?\n/).pop().slice(0, 300));
  }
  const name = film(OWN);
  if (!name) {
    throw new Error('the project made from the template has no film' + (ep ? ' called ' + ep : '') + ' with a clock (' + OWN + ')');
  }
  return { file: OWN, ep: name, own: true };
}

// The same film with another work folder: its sources, assets, theme and plates are read where they are, and what this
// proof builds (the page's bundle) goes under proof/work/pure. Nothing is written into the film's own project.
function view(source, ep, lang, episodes, work) {
  const P = lib.project({ project: source });
  const here = P.file ? path.dirname(P.file) : P.root;
  const tag = (path.basename(P.root) + '_' + ep + '_' + lang).replace(/[^\w.-]+/g, '_') + '_' + sha(P.root).slice(0, 6) + (episodes ? '_changed' : '');
  const dir = work ? path.resolve(work) : path.join(WORK, tag);
  fs.mkdirSync(dir, { recursive: true });
  const cfg = { ...P.cfg, root: P.root, episodes: episodes || P.episodes, assets: P.assets, work: path.join(dir, 'out'), plates: P.plates('{ep}', '{lang}') };
  if (typeof P.cfg.theme === 'string' && !/^[\w-]+$/.test(P.cfg.theme)) {
    cfg.theme = path.resolve(here, P.cfg.theme);      // a theme named by a path is found from the project's own file
  }
  const standard = P.cfg.standard ? path.resolve(here, P.cfg.standard) : path.join(P.root, 'standard.json');
  if (fs.existsSync(standard)) {
    cfg.standard = standard;
  }
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(cfg, null, 1));
  return { P: lib.project({ project: dir }), dir, source: P };
}

// A copy of the engine's page and world with lines of the fix taken out: what the film is bundled against with --defect.
// Lines under film/ are changed in a copy of the film's own episode folder. Returns { engine, episodes }: the folders to
// bundle against and to read the film from (each null when the defect does not touch it).
function mutant(name, episodeDir) {
  const dir = path.join(WORK, 'mutant');
  fs.rmSync(dir, { recursive: true, force: true });
  const edits = CHANGES[name];
  const inFilm = edits.some(([rel]) => rel.startsWith('film/'));
  const inEngine = edits.some(([rel]) => !rel.startsWith('film/'));
  if (inEngine) {
    for (const part of ['page', 'world']) {
      fs.cpSync(path.join(lib.ENGINE, part), path.join(dir, part), { recursive: true });
    }
  }
  const epCopy = path.join(dir, 'episodes', path.basename(episodeDir));
  if (inFilm) {
    fs.cpSync(episodeDir, epCopy, { recursive: true });
  }
  for (const [rel, text, put] of edits) {
    const file = rel.startsWith('film/') ? path.join(epCopy, rel.slice(5)) : path.join(dir, rel);
    const src = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (src.split(text).length !== 2) {
      throw new Error('cannot put the defect "' + name + '" in: the line "' + text.trim().slice(0, 120) + '" is not in ' + rel + ' exactly once (' + (rel.startsWith('film/') ? 'this defect is written for the template film' : 'the page changed: bring DEFECTS in proof/pure.cjs up to date') + ')');
    }
    fs.writeFileSync(file, src.replace(text, () => put));
  }
  return { engine: inEngine ? dir : null, episodes: inFilm ? path.join(dir, 'episodes') : null };
}

// A shuffle that is the same every run: a small generator from the seed.
function shuffled(list, seed) {
  let s = (seed >>> 0) || 1;
  const next = () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// The frames to draw, from the film itself (see the head of this file).
function chooseFrames(facts, total, fps, count, always) {
  const must = new Set([0, total - 1, ...always.filter(f => f < total)]);
  const moving = new Set();
  const still = new Set();
  const frame = t => Math.min(total - 1, Math.max(0, Math.round(t * fps)));
  for (const s of facts.shots) {
    must.add(Math.min(total - 1, Math.max(0, Math.round((s.t0f ?? s.t0) * fps))));
    still.add(Math.min(total - 1, Math.max(0, Math.round((s.t1f ?? s.t1) * fps) - 1)));
  }
  for (const e of facts.entries) {
    if (typeof e.at === 'number') {
      moving.add(frame(e.at + 0.12));
      moving.add(frame(e.at + 0.5));
      still.add(frame(e.at + 1.2));
    }
    if (typeof e.whole === 'number') {
      still.add(frame(e.whole + 0.9));
    }
    if (typeof e.out === 'number') {
      moving.add(frame(e.out + 0.15));
      still.add(frame(e.out - 0.3));
    }
  }
  for (let k = 1; k < 6; k++) {
    still.add(Math.round(k * (total - 1) / 6));
  }
  const pick = [...must];
  const take = list => {
    const rest = [...list].filter(f => !pick.includes(f)).sort((a, b) => a - b);
    const room = count - pick.length;
    if (room <= 0) {
      return;
    }
    if (rest.length <= room) {
      pick.push(...rest);
      return;
    }
    for (let k = 0; k < room; k++) {
      pick.push(rest[Math.floor(k * rest.length / room)]);      // spread over the film
    }
  };
  take(moving);
  take(still);
  return [...new Set(pick)].sort((a, b) => a - b);
}

// The pixels of the page's own canvas (the world, before the page's text is laid over it), as a short hash: tells a
// difference in the world's picture from one in the page's layers of text.
async function canvasHash(page) {
  return page.evaluate(async () => {
    const c = document.getElementById('c');
    const gl = c && (c.getContext('webgl2') || c.getContext('webgl'));
    if (!gl) {
      return null;
    }
    const px = new Uint8Array(c.width * c.height * 4);
    gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const d = await crypto.subtle.digest('SHA-256', px);
    return [...new Uint8Array(d)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
  });
}

// How two pictures differ: the page of a blank tab decodes both and compares them pixel by pixel.
async function compare(tab, a, b) {
  return tab.evaluate(async ([x, y]) => {
    const pixels = async b64 => {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(bmp, 0, 0);
      return { w: bmp.width, h: bmp.height, d: g.getImageData(0, 0, bmp.width, bmp.height).data };
    };
    const A = await pixels(x);
    const B = await pixels(y);
    if (A.w !== B.w || A.h !== B.h) {
      return { pixels: -1, max: 255, band: [0, 0, Math.max(A.w, B.w), Math.max(A.h, B.h)], note: 'the pictures have different sizes' };
    }
    let n = 0, max = 0, x0 = A.w, y0 = A.h, x1 = -1, y1 = -1;
    for (let i = 0, p = 0; i < A.d.length; i += 4, p++) {
      const d = Math.max(Math.abs(A.d[i] - B.d[i]), Math.abs(A.d[i + 1] - B.d[i + 1]), Math.abs(A.d[i + 2] - B.d[i + 2]));
      if (d) {
        n++;
        if (d > max) max = d;
        const px = p % A.w, py = (p / A.w) | 0;
        if (px < x0) x0 = px;
        if (px > x1) x1 = px;
        if (py < y0) y0 = py;
        if (py > y1) y1 = py;
      }
    }
    return { pixels: n, max, band: n ? [x0, y0, x1, y1] : null };
  }, [a.toString('base64'), b.toString('base64')]);
}

async function main() {
  const started = Date.now();
  const { ep: askedEp, opt } = readOptions();
  const found = findProject(opt, askedEp);
  const source = lib.project({ project: found.file });
  const ep = found.ep || source.cfg.pilot;
  if (!ep) {
    throw new Error('which episode? ' + USAGE);
  }
  const lang = opt.lang || source.cfg.main_lang || 'en';
  const pr = opt.pr === undefined ? 2 : Number(opt.pr);
  const count = opt.count === undefined ? 24 : Number(opt.count);
  const seed = opt.seed === undefined ? 1 : Number(opt.seed);
  if (!(pr > 0) || !Number.isInteger(count) || count < 2 || !Number.isInteger(seed)) {
    throw new Error('--pr is a number over 0, --count a whole number of 2 or more, --seed a whole number. ' + USAGE);
  }
  const orders = opt.orders ? String(opt.orders).split(',').filter(Boolean) : ORDERS;
  const strange = orders.filter(o => !ORDERS.includes(o));
  if (strange.length || !orders.length) {
    throw new Error('no such order: ' + strange.join(', ') + ' (orders: ' + ORDERS.join(', ') + ')');
  }
  if (orders[0] !== 'forward') {
    orders.unshift('forward');                         // every order is compared with it
  }
  if (!['both', '0', '1', undefined].includes(opt.plates)) {
    throw new Error('--plates is both, 0 (the page\'s own raster) or 1 (over the film\'s plates). ' + USAGE);
  }
  if (opt.defect !== undefined && !Object.prototype.hasOwnProperty.call(CHANGES, opt.defect)) {
    throw new Error('--defect is one of ' + Object.keys(CHANGES).join(', ') + '. ' + USAGE);
  }
  const changed = opt.defect ? mutant(opt.defect, source.ep(ep)) : { engine: null, episodes: null };
  const { P, dir } = view(found.file, ep, lang, changed.episodes, opt.work);
  const T = lib.readJSON(path.join(P.ep(ep), lang, 'time.json'));
  const fps = T.fps || 30;
  const total = T.frames || Math.round(T.total * fps);
  const hasPlates = fs.existsSync(P.plates(ep, lang)) && fs.readdirSync(P.plates(ep, lang)).some(s => fs.existsSync(path.join(P.plates(ep, lang), s, 'manifest.json')));
  if (opt.plates === '1' && !hasPlates) {
    throw new Error('--plates=1 and the film has no path-traced plates (' + P.plates(ep, lang) + ')');
  }
  const modes = opt.plates === '0' ? ['raster'] : opt.plates === '1' ? ['plates'] : hasPlates ? ['raster', 'plates'] : ['raster'];
  const logFile = path.join(dir, 'pure.log');
  const differDir = path.join(dir, 'differ');
  fs.rmSync(differDir, { recursive: true, force: true });
  fs.rmSync(path.join(dir, 'unsteady'), { recursive: true, force: true });
  const log = [];
  const note = text => { log.push(text); say(text); };

  await lib.bundle(P, ep, { lang, ...(changed.engine ? { engine: changed.engine } : {}) });
  const server = await lib.serve(P, ep, 0, { lang });
  if (!['steady', 'default', undefined].includes(opt.backend)) {
    throw new Error('--backend is steady (the browser the capture draws a new project with) or default. ' + USAGE);
  }
  // the capture's own browser: a new project's frames are drawn through the steady graphics backend (tools/lib.cjs chrome)
  const browser = await lib.chrome({ steady: opt.backend === undefined ? !P.legacy.length : opt.backend === 'steady' });
  const result = { ok: false, ...(opt.defect ? { defect: opt.defect } : {}), project: found.file, ep, lang, legacy: P.legacy.length > 0, backend: browser.__backend || 'default', pr, frames: [], modes: {}, orders, pictures: 0, differ: [], unsteady: [], driver_noise: 0, noise_bound: { pixels: NOISE.pixels, levels: NOISE.levels, format: 'png', strict_only: true }, every_page_differs: 0, seconds: 0, log: logFile };
  const messages = new Set();
  try {
    const port = server.address().port;
    const tab = await browser.newPage();               // decodes pictures when two differ
    // one page as a capture worker opens it; start: the time of the first frame it will draw
    // (cold: as soon as the page says it is ready, with no font call and no warm-up draw)
    const worker = async (mode, start, cold) => {
      const page = await lib.open(browser, port, { pr, lang, plates: mode === 'plates' ? undefined : 0 });
      if (!cold) {
        await lib.loadFonts(page);
        await lib.warmUp(page, start);
      }
      return page;
    };
    const done = async page => {
      for (const m of page.__errs) {
        messages.add(m.slice(0, 160));
      }
      await page.close();
    };

    // which frames: the film says where its text arrives, settles and leaves
    let frames;
    if (opt.frames) {
      frames = [...new Set(String(opt.frames).split(',').map(Number))].sort((a, b) => a - b);
      if (!frames.length || frames.some(f => !Number.isInteger(f) || f < 0 || f >= total)) {
        throw new Error('--frames are frame numbers from 0 to ' + (total - 1) + ': ' + opt.frames);
      }
    } else {
      const page = await lib.open(browser, port, { pr: 0.25, lang, plates: 0 });
      const facts = await page.evaluate(() => ({ shots: window.__shots, entries: window.__plan ? window.__plan().entries : [] }));
      await done(page);
      frames = chooseFrames(facts, total, fps, count, found.own ? [KNOWN_FRAME] : []);
    }
    result.frames = frames;
    note('film ' + ep + ' (' + lang + ') of ' + found.file + ': ' + total + ' frames; drawing ' + frames.length + ' of them (' + frames.join(' ') + ') at pixel ratio ' + pr + ', ' + modes.join(' and ') + ', in the orders ' + orders.join(', '));

    for (const mode of modes) {
      const first = {};                                // frame -> the pictures its forward history gave (the first is the forward order's)
      const stats = { pictures: 0, differ: 0, unsteady: 0, plate: 0, orders: {} };
      const suspects = [];                             // pictures that are not the forward one, to be drawn again
      const draw = async (page, f) => {
        const state = await lib.seekTo(page, f / fps);
        const jpg = await lib.picture(page, undefined, { png: true });
        stats.pictures++;
        return { jpg, plate: state.plate };
      };
      // An order as the pages it opens: for each page the frame it starts on and its steps [frame, judged], in sequence.
      const far = f => [0, total - 1].sort((x, y) => Math.abs(y - f) - Math.abs(x - f))[0];
      const pagesOf = order => {
        if (order === 'fresh' || order === 'cold') {
          return frames.map(f => ({ start: f, cold: order === 'cold', steps: [[f, true]] }));
        }
        const list = order === 'backward' ? [...frames].reverse() : order === 'jumps' ? shuffled(frames, seed) : order === 'jumps2' ? shuffled(frames, seed + 7919) : frames;
        const steps = [];
        for (const f of list) {
          if (order === 'far') {
            steps.push([far(f), false]);
          } else if (order === 'run') {
            for (let g = Math.max(0, f - RUN_BEFORE); g < f; g++) {
              steps.push([g, false]);
            }
          } else if (order === 'back') {
            for (let g = Math.min(total - 1, f + RUN_BEFORE); g > f; g--) {
              steps.push([g, false]);
            }
          }
          steps.push([f, true]);
          if (order === 'twice') {
            steps.push([f, true]);
          }
        }
        return [{ start: steps[0][0], steps }];
      };
      // the same history once more, on a page of its own: the picture of its last step
      const again = async (spec, upto) => {
        const page = await worker(mode, spec.start / fps, spec.cold);
        let got = null;
        for (let k = 0; k <= upto; k++) {
          got = await draw(page, spec.steps[k][0]);
        }
        const canvas = await canvasHash(page);
        await done(page);
        got.jpg.canvas = canvas;
        return got.jpg;
      };
      for (const order of orders) {
        const t0 = Date.now();
        const o = (stats.orders[order] = { pictures: 0, differ: 0, unsteady: 0, other: 0 });
        for (const spec of pagesOf(order)) {
          const page = await worker(mode, spec.start / fps, spec.cold);
          for (let k = 0; k < spec.steps.length; k++) {
            const [f, judged] = spec.steps[k];
            const got = await draw(page, f);
            if (!judged) {
              continue;
            }
            o.pictures++;
            if (order === 'forward') {
              first[f] = [got.jpg];
              stats.plate += got.plate ? 1 : 0;
              log.push(mode + ' forward ' + f + ' ' + sha(got.jpg).slice(0, 16) + (got.plate ? ' plate' : ' raster'));
            } else if (!got.jpg.equals(first[f][0])) {
              o.other++;
              suspects.push({ order, f, jpg: got.jpg, spec, upto: k });
            }
          }
          await done(page);
        }
        note('  drawn  ' + mode + ' ' + order + ': ' + o.pictures + ' frames' + (order === 'forward' ? '' : ', ' + o.other + ' not the forward picture') + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
      }
      // A picture that is not the forward one: is it the frame's history, or a draw that came out another way by itself?
      // Both histories are drawn again, on pages of their own, up to AGAIN times each. If any picture of the one history is
      // a picture of the other, the history is not what made the difference (unsteady). If none is, the frame differs.
      const forward = pagesOf('forward')[0];
      let confirmed = 0;
      for (const sus of suspects) {
        const o = stats.orders[sus.order];
        const mine = [sus.jpg];
        const met = () => mine.some(x => first[sus.f].some(y => y.equals(x)));
        let drawnAgain = 0;
        if (confirmed < CONFIRM) {
          for (let round = 0; round < AGAIN && !met(); round++) {
            mine.push(await again(sus.spec, sus.upto));
            drawnAgain++;
            if (!met()) {
              first[sus.f].push(await again(forward, forward.steps.findIndex(st => st[0] === sus.f)));
            }
          }
        }
        const d = await compare(tab, first[sus.f][0], sus.jpg);
        const where = d.pixels + ' pixels, up to ' + d.max + ' levels, band x ' + (d.band ? d.band[0] + ' to ' + d.band[2] + ', y ' + d.band[1] + ' to ' + d.band[3] : 'none (the files differ, the decoded pictures do not)');
        const rec = { mode, order: sus.order, frame: sus.f, t: +(sus.f / fps).toFixed(3), pixels: d.pixels, max: d.max, band: d.band };
        const keep = kind => {
          const folder = path.join(dir, kind);
          fs.mkdirSync(folder, { recursive: true });
          const base = path.join(folder, mode + '_f' + String(sus.f).padStart(5, '0'));
          fs.writeFileSync(base + '_forward.png', first[sus.f][0]);
          fs.writeFileSync(base + '_' + sus.order + '.png', sus.jpg);
          rec.files = [base + '_forward.png', base + '_' + sus.order + '.png'];
        };
        if (met() && opt.strict && isDriverNoise(d)) {
          // --strict: an unsteady draw of at most NOISE.pixels pixels by at most NOISE.levels levels (on PNG) is the driver's own
          // noise (see proof/noise.cjs): counted apart, it does not fail the proof
          result.driver_noise++;
          note('  driver noise ' + mode + ' frame ' + sus.f + ' (' + rec.t + ' s) in order ' + sus.order + ': ' + where + ', within the bound of ' + NOISE.pixels + ' pixels and ' + NOISE.levels + ' levels');
        } else if (met()) {
          keep('unsteady');
          result.unsteady.push(rec);
          o.unsteady++;
          stats.unsteady++;
          note('  unsteady ' + mode + ' frame ' + sus.f + ' (' + rec.t + ' s) in order ' + sus.order + ': ' + where + '; the same histories drawn again gave one picture, so it is not the history');
        } else {
          keep('differ');
          rec.drawn_again = drawnAgain;
          // where it lies: both histories were drawn again and their canvases read
          const mineCanvas = mine.map(x => x.canvas).filter(Boolean);
          const theirCanvas = first[sus.f].map(x => x.canvas).filter(Boolean);
          if (mineCanvas.length && theirCanvas.length) {
            rec.in = mineCanvas.some(x => theirCanvas.includes(x)) ? 'the page\'s layers over the canvas (text, veil)' : 'the canvas (the world\'s picture)';
          }
          // the forward history itself, drawn again on pages of its own, never gave one picture twice: it is not the
          // history, the film does not draw this frame the same on two pages
          const fwd = first[sus.f];
          if (fwd.length >= 3 && fwd.every((x, i) => fwd.every((y, j) => i === j || !x.equals(y)))) {
            rec.every_page_differs = true;
            result.every_page_differs++;
          }
          result.differ.push(rec);
          o.differ++;
          stats.differ++;
          confirmed += drawnAgain ? 1 : 0;
          note('  DIFFERS  ' + mode + ' frame ' + sus.f + ' (' + rec.t + ' s) in order ' + sus.order + ': ' + where + (rec.in ? '; in ' + rec.in : '') + (rec.every_page_differs ? '; THE FORWARD HISTORY ITSELF gave ' + first[sus.f].length + ' different pictures on ' + first[sus.f].length + ' pages: no two pages draw this frame the same (something made when the page loads differs)' : '') + (drawnAgain ? '; drawn again ' + drawnAgain + ' times, each history keeps its own picture' : '; not drawn again (' + CONFIRM + ' frames were already shown to depend on their history)'));
        }
      }
      for (const order of orders.slice(1)) {
        const o = stats.orders[order];
        note('  ' + (o.differ ? 'FAIL' : 'ok  ') + '  ' + mode + ' ' + order + ': ' + o.pictures + ' frames, ' + o.differ + ' differ from the forward order' + (o.unsteady ? ', ' + o.unsteady + ' unsteady' : ''));
      }
      result.modes[mode] = { pictures: stats.pictures, compared: Object.values(stats.orders).reduce((n, o) => n + o.pictures, 0) - frames.length, differ: stats.differ, unsteady: stats.unsteady, ...(mode === 'plates' ? { over_plates: stats.plate } : {}) };
      result.pictures += stats.pictures;
    }
    await tab.close();
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
  result.differ.sort((a, b) => b.max - a.max || b.pixels - a.pixels);
  const all = result.differ.length;
  const unsteady = result.unsteady.length;
  result.ok = all === 0 && !(opt.strict && unsteady);
  result.seconds = Math.round((Date.now() - started) / 100) / 10;
  if (messages.size) {
    result.messages = [...messages].slice(0, 5);
  }
  log.push(JSON.stringify({ differ: result.differ, unsteady: result.unsteady }, null, 1));
  fs.writeFileSync(logFile, log.join('\n') + '\n');
  if (all > SHOWN) {
    result.differ = result.differ.slice(0, SHOWN);
    result.more = all - SHOWN;
  }
  result.differ = result.differ.map(({ files, ...d }) => d);      // the pictures are in the log and in the differ folder
  result.differing = all;
  result.unsteady = result.unsteady.slice(0, SHOWN).map(({ files, ...d }) => d);
  result.unsteady_draws = unsteady;
  say(all ? 'NOT PURE: ' + all + ' pictures differ from the forward order by their history; the pictures are in ' + differDir
    : 'pure: every frame is the same file in every order' + (unsteady ? ', but for ' + unsteady + ' draws that came out another way by themselves (the same history drawn again gave the forward picture; ' + path.join(dir, 'unsteady') + ')' : '') + (result.driver_noise ? '; ' + result.driver_noise + ' more were driver noise (at most ' + NOISE.pixels + ' pixels by ' + NOISE.levels + ' levels, counted apart)' : ''));
  if (opt.defect && HARMLESS[opt.defect]) {
    say(all ? 'THE CHANGE "' + opt.defect + '" SHOULD LEAVE EVERY FRAME PURE AND DID NOT' : 'the change "' + opt.defect + '" was put in and every frame is still the same in every order, as it must be');
  } else if (opt.defect) {
    say(all ? 'the defect "' + opt.defect + '" was put back and the proof failed, as it must' : 'THE DEFECT "' + opt.defect + '" WAS PUT BACK AND THE PROOF STILL PASSED: it does not see it');
  }
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exit(result.ok ? 0 : 1);
}

main().catch(e => {
  say('PURE FAILED ' + (e && e.stack || e));
  process.stdout.write(JSON.stringify({ error: String(e && e.message || e).split('\n')[0].slice(0, 400) }) + '\n');
  process.exit(1);
});
