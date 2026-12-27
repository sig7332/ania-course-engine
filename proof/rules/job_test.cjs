// job_test.cjs: proves tools/job.cjs (rule 1 of RULES.md, jobs) on this machine.
//
//   node proof/rules/job_test.cjs            runs every case; exit 0 only if all pass
//   node proof/rules/job_test.cjs --keep     leaves the test's job folders in place to look at
//
// It starts real jobs (small Node and Python programs), so it takes about a minute and a half. Jobs of the proof project go
// to proof/work/jobs, the others to proof/work/_job_test and to the system temp folder; all of it is removed when every
// case passes. Nothing is written inside the series the proof project points at, and the test checks that.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ENGINE = path.resolve(__dirname, '..', '..');
const JOB = path.join(ENGINE, 'tools', 'job.cjs');
const PROJECT = path.join(ENGINE, 'proof', 'ania.project.json');
const WORK = path.join(ENGINE, 'proof', 'work');
const SCRATCH = path.join(WORK, '_job_test');
const SPACED_JOBS = path.join(SCRATCH, 'jobs with space');
const SPACED_CWD = path.join(SCRATCH, 'cwd with space');
const PLAIN = path.join(SCRATCH, 'plain project');
const ALONE = path.join(SCRATCH, 'alone');
const FAKE = path.join(SCRATCH, 'fake jobs');
const DAMAGED = path.join(SCRATCH, 'damaged jobs');
const HELD = path.join(SCRATCH, 'held jobs');
const FOREIGN = path.join(SCRATCH, 'trabajos ñandú 日本');
const BAD_PROJECT = path.join(SCRATCH, 'bad project');
const SERIES = path.resolve(ENGINE, '..', 'ania_curso', 'serie');
const KEYS = 'id,name,state,exit,started,ended,seconds,progress,last';
// A pid that no process has or will have. The pid of a process that has just ended will not do for a hand-made job folder:
// Windows gives it to another process within seconds, and a living supervisor pid beside a fresh status reads as running.
const NO_PID = 2147483632;
// Places where a careless tool would leave job folders: none may appear during the test.
const FORBIDDEN = [path.join(SERIES, 'jobs'), path.join(SERIES, 'out', 'jobs'), path.join(SERIES, 'agent-jobs'),
  path.join(ENGINE, 'jobs'), path.join(ENGINE, 'out'), path.join(ENGINE, 'agent-jobs'), path.join(ENGINE, 'tools', 'jobs')];
const forbiddenBefore = FORBIDDEN.map(p => fs.existsSync(p));
const WINDOWS = process.platform === 'win32';
const KEEP = process.argv.includes('--keep');
const P = '--project=' + PROJECT;
const ENV = { ...process.env };
delete ENV.FILM_PROJECT;

let passed = 0;
const failures = [];
const made = [];            // folders of the real jobs this test started
const madeTemp = [];        // folders to remove outside proof/work

function check(name, ok, detail) {
  if (ok) {
    passed++;
    process.stdout.write('ok    ' + name + '\n');
    return;
  }
  failures.push(name);
  process.stdout.write('FAIL  ' + name + (detail === undefined ? '' : '   ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))) + '\n');
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const stampOf = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

function pidExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// Runs the tool and takes its result apart. oneLine: stdout was exactly one line of JSON.
function result(status, stdout, stderr, ms) {
  const lines = stdout.split('\n').filter(l => l.length > 0);
  let out = null;
  try {
    out = JSON.parse(lines[0]);
  } catch (e) {
    out = null;
  }
  if (out && out.dir && out.id && !made.includes(out.dir)) {
    made.push(out.dir);
  }
  return { code: status, out, stdout, stderr, ms, oneLine: lines.length === 1 && stdout === lines[0] + '\n' && out !== null };
}

function tool(args, o = {}) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [o.job || JOB, ...args], { cwd: o.cwd || ENGINE, env: o.env || ENV, encoding: 'utf8', timeout: 120000, windowsHide: true });
  return result(r.status, r.stdout || '', r.stderr || '', Date.now() - t0);
}

function toolAsync(args) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const c = spawn(process.execPath, [JOB, ...args], { cwd: ENGINE, env: ENV, windowsHide: true });
    let stdout = '';
    let stderr = '';
    c.stdout.on('data', d => { stdout += d; });
    c.stderr.on('data', d => { stderr += d; });
    c.on('close', code => resolve(result(code, stdout, stderr, Date.now() - t0)));
  });
}

const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8'));

// Asks the tool until the test says the answer will do (a test may poll; a model must not).
function until(seconds, ask, good) {
  let r = ask();
  for (const end = Date.now() + seconds * 1000; Date.now() < end && !good(r); r = ask()) {
    sleep(150);
  }
  return r;
}

function setUp() {
  fs.rmSync(SCRATCH, { recursive: true, force: true });
  for (const d of [SPACED_JOBS, SPACED_CWD, PLAIN, ALONE, FAKE, DAMAGED, HELD, FOREIGN, BAD_PROJECT]) {
    fs.mkdirSync(d, { recursive: true });
  }
  // A job that reports progress, says other things in between, and ends on a progress line.
  fs.writeFileSync(path.join(SCRATCH, 'progress.cjs'), [
    'const total = Number(process.argv[2]);',
    'const every = Number(process.argv[3]);',
    'let i = 0;',
    'const t = setInterval(() => {',
    '  i++;',
    "  console.log('step ' + i);",
    "  if (i === total) console.log('all steps done');",
    "  console.log('@progress ' + JSON.stringify({ done: i, total }));",
    '  if (i === total) clearInterval(t);',
    '}, every);',
  ].join('\n'));
  // A job with a process of its own under it: kill must take both.
  fs.writeFileSync(path.join(SCRATCH, 'tree.cjs'), [
    "const { spawn } = require('child_process');",
    // On POSIX the leader exits on SIGTERM while the grandchild stays until SIGKILL.
    "spawn(process.execPath, ['-e', \"process.on('SIGTERM', () => {}); console.log('grandchild ' + process.pid); setTimeout(() => {}, 30000)\"], { stdio: 'inherit' });",
    'setTimeout(() => {}, 120000);',
  ].join('\n'));
  fs.writeFileSync(path.join(SPACED_CWD, 'echo args.cjs'), "console.log(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), id: process.env.JOB_ID }));\n");
  fs.writeFileSync(path.join(SPACED_CWD, 'run it.cmd'), '@node "%~dp0echo args.cjs" %*\r\n');
  fs.writeFileSync(path.join(PLAIN, 'project.json'), JSON.stringify({ work: 'built files' }) + '\n');
  fs.copyFileSync(JOB, path.join(ALONE, 'job.cjs'));
  // A caller that starts a job and then stays, so the test can stop the caller's whole tree while the job runs.
  fs.writeFileSync(path.join(SCRATCH, 'caller.cjs'), [
    "const { spawnSync } = require('child_process');",
    "const r = spawnSync(process.execPath, process.argv.slice(2), { encoding: 'utf8' });",
    'process.stdout.write(r.stdout);',
    'setTimeout(() => {}, 120000);',
  ].join('\n'));
}

// ---- the cases

