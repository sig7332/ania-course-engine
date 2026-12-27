// job.cjs: rule 1 of RULES.md. No agent waits on a job.
//
// A job is any command that takes more than a few seconds (a capture, a trace, an encode, a check with Whisper). This tool
// starts it detached, with a small supervisor process that keeps its status file current, so the job goes on after the caller
// has left and nobody has to watch it. A model starts the job, ends its turn or does other work, and reads the status once.
//
//   node tools/job.cjs start --name=capture [--cwd=dir] -- <command and arguments>   -> {"id":"capture-20261225-191530-a1b2","dir":"..."}
//   node tools/job.cjs status <id>                    -> the status object
//   node tools/job.cjs wait <id> [--timeout=540]      blocks, prints nothing until the end; exit 0 done, 1 failed or killed, 3 still running
//   node tools/job.cjs tail <id> [--lines=20]         the last lines of the log on stderr (each cut to 400 characters), the
//                                                     status object on stdout; the whole log is log.txt in the job's folder
//   node tools/job.cjs list [--state=running] [--last=30]   -> {"jobs":[...],"total":n}   (status objects without "last")
//   node tools/job.cjs kill <id>                      stops only that job's own process tree; prints the status object
//
// Options are written --name=value, with no space. An option the command does not know, an option without a value and a
// stray word are errors (exit 1), never ignored: `wait <id> --timeout 5` would otherwise wait nine minutes.
//
// Where the jobs are kept, first that applies:
//   --dir=<jobs folder>                     that folder
//   --project=<project.json or its folder>  <work>/jobs of that project (also FILM_PROJECT, also --work=<folder>)
//   project.json in the current folder      <work>/jobs of that project
//   none of these                           <system temp>/agent-jobs, so the tool works in any folder of any project
// <id> may also be the job's folder (the "dir" that start printed), which finds it from anywhere.
//
// Files of a job, in <jobs>/<id>/:
//   job.json     {id, name, cmd, args, cwd, pid, started, supervisor}
//   log.txt      the command's stdout and stderr, in the order written
//   status.json  {id, name, state: "running"|"done"|"failed"|"killed", exit, started, ended, seconds, progress, last}
// A job reports progress by printing a line  @progress {"done":120,"total":900}  ; "last" is its last other line, cut to 200
// characters. The supervisor rewrites status.json at least every 5 seconds while the job runs. If the supervisor is gone and
// left no end record, status says so: "running" only while the job's own process can be shown to be alive, "failed" after.
// A status.json that cannot be read as a status (cut short by a power loss, emptied, edited by hand) is not believed: the
// status is worked out again from job.json, the log and the processes. A status.json that another program holds open never
// stops the job: the supervisor writes into the file in place, and if even the end cannot be written there it goes to
// end.json, which status reads. On Windows a supervisor stopped from outside takes the job's own process with it but not
// what that process had started (the program behind a .cmd file): the status then names the pids that still run.
//
// Every command prints ONE line of JSON on stdout. Exit codes: 0 ok, 1 failed, 3 still running (only wait gives 3; status,
// tail, list and kill exit 0 when they could do their work, whatever the job's state; `wait <id> --timeout=0` turns a state
// into an exit code without blocking).
//
// The command after -- is run as given, without a shell: each argument reaches the program whole, spaces and quotes included.
// On Windows a .cmd or .bat file (npx, npm) is run through cmd.exe with its arguments escaped. The job's environment gets
// JOB_ID, JOB_DIR and PYTHONUNBUFFERED=1, so a Python job's progress lines arrive as they are printed (python -I does not
// read that variable: give it -u as well). A name is made safe for a folder: letters, digits, _ and - are kept.
//
// This file needs nothing but Node. Beside the engine's rules.cjs it uses that file's out1, run and stamp; copied alone into
// another project it uses its own copies of them.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { StringDecoder } = require('string_decoder');

const WINDOWS = process.platform === 'win32';
const POLL_MS = 250;          // how often the supervisor reads new log lines
const WRITE_MS = 1000;        // status.json is rewritten at most this often while lines arrive
const BEAT_MS = 5000;         // and at least this often while the job runs: the file's age is the supervisor's heartbeat
const STALE_MS = 30000;       // a "running" status older than this was left by a supervisor that is gone
const GRACE_MS = 3000;        // time given to a supervisor whose heartbeat looks old (the computer may just have woken up)
const LAST_MAX = 200;         // characters of the last line kept in the status
const TAIL_BYTES = 262144;    // how much of the end of a log is read for tail, and when the supervisor is gone
const TAIL_LINE_MAX = 400;    // characters of one line that tail shows: a caller pays for every character it reads
const DEFAULT_WAIT = 540;     // seconds: under the ten minutes a shell call may last
const MARKER = 'killed';      // a file in the job's folder: kill was asked for
const END_MS = 15000;         // how long the supervisor tries to write a job's end into a status.json that is held (less
                              // than STALE_MS, and less than the 20 seconds kill waits for the end)
const STATES = ['running', 'done', 'failed', 'killed'];

