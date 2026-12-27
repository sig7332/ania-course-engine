// The gate (RULES.md, rule 3): the automatic checks that run on a film before any model looks at it.
//
//   node tools/gate.cjs <ep> [--lang=<language>] [--only=id,id] [--project=<project.json>] [--work=<folder>]
//                            [--window=a,b] [--pr=0.25] [--timeout=900] [--wait=900]
//     -> {"pass":true,"failed":[],"file":"<work>/<ep>/<lang>/gate.json"}
//        exit 0: passed, 1: failed, 2: refused by a rule, 3: another gate of this episode is still running
//
// THE LANGUAGE is --lang, else the project's main one (project.json "main_lang"), else en: as tools/pipeline.cjs takes it.
//
// THREE OUTCOMES, and a caller must tell the second from the third:
//   passed       exit 0  {"pass":true,"failed":[],"file"}
//   the film failed   exit 1  {"pass":false,"failed":["<id>", ...],"file"}: checks that ran and found faults in the film
//   a tool error exit 1  {"pass":false,"failed":[...],"errors":["<id>", ...],"error":"<what could not run>","file"}
//                a check that crashed, ran out of time, printed no result, answered no verdict ("pass" that is true or
//                false), or is named by the standard and does not exist. That is not a verdict on the film: nothing in the film needs fixing for it, the check or its
//                params do. The exit code stays 1, as RULES.md gives every tool error (exit 1 with "error"); the field
//                "error" is what marks it, "errors" names the checks, and "failed" keeps only the checks that judged
//                the film and failed it (both lists can be filled in one run). In gate.json the run has "errors" and
//                each such check carries "error": true beside "pass": false. It never counts as a pass.
//   (exit 1 with {"error"} and no "pass" is the gate itself refusing its command line or failing before any check ran.)
//
// DRAFT AND FULL: there is no --mode. The driver (tools/pipeline.cjs) runs this same command twice, as its stages
// gate_draft (before anything dear) and gate_full (with the captured frames there), and tells them apart by what the
// run found: frames_ok passes with "no frames yet" when there are none, and the driver's check of a full gate's report
// refuses one whose frames_ok says so. A draft over the raster picture alone is a matter of the standard's params
// (checks/_series/standard.cjs, DRAFT).
//
// Which checks run, in which order and with which thresholds comes from the project's standard.json ("checks": every id that
// is "on", with its "params"). Each check is a module in engine/checks/:
//   <id>.cjs   module.exports = { id, about, needs, async run(ctx) }  returning { pass, count, detail, findings }
//              ctx = { P, ep, lang, params, page(), shared, dir, src }
//                page()   the film's page, opened once per run and handed to every check that asks (a Playwright page with
//                         window.__seek, __shots, __time ...; page.__errs holds the page's error messages, page.__loadErrs
//                         the ones from the gate's own load, page.__facts its shots, holds, think pauses, the holds its
//                         shots declare and its length)
//                shared   an object the checks of one run share (a pass over the film made once, used by several)
//                dir      <work>/<ep>/<lang>, where a check may write a report; src: the film's own folder for the language
//              needs (optional) = { pr: 1, plates: true }: the page is opened at the largest pixel ratio any check of the run
//              asks for (0.25 when none does: the type layer is laid out in full size whatever the picture's size) and with
//              the path-traced plates only when a check asks for them
//   <id>.py    run as: python -I -X utf8 checks/<id>.py <ep> --lang=<lang> --project=<file> --ctx=<file>
//              The ctx file holds { id, ep, lang, params, project, work, dir, src, facts } (facts: the page's shots,
//              breaths, think pauses and declared holds when the page is open in this run, else null). A Python check
//              that needs them says so with a line "# gate: needs facts" among its first lines: the gate then opens
//              the page for it when no earlier check did (if the page cannot be opened, facts is null and facts_error
//              says why). It prints the same object as its last line.
//              facts = { shots, holds, thinks, declared, total, fps }
//                declared   the holds the film's shots declare (page/devices.js: shot() returning hold or holds; the
//                           page lists them in window.__devices().shots[].holds), as [[from, to, "<shot id>"], ...] in
//                           seconds on the FILM's clock: stretches where the world stands still on purpose
// A file in checks/ whose name starts with an underscore is a helper, not a check.
//
// gate.json: { ep, lang, pass, at, input_hash, standard_hash, checks: [{ id, pass, count, detail, findings (20 at most), findings_total, findings_file (when there are more than 20: the file with all of them) }] }.
// facts.json, beside it: { ep, lang, at, input_hash, shots, holds, thinks, declared, total, fps }, the page's facts as the
// checks got them, written by every run that had the page open (a partial one too). It counts for the film whose
// input_hash it carries: a tool that runs without a page reads the declared holds and the think pauses there.
// Findings are never printed on stdout: they are in the file. A short table goes to stderr. Whatever a check prints goes to
// stderr too, so stdout is always the one line.
//
// --only=id,id runs some checks, for work on one fault. Its result is PARTIAL and never counts as a pass. It is written to
// gate.partial.json beside gate.json (the line's "file" names it), with "partial": true and "pass": false whatever the
// checks said; "checks_pass" says whether the checks that ran passed, and the exit code is 0 when they did. gate.json is
// left alone: a partial run can neither make a pass nor undo the result of the last whole run, which still counts for as
// long as the film and the standard are the ones it was made from. A whole run removes gate.partial.json.
//
// --window=a,b (film seconds) looks at that stretch only: a check that samples the film moment by moment (its params have
// "from" and "to": count_covered, labels_blank, page_legible, overtext, ...) is run over the stretch, laid inside its own
// from and to, so it reports findings inside it and none outside. A check that cannot be windowed (a whole-film one such as
// no_dashes, clock or spoken_coverage) still judges the whole film: its id is in the result's "whole_film_checks", the ones
// that were windowed in "windowed_checks". Every check gets ctx.window = [a, b] (a Python check, "window" in its ctx file).
// A windowed result is PARTIAL like --only: written to gate.partial.json with "windowed": [a, b], "partial": true and
// "pass": false, never the film's gate, and gate.json is left alone. The stretch of a check that does not meet the window
// is passed over with nothing found.
//
// What the gate does not trust:
//   names      <ep> and --lang must be the exact names of the film's folders (no path, no other case): what is written goes
//              to <work>/<ep>/<lang> and nowhere else
//   options    an option it does not know, an option without its value ("--lang es") or a second episode is an error, not
//              something to leave out in silence
//   time       a check that takes longer than --timeout seconds is stopped and fails (the page is closed with it)
//   two gates  of one episode at once (its two languages, say) would build the same page.bundle.js at the same moment and
//              one would read the other's half-written file. The second waits for the first (<work>/<ep>/gate.lock, at
//              most --wait seconds, then exit 3 with {"running":true}). A lock left by a process that died is taken over.
//   a crash    gate.json is written whole or not at all (a temporary file, then a rename)
//
// Rule 6 holds here too: until the standard is frozen, only the pilot the project names (project.json "pilot") can be gated.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const lib = require('./lib.cjs');
const rules = require('./rules.cjs');