function quickSuccess() {
  const s = tool(['start', P, '--name=quick', '--', 'node', '-e', "console.log('hello world')"]);
  check('start: exit 0, one line of JSON', s.code === 0 && s.oneLine, s);
  check('start: the id is name, date, time and four hex digits', /^quick-\d{8}-\d{6}-[0-9a-f]{4}$/.test(s.out.id), s.out.id);
  check('start: the job folder is <work>/jobs/<id>', s.out.dir === path.join(WORK, 'jobs', s.out.id), s.out.dir);
  check('start: answers at once', s.ms < 10000, s.ms);
  const w = tool(['wait', P, s.out.id]);
  check('quick success: wait exits 0 with one line', w.code === 0 && w.oneLine && w.stderr === '', w);
  check('quick success: state done, exit 0', w.out.state === 'done' && w.out.exit === 0, w.out);
  check('quick success: last is the last line', w.out.last === 'hello world', w.out.last);
  check('quick success: started, ended, seconds, progress', /Z$/.test(w.out.started) && /Z$/.test(w.out.ended) && typeof w.out.seconds === 'number' && w.out.progress === null, w.out);
  check('status object has exactly the contract\'s keys', Object.keys(w.out).join() === KEYS, Object.keys(w.out));
  const job = readJSON(path.join(s.out.dir, 'job.json'));
  check('job.json: id, name, cmd, args, cwd, pid, started', job.id === s.out.id && job.name === 'quick' && job.cmd === 'node' && Array.isArray(job.args) && job.args.length === 2
    && job.cwd === ENGINE && Number.isInteger(job.pid) && job.started === w.out.started, job);
  check('log.txt holds the output', fs.readFileSync(path.join(s.out.dir, 'log.txt'), 'utf8') === 'hello world\n');
  check('status.json on disk is what wait printed', JSON.stringify(readJSON(path.join(s.out.dir, 'status.json'))) === JSON.stringify(w.out));
  const st = tool(['status', P, s.out.id]);
  check('status of a finished job: exit 0, same object', st.code === 0 && st.oneLine && JSON.stringify(st.out) === JSON.stringify(w.out), st);
  return s.out;
}

function failureSeven() {
  const s = tool(['start', P, '--name=bad', '--', 'node', '-e', "console.log('working'); console.error('bad thing'); process.exit(7)"]);
  const w = tool(['wait', P, s.out.id]);
  check('failure: wait exits 1', w.code === 1 && w.oneLine, w);
  check('failure: state failed, exit 7', w.out.state === 'failed' && w.out.exit === 7, w.out);
  check('failure: last is the line from stderr', w.out.last === 'bad thing', w.out.last);
  const st = tool(['status', P, s.out.id]);
  check('failure: status still exits 0 and says failed', st.code === 0 && st.out.state === 'failed' && st.out.exit === 7, st);
}

function longWithProgress() {
  const s = tool(['start', P, '--name=long', '--', 'node', path.join(SCRATCH, 'progress.cjs'), '40', '200']);
  const file = path.join(s.out.dir, 'status.json');
  const r = until(6, () => tool(['status', P, s.out.id]), x => x.out && x.out.progress && x.out.progress.done >= 2);
  check('long job: status while running exits 0, one line', r.code === 0 && r.oneLine, r);
  check('long job: running, with progress read from @progress lines', r.out.state === 'running' && r.out.progress && r.out.progress.done >= 2 && r.out.progress.total === 40, r.out);
  check('long job: last is the last other line, never a progress line', /^step \d+$/.test(r.out.last), r.out.last);
  check('long job: running status has no end yet', r.out.exit === null && r.out.ended === null && r.out.seconds > 0, r.out);
  const before = readJSON(file).progress.done;
  sleep(2200);
  const after = readJSON(file);
  check('long job: status.json moves on by itself, nobody asking', after.state === 'running' && after.progress.done > before, { before, after: after.progress });
  const w1 = tool(['wait', P, s.out.id, '--timeout=1']);
  check('wait with a timeout: exit 3, still running', w1.code === 3 && w1.out.state === 'running', w1);
  check('wait with a timeout: waited about that long', w1.ms >= 900 && w1.ms < 4000, w1.ms);
  check('wait prints one line and no log', w1.oneLine && w1.stderr === '', w1);
  const w0 = tool(['wait', P, s.out.id, '--timeout=0']);
  check('wait --timeout=0: answers at once with exit 3', w0.code === 3 && w0.ms < 3000, w0);
  const w2 = tool(['wait', P, s.out.id]);
  check('second wait: exit 0, done', w2.code === 0 && w2.out.state === 'done' && w2.out.exit === 0, w2);
  check('second wait: final progress 40 of 40', w2.out.progress && w2.out.progress.done === 40 && w2.out.progress.total === 40, w2.out.progress);
  check('a closing progress line does not become last', w2.out.last === 'all steps done', w2.out.last);
  check('seconds is the time the job took', w2.out.seconds >= 7.5 && w2.out.seconds < 30, w2.out.seconds);
  const t = tool(['tail', P, s.out.id, '--lines=3']);
  const shown = t.stderr.split('\n').filter(Boolean);
  check('tail: the last lines on stderr, the status on stdout', t.code === 0 && t.oneLine && t.out.state === 'done' && shown.length === 3
    && shown[2] === '@progress {"done":40,"total":40}' && shown[1] === 'all steps done', { shown, out: t.out });
  const t20 = tool(['tail', P, s.out.id]);
  check('tail: 20 lines by default', t20.stderr.split('\n').filter(Boolean).length === 20, t20.stderr.split('\n').length);
}

async function manyAtOnce() {
  const starts = [];
  for (let i = 0; i < 6; i++) {
    starts.push(toolAsync(['start', P, '--name=twin', '--', 'node', '-e', "console.log('token-" + i + "'); setTimeout(() => console.log('end-" + i + "'), 2500)"]));
  }
  const rs = await Promise.all(starts);
  check('six jobs started at once: all exit 0', rs.every(r => r.code === 0 && r.oneLine), rs.map(r => r.code));
  const ids = rs.map(r => r.out.id);
  check('six jobs started at once: six different ids', new Set(ids).size === 6, ids);
  const seconds = ids.map(id => id.slice(0, -5));
  check('at least two of them began in the same second', new Set(seconds).size < 6, ids);
  const l = tool(['list', P, '--state=running']);
  const running = l.out.jobs.map(j => j.id);
  check('list --state=running shows them while they run', l.code === 0 && l.oneLine && ids.every(id => running.includes(id)), { running, ids });
  check('list entries are status objects without last', l.out.jobs.every(j => j.state === 'running' && !('last' in j) && 'progress' in j && 'seconds' in j), l.out.jobs[0]);
  const ws = await Promise.all(ids.map(id => toolAsync(['wait', P, id])));
  check('six jobs at once: all done', ws.every(w => w.code === 0 && w.out.state === 'done'), ws.map(w => w.out));
  check('six jobs at once: each has its own log', rs.every((r, i) => fs.readFileSync(path.join(r.out.dir, 'log.txt'), 'utf8') === 'token-' + i + '\nend-' + i + '\n'));
  check('six jobs at once: each has its own last line', ws.every((w, i) => w.out.last === 'end-' + i), ws.map(w => w.out.last));
  const l2 = tool(['list', P, '--last=2']);
  check('list --last=2: two entries, total says how many there are', l2.out.jobs.length === 2 && l2.out.total >= 6, l2.out);
  const l3 = tool(['list', P, '--state=running']);
  check('list --state=running is empty of them afterwards', ids.every(id => !l3.out.jobs.some(j => j.id === id)), l3.out);
}