// What each command takes besides the options that say where the jobs are.
const WHERE = ['project', 'dir', 'work'];
const OPTIONS = { start: ['name', 'cwd'], status: [], wait: ['timeout'], tail: ['lines'], list: ['state', 'last'], kill: [] };

// ---- the shared core, or the same few lines when this file stands alone

let core = null;
try {
  core = require('./rules.cjs');
} catch (e) {
  core = null;
}

function ownStamp() {
  return new Date().toISOString().replace(/\.\d+Z$/, 'Z');
}

function ownOut1(obj, code = 0) {
  process.stdout.write(JSON.stringify(obj) + '\n');
  process.exitCode = code;
  return obj;
}

function ownRun(main) {
  Promise.resolve().then(main).catch(e => {
    if (e && e.refused) {
      return ownOut1({ refused: e.message, ...e.extra }, 2);
    }
    process.stderr.write(String((e && e.stack) || e) + '\n');
    ownOut1({ error: String((e && e.message) || e) }, 1);
  });
}

const out1 = core ? core.out1 : ownOut1;
const run = core ? core.run : ownRun;
const stamp = core ? core.stamp : ownStamp;

// ---- small helpers

// A mistake of the caller (a wrong argument, a job that is not there): the message is the whole answer, no stack is printed.
function fail(message) {
  const e = new Error(message);
  e.plain = true;
  throw e;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch (e) {
    return false;
  }
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch (e) {
    return false;
  }
}

// A file is replaced in one step (written beside itself, then renamed), so a reader never sees half of it. On Windows the
// rename fails while another program holds the file open: it is tried again, `tries` times, 25 ms apart.
function writeJSON(file, obj, tries = 40) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj) + '\n');
  for (let tried = 1; ; tried++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (tried >= tries) {
        try {
          fs.unlinkSync(tmp);
        } catch (e2) {
          // nothing to clean
        }
        throw e;
      }
      sleep(25);
    }
  }
}

// On Windows a rename can make the file unreadable for a moment: try again before giving up.
function readJSON(file) {
  let error = null;
  for (let tries = 0; tries < 40; tries++) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      error = e;
      if (e.code === 'ENOENT' && tries >= 4) {
        break;
      }
      sleep(25);
    }
  }
  throw new Error('cannot read ' + file + ': ' + error.message);
}

// The start of a text, never ending on half of a character that takes two code units (an emoji, a rare letter).
function cut(text, max = LAST_MAX) {
  if (text.length <= max) {
    return text;
  }
  const code = text.charCodeAt(max - 1);
  const half = code >= 0xd800 && code <= 0xdbff;
  return text.slice(0, half ? max - 1 : max);
}

function seconds(fromMs, toMs) {
  return Math.max(0, Math.round((toMs - fromMs) / 100) / 10);
}

const files = dir => ({
  job: path.join(dir, 'job.json'),
  status: path.join(dir, 'status.json'),
  end: path.join(dir, 'end.json'),
  log: path.join(dir, 'log.txt'),
  marker: path.join(dir, MARKER),
});

const isStatus = st => Boolean(st) && typeof st === 'object' && !Array.isArray(st) && STATES.includes(st.state);

// The job's own record. Without it the folder is not a job.
function readJob(dir) {
  const job = readJSON(files(dir).job);
  if (!job || typeof job !== 'object' || Array.isArray(job) || typeof job.id !== 'string') {
    fail('not a job: ' + files(dir).job + ' does not hold a job record');
  }
  return job;
}

// The status on file. One that cannot be read as a status (cut short, emptied, not an object) is not believed: the answer is
// then "running since the job began, nothing known", which verdict() settles from the supervisor, the process and the log.
function readStatus(dir) {
  const F = files(dir);
  try {
    const st = readJSON(F.status);
    if (isStatus(st)) {
      return st;
    }
  } catch (e) {
    // damaged or missing: made again below
  }
  const job = readJob(dir);
  const st = { id: job.id, name: job.name, state: 'running', exit: null, started: job.started, ended: null, seconds: 0, progress: null, last: '' };
  for (const line of tailLines(F.log)) {
    note(st, line);                                   // the progress and the last line are still in the log
  }
  return st;
}

// The end that a supervisor wrote beside a status.json it could not replace, or null.
function readEnd(dir) {
  const F = files(dir);
  if (!isFile(F.end)) {
    return null;
  }
  try {
    const st = readJSON(F.end);
    return isStatus(st) && st.state !== 'running' ? st : null;
  } catch (e) {
    return null;
  }
}

// ---- reading a log: progress lines and the last other line

// Takes one line of the log into a status. Returns true when the status changed.
function note(st, line) {
  // Colour codes and other terminal escapes (a window title among them) are not part of what the job said.
  const text = line.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim();
  if (!text) {
    return false;
  }
  if (/^@progress(\s|$)/.test(text)) {
    let p = null;
    try {
      p = JSON.parse(text.slice(9));
    } catch (e) {
      p = null;
    }
    if (!p || typeof p.done !== 'number' || !Number.isFinite(p.done)) {
      return false;                                   // a broken progress line is neither progress nor a last line
    }
    const total = typeof p.total === 'number' && Number.isFinite(p.total) ? p.total : null;
    const same = st.progress && st.progress.done === p.done && st.progress.total === total;
    st.progress = { done: p.done, total };
    return !same;
  }
  const last = cut(text);
  if (last === st.last) {
    return false;
  }
  st.last = last;
  return true;
}