const CHECKS = path.join(lib.ENGINE, 'checks');
const MAX_FINDINGS = 20;
const DEFAULT_PR = 0.25;
const DEFAULT_TIMEOUT_S = 900;
const DEFAULT_WAIT_S = 900;
const LOCK_STALE_S = 3600;
const USAGE = 'usage: node tools/gate.cjs <ep> [--lang=<language, default: the project\'s main_lang, else en>] [--only=id,id] [--window=a,b] [--project=<project.json>] [--work=<folder>] [--pr=0.25] [--timeout=900] [--wait=900]';

const oneLine = (text, max = 300) => {
  const line = String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim();
  return line.length > max ? line.slice(0, max - 3) + '...' : line;
};
const firstLine = e => String(e && e.message || e).split('\n')[0];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------------------------------------------------
// Shared with tools/standard.cjs
// ---------------------------------------------------------------------------------------------------------------------

// The command line, read strictly. `known` names every option the tool takes. All of them need a value (--name=value).
function readArgs(known, usage) {
  const { pos, opt } = lib.args();
  for (const name of Object.keys(opt)) {
    if (!known.includes(name)) {
      throw new Error('unknown option --' + oneLine(name, 40) + '. ' + usage);
    }
    if (opt[name] === true || String(opt[name]).trim() === '') {
      throw new Error('--' + name + ' needs a value, written --' + name + '=<value>. ' + usage);
    }
    opt[name] = String(opt[name]);
  }
  return { pos, opt };
}

// Is `name` exactly the name of something in `dir`, as the disk spells it? Not a path, not another case, no trailing dot:
// Windows would open the folder for all of those, and what the gate writes would land beside the work folder or under a
// second name.
function isEntry(dir, name) {
  if (typeof name !== 'string' || name === '' || name === '.' || name === '..' || /[\\/:]/.test(name)) {
    return false;
  }
  try {
    return fs.readdirSync(dir).includes(name);
  } catch (e) {
    return false;
  }
}

// The language a tool works in when --lang is not given: the project's main one (project.json "main_lang"), else en.
// tools/pipeline.cjs takes it the same way, so a film is gated, fingerprinted and briefed in the language it is built in.
function mainLang(P) {
  const main = P && P.cfg ? P.cfg.main_lang : undefined;
  return typeof main === 'string' && main.trim() ? main.trim() : 'en';
}

