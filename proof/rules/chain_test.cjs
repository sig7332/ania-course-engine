// The whole chain of the six rules (RULES.md), run the way a caller would run it, on one real episode.
//
//   node proof/rules/chain_test.cjs            every step; exit 0 only if every case passes
//   node proof/rules/chain_test.cjs --keep     leave the test's folder as it is at the end (it is emptied at the next start)
//
// The series is the proof project's (proof/ania.project.json, read where it is and never written to) and the standard is
// the proof project's standard as it is on disk (proof/ania.standard.json, copied). The test works on a copy of the project
// file in its own folder, proof/work/_chain test/, so that:
//   the standard can be changed there (to make a gate result stale) and frozen there (the lock is written beside the copy),
//     while the real standard stays as it is and stays unfrozen, which is the lead's decision;
//   nothing the other tests or tools keep in proof/work is touched, and the test can be run again;
//   every path has a space in it.
// The copy names the pilot ("pilot": "e13_3.2"), as the proof project does and as every project must before the freeze.
//
// The steps, each a command line of its own (node tools/<tool>.cjs ...), in the order a caller takes them:
//    1  standard.cjs status                       not frozen, the pilot named
//    2  brief.cjs --kind=review_still             REFUSED (exit 2): no gate result yet
//    3  job.cjs start -- node tools/gate.cjs      the gate as a job: the call comes back at once
//    4  job.cjs wait                              one call; done, exit 0; the gate's own line is the job's last line
//         gate.json: generic and lesson checks in one run, all passing
//    5  fingerprint.cjs --save=baseline           the film's shots, and the baseline
//    6  sheet.cjs --since=baseline                nothing changed: no shot, no sheet, no tile
//    7  sheet.cjs --shots=<first shot>            one small sheet (three frames) for the review brief
//       (the standard is edited: a threshold goes up)
//    8  brief.cjs --kind=review_still             REFUSED (exit 2): the gate result is stale
//    9  standard.cjs freeze                       REFUSED (exit 2): the pilot has no pass under the edited standard
//       (the standard is put back)
//   10  brief.cjs --kind=review_still             written: the model the policy gives, one image, one ledger line
//   11  gate.cjs <second episode>                 REFUSED (exit 2): rule 6, only the pilot before the freeze
//   12  fingerprint.cjs <second episode>          REFUSED (exit 2): the same rule in another tool
//   13  standard.cjs freeze --pilot --lang=en     frozen
//   14  gate.cjs <second episode> --only=...      allowed now (three checks that open no page)
//   15  standard.cjs status                       frozen
//
// For every step: stdout is exactly one line of JSON, and the exit code is the one the rules give (0 ok, 2 refused).
// Then the shared core (tools/rules.cjs) is asked directly where the integration changed it: gateOk on a gate result cut
// short, modelFor on a kind that is no kind. And during the chain: asking for the hash of a film that has not changed
// does not write its page bundle again.
//
// And the language: in a copy of the project that names Spanish as its main language ("main_lang": "es"), the gate and
// a review brief called without --lang work on the Spanish film (mainLanguageCases; commands that are not steps).
//
// Three things the integration settled are proved after the chain. Their commands are not steps of the chain and their
// stdout is counted apart:
//   rule 6 without a pilot    a project that names no pilot can build nothing before the freeze: the gate and the fingerprint
//                             are refused (exit 2) for every episode, each asked alone, and status says why. It used to let
//                             any single episode through, so a whole series could be built one by one with no freeze.
//   two bundles at once       lib.bundle builds beside the bundle's place and renames: four processes that bundle the pilot at
//                             the same moment, three times over, all end well; a reader that reads the file all the while
//                             never finds anything but a whole bundle; no temporary file is left.
//   other systems             the defaults lib.machine() takes on Linux and macOS (python3, no Direct3D), and that every
//                             place in the six parts that is written for Windows has its branch for the others.
//
// At the end: the characters all steps wrote to stdout are counted (what the chain costs a caller's context) and must be
// under 4,000; the real standard and its (absent) lock are as they were; the two episodes' source folders are as they were.
//
// Chrome is opened four times (the gate, the fingerprint, the two sheet runs), each for well under a minute; three frames
// are captured in all (step 7). Nothing is path traced and Blender is never started.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ENGINE = path.resolve(__dirname, '..', '..');
const TOOLS = path.join(ENGINE, 'tools');
const lib = require(path.join(TOOLS, 'lib.cjs'));
const rules = require(path.join(TOOLS, 'rules.cjs'));

const ANIA = path.join(ENGINE, 'proof', 'ania.project.json');
const PILOT = 'e13_3.2';
const SECOND = 'e02_1.2';
const LANG = 'en';
const STDOUT_MAX = 4000;
const KEEP = process.argv.includes('--keep');

const REAL = lib.project({ project: ANIA });
const BASE = path.join(REAL.work, '_chain test');
const PROJECT = path.join(BASE, 'project.json');
const STANDARD = path.join(BASE, 'standard.json');
const WORK = path.join(BASE, 'work');

