// Proof of the proof: proof/pure.cjs must fail for every impurity put into the page or the film, and must pass for the
// film as it is and for a change the fix makes harmless.
//
//   node proof/pure_mutants.cjs [--only=kept,eased,...] [--count=16] [--plates=0|1|both] [--orders=...] [--keep-going]
//   Run it as a job (about 2 minutes a case on the template film, raster only):
//     node tools/job.cjs start --name=pure-mutants --dir=proof/work/jobs -- node proof/pure_mutants.cjs      then ONE wait
//   stdout: ONE line of JSON {pass, cases: [{name, expect, exit, differing, unsteady, worst, seconds, ok}], failed, seconds, log}.
//   exit 0: every case came out as expected; 1: a defect the proof did not see, a clean film it failed, or a run that broke.
//
// The cases (proof/pure.cjs DEFECTS and HARMLESS say what each one changes, in a copy; no file of the engine or of a film
// is touched):
//   clean              the film as it is                                             must pass
//   kept, all          the defect as it was found (the builder's)                     must fail
//   transition         a CSS transition on every text of the page, the repaint out    must fail
//   transition_fixed   the same transition with the repaint in                        must pass (the repaint ends it)
//   eased              a prop of the film's shot eased from the previous draw         must fail
//   counter            a counter that never shows less than it has shown              must fail
//   lazy               a layout value measured on first use and kept                  must fail
//   typed              a label that never takes a letter back                         must fail
//   drawn              grain that follows the number of frames the page has drawn     must fail
//   same               a label that changes when two draws ask for the same state     must fail
// Each case is one run of proof/pure.cjs on the default film (the template film), over the page's own raster unless
// --plates says otherwise: a prop of the solid world is not on the page's picture over a path-traced plate, so "eased"
// can only be seen on the raster.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const lib = require('../tools/lib.cjs');
const { NOISE, isDriverNoise } = require('./noise.cjs');

const OPTIONS = ['only', 'count', 'plates', 'orders', 'keep-going'];
const CASES = [
  ['clean', 'pass'], ['kept', 'fail'], ['all', 'fail'], ['transition', 'fail'], ['transition_fixed', 'pass'], ['eased', 'fail'],
  ['counter', 'fail'], ['lazy', 'fail'], ['typed', 'fail'], ['drawn', 'fail'], ['same', 'fail'],
];
const USAGE = 'usage: node proof/pure_mutants.cjs [--only=' + CASES.map(c => c[0]).join(',') + '] [--count=16] [--plates=0|1|both] [--orders=..] [--keep-going]';
const WORK = path.join(lib.ENGINE, 'proof', 'work', 'pure');
// The driver noise bound of pure.cjs --strict (proof/noise.cjs): what is within it and what is one step over it, either way.
const NOISE_CASES = [
  ['1 pixel, 1 level', { pixels: 1, max: 1 }, true], ['the bound: 4 pixels, 2 levels', { pixels: NOISE.pixels, max: NOISE.levels }, true],
  ['5 pixels, 1 level', { pixels: NOISE.pixels + 1, max: 1 }, false], ['4 pixels, 3 levels', { pixels: NOISE.pixels, max: NOISE.levels + 1 }, false],
  ['5 pixels, 3 levels', { pixels: NOISE.pixels + 1, max: NOISE.levels + 1 }, false], ['a thousand pixels, 1 level', { pixels: 1000, max: 1 }, false],
  ['no difference at all', { pixels: 0, max: 0 }, false], ['pictures of another size', { pixels: -1, max: 255 }, false], ['nothing measured', null, false],
];
const say = text => process.stderr.write(text + '\n');

