// After a capture: finds frames that do not belong, captures them once more, and repairs or fails what is left.
//
//   node tools/recapture.cjs <ep> [--lang=<language, default: main_lang of the project>] [--project=..] [--from=<frame>] [--to=<frame>] [--workers=1] [--hold-max=3]
//                                 [--pr=<pixel ratio of the capture>] [--capture-args='["--plates=0"]']
//                                 [--frames=<folder>] [--finder=<program>] [--capture=<program>] [--lock-dir=<folder>] [--no-lock]
//   -> {"ep","lang","frames":n,"found":[[frame,count]],"moved":n,"cleared":[[frame,count]],"held":[[frame,count]],
//       "left":[[frame,count]],"bad_dir","ledger"}
//   exit 0: nothing was found, or everything found was cleared by the second capture or held; 1: frames are still flagged
//   (the film fails) or a tool failed ({"error"}).
//
// What it does (the series' recapture(), lab/understand/pipeline.json "Bad-frame detector and automatic recapture"):
//   1 tools/glitch.py reads every frame against its neighbours: a run of one to four frames far from the frames around it,
//     while those agree with each other, does not belong (a texture or a shadow pass was not ready after a seek).
//   2 Each flagged run and ONE NEIGHBOUR EACH SIDE is moved aside, to the folder frames_bad beside the frames (never deleted),
//     and captured once more with tools/captura.cjs, which captures exactly the frames whose file is missing. The capture
//     takes the machine's capture lock (tools/lock.cjs), queued behind any other capture.
//   3 The frames are read again. A run of --hold-max frames or fewer (3) that is flagged again is replaced by the last good
//     frame before it; the frame it replaces is kept in frames_bad as <name>.<run id>.held.jpg.
//   4 The frames are read a third time when anything was held. What is still flagged FAILS: exit 1.
// In a new project a frame drawn again alone is the picture the first capture would have made of it, whatever its page
// drew before (page/engine.js "Any history", proof/pure.cjs); a legacy film's grain depends on what its worker drew before.
// The second capture must draw as the first did: --pr is the pixel ratio the film was captured at (tools/captura.cjs
// draws at 2 when it is not told) and --capture-args, a JSON list, the other arguments the first capture was given. A
// frame drawn again at another pixel ratio would sit in the film sharper or softer than its neighbours.
// Every repair is written to the ledger <work>/<ep>/<lang>/repairs.json ({at, run, frame, count, action, kept}), so a
// reviewer can see each frame that was held: no frame is ever replaced in silence. A finder that cannot say what it found
// (it failed, or printed no result) is a failure here, never "nothing found".
//
// --finder and --capture replace glitch.py and captura.cjs by another program (a test, or another detector). The finder
// is run as  <program> <frames folder> <from> <to>  and prints {"frames": n, "bad": [{"frame": i, "count": k}]} as its last
// line; the capture as  <program> <ep> --lang=.. --from=.. --to=.. --workers=.. --dir=<frames folder>. A .py program is run
// with the machine's Python, anything else with Node. With --frames and --capture no project is read.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const lib = require('./lib.cjs');
const locks = require('./lock.cjs');

const OPTIONS = ['project', 'work', 'lang', 'from', 'to', 'workers', 'hold-max', 'pr', 'capture-args', 'frames', 'finder', 'capture', 'lock-dir', 'no-lock'];
const FLAGS = ['no-lock'];
const USAGE = 'usage: node tools/recapture.cjs <ep> [--lang=<language, default: main_lang of the project>] [--project=..] [--from=<frame>] [--to=<frame>] [--workers=1] [--hold-max=3] [--frames=<folder>]';
const say = text => process.stderr.write(text + '\n');
const nameOf = f => 'f_' + String(f).padStart(5, '0') + '.jpg';

function program(file, M) {
  return /\.py$/i.test(file) ? [M.python, '-I', '-X', 'utf8', file] : [process.execPath, file];
}

// The last line of a program's stdout that is a JSON object, or null.
function lastJson(text) {
  const lines = String(text || '').trim().split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const v = JSON.parse(lines[i]);
      if (v && typeof v === 'object') {
        return v;
      }
    } catch (e) {
      // not that line
    }
  }
  return null;
}

// Policy, apart from any file: which runs still flagged are held and which fail. A run can be held only when there is a
// good frame before it inside the range.
function decide(runs, holdMax, firstFrame) {
  const hold = runs.filter(([frame, count]) => count <= holdMax && frame > firstFrame);
  const fail = runs.filter(r => !hold.includes(r));
  return { hold, fail };
}

