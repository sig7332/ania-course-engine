// Proof of the page-side leftovers of the second wave, each on a copy of the template project.
//
//   node proof/leftovers.cjs [--keep] [--only=capture,bundle,cues,bands]
//   Run it as a job (about two minutes):
//     node tools/job.cjs start --name=leftovers --dir=proof/work/jobs -- node proof/leftovers.cjs      then ONE job.cjs wait
//   stdout: ONE line of JSON {pass, passed, failed: [...], unsteady, seconds}; each case on stderr. exit 0 only if every
//   case passes. It writes only under proof/work/leftovers. Nothing is recorded: the template carries its one take.
//
//   capture  tools/captura.cjs itself, on a film made from the template: the same sixteen frames captured by one worker
//            and by four (each of the four starts on a frame of its own, in the middle of the title's arrival) are the
//            same files, byte for byte. Each way is captured twice: a frame counts as differing only when no file of the
//            one way is a file of the other (a draw that comes out another way by itself is counted as unsteady: see
//            proof/pure.cjs). And tools/shot.cjs at the capture's pixel ratio shows a frame as the very file the capture
//            wrote of it.
//   bundle   the page's bundle is the language's own: shot.cjs --lang=es writes <work>/<ep>/es/page.bundle.js and not
//            <work>/<ep>/page.bundle.js; a second language writes its own and leaves the first as it was; --nobuild
//            without the film's bundle fails at once and says why.
//   cues     in a film with a text plan, type.js at() refuses a phrase the voice does not say and names the take; a
//            phrase that is said gives the moment its first word begins.
//   bands    the footer band belongs to the theme, not to the language: the same film in Spanish and in a second
//            language has the band under its guide label, at the same height; a theme whose furniture.footer.from is past
//            the foot of the frame has none, in both.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const lib = require('../tools/lib.cjs');

const WORK = path.join(lib.ENGINE, 'proof', 'work', 'leftovers');
const EP = 'e01_demo';
const LANG = 'es';
const { opt } = lib.args();
const ONLY = opt.only ? String(opt.only).split(',') : null;
const wanted = name => !ONLY || ONLY.includes(name);

const say = text => process.stderr.write(text + '\n');
let passed = 0;
let unsteady = 0;
const failed = [];
function check(what, ok, got) {
  if (ok) {
    passed++;
    say('  ok    ' + what);
  } else {
    failed.push(what);
    say('  FAIL  ' + what + (got === undefined ? '' : '\n        got: ' + String(typeof got === 'string' ? got : JSON.stringify(got)).slice(0, 600)));
  }
}

// One tool, as typed from the engine's folder: its exit code and the last line of JSON it printed.
function tool(file, a) {
  const r = spawnSync(process.execPath, [path.join(lib.ENGINE, file), ...a], { encoding: 'utf8', cwd: lib.ENGINE, maxBuffer: 1 << 26 });
  let json = null;
  try {
    json = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop());
  } catch (e) {
    json = null;
  }
  return { code: r.status, json, err: String(r.stderr || '').trim().split(/\r?\n/).slice(-3).join(' | ') };
}

