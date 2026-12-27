// The standard and its lock (RULES.md, rule 6): the bar is fixed on one pilot episode before a series is built in bulk.
//
//   node tools/standard.cjs status  [--project=<project.json>]
//     -> {"frozen":false,"hash":"...","pilot":null,"file":"...","gates":{"count":2,"failed":0,"stale":1}}
//   node tools/standard.cjs freeze --pilot=<ep> --by="who" [--lang=en,es] [--project=..]
//     -> {"frozen":true,"hash":"...","pilot":"e13_3.2","by":"who","langs":["en","es"],"file":"<standard>.lock"}
//        REFUSED (exit 2) unless the pilot's gate passes, on the film as it is now and under the standard as it is now, in
//        every language the pilot has (or the ones named with --lang). Also refused when a lock is already there.
//        There is no default language here to take from project.json "main_lang": without --lang the freeze wants ALL
//        the pilot's languages, the main one first in "langs", which is the stricter reading of rule 6. A gate result
//        whose checks could not run (gate.json "errors") is not a pass and freezes nothing.
//   node tools/standard.cjs reopen --reason="why" [--project=..]
//     -> {"reopened":true,"hash":"...","was":{...the lock...},"changed":true,"stale":["e13_3.2/en", ...],"still_count":[...]}
//        removes the lock and lists the gate results that no longer count: "stale" are the ones made under another standard
//        than the one in the file now; "still_count" were made under it and count only until it is edited.
//
// The standard is the project's standard.json (project.json may say where: "standard": "<path>"). Its hash is the hash of
// its meaning (keys sorted, no white space), so changing a threshold changes it and re-indenting the file does not. The lock,
// standard.lock beside it, holds { hash, pilot, by, at, langs }. While there is no lock, or the lock's hash is not the
// standard's, rules.requireStandard lets only the pilot be built: the episode project.json names ("pilot": "<ep>"), or the
// one in the lock when the standard was edited after a freeze. A project that names none can build nothing until it does,
// and status says so. Every freeze and reopen is added to <work>/standard.log.jsonl.
//
// What it does not trust:
//   options   an option it does not know, or one without its value ("--pilot e13_3.2"), is an error
//   names     --pilot and --lang must be the exact names of the film's folders (no path, no other case)
//   a gate result that passes on paper: freeze also wants a pass, in gate.json, for every check the standard turns on, so a
//             result written by hand, or cut short by a crash, does not freeze anything. A gate.json that cannot be read is
//             a refusal that names the file.
//   a lock a crash cut short: status says so, freeze is refused, and reopen removes it. The lock itself is written whole
//             or not at all, and only when no lock is there (two freezes at once: one wins, the other is refused).
//
// Exit codes: 0 ok, 1 failed (a wrong command), 2 refused by the rule, 3 the pilot's gate is still running (freeze).
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./lib.cjs');
const rules = require('./rules.cjs');
const gate = require('./gate.cjs');

const LIST_MAX = 60;
const USAGE = 'usage: node tools/standard.cjs status | freeze --pilot=<ep> --by="who" [--lang=en,es] | reopen --reason="why"   [--project=<project.json>] [--work=<folder>]';

// The languages an episode has: the folders of its sources that hold a script and a clock.
function languages(P, ep) {
  return gate.languages(P, ep).filter(lang => fs.existsSync(path.join(P.ep(ep), lang, 'time.json')));
}

// Every gate result in the work folder: [{ film: "<ep>/<lang>", pass, partial, standard_hash }].
function gateResults(P) {
  const out = [];
  if (!fs.existsSync(P.work)) {
    return out;
  }
  for (const ep of fs.readdirSync(P.work).sort()) {
    const epDir = path.join(P.work, ep);
    if (!gate.isEntry(P.episodes, ep) || !fs.statSync(epDir).isDirectory()) {
      continue;
    }
    for (const lang of fs.readdirSync(epDir).sort()) {
      const file = path.join(epDir, lang, 'gate.json');
      if (!fs.existsSync(file)) {
        continue;
      }
      let g = null;
      try {
        g = lib.readJSON(file);
      } catch (e) {
        g = null;
      }
      const whole = g && typeof g === 'object' && !Array.isArray(g);
      out.push({ film: ep + '/' + lang, pass: whole && g.pass === true, partial: whole && g.partial === true, standard_hash: whole && g.standard_hash || null });
    }
  }
  return out;
}

function log(P, record) {
  fs.mkdirSync(P.work, { recursive: true });
  fs.appendFileSync(path.join(P.work, 'standard.log.jsonl'), JSON.stringify({ at: rules.stamp(), ...record }) + '\n');
}

// A list short enough for one line of output; the whole list is in the log.
function short(list) {
  return list.length > LIST_MAX ? list.slice(0, LIST_MAX).concat('and ' + (list.length - LIST_MAX) + ' more: see standard.log.jsonl') : list;
}

// The hash of the standard, or an error that names the file when it cannot be read.
function hashOf(P) {
  try {
    return rules.standardHash(P);
  } catch (e) {
    throw new Error('the standard cannot be read (' + rules.standardFile(P) + '): ' + gate.firstLine(e));
  }
}

