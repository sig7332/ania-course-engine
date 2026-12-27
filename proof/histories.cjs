// Proof that the tools which draw single frames and parts of a film make the files the whole capture makes:
// histories proof/pure.cjs does not try, through the tools themselves.
//
//   node proof/histories.cjs [--only=window,recapture,languages] [--keep]
//   Run it as a job (about three minutes with the sample film's plates):
//     node tools/job.cjs start --name=histories --dir=proof/work/jobs -- node proof/histories.cjs      then ONE wait
//   stdout: ONE line of JSON {pass, passed, failed: [..], cases: [..], unsteady, seconds}.   exit 0 all passed, 1 not.
//
// The film is the template film: the sample proof's project with its path-traced plates when it is there
// (proof/work/sample), read where it is; else a project made now from the template (the page's own raster). Everything
// this proof writes is under proof/work/histories.
//
//   window      tools/captura.cjs draws the whole film with three workers. Then windows that start in the middle of a
//               text's arrival, each with one worker on a page of its own: every frame of a window is the very file
//               the whole capture wrote.
//   recapture   tools/recapture.cjs is told (by a finder of this proof) that single frames spread over the film do not
//               belong: it moves each aside with a neighbour each side and has them drawn again. The folder is then,
//               file for file, the whole capture again.
//   languages   a copy of the template with a second language: frames of the first language, then a look and a capture
//               in the second in the same work folder, then the first language's frames again: the same files.
//
// A frame that is not the same file is drawn again alone, up to three times: when one of those draws is the whole
// capture's file, the difference was not the history ("unsteady", counted; page/engine.js "A settled card"); when none
// is, the case fails and names the frame.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const lib = require('../tools/lib.cjs');

const EP = 'e01_demo';
const LANG = 'es';
const WORK = path.join(lib.ENGINE, 'proof', 'work', 'histories');
const SAMPLE = path.join(lib.ENGINE, 'proof', 'work', 'sample');
const AGAIN = 3;
const say = text => process.stderr.write(text + '\n');
const nameOf = f => 'f_' + String(f).padStart(5, '0') + '.jpg';

const results = [];
let unsteady = 0;
function check(what, ok, got) {
  results.push({ what, ok: !!ok });
  say((ok ? '  ok    ' : '  FAIL  ') + what + (ok || got === undefined ? '' : '\n        got: ' + String(typeof got === 'string' ? got : JSON.stringify(got)).slice(0, 700)));
}

function tool(rel, args) {
  const r = spawnSync(process.execPath, [path.join(lib.ENGINE, rel), ...args], { cwd: lib.ENGINE, encoding: 'utf8', maxBuffer: 1 << 26 });
  let json = null;
  try {
    json = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop());
  } catch (e) {
    json = null;
  }
  return { code: r.status, json, err: String(r.stderr || '').trim().split(/\r?\n/).slice(-3).join(' | ') };
}

// The sample film seen through a project file of this proof: its sources and plates are read where they are.
function sampleView() {
  const film = path.join(SAMPLE, 'episodes', EP, 'episode.js');
  let source = SAMPLE;
  if (!fs.existsSync(film)) {
    source = path.join(WORK, 'template');
    if (!fs.existsSync(path.join(source, 'project.json'))) {
      const r = tool('tools/new.cjs', [source, '--name=Histories', '--lang=' + LANG, '--theme=taller']);
      if (r.code !== 0) {
        throw new Error('tools/new.cjs could not make the project: ' + (r.json ? JSON.stringify(r.json) : r.err));
      }
    }
  }
  const P = lib.project({ project: source });
  const here = P.file ? path.dirname(P.file) : P.root;
  const dir = path.join(WORK, 'view');
  fs.mkdirSync(dir, { recursive: true });
  const cfg = { ...P.cfg, root: P.root, episodes: P.episodes, assets: P.assets, work: path.join(dir, 'out'), plates: P.plates('{ep}', '{lang}') };
  if (typeof P.cfg.theme === 'string' && !/^[\w-]+$/.test(P.cfg.theme)) {
    cfg.theme = path.resolve(here, P.cfg.theme);
  }
  const standard = P.cfg.standard ? path.resolve(here, P.cfg.standard) : path.join(P.root, 'standard.json');
  if (fs.existsSync(standard)) {
    cfg.standard = standard;
  }
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(cfg, null, 1));
  const plates = P.plates(EP, LANG);
  return { dir, plates: fs.existsSync(plates) && fs.readdirSync(plates).some(s => fs.existsSync(path.join(plates, s, 'manifest.json'))) };
}