function killOne() {
  const k = tool(['start', P, '--name=victim', '--', 'node', path.join(SCRATCH, 'tree.cjs')]);
  const other = tool(['start', P, '--name=bystander', '--', 'node', '-e', "setTimeout(() => console.log('untouched'), 5000)"]);
  const seen = until(8, () => tool(['status', P, k.out.id]), x => x.out && /^grandchild \d+$/.test(x.out.last));
  const grandchild = Number(String(seen.out.last).split(' ')[1]);
  const pid = readJSON(path.join(k.out.dir, 'job.json')).pid;
  check('kill: the job and its own child process are alive first', pidExists(pid) && pidExists(grandchild), { pid, grandchild, last: seen.out.last });
  const r = tool(['kill', P, k.out.id]);
  check('kill: exit 0, one line, state killed', r.code === 0 && r.oneLine && r.out.state === 'killed' && r.out.ended !== null, r);
  sleep(500);
  check('kill: the whole tree is gone', !pidExists(pid) && !pidExists(grandchild), { pid: pidExists(pid), grandchild: pidExists(grandchild) });
  check('kill: status.json on disk says killed', readJSON(path.join(k.out.dir, 'status.json')).state === 'killed');
  const w = tool(['wait', P, k.out.id]);
  check('kill: wait on a killed job exits 1', w.code === 1 && w.out.state === 'killed', w);
  const again = tool(['kill', P, k.out.id]);
  check('kill again: nothing to do, still killed, exit 0', again.code === 0 && again.out.state === 'killed', again);
  const o = tool(['status', P, other.out.id]);
  check('kill: the other job running at the same time is untouched', o.out.state === 'running' && pidExists(readJSON(path.join(other.out.dir, 'job.json')).pid), o.out);
  const ow = tool(['wait', P, other.out.id]);
  check('kill: the other job ends well', ow.code === 0 && ow.out.state === 'done' && ow.out.last === 'untouched', ow.out);
  const done = tool(['kill', P, other.out.id]);
  check('kill on a job that is done leaves it done', done.code === 0 && done.out.state === 'done', done);
}

function spacesAndQuotes() {
  const tricky = ['two words', '--not-ours=1', '--', 'say "hi" now', 'back\\slash\\', '', "it's", 'a&b|c', '100%', 'tab\there'];
  const s = tool(['start', '--dir=' + SPACED_JOBS, '--cwd=' + SPACED_CWD, '--name=spaced', '--', 'node', 'echo args.cjs', ...tricky]);
  check('folder with a space: start works', s.code === 0 && s.oneLine && s.out.dir === path.join(SPACED_JOBS, s.out.id), s);
  const w = tool(['wait', '--dir=' + SPACED_JOBS, s.out.id]);
  // The line is longer than a status keeps, so it is read from the log.
  const line = fs.readFileSync(path.join(s.out.dir, 'log.txt'), 'utf8').trim();
  let said = null;
  try {
    said = JSON.parse(line);
  } catch (e) {
    said = null;
  }
  check('last is cut to 200 characters', line.length > 200 && w.out.last === line.slice(0, 200), w.out.last);
  check('folder with a space: done', w.code === 0 && w.out.state === 'done', w);
  check('arguments with spaces and quotes arrive whole', said && JSON.stringify(said.args) === JSON.stringify(tricky), line);
  check('--cwd with a space is where the job runs', said && path.resolve(said.cwd) === SPACED_CWD, said);
  check('the job is told its id (JOB_ID)', said && said.id === s.out.id, said);
  const byPath = tool(['status', s.out.dir], { cwd: os.tmpdir() });
  check('status by the job folder alone, from another folder', byPath.code === 0 && byPath.out.id === s.out.id && byPath.out.state === 'done', byPath);
  const l = tool(['list', '--dir=' + SPACED_JOBS]);
  check('list in a folder with a space', l.code === 0 && l.out.total === 1 && l.out.jobs[0].id === s.out.id, l.out);
  const wrong = tool(['status', P, s.out.id]);
  check('a job is not found in another jobs folder', wrong.code === 1 && wrong.out && /no job/.test(wrong.out.error), wrong);

  if (WINDOWS) {
    const plain = ['two words', 'say "hi" now', 'back\\slash\\', "it's", 'a&b|c', '100%', '(x)', 'x^y', '<in>'];
    const b = tool(['start', '--dir=' + SPACED_JOBS, '--cwd=' + SPACED_CWD, '--name=batch', '--', 'run it.cmd', ...plain]);
    const bw = tool(['wait', '--dir=' + SPACED_JOBS, b.out.id]);
    const answer = fs.readFileSync(path.join(b.out.dir, 'log.txt'), 'utf8').trim();
    let heard = null;
    try {
      heard = JSON.parse(answer);
    } catch (e) {
      heard = null;
    }
    check('a .cmd file with a space in its path runs as a job', b.code === 0 && bw.code === 0 && bw.out.state === 'done', { b: b.out, bw: bw.out });
    check('a .cmd file gets its arguments whole', heard && JSON.stringify(heard.args) === JSON.stringify(plain), answer);
  }
}

