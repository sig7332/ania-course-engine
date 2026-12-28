// Shared by the tools. Three things are kept apart, which the projects this came from had fused:
//   the ENGINE   this repository: the page core (page/), the world kit (world/), the tools
//   a PROJECT    a film's or a series' own sources (scripts, episodes, cast, assets), named by a project.json
//   the MACHINE  where this computer keeps its programs: machine.json beside this repository (machine.example.json shows it)
// Every tool takes --project=<project.json or its folder> (or FILM_PROJECT; default: the current folder). Nothing is ever
// written inside the engine, and a project file may redirect what is built (`work`) away from the project's own folder.
//
// project.json (every key optional; paths are relative to the file unless absolute; {ep} {lang} {work} {root} are filled in):
//   root      the project's folder                                       default: the folder of project.json
//   work      where bundles, frames and sound are built                  default: <root>/out
//   episodes  where each film's sources are (<episodes>/<ep>/...)        default: <root>/episodes
//   assets    textures, fonts, HDRIs, served to the page at /assets/     default: <root>/assets
//   plates    path-traced frames of a film                               default: {work}/{ep}/{lang}/plates
//   standard  the project's standard (RULES.md, rule 6); its lock sits beside it                 default: <root>/standard.json
//   pilot     the one episode that can be built before the standard is frozen (rules.cjs requireStandard)
//   theme     the film's look: a name in the engine's themes/ folder ("taller" is themes/taller.json), or a path to the
//             project's own theme file (or to a folder that holds theme.json), which may "extend" another and gives only
//             the keys it changes. Default: <root>/theme.json if the project has one, else "ania" (themes/ania.json, which
//             documents every key). An episode may lay page-tier keys over it in <episodes>/<ep>/theme.json.
//             --theme=<name or path> on a tool's command line takes the place of the project's, for looking.
//             P.theme(ep) is the resolved theme, the same object the page gets.
//   render    { "multisampling": 0..8 }: the page's antialiasing samples. Default (key absent): 4 at pr 2, 8 below. 0 makes every draw of a frame identical to the bit
//   legacy    {"<path in the project>": "<path in the engine>"}: imports that point into the project are answered from
//             the engine instead. It lets sources written against the series' layout (../../lib/engine.js,
//             ../../cast/world.js) run on this engine unchanged.
// A film written for the engine imports it by name instead: import { boot } from '@engine/page/engine.js'.
const http = require('http'), fs = require('fs'), path = require('path');
const ENGINE = path.resolve(__dirname, '..'), MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.exr': 'application/octet-stream', '.hdr': 'application/octet-stream', '.u16': 'application/octet-stream' };
const args = () => { const a = process.argv.slice(2); return { pos: a.filter(x => !x.startsWith('--')), opt: Object.fromEntries(a.filter(x => x.startsWith('--')).map(x => { const [k, ...v] = x.slice(2).split('='); return [k, v.length ? v.join('=') : true]; })) }; };
// a byte order mark (EF BB BF), which Windows editors and PowerShell's Out-File put at the head of a UTF-8 file, is not part of the JSON
const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
// the language a tool works in when --lang is not given: the project's main one (project.json "main_lang"), else en
const mainLang = P => { const m = P && P.cfg ? P.cfg.main_lang : undefined; return typeof m === 'string' && m.trim() ? m.trim() : 'en'; };

// What machine.json does not say comes from machine.example.json. Two of its values are the ones for Windows, so on Linux
// and macOS they are replaced by that system's own (tools/doctor.cjs --write finds and writes the real ones):
//   python        "python3": a bare "python" is often missing there
//   browser_args  Chrome draws through Metal on macOS and picks its own way on Linux; Direct3D exists on Windows only
function systemDefaults(platform = process.platform) {
  if (platform === 'win32') {
    return {};
  }
  return { python: 'python3', browser_args: platform === 'darwin' ? ['--use-angle=metal'] : [] };
}
function machine() {
  const f = path.join(ENGINE, 'machine.json');
  const ex = readJSON(path.join(ENGINE, 'machine.example.json'));
  const m = fs.existsSync(f) ? readJSON(f) : {};
  return { ...ex, ...systemDefaults(), ...m, _file: fs.existsSync(f) ? f : null };
}