// ---- the tally
const results = [];
function check(name, pass, info) {
  results.push({ name, pass: !!pass });
  const shown = info === undefined || pass ? '' : '   ' + String(typeof info === 'string' ? info : JSON.stringify(info)).slice(0, 600);
  process.stderr.write((pass ? '  ok    ' : '  FAIL  ') + name + shown + '\n');
  return !!pass;
}

// ---- one step of the chain: a tool started as a caller starts it. What it wrote to stdout is counted.
const steps = [];
const asides = [];
function step(label, tool, argv, wantCode, options = {}) {
  const started = Date.now();
  const r = spawnSync(process.execPath, [path.join(TOOLS, tool), ...argv], {
    cwd: options.cwd || ENGINE,
    encoding: 'utf8',
    timeout: 540000,
    windowsHide: true,
  });
  const stdout = String(r.stdout || '');
  const lines = stdout.split('\n');
  // exactly one line: some text, one line end, nothing after it
  const oneLine = lines.length === 2 && lines[1] === '' && lines[0].trim() !== '' && !lines[0].includes('\r');
  let json = null;
  try {
    json = JSON.parse(lines[0]);
  } catch (e) {
    json = null;
  }
  const isObject = json !== null && typeof json === 'object' && !Array.isArray(json);
  const record = { label, tool, code: r.status, chars: stdout.length, seconds: Math.round((Date.now() - started) / 100) / 10 };
  (options.aside ? asides : steps).push(record);
  process.stderr.write('\n' + label + '   (' + tool + ', exit ' + r.status + ', ' + stdout.length + ' characters of stdout, ' + record.seconds + ' s)\n');
  check(label + ': stdout is exactly one line of JSON', oneLine && isObject, stdout.slice(0, 400) || String(r.stderr || '').slice(-400));
  check(label + ': exit code ' + wantCode, r.status === wantCode, 'exit ' + r.status + ' ' + String(r.stderr || '').slice(-400));
  return { code: r.status, json: isObject ? json : {}, stdout, stderr: String(r.stderr || '') };
}

// Every file under a folder with its size and the time it was last written.
function listing(dir) {
  const out = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) {
        walk(f);
      } else {
        const s = fs.statSync(f);
        out.push(path.relative(dir, f) + ' ' + s.size + ' ' + s.mtimeMs);
      }
    }
  };
  walk(dir);
  return out.sort();
}