function crashedSupervisor() {
  const s = tool(['start', P, '--name=orphan', '--', 'node', '-e', "console.log('alive'); setTimeout(() => {}, 120000)"]);
  until(5, () => tool(['status', P, s.out.id]), x => x.out && x.out.last === 'alive');
  const job = readJSON(path.join(s.out.dir, 'job.json'));
  check('crash: the supervisor is its own process', Number.isInteger(job.supervisor) && job.supervisor !== job.pid && pidExists(job.supervisor), job);
  // Stop the supervisor alone (not its tree), as a crash would.
  if (WINDOWS) {
    spawnSync('taskkill', ['/PID', String(job.supervisor), '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    process.kill(job.supervisor, 'SIGKILL');
  }
  for (let waited = 0; waited < 5000 && pidExists(job.supervisor); waited += 100) {
    sleep(100);
  }
  check('crash: the supervisor is gone', !pidExists(job.supervisor));
  sleep(300);
  let st = tool(['status', P, s.out.id]);
  if (st.out.state === 'running') {
    // The job outlived its supervisor. Then "running" must be the truth, and it must turn to failed when the job ends.
    check('crash: running is only said while the job is alive', pidExists(job.pid), st.out);
    try {
      process.kill(job.pid, 'SIGKILL');
    } catch (e) {
      // it ended by itself
    }
    st = until(15, () => tool(['status', P, s.out.id]), x => x.out && x.out.state !== 'running');
  } else {
    check('crash: the job is not said to be running once it is gone', !pidExists(job.pid), st.out);
  }
  check('crash: status says failed, exit unknown', st.code === 0 && st.oneLine && st.out.state === 'failed' && st.out.exit === null && st.out.ended !== null, st.out);
  check('crash: last says what happened and keeps the last line', /no end was recorded/.test(st.out.last) && /supervisor \(pid \d+\)/.test(st.out.last) && /Last line: alive/.test(st.out.last), st.out.last);
  check('crash: the truth is written to status.json', readJSON(path.join(s.out.dir, 'status.json')).state === 'failed');
  const w = tool(['wait', P, s.out.id]);
  check('crash: wait exits 1 at once', w.code === 1 && w.ms < 5000, w);
  const l = tool(['list', P, '--state=failed']);
  check('crash: list shows it as failed', l.out.jobs.some(j => j.id === s.out.id), l.out);
}

// A job folder written by hand. opt: folder (FAKE), started, log, old (a status.json five minutes old), marker (kill was
// asked for), statusText (what status.json holds instead of a running status; null leaves the file out), jobText (the same
// for job.json), end (an object written to end.json).
function fake(id, job, opt = {}) {
  const dir = path.join(opt.folder || FAKE, id);
  fs.mkdirSync(dir, { recursive: true });
  const started = opt.started || stampOf(Date.now() - 60000);
  const record = JSON.stringify({ id, name: 'fake', cmd: 'x', args: [], cwd: dir, started, ...job });
  fs.writeFileSync(path.join(dir, 'job.json'), opt.jobText === undefined ? record : opt.jobText);
  fs.writeFileSync(path.join(dir, 'log.txt'), opt.log || '');
  const running = JSON.stringify({ id, name: 'fake', state: 'running', exit: null, started, ended: null, seconds: 1, progress: null, last: '' });
  if (opt.statusText !== null) {
    fs.writeFileSync(path.join(dir, 'status.json'), opt.statusText === undefined ? running : opt.statusText);
  }
  if (opt.old) {
    const then = new Date(Date.now() - 300000);
    fs.utimesSync(path.join(dir, 'status.json'), then, then);
  }
  if (opt.marker) {
    fs.writeFileSync(path.join(dir, 'killed'), 'x');
  }
  if (opt.end) {
    fs.writeFileSync(path.join(dir, 'end.json'), JSON.stringify(opt.end));
  }
  return dir;
}

// Job folders written by hand, to prove what status says when a supervisor is gone or a pid belongs to someone else.
function madeUpStates() {
  const dead = NO_PID;
  const bornMs = Date.now() - process.uptime() * 1000;                  // when this test process began
  const D = '--dir=' + FAKE;

  const a = fake('gone', { pid: dead, supervisor: dead }, { log: 'one\n@progress {"done":3,"total":9}\nworking\n@progress broken\n' });
  const ra = tool(['status', D, 'gone']);
  check('supervisor and process gone: failed', ra.code === 0 && ra.out.state === 'failed' && ra.out.exit === null, ra.out);
  check('supervisor and process gone: last is clear', /no end was recorded: the supervisor \(pid \d+\) and the process \(pid \d+\) are gone, exit code unknown\. Last line: working$/.test(ra.out.last), ra.out.last);
  check('supervisor and process gone: progress recovered from the log', ra.out.progress && ra.out.progress.done === 3 && ra.out.progress.total === 9, ra.out.progress);
  check('supervisor and process gone: written to status.json', readJSON(path.join(a, 'status.json')).state === 'failed');

  fake('reused-supervisor', { pid: dead, supervisor: process.pid }, { old: true });
  const rb = tool(['status', D, 'reused-supervisor']);
  check('a living pid with a dead heartbeat is not taken for the supervisor', rb.out.state === 'failed' && /no end was recorded/.test(rb.out.last), rb.out);

  fake('before-boot', { pid: process.pid, supervisor: dead }, { started: '2020-01-01T00:00:00Z', old: true });
  const rc = tool(['status', D, 'before-boot']);
  check('a pid in use again after a restart is not taken for the job', rc.out.state === 'failed', rc.out);

  if (os.uptime() > 600) {
    fake('reused-pid', { pid: process.pid, supervisor: dead }, { started: stampOf(bornMs - 300000), old: true });
    const rd = tool(['status', D, 'reused-pid']);
    check('a pid now held by a younger process is not taken for the job', rd.out.state === 'failed', rd.out);
  }

  const e = fake('outlived', { pid: process.pid, supervisor: dead }, { started: stampOf(bornMs), old: true, log: 'still here\n' });
  const re = tool(['status', D, 'outlived']);
  check('a job that outlived its supervisor is said to be running', re.code === 0 && re.out.state === 'running' && re.out.last === 'still here', re.out);
  check('and that is not written as an end', readJSON(path.join(e, 'status.json')).state === 'running');
  const we = tool(['wait', D, 'outlived', '--timeout=1']);
  check('and wait on it gives exit 3', we.code === 3, we);

  fake('never', { pid: null, supervisor: null }, { old: true });
  const rf = tool(['status', D, 'never']);
  check('a supervisor that never started: failed, and last says so', rf.out.state === 'failed' && /never started/.test(rf.out.last), rf.out);

  fake('starting', { pid: null, supervisor: null });
  const rg = tool(['status', D, 'starting']);
  check('a job that is just starting is running', rg.out.state === 'running', rg.out);

  fake('killed-late', { pid: dead, supervisor: dead }, { marker: true });
  const rh = tool(['status', D, 'killed-late']);
  check('kill asked for, supervisor gone: killed', rh.out.state === 'killed', rh.out);

  const lf = tool(['list', D]);
  check('list settles every job', lf.code === 0 && lf.out.jobs.filter(j => j.state === 'running').map(j => j.id).sort().join() === 'outlived,starting', lf.out);
}

function refusalsAndErrors() {
  const none = tool(['start', P, '--name=x', '--', 'no-such-program-xyz', 'arg']);
  check('a command that cannot start: start exits 1 with the reason', none.code === 1 && none.oneLine && none.out.id && /could not start no-such-program-xyz/.test(none.out.error), none);
  const st = tool(['status', P, none.out.id]);
  check('a command that cannot start: status failed, last says why', st.out.state === 'failed' && st.out.exit === null && /could not start/.test(st.out.last), st.out);
  const cases = [
    ['start with nothing after --', ['start', P, '--name=x', '--']],
    ['start without --', ['start', P, '--name=x', 'node', '-v']],
    ['start with a --cwd that does not exist', ['start', P, '--cwd=' + path.join(SCRATCH, 'nowhere'), '--', 'node', '-v']],
    ['start with a --project that does not exist', ['start', '--project=' + path.join(SCRATCH, 'nowhere.json'), '--', 'node', '-v']],
    ['status of an unknown id', ['status', P, 'nope-20200101-000000-0000']],
    ['status with no id', ['status', P]],
    ['status of an id that climbs out of the folder', ['status', P, '..']],
    ['status of a path that is not a job', ['status', path.join(SCRATCH, 'nowhere', 'x')]],
    ['wait with a timeout that is not a number', ['wait', P, none.out.id, '--timeout=soon']],
    ['kill of an unknown id', ['kill', P, 'nope-20200101-000000-0000']],
    ['an unknown command', ['restart', P]],
    ['no command at all', []],
  ];
  for (const [name, args] of cases) {
    const r = tool(args);
    check(name + ': exit 1, one line with an error', r.code === 1 && r.oneLine && typeof r.out.error === 'string' && r.out.error.length > 0, r);
  }
}

function anyProject() {
  // No project anywhere: a folder under the system temp directory.
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'job-test-'));
  madeTemp.push(bare);
  const s = tool(['start', '--name=bare', '--', 'node', '-e', "console.log('no project')"], { cwd: bare });
  const temp = path.join(os.tmpdir(), 'agent-jobs');
  check('no project: the job goes under the system temp folder', s.code === 0 && s.out.dir === path.join(temp, s.out.id), s);
  madeTemp.push(s.out.dir);
  const w = tool(['wait', s.out.id], { cwd: bare });
  check('no project: wait finds it by id', w.code === 0 && w.out.state === 'done' && w.out.last === 'no project', w);
  check('no project: the job ran in the caller\'s folder', fs.realpathSync(readJSON(path.join(s.out.dir, 'job.json')).cwd) === fs.realpathSync(bare));
  const far = tool(['status', P, s.out.id]);
  check('no project: its id is still found when a project is named', far.code === 0 && far.out.state === 'done', far);

  // Any project.json will do: no episodes folder is asked for.
  const built = path.join(PLAIN, 'built files', 'jobs');
  const p = tool(['start', '--name=plain', '--', 'node', '-e', "console.log('plain')"], { cwd: PLAIN });
  check('project.json in the current folder: jobs go to its work folder', p.code === 0 && p.out.dir === path.join(built, p.out.id), p);
  check('project.json in the current folder: done', tool(['wait', p.out.id], { cwd: PLAIN }).out.state === 'done');
  const viaEnv = tool(['list'], { env: { ...ENV, FILM_PROJECT: PLAIN } });
  check('FILM_PROJECT names the project too', viaEnv.code === 0 && viaEnv.out.jobs.some(j => j.id === p.out.id), viaEnv.out);
  const viaFolder = tool(['list', '--project=' + PLAIN]);
  check('--project may be the project\'s folder', viaFolder.out.jobs.some(j => j.id === p.out.id), viaFolder.out);

  // The file alone, copied elsewhere, without the engine's rules.cjs beside it.
  const lone = path.join(ALONE, 'job.cjs');
  const a = tool(['start', '--dir=' + path.join(ALONE, 'jobs'), '--name=alone', '--', 'node', '-e', "console.log('standing alone')"], { job: lone });
  const aw = tool(['wait', '--dir=' + path.join(ALONE, 'jobs'), a.out.id], { job: lone });
  check('job.cjs copied alone into another folder works', a.code === 0 && aw.code === 0 && aw.oneLine && aw.out.last === 'standing alone', { a, aw });
  const ae = tool(['status', '--dir=' + path.join(ALONE, 'jobs'), 'nope'], { job: lone });
  check('job.cjs alone: errors are one line of JSON, exit 1', ae.code === 1 && ae.oneLine && /no job/.test(ae.out.error), ae);
}

