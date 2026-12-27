// The setup check a builder runs once on their own PC: which programs the engine needs are present, which version, what the
// machine can do, and what to put in machine.json. It installs nothing and uses no network.
//
//   node tools/doctor.cjs [--quick] [--write] [--force] [--json=<file>] [--machine=<file>] [--disk=<folder>] [--project=<project.json>] [--only=farm]
//
//   --quick           programs and machine only; skips the disk test and the copy check (a few seconds)
//   --write           writes or updates machine.json (or --machine=<file>) with the paths found and the recommended settings.
//                     Keys it does not know are kept. A path that is already there and works is never replaced, unless --force.
//   --json=<file>     where the full result goes (default <engine>/doctor.json)
//   --machine=<file>  read (and, with --write, write) this file instead of <engine>/machine.json
//   --disk=<folder>   where the disk test runs (default: the system temp folder)
//   --project=<file>  a project (project.json or its folder; else FILM_PROJECT). When it traces on the farm ("pipeline": {"trace":
//                     "farm"}) the doctor also checks what the farm's controller needs on this PC: ssh, and the program of at least
//                     one provider (machine.json "runpod", "vastai"; a program may be a list). Both are then REQUIRED. Keys are only
//                     looked for (the ssh key's two files, a provider's key file, a key in the environment): a file is never opened
//                     and a value never printed. Without a project, or for one that traces locally, nothing of the farm is required.
//                     A project named here that cannot be read is a failure (farm:project): the check asked for did not run. One
//                     found in FILM_PROJECT that cannot be read is a warning. --project without a value is an error.
//   --only=farm       that check alone (a second): no program is run, no disk test, doctor.json is not written (--json=<file> is)
//
// stdout: ONE line {"ok":true|false,"missing":[...],"warnings":[...],"file":"..."}. The readable table goes to stderr.
// Exit 0 when everything required is present, 1 otherwise (2 is not used: the doctor has no rules to refuse).
// Required: Node and the engine's node_modules, Python 3.10+ (3.11+ for the farm) with NumPy, Pillow and faster-whisper, FFmpeg and FFprobe with
// libx264 and aac, Chrome that Playwright can launch, a verified disk copy. Everything else (Blender, libvmaf, libx265, the
// speech command, git) is a warning.
//
// Tested on Windows only. UNTESTED: the Linux and macOS branches (program folders, lspci and /sys, system_profiler, the vulkan
// and metal browser flags, `dd iflag=direct`), AMD graphics cards and Apple silicon. They are written from each system's
// documentation; the first builder to run them on those systems should read the table and report anything wrong.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawnSync } = require('child_process');
const { ENGINE, args, readJSON, steadyBackends } = require('./lib.cjs');

const PLAT = process.platform, WIN = PLAT === 'win32', MAC = PLAT === 'darwin', SYS = WIN ? 'windows' : MAC ? 'macos' : 'linux';
const HOME = os.homedir(), GB = 1024 ** 3;

// ---------------------------------------------------------------- helpers
// Every external command has a timeout and never throws.
function sh(cmd, a = [], o = {}) {
  const r = spawnSync(cmd, a, { encoding: 'utf8', timeout: o.timeout || 10000, windowsHide: true, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...(o.env || {}) } });
  return { ok: r.status === 0 && !r.error, code: r.status, out: r.stdout || '', err: r.stderr || '', error: r.error ? (r.error.code || String(r.error.message)) : null };
}
const isFile = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const isDir = f => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
const ls = d => { try { return fs.readdirSync(d); } catch { return []; } };
const slash = p => p.replace(/\\/g, '/');
const note = s => process.stderr.write(s + '\n');

