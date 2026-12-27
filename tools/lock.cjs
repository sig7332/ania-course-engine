// Locks: one holder at a time for something a computer has only one of (the capture uses the whole graphics card).
//
//   node tools/lock.cjs status [--name=capture] [--dir=<locks folder>]
//       -> {"locks":[{"name","held":true,"id","owner","pid","host","at","alive":true|false|null,"advice"}]}
//   node tools/lock.cjs run --name=capture --owner="e13_3.2 en" [--queue] [--poll=15] [--wait=<seconds>] [--dir=..] -- <command ...>
//       takes the lock, runs the command, gives the lock back. Exit code: the command's own; 2 when the lock is held and
//       --queue was not given ({"refused"}); 3 when --wait ran out while queued ({"waiting"}).
//   node tools/lock.cjs release --name=capture --id=<the id written in the lock> [--dir=..]
//       a person's decision after looking, never a tool's: the id inside the lock must be given, so a lock cannot be
//       released by a command that was typed without reading it.
//
// What the course series learned (lab/understand/pipeline.json, "Locks"):
//   - A lock is a FILE CREATED EXCLUSIVELY (the system refuses a second creation), with its owner written inside:
//     {id, owner, pid, host, at, cmd}. Two tools that try at the same moment cannot both get it.
//   - It is NEVER cleared by guessing. Not from a process id (ids are reused, and the holder may be on another computer
//     that shares the folder), not from an age (a capture of a long film holds it for hours). `status` says whether the
//     process that took it is still running on this computer, as ADVICE for the person who then releases it by its id.
//   - The holder checks that the lock is still its own before it gives it back: a lock that someone released and another
//     took in the meantime is not removed ("lost lock", exit 1).
//   - --queue waits for the lock instead of refusing. The wait happens here, inside a job, never in a model's loop.
//
// Where the locks are, first that applies: --dir, the variable FILM_LOCK_DIR, machine.json "locks", <home>/.film-engine/locks.
// They are the machine's, not a project's: two projects on one computer share its graphics card.
// Importable: acquire(name, owner, {dir, queue, pollS, waitS, cmd}) -> {file, id, assertOwner(), release()}, read(name, dir),
// describe(name, dir), lockDir(opt).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const safe = name => String(name).replace(/[^A-Za-z0-9_.-]/g, '_');

class Held extends Error {
  constructor(message, holder) {
    super(message);
    this.held = true;
    this.holder = holder;
  }
}

function lockDir(opt = {}) {
  if (opt.dir && opt.dir !== true) {
    return path.resolve(String(opt.dir));
  }
  if (process.env.FILM_LOCK_DIR) {
    return path.resolve(process.env.FILM_LOCK_DIR);
  }
  let fromMachine = null;
  try {
    fromMachine = require('./lib.cjs').machine().locks;
  } catch (e) {
    fromMachine = null;                                // copied alone into another project: no machine.json to read
  }
  return fromMachine ? path.resolve(String(fromMachine)) : path.join(os.homedir(), '.film-engine', 'locks');
}

const fileOf = (name, dir) => path.join(dir, safe(name) + '.lock');

// What is written in a lock, or {unreadable: true} for a file that holds no record (it is still a lock: it exists).
// A lock is created and then written, so a reader that comes between the two finds it empty: it looks again, for a
// second at most, before it says that the lock holds no record.
function read(name, dir) {
  const file = fileOf(name, dir);
  let text = '';
  for (let tries = 0; tries < 11 && !text.trim(); tries++) {
    if (tries) {
      sleep(100);
    }
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') {
        return null;
      }
      return { unreadable: true, file, why: e.code || String(e.message) };
    }
  }
  try {
    const rec = JSON.parse(text);
    if (rec && typeof rec === 'object' && rec.id) {
      return { ...rec, file };
    }
  } catch (e) {
    // falls through: a lock without a record
  }
  return { unreadable: true, file, why: text.trim() ? 'not a lock record' : 'empty (it may be being written at this moment)' };
}

