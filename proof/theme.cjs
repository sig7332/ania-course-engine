// Proof of the themes: every look value comes from one theme, and the default theme draws the series exactly as before.
//
//   node proof/theme.cjs                 cases 1, 2, 4 and 5 (the browser; about 7 minutes). One run at a time: a second
//                                        one answers {"running": true} and exits 3
//   node proof/theme.cjs --only=1,4      some of the cases
//   node proof/theme.cjs --only=3        case 3, the path trace (Blender on the GPU, about 1 minute; refused while a Blender
//                                        process runs; --device=OPTIX|CUDA|HIP|METAL|CPU, default OPTIX). Start it as a job:
//                                        node tools/job.cjs start --name=theme-trace --project=proof/ania.project.json -- node proof/theme.cjs --only=3
//   node proof/theme.cjs --before        one more run of the reference frames: 120 frames of three series films through the engine
//                                        as it was BEFORE the themes. The first run (proof/work/_theme/before) was made from
//                                        the engine itself, before anything was changed, and its page files, world.js and
//                                        lib.cjs were kept in proof/work/_theme/engine_before; later runs (before_2, ...) are
//                                        drawn by that kept copy. Case 1 needs reference runs made on this machine (a frame's
//                                        bytes depend on the graphics card and the browser). A second copy of the old engine
//                                        is kept beside this proof, in proof/theme_before (page/, world/world.js,
//                                        tools/lib.cjs): when the work folder is gone --before puts it back, so the
//                                        references can be made again: run it three times or more.
//
//   1 DEFAULT  the default theme (themes/ania.json): 120 frames of three series films (one in Spanish; headlines, lists, pins,
//              the progress line, title, chapter and pause cards) are pixel for pixel frames captured before the themes
//              existed; two whole films exported for the path tracer carry the series' own frame hashes and set; render.py is
//              the series' text above the hashed line. And the comparison can fail: under a theme one step from the default
//              (the ink one level darker; a hair more grain) no frame is a frame of the old engine.
//              (The page does not repeat itself bit for bit: between two runs of the SAME engine a few frames in 40 differ in
//              some pixels by one level, and a few frames never come out twice the same. So the reference is several runs
//              of the old engine. A frame is equal when the new engine's PNG is byte for byte one of them; a film with a
//              frame that is not is captured again, up to three times. A frame the old engine itself never drew twice
//              the same passes when it differs from an old run by no more than the old runs differ from each other, and
//              is counted apart. Frame 6636 of episode 1.5 is one of these, and has a second way of coming out: about one
//              run in five a faint glow at the right of the picture is one level brighter over some 350 pixels. The old
//              engine does it too (26 Dec: the old and the new engine drew the frame in turn, five times each, and it was
//              a run of the OLD engine that came out that way), so it is the page's own, not the themes'; such a run is
//              simply captured again.)
//   2 SECOND   themes/taller.json on a series film (a copy of the project file that names the theme): the accent, a label grey,
//              a font size and the grade change in the drawn frame (computed styles and pixels); the exported frame hashes do
//              not move, and move in exactly the frames a tier 2 key reaches (a material tint, a light colour). Broken themes
//              are stopped: nineteen cases (a key every object has, a file cut short, a list for a theme, a font family with
//              a quote among them); a theme file with an odd name or a byte order mark is read; the export tool is refused
//              (exit 2) on a theme under its own contrast, stops with one line on a wrong command line or a shot the film
//              does not have, exports a film whose assets hold no tex folder and names a theme light the set does not have.
//   3 TRACE    one frame of a small set traced three times: plain, plain with more samples (what noise alone changes), and with
//              the brass tinted toward copper and the lamp warm. The picture changes where the brass and the lamp's light are
//              and nowhere else beyond noise. A tint and a roughness shift on every kind of material of the set are traced,
//              and a tint on glass alone colours what is seen through the pane.
//   4 GRAIN    a project that does not declare "legacy": the same frame after 0 and after 200 other frames is pixel for pixel
//              equal; the same film declared legacy keeps the grain that depends on what was drawn before. (The frame is
//              taken three times on each side, and no pair may be more than 8 pixels or one level apart. The new project is
//              tried on the film with a pane of glass, where the first repair, the library's noise with its clock stopped,
//              drew the same frame two ways: the grain is now made from whole numbers, page/engine.js FrameGrain.)
//   5 FONTS    window.__ready comes only after every font of the theme is loaded (one font is held back 2.5 s), in a new
//              project and in a series film. A font file with spaces, brackets and an accent in its name is found; a font
//              file or a texture file that is not there is an error that names it within seconds (the page used to wait
//              for ever, and its tool ten minutes).
//
// Everything is written under proof/work/_theme. The series is read, never written. One line of JSON on stdout, the checks on
// stderr, the whole result in proof/work/_theme/result_<cases>.json; exit 0 only if every check that ran passed.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawnSync } = require('child_process');
const { ENGINE, machine, project, bundle, serve, chrome, open, args, readJSON } = require('../tools/lib.cjs');
const H = __dirname, W = path.join(H, 'work', '_theme'), PJ = path.join(H, 'ania.project.json'), { opt } = args();
const say = (...a) => console.error(...a), sha = b => crypto.createHash('sha256').update(b).digest('hex');
const cases = [], fails = [];
function check(name, ok, detail) { cases.push({ name, ok: !!ok, detail }); say((ok ? 'PASS ' : 'FAIL ') + name + ': ' + detail); if (!ok) fails.push(name); return !!ok; }
const ONLY = opt.only && opt.only !== true ? String(opt.only).split(',') : null;

// The films and frames of case 1: 32 frames spread evenly over each film and 8 chosen for what is on them (title card, chapter
// card, headlines, lists, several pins, a ring, a spot, the pause card), in order, from a page that has drawn nothing else.
// (The grain of a legacy film depends on how many frames the page drew before, so the same list in the same order is part
// of what is compared.) 120 frames in all.
const FILMS = [['e13_3.2', 'en'], ['e02_1.2', 'es'], ['e06_1.5', 'en']], PER_FILM = 32;
const CHOSEN = { 'e13_3.2': [510, 960, 1365, 2265, 3255, 5010, 7890, 9870], 'e02_1.2': [645, 1275, 1590, 3345, 5685, 8205, 11535, 15720], 'e06_1.5': [510, 3120, 7170, 8880, 11580, 12255, 13965, 14325] };
const framesOf = (P, ep, lang) => { const T = readJSON(path.join(P.ep(ep), lang, 'time.json')), even = Array.from({ length: PER_FILM }, (_, i) => Math.round((i + .5) * T.frames / PER_FILM)); return [...new Set([...even, ...CHOSEN[ep]])].sort((x, y) => x - y); };

// What is on the type layer at this moment, by kind: so the proof can say the frames include headlines, lists, pins and the line.
const KINDS = () => { const on = d => d.style.display !== 'none' && +d.style.opacity > .3 && getComputedStyle(d).visibility === 'visible' && !d.hidden, k = new Set();
  for (const d of document.querySelectorAll('#type>div')) { if (!on(d)) continue; const c = d.classList;
    if (c.contains('headline')) k.add('headline'); if (c.contains('keyline')) k.add(c.contains('item') ? 'list' : 'key'); if (c.contains('pin')) k.add('pin'); if (c.contains('track')) k.add('progress');
    if (c.contains('guide')) k.add('guide'); if (c.contains('mark')) k.add('mark'); if (c.contains('ring')) k.add('ring'); if (c.contains('spot')) k.add('spot'); if (c.contains('scrim')) k.add('title'); if (c.contains('chaprule')) k.add('chapter'); if (c.contains('big') && !c.contains('chapter')) k.add('big'); if (c.contains('footer-band')) k.add('band'); if (c.contains('hlplate') || c.contains('guideplate')) k.add('plate'); }
  return [...k]; };
// Every font face the page declares is loaded before a frame is taken (the series' own capture does this: a caption plate is
// sized once, and with a font still loading it came out 7 px low). Since the themes the page does it itself before __ready.
const FONTS = async () => { await Promise.all([...document.fonts].map(f => f.load())); await document.fonts.ready; return [...document.fonts].map(f => f.family + ' ' + f.weight + ' ' + f.status); };

// The page has drawn the frame when __seek returns, but a screenshot taken at once is not the same from one run to the next:
// on the engine before the themes, three runs of 40 frames of one film differed pairwise in 20, 16 and 14 frames, each by a
// few pixels by one level. Reading the canvas back first (which makes the GPU finish) and letting two animation frames pass
// brings that to 2 of 40; it does not bring it to none. So this proof compares against several runs of the old engine.
const SETTLE = () => { const c = document.getElementById('c'), g = c.getContext('webgl2'), b = new Uint8Array(c.width * c.height * 4); g.readPixels(0, 0, c.width, c.height, g.RGBA, g.UNSIGNED_BYTE, b);
  return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))); };
// Frames of one film as PNG files: f_<frame>.png and frames.json { frame: { sha, kinds, plate } }.
async function capture(P, ep, lang, frames, dir, o = {}) {
  const L = o.lib || { bundle, serve, chrome, open };      // the engine that draws: this one, or the kept copy of the one before the themes
  fs.mkdirSync(dir, { recursive: true }); await L.bundle(P, ep);
  const srv = await L.serve(P, ep), br = await L.chrome(), fps = 30, out = {};
  try { const p = await L.open(br, srv.address().port, { pr: o.pr || 2, lang, plates: o.plates });
    out.fonts = await p.evaluate(FONTS);
    for (let k = 0; k < 4; k++) { await p.evaluate(t => window.__seek(t), frames[0] / fps); await p.screenshot({ type: 'jpeg', quality: 50 }); }      // as tools/captura.cjs: the first frames a page draws can lack what is still being uploaded
    out.frames = {};
    for (const f of frames) { await p.evaluate(t => window.__seek(t), f / fps); await p.evaluate(SETTLE); const b = await p.screenshot({ type: 'png' }); fs.writeFileSync(path.join(dir, 'f_' + String(f).padStart(5, '0') + '.png'), b);
      out.frames[f] = { sha: sha(b), kinds: await p.evaluate(KINDS), plate: await p.evaluate(() => window.__state.plate) }; }
    out.messages = [...new Set(p.__errs)].slice(0, 6);
  } finally { await br.close(); srv.close(); }
  fs.writeFileSync(path.join(dir, 'frames.json'), JSON.stringify(out)); return out; }

// How two PNG files differ, counted on their pixels (decoded by the browser): { pixels, max } or null when the sizes differ.
async function pixelDiff(br, a, b) { const p = await br.newPage(); try { return await p.evaluate(async ([a, b]) => {
    const px = async s => { const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()), c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); return g.getImageData(0, 0, im.width, im.height); };
    const A = await px(a), B = await px(b); if (A.width !== B.width || A.height !== B.height) return null; let n = 0, mx = 0;
    for (let i = 0; i < A.data.length; i += 4) { const d = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2])); if (d) { n++; if (d > mx) mx = d; } } return { pixels: n, max: mx }; },
    [fs.readFileSync(a).toString('base64'), fs.readFileSync(b).toString('base64')]); } finally { await p.close(); } }

