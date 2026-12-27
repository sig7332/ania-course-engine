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
//   legacy    {"<path in the project>": "<path in the engine>"}: imports that point into the project are answered from
//             the engine instead. It lets sources written against the series' layout (../../lib/engine.js,
//             ../../cast/world.js) run on this engine unchanged.
// A film written for the engine imports it by name instead: import { boot } from '@engine/page/engine.js'.
const http = require('http'), fs = require('fs'), path = require('path');
const ENGINE = path.resolve(__dirname, '..'), MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.exr': 'application/octet-stream', '.hdr': 'application/octet-stream', '.u16': 'application/octet-stream' };
const args = () => { const a = process.argv.slice(2); return { pos: a.filter(x => !x.startsWith('--')), opt: Object.fromEntries(a.filter(x => x.startsWith('--')).map(x => { const [k, ...v] = x.slice(2).split('='); return [k, v.length ? v.join('=') : true]; })) }; };
const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8'));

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

function project(opt = {}) { let p = path.resolve(opt.project || process.env.FILM_PROJECT || process.cwd()); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'project.json');
  const cfg = fs.existsSync(p) ? readJSON(p) : {}, here = path.dirname(p), abs = (v, d) => path.resolve(here, v === undefined ? d : v);
  const root = abs(cfg.root, '.'), P = { file: fs.existsSync(p) ? p : null, cfg, root, work: path.resolve(opt.work || (cfg.work ? abs(cfg.work) : path.join(root, 'out'))) };
  const fill = (s, ep, lang) => path.resolve(here, s.replace(/\{work\}/g, P.work).replace(/\{root\}/g, root).replace(/\{ep\}/g, ep).replace(/\{lang\}/g, lang));
  P.episodes = cfg.episodes ? abs(cfg.episodes) : path.join(root, 'episodes'); P.assets = cfg.assets ? abs(cfg.assets) : path.join(root, 'assets');
  P.ep = ep => path.join(P.episodes, ep); P.out = (ep, ...r) => path.join(P.work, ep, ...r);
  P.plates = (ep, lang) => fill(cfg.plates || '{work}/{ep}/{lang}/plates', ep, lang);
  P.legacy = Object.entries(cfg.legacy || {}).map(([from, to]) => [path.resolve(root, from), path.resolve(ENGINE, to)]);
  if (!fs.existsSync(P.episodes)) throw new Error('no episodes folder at ' + P.episodes + ' (give --project=<project.json or its folder>)');
  return P; }

// The bundle of one film's page. Imports of the engine's own libraries (three, postprocessing, tone) are always answered
// from the engine's node_modules, so a page never carries two copies; `legacy` paths and '@engine/...' go to the engine.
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

async function bundle(P, ep, o = {}) {
  const esbuild = require('esbuild');
  const outfile = o.outfile || P.out(ep, 'page.bundle.js');
  fs.mkdirSync(path.dirname(outfile), { recursive: true });
  const OWN = /^(three|postprocessing|tone)(\/|$)/;
  const plug = {
    name: 'engine',
    setup(b) {
      b.onResolve({ filter: /^@engine\// }, a => ({ path: path.join(ENGINE, a.path.slice(8)) }));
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

function serve(P, ep, port = 0) { const inside = (f, d) => { const r = path.relative(d, f); return !r.startsWith('..') && !path.isAbsolute(r); };
  return new Promise(res => { const s = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]), seg = u.split('/'); let f, d;
    if (u === '/') { d = path.join(ENGINE, 'page'); f = path.join(d, 'page.html'); } else if (u === '/page.bundle.js') { d = P.work; f = P.out(ep, 'page.bundle.js'); }
    else if (u.startsWith('/assets/')) { d = P.assets; f = path.join(d, u.slice(8)); } else if (u.startsWith('/ep/')) { d = P.ep(ep); f = path.join(d, u.slice(4)); }
    else if (u.startsWith('/plates/')) { d = P.plates(ep, seg[2]); f = path.join(d, ...seg.slice(3)); } else { d = path.join(ENGINE, 'page'); f = path.join(d, u); }
    if (!inside(f, d)) { r.writeHead(403); return r.end(); }
    fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end('not found ' + u); } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(b); }); }).listen(port, '127.0.0.1', () => res(s)); }); }

async function chrome() { const { chromium } = require('playwright'), M = machine(); return chromium.launch({ channel: M.browser_channel || 'chrome', headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--force-color-profile=srgb', '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', ...(M.browser_args || [])] }); }
async function open(br, port, q = {}) { const p = await br.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 }); const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 400))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
  await p.goto(`http://127.0.0.1:${port}/?` + Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => k + '=' + v).join('&')); await p.waitForFunction(() => window.__ready || window.__error, null, { timeout: 600000 });      /* the options are the THIRD argument: as the second they are taken for the page function's argument and the wait falls back to 30 s (the series fixed this on 19 Dec) */ const err = await p.evaluate(() => window.__error); if (err) throw new Error('page: ' + err + ' ' + errs.join(' | ')); p.__errs = errs; return p; }
module.exports = { ENGINE, machine, systemDefaults, project, bundle, serve, chrome, open, args, readJSON };