function project(opt = {}) {
  let p = path.resolve(opt.project || process.env.FILM_PROJECT || process.cwd());
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'project.json');
  const cfg = fs.existsSync(p) ? readJSON(p) : {}, here = path.dirname(p), abs = (v, d) => path.resolve(here, v === undefined ? d : v);
  const root = abs(cfg.root, '.'), P = { file: fs.existsSync(p) ? p : null, cfg, root, work: path.resolve(opt.work || (cfg.work ? abs(cfg.work) : path.join(root, 'out'))) };
  const fill = (s, ep, lang) => path.resolve(here, s.replace(/\{work\}/g, P.work).replace(/\{root\}/g, root).replace(/\{ep\}/g, ep).replace(/\{lang\}/g, lang));
  P.episodes = cfg.episodes ? abs(cfg.episodes) : path.join(root, 'episodes'); P.assets = cfg.assets ? abs(cfg.assets) : path.join(root, 'assets');
  P.ep = ep => path.join(P.episodes, ep); P.out = (ep, ...r) => path.join(P.work, ep, ...r);
  P.plates = (ep, lang) => fill(cfg.plates || '{work}/{ep}/{lang}/plates', ep, lang);
  P.legacy = Object.entries(cfg.legacy || {}).map(([from, to]) => [path.resolve(root, from), path.resolve(ENGINE, to)]);
  if (!fs.existsSync(P.episodes)) throw new Error('no episodes folder at ' + P.episodes + ' (give --project=<project.json or its folder>)');

  // ---- The theme: the film's look. Every theme is laid over the default one (themes/ania.json, which holds and documents
  // every key), or over the theme it names in "extends" (a name in themes/, or a path beside the theme file). A theme file
  // gives only what it changes. Three tiers: the page (palette, type, grade, furniture: free, and an episode may override
  // them in <episodes>/<ep>/theme.json), the trace (materials, lights: the frames they touch are traced again) and sound.
  //   P.theme(ep)     the resolved theme of an episode (of the project, without ep), as the page gets it at /theme.json
  //   P.themeFiles    the files it was read from, the default first
  // A theme with a key the default does not have, a colour that is not #rrggbb or a number where a number is not expected
  // is an error, and so is a theme file that cannot be read as one JSON object (cut short, empty, a list): the error names
  // the file. A theme whose accent has less contrast than its own palette.contrast asks is refused (exit code 2 in the
  // rule tools). The project's theme is read here, so a broken one stops every tool at once and not a page half way.
  const themesDir = path.join(ENGINE, 'themes'), DEFAULT = 'ania', PAGE_TIER = ['palette', 'type', 'grade', 'furniture'], GROUPS = [...PAGE_TIER, 'materials', 'lights', 'sound', 'sky'];
  // keys a theme may add that the default theme does not hold (so the resolved look of every film that uses none of them stays the same, byte for byte)
  const OUTDOORS = ['stone', 'rock', 'gold', 'copper', 'bronze', 'verdigris'], TONES = ['aces', 'agx'];
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v), isHex = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v), isNum = v => typeof v === 'number' && Number.isFinite(v);
  const triple = v => Array.isArray(v) && v.length === 3 && v.every(x => isNum(x) && x >= 0);
  // a key the object itself has: "toString" and "constructor" are in every object, and are not keys of a theme
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k) && k !== '__proto__';
  // a theme file as an object. A file cut short by a save half way, an empty one, or one that holds a list or a number is
  // an error that names the file (a byte order mark, which some Windows editors write first, is passed over)
  const readThemeFile = file => { let v;
    try { v = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { throw new Error('theme ' + file + ' cannot be read: ' + String(e.message).split('\n')[0]); }
    if (!isObj(v)) throw new Error('theme ' + file + ' must hold one JSON object ({ "palette": { ... }, ... }), not ' + (Array.isArray(v) ? 'a list' : v === null ? 'null' : 'a ' + typeof v));
    return v; };
  // a font family is written into the page's style sheet between quotes: letters, digits, spaces and - _ . only
  const isFamily = v => typeof v === 'string' && /^[\p{L}\p{N} ._-]+$/u.test(v) && v.trim() === v && v.length > 0;
  // without the notes (keys that start with _), as a copy
  const plain = v => Array.isArray(v) ? v.map(plain) : isObj(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('_')).map(([k, x]) => [k, plain(x)])) : v;
  const lay = (base, over) => { for (const [k, v] of Object.entries(over)) { if (isObj(v) && isObj(base[k])) lay(base[k], v); else base[k] = plain(v); } return base; };
  // a theme by name or by path: themes/<name>.json, then a file (or a folder holding theme.json) beside `from`, then the same in themes/
  const findTheme = (name, from) => {
    const isFile = f => fs.existsSync(f) && fs.statSync(f).isFile();
    const rel = process.platform === 'win32' ? name : name.replace(/\\/g, '/');      // a path written on Windows (look\theme.json) is found on Linux and macOS too (untested there)
    const tries = [...(/^[\w-]+$/.test(name) ? [path.join(themesDir, name + '.json')] : []), path.resolve(from, rel), path.join(path.resolve(from, rel), 'theme.json'), path.join(themesDir, rel), path.join(themesDir, rel, 'theme.json')];
    const found = tries.find(isFile);
    if (!found) throw new Error('no theme "' + name + '": not a name in ' + themesDir + ' and no file ' + path.resolve(from, rel));
    return found;
  };
  // one theme file's own keys, checked against the default theme (def); only: the groups this file may set
  const checkFile = (own, def, file, only = GROUPS) => {
    const bad = why => { throw new Error('theme ' + file + ': ' + why); };
    const walk = (o, d, at) => { for (const [k, v] of Object.entries(o)) { const w = at + k;
      if (w === 'grade.split') { if (v !== null && !(isObj(v) && Object.keys(v).sort().join() === 'highlights,shadows,strength' && isHex(v.shadows) && isHex(v.highlights) && isNum(v.strength) && v.strength >= 0 && v.strength <= 1)) bad('grade.split is null or { "shadows": "#rrggbb", "highlights": "#rrggbb", "strength": 0 to 1 }'); continue; }
      if (w === 'grade.tone') { if (!TONES.includes(v)) bad('grade.tone is one of ' + TONES.join(', ') + ', not ' + JSON.stringify(v)); continue; }
      if (w === 'furniture.plate.scrim') { if (!(isNum(v) && v >= 0 && v <= 1)) bad('furniture.plate.scrim is a number from 0 to 1, not ' + JSON.stringify(v)); continue; }
      if (w === 'type.fonts') { if (!(Array.isArray(v) && v.length && v.every(f => isObj(f) && isFamily(f.family) && isNum(f.weight) && f.weight >= 1 && f.weight <= 1000 && typeof f.file === 'string' && f.file && !/[\u0000-\u001f]/.test(f.file) && !path.isAbsolute(f.file) && !path.win32.isAbsolute(f.file) && !f.file.split(/[\\/]/).includes('..')))) bad('type.fonts is a list of { "family", "weight", "file" } with the file under the project\'s assets folder (a family is letters, digits, spaces and - _ . only; a weight is 1 to 1000)'); continue; }
      if (!has(d, k)) bad('unknown key ' + w + ' (the keys are those of ' + path.join(themesDir, DEFAULT + '.json') + ')');
      if (isObj(d[k])) { if (!isObj(v)) bad(w + ' must be an object'); walk(v, d[k], w + '.'); }
      else if (isHex(d[k])) { if (!isHex(v)) bad(w + ' must be a colour written #rrggbb, not ' + JSON.stringify(v)); }
      else if (isNum(d[k])) { if (!isNum(v)) bad(w + ' must be a number, not ' + JSON.stringify(v)); }
      else if (typeof d[k] === 'string') { if (typeof v !== 'string') bad(w + ' must be text, not ' + JSON.stringify(v)); } } };
    for (const [g, v] of Object.entries(own)) {
      if (g === 'name' || g === 'extends') { if (typeof v !== 'string') bad(g + ' must be text'); continue; }
      if (!GROUPS.includes(g)) bad('unknown group ' + g + ' (the groups are ' + GROUPS.join(', ') + ')');
      if (!only.includes(g)) bad('an episode\'s theme.json may set only the page tier (' + only.join(', ') + '), not ' + g + ': the trace and the sound belong to the project\'s theme');
      if (!isObj(v)) bad(g + ' must be an object');
      if (g === 'materials') { for (const [m, x] of Object.entries(v)) { if (!has(def.materials, m) && !OUTDOORS.includes(m)) bad('no library material ' + m + ' (they are ' + [...Object.keys(def.materials), ...OUTDOORS].join(', ') + ')');
        if (!isObj(x) || Object.keys(x).some(k => k !== 'tint' && k !== 'rough') || (x.tint !== undefined && !triple(x.tint)) || (x.rough !== undefined && !(isNum(x.rough) && Math.abs(x.rough) <= 1))) bad('materials.' + m + ' is { "tint": [r, g, b] linear and not negative, "rough": a shift between -1 and 1 }'); } }
      else if (g === 'lights') { for (const [id, x] of Object.entries(v)) if (!isObj(x) || Object.keys(x).join() !== 'rgb' || !triple(x.rgb)) bad('lights.' + id + ' is { "rgb": [r, g, b] } linear and not negative'); }
      else if (g === 'sky') { if (Object.keys(v).join() !== 'mood' || typeof v.mood !== 'string' || !v.mood) bad('sky is { "mood": "<a name of MOODS in world/outdoor.js>" }'); }
      else walk(v, def[g], g + '.');
    } };
  // contrast between two sRGB colours, as WCAG counts it (1 to 21)
  const lum = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4)); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  // a theme file with everything it extends under it: [resolved theme, files read]
  const readTheme = (file, def, chain = []) => {
    if (chain.includes(file)) throw new Error('theme ' + file + ' extends itself: ' + chain.join(' -> '));
    const own = plain(readThemeFile(file)); checkFile(own, def, file);
    const [base, files] = own.extends ? readTheme(findTheme(own.extends, path.dirname(file)), def, [...chain, file]) : [plain(def), []];
    // a theme that gives no name is called after its file (after its folder, when the file is theme.json)
    if (!own.name) own.name = path.basename(file, '.json') === 'theme' ? path.basename(path.dirname(file)) : path.basename(file, '.json');
    delete own.extends; return [lay(base, own), [...files, file]];
  };
  if (opt.theme === true || opt.theme === '') throw new Error('--theme needs a value: a theme\'s name or the path of a theme file');
  if (cfg.theme !== undefined && (typeof cfg.theme !== 'string' || !cfg.theme)) throw new Error('project.json "theme" must be a theme\'s name or the path of a theme file');
  const defaultFile = path.join(themesDir, DEFAULT + '.json'), ownFile = path.join(root, 'theme.json');
  const wanted = opt.theme ? String(opt.theme) : cfg.theme || (fs.existsSync(ownFile) ? ownFile : null);
  const themeCache = {};
  P.theme = (ep = '') => {
    if (themeCache[ep]) return themeCache[ep];
    const def = plain(readThemeFile(defaultFile)); delete def.extends;
    let [T, files] = wanted ? readTheme(findTheme(wanted, opt.theme ? process.cwd() : here), def) : [plain(def), []];
    if (!files.includes(defaultFile)) files = [defaultFile, ...files];
    const epFile = ep ? path.join(P.ep(ep), 'theme.json') : null;
    if (epFile && fs.existsSync(epFile)) { const own = plain(readThemeFile(epFile)); delete own.name; if (own.extends) throw new Error('theme ' + epFile + ': an episode\'s theme.json is laid over the project\'s theme and cannot extend another'); checkFile(own, def, epFile, PAGE_TIER); T = lay(T, own); files = [...files, epFile]; }
    const c = T.palette.contrast, ratio = contrast(T.palette.accent, c.against);
    if (ratio < c.accent_min) { const e = new Error('theme ' + T.name + ': the accent ' + T.palette.accent + ' has ' + ratio.toFixed(2) + ' to 1 contrast against ' + c.against + ', under the ' + c.accent_min + ' to 1 its palette.contrast asks'); e.refused = true; throw e; }
    T.project = { legacy: P.legacy.length > 0 };
    const rd = P.cfg.render;      // project.json "render": { "multisampling": 0..8 } (a number the page uses for its antialiasing; absent: the engine's own, 4 at pr 2, else 8)
    if (rd !== undefined) {
      if (!isObj(rd) || Object.keys(rd).some(k => k !== 'multisampling')) throw new Error('project.json "render" must be an object with the one key "multisampling"');
      if (rd.multisampling !== undefined) { if (!Number.isInteger(rd.multisampling) || rd.multisampling < 0 || rd.multisampling > 8) throw new Error('project.json render.multisampling must be a whole number from 0 to 8 (0: no antialiasing, every draw identical to the bit)'); T.project.multisampling = rd.multisampling; }
    }      // not a look: what the page must know about the project (a legacy film keeps the grain it was approved with)
    if (!ep) P.themeFiles = files;
    return (themeCache[ep] = T);
  };
  P.theme();
  return P;
}