// The episode, checked: its exact name, with an episode.js in it.
function knownEpisode(P, ep) {
  if (!isEntry(P.episodes, ep) || !fs.existsSync(path.join(P.ep(ep), 'episode.js'))) {
    throw new Error('no such episode: ' + oneLine(ep, 80) + ' (in ' + P.episodes + ')');
  }
  return ep;
}

// The languages an episode has: the folders of its sources that hold a script.
function languages(P, ep) {
  const dir = P.ep(ep);
  return fs.readdirSync(dir).filter(name => {
    const inside = path.join(dir, name);
    return fs.statSync(inside).isDirectory() && fs.existsSync(path.join(inside, 'script.json'));
  }).sort();
}

// Writes a file whole or not at all: a reader never finds half of it, and a crash leaves the old one.
function writeWhole(file, text) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, text);
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      // Windows refuses the rename while another program has the old file open: try a few times
      if (attempt >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

function lockHolder(file) {
  try {
    const holder = JSON.parse(fs.readFileSync(file, 'utf8'));
    return holder && Number.isInteger(holder.pid) ? holder : null;
  } catch (e) {
    return null;
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// One program at a time builds and reads an episode's page bundle: <work>/<ep>/gate.lock, held from before the bundle is
// built until the result is written. Returns { held: true, release() } or, when another live process still holds it after
// `waitSeconds`, { held: false, holder }. A lock whose process is gone, or that is older than an hour, is taken over.
async function episodeLock(P, ep, waitSeconds) {
  const file = P.out(ep, 'gate.lock');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const until = Date.now() + waitSeconds * 1000;
  for (;;) {
    try {
      fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: rules.stamp() }) + '\n', { flag: 'wx' });
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') {
        throw e;
      }
    }
    const holder = lockHolder(file);
    let age;
    try {
      age = (Date.now() - fs.statSync(file).mtimeMs) / 1000;
    } catch (e) {
      continue;   // it went away while we looked: try again
    }
    // a lock that cannot be read is one being written this instant, or one a crash left: give it five seconds
    const left = holder ? !alive(holder.pid) : age > 5;
    if (left || age > LOCK_STALE_S) {
      const now = lockHolder(file);
      if ((now && holder && now.pid === holder.pid) || (!now && !holder)) {
        fs.rmSync(file, { force: true });
      }
      continue;
    }
    if (Date.now() >= until) {
      return { held: false, holder };
    }
    await sleep(250);
  }
  let released = false;
  const release = () => {
    if (released) {
      return;
    }
    released = true;
    const holder = lockHolder(file);
    if (holder && holder.pid === process.pid) {
      fs.rmSync(file, { force: true });
    }
  };
  process.once('exit', release);
  return { held: true, release };
}

// ---------------------------------------------------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------------------------------------------------

// Every check there is: { id: { kind: 'cjs' | 'py', file } }.
function available() {
  const found = Object.create(null);
  if (!fs.existsSync(CHECKS)) {
    return found;
  }
  for (const name of fs.readdirSync(CHECKS).sort()) {
    const m = name.match(/^([^_].*)\.(cjs|py)$/);
    if (m && !found[m[1]]) {
      found[m[1]] = { kind: m[2], file: path.join(CHECKS, name) };
    }
  }
  return found;
}

// The whole list of findings of a check, kept beside the 20 that gate.json carries: the check's object -> its findings, each
// one line but not cut short. main() writes the lists that are longer than MAX_FINDINGS to <work>/<ep>/<lang>/gate.findings.<id>.json.
const FULL = new WeakMap();

// What a check returned, in the shape gate.json keeps. findings: the first MAX_FINDINGS; findings_total: how many the check found, the
// longer of its list and its "count" (a check that keeps only its first 20 findings itself, as the generic ones do, still says its
// count); findings_file, only when the check handed over more than MAX_FINDINGS: the file with all of them (main() writes it).
function tidy(id, r, seconds) {
  const got = r && typeof r === 'object' ? r : {};
  const list = Array.isArray(got.findings) ? got.findings : [];
  const findings = list.slice(0, MAX_FINDINGS).map(f => oneLine(f && typeof f === 'object' ? JSON.stringify(f) : f));
  const count = Number.isFinite(got.count) ? got.count : list.length;
  const out = { id, pass: got.pass === true, count, detail: oneLine(got.detail), findings, findings_total: Math.max(list.length, Number.isFinite(got.count) && got.count > 0 ? got.count : 0), seconds: Math.round(seconds * 10) / 10 };
  if (list.length > MAX_FINDINGS) {
    FULL.set(out, list.map(f => String(f && typeof f === 'object' ? JSON.stringify(f) : f)));
  }
  return out;
}

