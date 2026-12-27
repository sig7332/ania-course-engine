// Captures a film frame by frame from its page.
//
//   node tools/captura.cjs <ep> [--project=..] [--lang=<language, default: main_lang of the project>] [--from=0] [--to=all] [--workers=3] [--pr=2] [--plates=0]
//                               [--force] [--notype] [--dir=<folder>] [--nobuild] [--work=<folder>] [--theme=<name or path>] [--raster]
//   -> <work>/<ep>/<lang>/frames/f_00000.jpg ...   (--notype: <work>/<ep>/<lang>/clean/)
//   stdout: ONE line of JSON {ep, lang, from, to, frames, captured, kept, plate, raster, seconds, dir, fonts, messages};
//           progress ("@progress {done,total}", read by tools/job.cjs) and the human summary go to stderr.
//   exit 0 done, 1 failed ({"error"}).
//
// Frame n is the film at n/fps s: any range can be redone alone. In a new project a frame is the same picture whatever the
// page drew before it (page/engine.js "Any history"; proof/pure.cjs), so a frame drawn again alone sits among its
// neighbours as the first capture would have made it. A legacy film's grain still depends on what its worker drew before.
// A new project's frames are drawn by a browser on the steady graphics backend (lib.cjs chrome({ steady })), where one
// frame comes out one way; a legacy film keeps the default backend its delivered frames were drawn with.
// The page's bundle is this language's own, <work>/<ep>/<lang>/page.bundle.js (lib.cjs bundle()); with --nobuild the page
// is served the film's bundle without a language, <work>/<ep>/page.bundle.js, as the caller built it.
// A frame is STAMPED with what it was made from, a path-traced plate 'p' or the page's own raster 'r', in frames.json
// ({"<frame>": "p"|"r"}). Run it again after more plates arrive and only the frames whose plate is new are captured again.
// frames.inputs.json records the inputs of each JPEG. Older captures keep their stamps and get a baseline on first use.
// --notype hides the type layer (headlines, labels, pins) and keeps the cues: clean pictures for a cut-down in another language.
// --from and --to are frame numbers. The frames are shared out to the workers in equal consecutive parts, as always.
//
// FONTS (the series, 24 Dec 2026): the plate behind a caption is sized once, and with a font still loading it came out
// 7 px lower, a wrong picture no check caught. So before the first frame every font of the page is loaded and the page
// must say that its fonts are loaded (document.fonts.status === 'loaded'); a font that cannot be loaded fails the capture.
//
// PLATES ASKED FOR (26 Dec 2026): a film that has a path-traced export (<work>/<ep>/<lang>/cy/shots) in a project that traces
// plates (pipeline.trace is not "none") is expected to be captured over them. When none of its shots has the plates'
// manifest.json, the page would draw every frame as raster and say so in one summary line; the capture refuses instead (exit 1,
// one line naming the missing manifest and the command that writes it). --raster (or --plates=0) says the capture is meant
// to be raster: it is made as before. plateRefusal() below is the decision, without a browser.
//
// frames.json is written whole (a temporary file, then a rename), so a capture that is stopped never leaves half a record.
// A frames.json that cannot be read (written by another tool, or damaged) fails the capture unless --force: frames are
// never kept on the word of a record that cannot be read.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ENGINE, project, bundle, bundleFile, serve, chrome, open, args, readJSON, loadFonts, warmUp, seekTo, picture, mainLang } = require('./lib.cjs');

const OPTIONS = ['project', 'work', 'theme', 'lang', 'from', 'to', 'workers', 'pr', 'plates', 'force', 'notype', 'dir', 'nobuild', 'raster'];
const FLAGS = ['force', 'notype', 'nobuild', 'raster'];
const USAGE = 'usage: node tools/captura.cjs <ep> [--project=..] [--lang=<language, default: main_lang of the project>] [--from=0] [--to=all] [--workers=3] [--pr=2] [--plates=0] [--force] [--notype] [--dir=<folder>] [--nobuild] [--raster]';
const MIN_FRAME_BYTES = 2000;   // a file smaller than this is not a picture
const SAVE_EVERY = 500;         // captured frames between two writes of frames.json
const PROGRESS_EVERY = 100;     // frames seen between two progress lines