// The bundle of one film's page. Imports of the engine's own libraries (three, postprocessing, tone) are always answered
// from the engine's node_modules, so a page never carries two copies; `legacy` paths and '@engine/...' go to the engine.
//
// Where the bundle is. Without a language it is <work>/<ep>/page.bundle.js, one file for every language of the film: two
// tools at work on two languages of one film (a gate of one, a capture of the other) then write the same file, and the
// page of one can load what the other has just built from sources edited in between. A tool that passes its language
// (bundle(P, ep, { lang }) and serve(P, ep, 0, { lang })) builds and serves <work>/<ep>/<lang>/page.bundle.js, its own.
// The capture, the second capture and shot.cjs do; with --nobuild they serve the file without a language, which is the
// one their caller built.
//
// The bundle is built into a temporary file beside its place and given its name by a rename, and only when it differs
// from the file that is already there. So a page that is loading the bundle at that moment (a capture, a gate, a sheet)
// never reads half a file, two tools that bundle the same film at the same moment both end with a whole one, and
// bundling a film that did not change writes nothing.
const sleepNow = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let bundlesBuilt = 0;

// Gives the finished temporary file the bundle's name. Windows refuses a rename while another program holds the old file
// without sharing it (a reader that is just then loading it): it is tried again for about three seconds.
function putInPlace(tmp, file) {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (attempt >= 30 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
        throw e;
      }
      sleepNow(100);
    }
  }
}