// A check that could not run: a tool error, not a verdict on the film ("error": true marks it in gate.json).
function broken(id, why, seconds = 0) {
  return { ...tidy(id, { pass: false, count: 1, detail: 'the check could not run: ' + oneLine(why, 200), findings: [why] }, seconds), error: true };
}

// What a check answered. A check that returned nothing, or no "pass" that is true or false, gave no verdict: it did not
// judge the film, so that is a tool error too and never a failed film.
function answered(id, got, seconds = 0) {
  if (!got || typeof got !== 'object' || typeof got.pass !== 'boolean') {
    return broken(id, 'it gave no verdict (a check answers { pass: true or false, count, detail, findings })', seconds);
  }
  return tidy(id, got, seconds);
}

// The film itself does not build: that is the film's fault, and a failure like any other.
function unbuilt(why) {
  return tidy('build', { pass: false, count: 1, detail: 'the film does not build: ' + oneLine(why, 200), findings: ['the film does not build: ' + why] }, 0);
}

// Does a Python check ask for the page's facts? It says so with a line "# gate: needs facts" among its first lines.
function pythonNeedsFacts(file) {
  try {
    return /^[ \t]*#[ \t]*gate:[ \t]*needs[ \t]+facts\b/m.test(fs.readFileSync(file, 'utf8').slice(0, 8000));
  } catch (e) {
    return false;
  }
}

// Runs in the page: what the film is made of, for the checks. `declared` are the holds the film's shots declare
// (window.__devices().shots[].holds, each { from, seconds } on its shot's own clock, which is the world's), put on the
// FILM's clock: every breath of the voice before a moment (window.__holds) adds its frames. A hold's start is taken
// before a breath that begins with it and its end after one that ends it, so the stretch is never cut short. A moment
// inside a flowing breath (the world runs on, slowed, across a window of Dw world frames drawn in Df film frames) is
// placed as the page's own clock places it (page/engine.js toFilm: the inverse of its flowW), not at the window's edge:
// the stretch is neither cut short nor made longer than the hold is on screen.
function pageFacts() {
  const breaths = window.__holds || [];
  const fps = (window.__time && window.__time.fps) || 30;
  const flowW = (b, x) => b.wa + b.Df * (x - b.k / 2 * (x - Math.sin(2 * Math.PI * x) / (2 * Math.PI)));
  const toFilm = (tw, end) => {
    const frame = tw * 30;
    let added = 0;
    for (const b of breaths) {
      if (b.flow) {
        if (frame <= b.wa + 1e-9) {
          break;
        }
        if (frame < b.wa + b.Dw) {
          if (!(b.Df > 0) || !Number.isFinite(b.k)) {
            // a flowing breath the page did not describe: the widest reading, so the stretch is not cut short
            return (frame + added + (end ? b.P : 0)) / 30;
          }
          let x0 = 0;
          let x1 = 1;
          for (let n = 0; n < 40; n++) {
            const m = (x0 + x1) / 2;
            if (flowW(b, m) < frame) {
              x0 = m;
            } else {
              x1 = m;
            }
          }
          return (b.wa + added + (end ? x1 : x0) * b.Df) / 30;
        }
        added += b.P;
        continue;
      }
      if (end ? frame < b.h - 1e-6 : frame <= b.h + 1e-6) {
        break;
      }
      added += b.P;
    }
    return (frame + added) / 30;
  };
  const declared = [];
  let devices = null;
  try {
    devices = typeof window.__devices === 'function' ? window.__devices() : null;
  } catch (e) {
    devices = null;
  }
  for (const shot of (devices && Array.isArray(devices.shots) ? devices.shots : [])) {
    for (const h of Array.isArray(shot.holds) ? shot.holds : []) {
      if (Number.isFinite(shot.t0) && Number.isFinite(h.from) && h.seconds > 0) {
        const from = toFilm(shot.t0 + h.from, false);
        const to = toFilm(shot.t0 + h.from + h.seconds, true);
        declared.push([Math.round(from * 1000) / 1000, Math.round(to * 1000) / 1000, String(shot.id)]);
      }
    }
  }
  return {
    shots: window.__shots || [],
    holds: breaths,
    thinks: window.__thinks || [],
    declared,
    total: window.__time ? window.__time.total : 0,
    fps,
  };
}

// A promise that loses to the clock: after `seconds` it rejects with an error marked `late`.
function withLimit(promise, seconds, what) {
  let timer;
  const late = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const e = new Error(what + ' took more than ' + seconds + ' s and was stopped');
      e.late = true;
      reject(e);
    }, seconds * 1000);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// Opens the film's page and waits until it is ready. Like lib.open, and it also keeps the address of every file the page
