// Writes what the path tracer needs, from the film's own page, so both renderers draw the same moment from the same place.
//   node cycles/export.cjs <ep> [--lang=<language, default: the project's main_lang>] [--shots=a,b] [--max=n | --at=<film seconds, 12.5 or 12.5s, or film frame, f375> | --last] [--out=<folder>] [--project=<project.json or folder>]
//                               [--work=<folder>] [--theme=<name or path>] [--tex-from=<cy folder>]
//     -> <work>/<ep>/<lang>/cy/   (or <folder>/<ep>/<lang>/cy/ with --out)   (see cycles/render.py for the layout)
// A part of a shot, for looking at a frame (each of these narrows the shot's .bin and .json to the frames it names, "partial": true,
// and keeps the other shots' files; export into another folder with --out when the whole shot's export is to stay as it is):
//   --max=n   the first n frames of each shot (the shot's f0 stays)
//   --at=T    the one frame of the film's clock T falls on: T is film seconds (12.5, 12.5s) or a film frame (f375). The film's clock has the
//             voice's breaths, the world's clock (which the shots and their frames are on) has not: the page maps one to the other
//             (window.__seek), so a time inside a film with breaths finds its own shot and frame. The shot is exported with f0 = f1 = that
//             frame, so cycles/render.py --times=<that time> traces it. A time that is in no traced shot is an error.
//   --last    the last frame of each shot (of the shots named by --shots)
// One line of JSON on stdout: the result, or {"error": "..."} (exit 1: an option it does not know, an option without its
// value, no episode, a shot the film does not have, a page that fails) or {"refused": "..."} (exit 2: a theme that breaks
// its own contrast rule). A wrong option is never left out in silence: --them=taller would export the default look.
// The project gives the film's sources and its assets (project.json: episodes, assets, work); the machine gives the browser.
// Every frame of a shot gets a hash of what is visible in it (meshes with their geometry, material and texture, lights, camera):
// the renderer skips frames whose hash it has already rendered, so after a change only the frames that changed are traced again.
// The theme's part (tier 2): a material tint is a key of the mesh's cy dict, so it is in the hash of every frame that shows the
// mesh; a light the theme colours (key "rgb" in its description) puts its whole description into the hash of every frame it
// is lit in. A white light adds nothing, so a film on the default theme gets the hashes it always had. --theme=<name or path>
// exports under another theme than the project's (use another --out: plates of two themes must not share a folder).
// --tex-from=<cy folder of an earlier export>: a second export into another folder (a look, for cycles/variant.py) takes the
// marked textures of the first one where they are the same picture (identical, or within the antialiasing of a page load,
// see below), so the two exports name the same textures by the same bytes and a variant is not refused for a texture that
// only differs in a few edge pixels. A texture that really differs is written new, and the result line counts both.
// THE SCANS. A library material that reads scanned surfaces (concrete, floor, wall: the files cycles/render.py's library
// names) needs them in the project's assets/tex. The export fails (exit 1, the line names the file, the material, the shot
// and the frame) the moment such a material comes into view without its scan: before this the trace failed, in Blender,
// after the wait for the GPU. A material that is in the set but never in view needs nothing.
const { ENGINE, project, bundle, serve, chrome, open, args, mainLang } = require('../tools/lib.cjs'), path = require('path'), fs = require('fs'), crypto = require('crypto');
const say = (...a) => console.error(...a);      // what a person reads goes to stderr; stdout carries one line of JSON, the result
const OPTIONS = ['project', 'work', 'theme', 'lang', 'shots', 'max', 'at', 'last', 'out', 'tex-from'];
const USAGE = 'usage: node cycles/export.cjs <ep> [--lang=<language>] [--shots=a,b] [--max=n | --at=<seconds or fNNN> | --last] [--out=<folder>] [--project=<project.json or folder>] [--work=<folder>] [--theme=<name or path>] [--tex-from=<cy folder>]';
// the command line, checked before anything is opened: { ep, lang, opt }
function command() {
  const { pos, opt } = args();
  for (const k of Object.keys(opt)) {
    if (!OPTIONS.includes(k)) throw new Error('unknown option --' + k + '. ' + USAGE);
    if ((opt[k] === true && k !== 'last') || opt[k] === '' || (k === 'last' && opt[k] !== true)) throw new Error('--' + k + ' needs a value (--' + k + '=...). ' + USAGE);
  }
  if (pos.length !== 1) throw new Error((pos.length ? 'one episode at a time, not ' + pos.join(' ') : 'no episode given') + '. ' + USAGE);
  if (opt.max !== undefined && !(/^\d+$/.test(opt.max) && +opt.max >= 1)) throw new Error('--max is a number of frames, 1 or more, not ' + opt.max);
  if (opt.at !== undefined && !/^(f\d+|\d+(\.\d+)?s?)$/.test(opt.at)) throw new Error('--at is a film time in seconds (12.5 or 12.5s) or a film frame (f375), not ' + opt.at);
  if ([opt.max, opt.at, opt.last].filter(x => x !== undefined).length > 1) throw new Error('--max, --at and --last name a part of a shot: one of them at a time');
  return { ep: pos[0], opt };
}
const sha = (...b) => { const h = crypto.createHash('sha1'); for (const x of b) h.update(x); return h.digest('hex'); };
const MARK = '# ------------------------------------------------------------------ the shots';
// Which scans each library material reads: taken from the library's own text (the part of cycles/render.py above the hashed
// line), so the list cannot drift from the library. {material name: [file, ...]}: the names MATS gives its functions, and
// every boxtex(nt, '<file>', ...) in a function's body.
function scansOf(libText) {
  const body = {}, out = {};
  for (const m of libText.matchAll(/^def (m_\w+)\([^)]*\):[^\n]*\n((?:[ \t]+[^\n]*\n?)*)/gm)) body[m[1]] = [...new Set([...(m[0]).matchAll(/boxtex\(nt, '([^']+)'/g)].map(x => x[1]))];
  const mats = [...libText.matchAll(/^(?:MATS|OUTDOOR) = dict\(([\s\S]*?)\)\s*$/gm)].map(m => m[1]).join(',');
  for (const m of mats.matchAll(/(\w+)=(m_\w+)\b/g)) if ((body[m[2]] || []).length) out[m[1]] = body[m[2]];
  return out;
}
let srv = null, br = null;
(async () => { const { ep, opt } = command(), P = project(opt), lang = opt.lang || mainLang(P);
  if (!fs.existsSync(path.join(P.ep(ep), 'episode.js'))) throw new Error('no episode ' + ep + ' in ' + P.episodes + ' (no episode.js there)');
  if (!fs.existsSync(path.join(P.ep(ep), lang, 'time.json'))) throw new Error('episode ' + ep + ' has no clock for the language ' + lang + ' (no ' + path.join(P.ep(ep), lang, 'time.json') + ')');
  const CY = opt.out ? path.join(path.resolve(opt.out), ep, lang, 'cy') : P.out(ep, lang, 'cy'), TEXFROM = opt['tex-from'] ? path.resolve(opt['tex-from']) : null;
  if (TEXFROM && !fs.existsSync(path.join(TEXFROM, 'set.json'))) throw new Error('--tex-from: no export at ' + TEXFROM + ' (no set.json there; it is the cy folder an earlier export wrote)');
  await bundle(P, ep, { lang }); for (const d of ['tex', 'assets', 'shots']) fs.mkdirSync(path.join(CY, d), { recursive: true });
  srv = await serve(P, ep, 0, { lang }); br = await chrome({ steady: !P.legacy.length });      // this language's own bundle; a new project's page is drawn through the steady backend, as the capture does (lib.cjs chrome)
  // The series waits up to 10 minutes for a film's page to be ready (a heavy set takes long to build). tools/lib.cjs open() hands
  // that limit to Playwright in the wrong place, so its own 30 s would apply: the page is given the 10 minutes here, and loading
  // the address keeps the 30 s it had.
  const patient = { newPage: async o => { const pg = await br.newPage(o); pg.setDefaultTimeout(600000); pg.setDefaultNavigationTimeout(30000); return pg; } };
  const p = await open(patient, srv.address().port, { pr: 1, lang, plates: 0 }), t0 = Date.now();
  const S = await p.evaluate(() => window.__set()), gh = {}, th = {};
  // A marked texture is drawn on a GPU canvas, whose antialiasing is not exactly repeatable: from one page load to the next a few edge
  // pixels of a stroke or a letter can come out one or two levels apart (e15 be1: 2 pixels by 1 level; e03 longletter: 55 pixels by
  // up to 2). Such a texture is the same picture, so the job keeps the file it already has, and its hash: plates traced from it stay valid.
  const near = (a, b) => p.evaluate(async ([a, b]) => { const load = s => new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = 'data:image/png;base64,' + s; }); const [A, B] = await Promise.all([load(a), load(b)]);
    if (A.width !== B.width || A.height !== B.height) return false; const px = x => { const c = document.createElement('canvas'); c.width = x.width; c.height = x.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(x, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const da = px(A), db = px(B); let n = 0; for (let i = 0; i < da.length; i++) { const d = Math.abs(da[i] - db[i]); if (d > 2) return false; if (d) n++; } return n <= Math.max(64, da.length / 4 * .001); }, [a.toString('base64'), b.toString('base64')]);
  const changes = new Map(), assets = {};
  const kept = []; let texFrom = 0, texNew = 0; for (const [id, url] of Object.entries(S.tex)) { let b = Buffer.from(url.split(',')[1], 'base64'); const f = path.join(CY, 'tex', id + '.png'), own = fs.existsSync(f) ? fs.readFileSync(f) : null;
    const other = !own && TEXFROM && fs.existsSync(path.join(TEXFROM, 'tex', id + '.png')) ? fs.readFileSync(path.join(TEXFROM, 'tex', id + '.png')) : null, had = own || other;      // the job's own file first; else the first export's
    if (had && sha(had) !== sha(b) && await near(had, b)) { b = had; kept.push(id); } th[id] = sha(b); if (other) { if (sha(other) === th[id]) texFrom++; else texNew++; }
    if (!own || sha(own) !== th[id]) changes.set(f, b); }
  if (kept.length) say('textures within antialiasing of the job, kept as they were:', kept.join(' '));
  for (const g of S.geoms) gh[g.id] = sha(g.pos, g.idx, g.uv || '', g.nor || '');
  const need = new Set(); for (const d of S.defs) if (d.mat.img) need.add(d.mat.img);
  const texDir = path.join(P.assets, 'tex');      // a project whose sets use no scanned surface has no such folder
  for (const f of fs.existsSync(texDir) ? fs.readdirSync(texDir) : []) need.add('tex/' + f);
  for (const f of need) {
    const name = path.basename(f), dst = path.join(CY, 'assets', name), bytes = fs.readFileSync(path.join(P.assets, f)), hash = sha(bytes);
    if (assets[name] && assets[name] !== hash) throw new Error('different pictures share the export name ' + name);
    assets[name] = hash;
    if (!fs.existsSync(dst) || !bytes.equals(fs.readFileSync(dst))) changes.set(dst, bytes);
  }
  const RENDERER = fs.readFileSync(path.join(ENGINE, 'cycles', 'render.py')).toString().split('\r\n').join('\n'), LIBTEXT = RENDERER.split(MARK)[0];
  // the outdoor section of render.py is below the hashed line: its own hash goes into the slots that carry one of its materials, and into no other
  const OUTTEXT = (RENDERER.match(/^# ---- outdoors[\s\S]*?^# ---- end of outdoors$/m) || [''])[0], OUTLIB = sha(OUTTEXT), OUTMATS = new Set(['sky', ...[...((OUTTEXT.match(/^OUTDOOR = dict\(([^)]*)\)/m) || [])[1] || '').matchAll(/(\w+)=/g)].map(m => m[1])]);
  const MATLIB = sha(LIBTEXT);      // a change of the material library or of the render settings traces everything again
  // the scans each mesh slot needs and does not have: [[material, file], ...] per slot (empty for almost every slot)
  const SCANS = scansOf(LIBTEXT + '\n' + OUTTEXT), lacks = d => (SCANS[d.mat.m] || []).filter(f => !fs.existsSync(path.join(P.assets, 'tex', f))).map(f => [d.mat.m, f]), slotLacks = [];
  for (const d of S.defs) { const l = lacks(d); for (let i = 0; i < Math.max(1, d.n); i++) slotLacks.push(l); }
  const set = path.join(CY, 'set.json'), description = JSON.stringify({ defs: S.defs, lights: S.lights, geoms: S.geoms, tex: Object.keys(S.tex) });
  if (!fs.existsSync(set) || fs.readFileSync(set, 'utf8') !== description) changes.set(set, description);
  // Keep the approved hashes. A separate record covers the pictures a visible slot reads and the shape of each
  // active light. Its colour stays in the original hash, so a variant may still change just that colour.
  const slotImages = [], lights = S.lights.map(({ rgb, ...l }) => JSON.stringify(l));
  for (const d of S.defs) {
    const names = [...(SCANS[d.mat.m] || []), ...(d.mat.img ? [path.basename(d.mat.img)] : [])];
    const images = names.length ? sha(JSON.stringify(names.map(f => [f, assets[f]]))) : null;
    for (let i = 0; i < Math.max(1, d.n); i++) slotImages.push(images);
  }
  // a scan no mesh of this set uses changes no frame: it is copied, and the shots already exported stay
  const used = new Set(S.defs.flatMap(d => [...(SCANS[d.mat.m] || []), ...(d.mat.img ? [path.basename(d.mat.img)] : [])]));
  const shared = [...changes.keys()].filter(f => path.dirname(f) !== path.join(CY, 'assets') || used.has(path.basename(f)));
  const dh = []; for (const d of S.defs) { const h = sha(JSON.stringify(d.mat), gh[d.g], d.mat.tex ? th[d.mat.tex] : '', OUTMATS.has(d.mat.m) ? OUTLIB : ''); for (let i = 0; i < Math.max(1, d.n); i++) dh.push(h); }
  // lights that carry a colour: [slot index, description]. Only these enter the hash, and only in frames where the light is on.
  const coloured = S.lights.map((l, k) => [k, l]).filter(([, l]) => l.rgb).map(([k, l]) => [k, 'light ' + JSON.stringify(l)]);
  // a light the theme colours that this film's set does not have: said, not an error (another film of the project may have it)
  const strangers = Object.keys(P.theme(ep).lights || {}).filter(id => !S.lights.some(l => l.id === id));
  if (strangers.length) say('the theme colours lights this film does not have:', strangers.join(' '), '(its lights:', S.lights.map(l => l.id).join(' ') + ')');
  const timeline = (await p.evaluate(() => window.__shots)).map(({ id, t0, t1, f0, f1, cycles }) => ({ id, t0, t1, f0, f1, cycles }));
  const traced = timeline.filter(s => s.cycles).map(s => ({ ...s })), wanted = opt.shots ? opt.shots.split(',').filter(Boolean) : null;
  const noSuch = (wanted || []).filter(id => !traced.some(s => s.id === id));
  if (noSuch.length) throw new Error('no path-traced shot ' + noSuch.join(', ') + ' in ' + ep + ' (they are ' + traced.map(s => s.id).join(' ') + ')');
  const nL = S.lights.length; let shots = traced.filter(s => !wanted || wanted.includes(s.id));
  let partial = false;
  if (opt.at !== undefined) {      // the film's clock to the shot and the world's frame it is drawn from (the page's own mapping)
    const tf = opt.at[0] === 'f' ? +opt.at.slice(1) / 30 : parseFloat(opt.at), total = await p.evaluate(() => window.__time.total);
    if (!(tf >= 0 && tf <= total)) throw new Error('--at=' + opt.at + ' is film time ' + tf.toFixed(3) + ' s, and the film is ' + total + ' s long');
    const r = await p.evaluate(async x => { await window.__seek(x); return { id: window.__state.id, f: window.__state.f }; }, tf), s = traced.find(x => x.id === r.id);
    if (!s) throw new Error('--at=' + opt.at + ' (film time ' + tf.toFixed(3) + ' s) is in the shot ' + r.id + ', which is not path-traced (the traced shots are ' + traced.map(x => x.id).join(' ') + ')');
    if (wanted && !wanted.includes(s.id)) throw new Error('--at=' + opt.at + ' is in the shot ' + s.id + ', which --shots=' + opt.shots + ' leaves out');
    if (r.f < s.f0 || r.f > s.f1) throw new Error('--at=' + opt.at + ': the page draws it from world frame ' + r.f + ', outside the shot ' + s.id + ' (frames ' + s.f0 + ' to ' + s.f1 + ')');
    s.f0 = s.f1 = r.f; shots = [s]; partial = true; say('--at=' + opt.at + ': film ' + tf.toFixed(3) + ' s is the shot ' + s.id + ', world frame ' + r.f);
  } else if (opt.last) {
    for (const s of shots) s.f0 = s.f1;
    partial = true;
  }
  say('set:', S.defs.length, 'meshes,', dh.length, 'mesh slots,', S.geoms.length, 'geometries,', Object.keys(S.tex).length, 'marked textures;', shots.length, 'shots');
  const dir = path.join(CY, 'shots'), old = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
  if (shared.length && (opt.shots || partial) && old.some(f => !shots.some(s => s.id + '.json' === f))) {
    throw new Error('the shared set or its pictures changed: export all shots together or use another --out');
  }
  // No old shot may remain readable under a new set, even if the export stops between two shots.
  if (shared.length) for (const f of old) fs.unlinkSync(path.join(dir, f));
  const publish = (f, data) => { fs.writeFileSync(f + '.tmp', data); fs.renameSync(f + '.tmp', f); };
  for (const [f, data] of changes) publish(f, data);
  fs.mkdirSync(path.join(CY, 'inputs'), { recursive: true });
  publish(path.join(CY, 'timeline.json'), JSON.stringify(timeline));
  if (!opt.shots && !partial) for (const f of fs.readdirSync(path.join(CY, 'shots'))) if (!shots.find(s => s.id === f.replace(/\.(json|bin)$/, ''))) fs.unlinkSync(path.join(CY, 'shots', f));      // shots that no longer exist, and what a stopped export left (.tmp)
  // A shot is two files that must agree: <id>.bin (the slots of every frame) and <id>.json (their hashes). The old .json is
  // taken away first and each file is put in place whole (a temporary file, then a rename), so an export that is stopped
  // half way never leaves the hashes of one export beside the slots of another: the shot it was writing has no .json.
  let frames = 0; for (const s of shots) { if (opt.max) s.f1 = Math.min(s.f1, s.f0 + +opt.max - 1); const bin = path.join(CY, 'shots', s.id + '.bin'), json = path.join(CY, 'shots', s.id + '.json'); fs.rmSync(json, { force: true });
    const n = s.f1 - s.f0 + 1, fd = fs.openSync(bin + '.tmp', 'w'), hash = [], inputs = []; let slots = 0;
    for (let f = s.f0; f <= s.f1; f++) { const b = Buffer.from(await p.evaluate(t => window.__slots(t), f / 30), 'base64'); slots = b.length / 80; fs.writeSync(fd, b);
      const h = crypto.createHash('sha1'); h.update(MATLIB); h.update(b.subarray(0, (1 + nL) * 80)); const A = new Float32Array(b.buffer, b.byteOffset, b.length / 4); for (const [k, d] of coloured) if (A[(1 + k) * 20 + 16] > 0) h.update(d); for (let k = 0; k < dh.length; k++) { const o = (1 + nL + k) * 20; if (A[o + 16] > .002) { if (slotLacks[k].length) { fs.closeSync(fd); fs.rmSync(bin + '.tmp', { force: true }); const [m, file] = slotLacks[k][0];
          throw new Error('the scan ' + file + ' is not in ' + path.join(P.assets, 'tex') + ': the material "' + m + '" needs it (' + SCANS[m].join(', ') + ') and is in view in shot ' + s.id + ', frame ' + (f - s.f0) + '. Put the file there, or use a material that needs no scan'); }
        h.update(dh[k]); h.update(b.subarray(o * 4, o * 4 + 80)); } } hash.push(h.digest('hex').slice(0, 16));
      const extra = crypto.createHash('sha1');
      for (let k = 0; k < nL; k++) if (A[(1 + k) * 20 + 16] > 0) extra.update(lights[k]);
      for (let k = 0; k < slotImages.length; k++) if (slotImages[k] && A[(1 + nL + k) * 20 + 16] > .002) extra.update(slotImages[k]);
      inputs.push(extra.digest('hex'));
    }
    const full = timeline.find(x => x.id === s.id), cut = partial || s.f1 !== full.f1;
    fs.closeSync(fd); fs.renameSync(bin + '.tmp', bin);
    publish(path.join(CY, 'inputs', s.id + '.json'), JSON.stringify(inputs));
    publish(json, JSON.stringify({ id: s.id, f0: s.f0, f1: s.f1, t0: s.t0, t1: s.t1, n, slots, hash, ...(cut ? { partial: true, full_f0: full.f0, full_f1: full.f1 } : {}) }));
    frames += n; say(' ', s.id, n, 'frames', s.f0, 'to', s.f1, '|', new Set(hash).size, 'different pictures'); }
  if (p.__errs.length) say('page messages:', [...new Set(p.__errs)].slice(0, 8)); say('exported in', ((Date.now() - t0) / 1000).toFixed(0), 's');
  const narrowed = partial ? shots : shots.filter(s => s.f1 !== timeline.find(x => x.id === s.id).f1);
  console.log(JSON.stringify({ ep, lang, cy: CY, theme: P.theme(ep).name, tinted_meshes: S.defs.filter(d => d.mat.tint || d.mat.rshift).length, coloured_lights: coloured.length, theme_lights_not_in_set: strangers, meshes: S.defs.length, textures: Object.keys(S.tex).length, textures_kept: kept, ...(TEXFROM ? { textures_from: texFrom, textures_new: texNew } : {}), shots: shots.length, frames, ...(narrowed.length ? { partial: narrowed.map(s => ({ shot: s.id, frame: s.f0 })) } : {}), page_messages: [...new Set(p.__errs)].slice(0, 8), seconds: Math.round((Date.now() - t0) / 1000) })); await br.close(); srv.close(); })().catch(async e => {
  // a failure is one line too: {"error"} and exit 1, or {"refused"} and exit 2 when a rule stopped it (a theme under its own contrast)
  const refused = !!(e && e.refused), why = String((e && e.message) || e);
  say(refused ? 'EXPORT REFUSED' : 'EXPORT FAILED', why);
  try { if (br) await br.close(); if (srv) srv.close(); } catch (x) { }
  console.log(JSON.stringify(refused ? { refused: why } : { error: why.slice(0, 1200) })); process.exit(refused ? 2 : 1); });