function main() {
  const { pos, opt } = lib.args();
  for (const k of Object.keys(opt)) {
    if (!OPTIONS.includes(k)) {
      throw new Error('no such option: --' + k + '. ' + USAGE);
    }
    if (opt[k] === true && !FLAGS.includes(k)) {
      throw new Error('--' + k + ' needs a value. ' + USAGE);
    }
  }
  if (pos.length !== 1) {
    throw new Error(USAGE);
  }
  const ep = pos[0];
  const M = lib.machine();
  const alone = opt.frames && opt.capture;                     // nothing of a project is needed
  const P = alone ? null : lib.project(opt);
  const lang = opt.lang || (P ? lib.mainLang(P) : 'en');       // --lang, else the project's main one
  const frames = opt.frames ? path.resolve(opt.frames) : P.out(ep, lang, 'frames');
  if (!fs.existsSync(frames)) {
    throw new Error('no frames folder: ' + frames);
  }
  const numbers = fs.readdirSync(frames).filter(n => /^f_\d{5}\.jpg$/.test(n)).map(n => +n.slice(2, 7)).sort((a, b) => a - b);
  if (!numbers.length) {
    throw new Error('no frames in ' + frames);
  }
  const from = opt.from !== undefined ? +opt.from : numbers[0];
  const to = opt.to !== undefined ? +opt.to : numbers[numbers.length - 1] + 1;
  const holdMax = opt['hold-max'] !== undefined ? +opt['hold-max'] : 3;
  const workers = opt.workers !== undefined ? +opt.workers : 1;
  if (![from, to, holdMax, workers].every(Number.isInteger) || to <= from || workers < 1 || holdMax < 0) {
    throw new Error('--from, --to, --workers and --hold-max are whole numbers, with from < to. ' + USAGE);
  }
  if (opt.pr !== undefined && !(Number(opt.pr) > 0)) {
    throw new Error('--pr is the pixel ratio of the capture, a number over 0: ' + opt.pr);
  }
  let moreArgs = [];
  if (opt['capture-args'] !== undefined) {
    try {
      moreArgs = JSON.parse(opt['capture-args']);
    } catch (e) {
      moreArgs = null;
    }
    if (!Array.isArray(moreArgs) || !moreArgs.every(a => typeof a === 'string' && a.startsWith('--'))) {
      throw new Error('--capture-args is a JSON list of options, as in \'["--plates=0"]\': ' + opt['capture-args']);
    }
  }
  const run = crypto.randomBytes(4).toString('hex');
  const badDir = path.join(path.dirname(fs.realpathSync(frames)), 'frames_bad');   // beside the frames: the same disk
  const ledgerFile = P ? P.out(ep, lang, 'repairs.json') : path.join(path.dirname(frames), 'repairs.json');
  const ledger = [];
  const note = (frame, count, action, kept) => ledger.push({ at: new Date().toISOString(), run, frame, count, action, kept: kept || null });

  // ---- the finder
  const fps = (() => {
    try {
      return lib.readJSON(path.join(P.ep(ep), lang, 'time.json')).fps || 30;
    } catch (e) {
      return 30;
    }
  })();
  function find() {
    const cmd = opt.finder
      ? [...program(path.resolve(opt.finder), M), frames, String(from), String(to)]
      : [M.python, '-I', '-X', 'utf8', path.join(lib.ENGINE, 'tools', 'glitch.py'), 'frames', frames, '--from=' + from, '--to=' + to, '--fps=' + fps];
    const r = spawnSync(cmd[0], cmd.slice(1), { encoding: 'utf8', maxBuffer: 1 << 26 });
    const result = lastJson(r.stdout);
    if (r.error || ![0, 1].includes(r.status) || !result || !Array.isArray(result.bad)) {
      throw new Error('the frame check did not finish (exit ' + (r.error ? r.error.message : r.status) + '): '
        + String(r.stderr || '').trim().split(/\r?\n/).pop().slice(0, 300));
    }
    return result.bad.map(b => [b.frame, b.count]).filter(([f, k]) => Number.isInteger(f) && Number.isInteger(k) && k > 0);
  }
  const label = runs => runs.map(([f, k]) => f + 'x' + k).join(' ');
  const key = ([f, k]) => f + ':' + k;

  const result = { ep, lang, frames: to - from, found: [], moved: 0, cleared: [], held: [], left: [], bad_dir: badDir, ledger: ledgerFile };
  const finish = code => {
    if (ledger.length) {
      let old = [];
      try {
        old = JSON.parse(fs.readFileSync(ledgerFile, 'utf8'));
      } catch (e) {
        old = [];
      }
      fs.mkdirSync(path.dirname(ledgerFile), { recursive: true });
      const tmp = ledgerFile + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify([...(Array.isArray(old) ? old : []), ...ledger], null, 1));
      fs.renameSync(tmp, ledgerFile);
    }
    process.stdout.write(JSON.stringify(result) + '\n');
    process.exitCode = code;
  };

  // ---- 1 look
  const found = find();
  result.found = found;
  if (!found.length) {
    say('frames ' + from + ' to ' + to + ': none that does not belong');
    return finish(0);
  }

  // ---- 2 move the runs and one neighbour each side, and capture them once more
  const move = new Set();
  for (const [frame, count] of found) {
    for (let f = Math.max(from, frame - 1); f <= Math.min(to - 1, frame + count); f++) {
      move.add(f);
    }
  }
  fs.mkdirSync(badDir, { recursive: true });
  for (const f of move) {
    const target = path.join(badDir, nameOf(f));
    fs.renameSync(path.join(frames, nameOf(f)), fs.existsSync(target) ? target.replace(/jpg$/, run + '.jpg') : target);
  }
  result.moved = move.size;
  say('frames that do not belong: ' + label(found) + '; ' + move.size + ' moved to ' + badDir + ', capturing them again');
  const list = [...move].sort((a, b) => a - b);
  const captureArgs = [ep, '--lang=' + lang, '--from=' + list[0], '--to=' + (list[list.length - 1] + 1), '--workers=' + workers,
    ...(opt.pr !== undefined ? ['--pr=' + opt.pr] : []), ...moreArgs];
  const captureCmd = opt.capture
    ? [...program(path.resolve(opt.capture), M), ...captureArgs, '--dir=' + frames]
    : [process.execPath, path.join(lib.ENGINE, 'tools', 'captura.cjs'), ...captureArgs, '--project=' + (P.file || P.root), '--work=' + P.work, ...(opt.frames ? ['--dir=' + frames] : [])];
  let lock = null;
  if (!opt['no-lock']) {
    lock = locks.acquire('capture', ep + ' ' + lang + ' recapture ' + run, { dir: locks.lockDir({ dir: opt['lock-dir'] }), queue: true, cmd: 'recapture.cjs',
      onWait: h => say('waiting for the capture lock (held by ' + (h.owner || '?') + ')') });
  }
  try {
    const r = spawnSync(captureCmd[0], captureCmd.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 26 });
    if (r.error || r.status !== 0) {
      throw new Error('the second capture failed (exit ' + (r.error ? r.error.message : r.status) + '). The frames moved aside are in ' + badDir);
    }
  } finally {
    if (lock) {
      lock.release();
    }
  }
  const missing = list.filter(f => !fs.existsSync(path.join(frames, nameOf(f))));
  if (missing.length) {
    throw new Error('the second capture left ' + missing.length + ' frames unmade (first ' + missing[0] + '). The frames moved aside are in ' + badDir);
  }

  // ---- 3 look again; hold the short runs on the good frame before them
  let left = find();
  const leftKeys = new Set(left.map(key));
  result.cleared = found.filter(r => !leftKeys.has(key(r)));
  for (const [frame, count] of result.cleared) {
    note(frame, count, 'cleared by the second capture', null);
  }
  const { hold } = decide(left, holdMax, from);
  for (const [frame, count] of hold) {
    for (let f = frame; f < frame + count; f++) {
      const kept = path.join(badDir, nameOf(f).replace(/jpg$/, run + '.held.jpg'));
      fs.renameSync(path.join(frames, nameOf(f)), kept);
      fs.copyFileSync(path.join(frames, nameOf(frame - 1)), path.join(frames, nameOf(f)));
      note(f, count, 'held on frame ' + (frame - 1), kept);
    }
  }
  if (hold.length) {
    result.held = hold;
    say('replaced with the previous good frame: ' + label(hold) + ' (the frames they replace are kept in ' + badDir + ')');
    left = find();                                     // ---- 4 what is there now
  }
  result.left = left;
  for (const [frame, count] of left) {
    note(frame, count, 'still flagged: the film fails', null);
  }
  say(left.length ? 'still there after the second capture: ' + label(left) : 'the second capture and the holds cleared them');
  return finish(left.length ? 1 : 0);
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    say('RECAPTURE FAILED ' + (e && e.stack || e));
    process.stdout.write(JSON.stringify({ error: String(e && e.message || e).split('\n')[0].slice(0, 400) }) + '\n');
    process.exit(1);
  }
}

module.exports = { decide, lastJson };
