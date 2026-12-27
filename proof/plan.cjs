// Proof of the text plan (page/plan.js), the devices (page/devices.js), the three plan checks (checks/plan_coverage.cjs,
// plan_layout.cjs, cue_bound.cjs) and the template project (templates/project).
//
//   node proof/plan.cjs              exits 0 only if every case passes (about four minutes; one Chrome at a time)
//   node proof/plan.cjs --keep       leaves the broken copies under proof/work/_plan/cases for a look
//   exit 0 every case passed, 1 a case failed, 3 another run of this proof is still at work in proof/work/_plan
//
// Everything is done on COPIES of the template under proof/work/_plan: nothing is written in the engine's template, and
// the test says so by listing the template before and after. Nothing is recorded: the template carries its one take.
// The first copy, on which the template's own tools, gate and capture run, sits in a folder whose name has a space and
// an accented letter. A template checked out with Windows line ends is edited the same (the copies are put on LF).
//
//   1. The template. It is engine-native (imports '@engine/...', no "legacy", names its pilot). Its script, takes and clock
//      are what the engine's tools make from its sources (guion.py, voz.mjs with no call to the service, tiempo.py). Its
//      page builds and reaches ready with five plan entries; tools/gate.cjs passes on it with the plan checks on; twelve
//      frames are captured from it. The devices do what they say: the world is still during the hold and moves after it,
//      the counter shows 0 before «una» and 1 after, the lamp is dark before «prueba» and lit after.
//   2. Each rule, broken on a copy. The page must refuse to build with a message that names the entry (or the text):
//      an unspoken cue phrase, a language without a phrase, a text of the script no entry uses, a text declared in-world
//      that the world never took, a text declared unused without a reason, a headline the voice does not say, a pin bound
//      to a missing object, to a hidden one, to one that is off screen and to one behind another object at its cue, two
//      entries in one line of a zone, a counter whose number is not the spoken one, a third lens, a cue in shot code that
//      is not spoken. And the same edits done right must build: a spoken headline (the key line moves down a line), a
//      second key line without a fixed line, a text declared unused with a reason.
//      Slips of the keyboard are refused the same way, never taken for a default: a line that is not a line of its
//      zone, a key no entry has, a time that is not a number, an entry that is not one, a list named by `until` that the
//      plan does not have, a plan file that is missing. Code that throws while the page loads (film() with furniture of
//      its own, a shot declared twice) is reported at once, not after the tools' ten minute wait. A hold that does not
//      fit in its shot is refused. Glass, or a thing that has not arrived yet, in front of a pin's object does not hide it.
//      A page opened for one shot only (tools/shot.cjs --only) builds, with the pins of the other shots left out.
//      A second language: a phrase given for Spanish only is refused in English with the entry's name; with a phrase
//      for each language the film builds and passes the gate in both.
//   3. Each check, failing on a copy that builds, with a finding that names the entry: a text shown too briefly
//      (plan_coverage), a text typed by shot code over a plan entry and one typed at the edge of the frame (plan_layout), an
//      object that leaves while its pin is still due and a lamp behind a hood (cue_bound). And the looks each check takes
//      at the page itself: a text that comes a second and a half after its cue, a label hidden a second after it came
//      (plan_coverage); a text moved out of its reserved place (plan_layout); a pin drawn 60 px beside its object
//      (cue_bound). A headline that is the whole spoken sentence, its words rising as they are said, passes. A param
//      the check does not know, or of the wrong kind, stops the check ("could not run"). A film without a plan fails
//      the three checks, and passes them only with "optional": true.
//      Every other kind of entry on one copy (a list, a marker, a label, a ring, a pause, and the other ways to say how
//      long a text stays): it builds, each is where and when the plan says, and the whole gate passes on it. And the plan
//      given as a file per language (<episode>/<lang>/plan.json) builds the same film and is part of what the gate hashes.
//   4. Breaths. A copy with the take twice and a breath between them: the film's clock and the world's as plan.js
//      computes them are the engine's own (a word after the breath, the shots' starts), and the gate passes with a pin cued
//      after the breath.
//   5. The saving. The template's type layer written once more in the old furniture style (helpers, hand-typed places, a
//      pin on typed coordinates), built, and shown to put the same words on screen at the same moments; then the lines
//      and characters an author writes for each. Also what the old style lets through: a wrong cue phrase builds.
//   6. Existing films. The bundle of a delivered series episode, built through the engine, holds neither plan.js nor
//      devices.js: nothing the page draws for an existing film has changed.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ENGINE = path.resolve(__dirname, '..');
const lib = require(path.join(ENGINE, 'tools', 'lib.cjs'));
const { sampleTypeInPage } = require(path.join(ENGINE, 'checks', '_generic.cjs'));

const TEMPLATE = path.join(ENGINE, 'templates', 'project');
const BASE = path.join(ENGINE, 'proof', 'work', '_plan');
const CASES = path.join(BASE, 'cases');
const EP = 'e01_demo';
const LANG = 'es';
const KEEP = process.argv.includes('--keep');

// One run at a time: two would remove each other's copies. The lock holds the pid of the run that made it; a lock whose
// process is gone (a run that was killed) is taken over.
const LOCK = path.join(BASE, 'running.lock');
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}
function takeLock(file = LOCK) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return true;
    } catch (e) {
      const other = Number(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : NaN);
      if (Number.isInteger(other) && other !== process.pid && alive(other)) {
        return false;
      }
      fs.rmSync(file, { force: true });
    }
  }
  return false;
}

let passed = 0;
const failures = [];
function check(what, ok, got) {
  if (ok) {
    passed++;
    process.stderr.write('  ok    ' + what + '\n');
  } else {
    failures.push(what);
    process.stderr.write('  FAIL  ' + what + (got === undefined ? '' : '\n        got: ' + String(typeof got === 'string' ? got : JSON.stringify(got)).slice(0, 700)) + '\n');
  }
}
const section = title => process.stderr.write('\n' + title + '\n');

// ---------------------------------------------------------------------------------------------------------------------
// Copies of the template, and edits
// ---------------------------------------------------------------------------------------------------------------------

// Every file under a folder with its size and time, to show a folder was only read.
function listing(dir) {
  const out = [];
  const walk = d => {
    for (const name of fs.readdirSync(d).sort()) {
      const file = path.join(d, name);
      const st = fs.statSync(file);
      if (st.isDirectory()) {
        walk(file);
      } else {
        out.push(path.relative(dir, file) + ' ' + st.size + ' ' + st.mtimeMs);
      }
    }
  };
  walk(dir);
  return out.join('\n');
}

function copyOf(name) {
  const dir = path.join(CASES, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(TEMPLATE, dir, { recursive: true, filter: src => path.basename(src) !== 'out' });
  for (const rel of ['episode.js', 'text.js']) {
    const file = path.join(dir, 'episodes', EP, rel);
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes('\r\n')) {
      fs.writeFileSync(file, text.replace(/\r\n/g, '\n'));      // a checkout with Windows line ends: the edits below are written with \n
    }
  }
  return dir;
}
const fileOf = (dir, rel) => path.join(dir, 'episodes', EP, rel);

// Replaces one piece of text in a file of the copy; the piece must be there (the template changed otherwise).
function edit(dir, rel, from, to) {
  const file = fileOf(dir, rel);
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes(from)) {
    throw new Error('the proof expects "' + from.slice(0, 60) + '" in ' + rel + ' of the template');
  }
  fs.writeFileSync(file, text.replace(from, to));
}
function editJSON(dir, rel, change) {
  const file = fileOf(dir, rel);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  change(data);
  fs.writeFileSync(file, JSON.stringify(data, null, 1));
}
// One more on-screen text at the end of section 2 of the copy's script: it becomes text [2, 5].
const addText = (dir, words) => editJSON(dir, LANG + '/script.json', s => { s.sections[1].texto.push(words); });
// One more entry at the end of the copy's plan.
const addEntry = (dir, entry) => edit(dir, 'text.js', '  ],\n};', '    ' + entry + ',\n  ],\n};');

// ---------------------------------------------------------------------------------------------------------------------
// Building a page, running a tool
// ---------------------------------------------------------------------------------------------------------------------