// asked for and did not get. The browser's own request for /favicon.ico is not the film's and is left out.
async function openPage(browser, port, query, limitSeconds) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const errs = [];
  page.on('pageerror', e => errs.push(oneLine(e.message, 400)));
  page.on('console', m => {
    if (m.type() !== 'error') {
      return;
    }
    const from = (m.location() && m.location().url) || '';
    if (/\/favicon\.ico$/.test(from)) {
      return;
    }
    let where = '';
    try {
      where = from ? ' (' + decodeURIComponent(new URL(from).pathname) + ')' : '';
    } catch (e) {
      where = '';
    }
    errs.push(oneLine(m.text() + where));
  });
  const q = Object.entries(query).filter(([, v]) => v !== undefined).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  await page.goto('http://127.0.0.1:' + port + '/?' + q);
  // the options are the THIRD argument: given as the second they are taken for the page function's argument, and the wait
  // falls back to Playwright's 30 s, which a large film on a slow computer does not meet
  await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: limitSeconds * 1000 });
  const failed = await page.evaluate(() => window.__error);
  if (failed) {
    throw new Error('page: ' + oneLine(failed, 400) + (errs.length ? ' | ' + errs.join(' | ') : ''));
  }
  page.__errs = errs;
  page.__loadErrs = errs.slice();
  page.__facts = await page.evaluate(pageFacts);
  return page;
}

// Runs a Python check and returns what it printed as its last line. It is stopped after `limitSeconds`.
function runPython(file, argv, cwd, limitSeconds) {
  return new Promise(resolve => {
    const python = lib.machine().python;
    const child = spawn(python, ['-I', '-X', 'utf8', file, ...argv], { cwd, windowsHide: true });
    let out = '';
    let err = '';
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      child.kill();
    }, limitSeconds * 1000);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err = (err + d).slice(-4000); });
    child.on('error', e => {
      clearTimeout(timer);
      resolve({ error: 'could not start ' + python + ': ' + e.message });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (late) {
        resolve({ error: 'the check took more than ' + limitSeconds + ' s and was stopped' });
        return;
      }
      if (signal || code !== 0) {
        const tail = err.trim().split(/\r?\n/).slice(-3).join(' | ');
        resolve({ error: (signal ? 'signal ' + signal : 'exit ' + code) + (out.trim() ? '' : ', no result line') + (tail ? ': ' + tail : '') });
        return;
      }
      const lines = out.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const last = lines[lines.length - 1] || '';
      try {
        const got = JSON.parse(last);
        if (got && typeof got === 'object' && typeof got.pass === 'boolean') {
          resolve({ result: got });
          return;
        }
      } catch (e) {
        // not a result: reported below
      }
      const tail = err.trim().split(/\r?\n/).slice(-3).join(' | ');
      resolve({ error: 'exit ' + code + ', no result line' + (tail ? ': ' + tail : '') });
    });
  });
}

// A number given as an option, inside its limits; the default when the option is not given.
function numberOption(opt, name, fallback, least, most) {
  if (opt[name] === undefined) {
    return fallback;
  }
  const n = Number(opt[name]);
  if (!Number.isFinite(n) || n < least || n > most) {
    throw new Error('--' + name + '=' + oneLine(opt[name], 40) + ' is not a number from ' + least + ' to ' + most + '. ' + USAGE);
  }
  return n;
}

async function main() {
  const { pos, opt } = readArgs(['project', 'work', 'lang', 'only', 'window', 'pr', 'timeout', 'wait'], USAGE);
  if (pos.length !== 1) {
    throw new Error((pos.length ? 'one episode at a time, and every option written --name=value (got: ' + oneLine(pos.join(' '), 80) + '). ' : '') + USAGE);
  }
  const basePr = numberOption(opt, 'pr', DEFAULT_PR, 0.05, 4);
  const limit = numberOption(opt, 'timeout', DEFAULT_TIMEOUT_S, 1, 86400);
  const wait = numberOption(opt, 'wait', DEFAULT_WAIT_S, 0, 86400);
  const P = lib.project(opt);
  const ep = knownEpisode(P, pos[0]);
  const lang = opt.lang === undefined ? mainLang(P) : opt.lang;
  const src = path.join(P.ep(ep), lang);
  if (!isEntry(P.ep(ep), lang) || !fs.statSync(src).isDirectory()) {
    throw new Error('episode ' + ep + ' has no language ' + oneLine(lang, 40) + ' (it has: ' + (languages(P, ep).join(', ') || 'none') + ')'
      + (opt.lang === undefined ? '. Name it with --lang=<language>, or give the project its main one: project.json "main_lang"' : ''));
  }

  const started = Date.now();
  const dir = path.dirname(rules.gateFile(P, ep, lang));
  const partialFile = path.join(dir, 'gate.partial.json');
  const file = opt.only !== undefined || opt.window !== undefined ? partialFile : rules.gateFile(P, ep, lang);
  // asked before the lock as well: a refused gate leaves nothing behind, not even the lock's folder. runGate asks again under the
  // lock, on the standard it goes by, and is the one that says why a standard cannot be read
  try {
    rules.requireStandard(P, [ep]);
  } catch (e) {
    if (e instanceof rules.Refused) throw e;
  }
  const lock = await episodeLock(P, ep, wait);
  if (!lock.held) {
    const who = lock.holder ? ' (process ' + lock.holder.pid + ', since ' + lock.holder.at + ')' : '';
    process.stderr.write('gate ' + ep + ' ' + lang + ': another gate of this episode is still running' + who + '\n');
    rules.out1({ running: true, why: 'another gate of ' + ep + ' is still running' + who + ': wait for it and run this again', file }, 3);
    return;
  }
  try {
    await runGate({ P, ep, lang, src, opt, basePr, limit, started, dir, partialFile, file });
  } finally {
    lock.release();
  }
}