// A command name or path to a real file: walks PATH (with PATHEXT on Windows) for bare names.
function which(name) {
  if (!name) return null;
  const exts = WIN ? ['', ...(process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').map(e => e.toLowerCase())] : [''];
  if (/[\\/]/.test(name) || path.isAbsolute(name)) { for (const e of exts) if (isFile(name + e)) return path.resolve(name + e); return null; }
  for (const d of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) for (const e of exts) { const f = path.join(d, name + e); if (isFile(f)) return f; }
  return null;
}
// Folders matching a simple pattern with one * in a path segment, newest name first.
function glob(pattern) {
  const parts = pattern.split(/[\\/]/); let level = [parts[0] + (WIN && /^[A-Za-z]:$/.test(parts[0]) ? path.sep : parts[0] === '' ? path.sep : '')];
  for (const seg of parts.slice(1)) {
    const next = [];
    for (const base of level) {
      if (!seg.includes('*')) { next.push(path.join(base, seg)); continue; }
      const re = new RegExp('^' + seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i');
      for (const n of ls(base).sort().reverse()) if (re.test(n)) next.push(path.join(base, n));
    }
    level = next;
  }
  return level.filter(f => fs.existsSync(f));
}
const uniq = a => { const s = new Set(), r = []; for (const x of a) { const k = (x.path || x).toLowerCase(); if (!s.has(k)) { s.add(k); r.push(x); } } return r; };

// ---------------------------------------------------------------- the machine file
function readMachine(file) {
  const ex = readJSON(path.join(ENGINE, 'machine.example.json')); let own = {};
  if (fs.existsSync(file)) { try { own = readJSON(file); } catch (e) { note('machine file does not parse (' + file + '): ' + e.message + '. Ignoring it.'); } }
  return { merged: { ...ex, ...own }, own, example: ex, exists: fs.existsSync(file) };
}

// ---------------------------------------------------------------- the farm (only when a project traces there)
// What farm/farm.py needs on the controller: ssh and a provider's command line program (farm/README.md, "Providers"). Presence
// only. Nothing is run, no provider is asked, and no key file is opened: a key is "there" when its file exists or the variable
// is set. Linux and macOS: the same lookups (PATH, ~ for the home folder); not run there.
function farmCheck(M, projectRef, explicit) {
  const R = { asked: false, explicit: !!explicit };      // explicit: the project was named with --project (not found in FILM_PROJECT)
  let file = projectRef ? path.resolve(String(projectRef)) : null;
  if (file && isDir(file)) file = path.join(file, 'project.json');
  if (!file) { R.note = 'no project given: with --project=<project.json> (or FILM_PROJECT) the doctor checks ssh and the providers\' programs when that project traces on the farm'; return R; }
  let cfg; try { cfg = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { R.note = 'the project cannot be read (' + file + '): ' + String(e.message).split('\n')[0]; R.unreadable = true; return R; }
  R.project = file; R.trace = (cfg && cfg.pipeline && cfg.pipeline.trace) || 'local';
  if (R.trace !== 'farm') { R.note = 'the project traces "' + R.trace + '": the farm is not asked for'; return R; }
  R.asked = true;
  const expand = p => String(p).replace(/^~(?=$|[\\/])/, HOME);
  const prog = v => { const first = Array.isArray(v) ? v[0] : v, p = first ? which(expand(first)) : null; return { configured: v, found: !!p, path: p }; };
  const keyOf = (name, envName) => process.env[envName] ? 'environment' : (M.key_files && M.key_files[name] ? (isFile(expand(M.key_files[name])) ? 'file' : 'file missing') : 'none');
  // as the farm reads them (farm/providers: program(), ssh_program()): an empty value or an empty list is "not set"; ssh is one path or name, never a list
  const set = v => Array.isArray(v) ? v.length > 0 : !!v;
  R.ssh = set(M.ssh) && typeof M.ssh !== 'string' ? { configured: M.ssh, found: false, path: null, bad: 'machine.json "ssh" must be one path or name (text), not a list' } : prog(M.ssh || 'ssh');
  R.providers = { runpod: { ...prog(set(M.runpod) ? M.runpod : 'runpod'), key: keyOf('runpod', 'RUNPOD_API_KEY') }, vastai: { ...prog(set(M.vastai) ? M.vastai : 'vastai'), key: keyOf('vast', 'VAST_API_KEY') } };
  const k = path.normalize(expand(M.ssh_key || '~/.ssh/id_ed25519'));
  R.ssh_key = { path: k, configured: !!M.ssh_key, private: isFile(k), public: (!!M.ssh_key && isFile(k + '.pub')) || !!process.env.FARM_SSH_PUBKEY };
  R.max_ceiling = typeof M.farm_max_ceiling === 'number' && M.farm_max_ceiling > 0 ? M.farm_max_ceiling : null;
  // what farm/farm.py takes: a number, 0 or more (0, empty or left out: no limit). Anything else it refuses, for every request
  const mc = M.farm_max_ceiling;
  R.max_ceiling_bad = !(mc === undefined || mc === null || mc === '' || (typeof mc === 'number' && Number.isFinite(mc) && mc >= 0));
  return R;
}
// The farm's rows, what is missing and what is only a warning.
function farmReport(F, row, need, warn) {
  if (!F.asked) {
    row('Farm', F.unreadable ? 'project not read' : 'not asked for', '', F.note);
    // a project named with --project that cannot be read: the check that was asked for did not run, and that is not "ready".
    // One found in FILM_PROJECT (nobody asked this run for it) stays a warning.
    if (F.unreadable && F.explicit) need('farm:project', 'the project given with --project could not be read, so whether it traces on the farm is not known: ' + F.note);
    else if (F.unreadable) warn('The farm check could not read the project: ' + F.note);
    return;
  }
  const hint = 'see farm/README.md, "Providers": machine.json names the programs ("ssh", "runpod", "vastai"; a bare name is looked up on PATH)';
  row('Farm: ssh', F.ssh.path || '-', '', F.ssh.found ? 'ok (exists, not run)' : 'MISSING: the project traces on the farm, and its controller reaches the machines over ssh' + (F.ssh.bad ? ' (' + F.ssh.bad + ')' : ''));
  if (!F.ssh.found) need('farm:ssh', (WIN ? 'Git for Windows brings ssh (winget install Git.Git), or Settings, Optional features, OpenSSH Client' : MAC ? 'ssh comes with macOS' : 'sudo apt install openssh-client') + '; ' + hint);
  const names = { runpod: 'runpod (pip install runpod)', vastai: 'vastai (pip install vastai)' }; let any = false;
  for (const [n, p] of Object.entries(F.providers)) {
    any = any || p.found;
    row('Farm: ' + n, p.path || '-', '', (p.found ? 'ok (exists, not run)' : 'not found: no request can name this provider') + '; its key: ' + (p.key === 'none' ? 'none found here (the program\'s own stored login may still work)' : p.key === 'file missing' ? 'the file machine.json names is not there' : 'there (' + p.key + ', not read)'));
    if (p.key === 'file missing') warn('machine.json key_files.' + (n === 'vastai' ? 'vast' : n) + ' names a file that is not there');
  }
  if (!any) need('farm:provider', 'the program of at least one provider: ' + Object.values(names).join(' or ') + '; ' + hint);
  const sk = F.ssh_key;
  row('Farm: ssh key', sk.path, '', sk.private && sk.public ? 'ok (both halves exist, not read)' : 'warning: ' + (!sk.private ? 'the private key is not there' : 'no public half (<ssh_key>.pub, with "ssh_key" set in machine.json, or FARM_SSH_PUBKEY)'));
  if (!sk.private || !sk.public) warn('The farm\'s ssh key is not complete (machine.json "ssh_key": the private key\'s path; <path>.pub is given to the machines): ' + (!sk.private ? 'no file at ' + sk.path : 'no public half'), 'ssh-keygen -t ed25519, then "ssh_key" in machine.json', 'farm:ssh_key');
  if (F.max_ceiling_bad) need('farm:max_ceiling', 'machine.json "farm_max_ceiling" must be a number of US dollars, or 0 for no limit: farm/farm.py refuses every request until it is one');
  row('Farm: ceiling', F.max_ceiling_bad ? 'not a number' : F.max_ceiling ? 'US$' + F.max_ceiling : 'none', '', F.max_ceiling_bad ? 'MISSING: farm_max_ceiling must be a number of dollars, 0 for no limit' : F.max_ceiling ? 'no request may name a higher ceiling (farm_max_ceiling)' : 'machine.json sets no farm_max_ceiling: each request\'s own ceiling is the only limit');
}

// ---------------------------------------------------------------- program probes
// Tries each candidate in turn; the first whose version call works is the one found. `configured` says whether the one named in
// machine.json was it.
function findProgram({ configured, extra = [], versionArgs, parse, timeout }) {
  const cands = [];
  if (configured) { const p = which(configured); cands.push({ path: p || configured, source: 'machine.json', real: !!p }); }
  for (const e of extra) cands.push({ path: e.path, source: e.source, real: true });
  const tried = [];
  for (const c of uniq(cands.filter(c => c.path))) {
    if (!c.real) { tried.push({ path: c.path, error: 'not found' }); continue; }
    const r = sh(c.path, versionArgs, { timeout });
    const v = r.ok || r.out ? parse(r.out + '\n' + r.err) : null;
    if (r.ok && v) return { found: true, path: c.path, source: c.source, version: v, configured_ok: c.source === 'machine.json', tried };
    tried.push({ path: c.path, error: r.error || ('exit ' + r.code) });
  }
  return { found: false, tried, configured_ok: false };
}
const pathCands = name => { const p = which(name); return p ? [{ path: p, source: 'PATH' }] : []; };
const folderCands = list => list.flatMap(g => glob(g)).map(p => ({ path: p, source: 'install folder' }));

function pythonProbe() {
  const code = "import sys,json,importlib.metadata as m,importlib.util as u\n" +
    "r={'version':'.'.join(map(str,sys.version_info[:3])),'exe':sys.executable,'mods':{}}\n" +
    "for mod,dist in (('numpy','numpy'),('PIL','Pillow'),('faster_whisper','faster-whisper')):\n" +
    "  try:\n    r['mods'][dist]=m.version(dist) if u.find_spec(mod) else None\n  except Exception:\n    r['mods'][dist]=None\n" +
    "print(json.dumps(r))";
  return code;
}
const verNum = v => (String(v).match(/\d+/g) || []).slice(0, 3).map(Number);
const atLeast = (v, min) => { const a = verNum(v), b = verNum(min); for (let i = 0; i < b.length; i++) { if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i]; } return true; };

function findPython(M, minimum) {
  const cands = [];
  if (M.python) { const p = which(M.python); cands.push({ path: p || M.python, args: [], source: 'machine.json', real: !!p }); }
  for (const n of ['python3', 'python']) { const p = which(n); if (p) cands.push({ path: p, args: [], source: 'PATH' }); }
  if (WIN) { const p = which('py'); if (p) cands.push({ path: p, args: ['-3'], source: 'py launcher' }); }
  const dirs = WIN ? [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python3*', 'python.exe'), 'C:/Python3*/python.exe', 'C:/Program Files/Python3*/python.exe']
    : MAC ? ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/Library/Frameworks/Python.framework/Versions/*/bin/python3', '/usr/bin/python3']
      : ['/usr/bin/python3', '/usr/local/bin/python3', path.join(HOME, '.local/bin/python3'), '/opt/python*/bin/python3'];
  for (const p of dirs.flatMap(g => glob(g))) cands.push({ path: p, args: [], source: 'install folder' });
  const seen = new Set(), tried = [], good = [];
  for (const c of cands) {
    const key = (c.path + ' ' + c.args.join(' ')).toLowerCase(); if (seen.has(key)) continue; seen.add(key);
    if (!c.real && c.source === 'machine.json') { tried.push({ path: c.path, error: 'not found' }); continue; }
    const r = sh(c.path, [...c.args, '-I', '-X', 'utf8', '-u', '-c', pythonProbe()], { timeout: 15000 });
    let info = null; try { info = JSON.parse(r.out.trim().split('\n').pop()); } catch { /* not python or failed */ }
    if (!r.ok || !info) {
      // The Windows Store stub sits in ...\WindowsApps\, exists, and only prints a hint instead of running Python.
      tried.push({ path: c.path, error: /WindowsApps/i.test(c.path) ? 'Microsoft Store stub, not a real Python (ignored)' : (r.error || 'exit ' + r.code) });
      continue;
    }
    good.push({ ...c, info });
  }
  const complete = x => atLeast(x.info.version, minimum) && Object.values(x.info.mods).every(Boolean);
  const pick = good.find(complete) || good.find(x => atLeast(x.info.version, minimum)) || good[0] || null;
  if (!pick) return { found: false, tried, configured_ok: false };
  return { found: true, path: pick.path, args: pick.args, source: pick.source, version: pick.info.version, mods: pick.info.mods, tried,
    configured_ok: pick.source === 'machine.json', exe: pick.info.exe };
}

function findFfmpeg(M) {
  const dirs = WIN ? [path.join(process.env.LOCALAPPDATA || '', 'Microsoft/WinGet/Links/ffmpeg.exe'), 'C:/ffmpeg/bin/ffmpeg.exe', 'C:/Program Files/ffmpeg*/bin/ffmpeg.exe', path.join(HOME, 'scoop/shims/ffmpeg.exe'), 'C:/ProgramData/chocolatey/bin/ffmpeg.exe']
    : MAC ? ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'] : ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/snap/bin/ffmpeg'];
  const parse = s => (s.match(/ffmpeg version (\S+)/) || [])[1], ask = { versionArgs: ['-version'], parse };
  const look = r => {
    const enc = sh(r.path, ['-hide_banner', '-encoders']).out, fil = sh(r.path, ['-hide_banner', '-filters']).out;
    r.features = { libx264: /\blibx264\b/.test(enc), libx265: /\blibx265\b/.test(enc), aac: /^\s*A\S*\s+aac\b/m.test(enc), libvmaf: /\blibvmaf\b/.test(fil) };
    return r;
  };
  const all = [...pathCands('ffmpeg'), ...folderCands(dirs)], r = findProgram({ configured: M.ffmpeg, extra: all, ...ask });
  if (!r.found) return r;
  look(r);
  // the first one found may be another program's cut down build (no libx264): a complete one elsewhere on this PC is taken instead
  if (r.features.libx264 && r.features.aac) return r;
  for (const c of uniq(all).filter(c => slash(c.path) !== slash(r.path))) {
    const o = findProgram({ extra: [c], ...ask });
    if (o.found && look(o).features.libx264 && o.features.aac) return { ...o, tried: [...(r.tried || []), { path: r.path, error: 'has no libx264 or aac' }] };
  }
  return r;
}

function findFfprobe(M, ffmpeg) {
  const extra = [...pathCands('ffprobe')];
  if (ffmpeg && ffmpeg.found) { const d = path.dirname(ffmpeg.path); for (const n of WIN ? ['ffprobe.exe'] : ['ffprobe']) if (isFile(path.join(d, n))) extra.unshift({ path: path.join(d, n), source: 'beside ffmpeg' }); }
  return findProgram({ configured: M.ffprobe, extra, versionArgs: ['-version'], parse: s => (s.match(/ffprobe version (\S+)/) || [])[1] });
}
function findBlender(M) {
  const dirs = WIN ? [path.join(HOME, '.raea/tools/blender/blender.exe'), 'C:/Program Files/Blender Foundation/Blender */blender.exe', path.join(process.env.LOCALAPPDATA || '', 'Programs/Blender Foundation/Blender */blender.exe'), path.join(process.env.LOCALAPPDATA || '', 'Microsoft/WinGet/Links/blender.exe'), 'C:/Program Files (x86)/Steam/steamapps/common/Blender/blender.exe']
    : MAC ? ['/Applications/Blender.app/Contents/MacOS/Blender', path.join(HOME, 'Applications/Blender.app/Contents/MacOS/Blender'), '/opt/homebrew/bin/blender']
      : ['/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender', '/opt/blender*/blender', path.join(HOME, 'blender*/blender'), path.join(HOME, 'Applications/blender*/blender'), '/var/lib/flatpak/exports/bin/org.blender.Blender'];
  const r = findProgram({ configured: M.blender, extra: [...pathCands('blender'), ...folderCands(dirs)], versionArgs: ['--version'], timeout: 20000, parse: s => (s.match(/Blender (\d+\.\d+(?:\.\d+)?)/) || [])[1] });
  if (r.found && !atLeast(r.version, '4.2')) r.too_old = true;
  return r;
}
function findGit() { return findProgram({ configured: null, extra: [...pathCands('git'), ...(WIN ? folderCands(['C:/Program Files/Git/cmd/git.exe']) : [])], versionArgs: ['--version'], parse: s => (s.match(/git version (\S+)/) || [])[1] }); }

function nodeModules() {
  const r = {};
  for (const n of ['esbuild', 'playwright', 'three', 'postprocessing']) {
    const f = path.join(ENGINE, 'node_modules', n, 'package.json'); let v = null;
    try { v = readJSON(f).version; } catch { /* not installed */ }
    r[n] = v;
  }
  return r;
}
function findTts(M) {
  const cmd = (M.heygen_tts || '').trim(); if (!cmd) return { configured: false };
  const p = which(cmd) || which(cmd.split(/\s+/)[0]);   // existence only: never run, never read key files
  return { configured: true, command: cmd, found: !!p, path: p };
}

// ---------------------------------------------------------------- the browser
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen/i;
// Run by this same file in a child process (DOCTOR_BROWSER_PROBE holds the options), so a hung browser can be killed.
async function browserChild() {
  const o = JSON.parse(process.env.DOCTOR_BROWSER_PROBE); let br;
  try {
    const { chromium } = require('playwright');
    br = await chromium.launch({ channel: o.channel, headless: true, timeout: 20000, args: ['--enable-gpu', '--ignore-gpu-blocklist', ...o.args] });
    const p = await br.newPage(); await p.goto('about:blank');
    const gl = await p.evaluate(() => { const c = document.createElement('canvas'), g = c.getContext('webgl2'); if (!g) return { webgl2: false };
      const e = g.getExtension('WEBGL_debug_renderer_info'); return { webgl2: true, renderer: e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER) }; });
    process.stdout.write(JSON.stringify({ launched: true, version: br.version(), ...gl }) + '\n');
  } catch (e) { process.stdout.write(JSON.stringify({ launched: false, error: String(e.message || e).split('\n')[0].slice(0, 300) }) + '\n'); }
  finally { if (br) await br.close().catch(() => {}); }
}
function browserAttempt(channel, flags) {
  const r = sh(process.execPath, [__filename], { timeout: 45000, env: { DOCTOR_BROWSER_PROBE: JSON.stringify({ channel, args: flags }) } });
  try { return JSON.parse(r.out.trim().split('\n').pop()); } catch { return { launched: false, error: r.error || ('no answer, exit ' + r.code) }; }
}
function findBrowser(M, nm) {
  if (!nm.playwright) return { found: false, error: 'Playwright is not installed (run npm install in the engine folder)', attempts: [] };
  const channel = M.browser_channel || 'chrome', configured = Array.isArray(M.browser_args) ? M.browser_args : [];
  const sets = [{ name: 'machine.json', args: configured }];
  if (WIN) sets.push({ name: 'd3d11', args: ['--use-angle=d3d11'] }, { name: 'd3d11 on gl', args: ['--use-gl=angle', '--use-angle=d3d11'] });
  else if (MAC) sets.push({ name: 'metal', args: ['--use-angle=metal'] });
  else sets.push({ name: 'vulkan', args: ['--use-angle=vulkan', '--enable-features=Vulkan'] }, { name: 'egl', args: ['--use-gl=egl'] }, { name: 'angle gl', args: ['--use-angle=gl'] });
  sets.push({ name: 'swiftshader', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const seen = new Set(), attempts = []; let chromeMissing = false, software = null;
  for (const s of sets) {
    const k = JSON.stringify(s.args); if (seen.has(k)) continue; seen.add(k);
    const r = browserAttempt(channel, s.args), real = r.launched && r.webgl2 && !SOFTWARE.test(r.renderer || '');
    attempts.push({ set: s.name, args: s.args, launched: r.launched, webgl2: !!r.webgl2, renderer: r.renderer || null, error: r.error || null, real_gpu: real });
    if (!r.launched && /not installed|executable doesn't exist|Chromium distribution/i.test(r.error || '')) { chromeMissing = true; break; }
    if (real) return { found: true, version: r.version, gpu: true, renderer: r.renderer, args: s.args, args_set: s.name, configured_ok: s.name === 'machine.json', attempts };
    if (r.launched && r.webgl2 && !software) software = { found: true, version: r.version, gpu: false, renderer: r.renderer, args: s.args, args_set: s.name, configured_ok: s.name === 'machine.json' };
  }
  if (software) return { ...software, attempts };
  const last = attempts[attempts.length - 1];
  return { found: !chromeMissing, error: chromeMissing ? 'Google Chrome is not installed (Playwright channel "' + channel + '")' : 'Chrome starts but gives no WebGL2 context: ' + (last && last.error || 'unknown'), attempts, webgl2: false };
}

// The steady backend (machine.json "steady_backend", or FILM_STEADY_BACKEND): the graphics backend a NEW project's frames are drawn
// through (tools/lib.cjs chrome({ steady })), where the same frame comes out the same every time. One name or a list tried in order;
// empty: the platform's own (Windows: d3d11on12; elsewhere the browser as it is); "default": the browser as it is. Each backend that
// can be tried is launched, with the flags the engine gives it, and must draw on the graphics card (not a software renderer).
const STEADY_NAMES = ['d3d11on12', 'd3d11', 'd3d9', 'vulkan', 'gl', 'gles', 'metal', 'swiftshader', 'default'];
function steadyCheck(M, browser) {
  const asked = process.env.FILM_STEADY_BACKEND || M.steady_backend, via = process.env.FILM_STEADY_BACKEND ? 'FILM_STEADY_BACKEND' : 'machine.json';
  const list = steadyBackends(M), shown = asked === undefined || asked === null || asked === '' ? 'not set' : JSON.stringify(asked);
  const R = { asked: shown, via: shown === 'not set' ? null : via, list, attempts: [], unknown: [], working: null, platform_default: !(asked !== undefined && asked !== null && asked !== '') };
  for (const raw of [].concat(asked === undefined || asked === null ? [] : asked).join(',').split(',').map(x => x.trim()).filter(Boolean)) if (!STEADY_NAMES.includes(raw)) R.unknown.push(raw);
  if (!browser || !browser.found) { R.skipped = 'no browser to try them with'; return R; }
  const channel = M.browser_channel || 'chrome', base = Array.isArray(M.browser_args) ? M.browser_args : [];
  for (const b of list) {
    const flags = [...base, '--disable-accelerated-2d-canvas', '--use-angle=' + b, ...(b === 'vulkan' ? ['--enable-features=Vulkan'] : [])];
    const r = browserAttempt(channel, flags), real = !!(r.launched && r.webgl2 && !SOFTWARE.test(r.renderer || ''));
    R.attempts.push({ backend: b, launched: !!r.launched, renderer: r.renderer || null, error: r.error || null, real_gpu: real });
    if (real) { R.working = b; break; }
  }
  return R;
}

// ---------------------------------------------------------------- the machine
const vendorOf = n => /nvidia|geforce|rtx|gtx|quadro|tesla/i.test(n) ? 'nvidia' : /\bamd\b|radeon|advanced micro/i.test(n) ? 'amd' : /apple/i.test(n) ? 'apple' : /intel/i.test(n) ? 'intel' : 'unknown';
function gpus() {
  const list = [];
  const smi = which('nvidia-smi') || (WIN ? (glob('C:/Windows/System32/nvidia-smi.exe')[0] || glob('C:/Program Files/NVIDIA Corporation/NVSMI/nvidia-smi.exe')[0]) : null);
  if (smi) {
    const r = sh(smi, ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits']);
    if (r.ok) for (const l of r.out.split('\n').filter(x => x.trim())) { const [name, mb, drv] = l.split(',').map(s => s.trim()); list.push({ name, vendor: 'nvidia', memory_gb: Math.round(Number(mb) / 1024 * 10) / 10, driver: drv, source: 'nvidia-smi' }); }
  }
  const haveNv = list.length > 0;
  if (WIN) {
    const r = sh('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json -Compress']);
    let rows = []; try { const j = JSON.parse(r.out); rows = Array.isArray(j) ? j : [j]; } catch { /* try wmic */ }
    if (!rows.length) { const w = sh('wmic', ['path', 'win32_VideoController', 'get', 'Name,AdapterRAM,DriverVersion', '/format:csv']);
      for (const l of w.out.split(/\r?\n/).slice(1).filter(x => x.trim())) { const c = l.split(','); if (c.length >= 4) rows.push({ AdapterRAM: Number(c[1]), DriverVersion: c[2], Name: c[3] }); } }
    for (const x of rows) { if (!x || !x.Name) continue; const v = vendorOf(x.Name); if (v === 'nvidia' && haveNv) continue;
      // AdapterRAM is a 32-bit field: 4 GB at most, so it is only a floor for cards that have more.
      list.push({ name: x.Name, vendor: v, memory_gb: x.AdapterRAM ? Math.round(x.AdapterRAM / GB * 10) / 10 : null, driver: x.DriverVersion || null, source: 'CIM', memory_note: x.AdapterRAM && x.AdapterRAM >= 4 * GB - 1 ? 'the CIM field stops at 4 GB' : undefined }); }
  } else if (MAC) {
    const r = sh('system_profiler', ['SPDisplaysDataType', '-json'], { timeout: 15000 });
    try { for (const d of JSON.parse(r.out).SPDisplaysDataType || []) {
      const name = d.sppci_model || d._name || 'unknown', apple = process.arch === 'arm64' || /apple/i.test(name), m = String(d.spdisplays_vram || d.spdisplays_vram_shared || '').match(/([\d.]+)\s*(GB|MB)/i);
      list.push({ name, vendor: apple ? 'apple' : vendorOf(name), memory_gb: apple ? Math.round(os.totalmem() / GB * 10) / 10 : m ? Math.round(Number(m[1]) / (/GB/i.test(m[2]) ? 1 : 1024) * 10) / 10 : null,
        unified_memory: apple || undefined, cores: d.sppci_cores || undefined, source: 'system_profiler' }); } } catch { /* leave empty */ }
  } else {
    const lp = which('lspci'), names = [];
    if (lp) { const r = sh(lp, []); for (const l of r.out.split('\n')) if (/vga compatible|3d controller|display controller/i.test(l)) names.push(l.replace(/^\S+\s+[^:]+:\s*/, '').trim()); }
    const vram = [];   // AMD and Intel expose their memory in /sys
    for (const c of ls('/sys/class/drm').filter(n => /^card\d+$/.test(n))) { const f = '/sys/class/drm/' + c + '/device/mem_info_vram_total'; try { vram.push(Number(fs.readFileSync(f, 'utf8').trim()) / GB); } catch { /* not exposed */ } }
    names.forEach((n, i) => { const v = vendorOf(n); if (v === 'nvidia' && haveNv) return; list.push({ name: n, vendor: v, memory_gb: vram.length && v === 'amd' ? Math.round(vram.shift() * 10) / 10 : null, source: 'lspci' }); });
  }
  return list;
}
function diskFree(dir) {
  try { let d = dir; while (!fs.existsSync(d)) d = path.dirname(d); const s = fs.statfsSync(d); return { path: d, free_gb: Math.round(s.bavail * s.bsize / GB * 10) / 10, total_gb: Math.round(s.blocks * s.bsize / GB * 10) / 10 }; }
  catch (e) { return { path: dir, error: String(e.message) }; }
}
function systemInfo() {
  const cpus = os.cpus();
  return { system: SYS, release: os.release(), version: os.version ? os.version() : null, arch: process.arch, cpu: cpus.length ? cpus[0].model.trim() : null, threads: (os.availableParallelism ? os.availableParallelism() : cpus.length),
    memory_gb: Math.round(os.totalmem() / GB * 10) / 10, free_memory_gb: Math.round(os.freemem() / GB * 10) / 10, node: process.version };
}

// ---------------------------------------------------------------- the disk test (not with --quick)
function sha256File(f) { const h = crypto.createHash('sha256'), fd = fs.openSync(f, 'r'), b = Buffer.allocUnsafe(8 << 20); try { let n; while ((n = fs.readSync(fd, b, 0, b.length, null)) > 0) h.update(b.subarray(0, n)); } finally { fs.closeSync(fd); } return h.digest('hex'); }
// Reads a file while asking the system not to use its cache, where there is a way to: Windows unbuffered I/O, Linux dd iflag=direct.
// macOS has no such flag from the shell: the read comes after an fsync and a fresh handle only.
function sha256Uncached(f) {
  if (WIN) {
    const ps = "$fs=New-Object System.IO.FileStream($env:DOCTOR_FILE,[System.IO.FileMode]::Open,[System.IO.FileAccess]::Read,[System.IO.FileShare]::Read,1048576,[System.IO.FileOptions]0x20000000);" +
      "$sha=[System.Security.Cryptography.SHA256]::Create();$buf=New-Object byte[] 1048576;while(($n=$fs.Read($buf,0,$buf.Length)) -gt 0){[void]$sha.TransformBlock($buf,0,$n,$null,0)};[void]$sha.TransformFinalBlock($buf,0,0);$fs.Close();([BitConverter]::ToString($sha.Hash)).Replace('-','').ToLower()";
    const r = sh('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 60000, env: { DOCTOR_FILE: f } });
    const h = r.out.trim().split(/\s+/).pop(); if (r.ok && /^[0-9a-f]{64}$/.test(h)) return { hash: h, method: 'unbuffered read (Windows FILE_FLAG_NO_BUFFERING)' };
  } else if (!MAC) {
    const r = spawnSync('dd', ['if=' + f, 'iflag=direct', 'bs=1M'], { timeout: 60000, maxBuffer: 256 * 1024 * 1024 });
    if (r.status === 0 && r.stdout && r.stdout.length) return { hash: crypto.createHash('sha256').update(r.stdout).digest('hex'), method: 'dd iflag=direct' };
  }
  return { hash: sha256File(f), method: 'fsync and a fresh handle only (the system cache could not be bypassed here)' };
}
function diskTest(dirOpt) {
  const base = dirOpt || os.tmpdir(), res = { folder: base };
  let dir; try { fs.mkdirSync(base, { recursive: true }); dir = fs.mkdtempSync(path.join(base, 'engine-doctor-')); } catch (e) { return { error: 'cannot write to ' + base + ': ' + e.message }; }
  try {
    const N = 2000, data = crypto.randomBytes(8192);
    let t = process.hrtime.bigint(); for (let i = 0; i < N; i++) fs.writeFileSync(path.join(dir, 'f' + i), data);
    const w = Number(process.hrtime.bigint() - t) / 1e9; t = process.hrtime.bigint();
    let same = 0; for (let i = 0; i < N; i++) if (fs.readFileSync(path.join(dir, 'f' + i)).equals(data)) same++;
    const r = Number(process.hrtime.bigint() - t) / 1e9;
    res.small_files = { count: N, bytes_each: 8192, write_files_per_s: Math.round(N / w), read_files_per_s: Math.round(N / r), read_back_ok: same === N };
    // 64 MB of random bytes, written and fsynced, copied, and the copy read back past the cache.
    const big = crypto.randomBytes(64 << 20), want = crypto.createHash('sha256').update(big).digest('hex'), src = path.join(dir, 'big.bin'), dst = path.join(dir, 'big.copy');
    t = process.hrtime.bigint(); const fd = fs.openSync(src, 'w'); fs.writeSync(fd, big); fs.fsyncSync(fd); fs.closeSync(fd);
    const ws = Number(process.hrtime.bigint() - t) / 1e9;
    fs.copyFileSync(src, dst); const fd2 = fs.openSync(dst, 'r+'); fs.fsyncSync(fd2); fs.closeSync(fd2);
    const a = sha256Uncached(src), b = sha256Uncached(dst);
    res.copy_check = { megabytes: 64, write_fsync_mb_per_s: Math.round(64 / ws), method: b.method, hash_in_memory: want.slice(0, 16), hash_source: a.hash.slice(0, 16), hash_copy: b.hash.slice(0, 16), match: a.hash === want && b.hash === want };
  } catch (e) { res.error = String(e.message || e); }
  finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp folder, leave it */ } }
  return res;
}

// ---------------------------------------------------------------- advice
function installHint(what, ctx = {}) {
  const py = ctx.python || (WIN ? 'python' : 'python3'), T = {
    node: { windows: 'winget install OpenJS.NodeJS.LTS', macos: 'brew install node', linux: 'sudo apt install nodejs npm   (or the LTS from https://nodejs.org)' },
    node_modules: { windows: 'cd ' + ENGINE + ' && npm install', macos: 'cd ' + ENGINE + ' && npm install', linux: 'cd ' + ENGINE + ' && npm install' },
    python: { windows: 'winget install Python.Python.3.12   (not the Microsoft Store shortcut)', macos: 'brew install python@3.12', linux: 'sudo apt install python3 python3-pip python3-venv   (3.10 or later, 3.11 or later for the farm)' },
    python_modules: { windows: py + ' -m pip install numpy pillow faster-whisper', macos: py + ' -m pip install numpy pillow faster-whisper', linux: py + ' -m pip install numpy pillow faster-whisper   (inside a venv if pip refuses: python3 -m venv ~/film-venv)' },
    ffmpeg: { windows: 'winget install Gyan.FFmpeg', macos: 'brew install ffmpeg', linux: 'sudo apt install ffmpeg   (or a full static build from https://johnvansickle.com/ffmpeg/)' },
    ffmpeg_full: { windows: 'winget install Gyan.FFmpeg   (the full build has libx264, libx265 and libvmaf)', macos: 'brew install ffmpeg   (Homebrew builds include them)', linux: 'sudo apt install ffmpeg   (or the full static build from https://johnvansickle.com/ffmpeg/)' },
    blender: { windows: 'winget install BlenderFoundation.Blender   (4.2 or later)', macos: 'brew install --cask blender', linux: 'sudo snap install blender --classic   (or the download from https://www.blender.org/download/)' },
    chrome: { windows: 'winget install Google.Chrome', macos: 'brew install --cask google-chrome', linux: 'Google Chrome from https://www.google.com/chrome/ (the .deb: sudo apt install ./google-chrome-stable_current_amd64.deb) or: npx playwright install chrome' },
    git: { windows: 'winget install Git.Git', macos: 'brew install git', linux: 'sudo apt install git' },
    gpu_driver: { windows: 'Install the graphics driver from the card maker (NVIDIA, AMD or Intel) and restart', macos: 'Update macOS (graphics drivers come with it)', linux: 'Install the vendor driver (for NVIDIA: sudo ubuntu-drivers install) and the Vulkan or Mesa packages (sudo apt install mesa-vulkan-drivers)' },
  };
  return (T[what] || {})[SYS] || '';
}
function recommend(sysinfo, gpuList, blender) {
  const nv = gpuList.find(g => g.vendor === 'nvidia'), amd = gpuList.find(g => g.vendor === 'amd'), apple = gpuList.find(g => g.vendor === 'apple');
  const best = gpuList.reduce((m, g) => Math.max(m, g.memory_gb || 0), 0), mem = apple ? sysinfo.memory_gb * 0.5 : best;
  const R = { capture_workers: Math.max(1, Math.min(4, Math.floor(mem / 3))), capture_workers_note: 'a starting point: about one worker per 3 GB of graphics memory (' + (mem || 0).toFixed(1) + ' GB counted); lower it if a render shows white frames' };
  R.whisper_device = nv ? 'cuda' : 'cpu';
  if (nv) R.blender_device = /rtx/i.test(nv.name) ? 'OPTIX' : 'CUDA'; else if (apple && process.arch === 'arm64') R.blender_device = 'METAL'; else if (amd) R.blender_device = MAC ? 'METAL' : 'HIP'; else R.blender_device = 'CPU';
  R.blender_note = 'the path trace is meant for a rented farm machine anyway; this is only the device Blender would use here' + (R.blender_device === 'CPU' ? ' (CPU is slow: use the farm)' : '');
  return R;
}

// ---------------------------------------------------------------- writing machine.json
function writeMachine(file, tools, rec, browser, force) {
  const exists = fs.existsSync(file); let cur;
  try { cur = exists ? readJSON(file) : { ...readJSON(path.join(ENGINE, 'machine.example.json')) }; } catch (e) { return { error: 'cannot read ' + file + ': ' + e.message }; }
  const changed = {}, kept = [], explicit = k => exists && Object.prototype.hasOwnProperty.call(cur, k);
  const setPath = (k, t) => {
    if (!t || !t.found) return;
    if (explicit(k) && t.configured_ok && !force) { kept.push(k); return; }
    const v = slash(t.path); if (cur[k] !== v) { cur[k] = v; changed[k] = v; }
  };
  setPath('python', tools.python); setPath('ffmpeg', tools.ffmpeg); setPath('ffprobe', tools.ffprobe); setPath('blender', tools.blender);
  const setting = (k, v) => { if (v === undefined) return; if (explicit(k) && !force) { kept.push(k); return; } if (JSON.stringify(cur[k]) !== JSON.stringify(v)) { cur[k] = v; changed[k] = v; } };
  setting('whisper_device', rec.whisper_device); setting('blender_device', rec.blender_device); setting('capture_workers', rec.capture_workers);
  if (browser && browser.found && browser.args) { if (explicit('browser_args') && browser.configured_ok && !force) kept.push('browser_args'); else if (JSON.stringify(cur.browser_args) !== JSON.stringify(browser.args)) { cur.browser_args = browser.args; changed.browser_args = browser.args; } }
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(cur, null, 2) + '\n');
  return { file, created: !exists, changed, kept };
}

// ---------------------------------------------------------------- main
async function main() {
  if (process.env.DOCTOR_BROWSER_PROBE) return browserChild();
  const { opt } = args(), quick = !!opt.quick;
  const machineFile = opt.machine && opt.machine !== true ? path.resolve(opt.machine) : path.join(ENGINE, 'machine.json');
  const jsonFile = opt.json && opt.json !== true ? path.resolve(opt.json) : path.join(ENGINE, 'doctor.json');
  const mf = readMachine(machineFile), M = mf.merged;
  note('Checking this PC (' + SYS + ')' + (quick ? ', quick' : '') + '. Machine file: ' + (mf.exists ? machineFile : 'none yet, using the example'));

  const missing = [], warnings = [], install = {}, rows = [];
  const need = (name, what) => { missing.push(name); if (what) install[name] = what; };
  const warn = (msg, what, key) => { warnings.push(msg); if (what) install[key || msg] = what; };
  const row = (thing, found, version, status) => rows.push([thing, found, version, status]);

  // The farm, when a project asks for it. --only=farm: this check alone
  // --project without a value is an error, not "no project": the farm check would be skipped in silence and the line would say ok
  if (opt.project === true || opt.project === '') { process.stdout.write(JSON.stringify({ ok: false, missing: [], warnings: ['--project needs a value: --project=<project.json or its folder>'], file: null }) + '\n'); process.exitCode = 1; return; }
  const farmR = farmCheck(M, opt.project ? opt.project : (process.env.FILM_PROJECT || null), !!opt.project);
  if (opt.only !== undefined) {
    if (opt.only !== 'farm') { process.stdout.write(JSON.stringify({ ok: false, missing: [], warnings: ['--only takes farm (it is ' + opt.only + ')'], file: null }) + '\n'); process.exitCode = 1; return; }
    farmReport(farmR, row, need, warn);
    for (const r of rows) note(String(r[0]).padEnd(22) + ' ' + String(r[1] || '').slice(0, 60).padEnd(30) + ' ' + r[3]);
    const out = opt.json && opt.json !== true ? jsonFile : null;
    if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify({ generated: new Date().toISOString(), engine: ENGINE, machine_file: mf.exists ? machineFile : null, only: 'farm', farm: farmR, install, missing, warnings, ok: missing.length === 0 }, null, 2) + '\n'); }
    process.stdout.write(JSON.stringify({ ok: missing.length === 0, missing, warnings, file: out }) + '\n');
    process.exitCode = missing.length === 0 ? 0 : 1;
    return;
  }

  // Node and its modules
  const nodeOk = atLeast(process.version, '18.15');
  row('Node', process.execPath, process.version, nodeOk ? 'ok' : 'too old, need 18.15 or later');
  if (!nodeOk) need('node', installHint('node'));
  const nm = nodeModules();
  for (const [n, v] of Object.entries(nm)) row('  node_modules/' + n, v ? 'installed' : '-', v || '', v ? 'ok' : 'MISSING: ' + installHint('node_modules'));
  const missNm = Object.keys(nm).filter(n => !nm[n]); if (missNm.length) need('node_modules', installHint('node_modules'));

  // Python
  const minimum = farmR.asked ? '3.11' : '3.10';          // cycles/request.py uses hashlib.file_digest
  const python = findPython(M, minimum);
  if (farmR.asked && (!python.found || !atLeast(python.version, minimum))) need('farm:python', 'Python 3.11 or later for the farm export digest');
  if (!python.found) { row('Python ' + minimum + '+', '-', '', 'MISSING: ' + installHint('python') + (python.tried.length ? '   (tried: ' + python.tried.map(t => t.path + ' ' + t.error).join('; ') + ')' : '')); need('python', installHint('python')); }
  else {
    const old = !atLeast(python.version, minimum);
    row('Python ' + minimum + '+', python.path + (python.args.length ? ' ' + python.args.join(' ') : ''), python.version, old ? 'too old: ' + installHint('python') : 'ok (' + python.source + ')');
    if (old) need('python', installHint('python'));
    for (const [dist, v] of Object.entries(python.mods)) { row('  ' + dist, v ? 'installed' : '-', v || '', v ? 'ok' : 'MISSING: ' + installHint('python_modules', { python: python.path })); if (!v) need('python:' + dist, installHint('python_modules', { python: python.path })); }
  }
  for (const t of python.tried || []) if (python.found && /Store stub/.test(t.error)) warn('Ignored the Microsoft Store python stub at ' + t.path);

  // FFmpeg and FFprobe
  const ffmpeg = findFfmpeg(M), ffprobe = findFfprobe(M, ffmpeg);
  if (!ffmpeg.found) { row('FFmpeg', '-', '', 'MISSING: ' + installHint('ffmpeg')); need('ffmpeg', installHint('ffmpeg')); }
  else {
    const f = ffmpeg.features; row('FFmpeg', ffmpeg.path, ffmpeg.version, 'ok (' + ffmpeg.source + ')');
    row('  libx264 / aac', f.libx264 && f.aac ? 'yes' : 'no', '', f.libx264 && f.aac ? 'ok' : 'MISSING: ' + installHint('ffmpeg_full'));
    if (!f.libx264) need('ffmpeg:libx264', installHint('ffmpeg_full')); if (!f.aac) need('ffmpeg:aac', installHint('ffmpeg_full'));
    row('  libx265', f.libx265 ? 'yes' : 'no', '', f.libx265 ? 'ok' : 'warning: HEVC encodes will not work');
    if (!f.libx265) warn('FFmpeg has no libx265 (HEVC encodes will not work)', installHint('ffmpeg_full'), 'ffmpeg:libx265');
    row('  libvmaf', f.libvmaf ? 'yes' : 'no', '', f.libvmaf ? 'ok' : 'warning: the VMAF quality score is not available');
    if (!f.libvmaf) warn('FFmpeg has no libvmaf (the VMAF quality score is not available)', installHint('ffmpeg_full'), 'ffmpeg:libvmaf');
  }
  if (!ffprobe.found) { row('FFprobe', '-', '', 'MISSING: ' + installHint('ffmpeg')); need('ffprobe', installHint('ffmpeg')); } else row('FFprobe', ffprobe.path, ffprobe.version, 'ok');

  // Blender
  const blender = findBlender(M);
  if (!blender.found) { row('Blender 4.2+', '-', '', 'warning, not found: ' + installHint('blender')); warn('Blender not found (only needed for the path-traced renders; a rented farm machine can do them)', installHint('blender'), 'blender'); }
  else if (blender.too_old) { row('Blender 4.2+', blender.path, blender.version, 'warning, too old (4.2 is the oldest the render script supports): ' + installHint('blender')); warn('Blender ' + blender.version + ' is older than 4.2, the oldest the render script supports', installHint('blender'), 'blender'); }
  else row('Blender 4.2+', blender.path, blender.version, 'ok (' + blender.source + ')');

  // Machine, graphics
  const sysinfo = systemInfo(), gpuList = gpus(), disk = diskFree(ENGINE);
  row('System', sysinfo.system + ' ' + sysinfo.release, sysinfo.arch, sysinfo.cpu + ', ' + sysinfo.threads + ' threads, ' + sysinfo.memory_gb + ' GB memory');
  if (!gpuList.length) { row('Graphics card', 'none found', '', 'warning: software rendering only, captures will be slow. ' + installHint('gpu_driver')); warn('No graphics card found', installHint('gpu_driver'), 'gpu'); }
  for (const g of gpuList) row('Graphics card', g.name, g.driver || '', (g.memory_gb ? g.memory_gb + ' GB' : 'memory unknown') + (g.unified_memory ? ' (shared with the system)' : ''));
  row('Free space', disk.path || '', '', disk.free_gb !== undefined ? disk.free_gb + ' GB free of ' + disk.total_gb + ' GB' : 'unknown');
  if (disk.free_gb !== undefined && disk.free_gb < 50) warn('Only ' + disk.free_gb + ' GB free where the engine is; a series needs tens of GB for frames and sound');

  // Browser
  const browser = findBrowser(M, nm);
  if (!browser.found) { row('Chrome + WebGL2', '-', '', 'MISSING: ' + (browser.error || '') + ' ' + installHint('chrome')); need('chrome', installHint('chrome')); }
  else if (!browser.webgl2 && browser.webgl2 !== undefined && !browser.renderer) { row('Chrome + WebGL2', 'launches, no WebGL2', browser.version || '', 'MISSING: ' + browser.error); need('chrome:webgl2', installHint('gpu_driver')); }
  else {
    row('Chrome + WebGL2', browser.renderer || '', browser.version, browser.gpu ? 'ok, real GPU with ' + (browser.args.join(' ') || 'default flags') : 'warning: only a software renderer works (slow)');
    if (!browser.gpu) warn('Chrome only gets a software WebGL2 renderer (' + browser.renderer + '): captures will be very slow', installHint('gpu_driver'), 'chrome:gpu');
  }

  // The steady backend the frames of a new project are drawn through
  const steady = steadyCheck(M, browser);
  if (steady.skipped) row('Steady backend', '-', '', 'not checked: ' + steady.skipped);
  else if (!steady.list.length) row('Steady backend', 'default flags', '', 'the browser as it is (steady_backend ' + steady.asked + '): a frame may come out in more than one way');
  else if (steady.working) row('Steady backend', steady.working, '', 'ok, draws on the card' + (steady.platform_default ? ' (the platform\'s own; machine.json steady_backend ' + steady.asked + ')' : ', as machine.json says') + (steady.working !== steady.list[0] ? '   warning: ' + steady.list[0] + ' did not' : ''));
  else row('Steady backend', steady.list.join(','), '', 'warning: none of them draws on the card; the capture then uses the browser\'s own backend');
  if (steady.unknown.length) warn('machine.json "steady_backend" names ' + steady.unknown.map(x => '"' + x + '"').join(', ') + ', which Chrome does not know as a graphics backend (known: ' + STEADY_NAMES.join(', ') + '): the capture skips it', 'Set steady_backend to d3d11on12 (Windows), vulkan or gl (Linux), or "default"', 'steady_backend:unknown');
  if (steady.list.length && !steady.working && !steady.skipped) warn('No steady backend (' + steady.list.join(', ') + ') draws on the graphics card: a new project\'s frames come out of the browser\'s own backend and the same frame may differ by a level in a few pixels', 'Name another in machine.json "steady_backend" (one name or a list, tried in order), or "default"', 'steady_backend:none');
  else if (steady.working && steady.working !== steady.list[0]) warn('The steady backend ' + steady.list[0] + ' does not draw on the card here; ' + steady.working + ' does', 'Put ' + steady.working + ' first in machine.json "steady_backend"', 'steady_backend:fallback');

  // Speech command, git
  const tts = findTts(M);
  if (tts.configured) { row('Speech command', tts.path || tts.command, '', tts.found ? 'ok (exists, not run)' : 'warning: not found'); if (!tts.found) warn('machine.json names a speech command that does not exist: ' + tts.command); }
  const git = findGit();
  if (git.found) row('git', git.path, git.version, 'ok'); else { row('git', '-', '', 'warning, not found: ' + installHint('git')); warn('git not found', installHint('git'), 'git'); }

  farmReport(farmR, row, need, warn);

  // Disk test
  let disktest = null;
  if (!quick) {
    note('Timing the disk (about ' + 'ten seconds)...');
    disktest = diskTest(opt.disk && opt.disk !== true ? path.resolve(opt.disk) : null);
    if (disktest.error) { row('Disk test', disktest.folder || '', '', 'could not run: ' + disktest.error); warn('The disk test could not run: ' + disktest.error); }
    else {
      const s = disktest.small_files, c = disktest.copy_check;
      row('Disk, small files', disktest.folder, '', s.write_files_per_s + ' files/s written, ' + s.read_files_per_s + ' read' + (s.write_files_per_s < 200 ? '   warning: too slow' : '   ok'));
      if (s.write_files_per_s < 200) warn('This drive writes only ' + s.write_files_per_s + ' small files a second (under 200): a shingled or very slow disk. Do not keep frames on it', 'Keep the project work folder (frames, sound) on a faster drive; set "work" in project.json');
      if (!s.read_back_ok) need('disk_small_files', 'Some small files read back different from what was written: check the disk and memory');
      row('Disk, 64 MB copy', c.method, '', c.write_fsync_mb_per_s + ' MB/s written with fsync, copy ' + (c.match ? 'verified, identical' : 'MISMATCH'));
      if (!c.match) need('disk_copy_verify', 'A copy read back different from what was written (a flipped bit): suspect the memory, then the disk. Run a memory test (Windows Memory Diagnostic, memtest86+) before trusting renders from this PC');
    }
  }

  // Recommendations and the result
  const rec = recommend(sysinfo, gpuList, blender);
  if (browser.found && browser.args) rec.browser_args = browser.args;
  const result = { generated: new Date().toISOString(), engine: ENGINE, machine_file: mf.exists ? machineFile : null, quick,
    system: sysinfo, gpus: gpuList, disk_free: disk,
    tools: { node: { found: true, path: process.execPath, version: process.version, ok: nodeOk }, node_modules: nm, python, ffmpeg, ffprobe, blender, chrome: browser, steady_backend: steady, tts, git },
    disk_test: disktest, farm: farmR, recommended: rec, install, missing, warnings };
  let written = null;
  if (opt.write) { written = writeMachine(machineFile, result.tools, rec, browser, !!opt.force); result.written = written; }
  fs.mkdirSync(path.dirname(jsonFile), { recursive: true }); result.ok = missing.length === 0; fs.writeFileSync(jsonFile, JSON.stringify(result, null, 2) + '\n');

  // The readable report
  const w = [0, 1, 2].map(i => Math.min(60, Math.max(...rows.map(r => String(r[i] || '').length), 5)));
  note('');
  for (const r of rows) note(String(r[0]).padEnd(22) + ' ' + String(r[1] || '').slice(0, 60).padEnd(w[1]) + ' ' + String(r[2] || '').padEnd(Math.min(w[2], 14)) + ' ' + r[3]);
  note('');
  note('Recommended settings (a starting point): capture_workers ' + rec.capture_workers + ', whisper_device ' + rec.whisper_device + ', blender_device ' + rec.blender_device + (rec.browser_args ? ', browser_args ' + JSON.stringify(rec.browser_args) : ''));
  if (written) note(written.error ? 'Could not write the machine file: ' + written.error : 'Machine file ' + written.file + (written.created ? ' created' : ' updated') + '; changed: ' + (Object.keys(written.changed).join(', ') || 'nothing') + (written.kept.length ? '; kept as they were: ' + written.kept.join(', ') : ''));
  else note('Run again with --write to put these paths and settings in machine.json.');
  if (missing.length) { note(''); note('MISSING (required):'); for (const m of missing) note('  ' + m + (install[m] ? '\n      ' + install[m] : '')); }
  if (warnings.length) { note(''); note('Warnings:'); for (const x of warnings) note('  ' + x); }
  note(''); note(result.ok ? 'Ready: everything required is present.' : 'Not ready: install what is missing, then run this again.'); note('Full result: ' + jsonFile);

  process.stdout.write(JSON.stringify({ ok: result.ok, missing, warnings, file: jsonFile }) + '\n');
  process.exitCode = result.ok ? 0 : 1;
}
main().catch(e => { process.stderr.write(String(e && e.stack || e) + '\n'); process.stdout.write(JSON.stringify({ ok: false, missing: ['doctor_crashed'], warnings: [String(e && e.message || e)], file: null }) + '\n'); process.exitCode = 1; });