let browser = null;
// Bundles the copy's film and opens its page. Returns { page, close } or { error }: the page's own build error.
async function build(dir, q = {}) {
  const P = lib.project({ project: dir });
  try {
    await lib.bundle(P, EP);
  } catch (e) {
    return { error: 'bundle: ' + String(e && e.message || e) };
  }
  const server = await lib.serve(P, EP);
  browser = browser || await lib.chrome();
  try {
    const page = await lib.open(browser, server.address().port, { pr: 0.25, lang: LANG, plates: 0, ...q });
    return { page, close: async () => { await page.close(); server.close(); } };
  } catch (e) {
    server.close();
    return { error: String(e && e.message || e) };
  }
}

// A copy that must not build: the page's error must hold every one of `needles`.
async function refused(what, dir, needles, q = {}) {
  const started = Date.now();
  const b = await build(dir, q);
  if (b.page) {
    await b.close();
    return check(what + ': the page refuses to build', false, 'the page built');
  }
  const missing = needles.filter(n => !b.error.includes(n));
  const quick = Date.now() - started < 60000;      // said by the page itself, not found out by a tool's ten minute wait
  return check(what + ': the page refuses to build and says ' + needles.map(n => '"' + n + '"').join(' and '), missing.length === 0 && quick, b.error + (quick ? '' : ' (after ' + Math.round((Date.now() - started) / 1000) + ' s)'));
}

// A copy that must build; `look(page)` may read it. Returns what look returns.
async function builds(what, dir, look, q = {}) {
  const b = await build(dir, q);
  if (!b.page) {
    check(what + ': the page builds', false, b.error);
    return null;
  }
  let result = null;
  try {
    result = look ? await look(b.page) : null;
    check(what + ': the page builds', true);
  } catch (e) {
    check(what + ': the page builds and can be read', false, String(e && e.message || e));
  }
  await b.close();
  return result;
}

function tool(file, args) {
  const isPython = file.endsWith('.py');
  const cmd = isPython ? lib.machine().python : process.execPath;
  const r = spawnSync(cmd, [path.join(ENGINE, 'tools', file), ...args], { encoding: 'utf8', cwd: ENGINE, windowsHide: true });
  let json = null;
  try {
    json = JSON.parse(String(r.stdout).trim().split('\n').pop());
  } catch (e) {
    json = null;
  }
  return { status: r.status, json, out: String(r.stdout), err: String(r.stderr) };
}

// Runs the gate on a copy: { status, pass, checks: { id: { pass, findings } } }.
function gate(dir, o = {}) {
  const r = tool('gate.cjs', [EP, '--lang=' + (o.lang || LANG), '--project=' + dir, ...(o.only ? ['--only=' + o.only] : [])]);
  const checks = {};
  if (r.json && r.json.file && fs.existsSync(r.json.file)) {
    for (const c of JSON.parse(fs.readFileSync(r.json.file, 'utf8')).checks) {
      checks[c.id] = c;
    }
  }
  return { status: r.status, pass: !!(r.json && r.json.pass), checks, err: r.err };
}

// The three plan checks alone on a copy (a partial gate run): { id: { pass, detail, findings } }.
const PLAN_CHECKS = ['plan_coverage', 'plan_layout', 'cue_bound'];
const planChecksOf = dir => gate(dir, { only: PLAN_CHECKS.join(',') }).checks;
const editStandard = (dir, change) => {
  const file = path.join(dir, 'standard.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  change(data.checks);
  fs.writeFileSync(file, JSON.stringify(data, null, 1));
};

// A copy that builds and must fail one check, with a finding that holds every one of `needles`.
function fails(what, dir, id, needles) {
  const g = gate(dir);
  const c = g.checks[id];
  const text = c ? c.findings.join(' | ') : '';
  const ok = g.status === 1 && !g.pass && !!c && c.pass === false && needles.every(n => text.includes(n));
  check(what + ': the gate fails on ' + id + ' and names ' + needles.map(n => '"' + n + '"').join(' and '), ok, c ? { pass: c.pass, findings: c.findings } : g.err.slice(-400));
}

// ---------------------------------------------------------------------------------------------------------------------
// The type layer in the old furniture style, for the comparison (part 5). Three pieces an author had to write.
// ---------------------------------------------------------------------------------------------------------------------

const OLD_HELPERS = `
const clean = word => word.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
// when the voice says a phrase in a take (every episode of the series carried its own copy of this)
function said(line, id, text) {
  const words = line(id).words;
  const tokens = text.trim().split(/\\s+/).map(clean);
  const first = words.findIndex((_, k) => tokens.every((t, j) => t === clean((words[k + j] || {}).w || '')));
  if (first < 0) {
    throw new Error(id + ': missing spoken cue ' + text);
  }
  return words[first].s;
}
// a label fixed to a point of the world, typed as coordinates
const _v = new THREE.Vector3();
const P = (cam, text, where, o) => pin(text, { ...o, pos: () => {
  const p = project(_v.set(where[0], where[1], where[2]), cam);
  return p && p[0] >= 0 && p[0] <= 1920 && p[1] >= 0 && p[1] <= 1080 ? p : null;
} });
`;
const OLD_PIN = `
  P(close.cam, tx(2, 1), [-0.48, TOP + 0.2, 0], { side: 't', at: said(line, 's02a', 'motor') - 0.15, out: t1 - 0.35 });
`;
const OLD_FURNITURE = `
function furniture(api) {
  const { tx, line, sectionStart, TIME } = api;
  const take = line('s02a');
  const una = said(line, 's02a', 'una');
  const end = TIME.total - 0.35;
  pageBox('<span></span>', {
    cls: 'mono big counter', right: 88, y: 64, align: 'right', at: take.start, out: end, fade: 0.3,
    update: (t, d) => {
      d.firstChild.textContent = tx(2, 2) + ' ' + (t >= una ? 1 : 0);
    },
  });
  return {
    title: { eyebrow: tx(1, 0), headline: tx(1, 1), at: 0.5, out: take.start - 0.45 },
    progress: { at: 0.5, parts: [{ t: sectionStart(2), label: '' }, { t: take.start, label: tx(2, 4) }] },
    keys: [{ text: tx(2, 0), at: una - 0.15, out: end, x: 160, y: 160, w: 1700, size: 56, plate: 0.5 }],
  };
}
`;
// Lines and characters an author writes: blank lines and comment lines do not count.
function written(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//'));
  return { lines: lines.length, chars: lines.join('\n').length };
}

// The copy's episode, with the plan taken out and the old style put in.
function oldStyle(dir) {
  edit(dir, 'episode.js', 'import { film } from \'@engine/page/plan.js\';\n', 'import { box as pageBox, pin, project } from \'@engine/page/type.js\';\n');
  edit(dir, 'episode.js', 'import { shot, camera, cue, lamp } from \'@engine/page/devices.js\';', 'import { shot, SHOTS, camera, cue, lamp } from \'@engine/page/devices.js\';');
  edit(dir, 'episode.js', 'import { PLAN } from \'./text.js\';\n', OLD_HELPERS);
  edit(dir, 'episode.js', 'shot(\'bench\', \'s02a\', ({ W }) => {', 'shot(\'bench\', \'s02a\', ({ W, tx, line, t1 }) => {');
  edit(dir, 'episode.js', '  return {\n    camera: close.cam,', OLD_PIN + '  return {\n    camera: close.cam,');
  edit(dir, 'episode.js', 'const episode = film({ id: \'e01_demo\', read: true, accent: true, world, plan: PLAN });\nepisode.sfx = sfx;      // the film\'s key for sound cues\nboot(episode);', OLD_FURNITURE + 'boot({ id: \'e01_demo\', read: true, accent: true, world, shots: SHOTS, furniture });');
  fs.rmSync(fileOf(dir, 'text.js'));
}

// The words on screen at a moment: [{ text, size, box }], sorted by text.
async function wordsAt(page, t) {
  await page.evaluate('window.__gateSample = ' + sampleTypeInPage.toString());
  const els = await page.evaluate(async time => {
    await window.__seek(time, { raster: true });
    return window.__gateSample();
  }, t);
  return els.map(el => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const r of el.rects) {
      box[0] = Math.min(box[0], r[0]); box[1] = Math.min(box[1], r[1]); box[2] = Math.max(box[2], r[2]); box[3] = Math.max(box[3], r[3]);
    }
    return { text: el.text, size: el.font, box };
  }).sort((a, b) => (a.text < b.text ? -1 : 1));
}

// ---------------------------------------------------------------------------------------------------------------------