// The lock, read with care: { lock, unreadable }. A lock is { hash, pilot, by, at, langs }; a file that is there and is not
// that (cut short by a crash, emptied, edited) is `unreadable`, with the reason, and never counts as a freeze.
function readLock(P) {
  const file = rules.lockFile(P);
  if (!fs.existsSync(file)) {
    return { lock: null, unreadable: null };
  }
  try {
    const lock = lib.readJSON(file);
    if (rules.validLock(lock)) {
      return { lock, unreadable: null };
    }
    return { lock: null, unreadable: 'it needs a valid hash, pilot, by, at and langs' };
  } catch (e) {
    return { lock: null, unreadable: gate.firstLine(e) };
  }
}

const unreadableWhy = (P, why) => 'the lock cannot be read (' + rules.lockFile(P) + ': ' + why + '): remove it with standard.cjs reopen --reason="...", prove the standard on the pilot, then freeze again';

function status(P) {
  const hash = hashOf(P);
  const { lock, unreadable } = readLock(P);
  const results = gateResults(P);
  const out = {
    frozen: !!(hash && lock && lock.hash === hash),
    hash,
    pilot: lock ? lock.pilot : (P.cfg.pilot || null),
    file: rules.standardFile(P),
    gates: {
      count: results.filter(r => r.pass && r.standard_hash === hash).length,
      failed: results.filter(r => !r.pass && r.standard_hash === hash).length,
      stale: results.filter(r => r.standard_hash !== hash).length,
    },
  };
  if (!hash) {
    out.why = 'this project has no standard yet: write ' + out.file;
  } else if (unreadable) {
    out.lock_unreadable = true;
    out.why = unreadableWhy(P, unreadable);
  } else if (lock && lock.hash !== hash) {
    out.stale_lock = true;
    out.why = 'the standard changed after it was frozen (by ' + lock.by + ', ' + lock.at + '): reopen, prove it on the pilot, freeze again';
  } else if (lock) {
    out.by = lock.by;
    out.at = lock.at;
  } else if (!P.cfg.pilot) {
    out.why = 'the project names no pilot: add "pilot": "<episode>" to ' + (P.file || 'a project.json in ' + P.root) + '. Until then no episode can be built';
  }
  process.stderr.write('standard ' + (out.frozen ? 'FROZEN' : 'not frozen') + ', hash ' + hash + ', pilot ' + out.pilot + '; gate results that count ' + out.gates.count + ', failed ' + out.gates.failed + ', made under another standard ' + out.gates.stale + '\n');
  rules.out1(out);
}

// The pilot's gate result for one language, as freeze wants it: passed on the film and the standard as they are now, and
// with a pass on record for every check the standard turns on. Refuses otherwise.
async function provenOn(P, pilot, lang, on) {
  let verdict;
  try {
    verdict = await rules.gateOk(P, pilot, lang);
  } catch (e) {
    rules.refuse('the pilot ' + pilot + ' (' + lang + ') has no gate result that can be read (' + rules.gateFile(P, pilot, lang) + ': ' + gate.firstLine(e) + '): run gate.cjs again', { pilot, lang });
  }
  if (!verdict.ok) {
    rules.refuse('the pilot ' + pilot + ' (' + lang + ') has not passed the gate under this standard: ' + verdict.why, { pilot, lang });
  }
  const g = verdict.gate;
  const checks = Array.isArray(g.checks) ? g.checks : [];
  const passed = new Set(checks.filter(c => c && c.pass === true).map(c => c.id));
  const missing = on.filter(id => !passed.has(id));
  if (g.partial === true || missing.length || checks.some(c => !c || c.pass !== true)) {
    rules.refuse('the gate result of the pilot ' + pilot + ' (' + lang + ') does not show a pass for every check the standard turns on (' + gate.oneLine(missing.join(', ') || 'a check in it failed', 160) + '): run gate.cjs again', { pilot, lang });
  }
}

