// Test of tools/doctor.cjs. Run: node proof/rules/doctor_test.cjs   (exit 0 = all passed)
// It checks the one-line result, the sections of the file, what is known to be on the development PC (skipped with a note on
// any other machine unless DOCTOR_TEST_STRICT is unset... see `here`), the fall back from wrong paths, and --write keeping keys.
// The real machine.json is never touched: every run gets --machine=<file under proof/work/doctor_test>.
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const ENGINE = path.resolve(__dirname, '..', '..'), WORK = path.join(ENGINE, 'proof', 'work', 'doctor_test'), DOCTOR = path.join(ENGINE, 'tools', 'doctor.cjs');
fs.rmSync(WORK, { recursive: true, force: true }); fs.mkdirSync(WORK, { recursive: true });

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
function run(a) {
  const r = spawnSync(process.execPath, [DOCTOR, ...a], { encoding: 'utf8', timeout: 180000 });
  const lines = r.stdout.trim().split('\n'); let one = null; try { one = JSON.parse(lines[lines.length - 1]); } catch { /* checked below */ }
  return { code: r.status, lines: lines.length, one, err: r.stderr };
}
// Development PC facts (Windows, this machine). On another machine these checks are skipped, the generic ones still run.
// the places the doctor looks in first on Windows, from this user's own folder; on a PC without them the cases that need them are skipped
const HOME = require('os').homedir().replace(/\\/g, '/');
const PY = HOME + '/AppData/Local/Programs/Python/Python312/python.exe', BL = HOME + '/.raea/tools/blender/blender.exe';
const here = process.platform === 'win32' && fs.existsSync(PY) && fs.existsSync(BL);
if (!here) console.log('note: not the development PC, the machine-specific checks are skipped');

// 1. A full run with the real machine settings (read only: --machine points at a copy).
const realCopy = path.join(WORK, 'machine_copy.json'); if (fs.existsSync(path.join(ENGINE, 'machine.json'))) fs.copyFileSync(path.join(ENGINE, 'machine.json'), realCopy);
const jf = path.join(WORK, 'full.json'), r1 = run(['--json=' + jf, '--machine=' + realCopy]);
ok(r1.lines === 1 && r1.one, 'stdout is exactly one line of JSON');
ok(r1.one && typeof r1.one.ok === 'boolean' && Array.isArray(r1.one.missing) && Array.isArray(r1.one.warnings) && r1.one.file === jf, 'the line has ok, missing, warnings and the file');
ok(r1.code === (r1.one && r1.one.ok ? 0 : 1), 'exit code follows ok (' + r1.code + ')');
ok(/Node/.test(r1.err), 'the readable table is on stderr');
const R = fs.existsSync(jf) ? JSON.parse(fs.readFileSync(jf, 'utf8')) : {};
for (const k of ['system', 'gpus', 'disk_free', 'tools', 'disk_test', 'recommended', 'install', 'missing', 'warnings', 'ok'])
  ok(k in R, 'section ' + k);
for (const k of ['node', 'node_modules', 'python', 'ffmpeg', 'ffprobe', 'blender', 'chrome', 'tts', 'git']) ok(R.tools && k in R.tools, 'tools.' + k);
ok(R.disk_test && R.disk_test.small_files && R.disk_test.small_files.write_files_per_s > 0, 'the disk test timed small files');
ok(R.disk_test && R.disk_test.copy_check && R.disk_test.copy_check.match === true, 'the 64 MB copy was verified (' + (R.disk_test && R.disk_test.copy_check && R.disk_test.copy_check.method) + ')');
ok(R.recommended && R.recommended.capture_workers >= 1 && R.recommended.capture_workers <= 4, 'capture workers between 1 and 4');
if (here) {
  const T = R.tools;
  ok(T.node.found && /^v\d+/.test(T.node.version), 'Node found ' + T.node.version);
  ok(Object.values(T.node_modules).every(Boolean), 'node_modules installed');
  ok(T.python.found && path.resolve(T.python.path).toLowerCase() === path.resolve(PY).toLowerCase() && Object.values(T.python.mods).every(Boolean), 'Python 3.12 with NumPy, Pillow, faster-whisper at the known path');
  ok(T.ffmpeg.found && T.ffmpeg.features.libx264 && T.ffmpeg.features.aac && T.ffmpeg.features.libvmaf, 'FFmpeg with libx264, aac, libvmaf');
  ok(T.ffprobe.found, 'FFprobe found');
  ok(T.blender.found && /^5\.2/.test(T.blender.version) && path.resolve(T.blender.path).toLowerCase() === path.resolve(BL).toLowerCase(), 'Blender 5.2 at the known path (' + T.blender.version + ')');
  ok(T.chrome.found && T.chrome.gpu === true && /NVIDIA/i.test(T.chrome.renderer || ''), 'Chrome with WebGL2 on the real GPU');
  const g = R.gpus.find(x => /2080 Ti/.test(x.name));
  ok(g && g.vendor === 'nvidia' && g.memory_gb >= 10.5 && g.memory_gb <= 11.5, 'NVIDIA RTX 2080 Ti with 11 GB');
  ok(R.recommended.whisper_device === 'cuda' && R.recommended.blender_device === 'OPTIX', 'recommends cuda and OPTIX');
  ok(r1.one.ok === true && r1.code === 0, 'everything required is present: exit 0');
}