async function main() {
  fs.mkdirSync(CASES, { recursive: true });
  const before = listing(TEMPLATE);
  const summary = {};

  // ---- 0. one run at a time
  section('0. One run at a time');
  const again = spawnSync(process.execPath, [__filename], { encoding: 'utf8', windowsHide: true });
  check('a second run started while this one is at work is turned away: exit 3, {"running":true}, and this run\'s lock is still there',
    again.status === 3 && String(again.stdout).trim() === '{"running":true}' && fs.readFileSync(LOCK, 'utf8') === String(process.pid), [again.status, String(again.stdout).slice(0, 200)]);
  const gone = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8', windowsHide: true });
  const scratch = path.join(BASE, 'lock.test');
  fs.writeFileSync(scratch, String(gone.stdout).trim());
  const tookStale = takeLock(scratch);
  fs.writeFileSync(scratch, String(process.ppid));
  const tookLive = takeLock(scratch);
  fs.writeFileSync(scratch, 'half a lo');
  const tookBroken = takeLock(scratch);
  fs.rmSync(scratch, { force: true });
  check('a lock left by a run that was killed is taken over, and so is one that cannot be read; the lock of a process that is alive is not',
    tookStale === true && tookLive === false && tookBroken === true, [tookStale, tookLive, tookBroken]);

  // ---- 1. the template
  section('1. The template');
  const project = JSON.parse(fs.readFileSync(path.join(TEMPLATE, 'project.json'), 'utf8'));
  const episode = fs.readFileSync(path.join(TEMPLATE, 'episodes', EP, 'episode.js'), 'utf8');
  check('the template is engine-native: it imports \'@engine/page/engine.js\', declares no "legacy" and names its pilot',
    episode.includes('from \'@engine/page/engine.js\'') && project.legacy === undefined && project.pilot === EP && !/\.\.\/\.\.\/lib\//.test(episode), project);
  check('no word of the script is typed in the episode or in its plan', !/prueba del motor|PRUEBAS|BANCO/i.test(episode.replace(/^\s*\/\/.*$/gm, '')) && !/prueba del|PRUEBAS|BANCO|MOTOR/.test(fs.readFileSync(path.join(TEMPLATE, 'episodes', EP, 'text.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '')));

  const base = copyOf('base ñ copy');
  const gen = path.join(BASE, 'gen');
  fs.rmSync(gen, { recursive: true, force: true });
  fs.mkdirSync(gen, { recursive: true });
  const same = (a, b) => JSON.stringify(JSON.parse(fs.readFileSync(a, 'utf8'))) === JSON.stringify(JSON.parse(fs.readFileSync(b, 'utf8')));
  const g1 = tool('guion.py', [EP, LANG, '--project=' + base, '--out=' + gen]);
  check('guion.py cuts the template\'s script into the script.json it carries', g1.status === 0 && same(path.join(gen, 'script.json'), fileOf(TEMPLATE, LANG + '/script.json')), g1.err.slice(-300));
  const v1 = tool('voz.mjs', [EP, '--lang=' + LANG, '--project=' + base, '--out=' + gen, '--tries=0']);
  check('voz.mjs finds the one take the template carries: nothing to record, and the same takes.json',
    v1.status === 0 && v1.json && v1.json.to_record.length === 0 && v1.json.made.length === 0 && same(path.join(gen, 'takes.json'), fileOf(TEMPLATE, LANG + '/takes.json')), v1.json || v1.err.slice(-300));
  const t1 = tool('tiempo.py', [EP, LANG, '--project=' + base, '--out=' + gen]);
  check('tiempo.py puts that take on the clock the template carries (the same time.json)', t1.status === 0 && same(path.join(gen, 'time.json'), fileOf(TEMPLATE, LANG + '/time.json')), t1.err.slice(-300));

  // no language named: the project's main_lang (the template's is es), not en
  const gen2 = path.join(BASE, 'gen_main_lang'); fs.rmSync(gen2, { recursive: true, force: true }); fs.mkdirSync(gen2, { recursive: true });
  const g2 = tool('guion.py', [EP, '--project=' + base, '--out=' + gen2]);
  check('guion.py with no language takes the project\'s main_lang (es), not en: the same script.json', g2.status === 0 && same(path.join(gen2, 'script.json'), fileOf(TEMPLATE, LANG + '/script.json')), g2.err.slice(-300));
  const v2 = tool('voz.mjs', [EP, '--project=' + base, '--out=' + gen2, '--tries=0']);
  check('voz.mjs with no language takes the project\'s main_lang: it finds the one take of es', v2.status === 0 && v2.json && v2.json.to_record.length === 0 && same(path.join(gen2, 'takes.json'), fileOf(TEMPLATE, LANG + '/takes.json')), v2.json || v2.err.slice(-300));
  const t2 = tool('tiempo.py', [EP, '--project=' + base, '--out=' + gen2]);
  check('tiempo.py with no language takes the project\'s main_lang: the same time.json', t2.status === 0 && same(path.join(gen2, 'time.json'), fileOf(TEMPLATE, LANG + '/time.json')), t2.err.slice(-300));

  const facts = await builds('the template', base, async page => {
    const plan = await page.evaluate(() => window.__plan());
    const at = async t => page.evaluate(async time => {
      await window.__seek(time, { raster: true });
      const plan = window.__planAt();
      return { counter: plan.find(e => e.id === 'count').value, lamp: window.__devices().lamps[0].emit, pin: plan.find(e => e.id === 'motor') };
    }, t);
    const slots = t => page.evaluate(time => window.__slots(time), t);
    const dev = await page.evaluate(() => window.__devices());
    const hold = dev.shots.find(s => s.id === 'bench');
    const h0 = hold.t0 + hold.holds[0].from;
    return {
      plan, dev, messages: page.__errs.slice(),
      early: await at(3.7), late: await at(5.2),
      still: [await slots(h0 + 0.1), await slots(h0 + hold.holds[0].seconds - 0.1)], moved: await slots(h0 + hold.holds[0].seconds + 0.5),
    };
  });
  if (facts) {
    const ids = facts.plan.entries.map(e => e.id).join(',');
    // (whether the page said anything while it loaded is the gate's to judge, below: page_loads, which knows the browser's
    // own request for a favicon from the film's)
    check('the page reaches ready and reports its plan: title, progress, a key line, a counter, a pin', ids === 'title,progress,tested,count,motor', { ids, messages: facts.messages });
    const key = facts.plan.entries.find(e => e.id === 'tested');
    check('the key line is cued on the word «una» (3.776 s on the voice\'s clock) and sits in line 0 of the left column', Math.abs(key.cue - 3.776) < 1e-6 && key.zone === 'left' && key.slot === 0 && key.box.length === 4, key);
    check('the counter shows 0 before the voice says «una» and 1 after', facts.early.counter === 0 && facts.late.counter === 1, [facts.early.counter, facts.late.counter]);
    check('the lamp is dark before «prueba» and lit after', facts.early.lamp === 0 && facts.late.lamp === 1, [facts.early.lamp, facts.late.lamp]);
    check('the pin is on its object: its foot is where the motor is on the stage', facts.late.pin.shown && Math.hypot(facts.late.pin.point[0] - facts.late.pin.object.p[0], facts.late.pin.point[1] - facts.late.pin.object.p[1]) < 1, facts.late.pin);
    check('the hold: the world is the same at both ends of the stated second, and has moved half a second after it', facts.still[0] === facts.still[1] && facts.moved !== facts.still[1]);
    check('the film has two lenses and says so', facts.dev.lenses.length === 2, facts.dev.lenses);
  }
  const g = gate(base);
  const planChecks = ['plan_coverage', 'plan_layout', 'cue_bound'];
  check('tools/gate.cjs passes on the template, with the generic checks (no page message, every text used) and the three plan checks on',
    g.status === 0 && g.pass && planChecks.every(id => g.checks[id] && g.checks[id].pass) && ['page_loads', 'text_used', 'type_floor', 'type_overlap', 'clock', 'no_dashes'].every(id => g.checks[id] && g.checks[id].pass),
    Object.values(g.checks).filter(c => !c.pass).map(c => [c.id, c.findings]).concat([g.err.slice(-300)]));
  summary.gate = Object.fromEntries(planChecks.map(id => [id, g.checks[id] ? g.checks[id].detail : null]));
  const frames = path.join(BASE, 'frames');
  fs.rmSync(frames, { recursive: true, force: true });
  const cap = tool('captura.cjs', [EP, '--lang=' + LANG, '--project=' + base, '--from=150', '--to=162', '--workers=1', '--pr=1', '--plates=0', '--dir=' + frames]);
  const made = fs.existsSync(frames) ? fs.readdirSync(frames).filter(n => /^f_\d+\.jpg$/.test(n)) : [];
  check('tools/captura.cjs captures twelve frames of it', cap.status === 0 && made.length === 12 && made.every(n => fs.statSync(path.join(frames, n)).size > 2000), cap.err.slice(-300));

  // ---- 2. each rule, broken
  section('2. Rules the page refuses to build without');
  let d;
  d = copyOf('cue_unspoken');
  edit(d, 'text.js', 'say: \'una\' }, until: \'shot\'', 'say: \'dos\' }, until: \'shot\'');
  await refused('a cue phrase the voice does not say', d, ['entry "tested"', '"dos" is not said in take s02a']);

  d = copyOf('cue_other_language');
  edit(d, 'text.js', 'say: \'una\' }, until: \'shot\'', 'say: { en: \'a test\' } }, until: \'shot\'');
  await refused('a cue phrase given for another language only', d, ['entry "tested"', 'no cue phrase for the language "es"']);

  d = copyOf('text_unused');
  addText(d, 'Sobra');
  await refused('a text of the script that no entry uses', d, ['text 2:5 "Sobra"', 'used by no entry']);

  d = copyOf('text_inworld_missing');
  addText(d, 'PLACA');
  edit(d, 'text.js', 'inworld: [[2, 3]],', 'inworld: [[2, 3], [2, 5]],');
  await refused('a text declared in-world that the world never took', d, ['text 2:5 "PLACA"', 'the world never took it']);

  d = copyOf('text_unused_no_reason');
  addText(d, 'Sobra');
  edit(d, 'text.js', 'inworld: [[2, 3]],', 'inworld: [[2, 3]],\n  unused: [[2, 5]],');
  await refused('a text declared unused without a reason', d, ['text 2:5 "Sobra"', 'without a reason']);

  d = copyOf('text_unused_reason');
  addText(d, 'Sobra');
  edit(d, 'text.js', 'inworld: [[2, 3]],', 'inworld: [[2, 3]],\n  unused: [[2, 5, \'kept for the next cut\']],');
  await builds('a text declared unused with a reason', d);
  editStandard(d, c => {
    c.text_used.params.except = ['2:5'];
  });
  const gu = gate(d);
  check('and with that text listed in the standard as well (text_used: except), the whole gate passes on that film', gu.status === 0 && gu.pass, Object.values(gu.checks).filter(c => !c.pass).map(c => [c.id, c.findings]).concat([gu.err.slice(-300)]));

  d = copyOf('headline_unspoken');
  addText(d, 'Esto no se dice');
  addEntry(d, '{ id: \'claim\', kind: \'headline\', text: [2, 5], cue: { take: \'s02a\', say: \'prueba\' }, zone: \'lower\' }');
  await refused('a headline whose words the voice does not say', d, ['entry "claim"', 'the voice does not say its words "Esto no se dice"']);

  d = copyOf('headline_spoken');
  addText(d, 'Esta es una prueba');
  addEntry(d, '{ id: \'claim\', kind: \'headline\', text: [2, 5], cue: { take: \'s02a\' }, until: \'shot\' }');
  const spokenHeadline = await builds('a headline the voice says', d, page => page.evaluate(() => window.__plan().entries.filter(e => e.zone === 'left').map(e => [e.id, e.slot, e.span, e.cue])));
  if (spokenHeadline) {
    const [claim, tested] = [spokenHeadline.find(e => e[0] === 'claim'), spokenHeadline.find(e => e[0] === 'tested')];
    check('the headline is cued on its first word, takes the lines it measures, and the key line moves below it', claim[1] === 0 && claim[2] >= 2 && Math.abs(claim[3] - 3.35) < 1e-6 && tested[1] === claim[2], spokenHeadline);
  }

  d = copyOf('pin_missing_object');
  edit(d, 'text.js', 'object: \'motor\'', 'object: \'rotor\'');
  await refused('a pin bound to an object that does not exist', d, ['entry "motor"', 'no object "rotor"']);

  d = copyOf('pin_hidden');
  edit(d, 'episode.js', '      W.shaft.rotation.x = v * 1.6;', '      W.shaft.rotation.x = v * 1.6;\n      W.props.motor.visible = false;');
  await refused('a pin whose object is hidden at its cue', d, ['entry "motor"', 'its object "motor" is hidden at its cue']);

  d = copyOf('pin_off_screen');
  edit(d, 'episode.js', 'const motor = group(null, [-0.5, TOP, 0]);', 'const motor = group(null, [-6, TOP, 0]);');
  await refused('a pin whose object is off screen at its cue', d, ['entry "motor"', 'its object "motor" is off screen at its cue']);

  d = copyOf('pin_behind');
  edit(d, 'episode.js', '  const weight = group(null, [0.1, TOP, 0.12]);', '  const screen = group(null, [-0.5, TOP, 0.5]);\n  box(1.2, 1.2, 0.02, \'card\', [0, 0.3, 0], null, screen, 0);\n  W.prop(\'screen\', screen, true);\n  const weight = group(null, [0.1, TOP, 0.12]);');
  await refused('a pin whose object is behind another object at its cue', d, ['entry "motor"', 'its object "motor" is behind "screen"']);

  d = copyOf('slot_taken');
  addText(d, 'Otra línea');
  addEntry(d, '{ id: \'second\', kind: \'key\', text: [2, 5], cue: { take: \'s02a\', say: \'prueba\' }, until: \'shot\', slot: 0 }');
  await refused('two entries alive in one line of a zone', d, ['entry "second"', 'line 0 of zone "left" is held by entry "tested"']);

  d = copyOf('slot_free');
  addText(d, 'Otra línea');
  addEntry(d, '{ id: \'second\', kind: \'key\', text: [2, 5], cue: { take: \'s02a\', say: \'prueba\' }, until: \'shot\' }');
  const second = await builds('the same second key line without a fixed line', d, page => page.evaluate(() => window.__plan().entries.find(e => e.id === 'second')));
  if (second) {
    check('it takes the next free line of the zone, below the first', second.slot === 1 && second.box[1] > 160, second);
  }

  d = copyOf('counter_wrong');
  edit(d, 'text.js', 'steps: [{ say: \'una\', value: 1 }]', 'steps: [{ say: \'una\', value: 2 }]');
  await refused('a counter whose number is not the spoken one', d, ['entry "count"', 'the plan states 2 but the voice says "una" (1)']);

  d = copyOf('two_pauses');
  addText(d, 'Piensa');
  edit(d, 'text.js', 'say: \'una\' }, until: \'shot\'', 'say: \'una\' }, until: { take: \'s02a\', end: true }');
  addEntry(d, '{ id: \'think\', kind: \'pause\', text: [2, 5], cue: { take: \'s02a\', end: true, plus: 1 }, seconds: 2 }');
  addEntry(d, '{ id: \'again\', kind: \'pause\', text: [2, 5], cue: { take: \'s02a\', end: true, plus: 1.5 }, seconds: 1 }');
  await refused('two pause cards standing in the one place there is', d, ['zone "pause" holds one entry']);

  d = copyOf('lens_third');
  edit(d, 'episode.js', '  return {\n    camera: close.cam,', '  camera({ lens: 85, keys: [{ t: 0, p: [0, 1, 3], l: LOOK }] });\n  return {\n    camera: close.cam,');
  await refused('a third lens', d, ['this film already has 2 lenses', '85 mm']);

  d = copyOf('shot_cue_unspoken');
  edit(d, 'episode.js', 'cue(\'s02a\', \'prueba\')', 'cue(\'s02a\', \'ensayo\')');
  await refused('a cue in the world\'s code that the voice does not say', d, ['"ensayo" is not said in take s02a']);

  // ---- 2b. slips of the keyboard, code that throws while the page loads, one shot only, a second language
  section('2b. Slips are refused too; a page that cannot start says so; one shot only; a second language');
  const KEY = 'say: \'una\' }, until: \'shot\'';
  const slips = [
    ['slot_no_line', 'a line that is not a line of its zone (slot: -2)', KEY, KEY + ', slot: -2', ['entry "tested"', 'slot -2 is not a line of zone "left"']],
    ['slot_fraction', 'a line and a half (slot: 1.5)', KEY, KEY + ', slot: 1.5', ['entry "tested"', 'slot 1.5 is not a line of zone "left"']],
    ['key_unknown', 'a key no entry has ("untill")', KEY, 'say: \'una\' }, untill: \'shot\'', ['entry "tested"', 'has no key "untill"']],
    ['cue_key_unknown', 'a key no cue has ("sya")', KEY, 'sya: \'una\' }, until: \'shot\'', ['entry "tested"', 'its cue has no key "sya"']],
    ['lead_no_number', 'a lead that is not a number', KEY, 'say: \'una\', lead: \'x\' }, until: \'shot\'', ['entry "tested"', 'lead (seconds) must be a number']],
    ['until_no_list', 'an until that names a list the plan does not have', KEY, 'say: \'una\' }, until: { group: \'toString\' }', ['entry "tested"', 'until names a list ("toString") that is not in the plan']],
    ['nth_far', 'a phrase asked for the fourth time it is said', KEY, 'say: \'una\', nth: 3 }, until: \'shot\'', ['entry "tested"', '"una" is not said 4 times in take s02a']],
  ];
  for (const [name, what, from, to, needles] of slips) {
    d = copyOf(name);
    edit(d, 'text.js', from, to);
    await refused(what, d, needles);
  }
  d = copyOf('entry_null');
  addEntry(d, 'null');
  await refused('an entry that is not an entry (null)', d, ['entry 6 of the plan is not an entry']);

  d = copyOf('plan_key_unknown');
  edit(d, 'text.js', 'inworld: [[2, 3]],', 'inwrold: [[2, 3]],');
  await refused('a key the plan does not have ("inwrold")', d, ['the plan has no key "inwrold"']);

  d = copyOf('file_missing');
  edit(d, 'episode.js', 'plan: PLAN }', 'plan: \'file\' }');
  await refused('plan: \'file\' without the file', d, ['<episode>/es/plan.json, which could not be read']);
  fs.writeFileSync(fileOf(d, LANG + '/plan.json'), '{ "entries": [ {');
  await refused('plan: \'file\' with a file that was cut short', d, ['<episode>/es/plan.json, which could not be read', 'JSON']);

  d = copyOf('pause_in_lines');
  addText(d, 'PIENSA');
  addEntry(d, '{ id: \'think\', kind: \'pause\', text: [2, 5], zone: \'left\', cue: { take: \'s02a\', end: true }, seconds: 2 }');
  await refused('a pause card put in a zone of lines', d, ['entry "think"', 'has a place of its own, not a line']);

  d = copyOf('film_furniture');
  edit(d, 'episode.js', 'world, plan: PLAN }', 'world, plan: PLAN, furniture: () => ({}) }');
  await refused('film() with furniture of its own, which throws while the page loads', d, ['an episode with a text plan gives no furniture of its own']);

  d = copyOf('shot_twice');
  edit(d, 'episode.js', 'shot(\'bench\', \'s02a\'', 'shot(\'open\', \'s02a\'');
  await refused('a shot declared twice, which throws while the page loads', d, ['shot "open" is declared twice']);

  d = copyOf('top_level_slip');
  edit(d, 'episode.js', 'const TOP = 0.93;', 'const TOP = 0.93;\nnoSuchThing.at.all = 1;');
  await refused('a slip at the top of episode.js', d, ['noSuchThing is not defined']);

  d = copyOf('hold_past_end');
  edit(d, 'episode.js', 'hold: { from: 3.4, seconds: 1.0 }', 'hold: { from: 30, seconds: 1.0 }');
  await refused('a hold that does not fit in its shot', d, ['shot "bench"', 'does not fit in the shot']);

  d = copyOf('camera_keys_order');
  edit(d, 'episode.js', 'keys: [{ t: 0, p: [0.5, 1.5, 3.6], l: LOOK }, { t: 2.4,', 'keys: [{ t: 5, p: [0.5, 1.5, 3.6], l: LOOK }, { t: 2.4,');
  await refused('a camera whose keys are not in the order of their times', d, ['camera: its keys are not in the order of their times']);

  d = copyOf('glass_and_ghost');
  edit(d, 'episode.js', '  const weight = group(null, [0.1, TOP, 0.12]);', '  const pane = group(null, [-0.5, TOP, 0.5]);\n  box(1.2, 1.2, 0.02, \'glass\', [0, 0.3, 0], null, pane, 0);\n  W.prop(\'pane\', pane, true);\n'
    + '  const ghost = group(null, [-0.5, TOP, 0.7]);\n  box(1.2, 1.2, 0.02, \'card\', [0, 0.3, 0], null, ghost, 0);\n  W.prop(\'ghost\', ghost, true);\n  W.onReset.push(() => { ghost.userData.fade = 0; });\n  const weight = group(null, [0.1, TOP, 0.12]);');
  const through = await builds('a pane of glass and a thing that has not arrived yet, both in front of the motor', d, page => page.evaluate(async () => {
    await window.__seek(5.2, { raster: true });
    return window.__planAt().find(e => e.id === 'motor');
  }));
  if (through) {
    check('neither hides the pin\'s object: the pin is on screen and its object is seen', through.shown && through.object.shown && through.object.onScreen && !through.object.occluded, through);
  }

  // the plate behind a key line: as dark as the picture behind the words is bright, never lighter than --plan-plate
  const plateAt = page => page.evaluate(async () => {
    await window.__seek(5.2, { raster: true });
    const plate = document.querySelector('#type > .hlplate');
    return plate && plate.style.display !== 'none' ? Number(plate.style.getPropertyValue('--k')) : null;
  });
  const plateDark = await builds('the template, for the plate behind its key line', base, plateAt);
  d = copyOf('bright_behind');
  edit(d, 'episode.js', '  const weight = group(null, [0.1, TOP, 0.12]);', '  const glare = group(null, [-0.7, 1.4, -0.3]);\n  mesh(gSphere(0.25), emitter(9), [0, 0, 0], null, glare).castShadow = false;\n  W.prop(\'glare\', glare, true);\n  const weight = group(null, [0.1, TOP, 0.12]);');
  const plateBright = await builds('the same film with a glaring light behind the key line', d, plateAt);
  check('the plate is at its least (0.5) over the dark wall and at full strength over the glare', plateDark === 0.5 && plateBright > 0.95, [plateDark, plateBright]);

  d = copyOf('number_words');
  edit(d, 'episode.js', 'import { shot, camera, cue, lamp } from \'@engine/page/devices.js\';', 'import { shot, camera, cue, lamp, numberIn } from \'@engine/page/devices.js\';\nwindow.__numberIn = numberIn;');
  const numbers = await builds('the numbers a counter reads in a spoken phrase', d, page => page.evaluate(() =>
    [['una', 'es'], ['una prueba', 'es'], ['dos mil', 'es'], ['a hundred', 'en'], ['23,000', 'en'], ['85', 'es'], ['dos de tres', 'es'], ['ciento veinte', 'es'], ['prueba', 'es'], ['deux', 'fr']].map(([p, l]) => String(window.__numberIn(p, l)))));
  if (numbers) {
    check('«una» 1, «dos mil» 2000, «a hundred» 100, «23,000» 23000; two numbers or one it cannot read is NaN (refused), no number is null (refused)',
      numbers.join(' ') === '1 1 2000 100 23000 85 NaN NaN null null', numbers);
  }

  for (const only of ['open', 'bench']) {
    const one = await builds('the template opened for the shot "' + only + '" only (tools/shot.cjs --only=' + only + ')', base, page => page.evaluate(() => {
      const plan = window.__plan();
      return { partial: plan.partial, left_out: plan.left_out, ids: plan.entries.map(e => e.id), shots: window.__devices().shots.map(s => s.id) };
    }), { only });
    if (one) {
      const want = only === 'open' ? { ids: 'title,progress,tested,count', left_out: 'motor' } : { ids: 'title,progress,tested,count,motor', left_out: '' };
      check('it builds that shot alone; every text of the plan is made' + (only === 'open' ? ', the pin of the other shot is left out and the page says so' : ', and this shot\'s pin with them'),
        one.partial === true && one.shots.join() === only && one.ids.join() === want.ids && one.left_out.join() === want.left_out, one);
    }
  }

  // English, without a recording: the same clock with English words (the page needs no sound to be built and gated)
  d = copyOf('second_language');
  fs.cpSync(fileOf(d, LANG), fileOf(d, 'en'), { recursive: true });
  editJSON(d, 'en/script.json', s => {
    s.lang = 'en';
    s.sections[0].texto = ['FILM ENGINE · TEMPLATE', 'Engine test'];
    s.sections[1].texto = ['A test of the engine', 'MOTOR', 'TESTS', 'BENCH 01', 'TEST BENCH'];
    s.sections[1].voz = '«This is a test of the engine.»';
    s.lines[0].text = 'This is a test of the engine.';
  });
  editJSON(d, 'en/time.json', t => {
    const old = t.lines[0].words;
    t.lang = 'en';
    t.lines[0].text = 'This is a test of the engine.';
    t.lines[0].words = ['This', 'is', 'a', 'test', 'of', 'the', 'engine.'].map((w, i) => ({ w, s: i < 6 ? old[i].s : old[5].s + 0.2, e: i < 5 ? old[i].e : i === 5 ? old[5].s + 0.15 : old[5].e }));
  });
  edit(d, 'episode.js', 'cue(\'s02a\', \'prueba\')', 'cue(\'s02a\', { es: \'prueba\', en: \'test\' })');
  edit(d, 'text.js', 'steps: [{ say: \'una\', value: 1 }]', 'steps: [{ say: { es: \'una\', en: \'a\' }, value: 1 }]');
  edit(d, 'text.js', 'object: \'motor\', cue: { take: \'s02a\', say: \'motor\' }', 'object: \'motor\', cue: { take: \'s02a\', say: { es: \'motor\', en: \'engine\' } }');
  await refused('in English, a key line cued on a phrase that is only Spanish', d, ['entry "tested"', 'the cue phrase "una" is not said in take s02a (en: "This is a test of the engine.")'], { lang: 'en' });
  edit(d, 'text.js', KEY, 'say: { es: \'una\', en: \'a\' } }, until: \'shot\'');
  const english = await builds('the same film with a phrase for each language, in English', d, page => page.evaluate(async () => {
    const plan = Object.fromEntries(window.__plan().entries.map(e => [e.id, e]));
    await window.__seek(5.4, { raster: true });
    return { lang: window.__plan().lang, tested: plan.tested, pin: plan.motor.cue, counter: window.__planAt().find(e => e.id === 'count').value, engine: window.__time.lines[0].words[6].s };
  }), { lang: 'en' });
  if (english) {
    check('its texts are the English script\'s, the key line is cued on «a», the pin on «engine», and the counter reads 1 from «a»',
      english.lang === 'en' && english.tested.text === 'A test of the engine' && Math.abs(english.tested.cue - 3.776) < 1e-6 && Math.abs(english.pin - english.engine) < 1e-6 && english.counter === 1, english);
    const ge = gate(d, { lang: 'en' });
    const gs = gate(d);
    check('the gate passes on it in English and in Spanish', ge.status === 0 && ge.pass && gs.status === 0 && gs.pass,
      [...Object.values(ge.checks), ...Object.values(gs.checks)].filter(c => !c.pass).map(c => [c.id, c.findings]).concat([ge.err.slice(-200), gs.err.slice(-200)]));
  }

  // ---- 3. each check, failing
  section('3. Checks that fail on a film that builds');
  d = copyOf('too_brief');
  edit(d, 'text.js', 'say: \'una\' }, until: \'shot\'', 'say: \'una\' }, until: { seconds: 0.5 }');
  fails('a text shown for half a second', d, 'plan_coverage', ['entry "tested"', 'on screen 0.50 s from its cue']);

  d = copyOf('stray_text');
  edit(d, 'episode.js', 'import { PLAN } from \'./text.js\';', 'import { PLAN } from \'./text.js\';\nimport { keyText } from \'@engine/page/type.js\';');
  edit(d, 'episode.js', 'shot(\'bench\', \'s02a\', ({ W }) => {', 'shot(\'bench\', \'s02a\', ({ W, tx }) => {\n  keyText(tx(2, 0), { x: 220, y: 176, w: 1500, size: 56, at: 4.2, out: 9 });');
  fails('a text typed by shot code over a plan entry', d, 'plan_layout', ['entry "tested"', 'overlap by']);

  d = copyOf('object_leaves');
  edit(d, 'episode.js', '      W.shaft.rotation.x = v * 1.6;', '      W.shaft.rotation.x = v * 1.6;\n      W.props.motor.visible = u < 3;');
  fails('an object that leaves while its pin is still due', d, 'cue_bound', ['entry "motor"', 'bound to "motor"', 'its object is hidden']);

  d = copyOf('lamp_hood');
  edit(d, 'episode.js', '  const weight = group(null, [0.1, TOP, 0.12]);', '  const hood = group(null, [0.62, TOP, 0.1]);\n  box(0.2, 0.5, 0.02, \'black\', [0, 0.2, 0], null, hood, 0);\n  W.prop(\'hood\', hood, true);\n  const weight = group(null, [0.1, TOP, 0.12]);');
  fails('a lamp that lights behind a hood', d, 'cue_bound', ['lamp "lamp"', 'the lamp is behind "hood"']);

  d = copyOf('outside_safe');
  edit(d, 'episode.js', 'import { PLAN } from \'./text.js\';', 'import { PLAN } from \'./text.js\';\nimport { keyText } from \'@engine/page/type.js\';');
  edit(d, 'episode.js', 'shot(\'bench\', \'s02a\', ({ W }) => {', 'shot(\'bench\', \'s02a\', ({ W, tx }) => {\n  keyText(tx(2, 1), { x: 1750, y: 600, size: 56, at: 4.2, out: 9 });');
  fails('a text typed by shot code at the edge of the frame', d, 'plan_layout', ['"MOTOR" (keyline', 'past the safe area']);

  // the looks each check takes at the page itself (the cases above fail on the plan's own arithmetic, or on shot code's text)
  d = copyOf('comes_late');
  edit(d, 'text.js', 'say: \'una\' }, until: \'shot\'', 'say: \'una\', lead: -1.5 }, until: \'shot\'');
  fails('a text that comes a second and a half after its cue', d, 'plan_coverage', ['entry "tested"', 'it is not on screen', 'it comes too late']);

  d = copyOf('hidden_early');
  edit(d, 'episode.js', '      W.shaft.rotation.x = v * 1.6;', '      W.shaft.rotation.x = v * 1.6;\n      W.props.motor.visible = u < 2.43;');
  fails('a label whose object, and so the label, is hidden a second after it came', d, 'plan_coverage', ['entry "motor"', 'it is not on screen', 'before it can be read']);

  d = copyOf('moved_out_of_place');
  edit(d, 'episode.js', '      W.shaft.rotation.x = v * 1.6;', '      W.shaft.rotation.x = v * 1.6;\n      for (const el of document.querySelectorAll(\'.plan-tested\')) {\n        el.style.marginTop = \'120px\';\n      }');
  fails('a plan text that shot code moves 120 px down', d, 'plan_layout', ['entry "tested"', 'out of its place in zone "left"']);

  d = copyOf('pin_beside');
  edit(d, 'episode.js', '      W.shaft.rotation.x = v * 1.6;', '      W.shaft.rotation.x = v * 1.6;\n      for (const el of document.querySelectorAll(\'.plan-motor\')) {\n        el.style.marginLeft = \'60px\';\n      }');
  fails('a pin drawn 60 px beside the place of its object', d, 'cue_bound', ['entry "motor"', 'it is 60 px from its object']);

  d = copyOf('headline_sentence');
  addText(d, 'Esta es una prueba del motor');
  addEntry(d, '{ id: \'claim\', kind: \'headline\', text: [2, 5], cue: { take: \'s02a\' }, until: \'shot\', zone: \'lower\' }');
  const sentence = await builds('a headline that is the whole spoken sentence', d, page => page.evaluate(() => window.__plan().entries.find(e => e.id === 'claim')));
  if (sentence) {
    check('the plan reports the moment the voice begins its last word (4.331 s), from which it is whole', Math.abs(sentence.whole - 4.331) < 1e-6 && Math.abs(sentence.cue - 3.35) < 1e-6, sentence);
    const cs = planChecksOf(d);
    check('the plan checks pass on it: its words rise as they are said, and that is neither late nor out of place', PLAN_CHECKS.every(id => cs[id] && cs[id].pass), PLAN_CHECKS.map(id => cs[id] && [id, cs[id].findings]));
  }

  d = copyOf('params_wrong');
  editStandard(d, c => {
    c.plan_coverage.params.min_seconds_per_word = 'x';
    c.plan_layout.params.box_toll = 5;
    c.cue_bound.params.max_px = 'far';
  });
  const wrong = planChecksOf(d);
  const said = id => (wrong[id] ? wrong[id].detail + ' ' + wrong[id].findings.join(' ') : '');
  check('a param of the wrong kind or one the check does not know stops the check: it could not run, and says which param',
    PLAN_CHECKS.every(id => wrong[id] && wrong[id].pass === false && said(id).includes('the check could not run'))
    && said('plan_coverage').includes('«min_seconds_per_word»') && said('plan_layout').includes('unknown param «box_toll»') && said('cue_bound').includes('«max_px»'), PLAN_CHECKS.map(said));

  // ---- every other kind, and the plan as a file
  section('3b. The other kinds of entry, and the plan as a file');
  d = copyOf('kinds');
  for (const words of ['Una prueba', 'Del motor', 'PARTE 1 DE 1', 'PIENSA UN MOMENTO', 'seek(t)']) {
    addText(d, words);
  }
  edit(d, 'text.js', 'say: \'una\' }, until: \'shot\'', 'say: \'una\' }, until: { take: \'s02a\', end: true }');
  addEntry(d, '{ id: \'steps\', kind: \'list\', zone: \'lower\', until: { take: \'s02a\', end: true }, items: [{ text: [2, 5], cue: { take: \'s02a\' } }, { text: [2, 6], cue: { take: \'s02a\' } }] }');
  addEntry(d, '{ id: \'part\', kind: \'marker\', text: [2, 7], cue: { take: \'s02a\', start: true } }');
  addEntry(d, '{ id: \'where\', kind: \'mono\', case: \'keep\', zone: \'left\', text: [2, 9], cue: { take: \'s02a\', say: \'motor\' }, until: { entry: \'think\' } }');
  addEntry(d, '{ id: \'look\', kind: \'ring\', object: \'weight\', cue: { take: \'s02a\', say: \'prueba\' } }');
  addEntry(d, '{ id: \'think\', kind: \'pause\', text: [2, 8], cue: { take: \'s02a\', end: true, plus: 1 }, seconds: 2 }');
  const kinds = await builds('a film with a list, a marker, a label, a ring and a pause', d, page => page.evaluate(async () => {
    const plan = Object.fromEntries(window.__plan().entries.map(e => [e.id, e]));
    await window.__seek(plan.look.cue + 0.6, { raster: true });
    const ring = window.__planAt().find(e => e.id === 'look');
    await window.__seek(4.9, { raster: true });
    const now = [...document.querySelectorAll('#type > .keyline.item')].filter(el => el.style.display !== 'none').map(el => el.classList.contains('now'));
    const caps = id => getComputedStyle(document.querySelector('.mono.plan-' + id)).textTransform;
    return { plan, ring, now, thinks: window.__thinks, caps: { where: caps('where'), part: caps('part') } };
  }));
  if (kinds) {
    const P = kinds.plan;
    check('the list\'s lines appear one by one as the voice names each (3.776 s, 4.203 s), in lines 0 and 1 of the lower third, and leave together',
      Math.abs(P.steps_1.cue - 3.776) < 1e-6 && Math.abs(P.steps_2.cue - 4.203) < 1e-6 && P.steps_1.slot === 0 && P.steps_2.slot === 1 && P.steps_1.zone === 'lower' && P.steps_1.out === P.steps_2.out && P.steps_1.group === 'steps', [P.steps_1, P.steps_2]);
    check('the line being said is the one marked: once the voice is on the second, only the second is', JSON.stringify(kinds.now) === '[false,true]', kinds.now);
    check('the label takes the first free line of the left column, under the key line, and leaves as the pause card appears', P.where.slot === 1 && P.tested.slot === 0 && P.where.out < P.think.at && P.where.out > P.think.at - 0.5, [P.where, P.think]);
    check('an entry with "case": "keep" shows its letters as written (a code name), and one without it keeps the capitals', kinds.caps.where === 'none' && kinds.caps.part === 'uppercase', kinds.caps);
    check('the marker stays the theme\'s 3.6 s in the upper left zone', P.part.zone === 'marker' && Math.abs(P.part.out - P.part.cue - 3.6) < 1e-6, P.part);
    check('the ring is around its object: its centre is where the weight is on the stage', kinds.ring.shown && Math.hypot(kinds.ring.point[0] - kinds.ring.object.p[0], kinds.ring.point[1] - kinds.ring.object.p[1]) < 1.5, kinds.ring);
    check('the pause is the engine\'s own (the sound and the checks see it): 2 s from one second after the take', kinds.thinks.length === 1 && Math.abs(kinds.thinks[0][0] - P.think.cue) < 1e-6 && Math.abs(kinds.thinks[0][1] - kinds.thinks[0][0] - 2) < 1e-6, kinds.thinks);
    const gk = gate(d);
    check('the whole gate passes on that film', gk.status === 0 && gk.pass && planChecks.every(id => gk.checks[id] && gk.checks[id].pass), Object.values(gk.checks).filter(c => !c.pass).map(c => [c.id, c.findings]).concat([gk.err.slice(-300)]));
  }

  d = copyOf('plan_file');
  const asData = new Function('return ' + fs.readFileSync(fileOf(d, 'text.js'), 'utf8').replace(/^[\s\S]*?export const PLAN = /, '').replace(/;\s*$/, ''))();
  fs.writeFileSync(fileOf(d, LANG + '/plan.json'), JSON.stringify(asData, null, 1));
  fs.rmSync(fileOf(d, 'text.js'));
  edit(d, 'episode.js', 'import { PLAN } from \'./text.js\';\n', '');
  edit(d, 'episode.js', 'plan: PLAN }', 'plan: \'file\' }');
  const fromFile = await builds('the plan given as <episode>/es/plan.json', d, page => page.evaluate(() => JSON.stringify(window.__plan())));
  if (fromFile && facts) {
    check('it is the same film: the page reports the same plan, entry for entry', fromFile === JSON.stringify(facts.plan), fromFile.slice(0, 300));
    const rules = require(path.join(ENGINE, 'tools', 'rules.cjs'));
    const Pf = lib.project({ project: d });
    const h1 = await rules.inputHash(Pf, EP, LANG);
    editJSON(d, LANG + '/plan.json', p => { p.entries[2].cue.say = 'dos'; });
    const h2 = await rules.inputHash(Pf, EP, LANG);
    check('the plan file is part of what a gate result is made from: changing it changes the film\'s input hash', h1 !== h2, [h1, h2]);
    await refused('a cue phrase in the plan file that the voice does not say', d, ['entry "tested"', '"dos" is not said in take s02a']);
  }

  // ---- 4. breaths
  section('4. Breaths: the film\'s clock and the world\'s');
  d = copyOf('breaths');
  editJSON(d, LANG + '/script.json', s => { s.lines.push({ id: 's02b', part: 's02', text: s.lines[0].text }); });
  editJSON(d, LANG + '/takes.json', t => { t.s02b = t.s02a; });
  editJSON(d, 'plan.json', p => { p[LANG] = { pauses: { s02a: 1.0 } }; });
  edit(d, 'text.js', 'object: \'motor\', cue: { take: \'s02a\', say: \'motor\' }', 'object: \'motor\', cue: { take: \'s02b\', say: \'motor\' }');
  edit(d, 'episode.js', 'import { PLAN } from \'./text.js\';', 'import { PLAN } from \'./text.js\';\nimport { clocks } from \'@engine/page/plan.js\';\nwindow.__clocks = clocks;');
  const tb = tool('tiempo.py', [EP, LANG, '--project=' + d]);
  const clock = tb.status === 0 ? JSON.parse(fs.readFileSync(fileOf(d, LANG + '/time.json'), 'utf8')) : null;
  check('tiempo.py makes the copy\'s clock with one breath of a second after the first take', !!clock && clock.pauses && clock.pauses.length === 1 && clock.pauses[0].dur === 1 && clock.lines.length === 2, tb.err.slice(-300));
  const br = await builds('the film with a breath', d, async page => {
    const word = await page.evaluate(() => window.__time.lines[1].words[5].s);
    return page.evaluate(async t => {
      const C = window.__clocks(window.__time);
      await window.__seek(t, { raster: true });
      const mid = window.__time.pauses[0].at + 0.5;
      const engineMid = await (async () => { await window.__seek(mid, { raster: true }); return window.__state.tw; })();
      await window.__seek(t, { raster: true });
      return {
        holds: window.__holds.length, breath: window.__time.pauses[0].at, back: [t, window.__time.lines[0].start + 0.3, mid + 0.2].map(f => [f, window.__toFilm(C.toWorld(f))]), word: t, engine: window.__state.tw, mine: C.toWorld(t), engineMid, mineMid: C.toWorld(mid),
        shots: window.__shots.map(s => [s.t0f, C.toFilm(s.t0), s.t1f, C.toFilm(s.t1)]), pin: window.__plan().entries.find(e => e.id === 'motor').cue,
      };
    }, word);
  });
  if (br) {
    const frame = 1 / 30 + 1e-6;
    check('a word after the breath: the world time plan.js gives is the engine\'s own, and so is the held moment inside the breath',
      br.holds === 1 && Math.abs(br.engine - br.mine) < 1e-6 && Math.abs(br.engineMid - br.mineMid) <= frame && Math.abs(br.word - br.engine - 1) < 1e-6, br);
    check('window.__toFilm is the inverse of the film to world mapping, breaths included (a time after the breath, one before it, one inside it which lands on the held moment)', br.back.slice(0, 2).every(([f, g]) => Math.abs(f - g) < 1e-6) && Math.abs(br.back[2][1] - br.breath) <= 1 / 30 + 1e-6, br.back);
    check('the shots\' starts and ends on the film\'s clock are the engine\'s own', br.shots.every(s => Math.abs(s[0] - s[1]) <= frame && Math.abs(s[2] - s[3]) <= frame), br.shots);
    check('the pin is cued on the word of the second take, on the film\'s clock', Math.abs(br.pin - br.word) < 1e-6, br);
    const gb = gate(d);
    check('the gate passes on the film with a breath (the pin, the counter and the lamp are judged across it)', gb.status === 0 && gb.pass && planChecks.every(id => gb.checks[id] && gb.checks[id].pass), Object.values(gb.checks).filter(c => !c.pass).map(c => [c.id, c.findings]).concat([gb.err.slice(-300)]));
  }

  // ---- 5. the saving
  section('5. The saving: the same type layer in the old furniture style');
  const moments = [1.5, 4.3, 5.2, 6.6, 9.0];
  const planWords = await builds('the template again, for its words', base, async page => {
    const out = [];
    for (const t of moments) {
      out.push(await wordsAt(page, t));
    }
    return out;
  });
  d = copyOf('old_style');
  oldStyle(d);
  const oldWords = await builds('the old-style copy', d, async page => {
    const out = [];
    for (const t of moments) {
      out.push(await wordsAt(page, t));
    }
    return out;
  });
  if (planWords && oldWords) {
    const texts = list => list.map(m => m.map(e => e.text + '@' + e.size).join(' / '));
    let worst = 0;
    planWords.forEach((m, i) => m.forEach((e, k) => {
      const o = oldWords[i][k];
      if (o && o.text === e.text) {
        worst = Math.max(worst, ...e.box.map((v, j) => Math.abs(v - o.box[j])));
      }
    }));
    check('both put the same words at the same size on screen at the five moments looked at', JSON.stringify(texts(planWords)) === JSON.stringify(texts(oldWords)) && planWords.every(m => m.length > 0), { plan: texts(planWords), old: texts(oldWords) });
    check('and in the same places, to ' + worst.toFixed(1) + ' px (under 12)', worst < 12, worst);
  }
  // that copy is a film without a text plan: the plan checks have nothing to judge, and say so
  if (oldWords) {
    const none = planChecksOf(d);
    check('a film without a text plan fails the three plan checks, each saying that it has none',
      PLAN_CHECKS.every(id => none[id] && none[id].pass === false && none[id].findings.join(' ').includes('the film has no text plan')), PLAN_CHECKS.map(id => none[id] && [id, none[id].pass, none[id].findings]));
    editStandard(d, c => {
      for (const id of PLAN_CHECKS) {
        c[id].params.optional = true;
      }
    });
    const excused = planChecksOf(d);
    check('with "optional": true in the standard they pass on it, and say that there was nothing to judge',
      PLAN_CHECKS.every(id => excused[id] && excused[id].pass === true && excused[id].detail.includes('nothing to judge')), PLAN_CHECKS.map(id => excused[id] && [id, excused[id].pass, excused[id].detail]));
  }
  const withPlan = written(fs.readFileSync(fileOf(TEMPLATE, 'text.js'), 'utf8'));
  const withOld = written(OLD_HELPERS + OLD_PIN + OLD_FURNITURE);
  summary.saving = { plan: withPlan, old_style: withOld, lines_saved: withOld.lines - withPlan.lines, chars_saved: withOld.chars - withPlan.chars };
  check('the plan is shorter: ' + withPlan.lines + ' lines (' + withPlan.chars + ' characters) against ' + withOld.lines + ' lines (' + withOld.chars + ' characters) in the old style', withPlan.lines < withOld.lines && withPlan.chars < withOld.chars, summary.saving);
  d = copyOf('old_style_wrong_cue');
  oldStyle(d);
  edit(d, 'episode.js', 'at: said(line, \'s02a\', \'motor\') - 0.15', 'at: at(\'s02a\', \'the engine\', 0.5)');
  edit(d, 'episode.js', '({ W, tx, line, t1 }) => {', '({ W, tx, line, at, t1 }) => {');
  const silent = await builds('the old style with a cue phrase the voice never says', d, page => page.evaluate(() => window.__missing()));
  if (silent) {
    check('what the old style lets through: that film builds, and the label lands at a fraction of the take (the page only lists it)', silent.length === 1 && silent[0].includes('the engine'), silent);
  }

  // ---- 6. existing films
  section('6. Existing films');
  try {
    const P = lib.project({ project: path.join(ENGINE, 'proof', 'ania.project.json') });
    const out = path.join(BASE, 'series_e13.bundle.js');
    await lib.bundle(P, 'e13_3.2', { outfile: out });
    const text = fs.readFileSync(out, 'utf8');
    check('the bundle of a delivered series episode (e13_3.2), built through the engine, holds neither plan.js nor devices.js', !text.includes('__planAt') && !text.includes('__devices') && text.length > 100000, text.length);
  } catch (e) {
    check('the bundle of a delivered series episode builds through the engine', false, String(e && e.message || e));
  }
  // and it cannot come to hold them: no file of the engine's own page reaches for the plan or the devices
  const core = ['engine.js', 'type.js', 'furniture.js', 'kit.js', 'theme.js', 'points.js', 'page.html'].filter(n => fs.existsSync(path.join(ENGINE, 'page', n)));
  const reaching = core.filter(n => /(plan|devices)\.js['"]/.test(fs.readFileSync(path.join(ENGINE, 'page', n), 'utf8')));
  check('no file of the engine\'s own page (' + core.join(', ') + ') imports plan.js or devices.js: only a film that asks for them gets them', core.length >= 5 && reaching.length === 0, reaching);

  if (browser) {
    await browser.close();
  }
  check('nothing was written in the engine\'s template', listing(TEMPLATE) === before);
  if (!KEEP && failures.length === 0) {
    fs.rmSync(CASES, { recursive: true, force: true });
  }
  return summary;
}

if (!takeLock()) {
  process.stderr.write('another run of proof/plan.cjs is at work in ' + BASE + ': wait for it and run this again\n');
  process.stdout.write(JSON.stringify({ running: true }) + '\n');
  process.exitCode = 3;
} else {
  const done = () => fs.rmSync(LOCK, { force: true });
  main().then(summary => {
    done();
    process.stderr.write('\n' + (failures.length ? failures.length + ' FAILED' : 'all passed') + ' (' + passed + ' passed)\n');
    process.stdout.write(JSON.stringify({ pass: failures.length === 0, passed, failed: failures, ...summary }) + '\n');
    process.exitCode = failures.length ? 1 : 0;
  }).catch(async e => {
    if (browser) {
      await browser.close().catch(() => {});
    }
    done();
    process.stderr.write(String(e && e.stack || e) + '\n');
    process.stdout.write(JSON.stringify({ pass: false, passed, failed: failures, error: String(e && e.message || e) }) + '\n');
    process.exitCode = 1;
  });
}
