// Proof of rules 3 and 6 (RULES.md): tools/gate.cjs, tools/standard.cjs and the generic checks in checks/.
//
//   node proof/rules/gate_test.cjs              exits 0 only if every case passes (about two minutes)
//   node proof/rules/gate_test.cjs --mini-only  leaves out the two real episodes (no film is drawn; about one minute)
//
// Part 1, a small fake project the test writes under proof/work/_gate_test (folders with spaces in their names). Its
// "films" are stand-in pages that only say what the gate reads: one good episode that passes because the standard names
// its exceptions, one bad episode that fails every one of the seven generic checks, one whose page reports an error and
// one that does not build. On it: the result's shape, the one-line output, the cap of 20 findings, every refusal, the
// partial run (written to gate.partial.json, the whole run's gate.json left alone), and the whole life of the standard
// (not frozen, freeze refused, frozen, changed, reopened, frozen again). The fake project names its pilot (t01_good), as
// rule 6 wants before a freeze: a project that names none, or an episode that is not the pilot, is refused. The other
// fake films are gated while the standard is not frozen through project files of their own, each naming that film as
// its pilot (ALONE(ep)): same sources, same standard, same work folder.
//
// Part 1b, what the two tools do not trust, on the same fake project: options written wrong, names that are paths or
// spelled in another case, a film of which no moment can be drawn, a check that never ends, a check that prints on
// stdout, two gates of one episode at once, a lock left by a dead process, gate results and locks cut short or written
// by hand, two freezes at once. And a listing of the film's sources before and after: nothing was written there.
//
// Part 1c, the three outcomes and what the gate takes from the film and the project, on the same fake project with
// project files and standards of its own: a check that could not run is a tool error ("error" and "errors" in the line,
// "failed" left to the checks that judged the film, exit 1 as RULES.md gives every tool error) and a film that failed
// carries neither field; frames_ok does not report a hold the film's shots declare (the page lists it, the gate hands it
// over on the film's clock, across a breath), still reports a frozen stretch outside it, and gets the page opened for it
// when no other check did; and the language is the project's main one (project.json "main_lang") when --lang is not
// given, with an error that says how to name it when the film has no such language.
//
// Part 2, two delivered episodes of the real series (e13_3.2 in English, e02_1.2 in Spanish): the gate runs on them and
// must pass. The first is the pilot proof/ania.project.json names; the second is refused through that file (the real
// standard is not frozen) and gated through a copy of it that names e02_1.2 as its pilot and builds into the same folder. Then the stale cases on those two, on a COPY of the project file and of
// the standard kept in the test's own folder, so that the real standard is never edited and no lock is left beside it:
// the two gate results are copied over (they are tied to the film and the standard, not to a place), then the standard
// is changed and gateOk must say no, freeze is refused, two episodes are refused before the freeze and allowed after it,
// and reopen lists both. Last, the real episode is gated in both languages at the same moment, four times, and the
// sources of both films are listed before and after: the series was only read.
//
// Nothing is written in the series. The fake project, the copies and their work folders are all under proof/work.
// The fake project and its work folder have spaces and letters outside ASCII in their names.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ENGINE = path.resolve(__dirname, '..', '..');
const lib = require(path.join(ENGINE, 'tools', 'lib.cjs'));
const rules = require(path.join(ENGINE, 'tools', 'rules.cjs'));

const GATE = path.join(ENGINE, 'tools', 'gate.cjs');
const STANDARD = path.join(ENGINE, 'tools', 'standard.cjs');
const BASE = path.join(ENGINE, 'proof', 'work', '_gate_test');
const ROOT = path.join(BASE, 'mini project \u00f1and\u00fa');
const WORK = path.join(BASE, 'work out \u65e5\u672c');
const WORK_REL = '../' + path.basename(WORK);
const MINI = path.join(ROOT, 'project.json');
// The project file through which one fake film is gated alone before any freeze: it names that film as its pilot.
const ALONE = ep => path.join(ROOT, 'alone ' + ep + '.project.json');
const NO_PILOT = path.join(ROOT, 'no pilot.project.json');
const ANIA = path.join(ENGINE, 'proof', 'ania.project.json');
const GENERIC = ['no_dashes', 'clock', 'page_loads', 'text_used', 'type_floor', 'type_overlap', 'frames_ok'];
const PAGE_CHECKS = ['page_loads', 'text_used', 'type_floor', 'type_overlap'];
const DASHES = /[\u2013\u2014]/;
const EM = '\u2014';
const EN = '\u2013';
const MINI_ONLY = process.argv.includes('--mini-only');

let passed = 0;
const failures = [];

function check(name, ok, detail) {
  if (ok) {
    passed += 1;
    console.log('ok    ' + name);
    return;
  }
  failures.push(name);
  console.log('FAIL  ' + name + (detail === undefined ? '' : '\n        ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 900)));
}

// Runs a tool as a caller would. The result must be ONE line of JSON on stdout, whatever happened.
function answer(code, stdout, stderr, seconds) {
  const lines = String(stdout || '').split(/\r?\n/).filter(l => l.trim());
  let json = null;
  try {
    json = JSON.parse(lines[0]);
  } catch (e) {
    json = null;
  }
  return { code, json, oneLine: lines.length === 1 && json !== null, stdout: String(stdout || ''), stderr: String(stderr || ''), seconds };
}
// No tool of this part may run longer than this in the test: one that does is stopped and its case fails.
let toolLimitMs = 300000;
function tool(file, args, show, nodeArgs = []) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [...nodeArgs, file, ...args], { cwd: ENGINE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: toolLimitMs });
  if (show) {
    process.stdout.write(String(r.stderr || '').split(/\r?\n/).filter(Boolean).map(l => '      | ' + l).join('\n') + '\n');
  }
  return answer(r.status, r.stdout, r.stderr, (Date.now() - t0) / 1000);
}
// The same, without waiting: for two tools at the same moment.
function toolAsync(file, args) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [file, ...args], { cwd: ENGINE, windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('close', code => resolve(answer(code, out, err, (Date.now() - t0) / 1000)));
  });
}
const gate = (project, args, show, nodeArgs) => tool(GATE, [...args, '--project=' + project], show, nodeArgs);
const standard = (project, args) => tool(STANDARD, [...args, '--project=' + project]);

// rules.requireStandard, as a tool would call it: { allowed, why }.
function mayBuild(P, eps) {
  try {
    rules.requireStandard(P, eps);
    return { allowed: true, why: '' };
  } catch (e) {
    if (!e.refused) {
      throw e;
    }
    return { allowed: false, why: e.message };
  }
}

const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const writeJSON = (file, value, indent = 1) => write(file, JSON.stringify(value, null, indent) + '\n');
const gateJSON = (P, ep, lang = 'en') => lib.readJSON(rules.gateFile(P, ep, lang));

// A listing of a folder: every file under it with its size and the time it was last written.
function listing(dir, skip = () => false) {
  const out = [];
  const walk = d => {
    for (const name of fs.readdirSync(d).sort()) {
      const file = path.join(d, name);
      const st = fs.statSync(file);
      if (st.isDirectory()) {
        walk(file);
      } else if (!skip(file)) {
        out.push(path.relative(dir, file) + ' ' + st.size + ' ' + st.mtimeMs);
      }
    }
  };
  walk(dir);
  return out;
}
// The files under `dir`, outside the folders in `except`, that only a tool of this part writes.
function strays(dir, except) {
  const out = [];
  const walk = d => {
    for (const name of fs.readdirSync(d)) {
      const file = path.join(d, name);
      if (except.includes(file)) {
        continue;
      }
      if (fs.statSync(file).isDirectory()) {
        walk(file);
      } else if (/^(gate\.json|gate\.partial\.json|gate\.ctx\.json|gate\.lock|page\.bundle\.js|standard\.log\.jsonl)$|\.tmp(\.js)?$/.test(name)) {
        out.push(file);
      }
    }
  };
  walk(dir);
  return out;
}
const byId = g => Object.fromEntries(g.checks.map(c => [c.id, c]));
// The result file a run names in its line (gate.partial.json for a run with --only), or one without checks.
const fileOf = r => (r.json && r.json.file && fs.existsSync(r.json.file) ? lib.readJSON(r.json.file) : { checks: [] });
const partialFile = (P, ep, lang = 'en') => path.join(path.dirname(rules.gateFile(P, ep, lang)), 'gate.partial.json');

// ---------------------------------------------------------------------------------------------------------------------
// The fake project
// ---------------------------------------------------------------------------------------------------------------------

// A stand-in for a film's page: no world, only what the gate reads. FIX is the episode's own description.
function pageSource(fix) {
  return `// A stand-in for a film's page, written by proof/rules/gate_test.cjs.
const FIX = ${JSON.stringify(fix)};
(async function () {
  try {
    if (FIX.error) {
      window.__error = FIX.error;
      return;
    }
    const lang = new URLSearchParams(location.search).get('lang') || 'en';
    const read = async name => (await fetch('/ep/' + lang + '/' + name)).json();
    const time = await read('time.json');
    const script = await read('script.json');
    const stage = document.getElementById('type');
    const used = new Set();
    const tx = (n, i) => {
      used.add(n + ':' + i);
      return script.sections.find(s => s.n === n).texto[i];
    };
    const labels = FIX.labels.map(L => {
      const d = document.createElement('div');
      d.className = L.cls;
      if (L.text || L.raw) {
        d.innerHTML = '<span></span>';
        d.firstChild.textContent = L.raw || tx(L.text[0], L.text[1]);
      }
      Object.assign(d.style, {
        left: L.x + 'px', top: L.y + 'px', fontFamily: 'Arial, sans-serif', whiteSpace: 'nowrap', display: 'none',
        fontSize: L.size ? L.size + 'px' : '', width: L.w ? L.w + 'px' : '', height: L.h ? L.h + 'px' : '',
      });
      stage.appendChild(d);
      return { L, d };
    });
    if (FIX.say) {
      console.error(FIX.say);
    }
    window.__time = time;
    window.__shots = FIX.shots;
    window.__holds = FIX.breaths || [];
    window.__thinks = [];
    if (FIX.devices) {
      window.__devices = () => FIX.devices;
    }
    window.__missing = () => FIX.missing || [];
    window.__textUsed = () => [...used];
    window.__seek = async t => {
      if (FIX.hang) {
        await new Promise(() => {});
      }
      if (FIX.throws && t >= FIX.throws[0] && t < FIX.throws[1]) {
        throw new Error('shot b cannot be drawn');
      }
      for (const { L, d } of labels) {
        d.style.display = '';
        d.style.opacity = L.opacity === undefined ? 1 : L.opacity;
      }
      window.__state = { id: FIX.shots.filter(s => t >= s.t0).pop().id, t };
      return true;
    };
    window.__ready = true;
  } catch (e) {
    window.__error = String(e && e.stack || e);
  }
})();
`;
}

const SHOTS = [{ id: 'a', t0: 0, t1: 5 }, { id: 'b', t0: 5, t1: 10 }];

// The good film: every label that would fail a default is of a class the standard excuses.
const GOOD_LABELS = [
  { cls: 'label', text: [1, 0], x: 160, y: 200, size: 60 },
  { cls: 'label smallprint', text: [1, 1], x: 160, y: 420, size: 20 },
  { cls: 'label bleed', text: [2, 0], x: 1700, y: 620, size: 48 },
  { cls: 'label stamp', text: [2, 1], x: 180, y: 205, size: 48 },
  { cls: 'cue', raw: 'not a text', x: 160, y: 205, size: 10 },
  { cls: 'label', raw: 'still fading in', x: 160, y: 210, size: 10, opacity: 0.2 },
  { cls: 'box scrim', x: 0, y: 0, w: 1920, h: 1080 },
];
// The bad film: the same labels without the excusing classes.
const BAD_LABELS = GOOD_LABELS.map(L => ({ ...L, cls: L.cls.replace(/ (smallprint|bleed|stamp)/, '') }));

function scriptOf(ep, bad) {
  const s = {
    episode: ep,
    lang: 'en',
    title: 'A test film',
    meta: { note: 'written by gate_test.cjs' },
    sections: [
      { n: 1, title: 'Opening', voz: 'One two three four.', texto: ['Approved tools', 'Small print'] },
      { n: 2, title: 'Closing', voz: 'Five six seven.', texto: ['A long label that leaves the stage on its right side', 'Stamped', 'Never shown'] },
    ],
    lines: [
      { id: 's01a', part: 's01', text: 'One two three four.' },
      { id: 's02a', part: 's02', text: 'Five six seven.' },
    ],
  };
  if (bad) {
    s.lines[0].text = 'One two ' + EM + ' three four.';
    s.sections[1].texto[2] = 'Never shown 1' + EN + '2';
    s.meta.notes = Array.from({ length: 24 }, (_, i) => 'note ' + i + ' ' + EM + ' with a dash');
  }
  return s;
}