const splitLines = text => text.split(/\r\n|\n|\r/);

// The end of a log file as lines (the first may be cut if the log is longer than what is read).
function tailLines(logFile) {
  let fd = null;
  try {
    fd = fs.openSync(logFile, 'r');
    const size = fs.fstatSync(fd).size;
    const from = Math.max(0, size - TAIL_BYTES);
    const buf = Buffer.alloc(size - from);
    const got = buf.length ? fs.readSync(fd, buf, 0, buf.length, from) : 0;
    const lines = splitLines(buf.subarray(0, got).toString('utf8'));
    if (from > 0) {
      lines.shift();
    }
    return lines.filter(l => l.length > 0);
  } catch (e) {
    return [];
  } finally {
    if (fd !== null) {
      fs.closeSync(fd);
    }
  }
}

// ---- where jobs are kept

const tempFolder = () => path.join(os.tmpdir(), 'agent-jobs');

// The same reading of project.json as lib.cjs project(), without asking for an episodes folder: any project may run jobs.
function jobsFolder(opt) {
  if (typeof opt.dir === 'string' && opt.dir) {
    return path.resolve(opt.dir);
  }
  const named = typeof opt.project === 'string' && opt.project ? opt.project : process.env.FILM_PROJECT;
  let file = path.resolve(named || process.cwd());
  if (named && !fs.existsSync(file)) {
    fail('no project at ' + file);
  }
  if (isDir(file)) {
    file = path.join(file, 'project.json');
  }
  if (typeof opt.work === 'string' && opt.work) {
    return path.join(path.resolve(opt.work), 'jobs');
  }
  if (!fs.existsSync(file)) {
    if (!named) {
      return tempFolder();
    }
    return path.join(path.dirname(file), 'out', 'jobs');
  }
  let cfg = null;
  try {
    cfg = readJSON(file);
  } catch (e) {
    fail(e.message);
  }
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    fail(file + ' is not a project file: it must hold one JSON object');
  }
  for (const key of ['root', 'work']) {
    if (cfg[key] !== undefined && typeof cfg[key] !== 'string') {
      fail(file + ': "' + key + '" must be a path, written as text');
    }
  }
  const here = path.dirname(file);
  const root = path.resolve(here, cfg.root === undefined ? '.' : cfg.root);
  const work = cfg.work ? path.resolve(here, cfg.work) : path.join(root, 'out');
  return path.join(work, 'jobs');
}

// The folder of a job, from its id or from the folder itself.
function jobDir(opt, ref) {
  if (!ref) {
    fail('which job? give its id');
  }
  if (path.isAbsolute(ref) || /[\\/]/.test(ref)) {
    const dir = path.resolve(ref);
    if (!isFile(files(dir).job)) {
      fail('no job in ' + dir);
    }
    return dir;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(ref)) {
    fail('not a job id: ' + ref);
  }
  const folder = jobsFolder(opt);
  const places = folder === tempFolder() ? [folder] : [folder, tempFolder()];
  for (const place of places) {
    const dir = path.join(place, ref);
    if (isFile(files(dir).job)) {
      return dir;
    }
  }
  fail('no job ' + ref + ' in ' + folder + ' (give --project, --dir, or the job folder that start printed)');
}

// ---- processes

function pidExists(pid) {
  if (!pid) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// When the process with this pid was created, in milliseconds. null: the system would not say (so it is not a process of
// ours). undefined: there was no way to ask.
// Windows: asks PowerShell one question and returns what it printed, or null when it could not be asked.
function askWindows(question) {
  const own = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const exe = fs.existsSync(own) ? own : 'powershell.exe';
  const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', question], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  return r.error ? null : String(r.stdout || '');
}

function createdAt(pid) {
  if (WINDOWS) {
    const said = askWindows('(Get-Process -Id ' + Number(pid) + ").StartTime.ToUniversalTime().ToString('o')");
    if (said === null) {
      return undefined;
    }
    const t = Date.parse(said.trim());
    return Number.isFinite(t) ? t : null;
  }
  // Linux and macOS: ps prints when the process began ("Thu Dec 25 21:00:00 2026"). The C locale keeps the day and the
  // month in English whatever the user's language is (macOS prints them in it), so that Date.parse can read them.
  const r = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 30000, env: { ...process.env, LC_ALL: 'C', LANG: 'C' } });
  if (r.error) {
    return undefined;
  }
  const t = Date.parse(String(r.stdout || '').trim());
  return Number.isFinite(t) ? t : null;
}