// A build that was killed half way left its temporary file: those of this bundle that are over an hour old are cleared.
function clearOldTemporaries(outfile) {
  const dir = path.dirname(outfile);
  const mine = path.basename(outfile) + '.';
  try {
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (name.startsWith(mine) && /\.\d+\.\d+\.tmp\.js$/.test(name) && Date.now() - fs.statSync(file).mtimeMs > 3600000) {
        fs.rmSync(file, { force: true });
      }
    }
  } catch (e) {
    // another run cleared it first
  }
}

const bundleFile = (P, ep, lang) => (lang ? P.out(ep, String(lang), 'page.bundle.js') : P.out(ep, 'page.bundle.js'));

async function bundle(P, ep, o = {}) {
  const esbuild = require('esbuild');
  const outfile = o.outfile || bundleFile(P, ep, o.lang);
  fs.mkdirSync(path.dirname(outfile), { recursive: true });
  const OWN = /^(three|postprocessing|tone)(\/|$)/;
  const plug = {
    name: 'engine',
    setup(b) {
      b.onResolve({ filter: /^@engine\// }, a => ({ path: path.join(o.engine || ENGINE, a.path.slice(8)) }));      // o.engine: a proof's changed copy of page/ and world/ (proof/pure.cjs --defect)
      b.onResolve({ filter: OWN }, async a => {
        if (a.pluginData && a.pluginData.own) {
          return undefined;
        }
        return b.resolve(a.path, { resolveDir: ENGINE, kind: a.kind, pluginData: { own: 1 } });
      });
      b.onResolve({ filter: /^\.\.?\// }, a => {
        const t = path.resolve(a.resolveDir, a.path);
        for (const [from, to] of P.legacy) {
          if (t === from) {
            return { path: to };
          }
          if (t.startsWith(from + path.sep)) {
            return { path: path.join(to, t.slice(from.length + 1)) };
          }
        }
        return undefined;
      });
    },
  };
  const tmp = outfile + '.' + process.pid + '.' + (++bundlesBuilt) + '.tmp.js';
  try {
    await esbuild.build({ entryPoints: [path.join(P.ep(ep), 'episode.js')], bundle: true, format: 'iife', outfile: tmp, logLevel: 'warning', absWorkingDir: P.root, plugins: o.plain ? [] : [plug] });
    const built = fs.readFileSync(tmp);
    let same = false;
    try {
      same = built.equals(fs.readFileSync(outfile));
    } catch (e) {
      same = false;                                   // no bundle there yet
    }
    if (!same) {
      putInPlace(tmp, outfile);
    }
  } finally {
    fs.rmSync(tmp, { force: true });
    clearOldTemporaries(outfile);
  }
  return outfile;
}

// The local server of one film's page.
//   /                 the page (page/page.html)            /page.bundle.js   the film's bundle, from the work folder
//                                                                            (o.lang: that language's own, see bundle())
//   /theme.json       the film's resolved theme (P.theme(ep)): what every look value on the page comes from
//   /theme.set.js     the same theme as a script (window.__theme = {...}), which page.html loads before the bundle, so the
//                     theme is there before any of the film's code runs
//   /assets/...       the project's assets                 /ep/...           the film's own folder (scripts, clock, cues)
//   /plates/<lang>/   its path-traced frames               anything else     a file of the engine's page folder
// The theme is read and checked before the server starts: a broken theme stops the tool, it never reaches a page.
function serve(P, ep, port = 0, o = {}) {
  const inside = (f, d) => { const r = path.relative(d, f); return !r.startsWith('..') && !path.isAbsolute(r); };
  const theme = JSON.stringify(P.theme(ep));
  const pageBundle = bundleFile(P, ep, o.lang);
  return new Promise(res => {
    const s = http.createServer((q, r) => {
      let u; try { u = decodeURIComponent(q.url.split('?')[0]); } catch (e) { r.writeHead(400); return r.end('bad address'); }      // an address that cannot be decoded (a file name with a bare %) is that request's error, not the tool's end
      const seg = u.split('/');
      const send = (type, body) => { r.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); r.end(body); };
      if (u === '/theme.json') return send(MIME['.json'], theme);
      if (u === '/theme.set.js') return send(MIME['.js'], 'window.__theme = ' + theme + ';\n');
      let f, d;
      if (u === '/') { d = path.join(ENGINE, 'page'); f = path.join(d, 'page.html'); }
      else if (u === '/page.bundle.js') { d = P.work; f = pageBundle; }
      else if (u.startsWith('/assets/')) { d = P.assets; f = path.join(d, u.slice(8)); }
      else if (u.startsWith('/ep/')) { d = P.ep(ep); f = path.join(d, u.slice(4)); }
      else if (u.startsWith('/plates/')) { d = P.plates(ep, seg[2]); f = path.join(d, ...seg.slice(3)); }
      else { d = path.join(ENGINE, 'page'); f = path.join(d, u); }
      if (!inside(f, d)) { r.writeHead(403); return r.end(); }
      fs.readFile(f, (e, b) => {
        if (!e) return send(MIME[path.extname(f)] || 'application/octet-stream', b);
        // Three files a page asks for that a film need not have. The page takes each answer below exactly as it takes
        // "not found" (no cue table, no plates of that shot, no icon), but the browser writes no error line for it, so a
        // film in a language without cues.json, or a film without plates, does not fail page_loads on a file it never needed.
        if (/^\/ep\/[^/]+\/cues\.json$/.test(u)) return send(MIME['.json'], '{}');
        if (/^\/plates\/[^/]+\/[^/]+\/manifest\.json$/.test(u) || u === '/favicon.ico') { r.writeHead(204, { 'cache-control': 'no-store' }); return r.end(); }
        r.writeHead(404); r.end('not found ' + u);
      });
    }).listen(port, '127.0.0.1', () => res(s));
  });
}

// The browser every tool draws with. chrome() is the browser as it always was (the series' frames were drawn with it).
// chrome({ steady: true }) is the browser for the frames of a NEW project (tools/captura.cjs, tools/shot.cjs and
// proof/pure.cjs ask for it when the project has no `legacy`). It differs in two things, both measured on 26 Dec 2026
// (Windows 11, RTX 2080 Ti, Chrome):
//
// 1 The graphics backend. With Chrome's default on Windows, ANGLE on Direct3D 11 (which the doctor also writes into
//   machine.json "browser_args"), the page's last pass, the grade, came out in two ways for the same frame, the same
//   commands and the same inputs, one or the other from draw to draw: 77 pixels of a frame's 8.3 million one level
//   apart, spread over the whole picture (the "unsteady draws"). The buffers the grade reads were the same to the bit in
//   both; a pass that only copies came out one way; the grade alone, even with the tone map as its only effect, came
//   out two ways. So below the page the same shader is run in two forms that round differently. Over plates, after a
//   run of jumps between two shots, the second form came in one draw of two.
//   On Direct3D 11 on 12 (--use-angle=d3d11on12) the template film came out one way: 0 of 480 compared pictures
//   another way, three runs of proof/pure.cjs --strict, raster and plates, and the picture is the default's but for one
//   to three pixels of a frame by one level. That is the steady backend on Windows.
//   It is not the end of it. On a film of boxes with glass (explicador_ania, frame 7830) one frame of fifteen still
//   came out with single pixels one level apart from draw to draw (3 of 150 compared pictures in one run, none in
//   another); the default backend gave that frame another way on every one of 30 draws. Vulkan gave it one way 30
//   times of 30, but with Vulkan the page's own text over the canvas is unsteady (the template film: 213 of 480
//   compared pictures came out another way, up to 4 levels in the headline) and its textures are filtered a little
//   differently; with OpenGL the browser at times cannot take a picture at all. So: Direct3D 11 on 12.
//   machine.json "steady_backend": one name or a list tried in order ("d3d11on12", "vulkan", "gl"), or "default" for
//   the browser as it is; the variable FILM_STEADY_BACKEND wins over it (for a proof). It is given to the browser after
//   the machine's "browser_args", so for these frames it is the one that counts. A backend the browser cannot draw
//   with on the graphics card (an old Windows, a card without Direct3D 12) is skipped with a line on stderr. On Linux
//   and macOS no backend is asked for (nothing was measured there).
//
// 2 2D canvases are drawn in software (--disable-accelerated-2d-canvas), on every system. The words a world writes
//   into its textures (world/world.js marked()) are drawn on a 2D canvas; when the graphics card draws that canvas, the
//   texture made from it came out a little different on every page (explicador_ania, a film with large signs: one
//   frame on four pages gave four pictures, 80 pixels by one level along the words, and proof/pure.cjs failed 129 of
//   150 pictures; in software four pages gave one picture and the proof passes). The picture of the canvas that goes
//   to the path tracer (window.__set) was the same on every page either way.
//
// A legacy film keeps chrome(): its delivered frames were drawn with it (proof/theme.cjs).
const BROWSER_ARGS = ['--enable-gpu', '--ignore-gpu-blocklist', '--force-color-profile=srgb', '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'];
// The backends to try for the steady browser, best first; an empty list: the browser as it is.
const STEADY_DEFAULT = { win32: ['d3d11on12'] };
function steadyBackends(M) {
  const asked = process.env.FILM_STEADY_BACKEND || M.steady_backend;
  const list = asked === undefined || asked === null || asked === '' ? (STEADY_DEFAULT[process.platform] || []) : [].concat(asked).join(',').split(',').map(x => x.trim()).filter(Boolean);
  return list.filter(x => x !== 'default');
}
async function chrome(o = {}) {
  const { chromium } = require('playwright'), M = machine();
  const launch = more => chromium.launch({ channel: M.browser_channel || 'chrome', headless: true, args: [...BROWSER_ARGS, ...(M.browser_args || []), ...more] });
  if (!o.steady) {
    return launch([]);
  }
  const STEADY_ARGS = ['--disable-accelerated-2d-canvas'];
  for (const backend of steadyBackends(M)) {
    const browser = await launch([...STEADY_ARGS, '--use-angle=' + backend, ...(backend === 'vulkan' ? ['--enable-features=Vulkan'] : [])]);
    let renderer = '';
    try {
      const p = await browser.newPage();
      renderer = await p.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2'), e = gl && gl.getExtension('WEBGL_debug_renderer_info'); return gl ? String(e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : ''; });
      await p.close();
    } catch (e) {
      renderer = '';
    }
    const named = { d3d11on12: /11on12/i, vulkan: /vulkan/i, gl: /opengl/i }[backend];
    if (renderer && !/swiftshader|llvmpipe|software|basic render/i.test(renderer) && (!named || named.test(renderer))) {
      browser.__backend = backend;
      return browser;
    }
    await browser.close().catch(() => {});
    process.stderr.write('the browser does not draw on the graphics card with the backend ' + backend + ' (it says: ' + (renderer || 'no WebGL') + '): trying the next (tools/lib.cjs chrome)\n');
  }
  return launch(STEADY_ARGS);                          // the machine's own backend: a frame may come out in more than one way
}

async function open(br, port, q = {}) { const p = await br.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 }); const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 400))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
  // A page whose script stops with an error before boot() runs never says ready and never says error: every tool would wait
  // out the ten minutes below and say nothing. So once the page has thrown, it is given STUCK_MS more to say either; if it
  // says neither, the wait ends with the page's own error. (A film that throws and still becomes ready is not stopped here:
  // the gate's page_loads reports its error.)
  const STUCK_MS = 30000; let stuckTimer = null, waitOver = false;
  const stuck = new Promise((_, rej) => p.once('pageerror', e => { if (waitOver) return; stuckTimer = setTimeout(() => rej(new Error('page: its script stopped with an error and the film never became ready: ' + String(e.message).slice(0, 400))), STUCK_MS); }));
  stuck.catch(() => { });
  await p.goto(`http://127.0.0.1:${port}/?` + Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => k + '=' + v).join('&'));
  const ready = p.waitForFunction(() => window.__ready || window.__error, null, { timeout: 600000 });      /* the options are the THIRD argument: as the second they are taken for the page function's argument and the wait falls back to 30 s (the series fixed this on 19 Dec) */
  ready.catch(() => { });
  try { await Promise.race([ready, stuck]); } finally { waitOver = true; clearTimeout(stuckTimer); }
  const err = await p.evaluate(() => window.__error); if (err) throw new Error('page: ' + err + ' ' + errs.join(' | ')); p.__errs = errs; return p; }