// ---------------------------------------------------------------- shared by the cases
const CFG = readJSON(PJ), SER = path.resolve(H, CFG.root), MARK = '# ------------------------------------------------------------------ the shots';
const serCy = (ep, lang) => fs.realpathSync(path.join(SER, 'out', ep, lang, 'cy'));      // the series' own export (read, never written)
const readShots = d => Object.fromEntries(fs.readdirSync(path.join(d, 'shots')).filter(f => f.endsWith('.json')).map(f => [f.slice(0, -5), readJSON(path.join(d, 'shots', f))]));
const writeJSON = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o, null, 1)); return f; };
const result = {};      // the figures of the summary line
// a copy of the series' project file in a folder of its own: the same films, everything built there, and what the case changes
function derive(dir, extra = {}) { const c = JSON.parse(JSON.stringify(CFG)), r = p => path.relative(dir, path.resolve(H, p)).split(path.sep).join('/');
  c._ = 'Generated by proof/theme.cjs from ania.project.json: the same series, everything built in this folder.'; c.root = r(CFG.root); c.work = '.'; c.standard = r(CFG.standard); c.scripts.base = r(CFG.scripts.base); Object.assign(c, extra);
  return writeJSON(path.join(dir, 'project.json'), c); }
// cycles/export.cjs as a tool: { code, json, err, cy }
function exportCy(projectFile, ep, lang, out, more = []) { const r = spawnSync(process.execPath, [path.join(ENGINE, 'cycles', 'export.cjs'), ep, '--lang=' + lang, '--project=' + projectFile, '--out=' + out, ...more], { encoding: 'utf8', maxBuffer: 1 << 28, cwd: ENGINE });
  let json = null; try { json = JSON.parse((r.stdout || '').trim().split('\n').pop()); } catch (e) { } return { code: r.status, json, err: (r.stderr || '').trim(), cy: path.join(out, ep, lang, 'cy') }; }
// What a PNG file shows, read on its pixels by the browser. A query { at: [x, y] } gives [r, g, b]; { rect: [x, y, w, h], near: [r, g, b] }
// gives how far the nearest pixel of the rectangle is from that colour (its largest channel difference).
async function readPixels(br, file, queries) { const p = await br.newPage(); try { return await p.evaluate(async ([s, queries]) => {
    const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()), c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); const D = g.getImageData(0, 0, im.width, im.height), px = (x, y) => { const i = (Math.round(y) * D.width + Math.round(x)) * 4; return [D.data[i], D.data[i + 1], D.data[i + 2]]; };
    return queries.map(q => { if (q.at) return px(q.at[0], q.at[1]); let best = 999; const [x, y, w, h] = q.rect.map(Math.round);
      for (let j = Math.max(0, y); j < Math.min(D.height, y + h); j++) for (let i = Math.max(0, x); i < Math.min(D.width, x + w); i++) { const c = px(i, j), d = Math.max(Math.abs(c[0] - q.near[0]), Math.abs(c[1] - q.near[1]), Math.abs(c[2] - q.near[2])); if (d < best) best = d; } return best; }); },
    [fs.readFileSync(file).toString('base64'), queries]); } finally { await p.close(); } }
const hex3 = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
// contrast of two sRGB colours as WCAG counts it, and a colour's hue in degrees
const lum = h => { const c = hex3(h).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4)); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
const hue = h => { const [r, g, b] = hex3(h).map(v => v / 255), mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); if (!d) return 0; const q = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (q * 60 + 360) % 360; };
// what became of a theme: accepted, an error, or refused by a rule (exit code 2 in the rule tools)
const outcome = f => { try { f(); return { kind: 'accepted', why: '' }; } catch (e) { return { kind: e.refused ? 'refused' : 'error', why: String(e.message) }; } };

// ---------------------------------------------------------------- a small film of the proof's own (cases 2 to 5)
// A new project (it declares no "legacy" and imports the engine by name): a floor and a back wall, and a partition that
// runs from the wall to the front edge and stands higher than the lights. Left of it a brass cylinder and a brass ball under
// the lamp; right of it a steel block and a sheet of paper under the key (and, in the episode bench_glass only, a pane
// of glass in front of the paper: on the page a pane makes one pixel come out one level apart from one draw to the next,
// which the grain case must not meet). Light and brass on the left cannot reach the right side, which is what case 3 measures. Its fonts and textures are the series' assets, read where
// they are. The same episodes are also read through projects with assets of their own (makeFilm): fonts under names with
// spaces, accents and brackets, a font that is not there, a texture that is not there, and no texture folder at all.
const FILM = path.join(W, 'film');
const EPISODE = String.raw`// Written by proof/theme.cjs. A film for the engine: it imports the engine by name and types no word (texts come from the script).
import { boot } from '@engine/page/engine.js';
import { THREE, World, mesh, box, cyl, gSphere, group } from '@engine/world/world.js';
import { pin, project } from '@engine/page/type.js';
const EP = { id: 'bench', read: true, accent: true,
  async world(ctx) { const W = new World(ctx), set = group();
    box(8, .2, 6, 'floor', [0, -.1, 0], null, set, 0); box(8, 3.2, .2, 'wall', [0, 1.6, -3.1], null, set, 0); box(.12, 3, 6, 'black', [0, 1.5, 0], null, set, 0);
    box(1.5, .1, 1, 'concrete', [-1.25, .05, -.6], null, set, .004); W.brass = [cyl(.17, .52, 'brass', [-1.6, .36, -.6], null, set, 48), mesh(gSphere(.19, 48), 'brass', [-.95, .29, -.5], null, set)];
    box(1.5, .1, 1, 'concrete', [1.25, .05, -.6], null, set, .004); box(.42, .42, .42, 'brushed', [.95, .31, -.65], [0, .5, 0], set, .012); box(.5, .012, .36, 'paper', [1.6, .106, -.45], [0, -.3, 0], set, 0);
    if (window.__benchGlass) W.glass = box(.3, .4, .03, 'glass', [1.6, .3, -.15], null, set, 0);      // the episode bench_glass asks for it (case 3)
    W.prop('set', set, true);
    const spot = (id, x) => { const l = new THREE.SpotLight(0xffffff, 26, 0, .46, .5, 2); l.position.set(x, 2.3, .9); l.target.position.set(x, .2, -.6); l.castShadow = true; W.scene.add(l); W.scene.add(l.target); W.light(id, l, { radius: .04 }); };
    spot('lamp', -1.25); spot('key', 1.25); W.seal(); return W; },
  shots: [{ id: 'bench', from: 'start', build({ W, tx }) { const camera = new THREE.PerspectiveCamera(30, 16 / 9, .05, 100); camera.position.set(0, 1.5, 7.2); camera.lookAt(0, .7, -.6); camera.updateMatrixWorld(); W.scene.updateMatrixWorld(true);
    // where the brass is on the stage, as fractions of its width and height (case 3 reads it)
    const boxOf = o => { const b = new THREE.Box3().setFromObject(o), q = []; for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) q.push(project(new THREE.Vector3(x, y, z), camera)); return [Math.min(...q.map(p => p[0])) / 1920, Math.min(...q.map(p => p[1])) / 1080, Math.max(...q.map(p => p[0])) / 1920, Math.max(...q.map(p => p[1])) / 1080]; };
    window.__brass = W.brass.map(boxOf); window.__glass = W.glass ? boxOf(W.glass) : null;
    pin(tx(1, 1), { side: 't', at: .4, len: 70, pos: () => project(new THREE.Vector3(-1.6, .64, -.6), camera) }); pin(tx(1, 2), { side: 't', at: .6, len: 70, pos: () => project(new THREE.Vector3(.95, .54, -.65), camera) });
    return { camera, update(t) { W.brass[1].rotation.y = t * .2; } }; } }],
  furniture({ tx }) { return { progress: { at: 0, plate: true, parts: [{ t: 0, label: tx(1, 3) }] }, headlines: [{ text: tx(1, 0), at: .2, out: 9.6, x: 150, y: 96, w: 1500, size: 96, accent: tx(1, 4) }] }; } };
boot(EP);
`;
// The smallest film: no scanned surface, so it needs no texture file (a project whose assets hold fonts only).
const PLAIN = String.raw`// Written by proof/theme.cjs. A black wall, a brass ball, one light.
import { boot } from '@engine/page/engine.js';
import { THREE, World, mesh, box, gSphere, group } from '@engine/world/world.js';
const EP = { id: 'plain',
  async world(ctx) { const W = new World(ctx), set = group(); box(6, 3, .2, 'black', [0, 1.5, -2], null, set, 0); mesh(gSphere(.3, 32), 'brass', [0, .6, 0], null, set); W.prop('set', set, true);
    const l = new THREE.SpotLight(0xffffff, 20, 0, .5, .5, 2); l.position.set(1, 2.2, 2); l.target.position.set(0, .6, 0); W.scene.add(l); W.scene.add(l.target); W.light('lamp', l, { radius: .04 }); W.seal(); return W; },
  shots: [{ id: 'plain', from: 'start', build() { const camera = new THREE.PerspectiveCamera(30, 16 / 9, .05, 100); camera.position.set(0, 1, 5); camera.lookAt(0, .6, 0); camera.updateMatrixWorld(); return { camera, update() { } }; } }] };
boot(EP);
`;
const ODD_FONT = 'Sato shi (700) é.woff2';      // a font file's name with spaces, brackets and an accent, in a folder with a space and an accent
function makeFilm() {
  const put = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== text) fs.writeFileSync(f, text); return f; };
  const assets = path.relative(FILM, path.join(SER, 'assets')).split(path.sep).join('/');
  const time = JSON.stringify({ episode: 'bench', lang: 'en', head: 0, total: 10, fps: 30, frames: 300, lines: [{ id: 's01a', part: 's01', start: .5, end: 9.5, text: 'Brass and steel on the bench.', words: [{ w: 'Brass', s: .6, e: .9 }] }] });
  const script = JSON.stringify({ sections: [{ n: 1, texto: ['Brass and steel on the bench', 'Brass', 'Steel', 'Guide 1.1', 'Brass'] }] });
  put(path.join(FILM, 'episodes', 'bench_glass', 'flag.js'), 'window.__benchGlass = true;\n');
  put(path.join(FILM, 'episodes', 'empty', 'episode.js'), "import { boot } from '@engine/page/engine.js';\nboot({ id: 'empty', async world() { throw new Error('the world of an episode without shots was built'); }, shots: [] });\n"); put(path.join(FILM, 'episodes', 'empty', 'en', 'time.json'), time); put(path.join(FILM, 'episodes', 'empty', 'en', 'script.json'), script);
  for (const ep of ['bench', 'bench_own', 'bench_bad', 'bench_glass', 'plain']) { put(path.join(FILM, 'episodes', ep, 'episode.js'), ep === 'bench' ? EPISODE : ep === 'plain' ? PLAIN : (ep === 'bench_glass' ? "import './flag.js';\n" : '') + "import '../bench/episode.js';\n"); put(path.join(FILM, 'episodes', ep, 'en', 'time.json'), time); put(path.join(FILM, 'episodes', ep, 'en', 'script.json'), script); }
  // an episode's own theme.json: page-tier keys are laid over the project's theme; anything else is not its to set
  put(path.join(FILM, 'episodes', 'bench_own', 'theme.json'), JSON.stringify({ palette: { label_read: '#ccddee' }, type: { read: { pin: 52 } } }));
  put(path.join(FILM, 'episodes', 'bench_bad', 'theme.json'), JSON.stringify({ materials: { brass: { tint: [1, .5, .5] } } }));
  // assets of the film's own (copies of the series' files, which are only read):
  //   own_assets    the seven fonts in "fonts ñ", Satoshi 700 under an odd name, and the two textures the bench needs
  //   bare_assets   the fonts where the default theme looks for them, and no tex folder
  const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); if (!fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(from).size) fs.copyFileSync(from, to); };
  const SA = path.join(SER, 'assets'), fonts = readJSON(path.join(ENGINE, 'themes', 'ania.json')).type.fonts, odd = f => f.family === 'Satoshi' && f.weight === 700;
  for (const f of fonts) { copy(path.join(SA, f.file), path.join(FILM, 'own_assets', 'fonts ñ', odd(f) ? ODD_FONT : path.basename(f.file))); copy(path.join(SA, f.file), path.join(FILM, 'bare_assets', f.file)); }
  for (const t of ['concrete_floor_worn_001_diff.jpg', 'concrete_floor_worn_001_rough.jpg']) copy(path.join(SA, 'tex', t), path.join(FILM, 'own_assets', 'tex', t));
  const fontsAs = name => ({ type: { fonts: fonts.map(f => ({ family: f.family, weight: f.weight, file: 'fonts ñ/' + (odd(f) ? name : path.basename(f.file)) })) } });
  put(path.join(FILM, 'odd_fonts.theme.json'), JSON.stringify(fontsAs(ODD_FONT))); put(path.join(FILM, 'no_font.theme.json'), JSON.stringify(fontsAs('not there.woff2')));
  const own = (name, o) => put(path.join(FILM, name + '.project.json'), JSON.stringify({ _: 'Written by proof/theme.cjs: the bench film with assets of its own.', work: 'work_' + name, ...o }, null, 1));
  return { odd_fonts: own('odd_fonts', { assets: 'own_assets', theme: 'odd_fonts.theme.json' }), no_font: own('no_font', { assets: 'own_assets', theme: 'no_font.theme.json' }), no_tex: own('no_tex', { assets: 'bare_assets' }),
    project: put(path.join(FILM, 'project.json'), JSON.stringify({ _: 'Written by proof/theme.cjs: a new project (no "legacy").', work: 'work', assets }, null, 1)),
    legacy: put(path.join(FILM, 'legacy.project.json'), JSON.stringify({ _: 'The same film declared legacy, to show what a legacy project keeps.', work: 'work_legacy', assets, legacy: { 'no_such_folder': 'page' } }, null, 1)) }; }