const say = text => process.stderr.write(text + '\n');

function readOptions() {
  const { pos, opt } = args();
  for (const k of Object.keys(opt)) {
    if (!OPTIONS.includes(k)) {
      throw new Error('no such option: --' + k + '. ' + USAGE);
    }
    if (opt[k] === true && !FLAGS.includes(k)) {
      throw new Error('--' + k + ' needs a value (--' + k + '=...). ' + USAGE);
    }
  }
  if (pos.length !== 1) {
    throw new Error('one episode, and every option written --name=value. ' + USAGE);
  }
  return { ep: pos[0], opt };
}

function writeWhole(file, text) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

// The decision: null when the capture may go on, else the one line that refuses it. Pure but for the listing it is given.
//   asked    { raster: --raster given, plates: the --plates value, trace: the project's pipeline.trace }
//   shots    the ids of the film's path-traced shots (its cy/shots), [] when it has no export
//   manifest id -> the path of that shot's manifest.json when it is there, else null
function plateRefusal({ ep, lang, project: projectFile, asked, shots, manifest }) {
  if (asked.raster || String(asked.plates) === '0' || asked.trace === 'none' || !shots.length) {
    return null;                                       // a raster capture, or a film with no plates to expect
  }
  if (shots.some(id => manifest(id))) {
    return null;
  }
  return 'plates are expected for ' + ep + ' ' + lang + ' (' + shots.length + ' path-traced shots) but no shot has a plate manifest (first missing: ' + manifest.expected(shots[0]) + '): '
    + 'write it with python cycles/manifest.py ' + ep + ' ' + lang + ' --project=' + (projectFile || '<project.json>') + ' --complete [--window=a,b], or capture raster frames on purpose with --raster';
}

function shotIds(P, ep, lang) {
  const dir = path.join(P.work, ep, lang, 'cy', 'shots');
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => {
    try {
      return String(readJSON(path.join(dir, f)).id || path.basename(f, '.json'));
    } catch (e) {
      return path.basename(f, '.json');
    }
  });
}

function filmInputs(P, ep, lang, own, settings) {
  const h = crypto.createHash('sha1').update(JSON.stringify([ep, lang, settings, P.theme(ep), !!P.legacy.length]));
  h.update(fs.readFileSync(bundleFile(P, ep, own.lang))).update(fs.readFileSync(path.join(ENGINE, 'page', 'page.html')));
  for (const dir of [P.ep(ep), path.join(P.ep(ep), lang)]) {
    for (const name of ['script.json', 'time.json', 'cues.json', 'spoken.json', 'plan.json']) {
      const f = path.join(dir, name);
      if (fs.existsSync(f)) h.update(name).update(fs.readFileSync(f));
    }
  }
  return h.digest('hex');
}

// The page may blend two neighbours during a flowing breath. Follow the same thresholds and availability.
function plateInputs(dir, shot, state, man, cache) {
  const fw = state.tw * 30, fl = Math.floor(fw + 1e-6), mx = fw - fl;
  const have = f => f >= shot.f0 && f <= shot.f1 && (!man.have || man.have[f - shot.f0]);
  const frames = mx > 1e-4 && mx < 1 - 1e-4 && have(fl) && have(fl + 1) ? [fl, fl + 1] : [state.f];
  return frames.map(f => {
    const base = path.join(dir, shot.id, 'f_' + String(f - shot.f0).padStart(5, '0'));
    if (!cache.has(base)) {
      const h = crypto.createHash('sha1').update(fs.readFileSync(base + '.exr'));
      for (const ext of ['.h', '.inputs']) if (fs.existsSync(base + ext)) h.update(fs.readFileSync(base + ext));
      cache.set(base, h.digest('hex'));
    }
    return cache.get(base);
  }).join('/');
}