function timeOf(ep, bad) {
  const words = (text, from, to) => text.split(' ').map((w, i, all) => ({
    w,
    s: Math.round((from + (to - from) * i / all.length) * 1000) / 1000,
    e: Math.round((from + (to - from) * (i + 1) / all.length) * 1000) / 1000,
  }));
  const t = {
    episode: ep, lang: 'en', head: 0.5, total: 10, fps: 30, frames: 300,
    pauses: [{ after: 's01a', at: 3, dur: 2 }], world_total: 8, world_frames: 240,
    lines: [
      { id: 's01a', part: 's01', start: 0.5, end: 3, text: 'One two three four.', words: words('One two three four.', 0.5, 3) },
      { id: 's02a', part: 's02', start: 5.5, end: 9, text: 'Five six seven.', words: words('Five six seven.', 5.5, 9) },
    ],
  };
  if (bad) {
    // the script's first take now has other words; the second take is not on the clock; a take the script does not
    // have is; a line that ends before it starts; a wrong frame count; a breath after a take that does not exist
    t.lines[1] = { id: 's09z', part: 's09', start: 9, end: 8, text: 'Lost.', words: [] };
    t.frames = 301;
    t.pauses.push({ after: 's77x', at: 9, dur: 0.5 });
  }
  return t;
}

// Frames made with Pillow: noise (no two alike) with black, white, repeated and broken ones where the spec says.
const FRAMES_PY = `
import json, os, sys
import numpy as np
from PIL import Image
out, spec = sys.argv[1], json.load(open(sys.argv[2], encoding='utf-8'))
os.makedirs(out, exist_ok=True)
rng = np.random.default_rng(7)
name = lambda n: os.path.join(out, 'f_%05d.jpg' % n)
inside = lambda n, spans: any(a <= n <= b for a, b in spans)
for n in range(spec['n']):
    if inside(n, spec['black']):
        a = np.zeros((180, 320), dtype=np.uint8)
    elif inside(n, spec['white']):
        a = np.full((180, 320), 255, dtype=np.uint8)
    else:
        a = rng.integers(40, 200, (180, 320), dtype=np.uint8)
    Image.fromarray(a, 'L').convert('RGB').save(name(n), quality=90)
for a, b in spec['same']:
    data = open(name(a), 'rb').read()
    for n in range(a + 1, b + 1):
        open(name(n), 'wb').write(data)
for n in spec['broken']:
    data = open(name(n), 'rb').read()
    open(name(n), 'wb').write(data[:120])
print('frames', spec['n'])
`;