// 2. A doctored machine file: Python, FFmpeg and FFprobe point at paths that do not exist.
const bad = path.join(WORK, 'machine_bad.json');
fs.writeFileSync(bad, JSON.stringify({ python: 'C:/nowhere/python.exe', ffmpeg: 'C:/nowhere/ffmpeg.exe', ffprobe: 'C:/nowhere/ffprobe.exe' }));
const r2 = run(['--quick', '--json=' + path.join(WORK, 'bad.json'), '--machine=' + bad]), B = JSON.parse(fs.readFileSync(path.join(WORK, 'bad.json'), 'utf8'));
ok(r2.one && r2.lines === 1, 'doctored run prints one line');
for (const k of ['python', 'ffmpeg', 'ffprobe']) {
  const t = B.tools[k], fellBack = t.found && t.source !== 'machine.json' && t.configured_ok === false, reported = !t.found && B.missing.includes(k) && B.install[k];
  ok(fellBack || reported, k + ': ' + (fellBack ? 'fell back to ' + t.path + ' (' + t.source + ')' : reported ? 'reported missing with an install hint' : 'NEITHER fell back nor reported'));
  ok(t.tried.some(x => /nowhere/.test(x.path) && x.error), k + ': the wrong path is listed as tried and failed');
}
ok(B.disk_test === null, '--quick skips the disk test');

// 3. Nothing found at all: bare names that exist nowhere, and a PATH with no programs, still gives hints (only where the fallbacks cannot find them).
const r3 = spawnSync(process.execPath, [DOCTOR, '--quick', '--json=' + path.join(WORK, 'nopath.json'), '--machine=' + bad], { encoding: 'utf8', env: { ...process.env, PATH: path.dirname(process.execPath) }, timeout: 120000 });
let N = null; try { N = JSON.parse(fs.readFileSync(path.join(WORK, 'nopath.json'), 'utf8')); } catch { /* checked next */ }
ok(N && r3.stdout.trim().split('\n').length === 1, 'run with a bare PATH still prints one line');
ok(N && Object.keys(N.install).every(k => typeof N.install[k] === 'string' && N.install[k].length > 3), 'every install hint is text');
ok(N && N.missing.every(m => m in N.install || /^(disk|node_modules)/.test(m)), 'every missing item has an install hint');