function safeNames() {
  const s = tool(['start', P, '--name=my render: ep 1/2? ..\\up "q"', '--', 'node', '-e', '0']);
  check('a name with spaces, slashes and dots gives a safe id', s.code === 0 && /^my-render-ep-1-2-up-q-\d{8}-\d{6}-[0-9a-f]{4}$/.test(s.out.id), s.out);
  check('and the job folder sits directly in the jobs folder', path.dirname(s.out.dir) === path.join(WORK, 'jobs') && path.basename(s.out.dir) === s.out.id, s.out.dir);
  check('and it can be asked for by that id', tool(['wait', P, s.out.id]).out.state === 'done');
  const n = tool(['start', P, '--', 'node', '-e', '0']);
  check('without --name the id is named after the command', /^node-\d{8}-\d{6}-[0-9a-f]{4}$/.test(n.out.id), n.out.id);
  tool(['wait', P, n.out.id]);
}

// The caller, with everything under it, is stopped while the job runs: the job goes on and ends well.
async function survivesItsCaller() {
  const caller = spawn(process.execPath, [path.join(SCRATCH, 'caller.cjs'), JOB, 'start', P, '--name=survivor', '--', 'node', '-e',
    "setTimeout(() => console.log('outlived the caller'), 8000)"], { cwd: ENGINE, env: ENV, windowsHide: true });
  const first = await new Promise(resolve => {
    let text = '';
    caller.stdout.on('data', d => {
      text += d;
      if (text.includes('\n')) {
        resolve(text);
      }
    });
    caller.on('close', () => resolve(text));
  });
  const s = JSON.parse(first);
  const began = Date.now();
  made.push(s.dir);
  if (WINDOWS) {
    spawnSync('taskkill', ['/PID', String(caller.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    caller.kill('SIGKILL');
  }
  sleep(500);
  check('the caller and its tree are stopped', !pidExists(caller.pid));
  const st = tool(['status', P, s.id]);
  check('the job is still running after its caller was stopped', st.out.state === 'running' && pidExists(readJSON(path.join(s.dir, 'job.json')).pid), st.out);
  // The job says nothing for eight seconds. Its status file is still rewritten, which is how a living supervisor is known.
  sleep(Math.max(0, began + 6500 - Date.now()));
  const quiet = readJSON(path.join(s.dir, 'status.json'));
  check('a silent job: status.json is kept current all the same', quiet.state === 'running' && quiet.seconds >= 4.5, quiet);
  const w = tool(['wait', P, s.id]);
  check('and it ends well', w.code === 0 && w.out.state === 'done' && w.out.last === 'outlived the caller', w.out);
}

function pythonProgress() {
  let python = null;
  try {
    python = require(path.join(ENGINE, 'tools', 'lib.cjs')).machine().python;
  } catch (e) {
    python = null;
  }
  if (!python || !fs.existsSync(python)) {
    process.stdout.write('skip  python job (no python in machine.json)\n');
    return;
  }
  const code = 'import time\nprint(\'@progress {"done":1,"total":2}\')\nprint("first")\ntime.sleep(4)\nprint("second")\n';
  // Without -I, Python obeys the PYTHONUNBUFFERED=1 the job is given; -u does the same when -I is used.
  for (const [name, flags] of [['python, plain', ['-X', 'utf8']], ['python -I -u', ['-I', '-X', 'utf8', '-u']]]) {
    const s = tool(['start', P, '--name=py', '--', python, ...flags, '-c', code]);
    const r = until(3, () => tool(['status', P, s.out.id]), x => x.out && x.out.progress);
    check(name + ': progress is seen while the job runs', r.out.state === 'running' && r.out.progress && r.out.progress.done === 1 && r.out.last === 'first', r.out);
    const w = tool(['wait', P, s.out.id]);
    check(name + ': done', w.code === 0 && w.out.last === 'second', w.out);
  }
}

// ---- cases added by the tester: each one is a defect that was found and must not return

// What a careless caller writes. Nothing is ignored: each slip is an error at once, and the error says how to write it.
// Before, `wait <id> --timeout 1` waited the whole nine minutes and `list --state running` listed every job.
function carelessArguments() {
  const D = '--dir=' + SPACED_JOBS;
  const s = tool(['start', D, '--name=slow', '--', 'node', '-e', 'setTimeout(() => {}, 60000)']);
  const before = tool(['list', D]).out.total;
  const id = s.out.id;
  const slips = [
    ['wait <id> --timeout 1 (a space for the =)', ['wait', D, id, '--timeout', '1'], /--timeout=/],
    ['wait <id> 1 (a stray word)', ['wait', D, id, '1'], /one too many/],
    ['wait <id> --timout=1 (a misspelt option)', ['wait', D, id, '--timout=1'], /unknown option --timout/],
    ['wait <id> --timeout= (an empty value)', ['wait', D, id, '--timeout='], /needs a value/],
    ['tail <id> --lines 2', ['tail', D, id, '--lines', '2'], /--lines=/],
    ['list --state running', ['list', D, '--state', 'running'], /--state=/],
    ['list --state=bogus', ['list', D, '--state=bogus'], /one of running, done, failed, killed/],
    ['status <id> --lines=3 (another command\'s option)', ['status', D, id, '--lines=3'], /unknown option --lines/],
    ['status <id> -- node (a command where none belongs)', ['status', D, id, '--', 'node'], /only start/],
    ['start --name x -- node (a space for the =)', ['start', D, '--name', 'x', '--', 'node', '-e', '0'], /--name=/],
    ['start --cwd= -- node (an empty value)', ['start', D, '--cwd=', '--', 'node', '-e', '0'], /needs a value/],
    ['start extra -- node (a stray word)', ['start', D, 'extra', '--', 'node', '-e', '0'], /one too many/],
  ];
  for (const [name, args, says] of slips) {
    const r = tool(args);
    check(name + ': exit 1 at once, and the error says how', r.code === 1 && r.oneLine && says.test(r.out.error) && r.ms < 5000, r);
    check(name + ': no stack on stderr', !/\n\s+at /.test(r.stderr) && r.stderr.length < 400, r.stderr);
  }
  check('no slip started a job', tool(['list', D]).out.total === before, tool(['list', D]).out.total);
  const still = tool(['status', D, id]);
  check('no slip touched the job that was named', still.out.state === 'running', still.out);
  const k = tool(['kill', D, id]);
  check('and it can still be killed', k.code === 0 && k.out.state === 'killed', k.out);
  const unknown = tool(['status', D, 'nope']);
  check('an unknown id: the error is the whole answer, no stack', unknown.code === 1 && unknown.oneLine && !/\n\s+at /.test(unknown.stderr), unknown.stderr);
}

// tail is read by a model: a job that prints very long lines (a progress bar, a dump) must not cost a quarter of a
// megabyte. Before, the last 20 lines were printed whole.
function tailStaysShort() {
  const s = tool(['start', P, '--name=wide', '--', 'node', '-e', "for (let i = 0; i < 30; i++) console.log(i + ' ' + 'x'.repeat(5000))"]);
  const w = tool(['wait', P, s.out.id]);
  check('very long lines: wait still prints one short line', w.code === 0 && w.oneLine && w.stdout.length < 600, w.stdout.length);
  const t = tool(['tail', P, s.out.id]);
  const shown = t.stderr.split('\n').filter(Boolean);
  check('very long lines: tail shows 20 lines, each under 500 characters', shown.length === 20 && shown.every(l => l.length < 500), shown.map(l => l.length));
  check('very long lines: tail says how much was cut and where it is', shown.every(l => /\.\.\. \(4\d\d\d more characters, in log\.txt\)$/.test(l))
    && shown[19].startsWith('29 xxxx'), shown[19]);
  check('very long lines: the log on file is whole', fs.statSync(path.join(s.out.dir, 'log.txt')).size > 150000);
  const short = tool(['tail', P, s.out.id, '--lines=0']);
  check('tail --lines=0 shows nothing but the status', short.code === 0 && short.oneLine && short.stderr === '', short.stderr.length);
}

// A status.json that is not a status: cut short by a power loss, emptied, edited by hand, or gone. It is not believed and
// not printed: the status is worked out again. Before, `[]` was printed as the status with exit 0 and list held `{}`.
function damagedRecords() {
  const dead = NO_PID;
  const D = '--dir=' + DAMAGED;
  const log = 'one\n@progress {"done":2,"total":5}\nlast words\n';
  const broken = [['cut short', '{"id":"x","na'], ['empty', ''], ['a list', '[]\n'], ['missing', null]];
  for (const [what, text] of broken) {
    const id = 'damaged-' + what.replace(/ /g, '-');
    const dir = fake(id, { pid: dead, supervisor: dead }, { folder: DAMAGED, log, statusText: text });
    const r = tool(['status', D, id]);
    check('status.json ' + what + ': failed, exit 0, one line that says why', r.code === 0 && r.oneLine && r.out.state === 'failed' && r.out.id === id
      && /no end was recorded/.test(r.out.last) && /Last line: last words$/.test(r.out.last), r);
    check('status.json ' + what + ': all nine keys, progress from the log', Object.keys(r.out).join() === KEYS && r.out.progress && r.out.progress.done === 2
      && r.out.progress.total === 5, r.out);
    let onFile = null;
    try {
      onFile = readJSON(path.join(dir, 'status.json'));
    } catch (e) {
      onFile = null;
    }
    check('status.json ' + what + ': the file is a status again', onFile && onFile.state === 'failed' && onFile.id === id, onFile);
    const w = tool(['wait', D, id, '--timeout=0']);
    check('status.json ' + what + ': wait exits 1', w.code === 1 && w.oneLine && w.out.state === 'failed', w);
  }
  const l = tool(['list', D]);
  check('list: every entry is a status, nothing is skipped', l.code === 0 && l.out.total === broken.length && l.stderr === ''
    && l.out.jobs.every(j => typeof j.id === 'string' && j.state === 'failed'), { out: l.out, err: l.stderr });

  // The end written beside a status.json that could not be replaced (see heldStatusFile) is read, and put in its place.
  const started = stampOf(Date.now() - 60000);
  const end = { id: 'end-beside', name: 'fake', state: 'done', exit: 0, started, ended: stampOf(Date.now() - 50000), seconds: 10, progress: { done: 9, total: 9 }, last: 'all good' };
  const e = fake('end-beside', { pid: dead, supervisor: dead }, { folder: DAMAGED, started, end });
  const re = tool(['status', D, 'end-beside']);
  check('end.json beside a status that says running: the end is believed', re.code === 0 && JSON.stringify(re.out) === JSON.stringify(end), re.out);
  check('end.json: status.json is put right', readJSON(path.join(e, 'status.json')).state === 'done');
  check('end.json: wait exits 0', tool(['wait', D, 'end-beside']).code === 0);
  fake('end-not-an-end', { pid: dead, supervisor: dead }, { folder: DAMAGED, started, end: { ...end, id: 'end-not-an-end', state: 'running' } });
  const rn = tool(['status', D, 'end-not-an-end']);
  check('an end.json that does not say how the job ended is not believed', rn.out.state === 'failed' && /no end was recorded/.test(rn.out.last), rn.out);

  fake('not-a-job', {}, { folder: DAMAGED, jobText: '[]\n', statusText: null });
  const nj = tool(['status', D, 'not-a-job']);
  check('a job.json that is not a job record: exit 1, one line', nj.code === 1 && nj.oneLine && /not a job/.test(nj.out.error), nj);

  // A job that runs, whose status.json is damaged under it: still running, and its end is recorded as usual.
  const s = tool(['start', D, '--name=live', '--', 'node', '-e',
    "console.log('@progress {\"done\":1,\"total\":2}'); console.log('speaking'); setTimeout(() => console.log('finished'), 7000)"]);
  until(5, () => tool(['status', D, s.out.id]), x => x.out && x.out.last === 'speaking');
  fs.writeFileSync(path.join(s.out.dir, 'status.json'), '{"id":');
  const r = tool(['status', D, s.out.id]);
  check('a running job whose status.json was damaged: running, progress and last from the log', r.code === 0 && r.oneLine && r.out.state === 'running'
    && r.out.last === 'speaking' && r.out.progress && r.out.progress.done === 1, r);
  const w = tool(['wait', D, s.out.id]);
  check('and its end is recorded as usual', w.code === 0 && w.out.state === 'done' && w.out.last === 'finished'
    && readJSON(path.join(s.out.dir, 'status.json')).state === 'done', w.out);
}

// Windows only: another program holds status.json open, as a virus scanner, a backup or someone following the file does.
// Before, the supervisor could not replace the file for a second, took that for a fatal error and killed a healthy job.
// holdFile() opens the file so that nobody else can read, write or replace it, for that many seconds.
function holdFile(file, seconds) {
  const script = [
    '$f = $null',
    'for ($i = 0; $i -lt 100 -and -not $f; $i++) { try { $f = [System.IO.File]::Open(\'' + file.replace(/'/g, "''") + '\', \'Open\', \'Read\', \'None\') } catch { Start-Sleep -Milliseconds 50 } }',
    'if (-not $f) { \'failed\'; exit 1 }',
    '\'held\'',
    'Start-Sleep -Seconds ' + seconds,
    '$f.Close()',
    '\'released\'',
  ].join('; ');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
  const state = { child, said: '' };
  child.stdout.on('data', d => { state.said += d; });
  state.done = new Promise(resolve => child.on('close', resolve));
  return state;
}

async function heldStatusFile() {
  if (!WINDOWS) {
    process.stdout.write('skip  status.json held by another program (elsewhere than Windows a held file can still be replaced)\n');
    return;
  }
  const D = '--dir=' + HELD;
  const s = tool(['start', D, '--name=held', '--', 'node', '-e', "let i = 0; setInterval(() => { i++; console.log('tick ' + i); if (i >= 9) process.exit(0); }, 1000)"]);
  const h = holdFile(path.join(s.out.dir, 'status.json'), 4);
  await h.done;
  check('status.json held for 4 s: the hold was taken while the job ran', /held/.test(h.said) && /released/.test(h.said), h.said);
  const r = tool(['status', D, s.out.id]);
  check('status.json held for 4 s: the job is still running, its process alive', r.out.state === 'running' && pidExists(readJSON(path.join(s.out.dir, 'job.json')).pid), r.out);
  const w = tool(['wait', D, s.out.id]);
  check('status.json held for 4 s: the job ends well, with its exit code', w.code === 0 && w.out.state === 'done' && w.out.exit === 0 && w.out.last === 'tick 9', w.out);
  check('status.json held for 4 s: every line of the job is in the log', fs.readFileSync(path.join(s.out.dir, 'log.txt'), 'utf8').split('\n').filter(Boolean).length === 9);
  check('status.json held for 4 s: the supervisor left no error file', !fs.existsSync(path.join(s.out.dir, 'supervisor.err')), fs.readdirSync(s.out.dir));
}

// The same, with the file held from before the job's end until long after: the end cannot be written into status.json at
// all. It goes to end.json and is not lost. This takes half a minute, so it begins before the other cases and is checked
// after them.
function heldPastTheEndBegins() {
  if (!WINDOWS) {
    return null;
  }
  const D = '--dir=' + HELD;
  const s = tool(['start', D, '--name=heldlong', '--', 'node', '-e',
    "console.log('@progress {\"done\":3,\"total\":3}'); setTimeout(() => { console.log('ending with three'); process.exit(3); }, 8000)"]);
  return { D, s, hold: holdFile(path.join(s.out.dir, 'status.json'), 32) };
}

async function heldPastTheEndIsChecked(begun) {
  if (!begun) {
    return;
  }
  const { D, s, hold } = begun;
  await hold.done;
  check('status.json held past the end: the hold was taken while the job ran', /held/.test(hold.said) && /released/.test(hold.said), hold.said);
  check('status.json held past the end: the end went to end.json', fs.existsSync(path.join(s.out.dir, 'end.json')), fs.readdirSync(s.out.dir));
  const r = tool(['status', D, s.out.id]);
  check('status.json held past the end: status says how it ended, exit code and all', r.code === 0 && r.out.state === 'failed' && r.out.exit === 3
    && r.out.last === 'ending with three' && r.out.progress && r.out.progress.done === 3, r.out);
  check('status.json held past the end: status.json is put right once it is free', readJSON(path.join(s.out.dir, 'status.json')).exit === 3);
  const w = tool(['wait', D, s.out.id]);
  check('status.json held past the end: wait exits 1 with the same object', w.code === 1 && JSON.stringify(w.out) === JSON.stringify(r.out), w.out);
}

// Windows only: a supervisor stopped from outside takes the job's own process with it, but not what that process had
// started (here the program behind a .cmd file). Before, the status said only that the process was gone, while the work
// went on unseen. Now it names what is still running.
function crashLeavesAProcess() {
  if (!WINDOWS) {
    process.stdout.write('skip  a process left behind by a crashed job (the question is only asked on Windows)\n');
    return;
  }
  const D = '--dir=' + SPACED_JOBS;
  fs.writeFileSync(path.join(SPACED_CWD, 'slow one.cmd'), '@node -e "console.log(process.pid); setTimeout(() => {}, 120000)"\r\n');
  const s = tool(['start', D, '--cwd=' + SPACED_CWD, '--name=leaves', '--', 'slow one.cmd']);
  const seen = until(8, () => tool(['status', D, s.out.id]), x => x.out && /^\d+$/.test(x.out.last));
  const program = Number(seen.out.last);
  const job = readJSON(path.join(s.out.dir, 'job.json'));
  try {
    check('left behind: the .cmd file\'s program is a process of its own', program > 0 && program !== job.pid && pidExists(program), { program, job });
    spawnSync('taskkill', ['/PID', String(job.supervisor), '/F'], { windowsHide: true, stdio: 'ignore' });
    for (let waited = 0; waited < 5000 && (pidExists(job.supervisor) || pidExists(job.pid)); waited += 100) {
      sleep(100);
    }
    const st = tool(['status', D, s.out.id]);
    check('left behind: the job is failed, its own process gone, the program still alive', st.code === 0 && st.out.state === 'failed' && !pidExists(job.pid)
      && pidExists(program), st.out);
    check('left behind: last names the process that still runs', st.out.last.includes('a process it started still runs (pid ' + program + ')'), st.out.last);
    check('left behind: that is on file too', readJSON(path.join(s.out.dir, 'status.json')).last === st.out.last);
  } finally {
    try {
      process.kill(program);
    } catch (e) {
      // it is already gone
    }
  }
}

// Terminal escapes are not what the job said, and a cut never leaves half of a character.
function oddOutput() {
  const a = tool(['start', P, '--name=title', '--', 'node', '-e', "console.log('\\x1b]0;window title\\x07\\x1b[32mgreen words\\x1b[0m')"]);
  const wa = tool(['wait', P, a.out.id]);
  check('a window title and colour codes are not part of last', wa.out.last === 'green words', wa.out.last);
  const b = tool(['start', P, '--name=pair', '--', 'node', '-e', "console.log('x'.repeat(199) + '\\u{1F3AC}' + 'tail')"]);
  const wb = tool(['wait', P, b.out.id]);
  check('last is not cut in the middle of a character', wb.out.last === 'x'.repeat(199), { length: wb.out.last.length, end: wb.stdout.slice(-30) });
  const c = tool(['start', P, '--name=bytes', '--', 'node', '-e', "process.stdout.write(Buffer.from([0xff, 0xfe, 0x00, 0x41, 0x0a])); console.log('after bytes')"]);
  const wc = tool(['wait', P, c.out.id]);
  check('bytes that are not text do not break the status', wc.code === 0 && wc.oneLine && wc.out.last === 'after bytes', wc);
}

// A project.json that is not a project file gives a plain error that names it.
function brokenProjectFile() {
  const file = path.join(BAD_PROJECT, 'project.json');
  const cases = [['null', 'null\n', /not a project file/], ['a list', '[]\n', /not a project file/], ['a number for work', '{"work": 5}\n', /"work" must be a path/],
    ['cut short', '{"work": ', /cannot read/]];
  for (const [what, text, says] of cases) {
    fs.writeFileSync(file, text);
    const r = tool(['list', '--project=' + BAD_PROJECT]);
    check('project.json ' + what + ': exit 1, one line that names the file', r.code === 1 && r.oneLine && says.test(r.out.error) && r.out.error.includes(file)
      && !/\n\s+at /.test(r.stderr), r);
    const s = tool(['start', '--project=' + file, '--', 'node', '-e', '0']);
    check('project.json ' + what + ': start runs nothing', s.code === 1 && s.oneLine && says.test(s.out.error) && !s.out.id, s);
  }
  check('a broken project file: no folder was made beside it', fs.readdirSync(BAD_PROJECT).join() === 'project.json', fs.readdirSync(BAD_PROJECT));
}

// Folders and arguments with letters that are not ASCII.
function foreignLetters() {
  const D = '--dir=' + FOREIGN;
  const words = ['añadir señal', '日本語', 'emoji 🎬', 'façade'];
  const s = tool(['start', D, '--cwd=' + FOREIGN, '--name=año nuevo', '--', 'node', '-e', 'console.log(JSON.stringify({ args: process.argv.slice(1), cwd: process.cwd() }))', ...words]);
  check('folder with ñ and 日本: start works', s.code === 0 && s.oneLine && s.out.dir === path.join(FOREIGN, s.out.id), s);
  check('a name with ñ gives an id of plain letters', /^a-o-nuevo-\d{8}-\d{6}-[0-9a-f]{4}$/.test(s.out.id), s.out.id);
  const w = tool(['wait', D, s.out.id]);
  let said = null;
  try {
    said = JSON.parse(fs.readFileSync(path.join(s.out.dir, 'log.txt'), 'utf8'));
  } catch (e) {
    said = null;
  }
  check('folder with ñ and 日本: done', w.code === 0 && w.out.state === 'done', w);
  check('arguments with ñ, 日本語 and an emoji arrive whole', said && JSON.stringify(said.args) === JSON.stringify(words), said);
  check('--cwd with ñ and 日本 is where the job runs', said && path.resolve(said.cwd) === FOREIGN, said);
  const l = tool(['list', D]);
  check('list in a folder with ñ and 日本', l.code === 0 && l.out.jobs.some(j => j.id === s.out.id), l.out);
  if (WINDOWS) {
    fs.writeFileSync(path.join(FOREIGN, 'corre año.cmd'), '@node -e "console.log(JSON.stringify(process.argv.slice(1)))" %*\r\n');
    const args = ['señal ñ', 'a b', '100%', '!x!', '%PATH%', 'q"q'];
    const b = tool(['start', D, '--cwd=' + FOREIGN, '--name=cmd', '--', 'corre año.cmd', ...args]);
    const bw = tool(['wait', D, b.out.id]);
    check('a .cmd file with ñ in its name gets arguments with ñ, %, ! and quotes whole', bw.code === 0 && bw.out.last === JSON.stringify(args), bw.out);
  }
}

// A job may start a job (a script that queues the next step). The inner one goes on after the outer one has ended.
function jobStartsJob() {
  const D = '--dir=' + SPACED_JOBS;
  const outer = tool(['start', D, '--name=outer', '--', 'node', JOB, 'start', D, '--name=inner', '--', 'node', '-e', "setTimeout(() => console.log('inner finished'), 4000)"]);
  const ow = tool(['wait', D, outer.out.id]);
  let inner = null;
  try {
    inner = JSON.parse(fs.readFileSync(path.join(outer.out.dir, 'log.txt'), 'utf8'));
    made.push(inner.dir);
  } catch (e) {
    inner = null;
  }
  check('a job that starts a job: the outer one is done, and printed the inner id', ow.code === 0 && ow.out.state === 'done' && inner && /^inner-/.test(inner.id), ow.out);
  if (!inner) {
    return;
  }
  const still = tool(['status', D, inner.id]);
  check('a job that starts a job: the inner one runs on after the outer one ended', still.out.state === 'running', still.out);
  const iw = tool(['wait', D, inner.id]);
  check('a job that starts a job: the inner one ends well', iw.code === 0 && iw.out.state === 'done' && iw.out.last === 'inner finished', iw.out);
}

// Everything the tool made is in one of three places, and nothing appeared where a careless tool would put it.
function nothingOutside() {
  const allowed = [path.join(WORK, 'jobs'), SCRATCH, path.join(os.tmpdir(), 'agent-jobs')];
  const inside = (dir, root) => !path.relative(root, dir).startsWith('..') && !path.isAbsolute(path.relative(root, dir));
  const stray = made.filter(dir => !allowed.some(root => inside(dir, root)));
  check('every job folder is under the work folder, the test folder or the system temp folder', made.length >= 25 && stray.length === 0, stray);
  const appeared = FORBIDDEN.filter((p, i) => fs.existsSync(p) && !forbiddenBefore[i]);
  check('no jobs folder appeared in the series or in the engine', appeared.length === 0, appeared);
}

// Stops anything this test left running and removes what it made.
function cleanUp(all) {
  for (const dir of made) {
    try {
      if (readJSON(path.join(dir, 'status.json')).state === 'running') {
        tool(['kill', dir]);
      }
    } catch (e) {
      // that folder is not a job any more
    }
  }
  if (!all || KEEP) {
    return;
  }
  sleep(300);
  const inside = (dir, root) => !path.relative(root, dir).startsWith('..');
  for (const dir of made.concat(madeTemp)) {
    if (inside(dir, path.join(WORK, 'jobs')) || inside(dir, os.tmpdir())) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
  fs.rmSync(SCRATCH, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

async function main() {
  setUp();
  let begun = null;
  try {
    begun = heldPastTheEndBegins();
  } catch (e) {
    check('heldPastTheEndBegins ran to its end', false, String((e && e.stack) || e));
  }
  const cases = [quickSuccess, failureSeven, longWithProgress, manyAtOnce, killOne, spacesAndQuotes, crashedSupervisor, madeUpStates,
    refusalsAndErrors, anyProject, safeNames, survivesItsCaller, pythonProgress,
    carelessArguments, tailStaysShort, damagedRecords, heldStatusFile, crashLeavesAProcess, oddOutput, brokenProjectFile, foreignLetters, jobStartsJob,
    () => heldPastTheEndIsChecked(begun), nothingOutside];
  for (const run of cases) {
    try {
      await run();
    } catch (e) {
      check((run.name || 'heldPastTheEndIsChecked') + ' ran to its end', false, String((e && e.stack) || e));
    }
  }
  cleanUp(failures.length === 0);
  process.stdout.write('\n' + passed + ' passed, ' + failures.length + ' failed\n');
  if (failures.length) {
    process.stdout.write('failed: ' + failures.join(' | ') + '\n');
    process.stdout.write('the job folders were left in place: ' + path.join(WORK, 'jobs') + ' and ' + SCRATCH + '\n');
  }
  process.exit(failures.length ? 1 : 0);
}

main();