// ---- One frame, the way the capture makes it. tools/captura.cjs, tools/shot.cjs and proof/pure.cjs all draw through
// these, so what the proof shows of a frame holds for the frame the capture writes.
//   loadFonts(page)       every font the page declares is loaded and the page reports them loaded; returns how many.
//                         (The series, 24 Dec 2026: the plate behind a caption is sized once, and with a font still
//                         loading it came out 7 px lower, a wrong picture no check caught.) A font that cannot be
//                         loaded is an error.
//   warmUp(page, t)       the first frames a page draws can lack what is still being uploaded: WARM_UP_SEEKS draws of
//                         the frame at t, each with a small picture taken and thrown away
//   seekTo(page, t)       the page draws the film at t seconds; returns { shot, plate } (plate: over a path-traced
//                         plate). The canvas is read back (one pixel) before the draw and after it, so the graphics
//                         card is done with the page's earlier work when the frame begins and has finished the frame
//                         before its picture is asked for. Why: the same frame, drawn by the same commands, came out in
//                         more than one way at random: a dozen pixels over the whole picture one level apart, in the
//                         canvas itself. It happens when the browser's own work for a picture (a screenshot) runs
//                         while the card draws the page: a page that takes no picture drew one frame 200 times the same
//                         under load. Measured on the template film, frame 30, 26 Dec 2026, RTX 2080 Ti, three other
//                         browsers drawing: no read 14 of 60 draws came out the other way, a read after 11 of 60, a
//                         read before 26 of 150, both 5 of 550. gl.finish() and waiting animation frames do nothing.
//                         The read that counts is the one right before the draw, after the plate has loaded, and
//                         that is the page's own (page/engine.js "A settled card": none of 200 draws the other way
//                         over plates, where the reads here left 9 of 100). The reads here stay for pages bundled
//                         from an older copy of the page. It is rare now, not impossible: proof/pure.cjs tells such
//                         a draw from a frame that depends on its history by drawing the same history again.
//   picture(page, file)   the JPEG of what the page shows now, as the film's frames are kept (quality 96); with a file
//                         it is written there; the bytes are returned. A third argument { png: true } takes a PNG (proof/pure.cjs: lossless)
const WARM_UP_SEEKS = 4;
async function loadFonts(page) {
  const fonts = await page.evaluate(async () => {
    const faces = [...document.fonts];
    const results = await Promise.allSettled(faces.map(f => f.load()));
    await document.fonts.ready;
    return {
      status: document.fonts.status,
      count: faces.length,
      failed: faces.filter((f, i) => results[i].status === 'rejected' || f.status === 'error').map(f => f.family + ' ' + f.weight),
    };
  });
  if (fonts.failed.length) {
    throw new Error('fonts that cannot be loaded: ' + fonts.failed.join(', ') + ' (the page would draw its text in another font)');
  }
  if (fonts.status !== 'loaded') {
    throw new Error('the page\'s fonts are not loaded (document.fonts.status is ' + fonts.status + ')');
  }
  return fonts.count;
}
async function seekTo(page, t) {
  return page.evaluate(async x => {
    const canvas = document.getElementById('c');
    const gl = canvas && (canvas.getContext('webgl2') || canvas.getContext('webgl'));      // the context the page already has
    const read = () => {
      if (gl) {
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      }
    };
    read();
    await window.__seek(x);
    read();
    return { shot: window.__state.id, plate: !!window.__state.plate };
  }, t);
}
async function picture(page, file, o = {}) {
  return page.screenshot({ ...(file ? { path: file } : {}), ...(o.png ? { type: 'png' } : { type: 'jpeg', quality: 96 }) });
}
async function warmUp(page, t) {
  for (let k = 0; k < WARM_UP_SEEKS; k++) {
    await seekTo(page, t);
    await page.screenshot({ type: 'jpeg', quality: 50 });
  }
}

module.exports = { ENGINE, machine, systemDefaults, project, bundle, bundleFile, serve, chrome, open, args, readJSON, mainLang, steadyBackends, STEADY_DEFAULT, loadFonts, warmUp, seekTo, picture, WARM_UP_SEEKS };