const capture = (project, args) => tool('tools/captura.cjs', [EP, '--lang=' + LANG, '--project=' + project, ...args]);

// Compares the frames `list` of folder `got` with the same frames of folder `want`. A frame that is another file is
// drawn again alone (draw(f, folder)); returns { differ: [frames], unsteady: [frames] }.
function compare(list, got, want, draw) {
  const out = { differ: [], unsteady: [], missing: [] };
  for (const f of list) {
    const a = path.join(want, nameOf(f));
    const b = path.join(got, nameOf(f));
    if (!fs.existsSync(a) || !fs.existsSync(b)) {
      out.missing.push(f);
      continue;
    }
    const whole = fs.readFileSync(a);
    if (whole.equals(fs.readFileSync(b))) {
      continue;
    }
    let met = false;
    for (let k = 0; k < AGAIN && !met; k++) {
      const scratch = path.join(WORK, 'again', String(f) + '_' + k);
      fs.rmSync(scratch, { recursive: true, force: true });
      const r = draw(f, scratch);
      met = r.code === 0 && fs.existsSync(path.join(scratch, nameOf(f))) && fs.readFileSync(path.join(scratch, nameOf(f))).equals(whole);
    }
    (met ? out.unsteady : out.differ).push(f);
  }
  unsteady += out.unsteady.length;
  return out;
}