// Is the process that holds this pid now the one the job started? Pids are used again, above all after a restart, so a pid
// that exists proves nothing by itself. true, false, or null when it cannot be told.
const sameCache = new Map();
function sameProcess(pid, startedMs) {
  const key = pid + ':' + startedMs;
  if (sameCache.has(key)) {
    return sameCache.get(key);
  }
  let same = null;
  const bootMs = Date.now() - os.uptime() * 1000;
  if (startedMs < bootMs - 5000) {
    same = false;                                     // the computer restarted since the job began
  } else {
    const t = createdAt(pid);
    if (t === null) {
      same = false;
    } else if (t !== undefined) {
      same = t >= startedMs - 5000 && t <= startedMs + 30000;
    }
  }
  sameCache.set(key, same);
  return same;
}

// Windows only: the processes that the job's own process had started and that are still running after it. When a
// supervisor is stopped from outside, Windows ends the job's own process with it, but not what that process had started (the
// program behind a .cmd file, a renderer started by a script). Nobody follows those any more, so the status names them:
// otherwise the same work would be started a second time beside them. Only processes born while the job ran are counted,
// because the pid of the job's process may have been given to another process since; the console host that Windows gives
// every hidden console is not work and is left out. The question takes two or three seconds and is asked once per job:
// the answer goes into status.json.
function leftBehind(pid, fromMs, toMs) {
  if (!WINDOWS || !pid) {
    return [];
  }
  const said = askWindows("Get-CimInstance Win32_Process -Filter 'ParentProcessId=" + Number(pid) + "' | ForEach-Object { "
    + "$_.ProcessId.ToString() + ' ' + $_.CreationDate.ToUniversalTime().ToString('o') + ' ' + $_.Name }");
  const pids = [];
  for (const line of splitLines(said || '')) {
    const found = line.trim().match(/^(\d+) (\S+) (.+)$/);
    const born = found ? Date.parse(found[2]) : NaN;
    if (Number.isFinite(born) && born >= fromMs - 5000 && born <= toMs + 10000 && found[3].toLowerCase() !== 'conhost.exe') {
      pids.push(Number(found[1]));
    }
  }
  return pids;
}

// Stops one process and everything it started. Never by name: only this pid's own tree.
// A detached command leads its own group. Its children can outlive the leader.
function groupAlive(pid) {
  return !WINDOWS && Number.isInteger(pid) && pid > 1 && pidExists(-pid);
}
function killTree(pid) {
  if (WINDOWS) {
    const own = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const exe = fs.existsSync(own) ? own : 'taskkill.exe';
    spawnSync(exe, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 60000 });
    return;
  }
  // Elsewhere the job's process leads its own group (it was started detached): ask the group to end, then make it.
  const send = signal => {
    if (groupAlive(pid)) {
      try {
        process.kill(-pid, signal);
      } catch (e) {
        // It may have ended since the look. Check the whole group again below.
      }
    }
  };
  send('SIGTERM');
  for (let waited = 0; waited < 3000 && groupAlive(pid); waited += 100) {
    sleep(100);
  }
  if (groupAlive(pid)) {
    send('SIGKILL');
  }
}

// ---- Windows: a .cmd or .bat file cannot be started directly, and cmd.exe has its own quoting