async function runGate({ P, ep, lang, src, opt, basePr, limit, started, dir, partialFile, file }) {
  // the standard and its lock, read with care: a file a crash cut short gets a message that names it
  let standard, hash;
  try {
    ({ standard, hash } = rules.standardSnapshot(P));
  } catch (e) {
    throw new Error('the standard cannot be read (' + rules.standardFile(P) + '): ' + firstLine(e));
  }
  try {
    rules.lock(P);
  } catch (e) {
    throw new Error('the standard\'s lock cannot be read (' + rules.lockFile(P) + '): ' + firstLine(e) + '. Remove it with standard.cjs reopen --reason="...", then freeze again');
  }
  rules.requireStandard(P, [ep], hash);
  if (!standard.checks || typeof standard.checks !== 'object' || Array.isArray(standard.checks)) {
    throw new Error('the standard\'s "checks" is not an object of { "<id>": { "on": true, "params": {} } } (' + rules.standardFile(P) + ')');
  }
  const have = available();

  // which checks run
  const on = Object.keys(standard.checks).filter(id => standard.checks[id] && standard.checks[id].on);
  if (!on.length) {
    rules.refuse('the standard turns no check on (' + rules.standardFile(P) + '): a gate without checks proves nothing');
  }
  let ids = on;
  let partial = false;
  if (opt.only !== undefined) {
    ids = [...new Set(opt.only.split(',').map(s => s.trim()).filter(Boolean))];
    if (!ids.length) {
      throw new Error('--only names no check. ' + USAGE);
    }
    const unknown = ids.filter(id => !have[id]);
    if (unknown.length) {
      throw new Error('no such check: ' + oneLine(unknown.join(', '), 120) + ' (checks: ' + Object.keys(have).join(', ') + ')');
    }
    partial = true;
  }

  // --window=a,b: film seconds, a stretch of the film, never the film's own gate
  let win = null;
  if (opt.window !== undefined) {
    const m = typeof opt.window === 'string' ? opt.window.split(',') : [];
    const a = m.length === 2 && m[0].trim() !== '' ? Number(m[0]) : NaN, b = m.length === 2 && m[1].trim() !== '' ? Number(m[1]) : NaN;
    if (!(Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b > a)) {
      throw new Error('--window=<from>,<to> in film seconds, with 0 <= from < to (got ' + oneLine(String(opt.window), 40) + '). ' + USAGE);
    }
    win = [a, b];
    partial = true;
  }

  fs.mkdirSync(dir, { recursive: true });
  const result = { ep, lang, pass: false, at: rules.stamp(), input_hash: null, standard_hash: hash, checks: [] };
  if (partial) {
    result.partial = true;
    if (opt.only !== undefined) {
      result.only = ids;
    }
  }
  const windowedIds = [];
  const wholeFilmIds = [];
  if (win) {
    result.windowed = win;
  }

  // one page per run, opened when the first check asks for it
  const session = { page: null, error: null, browser: null, server: null };
  let pr = basePr;
  let plates = false;
  async function page() {
    if (session.page) {
      return session.page;
    }
    if (session.error) {
      throw session.error;
    }
    try {
      session.server = await lib.serve(P, ep, 0, { lang });      // the language's own bundle, which inputHash has just built
      session.browser = await lib.chrome({ steady: !P.legacy.length });      // as the capture draws (lib.cjs chrome)
      session.page = await openPage(session.browser, session.server.address().port, { pr, lang, plates: plates ? undefined : 0 }, limit);
    } catch (e) {
      session.error = session.error || e;
      throw session.error;
    }
    return session.page;
  }
  async function closeSession(why) {
    const { browser, server } = session;
    session.page = null;
    session.browser = null;
    session.server = null;
    if (why) {
      session.error = new Error('the page was closed: ' + why);
    }
    if (browser) {
      await withLimit(browser.close(), 20, 'closing the browser').catch(() => {});
    }
    if (server) {
      if (server.closeAllConnections) {
        server.closeAllConnections();
      }
      server.close();
    }
  }

  // Nothing but the result line may reach stdout: what a check prints there goes to stderr while the checks run.
  const stdoutWrite = process.stdout.write;
  const consoleLog = console.log;
  const consoleInfo = console.info;
  process.stdout.write = (...args) => process.stderr.write(...args);
  console.log = (...args) => console.error(...args);
  console.info = (...args) => console.error(...args);

  try {
    // What the film is made from. This builds the page's bundle, so a film that does not build fails here.
    let built = true;
    try {
      result.input_hash = await rules.inputHash(P, ep, lang, hash);
    } catch (e) {
      built = false;
      result.checks.push(unbuilt(firstLine(e)));
    }

    // the modules, and the page they ask for
    const modules = {};
    for (const id of ids) {
      if (!have[id] || have[id].kind !== 'cjs') {
        continue;
      }
      try {
        modules[id] = require(have[id].file);
        const needs = modules[id].needs || {};
        if (Number(needs.pr) > pr) {
          pr = Number(needs.pr);
        }
        plates = plates || !!needs.plates;
      } catch (e) {
        modules[id] = { broken: firstLine(e) };
      }
    }

    const shared = {};
    for (const id of built ? ids : []) {
      const t0 = Date.now();
      const took = () => (Date.now() - t0) / 1000;
      const entry = standard.checks[id];
      let params = entry && entry.params && typeof entry.params === 'object' && !Array.isArray(entry.params) ? entry.params : {};
      if (win) {
        // a check that samples moments has "from" and "to" among its params: it is run over the window, inside its own stretch
        const D = modules[id] && modules[id].DEFAULTS;
        if (D && 'from' in D && 'to' in D) {
          const own = [Number.isFinite(+params.from) ? +params.from : 0, params.to === null || params.to === undefined || !Number.isFinite(+params.to) ? Infinity : +params.to];
          const from = Math.max(win[0], own[0]), to = Math.min(win[1], own[1]);
          if (!(to > from)) {
            windowedIds.push(id);
            result.checks.push(answered(id, { pass: true, count: 0, detail: 'its own stretch (' + own[0] + ' to ' + own[1] + ' s) does not meet the window ' + win[0] + ' to ' + win[1] + ' s: nothing looked at', findings: [] }, 0));
            continue;
          }
          params = { ...params, from, to };
          windowedIds.push(id);
        } else {
          wholeFilmIds.push(id);
        }
      }
      if (!have[id]) {
        result.checks.push(broken(id, 'no such check: checks/' + id + '.cjs or checks/' + id + '.py'));
        continue;
      }
      if (have[id].kind === 'py') {
        const ctxFile = path.join(dir, 'gate.ctx.json');
        // the page's facts: the page some earlier check opened, or opened now for a check that says it needs them
        let factsError = null;
        if (!session.page && pythonNeedsFacts(have[id].file)) {
          try {
            await withLimit(page(), limit, 'opening the page');
          } catch (e) {
            factsError = firstLine(e);
            if (e && e.late) {
              await closeSession('the page did not open in ' + limit + ' s');
            }
          }
        }
        const facts = session.page ? session.page.__facts : null;
        writeWhole(ctxFile, JSON.stringify({ id, ep, lang, params, ...(win ? { window: win } : {}), project: P.file, work: P.work, dir, src, facts, ...(factsError ? { facts_error: factsError } : {}) }));
        const argv = [ep, '--lang=' + lang, '--project=' + (P.file || P.root), '--work=' + P.work, '--ctx=' + ctxFile];
        const got = await runPython(have[id].file, argv, lib.ENGINE, limit);
        fs.rmSync(ctxFile, { force: true });
        result.checks.push(got.error ? broken(id, got.error, took()) : answered(id, got.result, took()));
        continue;
      }
      const mod = modules[id];
      if (!mod || mod.broken || typeof mod.run !== 'function') {
        result.checks.push(broken(id, mod && mod.broken ? mod.broken : 'checks/' + id + '.cjs exports no run(ctx)'));
        continue;
      }
      try {
        const run = Promise.resolve().then(() => mod.run({ P, ep, lang, params, ...(win ? { window: win } : {}), page, shared, dir, src, standard }));
        const got = await withLimit(run, limit, 'the check');
        result.checks.push(answered(id, got, took()));
      } catch (e) {
        result.checks.push(broken(id, firstLine(e), took()));
        if (e && e.late) {
          // the page may be stuck in what the check asked of it: no later check can trust it
          await closeSession('the check ' + id + ' ran out of time (' + limit + ' s)');
        }
      }
    }
    // what the page said of the film, kept for the tools that run without a page (tools/check.py's own "held still" test,
    // a person): <work>/<ep>/<lang>/facts.json, with the hash of the film it was read from
    if (session.page && session.page.__facts) {
      writeWhole(path.join(dir, 'facts.json'), JSON.stringify({ ep, lang, at: result.at, input_hash: result.input_hash, ...session.page.__facts }, null, 1) + '\n');
    }
  } finally {
    await closeSession();
    process.stdout.write = stdoutWrite;
    console.log = consoleLog;
    console.info = consoleInfo;
  }

  // three outcomes: every check passed; checks that judged the film failed it; checks could not run (a tool error)
  const failed = result.checks.filter(c => !c.pass && !c.error).map(c => c.id);
  const errors = result.checks.filter(c => c.error).map(c => c.id);
  const checksPass = failed.length === 0 && errors.length === 0 && result.checks.length > 0;
  result.seconds = Math.round((Date.now() - started) / 100) / 10;
  if (errors.length) {
    result.errors = errors;
  }
  if (partial) {
    result.pass = false;
    result.checks_pass = checksPass;
    result.detail = (opt.only !== undefined ? 'partial run (--only=' + ids.join(',') + '): ' + result.checks.length + ' of the ' + on.length + ' checks the standard turns on were asked for. ' : '')
      + (win ? 'windowed run (--window=' + win.join(',') + ', film seconds): ' + windowedIds.length + ' checks looked at the window only, ' + wholeFilmIds.length + ' cannot be windowed and judged the whole film (' + wholeFilmIds.join(', ') + '). ' : '')
      + 'A partial result never counts as a pass: run the gate without --only and --window.';
    if (win) {
      result.windowed_checks = windowedIds;
      result.whole_film_checks = wholeFilmIds;
    }
  } else {
    result.pass = checksPass;
  }
  // a check that found more than the report keeps: the whole list is in a file beside it, and the report says where
  for (const c of result.checks) {
    const full = FULL.get(c);
    if (full) {
      const list = path.join(dir, 'gate.findings.' + String(c.id).replace(/[^A-Za-z0-9_.-]/g, '_') + (partial ? '.partial' : '') + '.json');
      writeWhole(list, JSON.stringify({ ep, lang, id: c.id, at: result.at, total: full.length, findings: full }, null, 1) + '\n');
      c.findings_file = list;
    }
  }
  if (rules.standardHash(P) !== hash) {
    throw new Error('the standard changed while the gate ran: run the gate again');
  }
  writeWhole(file, JSON.stringify(result, null, 1) + '\n');
  if (!partial) {
    fs.rmSync(partialFile, { force: true });
  }
  // the table, for a person: stderr only
  const outcome = result.pass || (partial && checksPass) ? 'PASS' : failed.length ? (errors.length ? 'FAILED, and ' + errors.length + ' could not run' : 'FAILED') : 'TOOL ERROR (' + errors.length + ' could not run; the film was not failed)';
  const verdict = partial ? (checksPass ? 'PARTIAL, its checks pass' : 'PARTIAL, ' + outcome) : outcome;
  const verdictText = win ? verdict.replace('PARTIAL', 'WINDOWED ' + win.join(' to ') + ' s (not the film\'s gate)') : verdict;
  process.stderr.write('gate ' + ep + ' ' + lang + ': ' + verdictText + ' (' + result.checks.length + ' checks, ' + result.seconds + ' s)\n');
  const wide = Math.max(...result.checks.map(c => c.id.length), 5);
  for (const c of result.checks) {
    process.stderr.write('  ' + c.id.padEnd(wide) + '  ' + (c.pass ? 'pass' : c.error ? 'ERR ' : 'FAIL') + '  ' + String(c.count).padStart(4) + '  ' + oneLine(c.detail, 150) + '\n');
  }

  const line = { pass: result.pass, failed, file };
  if (errors.length) {
    line.errors = errors;
    line.error = oneLine((errors.length === 1 ? 'the check ' + errors[0] : errors.length + ' checks (' + errors.join(', ') + ')')
      + ' could not run: a tool error, not a verdict on the film. See "detail" of each in ' + path.basename(file), 300);
  }
  if (partial) {
    line.partial = true;
    line.checks_pass = checksPass;
    if (win) {
      line.windowed = win;
    }
  }
  const code = checksPass ? 0 : 1;
  rules.out1(line, code);
  // a check that was stopped may have left something running: the result is out, so the process ends whatever it is
  setTimeout(() => process.exit(code), 3000).unref();
}

if (require.main === module) {
  rules.run(main);
}

module.exports = { readArgs, isEntry, knownEpisode, languages, mainLang, writeWhole, episodeLock, oneLine, firstLine, tidy, answered, runPython, pageFacts };