async function freeze(P, opt) {
  const pilot = opt.pilot;
  const by = opt.by === undefined ? undefined : gate.oneLine(opt.by, 120);
  if (!pilot || !by) {
    throw new Error('freeze needs --pilot=<ep> and --by="who". ' + USAGE);
  }
  const hash = hashOf(P);
  if (!hash) {
    rules.refuse('this project has no standard yet (' + rules.standardFile(P) + '): write it and prove it on one pilot episode first');
  }
  gate.knownEpisode(P, pilot);
  const { lock, unreadable } = readLock(P);
  if (unreadable) {
    rules.refuse(unreadableWhy(P, unreadable));
  }
  if (lock && lock.hash === hash) {
    rules.refuse('the standard is already frozen (pilot ' + lock.pilot + ', by ' + lock.by + ', ' + lock.at + '): reopen it first if it has to change', { pilot: lock.pilot });
  }
  if (lock) {
    rules.refuse('a lock made for another standard is still there (pilot ' + lock.pilot + ', by ' + lock.by + '): run standard.cjs reopen first, so that the change is on record', { pilot: lock.pilot });
  }
  if (P.cfg.pilot && P.cfg.pilot !== pilot) {
    rules.refuse('project.json names ' + P.cfg.pilot + ' as the pilot, not ' + pilot, { pilot: P.cfg.pilot });
  }
  const standard = rules.standard(P);
  const on = Object.keys(standard.checks).filter(id => standard.checks[id] && standard.checks[id].on);
  if (!on.length) {
    rules.refuse('the standard turns no check on (' + rules.standardFile(P) + '): there is nothing to prove on a pilot');
  }
  // every language the pilot has, the project's main one first (project.json "main_lang")
  const main = gate.mainLang(P);
  const has = languages(P, pilot).sort((a, b) => (b === main) - (a === main) || (a < b ? -1 : a > b ? 1 : 0));
  const langs = opt.lang ? [...new Set(opt.lang.split(',').map(s => s.trim()).filter(Boolean))] : has;
  if (!langs.length) {
    throw new Error('episode ' + pilot + ' has no language with a script and a clock');
  }
  for (const lang of langs) {
    if (!has.includes(lang)) {
      throw new Error('episode ' + pilot + ' has no language ' + gate.oneLine(lang, 40) + ' (it has: ' + has.join(', ') + ')');
    }
  }

  // Looking at the gate results builds the pilot's page bundle again, so no gate of the pilot may run meanwhile.
  const held = await gate.episodeLock(P, pilot, 120);
  if (!held.held) {
    process.stderr.write('standard: a gate of the pilot ' + pilot + ' is still running\n');
    rules.out1({ running: true, why: 'a gate of the pilot ' + pilot + ' is still running: wait for it and freeze again' }, 3);
    return;
  }
  const record = { hash, pilot, by, at: rules.stamp(), langs };
  const file = rules.lockFile(P);
  try {
    for (const lang of langs) {
      await provenOn(P, pilot, lang, on);
    }
    if (hashOf(P) !== hash) {
      rules.refuse('the standard changed while the pilot was being checked: run its gate again before freezing');
    }
    // The lock is made whole beside its place, then given its name only if no lock took it meanwhile.
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(record, null, 1) + '\n');
    try {
      fs.linkSync(tmp, file);
    } catch (e) {
      if (e.code === 'EEXIST') {
        rules.refuse('the standard was frozen by another process at the same moment: see standard.cjs status');
      }
      // a disk without hard links: the plain way
      fs.writeFileSync(file, JSON.stringify(record, null, 1) + '\n', { flag: 'wx' });
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  } finally {
    held.release();
  }
  log(P, { action: 'freeze', ...record });
  process.stderr.write('standard FROZEN on pilot ' + pilot + ' (' + langs.join(', ') + ') by ' + by + ', hash ' + hash + '\n');
  rules.out1({ frozen: true, hash, pilot, by, langs, file });
}

function reopen(P, opt) {
  const reason = opt.reason === undefined ? '' : gate.oneLine(opt.reason, 300);
  if (!reason) {
    throw new Error('reopen needs --reason="why the standard has to change". ' + USAGE);
  }
  const { lock, unreadable } = readLock(P);
  if (!lock && !unreadable) {
    rules.refuse('the standard is not frozen: there is nothing to reopen');
  }
  const hash = hashOf(P);
  const results = gateResults(P);
  const stale = results.filter(r => r.standard_hash !== hash).map(r => r.film);
  const stillCount = results.filter(r => r.standard_hash === hash && r.pass).map(r => r.film);
  const was = lock || { unreadable };
  const changed = !lock || lock.hash !== hash;
  fs.rmSync(rules.lockFile(P), { force: true });
  log(P, { action: 'reopen', reason, was, hash, changed, stale, still_count: stillCount });
  process.stderr.write('standard REOPENED (' + reason + '). ' + (lock ? 'It was frozen on pilot ' + lock.pilot + ' by ' + lock.by + '.' : 'Its lock could not be read (' + unreadable + ') and was removed.') + '\n');
  process.stderr.write('  gate results that no longer count (made under another standard than the file now): ' + (stale.join(' ') || 'none') + '\n');
  process.stderr.write('  gate results that count only until the standard is edited: ' + (stillCount.join(' ') || 'none') + '\n');
  rules.out1({ reopened: true, reason, hash, was, changed, stale: short(stale), still_count: short(stillCount) });
}

async function main() {
  const { pos, opt } = gate.readArgs(['project', 'work', 'pilot', 'by', 'lang', 'reason'], USAGE);
  const command = pos[0];
  const takes = { status: [], freeze: ['pilot', 'by', 'lang'], reopen: ['reason'] };
  if (pos.length !== 1 || !takes[command]) {
    throw new Error(USAGE);
  }
  const stray = Object.keys(opt).filter(name => !['project', 'work'].includes(name) && !takes[command].includes(name));
  if (stray.length) {
    throw new Error(command + ' takes no --' + stray.join(', --') + '. ' + USAGE);
  }
  const P = lib.project(opt);
  if (command === 'status') {
    return status(P);
  }
  if (command === 'freeze') {
    return freeze(P, opt);
  }
  return reopen(P, opt);
}

rules.run(main);