// ---------------------------------------------------------------- 1 DEFAULT
async function case1() {
  const P = project({ project: PJ }), B = path.join(W, 'before'), runs = fs.existsSync(W) ? fs.readdirSync(W).filter(d => /^before(_\d+)?$/.test(d) && FILMS.every(([e, l]) => fs.existsSync(path.join(W, d, e + '_' + l, 'frames.json')))).sort() : [];
  if (!runs.includes('before')) return check('1 default theme: the reference frames', false, 'none in ' + B + ': make them with  node proof/theme.cjs --before  (three times or more; each run draws the 120 frames with the engine as it was before the themes, kept in ' + path.join(H, 'theme_before') + ')');
  check('1 default theme: a project that names no theme gets themes/ania.json', P.theme().name === 'ania' && P.themeFiles.length === 1 && !CFG.theme, 'theme ' + P.theme().name + ' from ' + P.themeFiles.map(f => path.basename(f)).join(', '));
  let total = 0, first = 0, unsure = 0, within = 0; const kinds = {}, left = [], notes = [], br = await chrome();
  try { for (const [ep, lang] of FILMS) { const key = ep + '_' + lang, refs = runs.map(d => readJSON(path.join(W, d, key, 'frames.json'))), ref = refs[0], frames = framesOf(P, ep, lang), pending = new Set(frames); total += frames.length;
      const known = f => new Set(refs.filter(r => r.frames[f]).map(r => r.frames[f].sha)); unsure += frames.filter(f => known(f).size > 1).length;      // a frame the old engine itself drew in more than one way
      if (frames.some(f => !ref.frames[f])) { check('1 default theme: ' + key, false, 'the reference frames are not the frames of this list'); continue; }
      for (const f of frames) for (const k of ref.frames[f].kinds) kinds[k] = (kinds[k] || 0) + 1;
      // A frame is equal when its PNG is byte for byte one of the old engine's runs of that frame.
      // A frame the old engine drew differently in every one of its runs cannot be met that way: it passes when it is as close
      // to an old run as the old runs are to each other (no pixel further apart than their largest difference, and no more than
      // twice as many pixels as the two old runs furthest apart), and is counted apart.
      // A film with a frame that is neither is captured again, up to three times in all.
      const png = (d, f) => path.join(d, key, 'f_' + String(f).padStart(5, '0') + '.png'), olds = runs.map(d => path.join(W, d)), spreads = {}, nearest = {};
      const spread = async f => { if (!spreads[f]) { let s = { pixels: 0, max: 0 }; for (let i = 0; i < olds.length; i++) for (let j = i + 1; j < olds.length; j++) { const d = await pixelDiff(br, png(olds[i], f), png(olds[j], f)); if (d && d.pixels > s.pixels) s = d; } spreads[f] = s; } return spreads[f]; };
      for (let attempt = 1; attempt <= 3 && pending.size; attempt++) { const dir = path.join(W, 'after' + (attempt > 1 ? '_' + attempt : '')), r = await capture(P, ep, lang, frames, path.join(dir, key));
        for (const f of [...pending]) { if (known(f).has(r.frames[f].sha)) { pending.delete(f); if (attempt === 1) first++; continue; }
          let best = null; for (const o of olds) { const d = await pixelDiff(br, png(o, f), png(dir, f)); if (d && (!best || d.pixels < best.pixels)) best = d; }
          if (best && (!nearest[f] || best.pixels < nearest[f].pixels)) nearest[f] = best;
          const s = known(f).size === refs.length ? await spread(f) : null, ok = s && best && best.max <= s.max && best.pixels <= 2 * s.pixels;
          notes.push(key + ' frame ' + f + ' run ' + attempt + ': ' + (best ? best.pixels + ' pixels by ' + best.max + ' level from the nearest old run' : 'another size') + (s ? '; the old engine drew it ' + refs.length + ' ways in ' + refs.length + ' runs, up to ' + s.pixels + ' pixels by ' + s.max + ' level apart' : '; the old engine drew it ' + known(f).size + ' ways in ' + refs.length + ' runs'));
          if (ok) { within++; pending.delete(f); } } }
      for (const f of pending) left.push(key + ' ' + f); }
  } finally { await br.close(); }
  result.default_frames = { frames: total, byte_for_byte_equal: total - left.length - within, equal_on_first_run: first, unrepeatable_in_the_old_engine_and_within_its_spread: within, not_equal: left.length, reference_runs: runs.length, frames_the_old_engine_drew_more_than_one_way: unsure, with: { headline: kinds.headline, list: kinds.list, pin: kinds.pin, progress: kinds.progress, title: kinds.title, chapter: kinds.chapter, ring: kinds.ring, pause_card: kinds.big }, notes };
  check('1 default theme: frames of three series films are pixel for pixel the frames from before the themes', left.length === 0 && total >= 90,
    (total - left.length - within) + ' of ' + total + ' frames byte for byte equal to a run of the old engine (' + first + ' on the first run; ' + runs.length + ' reference runs, which differ among themselves in ' + unsure + ' frames)' + (within ? '; ' + within + ' more are frames the old engine never drew twice the same, and differ from it by no more than it differs from itself' : '') + '; films ' + FILMS.map(f => f.join(' ')).join(', ') + (notes.length ? '; ' + notes.join('; ') : '') + (left.length ? '; NOT equal: ' + left.join(', ') : ''));
  check('1 default theme: the frames include headlines, lists, pins and the progress line', ['headline', 'list', 'pin', 'progress'].every(k => kinds[k] > 0), 'frames with a headline ' + kinds.headline + ', a list ' + kinds.list + ', pins ' + kinds.pin + ', the progress line ' + kinds.progress + ', a title card ' + kinds.title + ', a chapter card ' + kinds.chapter + ', a ring ' + kinds.ring + ', the pause card ' + kinds.big);
  // Can this comparison fail? The first frames of the Spanish film once more, under a theme one step away from the default:
  // once the ink one level darker (the page's style), once a hair more grain (the grade). None may be a frame of the old engine.
  { const [ep, lang] = FILMS[1], key = ep + '_' + lang, refs = runs.map(d => readJSON(path.join(W, d, key, 'frames.json'))), frames = framesOf(P, ep, lang).slice(0, 6);
    for (const [what, body, typed] of [['the ink one level darker (palette.ink #fefefe)', { palette: { ink: '#fefefe' } }, true], ['a hair more grain (grade.grain 0.21 for 0.2)', { grade: { grain: .21 } }, false]]) {
      const Pm = project({ project: PJ, theme: writeJSON(path.join(W, 'mutant', 'theme.json'), { name: 'mutant', ...body }) }), r = await capture(Pm, ep, lang, frames, path.join(W, 'mutant', key));
      const judged = frames.filter(f => !typed || refs[0].frames[f].kinds.length), same = judged.filter(f => refs.some(x => x.frames[f] && x.frames[f].sha === r.frames[f].sha));
      check('1 default theme: the comparison can fail, ' + what, judged.length >= 4 && same.length === 0, 'the first ' + frames.length + ' frames of ' + ep + ' ' + lang + ' under that theme: ' + (judged.length - same.length) + ' of the ' + judged.length + (typed ? ' with type on them' : '') + ' are no frame of the old engine' + (same.length ? '; EQUAL all the same: ' + same.join(', ') : '')); } }
  // the path tracer's side: whole films exported again, against the series' own export
  const lib = f => fs.readFileSync(f).toString().split('\r\n').join('\n').split(MARK)[0];
  check('1 default theme: render.py is the series\' text above the hashed line', lib(path.join(ENGINE, 'cycles', 'render.py')) === lib(path.join(SER, 'cycles', 'render.py')), 'library text hash ' + crypto.createHash('sha1').update(lib(path.join(ENGINE, 'cycles', 'render.py'))).digest('hex').slice(0, 12) + ' (the theme\'s part of render.py is below the line)');
  for (const [ep, lang] of [['e13_3.2', 'en'], ['e02_1.2', 'es']]) { const r = exportCy(PJ, ep, lang, path.join(W, 'export_default'));
    if (!check('1 default theme: ' + ep + ' ' + lang + ' exports', r.code === 0 && r.json, r.json ? r.json.frames + ' frames of ' + r.json.shots + ' shots, theme ' + r.json.theme + ', ' + r.json.tinted_meshes + ' tinted meshes, ' + r.json.coloured_lights + ' coloured lights' : r.err.slice(-300))) continue;
    const a = readShots(r.cy), b = readShots(serCy(ep, lang)); let n = 0, eq = 0; for (const id of Object.keys(b)) b[id].hash.forEach((h, i) => { n++; if (a[id] && a[id].hash[i] === h) eq++; });
    const sa = readJSON(path.join(r.cy, 'set.json')), sb = readJSON(path.join(serCy(ep, lang), 'set.json')), parts = Object.keys(sb).filter(k => JSON.stringify(sa[k]) === JSON.stringify(sb[k]));
    result['default_hashes ' + ep + ' ' + lang] = eq + ' of ' + n;
    check('1 default theme: ' + ep + ' ' + lang + ' every frame hash is the series\'', eq === n && Object.keys(a).length === Object.keys(b).length && parts.length === Object.keys(sb).length, eq + ' of ' + n + ' frame hashes equal in ' + Object.keys(b).length + ' shots; set.json parts equal: ' + parts.join(' ')); }
  fs.rmSync(path.join(W, 'export_default'), { recursive: true, force: true });      // two whole films' slots are about 3 GB: compared, not kept
}