// A new project from the template, in a folder of this proof.
function copy(name) {
  const dir = path.join(WORK, name);
  if (!dir.startsWith(WORK + path.sep)) {
    throw new Error('not a folder of this proof: ' + dir);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  const r = tool('tools/new.cjs', [dir, '--name=Leftovers ' + name, '--lang=' + LANG, '--theme=taller']);
  if (r.code !== 0) {
    throw new Error('tools/new.cjs could not make ' + dir + ': ' + (r.json ? JSON.stringify(r.json) : r.err));
  }
  return dir;
}
function edit(dir, rel, from, to) {
  const file = path.join(dir, 'episodes', EP, rel);
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (text.split(from).length !== 2) {
    throw new Error('the template changed: "' + from + '" is not in ' + rel + ' exactly once');
  }
  fs.writeFileSync(file, text.replace(from, () => to));
}

// The same film in a second language: the Spanish take under the name of English. The counter is cued on a Spanish
// number word, which a second language cannot read, so the copy goes without it.
function secondLanguage(dir) {
  fs.cpSync(path.join(dir, 'episodes', EP, LANG), path.join(dir, 'episodes', EP, 'en'), { recursive: true });
  edit(dir, 'text.js', '    { id: \'count\', kind: \'counter\', text: [2, 2], cue: { take: \'s02a\', start: true }, steps: [{ say: \'una\', value: 1 }] },\n', '');
  edit(dir, 'text.js', 'inworld: [[2, 3]],', 'inworld: [[2, 3]],\n  unused: [[2, 2, \'the counter is left out of this copy\']],');
}

// Opens the copy's page (its own bundle of that language) and gives what `look` returns, or the error it stopped with.
async function page(dir, lang, look, o = {}) {
  const P = lib.project({ project: dir, ...(o.theme ? { theme: o.theme } : {}) });
  let server = null;
  let browser = null;
  try {
    await lib.bundle(P, EP, { lang });
    server = await lib.serve(P, EP, 0, { lang });
    browser = await lib.chrome();
    const p = await lib.open(browser, server.address().port, { pr: 0.5, lang, plates: 0 });
    return { value: await look(p) };
  } catch (e) {
    return { error: String(e && e.message || e) };
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    if (server) {
      server.close();
    }
  }
}

async function caseCapture() {
  say('\ncapture: one worker and four workers make the same files');
  const dir = copy('capture');
  const FROM = 36, TO = 52;                              // the title's words arrive until about frame 46
  const runs = {};
  for (const [name, workers] of [['one_a', 1], ['four_a', 4], ['one_b', 1], ['four_b', 4]]) {
    const out = path.join(WORK, 'capture_frames', name);
    fs.rmSync(out, { recursive: true, force: true });
    const r = tool('tools/captura.cjs', [EP, '--project=' + dir, '--lang=' + LANG, '--from=' + FROM, '--to=' + TO, '--workers=' + workers, '--plates=0', '--dir=' + out]);
    runs[name] = { out, ok: r.code === 0 && r.json && r.json.captured === TO - FROM, r };
  }
  check('four captures of frames ' + FROM + ' to ' + (TO - 1) + ' ran (one worker twice, four workers twice)', Object.values(runs).every(x => x.ok), Object.values(runs).map(x => x.r.json || x.r.err));
  if (!Object.values(runs).every(x => x.ok)) {
    return;
  }
  const file = (name, f) => fs.readFileSync(path.join(runs[name].out, 'f_' + String(f).padStart(5, '0') + '.jpg'));
  const differ = [];
  const moved = [];
  for (let f = FROM; f < TO; f++) {
    const one = [file('one_a', f), file('one_b', f)];
    const four = [file('four_a', f), file('four_b', f)];
    if (!one.some(x => four.some(y => y.equals(x)))) {
      differ.push(f);
    } else if (!one[0].equals(four[0]) || !one[0].equals(one[1]) || !four[0].equals(four[1])) {
      moved.push(f);
    }
  }
  unsteady += moved.length;
  check('every frame is the same file from one worker and from four (' + (TO - FROM) + ' frames; ' + moved.length + ' unsteady draws)', differ.length === 0, { differ, unsteady: moved });
  // tools/shot.cjs at the capture's pixel ratio shows the capture's own frame
  const LOOK_AT = 48;
  const shots = [];
  const seen = [];
  for (let k = 0; k < 2; k++) {                          // twice: a draw can come out another way by itself
    const s = tool('tools/shot.cjs', [EP, String(LOOK_AT / 30), '--lang=' + LANG, '--project=' + dir, '--pr=2', '--plates=0', '--name=same']);
    shots.push(s);
    seen.push(s.code === 0 && s.json && s.json.frames[0] ? fs.readFileSync(s.json.frames[0].file) : null);
  }
  const captured = ['one_a', 'one_b', 'four_a', 'four_b'].map(n => file(n, LOOK_AT));
  check('shot.cjs --pr=2 shows frame ' + LOOK_AT + ' as the very file the capture wrote', seen.every(Boolean) && seen.some(x => captured.some(y => y.equals(x))), shots.map(s => s.json || s.err));
  const look = lib.readJSON(path.join(runs.one_a.out, 'frames.look.json'));
  check('the frames are stamped with the look they were drawn with', look && look.theme === 'taller' && typeof look.look === 'string', look);
}

async function caseBundle() {
  say('\nbundle: each language has its own');
  const dir = copy('bundle');
  secondLanguage(dir);
  const shared = path.join(dir, 'out', EP, 'page.bundle.js');
  const own = lang => path.join(dir, 'out', EP, lang, 'page.bundle.js');
  let r = tool('tools/shot.cjs', [EP, '1.5', '--lang=' + LANG, '--project=' + dir, '--nobuild']);
  check('shot.cjs --nobuild without the film\'s bundle fails at once and says why', r.code === 1 && r.json && /--nobuild/.test(r.json.error || ''), r.json || r.err);
  r = tool('tools/shot.cjs', [EP, '1.5', '--lang=' + LANG, '--project=' + dir, '--plates=0']);
  check('shot.cjs --lang=es draws the frame from <work>/<ep>/es/page.bundle.js', r.code === 0 && fs.existsSync(own(LANG)) && r.json && r.json.frames.length === 1 && !r.json.messages.length, r.json || r.err);
  check('and writes no bundle without a language', !fs.existsSync(shared));
  const before = fs.statSync(own(LANG)).mtimeMs;
  r = tool('tools/shot.cjs', [EP, '1.5', '--lang=en', '--project=' + dir, '--plates=0']);
  check('a second language builds its own bundle and leaves the first as it was', r.code === 0 && fs.existsSync(own('en')) && fs.statSync(own(LANG)).mtimeMs === before && !fs.existsSync(shared), r.json || r.err);
  r = tool('tools/captura.cjs', [EP, '--project=' + dir, '--lang=' + LANG, '--from=10', '--to=12', '--workers=1', '--plates=0', '--dir=' + path.join(WORK, 'bundle_frames')]);
  check('captura.cjs draws from the language\'s own bundle too', r.code === 0 && r.json && r.json.captured === 2 && fs.statSync(own(LANG)).mtimeMs === before && !fs.existsSync(shared), r.json || r.err);
}

async function caseCues() {
  say('\ncues: at() in a film with a text plan');
  const said = copy('cues_said');
  edit(said, 'episode.js', 'shot(\'bench\', \'s02a\', ({ W }) => {', 'shot(\'bench\', \'s02a\', ({ W, at }) => {\n  window.__said = at(\'s02a\', \'prueba\');');
  const a = await page(said, LANG, p => p.evaluate(() => [window.__said, window.__time.lines[0].words.find(w => /prueba/i.test(w.w)).s, window.__missing()]));
  check('a phrase the voice says gives the moment its first word begins, and nothing is listed as missing', !!a.value && Math.abs(a.value[0] - a.value[1]) < 1e-9 && a.value[2].length === 0, a);
  const unsaid = copy('cues_unsaid');
  edit(unsaid, 'episode.js', 'shot(\'bench\', \'s02a\', ({ W }) => {', 'shot(\'bench\', \'s02a\', ({ W, at }) => {\n  window.__said = at(\'s02a\', \'palabra ausente\', 0.5);');
  const b = await page(unsaid, LANG, p => p.evaluate(() => window.__said));
  check('a phrase the voice does not say stops the page, naming the phrase and the take', !!b.error && /palabra ausente/.test(b.error) && /take s02a/.test(b.error), b);
  const frac = copy('cues_fraction');
  edit(frac, 'episode.js', 'shot(\'bench\', \'s02a\', ({ W }) => {', 'shot(\'bench\', \'s02a\', ({ W, at }) => {\n  window.__said = at(\'s02a\', null, 0.5);');
  const c = await page(frac, LANG, p => p.evaluate(() => [window.__said, window.__time.lines[0].start, window.__time.lines[0].end]));
  check('without a phrase at() is still the asked fraction of the take', !!c.value && Math.abs(c.value[0] - (c.value[1] + c.value[2]) / 2) < 1e-9, c);
}

async function caseBands() {
  say('\nbands: the theme\'s, in every language');
  const dir = copy('bands');
  secondLanguage(dir);
  const none = path.join(dir, 'no_band.json');
  fs.writeFileSync(none, JSON.stringify({ extends: 'taller', furniture: { footer: { from: 1200 } } }));
  // while the guide label of the progress line is on screen: is the band there, and where is its top
  const look = async p => {
    const out = [];
    for (const t of [4.0, 6.0]) {
      await p.evaluate(x => window.__seek(x), t);
      out.push(await p.evaluate(() => {
        const band = document.querySelector('#type > .footer-band');
        const guide = [...document.querySelectorAll('#type > .mono.guide')].some(d => d.style.display !== 'none' && d.textContent.trim());
        return { made: !!band, shown: !!band && !band.hidden, top: band ? Math.round(band.getBoundingClientRect().top) : null, guide };
      }));
    }
    return out;
  };
  const es = await page(dir, LANG, look);
  const en = await page(dir, 'en', look);
  check('in Spanish the guide label stands on the footer band', !!es.value && es.value.every(s => s.guide && s.shown && s.top < 1080), es);
  check('in a second language the same film has the same band, at the same height', !!en.value && !!es.value && JSON.stringify(en.value) === JSON.stringify(es.value), en);
  const esNone = await page(dir, LANG, look, { theme: none });
  const enNone = await page(dir, 'en', look, { theme: none });
  check('a theme whose footer.from is past the foot of the frame has no band, in both languages', [esNone, enNone].every(x => !!x.value && x.value.every(s => s.guide && !s.shown)), [esNone, enNone]);
}

async function main() {
  const started = Date.now();
  for (const k of Object.keys(opt)) {
    if (!['keep', 'only'].includes(k)) {
      throw new Error('no such option: --' + k + '. usage: node proof/leftovers.cjs [--keep] [--only=capture,bundle,cues,bands]');
    }
  }
  fs.rmSync(WORK, { recursive: true, force: true });      // what an earlier run kept (--keep, or a case that failed)
  fs.mkdirSync(WORK, { recursive: true });
  const cases = { capture: caseCapture, bundle: caseBundle, cues: caseCues, bands: caseBands };
  for (const [name, run] of Object.entries(cases)) {
    if (wanted(name)) {
      try {
        await run();
      } catch (e) {
        check(name + ': the case ran', false, String(e && e.stack || e).slice(0, 500));
      }
    }
  }
  if (!opt.keep && !failed.length) {
    fs.rmSync(WORK, { recursive: true, force: true });
  }
  say('\n' + (failed.length ? failed.length + ' FAILED (' + passed + ' passed)' : 'all ' + passed + ' cases passed'));
  process.stdout.write(JSON.stringify({ pass: !failed.length, passed, failed, unsteady, seconds: Math.round((Date.now() - started) / 100) / 10 }) + '\n');
  process.exit(failed.length ? 1 : 0);
}

main().catch(e => {
  say('LEFTOVERS FAILED ' + (e && e.stack || e));
  process.stdout.write(JSON.stringify({ error: String(e && e.message || e).split('\n')[0].slice(0, 400) }) + '\n');
  process.exit(1);
});