async function main() {
  const { ep, opt } = readOptions();
  const P = project(opt);
  const lang = opt.lang || mainLang(P);               // --lang, else the project's main one
  const platesDir = P.plates(ep, lang);
  const manifest = id => { const f = path.join(platesDir, id, 'manifest.json'); return fs.existsSync(f) ? f : null; };
  manifest.expected = id => path.join(platesDir, id, 'manifest.json');
  const refused = plateRefusal({ ep, lang, project: P.file, asked: { raster: !!opt.raster, plates: opt.plates, trace: (P.cfg.pipeline || {}).trace }, shots: shotIds(P, ep, lang), manifest });
  if (refused) {
    throw new Error(refused);
  }
  const own = opt.nobuild ? {} : { lang };            // this language's own bundle, unless the caller built the film's
  if (!opt.nobuild) {
    await bundle(P, ep, own);
  } else if (!fs.existsSync(bundleFile(P, ep))) {
    throw new Error('--nobuild serves the film\'s bundle as its caller built it, and there is none at ' + bundleFile(P, ep) + ': leave --nobuild out');
  }
  const T = readJSON(path.join(P.ep(ep), lang, 'time.json'));
  const fps = T.fps || 30;
  const dir = opt.dir ? path.resolve(opt.dir) : P.out(ep, lang, opt.notype ? 'clean' : 'frames');
  fs.mkdirSync(dir, { recursive: true });
  const stampFile = path.join(dir, 'frames.json');
  let how = {};
  if (fs.existsSync(stampFile)) {
    try {
      how = readJSON(stampFile);
    } catch (e) {
      how = null;
    }
    if (!how || typeof how !== 'object' || Array.isArray(how)) {
      if (!opt.force) {
        throw new Error('the record of the frames cannot be read (' + stampFile + '): move it aside, or capture with --force; every frame is then drawn again');
      }
      how = {};                                        // --force draws every frame again anyway
    }
  }
  // The look the frames were drawn with (the film's theme), beside their record. Frames drawn with another look are not
  // kept: their stamps are dropped, so every one of them is drawn again, in this run or in a later one. A folder of
  // frames from before this record existed has none: it is taken to be of the look of today and nothing is drawn again.
  const lookFile = path.join(dir, 'frames.look.json');
  const look = { theme: P.theme(ep).name, look: crypto.createHash('sha1').update(JSON.stringify(P.theme(ep))).digest('hex').slice(0, 16) };
  let lookWas = null;
  try {
    lookWas = readJSON(lookFile);
  } catch (e) {
    lookWas = null;
  }
  if (lookWas && lookWas.look !== look.look && Object.keys(how).length) {
    process.stderr.write('the frames in ' + dir + ' were drawn with another look (theme ' + lookWas.theme + ', now ' + look.theme + '): every frame is drawn again\n');
    how = {};
    fs.writeFileSync(stampFile, '{}');
  }
  fs.writeFileSync(lookFile, JSON.stringify(look));
  const settings = { pr: +(opt.pr || 2), lang, plates: opt.raster || String(opt.plates) === '0' ? 0 : 1 };
  const film = filmInputs(P, ep, lang, own, { ...settings, notype: !!opt.notype });
  const inputFile = path.join(dir, 'frames.inputs.json'), cache = new Map();
  let inputs;
  try { inputs = readJSON(inputFile); } catch (e) {
    inputs = {};
    if (e.code === 'ENOENT') for (const f of Object.keys(how)) inputs[f] = null;
  }
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) inputs = {};
  function save() {
    writeWhole(inputFile, JSON.stringify(inputs));
    writeWhole(stampFile, JSON.stringify(how));
  }
  const from = +(opt.from || 0);
  const to = +(opt.to || T.frames);
  const workers = +(opt.workers || 3);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || !Number.isInteger(workers) || workers < 1) {
    throw new Error('--from, --to and --workers are whole numbers, with from < to (got ' + opt.from + ', ' + opt.to + ', ' + opt.workers + ')');
  }
  const total = to - from;
  const per = Math.ceil(total / workers);
  const server = await serve(P, ep, 0, own);
  const started = Date.now();
  let seen = 0;
  let captured = 0;
  let fontCount = 0;
  const messages = [];
  const browsers = [];

  async function worker(w) {
    const a = from + w * per;
    const b = Math.min(to, a + per);
    if (a >= b) {
      return;
    }
    const browser = await chrome({ steady: !P.legacy.length });      // a new project's frames are drawn through the steady backend (lib.cjs chrome)
    browsers.push(browser);
    const page = await open(browser, server.address().port, settings);
    if (opt.notype) {
      await page.addStyleTag({ content: '#type>div:not(.cue){visibility:hidden!important}' });
    }
    fontCount = await loadFonts(page);
    await warmUp(page, a / fps);
    const resources = await page.evaluate(() => performance.getEntriesByType('resource').map(r => new URL(r.name))
      .filter(u => u.origin === location.origin && u.pathname.startsWith('/assets/')).map(u => decodeURIComponent(u.pathname.slice(8))));
    const h = crypto.createHash('sha1').update(film);
    for (const name of [...new Set(resources)].sort()) {
      const file = path.resolve(P.assets, name), rel = path.relative(P.assets, file);
      if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(file)) h.update(name).update(fs.readFileSync(file));
    }
    const source = h.digest('hex');
    const shots = new Map((await page.evaluate(() => window.__shots)).map(s => [s.id, s]));
    const manifests = new Map();
    for (let f = a; f < b; f++) {
      const file = path.join(dir, 'f_' + String(f).padStart(5, '0') + '.jpg');
      const has = fs.existsSync(file) && fs.statSync(file).size > MIN_FRAME_BYTES;
      seen++;
      if (seen % PROGRESS_EVERY === 0) {
        say('@progress ' + JSON.stringify({ done: seen, total }));
      }
      const { shot, plate } = await seekTo(page, f / fps);
      const stamp = plate ? 'p' : 'r';
      let identity = source;
      if (plate) {
        if (!manifests.has(shot)) manifests.set(shot, readJSON(manifest.expected(shot)));
        const state = await page.evaluate(() => window.__state);
        identity += '/' + plateInputs(platesDir, shots.get(shot), state, manifests.get(shot), cache);
      }
      if (has && !opt.force && how[f] === stamp && (inputs[f] === null || inputs[f] === identity)) {
        inputs[f] = identity;
        continue;                                      // made from the same thing it would be made from now
      }
      if (has && !opt.force && how[f] === 'p' && stamp === 'r' && settings.plates
          && (inputs[f] === null || String(inputs[f]).startsWith(source + '/'))) {
        continue;                                      // the plate was cleared away since; the film is the same, and the page's raster is no better
      }
      writeWhole(file, await picture(page));
      how[f] = stamp;
      inputs[f] = identity;
      captured++;
      if (captured % SAVE_EVERY === 0) {
        save();
      }
    }
    messages.push(...page.__errs);
    await browser.close();
  }

  try {
    await Promise.all(Array.from({ length: workers }, (_, w) => worker(w)));
  } finally {
    save();                                           // what was captured before a failure keeps its stamp
    server.close();
    await Promise.all(browsers.map(b => b.close().catch(() => {})));
  }

  const inRange = Object.entries(how).filter(([f]) => +f >= from && +f < to);
  const plate = inRange.filter(([, x]) => x === 'p').length;
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const unique = [...new Set(messages)].slice(0, 5);
  say('captured ' + captured + ' frames in ' + (seconds / 60).toFixed(1) + ' min (' + (captured ? (seconds / captured).toFixed(2) : 0) + ' s a frame); of frames '
    + from + ' to ' + to + ', ' + plate + ' are path-traced and ' + (inRange.length - plate) + ' are the page\'s raster'
    + (unique.length ? '; page messages: ' + JSON.stringify(unique) : ''));
  process.stdout.write(JSON.stringify({ ep, lang, from, to, frames: total, captured, kept: total - captured, plate, raster: inRange.length - plate,
    seconds, dir, fonts: fontCount, messages: unique.map(m => m.slice(0, 160)) }) + '\n');
}

module.exports = { plateRefusal };

if (require.main === module) {
  main().catch(e => {
    say('CAPTURE FAILED ' + (e && e.stack || e));
    process.stdout.write(JSON.stringify({ error: String(e && e.message || e).split('\n')[0].slice(0, 600) }) + '\n');
    process.exit(1);
  });
}