function batchFile(cmd, cwd, env) {
  const key = name => Object.keys(env).find(k => k.toUpperCase() === name);
  const exts = String(env[key('PATHEXT')] || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const hasSep = /[\\/]/.test(cmd);
  const dirs = hasSep ? [cwd] : [cwd].concat(String(env[key('PATH')] || '').split(';').filter(Boolean));
  for (const dir of dirs) {
    const base = path.resolve(dir, cmd);
    const candidates = path.extname(base) ? [base] : [];
    for (const ext of exts) {
      candidates.push(base + ext);
    }
    for (const candidate of candidates) {
      if (isFile(candidate)) {
        return /\.(cmd|bat)$/i.test(candidate) ? candidate : null;
      }
    }
  }
  return null;
}

const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

function cmdQuote(arg, twice) {
  let s = String(arg);
  s = s.replace(/(\\*)"/g, '$1$1\\"');                // backslashes before a quote are doubled, the quote is escaped
  s = s.replace(/(\\*)$/, '$1$1');                    // and so are backslashes at the end, before the closing quote
  s = '"' + s + '"';
  s = s.replace(CMD_META, '^$1');
  if (twice) {
    s = s.replace(CMD_META, '^$1');                   // npm's shims hand the arguments to cmd.exe a second time
  }
  return s;
}

// Starts the job's command with its output going straight into the log file.
function launch(job, dir, logFd) {
  const env = { ...process.env, JOB_ID: job.id, JOB_DIR: dir };
  if (env.PYTHONUNBUFFERED === undefined) {
    env.PYTHONUNBUFFERED = '1';
  }
  // Elsewhere than Windows the process leads its own group, so kill can stop the whole tree. On Windows it is not detached:
  // it gets one hidden console that everything it starts shares, so no window ever flashes on the screen.
  const options = { cwd: job.cwd, env, stdio: ['ignore', logFd, logFd], windowsHide: true, detached: !WINDOWS };
  if (WINDOWS) {
    const batch = batchFile(job.cmd, job.cwd, env);
    if (batch) {
      const shim = /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/i.test(batch);
      const line = [path.normalize(batch).replace(CMD_META, '^$1')].concat(job.args.map(a => cmdQuote(a, shim))).join(' ');
      const shell = process.env.comspec || 'cmd.exe';
      return spawn(shell, ['/d', '/s', '/c', '"' + line + '"'], { ...options, windowsVerbatimArguments: true });
    }
  }
  return spawn(job.cmd, job.args, options);
}

// ---- the supervisor: one small process per job. It starts the command, follows the log, keeps status.json current and
// records the end. It prints nothing.

function supervise(dir) {
  const F = files(dir);
  const job = readJSON(F.job);
  const startedMs = Date.parse(job.started);
  const st = { id: job.id, name: job.name, state: 'running', exit: null, started: job.started, ended: null, seconds: 0, progress: null, last: '' };
  const reader = { fd: fs.openSync(F.log, 'r'), offset: 0, decoder: new StringDecoder('utf8'), rest: '' };
  let child = null;
  let timer = null;
  let wrote = 0;
  let dirty = false;
  let over = false;

  // Writes the status; false when it could not be written. A status.json that cannot be replaced, because another program
  // holds it open (a virus scanner, a backup, someone following the file), must never stop the job: the status is then
  // written into the file in place, and if that fails too it is tried again at the next look.
  function save(patienceMs = 0) {
    st.seconds = seconds(startedMs, Date.now());
    const giveUp = Date.now() + patienceMs;
    for (;;) {
      let written = false;
      try {
        writeJSON(F.status, st, 8);
        written = true;
      } catch (e) {
        try {
          fs.writeFileSync(F.status, JSON.stringify(st) + '\n');
          written = true;
        } catch (e2) {
          written = false;
        }
      }
      if (written) {
        wrote = Date.now();
        dirty = false;
        return true;
      }
      if (Date.now() >= giveUp) {
        return false;
      }
      sleep(25);
    }
  }

  // Reads what the job wrote since the last look.
  function drain(final) {
    let changed = false;
    const size = fs.fstatSync(reader.fd).size;
    while (reader.offset < size) {
      const buf = Buffer.alloc(Math.min(size - reader.offset, 1048576));
      const got = fs.readSync(reader.fd, buf, 0, buf.length, reader.offset);
      if (got <= 0) {
        break;
      }
      reader.offset += got;
      const lines = splitLines(reader.rest + reader.decoder.write(buf.subarray(0, got)));
      reader.rest = lines.pop().slice(-65536);
      for (const line of lines) {
        if (note(st, line)) {
          changed = true;
        }
      }
    }
    if (final && reader.rest) {
      if (note(st, reader.rest)) {
        changed = true;
      }
      reader.rest = '';
    }
    return changed;
  }

  function finish(state, exit, say) {
    if (over) {
      return;
    }
    over = true;
    if (timer) {
      clearInterval(timer);
    }
    try {
      drain(true);
    } catch (e) {
      // the log could not be read: the end is recorded all the same
    }
    st.state = state;
    st.exit = exit;
    if (say) {
      st.last = cut(say);
    }
    st.ended = stamp();
    // The end is the one record that must not be lost.
    if (!save(END_MS)) {
      try {
        writeJSON(F.end, st);                         // status.json stayed out of reach: status reads the end from here
      } catch (e) {
        // the folder cannot be written at all: status will say that no end was recorded
      }
    }
    process.exit(0);
  }

  process.on('uncaughtException', e => {
    try {
      fs.writeFileSync(path.join(dir, 'supervisor.err'), String((e && e.stack) || e) + '\n');
    } catch (e2) {
      // nothing more can be done
    }
    if (child && child.pid) {
      killTree(child.pid);
    }
    finish('failed', null, 'the supervisor failed: ' + String((e && e.message) || e));
  });
  for (const signal of ['SIGINT', 'SIGHUP']) {
    process.on(signal, () => {});                     // a closing terminal must not take the supervisor with it
  }

  writeJSON(F.job, { ...job, supervisor: process.pid });
  const logFd = fs.openSync(F.log, 'a');
  try {
    child = launch(job, dir, logFd);
  } catch (e) {
    fs.closeSync(logFd);
    finish('failed', null, 'could not start ' + job.cmd + ': ' + e.message);
    return;
  }
  fs.closeSync(logFd);
  child.on('error', e => {
    if (!child.pid) {
      finish('failed', null, 'could not start ' + job.cmd + ': ' + e.message);
    }
  });
  child.on('exit', (code, signal) => {
    if (fs.existsSync(F.marker)) {
      // The caller of kill escalates if the group ignores SIGTERM. Keep reporting running until it is gone.
      const ended = () => {
        if (groupAlive(child.pid)) {
          setTimeout(ended, 100);
        } else {
          finish('killed', code, null);
        }
      };
      ended();
    } else if (code === 0) {
      finish('done', 0, null);
    } else if (code === null) {
      drain(true);
      finish('failed', null, 'ended by signal ' + signal + (st.last ? ': ' + st.last : ''));
    } else {
      finish('failed', code, null);
    }
  });
  if (!child.pid) {
    return;                                           // the error event follows
  }
  try {
    writeJSON(F.job, { ...job, pid: child.pid, supervisor: process.pid });
  } catch (e) {
    // Without its pid on record the job could be neither followed nor killed: it is stopped now, and that is said.
    killTree(child.pid);
    finish('failed', null, 'could not record the process id, so the command was stopped: ' + e.message);
    return;
  }
  save();
  timer = setInterval(() => {
    if (over) {
      return;
    }
    if (drain(false)) {
      dirty = true;
    }
    const age = Date.now() - wrote;
    if ((dirty && age >= WRITE_MS) || age >= BEAT_MS) {
      if (!save() && !isDir(dir)) {
        // The job's folder was removed: nobody can ask about this job or stop it by its id any more, so it ends here.
        over = true;
        clearInterval(timer);
        killTree(child.pid);
        process.exit(1);
      }
    }
  }, POLL_MS);
}

// ---- the truth about a job, also when its supervisor is gone

// Returns {st, witness, child}: the status object; whether a living supervisor vouches for it; and, without one, whether the
// job's own process is alive (true, false, or null when it cannot be told).
function verdict(dir) {
  const F = files(dir);
  let st = readStatus(dir);
  if (st.state !== 'running') {
    return { st, witness: false, child: false };
  }
  let job = readJob(dir);
  let startedMs = Date.parse(st.started);
  if (!Number.isFinite(startedMs)) {
    startedMs = fs.statSync(F.job).mtimeMs;           // a start that cannot be read as a time: the record's own age will do
  }
  const fresh = () => {
    try {
      return Date.now() - fs.statSync(F.status).mtimeMs < STALE_MS;
    } catch (e) {
      return false;
    }
  };
  let witness = false;
  if (!job.supervisor) {
    witness = fresh();                                // it is still starting
  } else if (job.supervisor !== process.pid && pidExists(job.supervisor)) {
    witness = fresh();                                // (a supervisor pid that is now this very process was used again)
    for (let waited = 0; !witness && waited < GRACE_MS; waited += 250) {
      sleep(250);
      witness = fresh();
    }
  }
  if (witness) {
    return { st: { ...st, seconds: seconds(startedMs, Date.now()) }, witness: true, child: true };
  }

  // No supervisor. It may have recorded the end and left between the two looks.
  st = readStatus(dir);
  if (st.state !== 'running') {
    return { st, witness: false, child: false };
  }
  // Or it recorded the end beside a status.json that was held by another program.
  const beside = readEnd(dir);
  if (beside) {
    try {
      writeJSON(F.status, beside);
    } catch (e) {
      // still held: the answer is right all the same
    }
    return { st: beside, witness: false, child: false };
  }
  job = readJob(dir);
  const fromLog = { progress: st.progress, last: st.last };
  for (const line of tailLines(F.log)) {
    note(fromLog, line);
  }
  let child = false;
  if (job.pid && pidExists(job.pid)) {
    child = sameProcess(job.pid, startedMs);
  }
  if (child === false && fs.existsSync(F.marker) && groupAlive(job.pid)) {
    child = null;                                    // the leader is gone but the group has not stopped yet
  }
  if (child !== false) {
    // The job outlived its supervisor: it runs, and that is what is said. Its exit code will never be known.
    return { st: { ...st, ...fromLog, seconds: seconds(startedMs, Date.now()) }, witness: false, child };
  }

  // Gone without a recorded end. The last sign of life is the newest of the status file and the log.
  let endMs = startedMs;
  for (const f of [F.status, F.log]) {
    try {
      endMs = Math.max(endMs, fs.statSync(f).mtimeMs);
    } catch (e) {
      // that file is missing
    }
  }
  const killed = fs.existsSync(F.marker);
  let say = '';
  if (!job.supervisor) {
    say = 'no end was recorded: the supervisor never started, so the command did not run';
  } else if (killed) {
    say = 'killed; the supervisor (pid ' + job.supervisor + ') was already gone, so no exit code was recorded';
  } else {
    say = 'no end was recorded: the supervisor (pid ' + job.supervisor + ') and the process (pid ' + job.pid + ') are gone, exit code unknown';
  }
  const left = leftBehind(job.pid, startedMs, endMs);
  if (left.length) {
    say += left.length === 1 ? '; a process it started still runs' : '; ' + left.length + ' processes it started still run';
    say += ' (pid ' + left.join(', ') + '), to be stopped before this job is started again';
  }
  if (fromLog.last) {
    say += '. Last line: ' + fromLog.last;
  }
  const end = { ...st, state: killed ? 'killed' : 'failed', exit: null, ended: new Date(endMs).toISOString().replace(/\.\d+Z$/, 'Z'),
    seconds: seconds(startedMs, endMs), progress: fromLog.progress, last: cut(say) };
  try {
    if (readStatus(dir).state === 'running') {
      writeJSON(F.status, end);                       // so the file tells the truth to whoever reads it next
    }
  } catch (e) {
    // the folder cannot be written: the answer is still right
  }
  return { st: end, witness: false, child: false };
}

// ---- the commands

function safeName(text) {
  const name = String(text).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return name || 'job';
}

function clock() {
  const d = new Date();
  const two = n => String(n).padStart(2, '0');
  return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds());
}

function start(opt, command) {
  const folder = jobsFolder(opt);
  const cwd = path.resolve(typeof opt.cwd === 'string' && opt.cwd ? opt.cwd : process.cwd());
  if (!isDir(cwd)) {
    fail('no such folder for --cwd: ' + cwd);
  }
  const given = typeof opt.name === 'string' && opt.name ? opt.name : path.basename(command[0]).replace(/\.[A-Za-z0-9]+$/, '');
  const name = safeName(given);
  fs.mkdirSync(folder, { recursive: true });

  // The id is the folder's name. Making the folder is what claims it, so two jobs started in the same second cannot share one.
  let id = '';
  let dir = '';
  for (;;) {
    id = name + '-' + clock() + '-' + crypto.randomBytes(2).toString('hex');
    dir = path.join(folder, id);
    try {
      fs.mkdirSync(dir);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') {
        throw e;
      }
    }
  }
  const F = files(dir);
  const started = stamp();
  // job.json is written last: it is what makes the folder a job, and by then the log and the status are in place.
  fs.writeFileSync(F.log, '');
  writeJSON(F.status, { id, name, state: 'running', exit: null, started, ended: null, seconds: 0, progress: null, last: '' });
  writeJSON(F.job, { id, name, cmd: command[0], args: command.slice(1), cwd, pid: null, started, supervisor: null });

  // Detached, with nothing of the caller's open: the caller can end, or be stopped, and the job goes on.
  const supervisor = spawn(process.execPath, [__filename, '_supervise', dir], { cwd: dir, detached: true, stdio: 'ignore', windowsHide: true });
  supervisor.on('error', () => {});
  supervisor.unref();

  // Wait until the command is really running (or could not be started), so that the answer is true.
  for (let waited = 0; waited < 15000; waited += 50) {
    const st = readStatus(dir);
    if (st.state !== 'running') {
      if (!readJob(dir).pid) {
        return out1({ id, dir, error: st.last }, 1);
      }
      break;
    }
    if (readJob(dir).pid) {
      break;
    }
    sleep(50);
  }
  return out1({ id, dir });
}