// 4. --write keeps unknown keys, keeps a working path, and replaces a dead one.
const wf = path.join(WORK, 'machine_write.json');
fs.writeFileSync(wf, JSON.stringify({ custom_key: { keep: [1, 2] }, python: here ? PY : 'python', ffmpeg: 'C:/nowhere/ffmpeg.exe' }, null, 2));
const r4 = run(['--quick', '--write', '--json=' + path.join(WORK, 'write.json'), '--machine=' + wf]), W = JSON.parse(fs.readFileSync(wf, 'utf8'));
ok(r4.one && W.custom_key && W.custom_key.keep[1] === 2, '--write keeps a key it does not know');
ok(!here || W.python === PY, '--write keeps a python path that works');
ok(W.ffmpeg !== 'C:/nowhere/ffmpeg.exe' || r4.one.missing.includes('ffmpeg'), '--write replaces a dead ffmpeg path with the one it found');
ok('whisper_device' in W && 'capture_workers' in W && 'blender_device' in W, '--write adds the recommended settings');
const before = fs.readFileSync(wf, 'utf8'); run(['--quick', '--write', '--json=' + path.join(WORK, 'write2.json'), '--machine=' + wf]);
ok(fs.readFileSync(wf, 'utf8') === before, 'a second --write changes nothing');
const wn = path.join(WORK, 'machine_new.json'); run(['--quick', '--write', '--json=' + path.join(WORK, 'write3.json'), '--machine=' + wn]);
ok(fs.existsSync(wn) && JSON.parse(fs.readFileSync(wn, 'utf8')).ffmpeg, '--write creates a machine file that does not exist yet');
// 5. steady_backend (integration list, item 7): documented in machine.example.json, and checked by the doctor.
const EX = JSON.parse(fs.readFileSync(path.join(ENGINE, 'machine.example.json'), 'utf8'));
ok('steady_backend' in EX && typeof EX._steady_backend === 'string' && /d3d11on12/.test(EX._steady_backend) && /FILM_STEADY_BACKEND/.test(EX._steady_backend), 'machine.example.json has steady_backend and says what it is');
ok(typeof R.tools.steady_backend === 'object' && Array.isArray(R.tools.steady_backend.list), 'the full result has tools.steady_backend with the list tried');
ok(/Steady backend/.test(r1.err), 'the table has a Steady backend row');
if (here) ok(R.tools.steady_backend.working === 'd3d11on12' && R.tools.steady_backend.platform_default === true && R.tools.steady_backend.attempts[0].real_gpu === true, 'not set: the platform\'s own d3d11on12 is tried and draws on the card');
const sb = (name, value) => { const f = path.join(WORK, 'machine_' + name + '.json'); fs.writeFileSync(f, JSON.stringify({ ...(fs.existsSync(realCopy) ? JSON.parse(fs.readFileSync(realCopy, 'utf8')) : {}), steady_backend: value })); const out = path.join(WORK, name + '.json'), r = run(['--quick', '--json=' + out, '--machine=' + f]); return { r, J: JSON.parse(fs.readFileSync(out, 'utf8')) }; };
const sUnknown = sb('steady_unknown', ['nosuchbackend', 'd3d11on12']);
ok(sUnknown.J.tools.steady_backend.unknown.join() === 'nosuchbackend' && sUnknown.J.warnings.some(w => /steady_backend.*nosuchbackend/.test(w)), 'a name Chrome does not know is a warning that names it');
const sDefault = sb('steady_default', 'default');
ok(sDefault.J.tools.steady_backend.list.length === 0 && /browser as it is/.test(sDefault.r.err) && !sDefault.J.warnings.some(w => /steady_backend/.test(w)), '"default" is the browser as it is: no backend tried, no warning');
const sNone = sb('steady_none', ['swiftshader']);
ok(sNone.J.tools.steady_backend.working === null && sNone.J.warnings.some(w => /No steady backend/.test(w)), 'a backend that does not draw on the card (swiftshader) is a warning, and none works');
// the machine file with a byte order mark (item 5): read as any other
const bomF = path.join(WORK, 'machine_bom.json'); fs.writeFileSync(bomF, '\uFEFF' + JSON.stringify({ python: here ? PY : 'python', steady_backend: 'default' }));
const rBom = run(['--quick', '--json=' + path.join(WORK, 'bom.json'), '--machine=' + bomF]);
ok(rBom.one && rBom.lines === 1 && !/does not parse/.test(rBom.err) && JSON.parse(fs.readFileSync(path.join(WORK, 'bom.json'), 'utf8')).tools.steady_backend.list.length === 0, 'a machine file that starts with a byte order mark is read (its steady_backend "default" was seen)');
// the real machine.json was not touched by any of this (only read, as a copy)
ok(!fs.existsSync(path.join(ENGINE, 'machine.json')) || fs.readFileSync(path.join(ENGINE, 'machine.json'), 'utf8') === fs.readFileSync(realCopy, 'utf8'), 'the real machine.json is unchanged');

console.log(fails ? '\n' + fails + ' check(s) FAILED' : '\nall checks passed'); process.exit(fails ? 1 : 0);