// ---- window: parts of the film that start in the middle of a text's arrival
async function caseWindow(S) {
  say('\nwindow: a part of the film drawn alone is the whole capture\'s files');
  const whole = path.join(WORK, 'whole');
  fs.rmSync(whole, { recursive: true, force: true });
  const full = capture(S.dir, ['--workers=3', '--dir=' + whole]);
  check('the whole film is captured with three workers (' + (full.json ? full.json.frames + ' frames, ' + full.json.plate + ' over plates' : 'no result') + ')', full.code === 0 && full.json && full.json.captured === full.json.frames, full.json || full.err);
  if (full.code !== 0) {
    return null;
  }
  const total = full.json.frames;
  // where texts arrive and leave: the film's own plan
  await lib.bundle(lib.project({ project: S.dir }), EP, { lang: LANG });
  const P = lib.project({ project: S.dir });
  const server = await lib.serve(P, EP, 0, { lang: LANG });
  const browser = await lib.chrome();
  let entries = [];
  try {
    const page = await lib.open(browser, server.address().port, { pr: 0.25, lang: LANG, plates: 0 });
    entries = await page.evaluate(() => (window.__plan ? window.__plan().entries : []).map(e => ({ id: e.id, at: e.at, out: e.out })));
    await page.close();
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
  const starts = new Set();
  for (const e of entries) {
    if (typeof e.at === 'number') {
      starts.add(Math.round((e.at + 0.3) * 30));        // its words are still arriving
    }
    if (typeof e.out === 'number') {
      starts.add(Math.round((e.out + 0.12) * 30));      // it is leaving
    }
  }
  const windows = [...starts].filter(f => f > 0 && f < total - 1).sort((a, b) => a - b).slice(0, 6).map(a => [a, Math.min(total, a + 8)]);
  check('the film\'s plan names moments where a text arrives or leaves (' + windows.map(w => w[0]).join(' ') + ')', windows.length >= 2, entries);
  const bad = [];
  let frames = 0;
  for (const [a, b] of windows) {
    const dir = path.join(WORK, 'window_' + a);
    fs.rmSync(dir, { recursive: true, force: true });
    const r = capture(S.dir, ['--workers=1', '--from=' + a, '--to=' + b, '--dir=' + dir]);
    if (r.code !== 0) {
      bad.push({ window: [a, b], error: r.json || r.err });
      continue;
    }
    const list = Array.from({ length: b - a }, (_, k) => a + k);
    frames += list.length;
    const c = compare(list, dir, whole, (f, scratch) => capture(S.dir, ['--workers=1', '--from=' + f, '--to=' + (f + 1), '--dir=' + scratch]));
    if (c.differ.length || c.missing.length) {
      bad.push({ window: [a, b], differ: c.differ, missing: c.missing });
    }
  }
  check('every frame of ' + windows.length + ' windows that start mid-arrival is the whole capture\'s file (' + frames + ' frames)', bad.length === 0 && frames > 0, bad);
  return { whole, total };
}

// ---- recapture: single frames drawn again by tools/recapture.cjs
function caseRecapture(S, W) {
  say('\nrecapture: single frames drawn again are the whole capture\'s files');
  if (!W) {
    check('the whole capture is there to compare with', false, 'the window case did not make it');
    return;
  }
  const dir = path.join(WORK, 'recapture', 'frames');
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  fs.cpSync(W.whole, dir, { recursive: true });
  const wanted = [3, 37, 50, 90, 117, 146, 200, W.total - 2].filter((f, k, a) => f > 0 && f < W.total - 1 && a.indexOf(f) === k);
  // the finder: the first time it is asked it names the frames, afterwards none
  const finder = path.join(WORK, 'recapture', 'finder.cjs');
  const asked = path.join(WORK, 'recapture', 'asked.txt');
  fs.writeFileSync(finder, '\'use strict\';\nconst fs = require(\'fs\');\nconst first = !fs.existsSync(' + JSON.stringify(asked) + ');\nfs.appendFileSync(' + JSON.stringify(asked) + ', \'x\');\n'
    + 'process.stdout.write(JSON.stringify({ frames: ' + W.total + ', bad: first ? ' + JSON.stringify(wanted.map(f => ({ frame: f, count: 1 }))) + ' : [] }) + \'\\n\');\n');
  const r = tool('tools/recapture.cjs', [EP, '--lang=' + LANG, '--project=' + S.dir, '--frames=' + dir, '--finder=' + finder, '--pr=2', '--lock-dir=' + path.join(WORK, 'recapture', 'locks')]);
  check('recapture.cjs moved ' + wanted.length + ' single frames aside with their neighbours and had them drawn again', r.code === 0 && r.json && r.json.moved === wanted.length * 3 && r.json.cleared.length === wanted.length && !r.json.left.length, r.json || r.err);
  const list = Array.from({ length: W.total }, (_, k) => k);
  const c = compare(list, dir, W.whole, (f, scratch) => capture(S.dir, ['--workers=1', '--from=' + f, '--to=' + (f + 1), '--dir=' + scratch]));
  check('the folder is the whole capture again, file for file (' + W.total + ' frames, ' + wanted.length * 3 + ' of them drawn again' + (c.unsteady.length ? '; ' + c.unsteady.length + ' unsteady' : '') + ')', !c.differ.length && !c.missing.length, c);
}

// ---- languages: two languages one after the other in one work folder
function caseLanguages() {
  say('\nlanguages: a second language in the same work folder leaves the first one\'s frames as they were');
  const dir = path.join(WORK, 'two');
  fs.rmSync(dir, { recursive: true, force: true });
  const made = tool('tools/new.cjs', [dir, '--name=Two languages', '--lang=' + LANG, '--theme=taller']);
  if (made.code !== 0) {
    check('a project from the template', false, made.json || made.err);
    return;
  }
  // a second language with the first one's voice (as proof/leftovers.cjs makes it; the counter reads a Spanish number
  // word, so this copy leaves it out)
  const ep = path.join(dir, 'episodes', EP);
  fs.cpSync(path.join(ep, LANG), path.join(ep, 'en'), { recursive: true });
  const text = path.join(ep, 'text.js');
  let src = fs.readFileSync(text, 'utf8');
  const counter = '    { id: \'count\', kind: \'counter\', text: [2, 2], cue: { take: \'s02a\', start: true }, steps: [{ say: \'una\', value: 1 }] },\n';
  if (src.split(counter).length !== 2 || src.split('inworld: [[2, 3]],').length !== 2) {
    check('the template\'s text plan is as this proof knows it', false, 'templates/project/episodes/' + EP + '/text.js changed: bring proof/histories.cjs up to date');
    return;
  }
  src = src.replace(counter, '').replace('inworld: [[2, 3]],', 'inworld: [[2, 3]],\n  unused: [[2, 2, \'the counter is left out of this copy\']],');
  fs.writeFileSync(text, src);
  // the second language shows other words where the first shows its title's small line, so its frames are its own
  const scriptFile = path.join(ep, 'en', 'script.json');
  const script = lib.readJSON(scriptFile);
  const titleSection = (script.sections || []).find(x => x.n === 1);
  if (!titleSection || !Array.isArray(titleSection.texto) || typeof titleSection.texto[0] !== 'string') {
    check('the template\'s script is as this proof knows it', false, 'section 1 of the script has no first text: bring proof/histories.cjs up to date');
    return;
  }
  titleSection.texto[0] = 'SECOND LANGUAGE';
  fs.writeFileSync(scriptFile, JSON.stringify(script));
  const first = path.join(WORK, 'two_first');
  const second = path.join(WORK, 'two_second');
  const other = path.join(WORK, 'two_other');
  for (const d of [first, second, other]) {
    fs.rmSync(d, { recursive: true, force: true });
  }
  const range = ['--from=20', '--to=60', '--workers=2', '--plates=0'];
  const a = capture(dir, [...range, '--dir=' + first]);
  const look = tool('tools/shot.cjs', [EP, '1.5,4.4', '--lang=en', '--project=' + dir, '--plates=0']);
  const b = tool('tools/captura.cjs', [EP, '--lang=en', '--project=' + dir, ...range, '--dir=' + other]);
  const c = capture(dir, [...range, '--dir=' + second]);
  check('the first language, then a look and a capture in the second, then the first again: every tool ran', [a, look, b, c].every(r => r.code === 0), [a, look, b, c].map(r => r.json || r.err));
  const list = Array.from({ length: 40 }, (_, k) => 20 + k);
  const cmp = compare(list, second, first, (f, scratch) => capture(dir, ['--workers=1', '--plates=0', '--from=' + f, '--to=' + (f + 1), '--dir=' + scratch]));
  check('the first language\'s 40 frames are the same files before and after the second language was built and drawn' + (cmp.unsteady.length ? ' (' + cmp.unsteady.length + ' unsteady)' : ''), !cmp.differ.length && !cmp.missing.length, cmp);
  const same = list.filter(f => fs.existsSync(path.join(other, nameOf(f))) && fs.readFileSync(path.join(other, nameOf(f))).equals(fs.readFileSync(path.join(first, nameOf(f))))).length;
  check('and the second language\'s frames are its own: none of them is a file of the first (it shows other words)', b.code === 0 && same === 0, { same });
}

async function main() {
  const started = Date.now();
  const { pos, opt } = lib.args();
  for (const k of Object.keys(opt)) {
    if (!['only', 'keep'].includes(k)) {
      throw new Error('no such option: --' + k + '. usage: node proof/histories.cjs [--only=window,recapture,languages] [--keep]');
    }
  }
  if (pos.length) {
    throw new Error('no words, only options. usage: node proof/histories.cjs [--only=window,recapture,languages] [--keep]');
  }
  const only = opt.only && opt.only !== true ? String(opt.only).split(',') : ['window', 'recapture', 'languages'];
  fs.mkdirSync(WORK, { recursive: true });
  let W = null;
  if (only.includes('window') || only.includes('recapture')) {
    const S = sampleView();
    say('film: the template film' + (S.plates ? ', over its path-traced plates' : ', the page\'s own raster (the sample proof\'s film is not there)'));
    try {
      W = await caseWindow(S);
    } catch (e) {
      check('window: the case ran', false, String(e && e.stack || e).slice(0, 500));
    }
    if (only.includes('recapture')) {
      try {
        caseRecapture(S, W);
      } catch (e) {
        check('recapture: the case ran', false, String(e && e.stack || e).slice(0, 500));
      }
    }
  }
  if (only.includes('languages')) {
    try {
      caseLanguages();
    } catch (e) {
      check('languages: the case ran', false, String(e && e.stack || e).slice(0, 500));
    }
  }
  if (!opt.keep) {
    for (const name of fs.readdirSync(WORK)) {
      if (/^(window_|again$|two_|whole$|recapture$)/.test(name)) {
        fs.rmSync(path.join(WORK, name), { recursive: true, force: true });
      }
    }
  }
  const failed = results.filter(r => !r.ok).map(r => r.what);
  say('\n' + (failed.length ? failed.length + ' FAILED (' + (results.length - failed.length) + ' passed)' : 'all ' + results.length + ' cases passed'));
  process.stdout.write(JSON.stringify({ pass: failed.length === 0 && results.length > 0, passed: results.length - failed.length, failed, cases: results.map(r => r.what), unsteady, seconds: Math.round((Date.now() - started) / 100) / 10 }) + '\n');
  process.exit(failed.length === 0 && results.length > 0 ? 0 : 1);
}

main().catch(e => {
  say('HISTORIES FAILED ' + (e && e.stack || e));
  process.stdout.write(JSON.stringify({ error: String(e && e.message || e).split('\n')[0].slice(0, 400) }) + '\n');
  process.exit(1);
});