function wait(dir, opt) {
  const timeout = opt.timeout === undefined ? DEFAULT_WAIT : Number(opt.timeout);
  if (!Number.isFinite(timeout) || timeout < 0) {
    fail('--timeout is a number of seconds');
  }
  const began = Date.now();
  for (;;) {
    const st = verdict(dir).st;
    if (st.state !== 'running') {
      return out1(st, st.state === 'done' ? 0 : 1);
    }
    const waited = Date.now() - began;
    if (waited >= timeout * 1000) {
      return out1(st, 3);
    }
    const step = waited < 3000 ? 100 : waited < 20000 ? 250 : 1000;
    sleep(Math.min(step, Math.max(1, timeout * 1000 - waited)));
  }
}

function tail(dir, opt) {
  const count = opt.lines === undefined ? 20 : Math.floor(Number(opt.lines));
  if (!Number.isFinite(count) || count < 0) {
    fail('--lines is a number of lines');
  }
  const lines = count > 0 ? tailLines(files(dir).log).slice(-count) : [];
  // A long line (a progress bar, a dump of data) is cut: what tail prints is read by a model, and the whole log is on file.
  const shown = lines.map(line => {
    if (line.length <= TAIL_LINE_MAX) {
      return line;
    }
    const kept = cut(line, TAIL_LINE_MAX);
    return kept + ' ... (' + (line.length - kept.length) + ' more characters, in log.txt)';
  });
  if (shown.length) {
    process.stderr.write(shown.join('\n') + '\n');
  }
  return out1(verdict(dir).st);
}