// ---------------------------------------------------------------- 2 SECOND THEME
// what the page says about its look at this moment (computed styles and where things are), and the picture under the type
const PROBE = () => { const on = d => d.style.display !== 'none' && +d.style.opacity > .99 && getComputedStyle(d).visibility === 'visible', all = s => [...document.querySelectorAll('#type>' + s)].filter(on), box = e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
  const key = all('.keyline:not(.item)')[0], mark = all('.box.mark')[0], pin = all('.pin:not(.word)')[0], out = { acc: getComputedStyle(document.getElementById('type')).getPropertyValue('--acc').trim() };
  if (key) { const r = key.getBoundingClientRect(); out.bar = { at: [r.left + 2.5, r.top + r.height / 2], colour: getComputedStyle(key, '::before').backgroundColor }; }
  if (mark) out.mark = { colour: getComputedStyle(mark).color, rect: box(mark.lastElementChild) };      /* the small label in the corner for as long as the case runs */
  if (pin) out.pin = { size: getComputedStyle(pin).fontSize, rect: box(pin.lastElementChild) };
  // the picture alone (the canvas, without the type): how much colour it has, and whether its dark greys lean cool
  const c = document.getElementById('c'), k = document.createElement('canvas'); k.width = 480; k.height = 270; const g = k.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, 480, 270); const d = g.getImageData(0, 0, 480, 270).data; let ch = 0, cool = 0, nd = 0;
  for (let i = 0; i < d.length; i += 4) { ch += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); const y = .2126 * d[i] + .7152 * d[i + 1] + .0722 * d[i + 2]; if (y > 12 && y < 110) { cool += d[i + 2] - d[i]; nd++; } }
  out.picture = { chroma: ch / (d.length / 4), cool_dark: nd ? cool / nd : 0 }; return out; };
async function look(P, ep, lang, frames, dir) { fs.mkdirSync(dir, { recursive: true }); await bundle(P, ep); const srv = await serve(P, ep), br = await chrome(), out = {};
  try { const p = await open(br, srv.address().port, { pr: 2, lang }); for (let k = 0; k < 3; k++) await p.evaluate(t => window.__seek(t), frames[0] / 30);
    for (const f of frames) { await p.evaluate(t => window.__seek(t), f / 30); await p.evaluate(SETTLE); const file = path.join(dir, 'f_' + String(f).padStart(5, '0') + '.png'); await p.screenshot({ path: file, type: 'png' }); out[f] = { file, ...(await p.evaluate(PROBE)) }; }
  } finally { await br.close(); srv.close(); } return out; }
const rgbOf = s => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);