function readJSON(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function ledgerLines() {
  const file = path.join(WORK, 'ledger.jsonl');
  if (!fs.existsSync(file)) {
    return [];
  }
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}

// The cases on rules.cjs itself. Returns what each call answered; a call that throws answers { threw }.
function coreCases(P, gateFile) {
  const out = {};
  const answer = async () => {
    try {
      return await rules.gateOk(P, PILOT, LANG);
    } catch (e) {
      return { threw: String(e && e.message || e) };
    }
  };
  const model = (pol, kind) => {
    try {
      return rules.modelFor(pol, kind);
    } catch (e) {
      return e && e.refused ? 'refused' : 'threw: ' + e.message;
    }
  };
  const good = fs.readFileSync(gateFile, 'utf8');
  return (async () => {
    out.yes = await answer();
    fs.writeFileSync(gateFile, good.slice(0, 200));
    out.cut = await answer();
    fs.writeFileSync(gateFile, 'null\n');
    out.nul = await answer();
    fs.writeFileSync(gateFile, '[]\n');
    out.list = await answer();
    fs.writeFileSync(gateFile, good);
    out.back = await answer();
    const pol = rules.policy(P);
    out.model = model(pol, 'review_still');
    out.proto = model(pol, '__proto__');
    out.ctor = model(pol, 'constructor');
    out.noTier = model({ tiers: pol.tiers, kinds: { plain: {} } }, 'plain');
    return out;
  })();
}

// ---- rule 6 without a named pilot. The project is the test's own with "pilot" taken out and a standard of its own (the
// chain froze the other one), so nothing is frozen here.
function noPilotCases(cfg, standardText) {
  process.stderr.write('\nrule 6: a project that names no pilot\n');
  const file = path.join(BASE, 'no pilot.project.json');
  const work = path.join(BASE, 'no pilot work');
  const bare = { ...cfg, work: 'no pilot work', standard: 'no pilot.standard.json' };
  delete bare.pilot;
  fs.writeFileSync(file, JSON.stringify(bare, null, 1) + '\n');
  fs.writeFileSync(path.join(BASE, 'no pilot.standard.json'), standardText);
  const project = '--project=' + file;
  const none = lib.project({ project: file });
  check('the project names no pilot, has a standard and no lock', none.cfg.pilot === undefined && !!rules.standardHash(none) && rules.lock(none) === null);
  for (const ep of [PILOT, SECOND]) {
    const r = step(' A gate ' + ep + ', no pilot named', 'gate.cjs', [ep, '--lang=' + LANG, '--only=clock', project], 2, { aside: true });
    check(' A refused: the project names no pilot, and the refusal says where to name it', /names no pilot/.test(r.json.refused || '') && String(r.json.refused).includes(file) && /"pilot"/.test(r.json.refused), r.stdout);
  }
  let r = step(' A fingerprint ' + PILOT + ', no pilot named', 'fingerprint.cjs', [PILOT, '--lang=' + LANG, project], 2, { aside: true });
  check(' A refused by the same rule', /names no pilot/.test(r.json.refused || ''), r.stdout);
  r = step(' A sheet ' + PILOT + ' --all, no pilot named', 'sheet.cjs', [PILOT, '--lang=' + LANG, '--all', project], 2, { aside: true });
  check(' A refused by the same rule', /names no pilot/.test(r.json.refused || ''), r.stdout);
  r = step(' A standard status, no pilot named', 'standard.cjs', ['status', project], 0, { aside: true });
  check(' A status: not frozen, pilot null, and it says that no episode can be built until a pilot is named', r.json.frozen === false && r.json.pilot === null && /names no pilot/.test(r.json.why || ''), r.stdout);
  const one = ep => {
    try {
      rules.requireStandard(none, [ep]);
      return 'allowed';
    } catch (e) {
      return e.refused ? e.message : 'threw: ' + e.message;
    }
  };
  const all = fs.readdirSync(none.episodes).filter(ep => fs.existsSync(path.join(none.ep(ep), 'episode.js')));
  const let_through = all.filter(ep => !/names no pilot/.test(one(ep)));
  check(' A rules.requireStandard refuses every one of the series\' ' + all.length + ' episodes, each asked alone', all.length > 20 && let_through.length === 0, let_through);
  check(' A nothing was built for the project without a pilot', !fs.existsSync(work));
}

// ---- the language when --lang is not given. The project is the test's own with "main_lang": "es" and a standard and a
// work folder of its own. A caller that names no language gets the film the project is built in, in every tool of the
// chain: the gate writes under <ep>/es, and a review brief asks for the gate of es.
async function mainLanguageCases(cfg, standardText, taskFile) {
  process.stderr.write('\nthe language when --lang is not given: project.json "main_lang"\n');
  const file = path.join(BASE, 'spanish.project.json');
  const work = path.join(BASE, 'spanish work');
  fs.writeFileSync(file, JSON.stringify({ ...cfg, work: 'spanish work', standard: 'spanish.standard.json', main_lang: 'es' }, null, 1) + '\n');
  fs.writeFileSync(path.join(BASE, 'spanish.standard.json'), standardText);
  const project = '--project=' + file;
  let r = step(' B gate ' + PILOT + ' --only=clock, no --lang, main_lang es', 'gate.cjs', [PILOT, '--only=clock', project], 0, { aside: true });
  const esFile = path.join(work, PILOT, 'es', 'gate.partial.json');
  check(' B the gate ran on the Spanish film: its result is under ' + PILOT + '/es and says lang es; nothing was written for en',
    r.json.file === esFile && fs.existsSync(esFile) && readJSON(esFile).lang === 'es' && r.json.checks_pass === true && !fs.existsSync(path.join(work, PILOT, 'en')), r.stdout);
  check(' B item 4: the Spanish gate served the language\'s own bundle (<ep>/es/page.bundle.js), and built none for en', fs.existsSync(path.join(work, PILOT, 'es', 'page.bundle.js')) && !fs.existsSync(path.join(work, PILOT, 'page.bundle.js')), fs.readdirSync(path.join(work, PILOT)));
  const Pes = lib.project({ project: file });
  const hashEs = await rules.inputHash(Pes, PILOT), okEs = await rules.gateOk(Pes, PILOT);
  check(' B item 4: rules.inputHash, rules.gateFile and rules.gateOk take the main language when none is given', rules.gateFile(Pes, PILOT) === path.join(work, PILOT, 'es', 'gate.json')
    && hashEs === await rules.inputHash(Pes, PILOT, 'es') && /no gate result for .* es:/.test(okEs.why || ''), [hashEs, okEs.why]);
  // item 5: the same project file with a byte order mark, read by the gate
  const bomFile = path.join(BASE, 'bom.project.json');
  fs.writeFileSync(bomFile, '\uFEFF' + fs.readFileSync(file, 'utf8'));
  r = step(' B item 5 gate ' + PILOT + ' --only=clock through a project file with a byte order mark', 'gate.cjs', [PILOT, '--only=clock', '--project=' + bomFile], 0, { aside: true });
  check(' B item 5: it was read as the same project (main_lang es, the same work folder)', r.json.file === esFile && r.json.checks_pass === true, r.stdout);
  fs.rmSync(bomFile, { force: true });
  r = step(' B gate ' + PILOT + ' --only=clock --lang=en, main_lang es', 'gate.cjs', [PILOT, '--only=clock', '--lang=en', project], 0, { aside: true });
  check(' B --lang wins over main_lang: that result is under ' + PILOT + '/en', r.json.file === path.join(work, PILOT, 'en', 'gate.partial.json'), r.stdout);
  r = step(' B brief review_still, no --lang, main_lang es', 'brief.cjs', ['--kind=review_still', '--ep=' + PILOT, '--title=Review', '--task=' + taskFile, project], 2, { aside: true });
  check(' B the review brief is refused for want of the gate of es, and names the command with --lang=es', new RegExp('no review_still brief for ' + PILOT.replace('.', '\\.') + ' es: no gate result').test(r.json.refused || '') && /--lang=es/.test(r.json.refused || ''), r.stdout);
}

// ---- two bundles of one film at the same moment. Before each round the bundle in its place is replaced by a few bytes,
// so that every writer finds a file that differs from its own and puts its own in place. A reader reads the file all the
// while: what it reads must be those few bytes or the whole bundle, never anything else.
async function bundlesAtOnce(P) {
  process.stderr.write('\ntwo bundles of one film at the same moment\n');
  const file = P.out(PILOT, LANG, 'page.bundle.js');      // the language's own bundle
  const whole = fs.readFileSync(file);
  const wholeHash = crypto.createHash('sha1').update(whole).digest('hex');
  const old = Buffer.from('// an old bundle\n');
  const writer = 'const lib = require(process.argv[1]);'
    + ' lib.bundle(lib.project({ project: process.argv[2] }), process.argv[3], { lang: process.argv[4] }).then(() => process.exit(0), e => { process.stderr.write(String(e && e.stack || e)); process.exit(1); });';
  const WRITERS = 4;
  const ROUNDS = 3;
  const seen = { old: 0, whole: 0, other: [], unreadable: [] };
  const codes = [];
  const ends = [];
  for (let round = 0; round < ROUNDS; round++) {
    fs.writeFileSync(file, old);
    let running = WRITERS;
    const errs = [];
    for (let i = 0; i < WRITERS; i++) {
      const child = spawn(process.execPath, ['-e', writer, path.join(TOOLS, 'lib.cjs'), PROJECT, PILOT, LANG], { cwd: ENGINE, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      child.stderr.on('data', d => errs.push(String(d)));
      child.on('close', code => {
        codes.push(code);
        running -= 1;
      });
    }
    while (running > 0) {
      let got = null;
      try {
        got = fs.readFileSync(file);
      } catch (e) {
        seen.unreadable.push(e.code || e.message);
      }
      if (got) {
        if (got.equals(old)) {
          seen.old += 1;
        } else if (got.equals(whole)) {
          seen.whole += 1;
        } else {
          seen.other.push(got.length);
        }
      }
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    ends.push(crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex') === wholeHash);
    if (errs.length) {
      process.stderr.write(errs.join('').slice(0, 600) + '\n');
    }
  }
  const reads = seen.old + seen.whole + seen.other.length + seen.unreadable.length;
  process.stderr.write('  ' + reads + ' reads while ' + WRITERS + ' processes bundled, ' + ROUNDS + ' times: ' + seen.old + ' found the old file, ' + seen.whole + ' the whole bundle (' + whole.length + ' bytes), '
    + seen.other.length + ' anything else, ' + seen.unreadable.length + ' could not read\n');
  check(' B all ' + (WRITERS * ROUNDS) + ' bundles at once ended well (exit 0)', codes.length === WRITERS * ROUNDS && codes.every(c => c === 0), codes);
  check(' B after every round the bundle in its place is the whole bundle, byte for byte', ends.length === ROUNDS && ends.every(Boolean), ends);
  check(' B the reader found the old file or the whole bundle every time, never half a file (' + reads + ' reads, ' + seen.whole + ' of the whole bundle)', seen.other.length === 0 && seen.unreadable.length === 0 && seen.whole > 0 && reads > 20, seen);
  // the same inside one process: two calls at once take two temporary files
  fs.writeFileSync(file, old);
  const pair = await Promise.all([lib.bundle(P, PILOT, { lang: LANG }), lib.bundle(P, PILOT, { lang: LANG })]);
  check(' B two calls at once in one process: both name the bundle, and it is whole', pair.every(x => x === file) && fs.readFileSync(file).equals(whole));
  // a film that did not change is not written again, and a build that fails leaves the bundle as it was
  const time = fs.statSync(file).mtimeMs;
  await lib.bundle(P, PILOT, { lang: LANG });
  check(' B bundling a film that did not change writes nothing', fs.statSync(file).mtimeMs === time);
  const broken = path.join(BASE, 'broken film');
  fs.mkdirSync(path.join(broken, 'episodes', 'x01'), { recursive: true });
  fs.writeFileSync(path.join(broken, 'episodes', 'x01', 'episode.js'), 'window.__ready = true;\n');
  const B = lib.project({ project: broken });
  const brokenFile = await lib.bundle(B, 'x01');
  const good = fs.readFileSync(brokenFile);
  fs.writeFileSync(path.join(broken, 'episodes', 'x01', 'episode.js'), 'const broken = ;\n');
  let failed = false;
  try {
    await lib.bundle(B, 'x01');
  } catch (e) {
    failed = true;
  }
  check(' B a film that stops building: bundle() fails and the last good bundle stays in its place', failed && fs.readFileSync(brokenFile).equals(good) && good.length > 10);
  const left = [path.dirname(file), path.dirname(brokenFile)].flatMap(d => fs.readdirSync(d).filter(n => /\.tmp/.test(n)));
  check(' B no temporary file is left beside either bundle', left.length === 0, left);
  fs.rmSync(broken, { recursive: true, force: true });
}

// ---- other systems. Only Windows can be run here, so this proves what can be proved by reading: the defaults another
// system gets, and that each place written for Windows in the six parts has its branch for the others.
function otherSystems() {
  process.stderr.write('\nother systems (read, not run)\n');
  const mac = lib.systemDefaults('darwin');
  const linux = lib.systemDefaults('linux');
  const win = lib.systemDefaults('win32');
  check(' C lib.machine() defaults: python3 and no Direct3D on Linux and macOS, nothing changed on Windows',
    mac.python === 'python3' && linux.python === 'python3' && JSON.stringify(mac.browser_args) === '["--use-angle=metal"]' && JSON.stringify(linux.browser_args) === '[]' && Object.keys(win).length === 0, [mac, linux, win]);
  const here = lib.machine();
  const own = here._file ? JSON.parse(fs.readFileSync(here._file, 'utf8')) : {};
  check(' C what this computer\'s machine.json says wins over every default', Object.keys(own).every(k => JSON.stringify(here[k]) === JSON.stringify(own[k])), own);
  // every file of the six parts: a Windows-only program or path may appear only in a file that asks which system it is on
  const parts = ['job.cjs', 'brief.cjs', 'gate.cjs', 'standard.cjs', 'fingerprint.cjs', 'sheet.cjs', 'sheet_tile.py', 'tokens.py', 'rules.cjs', 'lib.cjs', 'install_rules.cjs'].map(n => path.join(TOOLS, n));
  const checksDir = path.join(ENGINE, 'checks');
  for (const n of fs.readdirSync(checksDir)) {
    if (/\.(cjs|py)$/.test(n)) {
      parts.push(path.join(checksDir, n));
    }
  }
  for (const n of fs.readdirSync(path.join(checksDir, '_series'))) {
    parts.push(path.join(checksDir, '_series', n));
  }
  const WINDOWS_ONLY = /taskkill|cmd\.exe|powershell\.exe|wmic|tasklist|comspec|SystemRoot|[A-Za-z]:[\\/]{1,2}(Users|Windows|Program)/i;
  const ASKS = /process\.platform|sys\.platform|os\.name\b/;
  const unguarded = [];
  for (const file of parts) {
    const text = fs.readFileSync(file, 'utf8');
    if (WINDOWS_ONLY.test(text) && !ASKS.test(text)) {
      unguarded.push(path.relative(ENGINE, file));
    }
  }
  check(' C of the ' + parts.length + ' files of the six parts, none names a Windows-only program or path without asking which system it is on', unguarded.length === 0, unguarded);
  const job = fs.readFileSync(path.join(TOOLS, 'job.cjs'), 'utf8');
  check(' C job.cjs has its branch for the other systems: the job leads its own process group, kill asks the group to end (SIGTERM) and then makes it (SIGKILL), ps tells when a process began',
    /detached: !WINDOWS/.test(job) && /process\.kill\(-pid, signal\)/.test(job) && /send\('SIGTERM'\)/.test(job) && /send\('SIGKILL'\)/.test(job) && /spawnSync\('ps', \['-o', 'lstart=', '-p'/.test(job));
}

async function main() {
  // ---- what must not change
  const realStandardText = fs.readFileSync(rules.standardFile(REAL), 'utf8');
  const realHash = rules.standardHash(REAL);
  const realLock = fs.existsSync(rules.lockFile(REAL));
  const before = [PILOT, SECOND].map(ep => listing(REAL.ep(ep)));

  // ---- the test's own project: the same series, the same standard, everything built in the test's folder
  fs.rmSync(BASE, { recursive: true, force: true });
  fs.mkdirSync(BASE, { recursive: true });
  const cfg = readJSON(ANIA);
  cfg._ = 'Made by proof/rules/chain_test.cjs from proof/ania.project.json: the same series, read only; what is built goes to this folder.';
  cfg.root = REAL.root;
  cfg.work = 'work';
  cfg.standard = 'standard.json';
  cfg.pilot = PILOT;
  if (cfg.scripts && cfg.scripts.base) {
    cfg.scripts.base = path.resolve(path.dirname(ANIA), cfg.scripts.base);
  }
  fs.writeFileSync(PROJECT, JSON.stringify(cfg, null, 1) + '\n');
  fs.writeFileSync(STANDARD, realStandardText);
  const P = lib.project({ project: PROJECT });
  const standard = rules.standard(P);
  const on = Object.keys(standard.checks).filter(id => standard.checks[id].on);
  const project = '--project=' + PROJECT;
  const taskFile = path.join(BASE, 'review task.md');
  fs.writeFileSync(taskFile, 'Look at the sheet of the first shot of episode 3.2. Say whether a student could read every text on it and whether any tile is blank, black or broken.\n');
  const sheetOne = path.join(WORK, PILOT, LANG, 'review', 'sheet_01.jpg');
  const reviewBrief = ['--kind=review_still', '--ep=' + PILOT, '--lang=' + LANG, '--title=Review the first shot of 3.2', '--task=' + taskFile, '--images=' + sheetOne, project];

  process.stderr.write('chain test: ' + PILOT + ' ' + LANG + ', project ' + PROJECT + '\n');
  check('the test works on the proof standard as it is on disk, with generic and lesson checks on', rules.standardHash(P) === realHash && on.includes('page_loads') && on.includes('spoken_coverage'), on.join(' '));

  // ---- 1. the standard is not frozen
  let r = step(' 1 standard status', 'standard.cjs', ['status', project], 0);
  check(' 1 not frozen, the pilot is ' + PILOT + ', no gate result yet', r.json.frozen === false && r.json.pilot === PILOT && r.json.hash === realHash && r.json.gates && r.json.gates.count === 0, r.stdout);

  // ---- 2. no review before the gate
  r = step(' 2 brief review_still before any gate', 'brief.cjs', reviewBrief, 2);
  check(' 2 refused: there is no gate result, and the refusal names gate.cjs', /no gate result/.test(r.json.refused || '') && r.json.use === 'tools/gate.cjs', r.stdout);
  check(' 2 nothing was written: no brief, no ledger', !fs.existsSync(path.join(WORK, 'briefs')) && ledgerLines().length === 0);

  // ---- 3 and 4. the gate, as a job
  const t0 = Date.now();
  r = step(' 3 job start: the gate', 'job.cjs', ['start', '--name=gate', project, '--', process.execPath, path.join(TOOLS, 'gate.cjs'), PILOT, '--lang=' + LANG, project], 0);
  const startSeconds = (Date.now() - t0) / 1000;
  const jobId = r.json.id;
  check(' 3 the job has an id and a folder under the project\'s work folder', typeof jobId === 'string' && /^gate-/.test(jobId) && r.json.dir === path.join(WORK, 'jobs', jobId) && fs.existsSync(path.join(r.json.dir, 'job.json')), r.stdout);
  check(' 3 start came back at once (under 10 s), long before the gate could end', startSeconds < 10, startSeconds + ' s');

  r = step(' 4 job wait', 'job.cjs', ['wait', String(jobId), '--timeout=500', project], 0);
  let last = {};
  try {
    last = JSON.parse(r.json.last);
  } catch (e) {
    last = {};
  }
  const gateFile = rules.gateFile(P, PILOT, LANG);
  check(' 4 the job is done, exit 0, and its last line is the gate\'s own result: pass, nothing failed', r.json.state === 'done' && r.json.exit === 0 && last.pass === true && Array.isArray(last.failed) && last.failed.length === 0 && last.file === gateFile, r.stdout);
  check(' 4 wait printed no log: the gate\'s table is in the job\'s log.txt', !/page_loads/.test(r.stdout) && /page_loads/.test(fs.readFileSync(path.join(WORK, 'jobs', String(jobId), 'log.txt'), 'utf8')));
  const gate = fs.existsSync(gateFile) ? readJSON(gateFile) : { checks: [] };
  const ran = gate.checks.map(c => c.id);
  check(' 4 gate.json: every check the standard turns on ran, in the standard\'s order, in the one run', JSON.stringify(ran) === JSON.stringify(on), ran.join(' '));
  check(' 4 gate.json: generic checks (page_loads, type_floor, clock) and lesson checks (spoken_coverage, page_legible, pace) passed side by side',
    ['page_loads', 'type_floor', 'clock', 'spoken_coverage', 'page_legible', 'pace'].every(id => gate.checks.some(c => c.id === id && c.pass === true)) && gate.pass === true,
    gate.checks.filter(c => !c.pass).map(c => c.id + ': ' + c.detail));
  const spoken = gate.checks.find(c => c.id === 'spoken_coverage');
  const loads = gate.checks.find(c => c.id === 'page_loads');
  check(' 4 gate.json: both families looked at the film itself (moments drawn, spoken items on screen)', loads && /\d+ moments drawn/.test(loads.detail) && spoken && /SPOKEN \d+ of \d+ on screen/.test(spoken.detail), [loads && loads.detail, spoken && spoken.detail]);
  check(' 4 gate.json carries the hash of the film and of the standard', typeof gate.input_hash === 'string' && gate.standard_hash === realHash);

  const bundleFile = path.join(WORK, PILOT, LANG, 'page.bundle.js');      // the language's own bundle: what the gate, the fingerprint and the sheets serve (integration item 4)
  const bundleTime = fs.existsSync(bundleFile) ? fs.statSync(bundleFile).mtimeMs : 0;

  // ---- 5. the baseline
  r = step(' 5 fingerprint --save=baseline', 'fingerprint.cjs', [PILOT, '--lang=' + LANG, '--save=baseline', project], 0);
  const shots = r.json.shots;
  check(' 5 the film\'s shots are fingerprinted and the baseline is saved', shots > 10 && r.json.file === path.join(WORK, PILOT, LANG, 'shots.fp.json') && typeof r.json.saved === 'string' && fs.existsSync(r.json.saved), r.stdout);

  // ---- 6. nothing changed: the reviewer is shown nothing
  r = step(' 6 sheet --since=baseline', 'sheet.cjs', [PILOT, '--lang=' + LANG, '--since=baseline', project], 0);
  check(' 6 no shot changed: no sheet, no tile, nothing left out', Array.isArray(r.json.changed) && r.json.changed.length === 0 && Array.isArray(r.json.sheets) && r.json.sheets.length === 0 && r.json.tiles === 0 && r.json.left_out === 0, r.stdout);
  check(' 6 review.json says so too', fs.existsSync(String(r.json.file)) && readJSON(r.json.file).changed.length === 0);

  // ---- 7. one small sheet, for the review brief
  const fp = readJSON(path.join(WORK, PILOT, LANG, 'shots.fp.json'));
  const firstShot = Array.isArray(fp.shots) ? fp.shots[0].id : Object.keys(fp.shots)[0];
  r = step(' 7 sheet --shots=' + firstShot, 'sheet.cjs', [PILOT, '--lang=' + LANG, '--shots=' + firstShot, project], 0);
  check(' 7 one sheet of the one shot, a few tiles', Array.isArray(r.json.sheets) && r.json.sheets.length === 1 && r.json.sheets[0] === sheetOne && fs.existsSync(sheetOne) && r.json.tiles >= 1 && r.json.tiles <= 6, r.stdout);

  // ---- 8 and 9. the standard is edited: the gate result no longer counts
  const edited = JSON.parse(realStandardText);
  edited.checks.type_floor.params.min_px = 48;
  fs.writeFileSync(STANDARD, JSON.stringify(edited, null, 1) + '\n');
  check(' 8 the edited standard has another hash than the one the gate ran under', rules.standardHash(P) !== realHash);
  r = step(' 8 brief review_still, the gate stale', 'brief.cjs', reviewBrief, 2);
  check(' 8 refused: the gate result was made under another standard', /another standard/.test(r.json.refused || '') && r.json.use === 'tools/gate.cjs', r.stdout);

  r = step(' 9 standard freeze, the gate stale', 'standard.cjs', ['freeze', '--pilot=' + PILOT, '--by=chain test', '--lang=' + LANG, project], 2);
  check(' 9 refused: the pilot has not passed under this standard, and no lock was written', /has not passed the gate/.test(r.json.refused || '') && !fs.existsSync(rules.lockFile(P)), r.stdout);

  // ---- 10. the standard as it was: the gate result counts again, the review brief is written
  fs.writeFileSync(STANDARD, realStandardText);
  r = step('10 brief review_still after the gate', 'brief.cjs', reviewBrief, 0);
  const policy = rules.policy(P);
  const model = policy.tiers[policy.kinds.review_still.tier];
  const briefFile = String(r.json.brief);
  check('10 the brief is written under the work folder, for the model the policy gives a review (' + model + '), with one image', r.json.kind === 'review_still' && r.json.model === model && r.json.images === 1 && briefFile.startsWith(path.join(WORK, 'briefs') + path.sep) && fs.existsSync(briefFile), r.stdout);
  const briefText = fs.existsSync(briefFile) ? fs.readFileSync(briefFile, 'utf8') : '';
  check('10 the brief names the sheet and holds the task, and is short (under 6,000 characters)', briefText.includes(sheetOne) && briefText.includes('Say whether a student could read every text') && briefText.length < 6000 && r.json.chars === briefText.length, briefText.length + ' characters');
  const ledger = ledgerLines();
  check('10 the ledger has one line, for this brief (the two refused briefs left none)', ledger.length === 1 && ledger[0].id === r.json.id && ledger[0].kind === 'review_still' && ledger[0].ep === PILOT && ledger[0].lang === LANG && ledger[0].images === 1, ledger);

  const strays = fs.readdirSync(path.join(WORK, PILOT)).filter(n => /\.tmp/.test(n));
  check('10 the film did not change, so nothing after the gate wrote its page bundle again (the fingerprint, the two sheet runs and the brief each asked for its hash), and no temporary bundle is left',
    bundleTime > 0 && fs.statSync(bundleFile).mtimeMs === bundleTime && strays.length === 0, [bundleTime, fs.statSync(bundleFile).mtimeMs, strays]);

  // ---- 11 and 12. rule 6: a second episode is refused until the standard is frozen
  r = step('11 gate, a second episode, before the freeze', 'gate.cjs', [SECOND, '--lang=' + LANG, '--only=pace,clock,no_dashes', project], 2);
  check('11 refused: only the pilot can be built until the freeze', /not frozen/.test(r.json.refused || '') && /e13_3\.2/.test(r.json.refused || '') && JSON.stringify(r.json.episodes) === JSON.stringify([SECOND]), r.stdout);
  check('11 nothing was built for the second episode', !fs.existsSync(path.join(WORK, SECOND)));

  r = step('12 fingerprint, a second episode, before the freeze', 'fingerprint.cjs', [SECOND, '--lang=' + LANG, project], 2);
  check('12 refused by the same rule', /not frozen/.test(r.json.refused || ''), r.stdout);

  // ---- 13. freeze on the pilot
  r = step('13 standard freeze', 'standard.cjs', ['freeze', '--pilot=' + PILOT, '--by=chain test', '--lang=' + LANG, project], 0);
  const lockFile = rules.lockFile(P);
  check('13 frozen on the pilot, and the lock is beside the test\'s standard', r.json.frozen === true && r.json.pilot === PILOT && r.json.hash === realHash && r.json.file === lockFile && fs.existsSync(lockFile) && readJSON(lockFile).hash === realHash, r.stdout);

  // ---- 14. the second episode is allowed now
  r = step('14 gate, a second episode, after the freeze', 'gate.cjs', [SECOND, '--lang=' + LANG, '--only=pace,clock,no_dashes', project], 0);
  check('14 allowed: its three checks ran and pass (a partial run, which never counts as the episode\'s gate)', r.json.partial === true && r.json.checks_pass === true && r.json.pass === false && fs.existsSync(String(r.json.file)), r.stdout);
  let both = null;
  try {
    both = rules.requireStandard(P, [PILOT, SECOND]);
  } catch (e) {
    both = { refused: e.message };
  }
  check('14 rules.requireStandard allows both episodes together', both && both.hash === realHash, both);

  // ---- 15. the standard is frozen
  r = step('15 standard status', 'standard.cjs', ['status', project], 0);
  check('15 frozen, by the chain test, with the pilot\'s gate result counting', r.json.frozen === true && r.json.pilot === PILOT && r.json.by === 'chain test' && r.json.gates && r.json.gates.count === 1 && r.json.gates.stale === 0, r.stdout);

  // ---- the shared core (tools/rules.cjs), where the integration changed it. Called here, not through a tool: no stdout.
  process.stderr.write('\nthe shared core\n');
  const core = await coreCases(P, gateFile);
  check('rules.gateOk says yes for the pilot, on the film and the standard as they are', core.yes && core.yes.ok === true, core.yes);
  check('rules.gateOk answers {ok: false} and does not throw for a gate.json cut short, and names the file', core.cut && core.cut.ok === false && /no gate result that can be read/.test(core.cut.why) && core.cut.why.includes(gateFile), core.cut);
  check('rules.gateOk answers {ok: false} for a gate.json that holds null, and for one that holds a list', core.nul && core.nul.ok === false && core.list && core.list.ok === false, [core.nul, core.list]);
  check('rules.gateOk says yes again once the gate result is put back', core.back && core.back.ok === true, core.back);
  check('rules.modelFor gives the policy\'s model for a review and refuses a kind that is only a name every object has', core.model === model && core.proto === 'refused' && core.ctor === 'refused', [core.model, core.proto, core.ctor]);
  check('rules.modelFor puts a kind that names no tier on the standard tier', core.noTier === policy.tiers.standard, core.noTier);

  // ---- what the integration settled: rule 6 without a pilot, two bundles at once, other systems
  noPilotCases(cfg, realStandardText);
  await mainLanguageCases(cfg, realStandardText, taskFile);
  await bundlesAtOnce(P);
  otherSystems();

  // ---- the cost of the chain to a caller's context
  const total = steps.reduce((n, s) => n + s.chars, 0);
  process.stderr.write('\nstdout of every step, in characters:\n');
  for (const s of steps) {
    process.stderr.write('  ' + String(s.chars).padStart(5) + '  ' + s.label + '\n');
  }
  process.stderr.write('  ' + String(total).padStart(5) + '  in all, ' + steps.length + ' steps\n');
  process.stderr.write('  ' + String(asides.reduce((n, a) => n + a.chars, 0)).padStart(5) + '  more by the ' + asides.length + ' commands that are not steps of the chain (rule 6 without a pilot)\n');
  check('all ' + steps.length + ' steps wrote ' + total + ' characters to stdout: under ' + STDOUT_MAX, total < STDOUT_MAX, total);

  // ---- what must not have changed
  process.stderr.write('\n');
  check('the real standard is as it was, and no lock was made or removed beside it', fs.readFileSync(rules.standardFile(REAL), 'utf8') === realStandardText && rules.standardHash(REAL) === realHash && fs.existsSync(rules.lockFile(REAL)) === realLock);
  const after = [PILOT, SECOND].map(ep => listing(REAL.ep(ep)));
  check('the series was only read: the sources of both episodes have the same files, sizes and times as before', JSON.stringify(after) === JSON.stringify(before) && before.every(l => l.length > 5), before.map(l => l.length));
  const beside = fs.readdirSync(BASE).sort();
  check('everything the chain wrote is under the test\'s work folder', JSON.stringify(beside) === JSON.stringify(['no pilot.project.json', 'no pilot.standard.json', 'project.json', 'review task.md', 'spanish work', 'spanish.project.json', 'spanish.standard.json', 'standard.json', 'standard.lock', 'work']), beside);

  if (!KEEP) {
    fs.rmSync(BASE, { recursive: true, force: true });
  }
  const failed = results.filter(x => !x.pass);
  process.stderr.write('\n' + (results.length - failed.length) + ' of ' + results.length + ' cases pass\n');
  for (const f of failed) {
    process.stderr.write('  FAILED  ' + f.name + '\n');
  }
  process.stdout.write(JSON.stringify({ pass: failed.length === 0, cases: results.length, failed: failed.map(f => f.name), steps: steps.length, stdout_chars: total }) + '\n');
  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch(e => {
  process.stderr.write(String(e && e.stack || e) + '\n');
  process.stdout.write(JSON.stringify({ pass: false, error: String(e && e.message || e) }) + '\n');
  process.exitCode = 1;
});