function list(opt) {
  const folder = jobsFolder(opt);
  const keep = opt.last === undefined ? 30 : Math.floor(Number(opt.last));
  if (!Number.isFinite(keep) || keep < 0) {
    fail('--last is a number of jobs');
  }
  if (opt.state !== undefined && !STATES.includes(opt.state)) {
    fail('--state is one of ' + STATES.join(', ') + ', not "' + opt.state + '"');
  }
  let jobs = [];
  for (const entry of isDir(folder) ? fs.readdirSync(folder) : []) {
    const dir = path.join(folder, entry);
    if (!isFile(files(dir).job)) {
      continue;
    }
    try {
      const st = { ...verdict(dir).st };
      delete st.last;                                 // a list stays short: status <id> has the last line
      jobs.push(st);
    } catch (e) {
      process.stderr.write('skipped ' + entry + ': ' + e.message + '\n');
    }
  }
  if (opt.state !== undefined) {
    jobs = jobs.filter(j => j.state === opt.state);
  }
  jobs.sort((a, b) => (a.started < b.started ? -1 : a.started > b.started ? 1 : a.id < b.id ? -1 : 1));
  const total = jobs.length;
  return out1({ jobs: keep ? jobs.slice(-keep) : [], total });
}

function kill(dir) {
  const F = files(dir);
  const seen = verdict(dir);
  if (seen.st.state !== 'running') {
    return out1(seen.st);                             // it already ended: nothing is touched
  }
  const job = readJob(dir);
  if (!job.pid) {
    fail('the job has no process yet: ask again in a moment');
  }
  if (!seen.witness && seen.child !== true) {
    fail('the supervisor is gone and pid ' + job.pid + ' cannot be shown to be this job: nothing was killed');
  }
  fs.writeFileSync(F.marker, stamp() + '\n');
  killTree(job.pid);
  let st = seen.st;
  for (let waited = 0; waited < 20000; waited += 100) {
    st = verdict(dir).st;
    if (st.state !== 'running' && !groupAlive(job.pid)) {
      return out1(st);
    }
    sleep(100);
  }
  try {
    fs.unlinkSync(F.marker);
  } catch (e) {
    // it is not there
  }
  fail('pid ' + job.pid + ' did not stop');
}