async function case2() {
  const film = makeFilm(), TD = path.join(W, 'taller'), PT = derive(TD, { theme: 'taller' }), P0 = project({ project: PJ }), P1 = project({ project: PT }), ep = 'e13_3.2', lang = 'en', A = P0.theme(ep), T = P1.theme(ep);
  check('2 second theme: a copy of the project file that names it gets themes/taller.json laid over the default', T.name === 'taller' && P1.themeFiles.map(f => path.basename(f)).join() === 'ania.json,taller.json' && JSON.stringify(T.type.fonts) === JSON.stringify(A.type.fonts) && JSON.stringify(T.type.floors) === JSON.stringify(A.type.floors) && JSON.stringify(T.materials) === JSON.stringify(A.materials) && JSON.stringify(T.lights) === '{}',
    'theme ' + T.name + ' from ' + P1.themeFiles.map(f => path.basename(f)).join(' + ') + '; the same ' + T.type.fonts.length + ' font files and the same floors ' + JSON.stringify(T.type.floors) + '; no tier 2 key');
  // the opt-in keys of 26 Dec: the default theme holds each one's default, a theme can set it, a wrong value is refused
  { const NK = path.join(W, 'newkeys'); writeJSON(path.join(NK, 'theme.json'), { name: 'newkeys', type: { case: 'keep' }, furniture: { progress: { zone_w: 700 } }, grade: { preview_materials: 'tracer' } });
    const PN = derive(NK, { theme: 'theme.json' }), N = project({ project: PN }).theme(ep);
    check('2 second theme: type.case (upper), furniture.progress.zone_w (900) and grade.preview_materials (page) are in the default theme, and a theme can set each', A.type.case === 'upper' && A.furniture.progress.zone_w === 900 && A.grade.preview_materials === 'page' && N.type.case === 'keep' && N.furniture.progress.zone_w === 700 && N.grade.preview_materials === 'tracer', [A.type.case, A.furniture.progress.zone_w, A.grade.preview_materials, N.type.case, N.furniture.progress.zone_w, N.grade.preview_materials]);
    writeJSON(path.join(NK, 'bad.json'), { name: 'bad', type: { case: 3 } }); let refused = '';
    try { project({ project: derive(path.join(W, 'newkeys_bad'), { theme: path.join(NK, 'bad.json') }) }).theme(ep); } catch (e) { refused = e.message; }
    check('2 second theme: type.case must be text', /type\.case must be text/.test(refused), refused.slice(0, 200)); }
  // the accent: its contrast on the dark picture and its distance from brass, in figures
  const acc = T.palette.accent, brass = '#c9a25a', cA = contrast(acc, T.palette.contrast.against), cB = contrast(acc, T.palette.band), c0 = contrast(acc, '#000000'), dh = Math.min(Math.abs(hue(acc) - hue(brass)), 360 - Math.abs(hue(acc) - hue(brass)));
  const ceiling = (lum(acc) + .05) / 7 - .05, grey = Math.floor(255 * (ceiling <= .0031308 ? ceiling * 12.92 : 1.055 * Math.pow(ceiling, 1 / 2.4) - .055));
  result.taller_accent = { colour: acc, contrast_on_its_dark_picture: +cA.toFixed(2), against: T.palette.contrast.against, contrast_on_the_band: +cB.toFixed(2), contrast_on_black: +c0.toFixed(2), seven_to_one_holds_up_to_grey: grey, hue: Math.round(hue(acc)), hue_of_brass: Math.round(hue(brass)), hue_apart: Math.round(dh), saturation: T.grade.saturation };
  check('2 second theme: the accent has at least 7 to 1 contrast on the dark picture and is far from brass', cA >= 7 && cB >= 7 && dh >= 90 && hue(acc) >= 165 && hue(acc) <= 195 && T.grade.saturation >= .55 && T.grade.saturation <= .65,
    acc + ': ' + cA.toFixed(2) + ' to 1 on ' + T.palette.contrast.against + ', ' + cB.toFixed(2) + ' on the band ' + T.palette.band + ', ' + c0.toFixed(2) + ' on black; 7 to 1 holds on any grey up to ' + grey + ' of 255; hue ' + hue(acc).toFixed(0) + ' degrees against brass at ' + hue(brass).toFixed(0) + ' (' + dh.toFixed(0) + ' apart); saturation ' + T.grade.saturation + '. The default accent ' + A.palette.accent + ' has ' + contrast(A.palette.accent, A.palette.contrast.against).toFixed(2) + ' on ' + A.palette.contrast.against);
  // the drawn frame, under both themes
  // Episode 3.2, frame 3255: a key line with its accent bar, and six pins; frame 5010: a ring on brass beside steel.
  // The label grey is read on episode 1.5 (frame 11213, the mark): episode 3.2 carries a style of its own that makes every
  // label white ("color: white !important"), so no palette grey reaches its labels; and episode 1.5 sets its own saturation,
  // so the grade is read on 3.2.
  const FR = [3255, 5010], MF = 11213, a = await look(P0, ep, lang, FR, path.join(W, 'look', 'ania')), t = await look(P1, ep, lang, FR, path.join(TD, 'look'));
  const mx = (await look(P0, 'e06_1.5', 'en', [MF], path.join(W, 'look', 'ania_1.5')))[MF], my = (await look(P1, 'e06_1.5', 'en', [MF], path.join(TD, 'look_1.5')))[MF], br = await chrome();
  try { const f = 3255, x = a[f], y = t[f]; if (!x.bar || !x.pin || !y.bar || !y.pin || !mx.mark || !my.mark) throw new Error('the frames no longer show a key line and a pin (3.2, frame 3255) and the mark (1.5, frame ' + MF + ') at full strength');
    const bx = (await readPixels(br, x.file, [{ at: x.bar.at }]))[0], by = (await readPixels(br, y.file, [{ at: y.bar.at }]))[0], near = (c, h) => Math.max(...c.map((v, i) => Math.abs(v - hex3(h)[i])));
    check('2 second theme: the accent changes in the drawn frame', x.acc === A.palette.accent && y.acc === acc && near(bx, A.palette.accent) <= 3 && near(by, acc) <= 3, '--acc ' + x.acc + ' -> ' + y.acc + '; the pixel on a key line\'s accent bar rgb(' + bx + ') -> rgb(' + by + ') (the themes\' accents are rgb(' + hex3(A.palette.accent) + ') and rgb(' + hex3(acc) + '))');
    const gx = rgbOf(mx.mark.colour), gy = rgbOf(my.mark.colour), nx = (await readPixels(br, mx.file, [{ rect: mx.mark.rect, near: gx }]))[0], ny = (await readPixels(br, my.file, [{ rect: my.mark.rect, near: gy }]))[0], nxy = (await readPixels(br, mx.file, [{ rect: mx.mark.rect, near: gy }]))[0];
    check('2 second theme: a label grey changes in the drawn frame', gx.join() === hex3(A.palette.mark_read).join() && gy.join() === hex3(T.palette.mark_read).join() && gy[2] - gy[0] >= 8 && nx <= 4 && ny <= 4 && nxy > 4, 'the mark\'s colour on episode 1.5: ' + mx.mark.colour + ' -> ' + my.mark.colour + ' (palette.mark_read: neutral -> cool); a pixel of that colour is drawn in its letters under each theme (within ' + nx + ' and ' + ny + ' levels), and the cool one is not in the default frame (the nearest is ' + nxy + ' levels away)');
    const p0 = x.pin, p1 = y.pin;
    check('2 second theme: a font size changes in the drawn frame', p0.size === A.type.read.pin + 'px' && p1.size === T.type.read.pin + 'px' && T.type.read.pin !== A.type.read.pin && p1.rect[3] > p0.rect[3] && p1.rect[2] > p0.rect[2], 'a pin\'s label ' + p0.size + ' -> ' + p1.size + ', its drawn box ' + p0.rect[2].toFixed(1) + ' x ' + p0.rect[3].toFixed(1) + ' px -> ' + p1.rect[2].toFixed(1) + ' x ' + p1.rect[3].toFixed(1) + ' px');
    const g0 = FR.map(f => a[f].picture), g1 = FR.map(f => t[f].picture);
    result.taller_grade = { chroma_default: g0.map(g => +g.chroma.toFixed(2)), chroma_taller: g1.map(g => +g.chroma.toFixed(2)), cool_dark_default: g0.map(g => +g.cool_dark.toFixed(2)), cool_dark_taller: g1.map(g => +g.cool_dark.toFixed(2)) };
    check('2 second theme: the grade changes in the drawn frame', g0.every(g => g.chroma < .5 && Math.abs(g.cool_dark) < .5) && g1.every(g => g.chroma > 1 && g.cool_dark > 1), 'the picture under the type, frames ' + FR.join(' and ') + ': mean colour (largest less smallest channel) ' + g0.map(g => g.chroma.toFixed(2)).join(', ') + ' -> ' + g1.map(g => g.chroma.toFixed(2)).join(', ') + ' levels (saturation 0 -> ' + T.grade.saturation + '); dark greys, blue over red ' + g0.map(g => g.cool_dark.toFixed(2)).join(', ') + ' -> ' + g1.map(g => g.cool_dark.toFixed(2)).join(', ') + ' levels (the cool shadow tint)');
    result.themed_frames = FR.map(f => t[f].file);
  } finally { await br.close(); }
  // the exported frame hashes: equal under the page-tier theme, and moved exactly where a tier 2 key reaches
  const MAX = 12, EX = path.join(W, 'export_tiers'), ref = exportCy(PJ, ep, lang, path.join(EX, 'ania'), ['--max=' + MAX]), tal = exportCy(PT, ep, lang, path.join(EX, 'taller'), ['--max=' + MAX]);
  if (check('2 second theme: the film exports under both themes', ref.code === 0 && tal.code === 0, (ref.json ? ref.json.frames + ' frames (the first ' + MAX + ' of each of ' + ref.json.shots + ' shots)' : ref.err.slice(-200)) + (tal.code ? ' ' + tal.err.slice(-200) : ''))) {
    const R = readShots(ref.cy), S = readJSON(path.join(ref.cy, 'set.json')), ids = Object.keys(R);
    // how many hashes of an export differ from the default's, and how many frames break the rule `pred` (true: must differ)
    const count = (X, pred) => { let n = 0, bad = 0, moved = 0; for (const id of ids) R[id].hash.forEach((h, k) => { n++; const m = !X[id] || X[id].hash[k] !== h; if (m) moved++; if (pred && m !== pred(id, k)) bad++; }); return { n, moved, bad }; };
    const ser = readShots(serCy(ep, lang)), c0 = ids.reduce((n, id) => n + R[id].hash.filter((h, k) => h !== ser[id].hash[k]).length, 0), cT = count(readShots(tal.cy));
    check('2 second theme: a page-tier theme moves no frame hash', c0 === 0 && cT.moved === 0, cT.n + ' frames: ' + c0 + ' differ from the series\' own export under the default theme, ' + cT.moved + ' differ under taller');
    // which frames show a material and which are lit by a light: from the slots the export wrote (20 numbers a slot; number 16 is a mesh's fade or a light's intensity)
    const nL = S.lights.length, slot0 = []; let s = 1 + nL; for (const d of S.defs) { slot0.push(s); s += Math.max(1, d.n); }
    const bins = Object.fromEntries(ids.map(id => [id, new Float32Array(new Uint8Array(fs.readFileSync(path.join(ref.cy, 'shots', id + '.bin'))).buffer)])), val = (id, k, sl) => bins[id][(k * R[id].slots + sl) * 20 + 16];
    const shows = m => (id, k) => S.defs.some((d, j) => d.mat.m === m && Array.from({ length: Math.max(1, d.n) }, (_, i) => val(id, k, slot0[j] + i)).some(v => v > .002)), lit = l => (id, k) => val(id, k, 1 + S.lights.findIndex(x => x.id === l)) > 0;
    const all = ids.reduce((n, id) => n + R[id].hash.length, 0), frames = pred => ids.reduce((n, id) => n + R[id].hash.filter((_, k) => pred(id, k)).length, 0);
    // the material to tint: one that some of these frames show and some do not, if the film has one (else brass)
    const cyName = m => (m === 'ink' ? 'inkblack' : m), mats = Object.keys(A.materials).map(m => [m, frames(shows(cyName(m)))]), mixed = mats.filter(([, n]) => n > 0 && n < all).sort((x, y) => Math.abs(x[1] - all / 2) - Math.abs(y[1] - all / 2))[0] || ['brass', frames(shows('brass'))];
    const T2 = path.join(W, 'tier2'), run = (name, theme, pred) => { writeJSON(path.join(T2, name, 'theme.json'), { name, extends: 'taller', ...theme }); const r = exportCy(derive(path.join(T2, name), { theme: 'theme.json' }), ep, lang, path.join(EX, name), ['--max=' + MAX]); return r.code === 0 ? { ...count(readShots(r.cy), pred), json: r.json, set: readJSON(path.join(r.cy, 'set.json')) } : { err: r.err.slice(-300) }; };
    const m = run('tint', { materials: { [mixed[0]]: { tint: [1, .62, .42], rough: .05 } } }, shows(cyName(mixed[0])));
    check('2 second theme: a material tint moves the hash of exactly the frames that show the material', !m.err && m.moved === mixed[1] && m.bad === 0 && m.moved > 0 && m.json.tinted_meshes > 0 && m.set.defs.some(d => d.mat.tint && d.mat.rshift),
      m.err || 'materials.' + mixed[0] + ' tinted: ' + m.moved + ' of ' + m.n + ' frame hashes moved, and ' + mixed[1] + ' frames show ' + mixed[0] + ' (' + m.bad + ' frames against that rule); ' + m.json.tinted_meshes + ' meshes carry the tint in set.json');
    const hasLamp = S.lights.some(x => x.id === 'lamp'), l = run('lamp', { lights: { lamp: { rgb: [1, .78, .55] } } }, lit('lamp')), nLit = frames(lit('lamp'));
    check('2 second theme: a light colour moves the hash of exactly the frames the light is on in', hasLamp && !l.err && l.moved === nLit && l.bad === 0 && l.moved > 0 && l.json.coloured_lights === 1 && JSON.stringify(l.set.lights.find(x => x.id === 'lamp').rgb) === '[1,0.78,0.55]' && l.set.lights.filter(x => x.rgb).length === 1,
      l.err || 'lights.lamp coloured: ' + l.moved + ' of ' + l.n + ' frame hashes moved, and the lamp is on in ' + nLit + ' frames (' + l.bad + ' against that rule); the lamp alone carries rgb in set.json');
    result.tier2 = { frames: cT.n, moved_by_taller: cT.moved, tinted: mixed[0], moved_by_tint: m.moved, frames_showing_it: mixed[1], moved_by_lamp_colour: l.moved, frames_lamp_on: nLit }; }
  fs.rmSync(EX, { recursive: true, force: true });      // the four exports are compared, not kept
  // themes that must not pass
  const B = path.join(W, 'bad'), bad = (name, body) => writeJSON(path.join(B, name + '.json'), body), tryTheme = f => outcome(() => project({ project: PJ, theme: f }));
  const badText = (name, text) => { const f = path.join(B, name + '.json'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  bad('loop_a', { extends: 'loop_b.json' });
  const tests = [
    ['an unknown key', tryTheme(bad('unknown', { palette: { acent: '#ffffff' } })), 'error', /unknown key palette\.acent/],
    ['an unknown group', tryTheme(bad('group', { colours: {} })), 'error', /unknown group colours/],
    ['a colour that is not #rrggbb', tryTheme(bad('colour', { palette: { accent: 'teal' } })), 'error', /must be a colour written #rrggbb/],
    ['a number given as text', tryTheme(bad('number', { grade: { saturation: '0.6' } })), 'error', /grade\.saturation must be a number/],
    ['a split tint without its strength', tryTheme(bad('split', { grade: { split: { shadows: '#5a7896', highlights: '#ffffff' } } })), 'error', /grade\.split is null or/],
    ['a material the library does not have', tryTheme(bad('material', { materials: { marble: { tint: [1, 1, 1] } } })), 'error', /no library material marble/],
    ['a light colour with two numbers', tryTheme(bad('light', { lights: { lamp: { rgb: [1, .8] } } })), 'error', /lights\.lamp is/],
    ['a font file outside the assets', tryTheme(bad('font', { type: { fonts: [{ family: 'X', weight: 400, file: '../x.woff2' }] } })), 'error', /type\.fonts is a list/],
    ['a theme that extends itself', tryTheme(bad('loop_b', { extends: 'loop_a.json' })), 'error', /extends itself/],
    ['a theme that is not there', tryTheme('no_such_theme'), 'error', /no theme "no_such_theme"/],
    ['an accent too dark for its own contrast rule', tryTheme(bad('dark', { palette: { accent: '#3f6f6c' } })), 'refused', /to 1 contrast against/],
    ['an episode theme.json that sets a material', outcome(() => project({ project: film.project }).theme('bench_bad')), 'error', /may set only the page tier/],
    ['a key every object has (toString)', tryTheme(bad('inherited', { palette: { toString: '#ffffff' } })), 'error', /unknown key palette\.toString/],
    ['a material named constructor', tryTheme(bad('inherited_material', { materials: { constructor: { tint: [1, .5, .5] } } })), 'error', /no library material constructor/],
    ['a theme file cut short', tryTheme(badText('cut', '{"palette": {"accent": "#6fd')), 'error', /cut\.json cannot be read/],
    ['an empty theme file', tryTheme(badText('empty', '')), 'error', /empty\.json cannot be read/],
    ['a theme file that holds a list', tryTheme(badText('list', '[]')), 'error', /list\.json must hold one JSON object/],
    ['a theme file that holds a number', tryTheme(badText('five', '5')), 'error', /five\.json must hold one JSON object/],
    ['a font family with a quote in it', tryTheme(bad('family', { type: { fonts: [{ family: "X'}body{display:none", weight: 400, file: 'fonts/x.woff2' }] } })), 'error', /type\.fonts is a list/],
  ];
  const wrong = tests.filter(([, r, kind, re]) => r.kind !== kind || !re.test(r.why));
  // and themes that must pass: a file in a folder with spaces and accents, a file that starts with a byte order mark
  const inkOf = f => { try { return project({ project: PJ, theme: f }).theme().palette.ink; } catch (e) { return String(e.message).slice(0, 160); } };
  const fine = [['in a folder with spaces and accents', inkOf(bad('mío tema ñ/tema é', { palette: { ink: '#fefefe' } }))], ['starting with a byte order mark', inkOf(badText('bom', '\ufeff' + JSON.stringify({ palette: { ink: '#fefefe' } })))]];
  check('2 second theme: a theme file with an odd name or a byte order mark is read', fine.every(([, ink]) => ink === '#fefefe'), fine.map(([n, ink]) => 'a theme file ' + n + ': palette.ink ' + ink).join('; '));
  check('2 second theme: broken themes are stopped', wrong.length === 0, tests.length + ' cases, each stopped with its reason (' + tests.map(([n, r]) => n + ': ' + r.kind).join('; ') + ')' + (wrong.length ? ' WRONG: ' + wrong.map(([n, r]) => n + ' -> ' + r.kind + ' ' + r.why.slice(0, 120)).join(' | ') : ''));
  const tool = exportCy(PJ, ep, lang, path.join(EX, 'never'), ['--theme=' + path.join(B, 'dark.json'), '--max=1']);
  check('2 second theme: a tool given a refused theme is refused (exit 2) before it opens a page', tool.code === 2 && tool.json && /to 1 contrast against/.test(tool.json.refused || '') && !fs.existsSync(path.join(EX, 'never', ep, lang, 'cy', 'set.json')), 'cycles/export.cjs --theme=<the dark accent>: exit ' + tool.code + ', ' + JSON.stringify(tool.json).slice(0, 170));
  // the tool's command line: a wrong option is an error in one line of JSON, never left out in silence (--them=taller would export the default look)
  const cli = (...a) => { const r = spawnSync(process.execPath, [path.join(ENGINE, 'cycles', 'export.cjs'), ...a, '--project=' + PJ, '--out=' + path.join(EX, 'never')], { encoding: 'utf8', cwd: ENGINE }), lines = (r.stdout || '').trim().split('\n'); let json = null; try { json = JSON.parse(lines[lines.length - 1]); } catch (e) { } return { code: r.status, json, lines: lines.length }; };
  const lines = [['an option it does not know (--them=taller)', cli(ep, '--them=taller'), /unknown option --them/], ['an option without its value (--theme)', cli(ep, '--theme'), /--theme needs a value/], ['no episode', cli(), /no episode given/], ['an episode that is not there', cli('e99_none'), /no episode e99_none/], ['a language the film does not have', cli(ep, '--lang=fr'), /no clock for the language fr/], ['--max=0', cli(ep, '--max=0'), /--max is a number of frames/]];
  const off = lines.filter(([, r, re]) => !(r.code === 1 && r.lines === 1 && r.json && re.test(r.json.error || '')));
  check('2 second theme: the export tool stops on a wrong command line', off.length === 0 && !fs.existsSync(path.join(EX, 'never')), lines.length + ' cases, each exit 1 with one line {"error": ...} and nothing written (' + lines.map(([n]) => n).join('; ') + ')' + (off.length ? ' WRONG: ' + off.map(([n, r]) => n + ' -> exit ' + r.code + ' ' + JSON.stringify(r.json).slice(0, 120)).join(' | ') : ''));
  // this proof itself: a second run while this one is at work is told so and writes nothing; an option it does not know is an error
  const self = (...a) => { const r = spawnSync(process.execPath, [__filename, ...a], { encoding: 'utf8' }); return { code: r.status, out: (r.stdout || '').trim() }; };
  const again = self('--only=4'), strays = [[self('--case=4'), /unknown option --case/], [self('--only'), /--only needs a value/], [self('3'), /a stray word: 3/]];
  check('2 second theme: this proof runs once at a time and knows its options', again.code === 3 && /"running":true/.test(again.out) && strays.every(([r, re]) => r.code === 1 && re.test(r.out)), 'a second run beside this one: exit ' + again.code + ' ' + again.out.slice(0, 40) + '...; --case=4, --only without a value and a stray word: exit ' + strays.map(([r]) => r.code).join(', '));
  // a shot the film does not have; a project whose assets hold no tex folder; a theme that colours a light the set does not have
  const noShot = exportCy(film.project, 'bench', 'en', path.join(EX, 'noshot'), ['--shots=bench,nope']);
  check('2 second theme: the export tool stops on a shot the film does not have', noShot.code === 1 && noShot.json && /no path-traced shot nope/.test(noShot.json.error || ''), 'cycles/export.cjs bench --shots=bench,nope: exit ' + noShot.code + ', ' + JSON.stringify(noShot.json).slice(0, 170));
  // (the folder already holds what an export that was stopped half way leaves: a temporary file, and the hashes of a shot whose slots were never written)
  const left = path.join(EX, 'plain', 'plain', 'en', 'cy', 'shots'); fs.mkdirSync(left, { recursive: true }); fs.writeFileSync(path.join(left, 'plain.bin.tmp'), 'half'); fs.writeFileSync(path.join(left, 'plain.json'), '{"id":"plain","n":99,"hash":["stale"]}'); fs.writeFileSync(path.join(left, 'gone.json'), '{}');
  const stranger = exportCy(film.no_tex, 'plain', 'en', path.join(EX, 'plain'), ['--max=1', '--theme=' + writeJSON(path.join(W, 'tier2', 'stranger.json'), { name: 'stranger', lights: { lampp: { rgb: [1, .7, .4] } } })]);
  const after = fs.existsSync(left) ? fs.readdirSync(left).sort().join(' ') : '', pair = after === 'plain.bin plain.json' ? readJSON(path.join(left, 'plain.json')) : null;
  check('2 second theme: what a stopped export left behind is cleared by the next one', pair && pair.n === 1 && pair.hash.length === 1 && pair.hash[0] !== 'stale' && fs.statSync(path.join(left, 'plain.bin')).size === pair.slots * 80, 'shots/ held plain.bin.tmp, a stale plain.json and gone.json; after the export it holds: ' + after + (pair ? ' (1 frame, ' + pair.slots + ' slots, the .bin of that size)' : ''));
  check('2 second theme: a film without a tex folder exports, and a theme light the set does not have is named', stranger.code === 0 && stranger.json && stranger.json.frames === 1 && stranger.json.coloured_lights === 0 && JSON.stringify(stranger.json.theme_lights_not_in_set) === '["lampp"]',
    stranger.code === 0 && stranger.json ? 'the smallest film (assets with fonts only): ' + stranger.json.frames + ' frame of ' + stranger.json.meshes + ' meshes exported; lights the theme colours and the set does not have: ' + JSON.stringify(stranger.json.theme_lights_not_in_set) : 'exit ' + stranger.code + ' ' + stranger.err.slice(-300));
  fs.rmSync(EX, { recursive: true, force: true });
  const F = project({ project: film.project }), own = F.theme('bench_own'), plain = F.theme('bench');
  check('2 second theme: an episode\'s theme.json overrides page-tier keys for that episode only', own.palette.label_read === '#ccddee' && own.type.read.pin === 52 && plain.palette.label_read === '#ececec' && plain.type.read.pin === 44 && plain.project.legacy === false && P0.theme(ep).project.legacy === true,
    'bench_own: label_read ' + own.palette.label_read + ', read pin ' + own.type.read.pin + ' px; bench beside it: ' + plain.palette.label_read + ', ' + plain.type.read.pin + ' px');
}

// ---------------------------------------------------------------- 3 TRACE (Blender, on the GPU)
// reads three EXR frames and says how the second and the third differ from the first, by region of the picture
const CMP = String.raw`import bpy, sys, json
import numpy as np
a = sys.argv[sys.argv.index('--') + 1:]; regions = json.load(open(a[1]))
def load(f):
    im = bpy.data.images.load(f, check_existing=False); w, h = im.size; px = np.empty(w * h * im.channels, np.float32); im.pixels.foreach_get(px); bpy.data.images.remove(im)
    return px.reshape(h, w, -1)[::-1, :, :3].astype(np.float64)                    # the top row first
A, N, T = [load(f) for f in a[2:5]]; H, W = A.shape[:2]; out = {}
def mask(boxes):
    m = np.zeros((H, W), bool)
    for x0, y0, x1, y1 in boxes: m[max(0, int(y0 * H)):int(np.ceil(y1 * H)), max(0, int(x0 * W)):int(np.ceil(x1 * W))] = True
    return m
warm = lambda I, m: float((I[m][:, 0].sum() - I[m][:, 2].sum()) / max(1e-9, I[m].sum()))     # red less blue, as a share of the light
for name, r in regions.items():
    m = mask(r['in']) & ~mask(r.get('out', [])); level = float(A[m].mean())
    out[name] = dict(pixels=int(m.sum()), level=level, noise=float(np.abs(N - A)[m].mean() / level), change=float(np.abs(T - A)[m].mean() / level), warm_before=warm(A, m), warm_after=warm(T, m), warm_noise=warm(N, m) - warm(A, m))
json.dump(out, open(a[0], 'w'))
`;
// Is a Blender at work on this machine. Windows: tasklist; Linux and macOS: pgrep (that branch is untested).
const blenderRunning = () => { if (process.platform === 'win32') return /blender\.exe/i.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq blender.exe', '/NH'], { encoding: 'utf8' }).stdout || '');
  return spawnSync('pgrep', ['-xi', 'blender'], { encoding: 'utf8' }).status === 0; };      // -i: the program is "Blender" on macOS
async function case3() {
  const M = machine(), film = makeFilm(), D = path.join(W, 'trace'), tint = { materials: { brass: { tint: [1, .5, .34] } }, lights: { lamp: { rgb: [1, .68, .4] } } };
  if (blenderRunning()) return check('3 trace: Blender is free', false, 'a Blender process is running: the trace is not started beside it. Run this case again when it has ended.');
  const theme = writeJSON(path.join(D, 'copper.json'), { name: 'copper', ...tint }), plain = exportCy(film.project, 'bench', 'en', path.join(D, 'plain'), ['--max=1']), tinted = exportCy(film.project, 'bench', 'en', path.join(D, 'tinted'), ['--max=1', '--theme=' + theme]);
  if (!check('3 trace: the small set exports plain and tinted', plain.code === 0 && tinted.code === 0, plain.code || tinted.code ? (plain.err + ' ' + tinted.err).slice(-400) : plain.json.meshes + ' meshes; tinted: ' + tinted.json.tinted_meshes + ' tinted meshes, ' + tinted.json.coloured_lights + ' coloured light')) return;
  const h0 = readShots(plain.cy).bench.hash[0], h1 = readShots(tinted.cy).bench.hash[0], st = readJSON(path.join(tinted.cy, 'set.json')), sp = readJSON(path.join(plain.cy, 'set.json'));
  check('3 trace: the tinted frame has another hash and the set carries the two keys', h0 !== h1 && st.defs.filter(d => d.mat.tint).length === 2 && st.defs.filter(d => d.mat.tint).every(d => d.mat.m === 'brass') && st.lights.filter(l => l.rgb).map(l => l.id).join() === 'lamp' && !JSON.stringify(sp.defs).includes('"tint"') && !JSON.stringify(sp.lights).includes('rgb'),
    'frame hash ' + h0 + ' -> ' + h1 + '; set.json: cy.tint on the 2 brass meshes only, rgb on the lamp only; the plain set has neither key');
  // where the brass is on the stage (the film says), and the two sides of the partition
  const P = project({ project: film.project }); await bundle(P, 'bench'); const srv = await serve(P, 'bench'), br = await chrome(); let boxes, glassBox; try { const p = await open(br, srv.address().port, { pr: 1, lang: 'en' }); boxes = await p.evaluate(() => window.__brass); } finally { await br.close(); srv.close(); }
  const grow = b => [b[0] - .01, b[1] - .015, b[2] + .01, b[3] + .015], regions = { brass: { in: boxes }, left_of_the_partition: { in: [[.03, .1, .46, .98]], out: boxes.map(grow) }, right_of_the_partition: { in: [[.54, .1, .97, .98]] } };
  writeJSON(path.join(D, 'regions.json'), regions);
  // three traces, one Blender at a time: plain, plain with more samples (what noise alone changes), tinted
  const trace = (cy, out, samples, scale = 50) => { const t0 = Date.now(), r = spawnSync(M.blender, ['-b', '-P', path.join(ENGINE, 'cycles', 'render.py'), '--', cy, out, 'bench', '--frames=0:0', '--samples=' + samples, '--scale=' + scale, '--device=' + (opt.device || 'OPTIX')], { encoding: 'utf8', maxBuffer: 1 << 28 });
    fs.appendFileSync(path.join(D, 'blender.log'), '\n==== ' + out + '\n' + (r.stdout || '').slice(-3000) + (r.stderr || '').slice(-2000)); const f = path.join(out, 'bench_' + scale, 'f_00000.exr');
    return { ok: r.status === 0 && fs.existsSync(f), f, s: (Date.now() - t0) / 1000, device: ((r.stdout || '').match(/devices (.*)/) || [])[1] || 'the CPU', tail: (r.stdout || '').trim().split('\n').pop() }; };
  for (const d of ['a', 'n', 't']) fs.rmSync(path.join(D, 'exr_' + d), { recursive: true, force: true });
  const a = trace(plain.cy, path.join(D, 'exr_a'), 64), n = trace(plain.cy, path.join(D, 'exr_n'), 96), t = trace(tinted.cy, path.join(D, 'exr_t'), 64);
  if (!check('3 trace: three frames traced with the engine\'s render.py', a.ok && n.ok && t.ok, a.ok && n.ok && t.ok ? 'half size, 64 samples: plain ' + a.s.toFixed(0) + ' s, plain again with 96 samples ' + n.s.toFixed(0) + ' s, tinted ' + t.s.toFixed(0) + ' s; ' + a.device.slice(0, 140) : [a, n, t].map(x => x.tail).join(' | ').slice(-500))) return;
  fs.writeFileSync(path.join(D, 'cmp.py'), CMP); const out = path.join(D, 'cmp.json'); fs.rmSync(out, { force: true });
  const c = spawnSync(M.blender, ['-b', '--factory-startup', '-P', path.join(D, 'cmp.py'), '--', out, path.join(D, 'regions.json'), a.f, n.f, t.f], { encoding: 'utf8' });
  if (!check('3 trace: the frames are compared', fs.existsSync(out), fs.existsSync(out) ? 'by region, on the EXR values' : (c.stderr || c.stdout || '').slice(-300))) return;
  const R = readJSON(out), pc = v => (100 * v).toFixed(2) + ' %', line = k => k.replace(/_/g, ' ') + ': changed by ' + pc(R[k].change) + ' of its level (noise alone ' + pc(R[k].noise) + '), red less blue ' + pc(R[k].warm_before) + ' -> ' + pc(R[k].warm_after) + ' of the light';
  result.trace = Object.fromEntries(Object.entries(R).map(([k, v]) => [k, { change_pct: +(100 * v.change).toFixed(2), noise_pct: +(100 * v.noise).toFixed(2), warm_before_pct: +(100 * v.warm_before).toFixed(2), warm_after_pct: +(100 * v.warm_after).toFixed(2) }]));
  const b = R.brass, l = R.left_of_the_partition, r = R.right_of_the_partition;
  check('3 trace: the picture changes where the brass is', b.change > 5 * b.noise && b.change > .1 && b.warm_after - b.warm_before > .05, line('brass'));
  check('3 trace: the picture changes where the lamp\'s light is', l.change > 5 * l.noise && l.change > .1 && l.warm_after - l.warm_before > .05, line('left_of_the_partition'));
  check('3 trace: and nowhere else beyond noise', r.change <= 2 * r.noise + .002 && Math.abs(r.warm_after - r.warm_before) <= Math.abs(r.warm_noise) + .002, line('right_of_the_partition') + ' (noise alone moves that by ' + pc(Math.abs(r.warm_noise)) + ')');
  result.trace_files = [a.f, t.f];
  // every kind of material of the set with a tint and a roughness shift at once (a scanned surface, a plain colour, a metal,
  // paper): the path tracer takes them all. A quarter size frame; only that it is made is checked.
  const every = Object.fromEntries(['floor', 'wall', 'black', 'concrete', 'brass', 'brushed', 'paper', 'glass'].map(m => [m, { tint: [.85, .95, 1], rough: .1 }]));
  const allT = exportCy(film.project, 'bench_glass', 'en', path.join(D, 'every'), ['--max=1', '--theme=' + writeJSON(path.join(D, 'every.json'), { name: 'every', materials: every })]);
  fs.rmSync(path.join(D, 'exr_e'), { recursive: true, force: true }); const e = allT.code === 0 ? trace(allT.cy, path.join(D, 'exr_e'), 16, 25) : { ok: false, tail: allT.err.slice(-300) };
  check('3 trace: a tint and a roughness shift on every kind of material of the set are traced', e.ok && allT.json.tinted_meshes === allT.json.meshes, e.ok ? allT.json.tinted_meshes + ' of ' + allT.json.meshes + ' meshes tinted and shifted (floor, wall, black, concrete, brass, brushed steel, paper, glass); the frame was made in ' + e.s.toFixed(0) + ' s' : String(e.tail).slice(-400));
  // glass alone: its tint colours what is seen through it. Three quarter size frames: plain, plain with more samples, the pane tinted red.
  await bundle(P, 'bench_glass'); { const srv = await serve(P, 'bench_glass'), br = await chrome(); try { const p = await open(br, srv.address().port, { pr: 1, lang: 'en' }); glassBox = await p.evaluate(() => window.__glass); } finally { await br.close(); srv.close(); } }
  const glassP = exportCy(film.project, 'bench_glass', 'en', path.join(D, 'glass_plain'), ['--max=1']), glassT = exportCy(film.project, 'bench_glass', 'en', path.join(D, 'glass'), ['--max=1', '--theme=' + writeJSON(path.join(D, 'glass.json'), { name: 'glass', materials: { glass: { tint: [1, .3, .3] } } })]);
  for (const d of ['g0', 'gn', 'gt']) fs.rmSync(path.join(D, 'exr_' + d), { recursive: true, force: true });
  const g0 = glassP.code === 0 ? trace(glassP.cy, path.join(D, 'exr_g0'), 32, 25) : { ok: false, tail: glassP.err.slice(-300) }, gn = g0.ok ? trace(glassP.cy, path.join(D, 'exr_gn'), 48, 25) : g0, gt = glassT.code === 0 ? trace(glassT.cy, path.join(D, 'exr_gt'), 32, 25) : { ok: false, tail: glassT.err.slice(-300) };
  const gout = path.join(D, 'cmp_glass.json'); fs.rmSync(gout, { force: true }); writeJSON(path.join(D, 'regions_glass.json'), { glass: { in: [glassBox] } });
  if (g0.ok && gn.ok && gt.ok) spawnSync(M.blender, ['-b', '--factory-startup', '-P', path.join(D, 'cmp.py'), '--', gout, path.join(D, 'regions_glass.json'), g0.f, gn.f, gt.f], { encoding: 'utf8' });
  const G = fs.existsSync(gout) ? readJSON(gout).glass : null;
  if (G) result.trace.glass = { change_pct: +(100 * G.change).toFixed(2), noise_pct: +(100 * G.noise).toFixed(2), warm_before_pct: +(100 * G.warm_before).toFixed(2), warm_after_pct: +(100 * G.warm_after).toFixed(2) };
  check('3 trace: a tint on glass colours what is seen through it', G && glassBox && glassT.json.tinted_meshes === 1 && G.change > 3 * G.noise && G.warm_after - G.warm_before > .05,
    G ? 'the pane tinted red (1, 0.3, 0.3), quarter size: where the pane is the picture changed by ' + pc(G.change) + ' of its level (noise alone ' + pc(G.noise) + '), red less blue ' + pc(G.warm_before) + ' -> ' + pc(G.warm_after) + ' of the light' : [g0, gn, gt].map(x => x.tail).join(' | ').slice(-400));
}

// ---------------------------------------------------------------- 4 GRAIN
async function case4() {
  const film = makeFilm(), F = 45, other = Array.from({ length: 200 }, (_, i) => 60 + i), D = path.join(W, 'grain'); fs.mkdirSync(D, { recursive: true }); const got = {};
  // The new project is tried on the bench with its pane of glass: there the library's noise with its clock stopped (the first
  // repair) came out two ways, every second draw (a third of the lit pixels one level apart, up to 15 at the highlights).
  for (const [name, pj, ep] of [['new', film.project, 'bench_glass'], ['legacy', film.legacy, 'bench']]) { const P = project({ project: pj }); await bundle(P, ep); const srv = await serve(P, ep), br = await chrome();
    try { const p = await open(br, srv.address().port, { pr: 2, lang: 'en' }), shot = async (f, tag) => { await p.evaluate(t => window.__seek(t), f / 30); await p.evaluate(SETTLE); const file = path.join(D, name + '_' + tag + '.png'); fs.writeFileSync(file, await p.screenshot({ type: 'png' })); return file; };
      for (let k = 0; k < 4; k++) { await p.evaluate(t => window.__seek(t), F / 30); await p.screenshot({ type: 'jpeg', quality: 50 }); }      // as tools/captura.cjs: the frame itself, drawn and shown until everything is uploaded; no other frame yet
      const three = async tag => { const o = []; for (let k = 0; k < 3; k++) o.push(await shot(F, tag + '_' + (k + 1))); return o; }, id = f => sha(fs.readFileSync(f));
      const first = await three('after_0'), next = await shot(F + 1, 'next'); for (const f of other) await p.evaluate(t => window.__seek(t), f / 30); const later = await three('after_200');
      const pairs = first.flatMap(a => later.map(b => id(a) === id(b))).filter(Boolean).length;      // of the 9 pairs (one before, one after), how many are byte for byte the same PNG
      // and how far apart the two pairs furthest apart are, on their pixels: grain that follows the frames drawn before moves
      // tens of thousands of pixels by many levels; what the graphics card alone varies is a pixel or two by one level
      let worst = { pixels: 0, max: 0 }; for (const a of first) for (const b of later) { if (id(a) === id(b)) continue; const d = await pixelDiff(br, a, b); if (!d) { worst = { pixels: 1e9, max: 255 }; } else if (d.pixels > worst.pixels || d.max > worst.max) worst = { pixels: Math.max(worst.pixels, d.pixels), max: Math.max(worst.max, d.max) }; }
      got[name] = { legacy: await p.evaluate(() => window.__theme.project.legacy), same_pairs: pairs, worst, diff: await pixelDiff(br, first[0], later[0]), next: await pixelDiff(br, first[0], next), messages: [...new Set(p.__errs)].slice(0, 4) };
    } finally { await br.close(); srv.close(); } }
  const n = got.new, l = got.legacy; result.grain = { new_project: n, legacy_project: l };
  check('4 grain: in a project that does not declare "legacy" a frame is the same after 0 and after 200 other frames', n.legacy === false && n.same_pairs >= 5 && n.worst.pixels <= 8 && n.worst.max <= 1, 'frame ' + F + ' drawn three times at first, and three times again after frames ' + (F + 1) + ' and ' + other[0] + ' to ' + other[199] + ': ' + n.same_pairs + ' of the 9 pairs (one before, one after) are byte for byte the same PNG' + (n.same_pairs < 9 ? '; the pairs furthest apart differ in ' + n.worst.pixels + ' pixels by up to ' + n.worst.max + ' levels (no pair may differ in more than 8 pixels or by more than 1 level)' : ''));
  check('4 grain: the grain is still there and changes with the frame', n.next.pixels > 10000, 'frame ' + F + ' against frame ' + (F + 1) + ' of the same page: ' + n.next.pixels + ' pixels differ, by up to ' + n.next.max + ' levels (the set is lit in two pools; the rest of the frame is black)');
  check('4 grain: a legacy project keeps the grain that depends on what was drawn before', l.legacy === true && l.same_pairs === 0 && l.diff.pixels > 10000, 'the same film declared legacy, the same test: ' + l.same_pairs + ' of the 9 pairs the same; ' + l.diff.pixels + ' pixels differ by up to ' + l.diff.max + ' levels (as the series\' films were captured and approved)');
}

// ---------------------------------------------------------------- 5 FONTS
async function case5() {
  const film = makeFilm(), SLOW = 2500, runs = [['a new project', project({ project: film.project }), 'bench'], ['a series film (legacy)', project({ project: PJ }), 'e13_3.2']]; result.fonts = {};
  for (const [name, P, ep] of runs) { await bundle(P, ep); const srv = await serve(P, ep), br = await chrome(); let held = 0;
    // one font arrives 2.5 s late; the page notes, at the moment it says it is ready, the state of every font
    const slow = { newPage: async o => { const pg = await br.newPage(o); pg.setDefaultTimeout(600000);
      await pg.route('**/assets/fonts/Satoshi-700.woff2', async route => { held++; await new Promise(r => setTimeout(r, SLOW)); await route.fulfill({ response: await route.fetch() }); });
      await pg.addInitScript(() => { let v; Object.defineProperty(window, '__ready', { configurable: true, get: () => v, set(x) { v = x; window.__atReady = { ms: performance.now(), fonts: [...document.fonts].map(f => f.family.replace(/['"]/g, '') + ' ' + f.weight + ' ' + f.status), ok: document.fonts.check('700 40px Satoshi') }; } }); }); return pg; } };
    try { const p = await open(slow, srv.address().port, { pr: 1, lang: 'en', plates: 0 }), at = await p.evaluate(() => window.__atReady), bad = at.fonts.filter(f => !f.endsWith(' loaded'));
      result.fonts[name] = { ready_ms: Math.round(at.ms), fonts: at.fonts.length, not_loaded: bad };
      check('5 fonts: ' + name + ' is ready only after every font is loaded', held === 1 && at.ms >= SLOW && bad.length === 0 && at.fonts.length === P.theme(ep).type.fonts.length && at.fonts.includes('Satoshi 700 loaded') && at.ok,
        'Satoshi 700 held back ' + SLOW + ' ms; __ready came at ' + Math.round(at.ms) + ' ms with ' + (at.fonts.length - bad.length) + ' of ' + at.fonts.length + ' fonts loaded' + (bad.length ? ' (NOT loaded: ' + bad.join(', ') + ')' : ''));
    } finally { await br.close(); srv.close(); } }
  // The film's page opened through a project with assets of its own: { ok, s, fonts, rules, asked } or { ok: false, s, why }.
  // A page that is neither ready nor in error after 90 s is given up (before the fixes below it waited for ever).
  const tryOpen = async (pj, ep) => { const P = project({ project: pj }); await bundle(P, ep); const srv = await serve(P, ep), br = await chrome(), t0 = Date.now(), s = () => (Date.now() - t0) / 1000; let timer;
    try { const p = await Promise.race([open(br, srv.address().port, { pr: 1, lang: 'en', plates: 0 }), new Promise((_, no) => { timer = setTimeout(() => no(new Error('neither ready nor in error after 90 s')), 90000); })]);
      return { ok: true, s: s(), ...(await p.evaluate(() => ({ fonts: [...document.fonts].map(f => f.family.replace(/['"]/g, '') + ' ' + f.weight + ' ' + f.status), rules: document.getElementById('theme-fonts').sheet.cssRules.length, asked: performance.getEntriesByType('resource').map(e => decodeURIComponent(e.name.split('/').pop())) }))) }; }
    catch (e) { return { ok: false, s: s(), why: String(e.message) }; } finally { clearTimeout(timer); await br.close().catch(() => { }); srv.close(); } };
  const o = await tryOpen(film.odd_fonts, 'bench');
  check('5 fonts: a font file with spaces, brackets and an accent in its name is found', o.ok && o.rules === 7 && o.fonts.length === 7 && o.fonts.every(x => x.endsWith(' loaded')) && o.fonts.includes('Satoshi 700 loaded') && o.asked.includes(ODD_FONT),
    o.ok ? 'assets/fonts ñ/' + ODD_FONT + ': ' + o.rules + ' font faces declared, ' + o.fonts.filter(x => x.endsWith(' loaded')).length + ' of ' + o.fonts.length + ' loaded, the file ' + (o.asked.includes(ODD_FONT) ? 'was fetched' : 'was NOT fetched') : 'the page: ' + o.why.slice(0, 300));
  const nf = await tryOpen(film.no_font, 'bench');
  check('5 fonts: a font file that is not there is an error that names the font, at once', !nf.ok && /fonts that did not load: [^|]*Satoshi 700/.test(nf.why) && nf.s < 60, nf.ok ? 'the page said it was ready' : 'after ' + nf.s.toFixed(0) + ' s: ' + nf.why.replace(/\s+/g, ' ').slice(0, 220));
  const nt = await tryOpen(film.no_tex, 'bench');
  check('5 fonts: a texture file that is not there is an error that names it, at once', !nt.ok && /missing texture [^|]*concrete_floor_worn_001/.test(nt.why) && nt.s < 60, nt.ok ? 'the page said it was ready' : 'after ' + nt.s.toFixed(0) + ' s: ' + nt.why.replace(/\s+/g, ' ').slice(0, 220));
  const em = await tryOpen(film.project, 'empty');
  check('5 fonts: an episode without shots is an error that says so', !em.ok && /the episode gives no shots/.test(em.why) && em.s < 60, em.ok ? 'the page said it was ready' : 'after ' + em.s.toFixed(0) + ' s: ' + em.why.replace(/\s+/g, ' ').slice(0, 160));
  result.fonts.odd_name = { ok: o.ok, seconds: +o.s.toFixed(1) }; result.fonts.missing_font_seconds = +nf.s.toFixed(1); result.fonts.missing_texture_seconds = +nt.s.toFixed(1);
}

// ---------------------------------------------------------------- --before: the reference frames, from the engine as it was
// The first run was drawn by the engine itself, before the themes; every later run is drawn by the copy of that engine's page
// files, world.js and lib.cjs kept in proof/work/_theme/engine_before (its other parts, the node modules, are this engine's).
async function before() {
  const live = !fs.existsSync(path.join(ENGINE, 'themes')), AR = path.join(W, 'engine_before'), KEPT = path.join(H, 'theme_before');
  // the work folder was cleared: the copy kept beside this proof is put back (with this machine's settings, which it does not hold)
  if (!live && !fs.existsSync(path.join(AR, 'tools', 'lib.cjs')) && fs.existsSync(path.join(KEPT, 'tools', 'lib.cjs'))) { fs.cpSync(KEPT, AR, { recursive: true }); for (const m of ['machine.json', 'machine.example.json']) if (fs.existsSync(path.join(ENGINE, m))) fs.copyFileSync(path.join(ENGINE, m), path.join(AR, m)); say('the engine before the themes: put back from ' + KEPT); }
  if (!live && !fs.existsSync(path.join(AR, 'tools', 'lib.cjs'))) { console.log(JSON.stringify({ refused: 'the themes are built and the copy of the engine before them (' + AR + ', kept in ' + KEPT + ') is gone: no more reference frames can be made' })); process.exit(2); }
  if (live) { for (const f of ['page', 'world/world.js', 'tools/lib.cjs', 'machine.json', 'machine.example.json']) if (fs.existsSync(path.join(ENGINE, f))) fs.cpSync(path.join(ENGINE, f), path.join(AR, f), { recursive: true }); }
  let k = 1; while (fs.existsSync(path.join(W, k === 1 ? 'before' : 'before_' + k))) k++;
  const L = live ? { project, bundle, serve, chrome, open } : require(path.join(AR, 'tools', 'lib.cjs')), out = path.join(W, k === 1 ? 'before' : 'before_' + k);
  const P = L.project({ project: live ? PJ : derive(path.join(W, 'before_work')) }), first = k > 1 ? path.join(W, 'before') : null, sum = {}; let n = 0;
  for (const [ep, lang] of FILMS) { const t0 = Date.now(), key = ep + '_' + lang, frames = framesOf(P, ep, lang), r = await capture(P, ep, lang, frames, path.join(out, key), { lib: L });
    const kinds = {}; for (const f of frames) for (const x of r.frames[f].kinds) kinds[x] = (kinds[x] || 0) + 1; n += frames.length;
    const one = first ? readJSON(path.join(first, key, 'frames.json')) : null;      // how this run of the old engine compares with its first run
    sum[ep + ' ' + lang] = { frames: frames.length, plates: frames.filter(f => r.frames[f].plate).length, kinds, ...(one ? { equal_to_first_run: frames.filter(f => one.frames[f].sha === r.frames[f].sha).length } : {}), seconds: Math.round((Date.now() - t0) / 1000), messages: r.messages };
    say(ep, lang, JSON.stringify(sum[ep + ' ' + lang])); }
  console.log(JSON.stringify({ before: out, drawn_by: live ? 'the engine' : AR, frames: n, films: sum })); }

// ---------------------------------------------------------------- the run
// One run of this proof at a time: two would write the same folders. The lock holds the process's number; a lock whose
// process is gone (a run that was killed) or that cannot be read is taken over. Exit 3 and {"running": true} otherwise.
function takeLock() {
  const lock = path.join(W, 'proof.lock'); fs.mkdirSync(W, { recursive: true });
  const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  for (let attempt = 0; attempt < 2; attempt++) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let pid = NaN; try { pid = +fs.readFileSync(lock, 'utf8'); } catch (x) { }
      if (pid && pid !== process.pid && alive(pid)) { console.log(JSON.stringify({ running: true, pid, why: 'another run of proof/theme.cjs is at work in ' + W + ': wait for it' })); process.exit(3); }
      fs.rmSync(lock, { force: true });      // left by a run that is gone
    }
  }
  process.on('exit', () => { try { if (+fs.readFileSync(lock, 'utf8') === process.pid) fs.rmSync(lock, { force: true }); } catch (e) { } });
}
(async () => {
  for (const k of Object.keys(opt)) if (!['only', 'device', 'force', 'before'].includes(k)) { console.log(JSON.stringify({ error: 'unknown option --' + k + ' (options: --only=1,2,4,5 or 3, --device=OPTIX|CUDA|HIP|METAL|CPU, --before)' })); process.exit(1); }
  for (const k of ['only', 'device']) if (opt[k] === true || opt[k] === '') { console.log(JSON.stringify({ error: '--' + k + ' needs a value (--' + k + '=...)' })); process.exit(1); }
  if (args().pos.length) { console.log(JSON.stringify({ error: 'a stray word: ' + args().pos.join(' ') + ' (the cases are named with --only=1,2,4,5 or --only=3)' })); process.exit(1); }
  takeLock();
  if (opt.before) return before();
  const t0 = Date.now(), todo = ONLY || ['1', '2', '4', '5'], run = { 1: case1, 2: case2, 3: case3, 4: case4, 5: case5 };      // case 3 starts Blender: only when it is asked for
  for (const n of todo) if (!run[n]) { console.log(JSON.stringify({ error: 'no case ' + n + ' (cases: 1 default, 2 second theme, 3 trace, 4 grain, 5 fonts)' })); process.exit(1); }
  for (const n of todo) { try { await run[n](); } catch (e) { say(e.stack || e); check('case ' + n + ' ran to its end', false, String(e.message || e).slice(0, 300)); } }
  const file = writeJSON(path.join(W, 'result_' + todo.join('') + '.json'), { at: new Date().toISOString(), cases, ...result });
  // one small line: the figures are in the file
  const d = result.default_frames, brief = d ? { default_frames: { frames: d.frames, byte_for_byte_equal: d.byte_for_byte_equal, within_the_old_engines_own_spread: d.unrepeatable_in_the_old_engine_and_within_its_spread, not_equal: d.not_equal } } : {};
  console.log(JSON.stringify({ ok: fails.length === 0, cases: todo.join(','), checks: cases.length, passed: cases.length - fails.length, failed: fails, seconds: Math.round((Date.now() - t0) / 1000), file, ...brief }));
  say(fails.length ? 'THEME PROOF FAILED: ' + fails.length + ' of ' + cases.length + ' checks' : 'THEME PROOF OK: ' + cases.length + ' checks (cases ' + todo.join(', ') + ')');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { say(e.stack || e); console.log(JSON.stringify({ error: String(e.message || e) })); process.exit(1); });