function main() {
  const started = Date.now();
  const { pos, opt } = lib.args();
  for (const k of Object.keys(opt)) {
    if (!OPTIONS.includes(k)) {
      throw new Error('no such option: --' + k + '. ' + USAGE);
    }
    if (opt[k] === true && k !== 'keep-going') {
      throw new Error('--' + k + ' needs a value (--' + k + '=...). ' + USAGE);
    }
  }
  if (pos.length) {
    throw new Error('no words, only options. ' + USAGE);
  }
  const only = opt.only ? String(opt.only).split(',').filter(Boolean) : null;
  const strange = (only || []).filter(n => !CASES.some(c => c[0] === n));
  if (strange.length) {
    throw new Error('no such case: ' + strange.join(', ') + '. ' + USAGE);
  }
  const cases = CASES.filter(c => !only || only.includes(c[0]));
  fs.mkdirSync(WORK, { recursive: true });
  const logFile = path.join(WORK, 'pure_mutants.log');
  const log = [];
  const out = [];
  const noise = NOISE_CASES.map(([name, d, expect]) => ({ name, expect, got: isDriverNoise(d), ok: isDriverNoise(d) === expect }));
  for (const n of noise) say((n.ok ? 'ok    ' : 'WRONG ') + 'driver noise bound, ' + n.name + ': ' + (n.expect ? 'noise' : 'not noise'));
  for (const [name, expect] of cases) {
    const args = [path.join(lib.ENGINE, 'proof', 'pure.cjs'), '--plates=' + (opt.plates || '0'), '--count=' + (opt.count || '16')];
    if (opt.orders) {
      args.push('--orders=' + opt.orders);
    }
    if (name !== 'clean') {
      args.push('--defect=' + name);
    }
    const t0 = Date.now();
    const r = spawnSync(process.execPath, args, { cwd: lib.ENGINE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let line = null;
    try {
      line = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop());
    } catch (e) {
      line = null;
    }
    const rec = { name, expect, exit: r.status, differing: line && typeof line.differing === 'number' ? line.differing : null, unsteady: line ? line.unsteady_draws ?? null : null,
      worst: line && line.differ && line.differ[0] ? { mode: line.differ[0].mode, order: line.differ[0].order, frame: line.differ[0].frame, pixels: line.differ[0].pixels, levels: line.differ[0].max } : null,
      seconds: Math.round((Date.now() - t0) / 100) / 10 };
    if (!line || line.error) {
      rec.error = line ? line.error : 'the run printed no result: ' + String(r.stderr || '').trim().split(/\r?\n/).pop().slice(0, 300);
      rec.ok = false;
    } else if (expect === 'pass') {
      rec.ok = r.status === 0 && rec.differing === 0;
    } else {
      rec.ok = r.status === 1 && rec.differing > 0;
    }
    out.push(rec);
    log.push('==== ' + name + ' (must ' + expect + ') exit ' + r.status, String(r.stderr || '').trim(), String(r.stdout || '').trim());
    say((rec.ok ? 'ok    ' : 'WRONG ') + name + ': must ' + expect + ', exit ' + r.status + (rec.error ? ', ' + rec.error : ', ' + rec.differing + ' pictures differ by their history' + (rec.unsteady ? ', ' + rec.unsteady + ' unsteady' : '')) + ' (' + rec.seconds + ' s)');
    fs.writeFileSync(logFile, log.join('\n') + '\n');
    if (!rec.ok && !opt['keep-going'] && name === 'clean') {
      break;                                           // a film that is not pure as it is: the defects prove nothing
    }
  }
  const failed = [...out.filter(c => !c.ok).map(c => c.name), ...noise.filter(c => !c.ok).map(c => 'noise: ' + c.name)];
  process.stdout.write(JSON.stringify({ pass: failed.length === 0 && out.length === cases.length, cases: out, noise_bound: NOISE, noise_cases: noise.length, noise_ok: noise.filter(c => c.ok).length, failed, seconds: Math.round((Date.now() - started) / 100) / 10, log: logFile }) + '\n');
  process.exit(failed.length === 0 && out.length === cases.length ? 0 : 1);
}

try {
  main();
} catch (e) {
  say('PURE MUTANTS FAILED ' + (e && e.stack || e));
  process.stdout.write(JSON.stringify({ error: String(e && e.message || e).split('\n')[0].slice(0, 400) }) + '\n');
  process.exit(1);
}