function parse(argv) {
  const at = argv.indexOf('--');
  const head = at < 0 ? argv : argv.slice(0, at);
  const command = at < 0 ? [] : argv.slice(at + 1);
  const pos = [];
  const opt = Object.create(null);
  for (const a of head) {
    if (!a.startsWith('--')) {
      pos.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    if (eq < 0) {
      opt[a.slice(2)] = true;
    } else {
      opt[a.slice(2, eq)] = a.slice(eq + 1);
    }
  }
  return { verb: pos[0], pos: pos.slice(1), opt, command };
}

const USAGE = [
  'job.cjs start --name=<name> [--cwd=dir] -- <command and arguments>',
  'job.cjs status <id> | wait <id> [--timeout=540] | tail <id> [--lines=20] | kill <id>',
  'job.cjs list [--state=running] [--last=30]',
  'all take --project=<project.json> or --dir=<jobs folder>; <id> may be the job folder; options are --name=value, no space',
].join('\n');

// Nothing the caller wrote is ignored. A slip like `--timeout 5` or `--timout=5` would otherwise leave wait at its nine
// minutes, and `--state running` would list every job.
function checkArgs(verb, pos, opt, command) {
  const known = WHERE.concat(OPTIONS[verb]);
  for (const key of Object.keys(opt)) {
    if (!known.includes(key)) {
      fail('unknown option --' + key + ' for ' + verb + ' (it takes ' + known.map(k => '--' + k).join(', ') + ')');
    }
    if (opt[key] === true || opt[key] === '') {
      fail('--' + key + ' needs a value, written --' + key + '=<value> with no space');
    }
  }
  if (verb === 'start' && !command.length) {
    fail('nothing to run: put the command after --, as in  job.cjs start --name=encode -- ffmpeg -i in.mp4 out.mp4');
  }
  if (verb !== 'start' && command.length) {
    fail('only start takes a command after --');
  }
  const takes = verb === 'start' || verb === 'list' ? 0 : 1;
  if (pos.length > takes) {
    const what = takes ? 'one job id' : verb === 'start' ? 'no word before the --' : 'no word';
    fail(verb + ' takes ' + what + ': "' + pos[takes] + '" is one too many (options are written --name=value, with no space)');
  }
}

function main() {
  try {
    return dispatch();
  } catch (e) {
    if (e && e.plain) {
      return out1({ error: e.message }, 1);            // the caller's mistake: the message is enough, no stack
    }
    throw e;
  }
}

function dispatch() {
  const { verb, pos, opt, command } = parse(process.argv.slice(2));
  if (verb === '_supervise') {
    try {
      return supervise(pos[0]);
    } catch (e) {
      // The supervisor could not even begin: leave a record that says why, in place of a status that says "running".
      try {
        const st = readStatus(pos[0]);
        if (st.state === 'running') {
          writeJSON(files(pos[0]).status, { ...st, state: 'failed', ended: stamp(), last: cut('the supervisor failed: ' + String((e && e.message) || e)) });
        }
      } catch (e2) {
        // the job's folder cannot be read or written: status will say that the supervisor never started
      }
      process.exit(1);
    }
  }
  if (!Object.keys(OPTIONS).includes(verb)) {
    process.stderr.write(USAGE + '\n');
    fail(verb ? 'no such command: ' + verb : 'which command? start, status, wait, tail, list or kill');
  }
  checkArgs(verb, pos, opt, command);
  if (verb === 'start') {
    return start(opt, command);
  }
  if (verb === 'list') {
    return list(opt);
  }
  if (verb === 'status') {
    return out1(verdict(jobDir(opt, pos[0])).st);
  }
  if (verb === 'wait') {
    return wait(jobDir(opt, pos[0]), opt);
  }
  if (verb === 'tail') {
    return tail(jobDir(opt, pos[0]), opt);
  }
  return kill(jobDir(opt, pos[0]));
}

run(main);