// Is that process running on this computer? true, false, or null when it cannot be known from here.
function alive(rec) {
  if (!rec || rec.unreadable || !Number.isInteger(rec.pid)) {
    return null;
  }
  if (rec.host && rec.host !== os.hostname()) {
    return null;                                       // taken on another computer: its processes cannot be seen from here
  }
  try {
    process.kill(rec.pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';                         // it exists and belongs to someone else
  }
}

// The lock as a person needs to see it. Nothing is changed.
function describe(name, dir) {
  const rec = read(name, dir);
  if (!rec) {
    return { name, held: false, file: fileOf(name, dir) };
  }
  if (rec.unreadable) {
    return { name, held: true, file: rec.file, id: null, owner: null, alive: null,
      advice: 'the lock holds no record (' + rec.why + '): look at who is capturing, then remove the file by hand if nobody is' };
  }
  const running = alive(rec);
  // the release command as it must be typed: with the folder, when the lock is not in the machine's usual one
  const where = path.resolve(dir) === lockDir() ? '' : (process.platform === 'win32' ? ' "--dir=' + dir + '"' : " '--dir=" + String(dir).replace(/'/g, "'\\''") + "'");
  let advice;
  if (running === true) {
    advice = 'process ' + rec.pid + ' is running: the lock is in use. Wait, or run with --queue';
  } else if (running === false) {
    advice = 'process ' + rec.pid + ' is not running on this computer. A process id can be reused and a holder can have children: '
      + 'check that nothing is still capturing, then release it yourself: node tools/lock.cjs release --name=' + name + ' --id=' + rec.id + where;
  } else {
    advice = 'taken on ' + (rec.host || 'an unknown computer') + ': ask there. To release it: node tools/lock.cjs release --name=' + name + ' --id=' + rec.id + where;
  }
  return { name, held: true, file: rec.file, id: rec.id, owner: rec.owner, pid: rec.pid, host: rec.host, at: rec.at, alive: running, advice };
}

// Takes the lock or throws Held. With queue it waits (pollS between tries) for at most waitS seconds (0: for ever).
function acquire(name, owner, o = {}) {
  const dir = o.dir || lockDir();
  const file = fileOf(name, dir);
  const id = crypto.randomBytes(6).toString('hex');
  const record = JSON.stringify({ id, owner: String(owner || ''), pid: process.pid, host: os.hostname(), at: new Date().toISOString(), cmd: o.cmd || null });
  const pollMs = Math.max(0.05, Number(o.pollS) || 15) * 1000;
  const until = o.waitS ? Date.now() + Number(o.waitS) * 1000 : Infinity;
  fs.mkdirSync(dir, { recursive: true });
  for (;;) {
    try {
      fs.writeFileSync(file, record, { flag: 'wx' });  // wx: the creation fails if the file exists
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') {
        throw e;
      }
      const holder = describe(name, dir);
      if (!o.queue) {
        throw new Held('the lock ' + name + ' is held by ' + (holder.owner || 'an unknown owner') + ' (' + holder.advice + ')', holder);
      }
      if (Date.now() + pollMs > until) {
        const err = new Held('still waiting for the lock ' + name + ', held by ' + (holder.owner || 'an unknown owner'), holder);
        err.waiting = true;
        throw err;
      }
      if (o.onWait) {
        o.onWait(holder);
      }
      sleep(pollMs);
    }
  }
  const assertOwner = () => {
    const now = read(name, dir);
    if (!now || now.id !== id) {
      throw new Error('lost lock ' + file + ': it is ' + (now ? 'now held by ' + (now.owner || 'someone else') : 'gone') + ', and was not released by this run');
    }
  };
  const release = () => {
    assertOwner();
    fs.unlinkSync(file);
  };
  return { file, id, assertOwner, release };
}

// ---------------------------------------------------------------- the command line
function parse(argv) {
  const cut = argv.indexOf('--');
  const own = cut < 0 ? argv : argv.slice(0, cut);
  const command = cut < 0 ? [] : argv.slice(cut + 1);
  const pos = own.filter(a => !a.startsWith('--'));
  const opt = {};
  for (const a of own.filter(x => x.startsWith('--'))) {
    const [k, ...v] = a.slice(2).split('=');
    opt[k] = v.length ? v.join('=') : true;
  }
  return { pos, opt, command };
}

function out1(obj, code = 0) {
  process.stdout.write(JSON.stringify(obj) + '\n');
  process.exitCode = code;
}

function checkOptions(opt, known) {
  for (const k of Object.keys(opt)) {
    if (!known.includes(k)) {
      throw new Error('no such option: --' + k + ' (options: ' + known.map(x => '--' + x).join(' ') + ')');
    }
  }
}

function main() {
  const { pos, opt, command } = parse(process.argv.slice(2));
  const verb = pos[0];
  if (pos.length !== 1 || !['status', 'run', 'release'].includes(verb)) {
    throw new Error('usage: node tools/lock.cjs status [--name=] | run --name= --owner= [--queue] -- <command> | release --name= --id=');
  }
  const dir = lockDir(opt);

  if (verb === 'status') {
    checkOptions(opt, ['name', 'dir']);
    let names;
    if (opt.name && opt.name !== true) {
      names = [String(opt.name)];
    } else {
      names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.lock')).map(n => n.slice(0, -5)) : [];
    }
    const locks = names.map(n => describe(n, dir));
    for (const l of locks) {
      process.stderr.write(l.held ? l.name + ': held by ' + (l.owner || '?') + ' since ' + (l.at || '?') + '. ' + l.advice + '\n' : l.name + ': free\n');
    }
    return out1({ dir, locks });
  }

  if (verb === 'release') {
    checkOptions(opt, ['name', 'id', 'dir']);
    if (!opt.name || opt.name === true || !opt.id || opt.id === true) {
      throw new Error('release needs --name=<lock> and --id=<the id written in the lock> (read it with: node tools/lock.cjs status)');
    }
    const rec = read(String(opt.name), dir);
    if (!rec) {
      return out1({ released: false, why: 'there is no lock ' + opt.name });
    }
    if (rec.unreadable || rec.id !== String(opt.id)) {
      process.exitCode = 2;
      return out1({ refused: 'the lock ' + opt.name + ' does not carry the id ' + opt.id + (rec.unreadable ? ' (it holds no record)' : ' (it carries ' + rec.id + ', of ' + rec.owner + ')') + ': nothing was released' }, 2);
    }
    fs.unlinkSync(rec.file);
    process.stderr.write('released ' + rec.file + ' (was held by ' + rec.owner + ', process ' + rec.pid + ')\n');
    return out1({ released: true, name: String(opt.name), was: { owner: rec.owner, pid: rec.pid, at: rec.at } });
  }

  // run
  checkOptions(opt, ['name', 'owner', 'queue', 'poll', 'wait', 'dir']);
  if (!opt.name || opt.name === true || !command.length) {
    throw new Error('run needs --name=<lock> and a command after --');
  }
  let lock;
  try {
    lock = acquire(String(opt.name), opt.owner === true ? '' : opt.owner, {
      dir, queue: !!opt.queue, pollS: opt.poll, waitS: opt.wait, cmd: command.join(' ').slice(0, 300),
      onWait: h => process.stderr.write('waiting for the lock ' + opt.name + ' (held by ' + (h.owner || '?') + ')\n'),
    });
  } catch (e) {
    if (e.held) {
      process.stderr.write(e.message + '\n');
      return e.waiting ? out1({ waiting: e.message, holder: e.holder }, 3) : out1({ refused: e.message, holder: e.holder }, 2);
    }
    throw e;
  }
  process.stderr.write('lock ' + opt.name + ' taken (' + lock.id + ')\n');
  const child = spawn(command[0], command.slice(1), { stdio: 'inherit' });
  let ended = false;
  const finish = code => {
    if (ended) {
      return;
    }
    ended = true;
    try {
      lock.release();
    } catch (e) {
      process.stderr.write(String(e.message) + '\n');
      process.exit(code || 1);
    }
    process.exit(code);
  };
  // stopped in an orderly way: the holder itself gives the lock back. Killed outright, the lock stays, for a person to look at.
  let stopping = false;
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      if (!stopping) {
        stopping = true;
        child.kill();
        // Give the child time to exit, then stop it before the job's group is killed.
        setTimeout(() => child.kill('SIGKILL'), 2000).unref();
      }
    });
  }
  child.on('error', e => {
    process.stderr.write('cannot run ' + command[0] + ': ' + e.message + '\n');
    if (!child.pid) {
      finish(1);
    }
  });
  child.on('exit', (code, signal) => finish(stopping || signal ? 1 : code));
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    process.stderr.write(String(e && e.stack || e) + '\n');
    out1({ error: String(e && e.message || e) }, 1);
  }
}

module.exports = { acquire, read, describe, alive, lockDir, fileOf, Held };