function makeFrames(ep, spec, lang = 'en') {
  const specFile = path.join(BASE, 'frames ' + ep + '.json');
  writeJSON(specFile, spec);
  const py = path.join(BASE, 'make_frames.py');
  write(py, FRAMES_PY);
  const r = spawnSync(lib.machine().python, ['-I', '-X', 'utf8', py, path.join(WORK, ep, lang, 'frames'), specFile], { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error('could not make the test frames: ' + r.stderr);
  }
}

const miniStandard = () => ({
  bar: ['A test bar: text a viewer needs can be read.'],
  checks: {
    no_dashes: { on: true, params: {} },
    clock: { on: true, params: {} },
    page_loads: { on: true, params: {} },
    text_used: { on: true, params: { except: { t01_good: ['2:2'], t03_good: ['Never shown'] } } },
    type_floor: { on: true, params: { exempt: ['smallprint'], outside_ok: ['bleed'] } },
    type_overlap: { on: true, params: { pairs_ok: ['stamp+label'] } },
    frames_ok: { on: true, params: { black_ok: { t01_good: [[7, 7.25]] } } },
    an_old_check: { on: false, params: {} },
  },
  review: { tile_px: 400, frames_per_shot: 3, sheet_max_px: 1600, sheets_max: 6 },
});

let sourcesBefore = [];

function buildMini() {
  fs.rmSync(BASE, { recursive: true, force: true });
  writeJSON(MINI, { _: 'A fake project for gate_test.cjs', work: WORK_REL, pilot: 't01_good' });
  writeJSON(NO_PILOT, { _: 'The same project without a pilot', work: WORK_REL });
  for (const ep of ['t02_bad', 't03_good', 't04_error', 't05_nobuild', 't06_allthrow', 't07_nothing', 't08_hang', 't09_big', 't10_twice']) {
    writeJSON(ALONE(ep), { _: 'The same project, with ' + ep + ' as its pilot', work: WORK_REL, pilot: ep });
  }
  writeJSON(path.join(ROOT, 'standard.json'), miniStandard());
  writeJSON(path.join(ROOT, 'no standard.project.json'), { work: WORK_REL, standard: 'there is none.json', pilot: 't01_good' });
  writeJSON(path.join(ROOT, 'all off.project.json'), { work: WORK_REL, standard: 'all off.json', pilot: 't01_good' });
  writeJSON(path.join(ROOT, 'all off.json'), { bar: [], checks: { clock: { on: false } } });
  // part 1b: a standard that cannot be read, and one whose page_loads is told to ignore the empty text
  writeJSON(path.join(ROOT, 'cut short.project.json'), { work: WORK_REL, standard: 'cut short.json', pilot: 't01_good' });
  write(path.join(ROOT, 'cut short.json'), '{ "bar": [], "checks": { "clock": { "on": tr');
  writeJSON(path.join(ROOT, 'ignore all.project.json'), { work: WORK_REL, standard: 'ignore all.json', pilot: 't02_bad' });
  writeJSON(path.join(ROOT, 'ignore all.json'), { bar: [], checks: { page_loads: { on: true, params: { ignore: ['', '  '] } } } });
  writeJSON(path.join(ROOT, 'one word.project.json'), { work: WORK_REL, standard: 'one word.json', pilot: 't02_bad' });
  writeJSON(path.join(ROOT, 'one word.json'), { bar: [], checks: { type_floor: { on: true, params: { exempt: 'labelled', outside_ok: 'a label' } } } });
  const film = (ep, fix, bad) => {
    write(path.join(ROOT, 'episodes', ep, 'episode.js'), pageSource(fix));
    writeJSON(path.join(ROOT, 'episodes', ep, 'en', 'script.json'), scriptOf(ep, bad));
    writeJSON(path.join(ROOT, 'episodes', ep, 'en', 'time.json'), timeOf(ep, bad));
  };
  film('t01_good', { shots: SHOTS, labels: GOOD_LABELS }, false);
  film('t03_good', { shots: SHOTS, labels: GOOD_LABELS }, false);
  film('t02_bad', { shots: SHOTS, labels: BAD_LABELS, missing: ['s01a | the phrase'], say: 'fixture: something went wrong', throws: [4, 5] }, true);
  film('t04_error', { error: 'the world could not be built' }, false);
  film('t05_nobuild', { shots: SHOTS, labels: [] }, false);
  write(path.join(ROOT, 'episodes', 't05_nobuild', 'episode.js'), 'const broken = ;\n');
  // part 1b
  film('t06_allthrow', { shots: SHOTS, labels: GOOD_LABELS, throws: [0, 99] }, false);
  film('t07_nothing', { shots: [], labels: [] }, false);
  writeJSON(path.join(ROOT, 'episodes', 't07_nothing', 'en', 'time.json'), { ...timeOf('t07_nothing', false), total: 0, frames: 0 });
  film('t08_hang', { shots: SHOTS, labels: GOOD_LABELS, hang: true }, false);
  // two languages and a page bundle of some megabytes, so that writing it takes a while
  film('t09_big', { shots: SHOTS, labels: GOOD_LABELS }, false);
  fs.cpSync(path.join(ROOT, 'episodes', 't09_big', 'en'), path.join(ROOT, 'episodes', 't09_big', 'es'), { recursive: true });
  write(path.join(ROOT, 'episodes', 't09_big', 'big.js'), '// ballast\nexport const BIG = [\n' + Array.from({ length: 60000 }, (_, i) => '  "line ' + i + ' ' + 'abcdefghij'.repeat(6) + '",').join('\n') + '\n];\n');
  write(path.join(ROOT, 'episodes', 't09_big', 'episode.js'), 'import { BIG } from \'./big.js\';\nwindow.__big = BIG.length;\n' + pageSource({ shots: SHOTS, labels: GOOD_LABELS }));
  // a clock with one take twice (at a later time) and a breath that does not say when it is
  film('t10_twice', { shots: SHOTS, labels: GOOD_LABELS }, false);
  const twice = timeOf('t10_twice', false);
  twice.lines[1].end = 7;
  twice.lines[1].words.forEach((w, i) => { w.s = 5.5 + i * 0.5; w.e = 6 + i * 0.5; });
  twice.lines.push({ ...twice.lines[1], start: 7.5, end: 9, words: twice.lines[1].words.map(w => ({ ...w, s: w.s + 2, e: w.e + 2 })) });
  delete twice.pauses[0].at;
  writeJSON(path.join(ROOT, 'episodes', 't10_twice', 'en', 'time.json'), twice);
  // good frames: black only at the very start, inside a listed stretch; one picture repeated only inside the breath (3 to 5 s)
  makeFrames('t01_good', { n: 300, black: [[0, 10], [210, 216]], white: [], same: [[90, 150]], broken: [] });
  // bad frames: black in the middle, a white frame, one picture for 60 frames outside any hold, a file cut short
  makeFrames('t02_bad', { n: 300, black: [[120, 122]], white: [[40, 40]], same: [[200, 259]], broken: [280] });

  // ---- part 1c
  // Two films whose second shot declares a hold (page/devices.js: a shot that returns hold). The voice breathes from
  // 3 s to 5 s of the film (the world stands at its frame 90 for 60 frames), so the world's clock is 2 s behind the
  // film's in shot b: its hold, from 1 s into the shot for 2 s, is seconds 4 to 6 of the world and 6 to 8 of the film.
  const HOLD_SHOTS = [{ id: 'a', t0: 0, t1: 3, t0f: 0, t1f: 5 }, { id: 'b', t0: 3, t1: 8, t0f: 5, t1f: 10 }];
  const HOLD_FIX = {
    shots: HOLD_SHOTS, labels: [],
    breaths: [{ h: 90, P: 60, F0: 90, id: 'a', end: true, after: 's01a' }],
    devices: { shots: [{ id: 'a', t0: 0, t1: 3, holds: [] }, { id: 'b', t0: 3, t1: 8, holds: [{ from: 1, seconds: 2 }] }], lenses: [], counters: [], lamps: [] },
  };
  for (const ep of ['t11_holds', 't12_stuck']) {
    film(ep, HOLD_FIX, false);
    writeJSON(path.join(ROOT, 'holds ' + ep + '.project.json'), { _: 'Part 1c: ' + ep + ' alone, under a standard of two checks', work: WORK_REL, standard: 'holds.json', pilot: ep });
  }
  writeJSON(path.join(ROOT, 'holds.json'), { bar: ['A test bar.'], checks: { page_loads: { on: true, params: {} }, frames_ok: { on: true, params: {} } } });
  // t11: the picture stands still through the declared hold (frames 180 to 240) and nowhere else
  makeFrames('t11_holds', { n: 300, black: [], white: [], same: [[180, 240]], broken: [] });
  // t12: the same, and it also stands still from frame 35 to 85, where no hold is declared (after the film's first
  // second, where black is expected, and before the breath): a stuck capture
  makeFrames('t12_stuck', { n: 300, black: [], white: [], same: [[35, 85], [180, 240]], broken: [] });
  // a standard that names a check that is not there, alone and beside a check the bad film fails
  writeJSON(path.join(ROOT, 'ghost.project.json'), { work: WORK_REL, standard: 'ghost.json', pilot: 't01_good' });
  writeJSON(path.join(ROOT, 'ghost bad.project.json'), { work: WORK_REL, standard: 'ghost.json', pilot: 't02_bad' });
  writeJSON(path.join(ROOT, 'ghost.json'), { bar: ['A test bar.'], checks: { clock: { on: true, params: {} }, not_there: { on: true, params: {} } } });
  // a film in Spanish only, in a project that names Spanish as its main language, and in one that names none
  film('t14_es', { shots: SHOTS, labels: [] }, false);
  fs.renameSync(path.join(ROOT, 'episodes', 't14_es', 'en'), path.join(ROOT, 'episodes', 't14_es', 'es'));
  for (const name of ['script.json', 'time.json']) {
    const file = path.join(ROOT, 'episodes', 't14_es', 'es', name);
    writeJSON(file, { ...lib.readJSON(file), lang: 'es' });
  }
  writeJSON(path.join(ROOT, 'data only.json'), { bar: ['A test bar.'], checks: { clock: { on: true, params: {} }, no_dashes: { on: true, params: {} }, frames_ok: { on: true, params: {} } } });
  writeJSON(path.join(ROOT, 'spanish.project.json'), { work: WORK_REL, standard: 'data only.json', pilot: 't14_es', main_lang: 'es' });
  writeJSON(path.join(ROOT, 'spanish no main.project.json'), { work: WORK_REL, standard: 'data only.json', pilot: 't14_es' });
  sourcesBefore = listing(path.join(ROOT, 'episodes'));
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 1: the fake project
// ---------------------------------------------------------------------------------------------------------------------
async function partMini() {
  console.log('\n--- part 1: the fake project (' + ROOT + ')');
  buildMini();
  const P = lib.project({ project: MINI });
  let r;

  // the standard before anything
  r = standard(MINI, ['status']);
  check('status: one line, not frozen, a hash, the pilot the project names', r.code === 0 && r.oneLine && r.json.frozen === false && /^[0-9a-f]{16}$/.test(r.json.hash) && r.json.pilot === 't01_good' && r.json.why === undefined, r.stdout + r.stderr);
  r = standard(NO_PILOT, ['status']);
  check('status of a project that names no pilot: pilot null, and it says that no episode can be built until one is named', r.code === 0 && r.oneLine && r.json.frozen === false && r.json.pilot === null && /names no pilot/.test(r.json.why) && r.json.why.includes(NO_PILOT), r.stdout + r.stderr);
  const hash0 = r.json && r.json.hash;
  r = standard(path.join(ROOT, 'no standard.project.json'), ['status']);
  check('status of a project without a standard: hash null, and it says why', r.code === 0 && r.json.hash === null && r.json.frozen === false && /no standard/.test(r.json.why), r.stdout);

  // refusals of the gate
  r = gate(path.join(ROOT, 'no standard.project.json'), ['t01_good']);
  check('gate REFUSED (exit 2) when the project has no standard', r.code === 2 && r.oneLine && /no standard/.test(r.json.refused), r.stdout + r.stderr);
  r = gate(path.join(ROOT, 'all off.project.json'), ['t01_good']);
  check('gate REFUSED (exit 2) when the standard turns no check on', r.code === 2 && r.oneLine && /no check on/.test(r.json.refused), r.stdout + r.stderr);
  r = gate(MINI, ['t99_none']);
  check('gate fails (exit 1) on an episode that does not exist', r.code === 1 && r.oneLine && /no such episode/.test(r.json.error), r.stdout);
  r = gate(MINI, ['t01_good', '--lang=fr']);
  check('gate fails (exit 1) on a language the episode does not have', r.code === 1 && r.oneLine && /no language fr/.test(r.json.error), r.stdout);
  r = gate(MINI, ['t01_good', '--only=clock,not_a_check']);
  check('gate fails (exit 1) on --only with a check that does not exist', r.code === 1 && r.oneLine && /no such check: not_a_check/.test(r.json.error), r.stdout);

  // freeze before any gate result
  r = standard(MINI, ['freeze', '--pilot=t01_good', '--by=gate test']);
  check('freeze REFUSED (exit 2) before the pilot has a gate result', r.code === 2 && r.oneLine && /no gate result/.test(r.json.refused) && !fs.existsSync(rules.lockFile(P)), r.stdout);
  let m = mayBuild(P, ['t01_good', 't03_good']);
  check('requireStandard refuses two episodes while the standard is not frozen', !m.allowed && /not frozen/.test(m.why), m.why);
  m = mayBuild(P, ['t01_good']);
  check('requireStandard allows the pilot the project names while the standard is not frozen', m.allowed, m.why);
  m = mayBuild(P, ['t03_good']);
  check('requireStandard refuses one episode that is not the pilot, and names the pilot', !m.allowed && /not frozen: only the pilot episode \(t01_good\)/.test(m.why), m.why);
  r = gate(MINI, ['t03_good']);
  check('gate REFUSED (exit 2) on an episode that is not the pilot while the standard is not frozen; nothing is built for it', r.code === 2 && r.oneLine && /only the pilot episode \(t01_good\)/.test(r.json.refused) && JSON.stringify(r.json.episodes) === '["t03_good"]' && !fs.existsSync(path.join(WORK, 't03_good')), r.stdout + r.stderr);
  // a project that names no pilot: no episode at all, or every episode could be the pilot in its turn
  const none = lib.project({ project: NO_PILOT });
  const refusedAll = ['t01_good', 't02_bad', 't03_good'].map(ep => mayBuild(none, [ep]));
  check('a project that names no pilot: requireStandard refuses every single episode, one after another, and says to name the pilot', refusedAll.every(x => !x.allowed && /names no pilot/.test(x.why) && /"pilot"/.test(x.why) && x.why.includes(NO_PILOT)), refusedAll.map(x => x.why));
  r = gate(NO_PILOT, ['t01_good']);
  check('a project that names no pilot: gate REFUSED (exit 2), one line, and no gate result is written', r.code === 2 && r.oneLine && /names no pilot/.test(r.json.refused) && !fs.existsSync(rules.gateFile(P, 't01_good', 'en')), r.stdout + r.stderr);
  r = standard(MINI, ['freeze', '--pilot=t03_good', '--by=gate test']);
  check('freeze REFUSED (exit 2) on another episode than the pilot the project names', r.code === 2 && r.oneLine && /names t01_good as the pilot, not t03_good/.test(r.json.refused), r.stdout);

  // the good film
  r = gate(MINI, ['t01_good'], true);
  check('good film: exit 0, ONE line on stdout, pass true, failed empty', r.code === 0 && r.oneLine && r.json.pass === true && Array.isArray(r.json.failed) && r.json.failed.length === 0, r.stdout + r.stderr);
  check('good film: the line names gate.json under the work folder', r.json && r.json.file === rules.gateFile(P, 't01_good', 'en') && fs.existsSync(r.json.file), r.stdout);
  let g = gateJSON(P, 't01_good');
  const keys = ['ep', 'lang', 'pass', 'at', 'input_hash', 'standard_hash', 'checks'];
  check('good film: gate.json has ep, lang, pass, at, input_hash, standard_hash, checks', keys.every(k => k in g) && g.ep === 't01_good' && g.lang === 'en' && g.pass === true, Object.keys(g));
  check('good film: input_hash is rules.inputHash, standard_hash is rules.standardHash', g.input_hash === await rules.inputHash(P, 't01_good', 'en') && g.standard_hash === rules.standardHash(P) && g.standard_hash === hash0, [g.input_hash, g.standard_hash]);
  check('good film: the seven generic checks ran, in the standard\'s order, the one that is off did not', JSON.stringify(g.checks.map(c => c.id)) === JSON.stringify(GENERIC), g.checks.map(c => c.id));
  check('good film: every check has id, pass, count, detail, findings and passed', g.checks.every(c => c.pass === true && c.count === 0 && typeof c.detail === 'string' && Array.isArray(c.findings) && c.findings.length === 0), g.checks.filter(c => !c.pass));
  let c = byId(g);
  check('good film: text_used counted the listed exception', /1 listed exceptions/.test(c.text_used.detail), c.text_used.detail);
  check('good film: frames_ok read the 300 frames (the repeated picture is inside the breath, the black is listed)', /^300 frames read/.test(c.frames_ok.detail), c.frames_ok.detail);
  check('good film: the table is on stderr, not on stdout', /gate t01_good en: PASS/.test(r.stderr) && /type_floor\s+pass/.test(r.stderr) && !/type_floor/.test(r.stdout), r.stderr);
  let ok = await rules.gateOk(P, 't01_good', 'en');
  check('good film: rules.gateOk says yes', ok.ok === true, ok.why);

  // the bad film: every generic check fails, for its own reason
  r = gate(ALONE('t02_bad'), ['t02_bad'], true);
  check('bad film: exit 1, ONE line, pass false, all seven checks in failed', r.code === 1 && r.oneLine && r.json.pass === false && JSON.stringify(r.json.failed) === JSON.stringify(GENERIC), r.stdout);
  check('bad film: a film that failed is not a tool error (no "error", no "errors" in the line or in gate.json)', r.json && !('error' in r.json) && !('errors' in r.json) && !('errors' in gateJSON(P, 't02_bad')) && gateJSON(P, 't02_bad').checks.every(x => !('error' in x)) && /gate t02_bad en: FAILED \(/.test(r.stderr), r.stdout);
  g = gateJSON(P, 't02_bad');
  c = byId(g);
  const has = (id, re) => c[id].findings.some(f => re.test(f));
  check('bad film: at most 20 findings a check, each one line', g.checks.every(x => x.findings.length <= 20 && x.findings.every(f => typeof f === 'string' && !/[\r\n]/.test(f) && f.length <= 300)), g.checks.map(x => x.findings.length));
  // integration list, 26 Dec 2026, item 6: a check that found more than the report keeps says how many, and where all of them are
  check('item 6: no_dashes (which keeps its first 20 itself) says findings_total 26 beside its 20, and has no file to point to', c.no_dashes.findings_total === 26 && c.no_dashes.findings.length === 20 && !('findings_file' in c.no_dashes), [c.no_dashes.findings_total, c.no_dashes.findings_file]);
  check('item 6: every check has findings_total, never under its findings, and no file when it kept all it found', g.checks.every(x => x.findings_total >= x.findings.length && x.findings_total >= x.count && !('findings_file' in x)), g.checks.map(x => [x.id, x.findings_total, x.findings.length]));
  check('item 6: the good film\'s checks have findings_total 0 and no file', gateJSON(P, 't01_good').checks.every(x => x.findings_total === 0 && !('findings_file' in x)));
  // item 4: the page of a film is served from its language's own bundle, which rules.inputHash builds
  check('item 4: the gate served the language\'s own bundle, <work>/<ep>/en/page.bundle.js', fs.existsSync(P.out('t01_good', 'en', 'page.bundle.js')) && fs.existsSync(P.out('t02_bad', 'en', 'page.bundle.js')), P.out('t01_good', 'en', 'page.bundle.js'));
  // item 5: a project file that starts with a byte order mark is read like any other
  const bomFile = path.join(ROOT, 'bom.project.json');
  write(bomFile, '\uFEFF' + fs.readFileSync(MINI, 'utf8'));
  const rBom = gate(bomFile, ['t01_good', '--only=no_dashes'], false);
  check('item 5: the gate runs through a project file that starts with a byte order mark', rBom.code === 0 && rBom.json && rBom.json.pass === false && rBom.json.partial === true && rBom.json.checks_pass === true, rBom.stdout + rBom.stderr.slice(0, 300));
  check('bad film: no_dashes counts all 26 and keeps 20', c.no_dashes.count === 26 && c.no_dashes.findings.length === 20 && has('no_dashes', /^take s01a: em dash/) && has('no_dashes', /^section 2, texto 2: en dash/), c.no_dashes);
  check('bad film: clock names each take that is wrong', has('clock', /^take s02a: in the script, not on the clock/) && has('clock', /^take s09z: on the clock, not in the script/) && has('clock', /^take s01a: the clock has other words/) && has('clock', /^take s09z: starts at 9 and ends at 8/) && has('clock', /^take s09z: no timed words/) && has('clock', /frames says 301/) && has('clock', /^take s77x: a breath after a take that is not on the clock/), c.clock.findings);
  check('bad film: page_loads reports the page message, the moment that cannot be drawn and the cue without words', has('page_loads', /page message: fixture: something went wrong/) && has('page_loads', /^4\.00 s: this moment could not be drawn: .*shot b cannot be drawn/) && has('page_loads', /^take s01a \| the phrase: a cue without words in en/), c.page_loads.findings);
  check('bad film: text_used names the text that is never shown', c.text_used.count === 1 && has('text_used', /^section 2, text 2 \(2:2\): never used/), c.text_used.findings);
  check('bad film: type_floor finds the 20 px label and the label outside the stage, with their time', c.type_floor.count === 3 && has('type_floor', /^0\.00 s, shot a: "Small print" \(label\) 20 px, under 44 px \(at \d+ sampled moments\)/) && has('type_floor', /"A long label that leaves the stage.*past the stage less 16 px/), c.type_floor.findings);
  check('bad film: type_overlap finds the two labels that lie over each other', c.type_overlap.count === 2 && has('type_overlap', /^0\.00 s, shot a: "Approved tools" \(label\) and "Stamped" \(label\) overlap by \d+ px2/), c.type_overlap.findings);
  check('bad film: the type checks say that the moment that cannot be drawn was not judged', has('type_floor', /^1 sampled moment could not be drawn and so not judged, the first at 4\.00 s/) && has('type_overlap', /^1 sampled moment could not be drawn and so not judged, the first at 4\.00 s/), [c.type_floor.findings[0], c.type_overlap.findings[0]]);
  check('bad film: frames_ok finds the black frames, the white frame, the broken file and the repeated picture', c.frames_ok.count === 4 && has('frames_ok', /^frames 120 to 122 \(4\.00 s to 4\.07 s\): black/) && has('frames_ok', /^frame 40 \(1\.33 s\): white/) && has('frames_ok', /^frame 280 .*cannot be read/) && has('frames_ok', /^frames 200 to 259 .*the same picture for 60 frames outside a hold/), c.frames_ok.findings);
  check('bad film: no finding is printed on stdout', !/never used|overlap by|em dash|cannot be read/.test(r.stdout), r.stdout);
  ok = await rules.gateOk(P, 't02_bad', 'en');
  check('bad film: rules.gateOk says no, and names the failed checks', ok.ok === false && /the gate failed: no_dashes, clock/.test(ok.why), ok.why);

  // a page that reports an error, and a film that does not build
  r = gate(ALONE('t04_error'), ['t04_error']);
  g = gateJSON(P, 't04_error');
  c = byId(g);
  check('page error: exit 1, page_loads says the page did not get ready, the other page checks could not run, the data checks still ran', r.code === 1 && r.oneLine && /did not get ready/.test(c.page_loads.detail) && /the world could not be built/.test(c.page_loads.findings[0]) && PAGE_CHECKS.slice(1).every(id => !c[id].pass && /could not run/.test(c[id].detail)) && c.clock.pass && c.no_dashes.pass, g.checks.map(x => x.id + ':' + x.pass + ':' + x.detail));
  check('page error: the line tells the two apart: page_loads judged the film and failed it, the three that could not run are a tool error', JSON.stringify(r.json.failed) === '["page_loads"]' && JSON.stringify(r.json.errors) === JSON.stringify(PAGE_CHECKS.slice(1)) && /could not run: a tool error/.test(r.json.error)
    && JSON.stringify(g.errors) === JSON.stringify(PAGE_CHECKS.slice(1)) && PAGE_CHECKS.slice(1).every(id => c[id].error === true) && !('error' in c.page_loads) && /FAILED, and 3 could not run/.test(r.stderr), r.stdout);
  r = gate(ALONE('t05_nobuild'), ['t05_nobuild']);
  g = gateJSON(P, 't05_nobuild');
  check('film that does not build: that is the film\'s fault, a failure and not a tool error', r.json && !('error' in r.json) && !('errors' in r.json) && !g.checks[0].error, r.stdout);
  check('film that does not build: exit 1, failed is ["build"], gate.json says so', r.code === 1 && r.oneLine && JSON.stringify(r.json.failed) === '["build"]' && g.pass === false && g.input_hash === null && /does not build/.test(g.checks[0].findings[0]), r.stdout);

  // a partial run never counts, and never undoes the whole run before it
  const whole = fs.readFileSync(rules.gateFile(P, 't01_good', 'en'), 'utf8');
  r = gate(MINI, ['t01_good', '--only=clock,no_dashes']);
  check('--only: exit 0 when its checks pass, the line says partial and pass false and names gate.partial.json', r.code === 0 && r.oneLine && r.json.partial === true && r.json.pass === false && r.json.checks_pass === true && r.json.failed.length === 0 && r.json.file === partialFile(P, 't01_good'), r.stdout);
  g = fileOf(r);
  check('--only: gate.partial.json has partial true, pass false, only the checks asked for, and says why', g.partial === true && g.pass === false && g.checks.length === 2 && g.checks.every(x => x.pass) && /never counts as a pass/.test(g.detail), g);
  check('--only: gate.json, the result of the whole run, is left as it was', fs.readFileSync(rules.gateFile(P, 't01_good', 'en'), 'utf8') === whole);
  ok = await rules.gateOk(P, 't01_good', 'en');
  check('--only: the whole run before it still counts (rules.gateOk says yes)', ok.ok === true, ok.why);
  r = gate(ALONE('t03_good'), ['t03_good', '--only=clock,no_dashes']);
  ok = await rules.gateOk(P, 't03_good', 'en');
  check('--only on a film that was never gated whole makes no gate result: rules.gateOk says no', r.code === 0 && ok.ok === false && /no gate result/.test(ok.why) && !fs.existsSync(rules.gateFile(P, 't03_good', 'en')), ok);
  r = standard(ALONE('t03_good'), ['freeze', '--pilot=t03_good', '--by=gate test']);
  check('--only: freeze REFUSED (exit 2) on a pilot that has only a partial result', r.code === 2 && /no gate result/.test(r.json.refused), r.stdout);
  r = gate(ALONE('t02_bad'), ['t02_bad', '--only=clock']);
  check('--only: exit 1 when a check it ran fails', r.code === 1 && r.json.partial === true && r.json.checks_pass === false && JSON.stringify(r.json.failed) === '["clock"]', r.stdout);

  // --window=a,b: a stretch of the film, a partial result like --only and never the film's gate
  r = gate(MINI, ['t01_good', '--only=clock,no_dashes', '--window=0,1.5']);
  g = fileOf(r);
  check('--window: partial, windowed [0,1.5] in the line, pass false, exit 0, written to gate.partial.json', r.code === 0 && r.oneLine && r.json.partial === true && r.json.pass === false && JSON.stringify(r.json.windowed) === '[0,1.5]' && r.json.file === partialFile(P, 't01_good'), r.stdout);
  check('--window: gate.partial.json says it was windowed, which checks cannot be (both here judged the whole film) and that it never counts as a pass', g.windowed && g.windowed[1] === 1.5 && JSON.stringify([...g.whole_film_checks].sort()) === '["clock","no_dashes"]' && JSON.stringify(g.windowed_checks) === '[]' && /windowed run/.test(g.detail) && /never counts as a pass/.test(g.detail) && /WINDOWED 0 to 1.5 s/.test(r.stderr), g);
  check('--window: gate.json, the whole run\'s result, is left as it was', fs.readFileSync(rules.gateFile(P, 't01_good', 'en'), 'utf8') === whole);
  r = gate(MINI, ['t01_good', '--window=0,1.5']);
  g = fileOf(r);
  check('--window without --only: every check of the standard runs, still partial, and gate.json is left as it was', r.json && r.json.partial === true && r.json.pass === false && g.checks.length === GENERIC.length && !('only' in g) && fs.readFileSync(rules.gateFile(P, 't01_good', 'en'), 'utf8') === whole, r.stdout);
  ok = await rules.gateOk(P, 't01_good', 'en');
  check('--window: the whole run before it still counts (rules.gateOk says yes)', ok.ok === true, ok.why);
  r = gate(ALONE('t03_good'), ['t03_good', '--only=clock', '--window=0,2']);
  ok = await rules.gateOk(P, 't03_good', 'en');
  check('--window on a film never gated whole makes no gate result', r.code === 0 && ok.ok === false && !fs.existsSync(rules.gateFile(P, 't03_good', 'en')), r.stdout);

  // count_covered under --window: only the markers and references whose moment is inside the window are reported
  { const { counts } = require(path.join(ENGINE, 'checks', '_series', 'takes.cjs'));
    const T = { lines: [
      { id: 'a', text: 'Paso 1 de 2', start: 0, end: 4, words: [] },
      { id: 'b', text: 'Paso 2 de 2', start: 10, end: 14, words: [] },
    ] };
    const it = text => ({ text, op: 1, shown: true, kind: 'item' });
    const SC = { sections: [{ texto: ['Paso 1 de 2', 'Paso 2 de 2'] }] };
    const good = [{ t: 1, items: [it('Paso 1 de 2')] }, { t: 11, items: [it('Paso 2 de 2')] }];
    const lost = [{ t: 1, items: [it('Paso 1 de 2')] }];                     // paso 2 never shows
    const cWhole = counts(T, lost, SC, {});
    check('count_covered whole film: a take that counts with no marker on screen is reported', cWhole.bad.some(x => /missing/.test(x) && /Paso 2/.test(x)) && cWhole.bad.some(x => /^b missing or wrong/.test(x)), cWhole.bad);
    const cFirst = counts(T, lost, SC, { window: [0, 5] });
    check('count_covered window [0,5]: the missing marker of the second half is not reported', cFirst.bad.length === 0 && cFirst.checked.length === 1 && cFirst.checked[0].take === 'a', cFirst);
    const cSecond = counts(T, lost.map(s => ({ ...s, t: s.t })), SC, { window: [9, 15] });
    check('count_covered window [9,15]: the second half is reported and the first half is not', cSecond.bad.some(x => /^b missing or wrong/.test(x)) && !cSecond.bad.some(x => /^a /.test(x) || /Paso 1/.test(x)), cSecond.bad);
    const cOk = counts(T, good, SC, { window: [9, 15] });
    check('count_covered window on a covered stretch: no findings, only its own reference checked', cOk.bad.length === 0 && cOk.checked.length === 1 && cOk.checked[0].take === 'b', cOk);
    const cEmpty = counts(T, [], { sections: [] }, { window: [5, 8] });
    check('count_covered window that holds no count: nothing reported', cEmpty.bad.length === 0, cEmpty.bad); }

  // freeze
  r = gate(MINI, ['t01_good']);
  check('the pilot passes the whole gate again, and a whole run removes gate.partial.json', r.code === 0 && r.json.pass === true && !fs.existsSync(partialFile(P, 't01_good')), r.stdout);
  r = standard(MINI, ['freeze', '--pilot=t01_good']);
  check('freeze without --by fails (exit 1)', r.code === 1 && r.oneLine && /usage/.test(r.json.error), r.stdout);
  r = standard(ALONE('t02_bad'), ['freeze', '--pilot=t02_bad', '--by=gate test']);
  check('freeze REFUSED (exit 2) on a pilot whose gate failed', r.code === 2 && /the gate failed/.test(r.json.refused), r.stdout);
  r = standard(MINI, ['freeze', '--pilot=t01_good', '--by=gate test']);
  const lock = rules.lock(P);
  check('freeze: exit 0 once the pilot passed; standard.lock holds hash, pilot, by, at', r.code === 0 && r.oneLine && r.json.frozen === true && lock && lock.hash === hash0 && lock.pilot === 't01_good' && lock.by === 'gate test' && /^\d{4}-\d\d-\d\dT/.test(lock.at) && r.json.file === rules.lockFile(P), r.stdout);
  r = standard(MINI, ['status']);
  check('status: frozen, with the pilot', r.json.frozen === true && r.json.pilot === 't01_good' && r.json.hash === hash0, r.stdout);
  m = mayBuild(P, ['t01_good', 't03_good']);
  check('requireStandard allows two episodes once the standard is frozen', m.allowed, m.why);
  r = standard(MINI, ['freeze', '--pilot=t01_good', '--by=gate test']);
  check('freeze REFUSED (exit 2) when it is already frozen', r.code === 2 && /already frozen/.test(r.json.refused), r.stdout);
  r = gate(MINI, ['t03_good']);
  check('an episode that is not the pilot can be gated once the standard is frozen, and passes', r.code === 0 && r.json.pass === true, r.stdout + r.stderr);
  c = byId(gateJSON(P, 't03_good'));
  check('a film without captured frames passes frames_ok with "no frames yet"', c.frames_ok.pass && c.frames_ok.detail === 'no frames yet', c.frames_ok);

  // a gate result is tied to the film: change the film and it stops counting
  const scriptFile = path.join(ROOT, 'episodes', 't03_good', 'en', 'script.json');
  const script = lib.readJSON(scriptFile);
  script.meta.note = 'changed after the gate ran';
  writeJSON(scriptFile, script);
  ok = await rules.gateOk(P, 't03_good', 'en');
  check('change the film\'s script: rules.gateOk says no (the film changed)', ok.ok === false && /film changed/.test(ok.why), ok.why);
  r = gate(MINI, ['t03_good']);
  ok = await rules.gateOk(P, 't03_good', 'en');
  check('run the gate again: rules.gateOk says yes', r.code === 0 && ok.ok === true, ok.why);

  // the hash is of the standard's meaning: writing the same standard with other white space changes nothing
  const stdFile = rules.standardFile(P);
  const std = lib.readJSON(stdFile);
  writeJSON(stdFile, std, 4);
  r = standard(MINI, ['status']);
  check('the same standard written with other white space: same hash, still frozen', r.json.hash === hash0 && r.json.frozen === true, r.stdout);

  // change the standard after the freeze
  std.checks.type_floor.params.min_px = 45;
  writeJSON(stdFile, std);
  const hash1 = rules.standardHash(P);
  r = standard(MINI, ['status']);
  check('change a threshold: another hash, not frozen any more, the lock is stale', hash1 !== hash0 && r.json.hash === hash1 && r.json.frozen === false && r.json.stale_lock === true && r.json.gates.count === 0 && r.json.gates.stale >= 3, r.stdout);
  ok = await rules.gateOk(P, 't01_good', 'en');
  check('change a threshold: rules.gateOk says no (another standard)', ok.ok === false && /another standard/.test(ok.why), ok.why);
  m = mayBuild(P, ['t01_good', 't03_good']);
  check('change a threshold: requireStandard refuses two episodes again', !m.allowed && /changed after it was frozen/.test(m.why), m.why);
  m = mayBuild(P, ['t01_good']);
  check('change a threshold: the pilot alone may still be built', m.allowed, m.why);
  r = gate(MINI, ['t03_good']);
  check('change a threshold: the gate REFUSES (exit 2) an episode that is not the pilot', r.code === 2 && r.oneLine && /changed after it was frozen/.test(r.json.refused), r.stdout);
  r = standard(MINI, ['freeze', '--pilot=t01_good', '--by=gate test']);
  check('change a threshold: freeze REFUSED (exit 2) until the old lock is reopened', r.code === 2 && /reopen first/.test(r.json.refused), r.stdout);

  // reopen
  r = standard(MINI, ['reopen']);
  check('reopen without --reason fails (exit 1) and keeps the lock', r.code === 1 && /usage/.test(r.json.error) && fs.existsSync(rules.lockFile(P)), r.stdout);
  r = standard(MINI, ['reopen', '--reason=the type floor is 45 now']);
  check('reopen: exit 0, the lock is gone', r.code === 0 && r.oneLine && r.json.reopened === true && !fs.existsSync(rules.lockFile(P)), r.stdout);
  check('reopen: lists the episodes whose gate was made under the old standard', r.json.changed === true && r.json.was.hash === hash0 && ['t01_good/en', 't03_good/en', 't02_bad/en'].every(f => r.json.stale.includes(f)) && r.json.still_count.length === 0, r.json);
  const logLines = fs.readFileSync(path.join(WORK, 'standard.log.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  check('freeze and reopen are on record in standard.log.jsonl', logLines.length === 2 && logLines[0].action === 'freeze' && logLines[1].action === 'reopen' && logLines[1].reason === 'the type floor is 45 now', logLines);
  r = standard(MINI, ['reopen', '--reason=again']);
  check('reopen REFUSED (exit 2) when nothing is frozen', r.code === 2 && /not frozen/.test(r.json.refused), r.stdout);

  // prove the new standard on the pilot, freeze again
  r = gate(MINI, ['t01_good']);
  g = gateJSON(P, 't01_good');
  check('the pilot passes the gate under the new standard', r.code === 0 && g.pass === true && g.standard_hash === hash1, r.stdout);
  r = standard(MINI, ['freeze', '--pilot=t01_good', '--by=gate test']);
  m = mayBuild(P, ['t01_good', 't03_good']);
  check('freeze again under the new standard: two episodes are allowed again', r.code === 0 && r.json.hash === hash1 && m.allowed, r.stdout + m.why);
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 1b: what the tools do not trust
// ---------------------------------------------------------------------------------------------------------------------
async function partDistrust() {
  console.log('\n--- part 1b: what the tools do not trust');
  const P = lib.project({ project: MINI });
  const usual = text => /^usage:|\. usage:/.test(text);
  let r;
  let g;
  let c;

  // part 1 left the standard frozen: start from a standard that is not
  r = standard(MINI, ['reopen', '--reason=part 1b starts here']);
  check('start: the standard is reopened', r.code === 0 && !fs.existsSync(rules.lockFile(P)), r.stdout);

  // options written wrong are errors, never left out in silence
  r = gate(MINI, ['t01_good', '--lang', 'es']);
  check('gate "--lang es" (a space, not =) fails (exit 1) and does not gate another language in silence', r.code === 1 && r.oneLine && /--lang needs a value/.test(r.json.error), r.stdout);
  r = gate(MINI, ['t01_good', '--langs=en']);
  check('gate fails (exit 1) on an option it does not know', r.code === 1 && r.oneLine && /unknown option --langs/.test(r.json.error), r.stdout);
  r = gate(MINI, ['t01_good', 't03_good']);
  check('gate fails (exit 1) on two episodes', r.code === 1 && r.oneLine && /one episode at a time/.test(r.json.error), r.stdout);
  r = gate(MINI, ['t01_good', '--only']);
  check('gate fails (exit 1) on --only without checks', r.code === 1 && r.oneLine && /--only needs a value/.test(r.json.error), r.stdout);
  r = gate(MINI, ['t01_good', '--only=,']);
  check('gate fails (exit 1) on --only=, (no check named)', r.code === 1 && r.oneLine && /names no check/.test(r.json.error), r.stdout);
  for (const bad of ['--window=3,1', '--window=a,b', '--window=5', '--window=-1,2', '--window=1,1', '--window=,2', '--window=1,2,3']) {
    r = gate(MINI, ['t01_good', bad]);
    check('gate fails (exit 1) on ' + bad + ' (a window is two film seconds, from < to)', r.code === 1 && r.oneLine && /--window=<from>,<to>/.test(r.json.error), r.stdout);
  }
  r = gate(MINI, ['t01_good', '--window']);
  check('gate fails (exit 1) on --window without its value', r.code === 1 && r.oneLine && /--window needs a value/.test(r.json.error), r.stdout);
  r = gate(MINI, ['t01_good', '--pr=abc']);
  check('gate fails (exit 1) on --pr that is not a number', r.code === 1 && r.oneLine && /--pr=abc is not a number/.test(r.json.error), r.stdout);
  r = gate(MINI, ['t01_good', '--timeout=0']);
  check('gate fails (exit 1) on --timeout=0', r.code === 1 && r.oneLine && /--timeout=0 is not a number/.test(r.json.error), r.stdout);
  r = standard(MINI, ['freeze', '--pilot', 't01_good', '--by', 'someone']);
  check('standard "freeze --pilot t01_good" (spaces) fails (exit 1)', r.code === 1 && r.oneLine && /needs a value/.test(r.json.error), r.stdout);
  r = standard(MINI, ['status', '--pilot=t01_good']);
  check('standard status fails (exit 1) on an option that belongs to freeze', r.code === 1 && r.oneLine && /status takes no --pilot/.test(r.json.error), r.stdout);
  r = standard(MINI, ['status', 'freeze']);
  check('standard fails (exit 1) on two commands', r.code === 1 && r.oneLine && usual(r.json.error), r.stdout);
  r = standard(MINI, ['status', '--verbose=1']);
  check('standard fails (exit 1) on an option it does not know', r.code === 1 && r.oneLine && /unknown option --verbose/.test(r.json.error), r.stdout);

  // names: the exact name of the film's folder, or nothing is done
  const outside = () => strays(BASE, [WORK, path.join(BASE, 'ania copy work')]);
  const outsideBefore = outside();
  const gateBefore = fs.readFileSync(rules.gateFile(P, 't01_good', 'en'), 'utf8');
  r = gate(MINI, ['../episodes/t01_good']);
  check('gate fails (exit 1) on an episode given as a path', r.code === 1 && r.oneLine && /no such episode/.test(r.json.error), r.stdout);
  r = gate(MINI, ['T01_GOOD']);
  check('gate fails (exit 1) on an episode spelled in another case (Windows would open it)', r.code === 1 && r.oneLine && /no such episode: T01_GOOD/.test(r.json.error), r.stdout);
  r = gate(MINI, ['t01_good.']);
  check('gate fails (exit 1) on an episode with a dot after its name', r.code === 1 && /no such episode/.test(r.json.error), r.stdout);
  r = gate(MINI, ['t01_good', '--lang=..']);
  check('gate fails (exit 1) on --lang=..', r.code === 1 && r.oneLine && /has no language \.\. \(it has: en\)/.test(r.json.error), r.stdout);
  r = gate(MINI, ['t01_good', '--lang=../..']);
  check('gate fails (exit 1) on --lang=../..', r.code === 1 && r.oneLine && /has no language/.test(r.json.error), r.stdout);
  r = gate(MINI, ['x'.repeat(5000)]);
  check('a very long episode name comes back cut: the line stays short', r.code === 1 && r.oneLine && r.stdout.length < 600, r.stdout.length);
  check('none of these wrote anything: no gate result or bundle outside the work folder, none beside the episodes in it', JSON.stringify(outside()) === JSON.stringify(outsideBefore) && outsideBefore.length === 0 && !fs.existsSync(path.join(WORK, 'gate.json')) && !fs.readdirSync(WORK).includes('T01_GOOD') && fs.readFileSync(rules.gateFile(P, 't01_good', 'en'), 'utf8') === gateBefore, outside());
  r = standard(MINI, ['freeze', '--pilot=T01_GOOD', '--by=gate test']);
  check('freeze fails (exit 1) on a pilot spelled in another case', r.code === 1 && r.oneLine && /no such episode/.test(r.json.error), r.stdout);
  r = standard(MINI, ['freeze', '--pilot=../episodes/t01_good', '--by=gate test']);
  check('freeze fails (exit 1) on a pilot given as a path', r.code === 1 && r.oneLine && /no such episode/.test(r.json.error), r.stdout);
  r = standard(MINI, ['freeze', '--pilot=t01_good', '--by=gate test', '--lang=..']);
  check('freeze fails (exit 1) on --lang=..', r.code === 1 && r.oneLine && /has no language/.test(r.json.error), r.stdout);

  // --work sends what is written elsewhere
  const otherWork = path.join(BASE, 'other work');
  r = gate(MINI, ['t01_good', '--only=clock', '--work=' + otherWork]);
  check('--work: the result is written under the folder it names', r.code === 0 && r.json.file === path.join(otherWork, 't01_good', 'en', 'gate.partial.json') && fs.existsSync(r.json.file), r.stdout);
  fs.rmSync(otherWork, { recursive: true, force: true });

  // a check must not pass on what it could not look at
  r = gate(ALONE('t06_allthrow'), ['t06_allthrow', '--only=type_floor,type_overlap']);
  c = byId(fileOf(r));
  check('a film of which no moment can be drawn FAILS the type checks (it used to pass: nothing judged, nothing wrong)', r.code === 1 && r.json.checks_pass === false && !c.type_floor.pass && !c.type_overlap.pass && /could not be drawn and so not judged/.test(c.type_floor.findings[0]) && /could not be drawn and so not judged/.test(c.type_overlap.findings[0]), [c.type_floor, c.type_overlap]);
  r = gate(ALONE('t07_nothing'), ['t07_nothing', '--only=page_loads,type_floor,type_overlap']);
  c = byId(fileOf(r));
  check('a film with no shots and no length FAILS page_loads and the type checks', r.code === 1 && JSON.stringify(r.json.failed) === '["page_loads","type_floor","type_overlap"]' && /no moment of the film was drawn/.test(c.page_loads.findings.join(' ')) && /no moment of the film was drawn/.test(c.type_floor.findings[0]), [c.page_loads, c.type_floor]);
  r = gate(path.join(ROOT, 'ignore all.project.json'), ['t02_bad']);
  c = byId(gateJSON(P, 't02_bad'));
  check('page_loads: an empty text in "ignore" excuses nothing', r.code === 1 && !c.page_loads.pass && c.page_loads.findings.some(f => /page message: fixture: something went wrong/.test(f)), c.page_loads);
  r = gate(path.join(ROOT, 'one word.project.json'), ['t02_bad', '--only=type_floor']);
  c = byId(fileOf(r));
  check('type_floor: "exempt" given as one text ("labelled") excuses that class only, not the class "label" inside it', r.code === 1 && c.type_floor.findings.some(f => /"Small print" \(label\) 20 px/.test(f)), c.type_floor);
  r = gate(ALONE('t10_twice'), ['t10_twice', '--only=clock']);
  c = byId(fileOf(r));
  check('clock: a take that is twice on the clock, and a breath that does not say when it is, are findings', r.code === 1 && c.clock.findings.some(f => /^take s02a: more than once on the clock/.test(f)) && c.clock.findings.some(f => /^take s01a: its breath is at undefined/.test(f)), c.clock);

  // a check that never ends is stopped
  toolLimitMs = 90000;
  r = gate(ALONE('t08_hang'), ['t08_hang', '--timeout=5']);
  toolLimitMs = 300000;
  g = fs.existsSync(rules.gateFile(P, 't08_hang', 'en')) ? gateJSON(P, 't08_hang') : { checks: [] };
  c = byId(g);
  check('a page that never answers: the check is stopped after --timeout, exit 1, one line, and the gate ends', r.code === 1 && r.oneLine && r.seconds < 60 && !!c.page_loads && /took more than 5 s and was stopped/.test(c.page_loads.detail), [r.code, r.seconds, c.page_loads]);
  check('a page that never answers: the page checks after it fail too, the data checks still ran', g.checks.length === 7 && PAGE_CHECKS.slice(1).every(id => !c[id].pass) && /the page was closed/.test(c.text_used.detail) && c.clock.pass && c.no_dashes.pass && c.frames_ok.pass, g.checks.map(x => x.id + ':' + x.pass));
  const sleeper = path.join(BASE, 'sleeps.py');
  write(sleeper, 'import time\ntime.sleep(60)\nprint(\'{"pass": true, "count": 0, "detail": "", "findings": []}\')\n');
  const gateModule = require(GATE);
  const t0 = Date.now();
  const late = await gateModule.runPython(sleeper, [], BASE, 1);
  check('a Python check that never ends is stopped after the limit', /took more than 1 s and was stopped/.test(late.error || '') && Date.now() - t0 < 15000, [late, Date.now() - t0]);

  // whatever a check prints, stdout is the one line; a finding that is an object is kept as text
  const preload = path.join(BASE, 'noisy check.cjs');
  write(preload, `// Loaded before the gate by gate_test.cjs: makes the clock check print on stdout and return an object as a finding.
const clock = require(${JSON.stringify(path.join(ENGINE, 'checks', 'clock.cjs'))});
const run = clock.run;
clock.run = async ctx => {
  console.log('a check prints with console.log');
  process.stdout.write('a check writes on stdout\\n');
  const got = await run(ctx);
  return { ...got, pass: false, count: 2, findings: [{ take: 's01a', why: 'a finding that is an object' }, 'a plain finding'] };
};
`);
  r = gate(MINI, ['t01_good', '--only=clock'], false, ['--require', preload]);
  c = byId(fileOf(r));
  check('a check that prints on stdout: stdout is still ONE line, what it printed is on stderr', r.code === 1 && r.oneLine && /a check prints with console\.log/.test(r.stderr) && /a check writes on stdout/.test(r.stderr), r.stdout);
  check('a finding that is an object is kept as its JSON, not as [object Object]', c.clock.findings[0] === '{"take":"s01a","why":"a finding that is an object"}' && c.clock.findings[1] === 'a plain finding', c.clock.findings);
  // item 6: a check that hands over 45 findings: the report keeps 20, says 45, and names the file that holds the 45
  const many = path.join(BASE, 'many findings.cjs');
  write(many, `// Loaded before the gate by gate_test.cjs: makes the clock check hand over 45 findings.
const clock = require(${JSON.stringify(path.join(ENGINE, 'checks', 'clock.cjs'))});
const run = clock.run;
clock.run = async ctx => {
  const got = await run(ctx);
  return { ...got, pass: false, count: 45, findings: Array.from({ length: 45 }, (x, i) => 'finding number ' + i + ' of the clock') };
};
`);
  r = gate(MINI, ['t01_good', '--only=clock'], false, ['--require', many]);
  const cm = byId(fileOf(r)).clock;
  const listed = cm.findings_file && fs.existsSync(cm.findings_file) ? lib.readJSON(cm.findings_file) : null;
  check('item 6: 45 findings: gate.json keeps 20, says findings_total 45, and findings_file names the file with all 45', cm.findings.length === 20 && cm.findings_total === 45 && cm.count === 45 && !!listed && listed.total === 45 && listed.findings.length === 45 && listed.id === 'clock' && listed.ep === 't01_good' && cm.findings.every((f, i) => f === listed.findings[i]), [cm.findings_total, cm.findings_file, listed && listed.total]);
  check('item 6: a partial run keeps its list beside its own report, and the whole run\'s gate.json is left as it was', !!cm.findings_file && /\.partial\.json$/.test(cm.findings_file) && fs.existsSync(rules.gateFile(P, 't01_good', 'en')) && gateJSON(P, 't01_good').checks.every(x => !('findings_file' in x)), cm.findings_file);

  // two gates of one episode at once: each language's result must carry the hash of the film as it is
  const truth = { en: await rules.inputHash(P, 't09_big', 'en'), es: await rules.inputHash(P, 't09_big', 'es') };
  const wrong = [];
  for (let i = 0; i < 4; i++) {
    const both = await Promise.all(['en', 'es'].map(lang => toolAsync(GATE, ['t09_big', '--only=clock', '--lang=' + lang, '--project=' + ALONE('t09_big')])));
    for (const [k, lang] of ['en', 'es'].entries()) {
      const hash = fileOf(both[k]).input_hash;
      if (both[k].code !== 0 || !both[k].oneLine || hash !== truth[lang]) {
        wrong.push('run ' + i + ' ' + lang + ': exit ' + both[k].code + ', hash ' + hash + ', the film is ' + truth[lang]);
      }
    }
  }
  check('two gates of one episode at once (en and es, 4 times): both end well and both carry the film\'s own hash', wrong.length === 0, wrong);

  // the episode's lock
  const lockFile = path.join(WORK, 't01_good', 'gate.lock');
  const before = fs.readFileSync(rules.gateFile(P, 't01_good', 'en'), 'utf8');
  write(lockFile, JSON.stringify({ pid: process.pid, at: rules.stamp() }) + '\n');
  r = gate(MINI, ['t01_good', '--only=clock', '--wait=1']);
  check('a gate of the episode is running (a live process holds its lock): exit 3, one line, {"running":true}, gate.json untouched', r.code === 3 && r.oneLine && r.json.running === true && /still running/.test(r.json.why) && fs.readFileSync(rules.gateFile(P, 't01_good', 'en'), 'utf8') === before && fs.existsSync(lockFile), r.stdout);
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  write(lockFile, JSON.stringify({ pid: gone, at: rules.stamp() }) + '\n');
  r = gate(MINI, ['t01_good', '--only=clock', '--wait=1']);
  check('a lock left by a process that died is taken over: the gate runs, and removes the lock', r.code === 0 && r.oneLine && !fs.existsSync(lockFile), r.stdout + r.stderr);
  write(lockFile, '{"pid": 12');
  fs.utimesSync(lockFile, new Date(Date.now() - 20000), new Date(Date.now() - 20000));
  r = gate(MINI, ['t01_good', '--only=clock', '--wait=1']);
  check('a lock cut short by a crash is taken over', r.code === 0 && r.oneLine && !fs.existsSync(lockFile), r.stdout + r.stderr);
  const left = strays(WORK, []).filter(f => /gate\.lock$|\.tmp(\.js)?$|gate\.ctx\.json$/.test(f));
  check('no lock, no temporary file and no ctx file is left in the work folder', left.length === 0, left);

  // gate results cut short or written by hand do not freeze anything
  r = gate(MINI, ['t01_good']);
  check('the pilot passes the whole gate', r.code === 0 && r.json.pass === true, r.stdout + r.stderr);
  const gateFile = rules.gateFile(P, 't01_good', 'en');
  const good = fs.readFileSync(gateFile, 'utf8');
  const freezeIt = () => standard(MINI, ['freeze', '--pilot=t01_good', '--by=gate test']);
  write(gateFile, good.slice(0, 200));
  r = freezeIt();
  check('a gate.json cut short: freeze REFUSED (exit 2), and the refusal names the file', r.code === 2 && r.oneLine && /no gate result that can be read/.test(r.json.refused) && r.json.refused.includes(gateFile), r.stdout);
  r = standard(MINI, ['status']);
  check('a gate.json cut short: status still answers', r.code === 0 && r.oneLine && r.json.frozen === false, r.stdout);
  write(gateFile, 'null\n');
  r = freezeIt();
  check('a gate.json that holds null: freeze REFUSED (exit 2)', r.code === 2 && r.oneLine && /no gate result that can be read/.test(r.json.refused), r.stdout);
  const forged = JSON.parse(good);
  forged.checks = [];
  writeJSON(gateFile, forged);
  r = freezeIt();
  check('a gate.json written by hand (pass true, the right hashes, no checks): freeze REFUSED (exit 2)', r.code === 2 && r.oneLine && /does not show a pass for every check/.test(r.json.refused) && /no_dashes/.test(r.json.refused), r.stdout);
  forged.checks = JSON.parse(good).checks.filter(x => x.id !== 'type_overlap');
  writeJSON(gateFile, forged);
  r = freezeIt();
  check('a gate.json with one check of the standard missing: freeze REFUSED (exit 2) and names it', r.code === 2 && /\(type_overlap\)/.test(r.json.refused), r.stdout);
  check('none of these made a lock', !fs.existsSync(rules.lockFile(P)));

  // two freezes at once: one wins
  write(gateFile, good);
  const freezesOnRecord = () => fs.readFileSync(path.join(WORK, 'standard.log.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(l => l.action === 'freeze').length;
  const recordBefore = freezesOnRecord();
  const args = ['freeze', '--pilot=t01_good', '--by=gate test', '--project=' + MINI];
  const pair = await Promise.all([toolAsync(STANDARD, args), toolAsync(STANDARD, args)]);
  let lock = null;
  try {
    lock = lib.readJSON(rules.lockFile(P));
  } catch (e) {
    lock = null;
  }
  check('two freezes at once: one succeeds, the other is refused, the lock is whole', pair.map(x => x.code).sort().join() === '0,2' && pair.every(x => x.oneLine) && lock && lock.pilot === 't01_good' && lock.hash === rules.standardHash(P), pair.map(x => x.stdout));
  check('two freezes at once: one freeze more on record, not two', freezesOnRecord() === recordBefore + 1, [recordBefore, freezesOnRecord()]);

  // a lock cut short by a crash
  const lockText = fs.readFileSync(rules.lockFile(P), 'utf8');
  write(rules.lockFile(P), lockText.slice(0, 12));
  r = standard(MINI, ['status']);
  check('a standard.lock cut short: status answers (exit 0), not frozen, and says the lock cannot be read', r.code === 0 && r.oneLine && r.json.frozen === false && r.json.lock_unreadable === true && /reopen/.test(r.json.why), r.stdout);
  r = gate(MINI, ['t03_good']);
  check('a standard.lock cut short: the gate fails (exit 1) with a line that names the lock and what to do', r.code === 1 && r.oneLine && /lock cannot be read/.test(r.json.error) && r.json.error.includes(rules.lockFile(P)) && /reopen/.test(r.json.error), r.stdout);
  r = freezeIt();
  check('a standard.lock cut short: freeze REFUSED (exit 2)', r.code === 2 && r.oneLine && /lock cannot be read/.test(r.json.refused), r.stdout);
  r = standard(MINI, ['reopen', '--reason=the lock was cut short']);
  check('a standard.lock cut short: reopen removes it (exit 0) and says it could not be read', r.code === 0 && r.oneLine && r.json.reopened === true && typeof r.json.was.unreadable === 'string' && !fs.existsSync(rules.lockFile(P)), r.stdout);
  r = freezeIt();
  check('after that, freeze succeeds again', r.code === 0 && r.json.frozen === true, r.stdout);

  // a standard that cannot be read
  const cut = path.join(ROOT, 'cut short.project.json');
  r = gate(cut, ['t01_good']);
  check('a standard.json cut short: the gate fails (exit 1) with one line that names the file', r.code === 1 && r.oneLine && /standard cannot be read/.test(r.json.error) && r.json.error.includes(path.join(ROOT, 'cut short.json')), r.stdout);
  r = standard(cut, ['status']);
  check('a standard.json cut short: status fails (exit 1) with one line that names the file', r.code === 1 && r.oneLine && /standard cannot be read/.test(r.json.error) && r.json.error.includes(path.join(ROOT, 'cut short.json')), r.stdout);

  // the listing, before and after: nothing was written among the film's sources
  const edited = path.join('t03_good', 'en', 'script.json');
  const same = a => a.filter(l => !l.startsWith(edited + ' '));
  const after = listing(path.join(ROOT, 'episodes'));
  check('the film sources are as they were built: same files, sizes and times (but for the script this test edits)', JSON.stringify(same(after)) === JSON.stringify(same(sourcesBefore)) && after.length === sourcesBefore.length, after.filter(l => !sourcesBefore.includes(l)));
  check('nothing a tool writes is anywhere but in the work folder (and the lock beside the standard)', outside().length === 0, outside());
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 1c: the three outcomes, declared holds, the project's main language
// ---------------------------------------------------------------------------------------------------------------------
// frames_ok.py run by hand, as a person would: its one line of JSON, or null.
function framesByHand(args) {
  const r = spawnSync(lib.machine().python, ['-I', '-X', 'utf8', path.join(ENGINE, 'checks', 'frames_ok.py'), ...args], { cwd: ENGINE, encoding: 'utf8' });
  let json = null;
  try {
    json = JSON.parse(String(r.stdout).trim().split(/\r?\n/).pop());
  } catch (e) {
    json = null;
  }
  return { json, text: String(r.stdout) + String(r.stderr) };
}

async function partOutcomes() {
  console.log('\n--- part 1c: a tool error is not a failed film; declared holds; the main language');
  const P = lib.project({ project: MINI });
  const project = name => path.join(ROOT, name + '.project.json');
  const sourcesAtStart = listing(path.join(ROOT, 'episodes'));
  let r;
  let g;
  let c;

  // ---- a check that could not run
  r = gate(project('ghost'), ['t01_good'], true);
  g = gateJSON(P, 't01_good');
  c = byId(g);
  check('tool error: a check the standard names and the engine does not have: exit 1, ONE line, pass false', r.code === 1 && r.oneLine && r.json.pass === false, r.stdout + r.stderr);
  check('tool error: "failed" is empty (no check failed the film), "errors" names the check, "error" says it is a tool error', r.json && JSON.stringify(r.json.failed) === '[]' && JSON.stringify(r.json.errors) === '["not_there"]' && /^the check not_there could not run: a tool error, not a verdict on the film/.test(r.json.error), r.stdout);
  check('tool error: gate.json has "errors", the check carries "error": true beside pass false, the check that ran passed', g.pass === false && JSON.stringify(g.errors) === '["not_there"]' && c.not_there.error === true && c.not_there.pass === false && /could not run: no such check/.test(c.not_there.detail) && c.clock.pass === true && !('error' in c.clock), g);
  check('tool error: the table on stderr says TOOL ERROR and marks the check ERR, not FAIL', /gate t01_good en: TOOL ERROR \(1 could not run; the film was not failed\)/.test(r.stderr) && /not_there\s+ERR /.test(r.stderr) && !/not_there\s+FAIL/.test(r.stderr), r.stderr);
  const ghost = lib.project({ project: project('ghost') });
  let ok = await rules.gateOk(ghost, 't01_good', 'en');
  check('tool error: it never counts as a pass (rules.gateOk says no)', ok.ok === false && /the gate failed: not_there/.test(ok.why), ok.why);
  r = standard(project('ghost'), ['freeze', '--pilot=t01_good', '--by=gate test']);
  check('tool error: freeze REFUSED (exit 2) on a pilot whose gate could not run a check', r.code === 2 && r.oneLine && !fs.existsSync(rules.lockFile(ghost)), r.stdout);
  r = gate(project('ghost bad'), ['t02_bad']);
  check('a failed film and a tool error in one run: "failed" has the check that judged the film, "errors" the one that could not run', r.code === 1 && r.oneLine && JSON.stringify(r.json.failed) === '["clock"]' && JSON.stringify(r.json.errors) === '["not_there"]' && typeof r.json.error === 'string' && /FAILED, and 1 could not run/.test(r.stderr), r.stdout);
  r = gate(project('ghost'), ['t01_good', '--only=clock']);
  check('the same standard, only the check that exists: exit 0, no "error" (the outcome is of the checks that ran)', r.code === 0 && r.json.checks_pass === true && !('error' in r.json) && !('errors' in r.json), r.stdout);
  const gateModule = require(GATE);
  const crash = path.join(BASE, 'crashes.py');
  write(crash, 'raise SystemExit("boom")\n');
  const crashed = await gateModule.runPython(crash, [], BASE, 30);
  check('a Python check that ends without a result line is an error for the gate to report, never a result', typeof crashed.error === 'string' && /no result line/.test(crashed.error) && crashed.result === undefined, crashed);
  // a check that answers, but with no verdict in the answer, did not judge the film either
  const vague = path.join(BASE, 'vague.py');
  write(vague, 'print(\'{"pass": "yes", "count": 0}\')\n');
  const vagueGot = await gateModule.runPython(vague, [], BASE, 30);
  check('a Python check whose "pass" is not true or false gave no result: an error, never a verdict', typeof vagueGot.error === 'string' && vagueGot.result === undefined, vagueGot);
  const none = [undefined, null, 'ok', {}, { pass: 'yes' }, { pass: 1, count: 0 }, { count: 0, detail: 'fine' }].map(got => gateModule.answered('x', got, 0));
  check('a check that returns nothing, or no "pass" that is true or false, is a tool error ("error": true), not a failed film', none.every(c => c.error === true && c.pass === false && /could not run: it gave no verdict/.test(c.detail)), none.map(c => [c.error, c.detail]));
  const judged = [gateModule.answered('x', { pass: false, count: 2, detail: 'two faults', findings: ['a', 'b'] }, 0), gateModule.answered('x', { pass: true, count: 0, detail: 'fine', findings: [] }, 0)];
  check('  and a check that judged, either way, carries no "error"', judged.every(c => !('error' in c)) && judged[0].pass === false && judged[0].count === 2 && judged[1].pass === true, judged);

  // ---- the holds a film's shots declare
  r = gate(project('holds t11_holds'), ['t11_holds'], true);
  g = gateJSON(P, 't11_holds');
  c = byId(g);
  check('declared hold: the picture stands still for 61 frames inside a hold the shot declares, and the gate passes', r.code === 0 && r.oneLine && r.json.pass === true && c.frames_ok.pass === true && c.frames_ok.count === 0, [r.stdout, c.frames_ok]);
  check('declared hold: frames_ok says it counted one declared hold (0 runs over 45 frames)', /^300 frames read \(0 to 299\): 0 broken, 0 black, 0 white, 0 runs of one picture over 45 frames; 1 declared hold of the film's shots counted as still on purpose$/.test(c.frames_ok.detail), c.frames_ok.detail);
  const factsFile = path.join(WORK, 't11_holds', 'en', 'facts.json');
  const kept = fs.existsSync(factsFile) ? lib.readJSON(factsFile) : {};
  check('declared hold: the gate keeps the page\'s facts beside gate.json (facts.json), with the hash of the film they were read from', JSON.stringify(kept.declared) === '[[6,8,"b"]]' && kept.input_hash === g.input_hash && kept.ep === 't11_holds' && kept.lang === 'en' && kept.total === 10 && Array.isArray(kept.thinks), kept);
  r = gate(project('holds t12_stuck'), ['t12_stuck']);
  g = gateJSON(P, 't12_stuck');
  c = byId(g);
  check('a frozen stretch that is NOT a declared hold is still a stuck capture: exit 1, frames_ok fails with that stretch alone', r.code === 1 && JSON.stringify(r.json.failed) === '["frames_ok"]' && !('error' in r.json) && c.frames_ok.count === 1 && /^frames 35 to 85 \(1\.17 s to 2\.83 s\): the same picture for 51 frames outside a hold/.test(c.frames_ok.findings[0]), c.frames_ok);
  // the hold is on the film's clock: read on the world's (seconds 4 to 6) it would not cover frames 180 to 240
  const facts = await (async () => {
    const browser = await lib.chrome();
    const server = await lib.serve(lib.project({ project: project('holds t11_holds') }), 't11_holds', 0, { lang: 'en' });      // the gate built this language's own bundle
    try {
      const page = await lib.open(browser, server.address().port, { pr: 0.25, lang: 'en', plates: 0 });
      return await page.evaluate(gateModule.pageFacts);
    } finally {
      await browser.close();
      server.close();
    }
  })();
  check('the gate hands the hold over on the FILM\'s clock, past the breath: [[6, 8, "b"]] (4 to 6 s on the world\'s clock)', JSON.stringify(facts.declared) === '[[6,8,"b"]]' && facts.holds.length === 1, facts.declared);
  r = gate(project('holds t11_holds'), ['t11_holds', '--only=frames_ok']);
  c = byId(fileOf(r));
  check('frames_ok alone (--only): no other check opened the page, so the gate opens it for the check, and the hold is known', r.code === 0 && r.json.checks_pass === true && /1 declared hold/.test(c.frames_ok.detail), [r.stdout, c.frames_ok]);
  check('  and gate.ctx.json, the file that carried the facts to the Python check, is not left behind', !fs.existsSync(path.join(WORK, 't11_holds', 'en', 'gate.ctx.json')));
  const hand = framesByHand(['t11_holds', '--lang=en', '--project=' + project('holds t11_holds')]);
  check('run by hand, without the gate\'s facts, the same frames fail and the check says the page was not read (so the pass above is the declared hold\'s doing)', hand.json && hand.json.pass === false && hand.json.count === 1 && /^frames 180 to 240 /.test(hand.json.findings[0]) && /the page was not read \(run without the gate's ctx\)/.test(hand.json.detail), hand.text);
  // the standard's own "holds" param still works, with no page at all
  const ctxFile = path.join(BASE, 'holds param ctx.json');
  writeJSON(ctxFile, { id: 'frames_ok', ep: 't11_holds', lang: 'en', params: { holds: { t11_holds: [[6, 8]] } }, facts: null });
  const param = framesByHand(['t11_holds', '--lang=en', '--project=' + project('holds t11_holds'), '--ctx=' + ctxFile]);
  check('the standard\'s own "holds" param still excuses the same stretch (given by film, no page facts)', param.json && param.json.pass === true && param.json.count === 0, param.text);
  // the gate tried to read the page and could not: a run of one picture cannot be told from a hold, so no verdict
  writeJSON(ctxFile, { id: 'frames_ok', ep: 't11_holds', lang: 'en', params: {}, facts: null, facts_error: 'page: the world could not be built' });
  const blind = framesByHand(['t11_holds', '--lang=en', '--project=' + project('holds t11_holds'), '--ctx=' + ctxFile]);
  check('the page could not be read (facts_error) and a run is found: frames_ok prints NO result line and says why (the gate reports a tool error, not a failed film)', blind.json === null && /frames_ok gives no verdict: 1 run of one picture/.test(blind.text) && /the world could not be built/.test(blind.text), blind.text);
  writeJSON(ctxFile, { id: 'frames_ok', ep: 't11_holds', lang: 'en', params: { holds: [[6, 8]] }, facts: null, facts_error: 'page: the world could not be built' });
  const blindFine = framesByHand(['t11_holds', '--lang=en', '--project=' + project('holds t11_holds'), '--ctx=' + ctxFile]);
  check('  with no run to explain, the same unread page changes nothing: the check passes', blindFine.json && blindFine.json.pass === true, blindFine.text);
  fs.rmSync(ctxFile, { force: true });
  // a hold whose start lies inside a flowing breath: placed as the page's own clock places it, not at the window's edge
  {
    const flow = { flow: true, wa: 120, Dw: 60, Df: 90, P: 30, k: 2 * 30 / 90 };
    const flowW = x => flow.wa + flow.Df * (x - flow.k / 2 * (x - Math.sin(2 * Math.PI * x) / (2 * Math.PI)));
    let lo = 0;
    let hi = 1;
    for (let n = 0; n < 60; n++) {
      const mid = (lo + hi) / 2;
      if (flowW(mid) < 135) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const want = (flow.wa + lo * flow.Df) / 30;
    const was = global.window;
    global.window = { __holds: [flow], __time: { fps: 30, total: 20 }, __devices: () => ({ shots: [{ id: 's', t0: 1, holds: [{ from: 3.5, seconds: 3 }] }] }) };
    const d = gateModule.pageFacts().declared;
    global.window = was;
    check('a hold from inside a flowing breath (world 4.5 to 7.5 s, the breath slows frames 120 to 180): it starts where the page shows that moment (' + want.toFixed(3) + ' s) and ends a breath later (8.5 s)',
      d.length === 1 && Math.abs(d[0][0] - want) < 0.002 && d[0][0] > 4.5 && d[0][0] < 5.5 && d[0][1] === 8.5 && d[0][2] === 's', d);
  }

  // ---- the language when --lang is not given
  const PS = lib.project({ project: project('spanish') });
  r = gate(project('spanish'), ['t14_es']);
  g = fs.existsSync(rules.gateFile(PS, 't14_es', 'es')) ? gateJSON(PS, 't14_es', 'es') : { checks: [] };
  check('main_lang: without --lang the gate takes the project\'s main language (es): exit 0, gate.json of es', r.code === 0 && r.oneLine && r.json.pass === true && r.json.file === rules.gateFile(PS, 't14_es', 'es') && g.lang === 'es' && g.checks.length === 3, r.stdout + r.stderr);
  check('main_lang: frames_ok, a Python check, was run for es too (no frames yet, not "no such film")', g.checks.length === 3 && byId(g).frames_ok.detail === 'no frames yet', g.checks);
  check('main_lang: nothing was written for en', !fs.existsSync(path.join(WORK, 't14_es', 'en')));
  r = gate(project('spanish no main'), ['t14_es']);
  check('no main_lang and no --lang: en, which this film does not have: exit 1, and the error says how to name the language', r.code === 1 && r.oneLine && /has no language en \(it has: es\)/.test(r.json.error) && /--lang=<language>/.test(r.json.error) && /"main_lang"/.test(r.json.error), r.stdout);
  r = gate(project('spanish no main'), ['t14_es', '--lang=es']);
  check('  and --lang=es names it', r.code === 0 && r.json.pass === true, r.stdout);
  r = gate(project('spanish'), ['t14_es', '--lang=en']);
  check('main_lang does not override --lang: --lang=en on the Spanish film is still an error, without the hint', r.code === 1 && /has no language en \(it has: es\)$/.test(r.json.error), r.stdout);
  const esByHand = framesByHand(['t14_es', '--project=' + project('spanish')]);
  check('frames_ok.py by hand without --lang reads the project\'s main language too', esByHand.json && esByHand.json.detail === 'no frames yet', esByHand.text);
  r = standard(project('spanish'), ['freeze', '--pilot=t14_es', '--by=gate test']);
  check('freeze without --lang takes every language the pilot has (here es alone)', r.code === 0 && JSON.stringify(r.json.langs) === '["es"]', r.stdout);
  r = standard(project('spanish'), ['reopen', '--reason=part 1c ends here']);
  check('  and is reopened', r.code === 0 && !fs.existsSync(rules.lockFile(PS)), r.stdout);
  const sourcesAfter = listing(path.join(ROOT, 'episodes'));
  check('part 1c wrote nothing in the films\' sources', JSON.stringify(sourcesAfter) === JSON.stringify(sourcesAtStart), sourcesAfter.filter(l => !sourcesAtStart.includes(l)));
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 2: two delivered episodes of the real series
// ---------------------------------------------------------------------------------------------------------------------
async function partReal() {
  console.log('\n--- part 2: two delivered episodes (' + ANIA + ')');
  const P = lib.project({ project: ANIA });
  const films = [['e13_3.2', 'en'], ['e02_1.2', 'es']];
  const realHash = rules.standardHash(P);
  const realLock = fs.existsSync(rules.lockFile(P));
  // the series is read only: a listing of the two films' sources, to compare at the end
  const seriesBefore = films.map(([ep]) => listing(P.ep(ep)));
  check('the proof project names its standard (proof/ania.standard.json)', rules.standardFile(P) === path.join(ENGINE, 'proof', 'ania.standard.json') && !!rules.standardHash(P), rules.standardFile(P));

  // The proof project names e13_3.2 as its pilot and its standard is not frozen: the second film is refused through it,
  // and is gated through a copy of the project file that names e02_1.2 instead. The copy reads the same series and the
  // same standard and builds into the same work folder, so its result is the real project's result.
  check('the proof project names its pilot (e13_3.2)', P.cfg.pilot === 'e13_3.2', P.cfg.pilot);
  const secondFile = path.join(BASE, 'ania second', 'project.json');
  const second = { ...lib.readJSON(ANIA), root: P.root, work: P.work, standard: rules.standardFile(P), pilot: 'e02_1.2' };
  second._ = 'Made by gate_test.cjs from proof/ania.project.json: the same series, standard and work folder, with e02_1.2 as the pilot.';
  if (second.scripts && second.scripts.base) {
    second.scripts.base = path.resolve(path.dirname(ANIA), second.scripts.base);
  }
  writeJSON(secondFile, second);
  if (!realLock) {
    const refused = gate(ANIA, ['e02_1.2', '--lang=es']);
    check('e02_1.2 es: REFUSED (exit 2) through the proof project, whose pilot is e13_3.2 and whose standard is not frozen', refused.code === 2 && refused.oneLine && /only the pilot episode \(e13_3\.2\)/.test(refused.json.refused), refused.stdout + refused.stderr);
  }
  const through = { 'e13_3.2': ANIA, 'e02_1.2': secondFile };

  for (const [ep, lang] of films) {
    const r = gate(through[ep], [ep, '--lang=' + lang], true);
    check(ep + ' ' + lang + ': the gate passes (exit 0, one line, nothing failed)', r.code === 0 && r.oneLine && r.json.pass === true && r.json.failed.length === 0, r.stdout + r.stderr);
    const g = gateJSON(P, ep, lang);
    check(ep + ' ' + lang + ': all seven generic checks ran and passed', GENERIC.every(id => g.checks.some(c => c.id === id && c.pass)), g.checks.map(c => c.id + ':' + c.pass));
    const drawn = g.checks.find(c => c.id === 'page_loads');
    check(ep + ' ' + lang + ': the film was drawn at more than 100 moments', drawn && +(/(\d+) moments drawn/.exec(drawn.detail) || [0, 0])[1] > 100, drawn && drawn.detail);
    const ok = await rules.gateOk(P, ep, lang);
    check(ep + ' ' + lang + ': rules.gateOk says yes', ok.ok === true, ok.why);
    const left = [P.out(ep, 'gate.lock'), P.out(ep, lang, 'gate.ctx.json')].concat(fs.readdirSync(P.out(ep, lang)).filter(n => /\.tmp$/.test(n)), fs.readdirSync(P.out(ep)).filter(n => /\.tmp\.js$/.test(n)).map(n => P.out(ep, n))).filter(f => fs.existsSync(f));
    check(ep + ' ' + lang + ': no lock, no ctx file and no temporary file is left beside the result', left.length === 0, left);
  }

  // The stale cases, on a copy of the project file and of the standard: the real standard is not edited, no lock is left.
  const copyDir = path.join(BASE, 'ania copy');
  const copyWork = path.join(BASE, 'ania copy work');
  const copyFile = path.join(copyDir, 'project.json');
  const copyStd = path.join(copyDir, 'standard.json');
  const cfg = lib.readJSON(ANIA);
  cfg.root = P.root;
  cfg.work = copyWork;
  cfg.standard = 'standard.json';
  writeJSON(copyFile, cfg);
  fs.copyFileSync(rules.standardFile(P), copyStd);
  const C = lib.project({ project: copyFile });
  for (const [ep, lang] of films) {
    fs.mkdirSync(path.dirname(rules.gateFile(C, ep, lang)), { recursive: true });
    fs.copyFileSync(rules.gateFile(P, ep, lang), rules.gateFile(C, ep, lang));
  }
  let ok = await rules.gateOk(C, 'e13_3.2', 'en');
  let ok2 = await rules.gateOk(C, 'e02_1.2', 'es');
  check('copy: the two gate results count for the same films under the same standard', ok.ok && ok2.ok, [ok.why, ok2.why]);

  let m = mayBuild(C, ['e13_3.2', 'e02_1.2']);
  check('copy: requireStandard refuses the two episodes before the freeze', !m.allowed && /not frozen/.test(m.why), m.why);

  // change the standard
  const std = lib.readJSON(copyStd);
  const changed = JSON.parse(JSON.stringify(std));
  changed.checks.type_floor.params.min_px = 48;
  writeJSON(copyStd, changed);
  ok = await rules.gateOk(C, 'e13_3.2', 'en');
  ok2 = await rules.gateOk(C, 'e02_1.2', 'es');
  check('copy: change the standard and rules.gateOk says no for both', !ok.ok && !ok2.ok && /another standard/.test(ok.why) && /another standard/.test(ok2.why), [ok.why, ok2.why]);
  let r = standard(copyFile, ['freeze', '--pilot=e13_3.2', '--by=gate test', '--lang=en']);
  check('copy: freeze REFUSED (exit 2) while the pilot has no pass under the changed standard', r.code === 2 && /has not passed the gate.*another standard/.test(r.json.refused), r.stdout);

  // back to the standard the films passed under
  writeJSON(copyStd, std);
  r = standard(copyFile, ['freeze', '--pilot=e13_3.2', '--by=gate test']);
  check('copy: freeze REFUSED (exit 2) when a language of the pilot has no gate result (es)', r.code === 2 && /\(es\)/.test(r.json.refused) && /no gate result/.test(r.json.refused), r.stdout);
  r = standard(copyFile, ['freeze', '--pilot=e13_3.2', '--by=gate test', '--lang=en']);
  check('copy: freeze on the pilot e13_3.2 (en) succeeds', r.code === 0 && r.json.frozen === true && r.json.pilot === 'e13_3.2', r.stdout);
  m = mayBuild(C, ['e13_3.2', 'e02_1.2']);
  check('copy: requireStandard allows the two episodes after the freeze', m.allowed, m.why);

  // change it again and reopen
  writeJSON(copyStd, changed);
  m = mayBuild(C, ['e13_3.2', 'e02_1.2']);
  check('copy: change the frozen standard and the two episodes are refused again', !m.allowed && /changed after it was frozen/.test(m.why), m.why);
  r = standard(copyFile, ['reopen', '--reason=the type floor goes up to 48']);
  check('copy: reopen lists both films as made under the old standard', r.code === 0 && r.json.stale.includes('e13_3.2/en') && r.json.stale.includes('e02_1.2/es') && !fs.existsSync(rules.lockFile(C)), r.stdout);

  // Two gates of one real episode at once, its two languages, on the copy (a partial run, so that no film is drawn):
  // the page bundle is some megabytes, and before the episode's lock one gate read it while the other was writing it.
  const truth = { en: await rules.inputHash(C, 'e13_3.2', 'en'), es: await rules.inputHash(C, 'e13_3.2', 'es') };
  const wrong = [];
  for (let i = 0; i < 4; i++) {
    const both = await Promise.all(['en', 'es'].map(lang => toolAsync(GATE, ['e13_3.2', '--only=clock', '--lang=' + lang, '--project=' + copyFile])));
    for (const [k, lang] of ['en', 'es'].entries()) {
      const hash = fileOf(both[k]).input_hash;
      if (both[k].code !== 0 || !both[k].oneLine || hash !== truth[lang]) {
        wrong.push('run ' + i + ' ' + lang + ': exit ' + both[k].code + ', hash ' + hash + ', the film is ' + truth[lang]);
      }
    }
  }
  // a window on a real film: page_legible samples moments, so it is run over the window only and says so
  { const wr = await toolAsync(GATE, ['e13_3.2', '--only=page_legible', '--window=60,64', '--lang=en', '--project=' + copyFile]), wg = fileOf(wr);
    check('--window on a real film: page_legible looked at 60 to 64 s only (its detail says so), windowed_checks names it, the result is partial and no gate', wr && wr.json && wr.json.partial === true && wr.json.pass === false && JSON.stringify(wr.json.windowed) === '[60,64]' && wg && JSON.stringify(wg.windowed_checks) === '["page_legible"]' && wg.whole_film_checks.length === 0 && /ONLY 60 to 64 s/.test(wg.checks[0].detail), wr && wr.stdout);
    const wr2 = await toolAsync(GATE, ['e13_3.2', '--only=page_legible', '--window=0,10', '--lang=en', '--project=' + copyFile]), wg2 = fileOf(wr2);
    check('--window on a real film: a window inside the check\'s own stretch narrows it (the standard\'s from and to are kept as the bounds)', wr2.json && wr2.json.partial === true && wg2.checks[0] && /ONLY 0 to 10 s/.test(wg2.checks[0].detail), wr2.stdout); }
  check('copy: e13_3.2 gated in English and Spanish at the same moment, 4 times: every result carries the film\'s own hash', wrong.length === 0, wrong);

  check('the real standard was not touched by the stale cases, and no lock was made or removed beside it', rules.standardHash(P) === realHash && fs.existsSync(rules.lockFile(P)) === realLock, [realHash, rules.standardHash(P)]);
  const seriesAfter = films.map(([ep]) => listing(P.ep(ep)));
  check('the series was only read: the sources of both films have the same files, sizes and times as before', JSON.stringify(seriesAfter) === JSON.stringify(seriesBefore) && seriesBefore.every(l => l.length > 5), seriesBefore.map(l => l.length));
  ok = await rules.gateOk(P, 'e13_3.2', 'en');
  ok2 = await rules.gateOk(P, 'e02_1.2', 'es');
  check('the two real gate results still count in the real project', ok.ok && ok2.ok, [ok.why, ok2.why]);
}

// ---------------------------------------------------------------------------------------------------------------------
// The files themselves
// ---------------------------------------------------------------------------------------------------------------------
function partFiles() {
  console.log('\n--- the files');
  const mine = [
    'tools/gate.cjs', 'tools/standard.cjs', 'checks/_generic.cjs', 'checks/page_loads.cjs', 'checks/clock.cjs', 'checks/text_used.cjs',
    'checks/type_floor.cjs', 'checks/type_overlap.cjs', 'checks/no_dashes.cjs', 'checks/frames_ok.py', 'checks/_look.cjs', 'checks/no_typed_look.cjs', 'standard.example.json',
    'templates/project/standard.json', 'templates/project/project.json',
    'proof/ania.standard.json', 'proof/rules/gate_test.cjs',
  ];
  const dashed = mine.filter(f => DASHES.test(fs.readFileSync(path.join(ENGINE, f), 'utf8')));
  check('no em dash or en dash in any of the files of this part', dashed.length === 0, dashed);
  for (const name of ['standard.example.json', 'proof/ania.standard.json']) {
    const s = lib.readJSON(path.join(ENGINE, name));
    const on = Object.keys(s.checks).filter(id => s.checks[id].on);
    const exist = on.every(id => fs.existsSync(path.join(ENGINE, 'checks', id + '.cjs')) || fs.existsSync(path.join(ENGINE, 'checks', id + '.py')));
    if (name === 'standard.example.json') {
      const more = ['no_typed_look', 'plan_coverage', 'plan_layout', 'cue_bound'];
      const template = lib.readJSON(path.join(ENGINE, 'templates', 'project', 'standard.json'));
      check('standard.example.json and the template\'s standard both turn on no_typed_look and the three plan checks, and leave the type floor to the theme', more.every(id => on.includes(id) && template.checks[id] && template.checks[id].on)
        && !('min_px' in s.checks.type_floor.params) && !('min_px' in template.checks.type_floor.params), on);
    }
    check(name + ': a bar in words, every generic check on, each with a file in checks/, and the review block', Array.isArray(s.bar) && s.bar.length >= 5 && GENERIC.every(id => on.includes(id)) && exist && s.review && s.review.tile_px === 400 && s.review.sheets_max === 6, on);
  }
}

(async () => {
  partFiles();
  await partMini();
  await partDistrust();
  await partOutcomes();
  if (!MINI_ONLY) {
    await partReal();
  }
  console.log('\n' + passed + ' passed, ' + failures.length + ' failed' + (MINI_ONLY ? ' (the two real episodes were left out: --mini-only)' : ''));
  if (failures.length) {
    console.log('FAILED:\n  ' + failures.join('\n  '));
  }
  process.exit(failures.length ? 1 : 0);
})().catch(e => {
  console.error('TEST CRASHED', e);
  process.exit(1);
});
