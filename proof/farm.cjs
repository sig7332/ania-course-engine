// Proof: the farm (farm/farm.py, farm/watch.py, farm/providers, farm/pod) with the FAKE provider only. No provider is contacted, no key is read,
// nothing costs money. All of it is written under proof/work/_farm/ (and the series, read-only, is only the project's root).
//   node proof/farm.cjs [--only=case,case] [--skip-real]        exits 0 only when every case passed; prints one summary line
// Before and after a run it stops the fake machines an earlier failed run left behind (processes whose command line names proof/work/_farm);
// a process still running after every case passed is itself a failure.
// Start it as ONE job, about seven minutes (the real case runs two Blender processes one after the other, on the shared GPU, under a minute together):
//   node tools/job.cjs start --name=farm-proof -- node proof/farm.cjs        then      node tools/job.cjs wait <id>
//
// Cases (a case that needs no Blender uses the stub task: small real OpenEXR files, the same files and verbs as a real machine):
//   plan_refusals    the rules that refuse a request; a plan spends nothing and leaves no trace
//   real_blender     a few frames of e13_3.2 / g_seventh from the engine's own export, preview tier, ONE Blender process: plan, start, ticks to the end;
//                    then two of them again WITH passes (a second Blender process): the real passes file passes the farm's own checks; Blender
//                    is started with --python-exit-code 1; the denoise device is named at the preview tier (the guard is not blind there)
//   quality_stamp    frames traced at other settings (or with no stamp, or with words for numbers) do not count as in place; a frame a local
//                    render.py stamped and a variant's frame (tier "variant") do, and are not traced again; the farm's stamp has render.py's shape
//   machine_dies     a machine that dies mid-request: its frames are queued again and another is rented
//   bad_frames       a black frame and a truncated file: refused, counted by reason, traced again
//   wrong_settings   a machine that traces at other samples: every frame refused, then left to local after three tries
//   ceiling          the ceiling too small to rent; the ceiling reached in the middle of a request
//   stall            a task that makes no frame: the controller kills it, deletes the machine, rents another
//   dead_man         the controller goes silent: the machine's own watchdog deletes it
//   watchdog_rules   the watchdog on its own: the silence rule, the idle rule, and that a running task is work
//   stop             stop deletes every machine of the request, an orphan of it, and nothing of another request
//   pickup           a request continued by another controller from a copy of its folder
//   fallbacks        Blender download fallback, old driver (CUDA, never CPU), no GPU, wrong Blender, no watchdog, a streak of failing machines
//   guards           a changed export deletes the machines; disk short claims nothing; a second tick exits 3
//   safety           fake rentals, lost answers, lock order, cleanup and verification
//   boot             a slow boot alongside work, a dropped connection, an old watchdog and a failed protection
//   adapters         farm/providers/runpod.py and vast.py against a stand-in command line program (no provider contacted)
//   cpu_denoise      a task whose denoiser ran on the CPU fails loudly
//   units            price cap arithmetic and offer choice on made-up offers, rate limited logs, secrets
//   watch            farm/watch.py carries a request to the end; says only what changed; exit 3 when its passes run out
//   request_shape    a request with a wrong value is refused by name (a range for a shot that is not traced, chunk 0, a negative cap, an empty
//                    export); every command prints one JSON line; the `request` command, its id, and the driver's trace request (--from)
//   books            the books survive: a reader holding state.json open, state.json cut short (the pass before is used), both lost (tick says so,
//                    stop still deletes every machine by its label); tick and status by the request file
//   stop_always      stop and tick delete the machines when the export changed or is gone
//   ghost            a machine the books closed but the provider still lists is deleted by the next tick and by stop
//   dear_slow        a machine measured dearer than the request allows, or slower, gets no second range
//   reach            a machine that runs but does not answer yet is waited for; a setup that loses its connection is run again; reset clears a task
//   undeletable      a machine whose delete cannot be confirmed gets no more work and is tried again; stop names it and exits 1
//   host_ban         the reference frame of a host that is not the controller's own (pass, fail, nothing to compare); a refused host is not rented again
//   tiers            the farm holds no tier of its own: every name and alias of cycles/tiers.json plans at the table's numbers, hero is 256 samples,
//                    the default is the table's, numbers without a name are "custom", a name the table lacks is refused
//   passes           a request with passes: every frame comes home with its passes file and the shot's passes.json, verified like the plate;
//                    a cut passes file is refused and traced again; a frame without its passes is not in place for such a request; the pack
//                    never carries digest.cache.json
//   unverified       a task whose log names no denoise device: the books say unverified, counted for every task, said once
//   killed_tick      a pass killed right after it started a task (twice): the next pass takes the task up, no range is started twice
//   transfer_fails   a frame whose transfer never works is left to the local renderer after three fetches, not traced for ever
//   gives_up         a request that cannot rent under its cap ends as blocked after no_rent_passes passes; watch.py exits 2
//   manifest         the farm writes the plates' manifests at its last tick (cycles/manifest.py, --complete for a whole film)
//   manifest_window  a farm trace of a window: cycles/manifest.py --window=a,b --complete is complete inside the window and only there (cycles/clock.py)
//   doctor_farm      tools/doctor.cjs --only=farm: a project that traces on the farm needs ssh and a provider's program; no key is read
//   proof_itself     this proof fails on a case name it does not have (it must not pass on nothing)
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawnSync, spawn } = require('child_process');
const { ENGINE, machine, args } = require('../tools/lib.cjs'), M = machine(), { opt } = args();
const H = __dirname, W = path.join(H, 'work', '_farm'), SERIES = path.resolve(H, '..', '..', 'ania_curso', 'serie');
const FARM = path.join(ENGINE, 'farm', 'farm.py'), WATCH = path.join(ENGINE, 'farm', 'watch.py');
const known = new Set(['only', 'skip-real', 'no-sweep']);
for (const k of Object.keys(opt)) if (!known.has(k)) { console.log(JSON.stringify({ ok: false, error: 'unknown option --' + k })); process.exit(1); }
const only = opt.only ? opt.only.split(',') : null;
const say = (...a) => console.error(...a), sha1 = s => crypto.createHash('sha1').update(s).digest('hex');
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const PYARGS = ['-I', '-X', 'utf8'], ENV = { ...process.env, PYTHONUTF8: '1' };
const results = {}, extra = {};

// ------------------------------------------------------------------ helpers
const py = (a, o = {}) => spawnSync(M.python, [...PYARGS, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, env: ENV, ...o });
function farm(cmd, ref, pc, more = []) {
  const r = py([FARM, cmd, ...(ref ? [ref] : []), '--project=' + path.join(pc, 'project.json'), ...more]);
  const line = (r.stdout || '').trim().split('\n').pop() || '{}';
  let j; try { j = JSON.parse(line); } catch (e) { j = { error: 'no JSON: ' + line.slice(0, 200) + ' ' + (r.stderr || '').slice(-300) }; }
  return { code: r.status, j, err: r.stderr || '' };
}
function mkpc(name) {
  // a case that failed half way may have left a fake machine running in the folder (its watchdog ends it within `silent` seconds): Windows refuses to remove a folder a process stands in, so the removal is tried for a minute
  const pc = path.join(W, name); fs.rmSync(pc, { recursive: true, force: true, maxRetries: 60, retryDelay: 1000 }); fs.mkdirSync(pc, { recursive: true });
  fs.writeFileSync(path.join(pc, 'project.json'), JSON.stringify({ root: path.relative(pc, SERIES).replace(/\\/g, '/'), work: 'work' }));
  return pc;
}
// a small made-up export (what cycles/export.cjs writes, without the page): the stub needs only the shots' hashes
function synth(pc, ep, shots, lang = 'en') {
  const cy = path.join(pc, 'work', ep, lang, 'cy');
  for (const d of ['tex', 'assets', 'shots']) fs.mkdirSync(path.join(cy, d), { recursive: true });
  fs.writeFileSync(path.join(cy, 'set.json'), '{}');
  for (const [id, n] of Object.entries(shots)) {
    const hash = Array.from({ length: n }, (_, k) => sha1(ep + id + k).slice(0, 16));
    fs.writeFileSync(path.join(cy, 'shots', id + '.json'), JSON.stringify({ id, f0: 0, f1: n - 1, t0: 0, t1: n / 30, n, slots: 1, hash }));
    fs.writeFileSync(path.join(cy, 'shots', id + '.bin'), Buffer.alloc(16));
  }
  return cy;
}
// The stub's quality: 16 samples, threshold 0.05, 10 % size (192x108). No tier of cycles/tiers.json has these numbers, so the farm calls
// them what the table's reader does: "custom" (the name preview means its own numbers, 50 % size, and nothing else).
const STUBQ = { tier: 'preview', samples: 16, noise: 0.05, scale: 10 }, STUBT = 'custom';
const TABLE = JSON.parse(fs.readFileSync(path.join(ENGINE, 'cycles', 'tiers.json'), 'utf8')), TIERS_CJS = require('../cycles/tiers.cjs');
function req(over = {}) {
  return { lang: 'en', ceiling: 5, providers: ['fake'], quality: STUBQ, chunk: 4, test_frames: 4, measure_min: 4, max_machines: 1, silent: 30, idle: 120, stall: 20, grace: 60,
           blender: '5.2.4', fake: { stub: true, fast: true, retry_wait: 0, stub_seconds: 0.15, watchdog_retry: 1 }, ...over };
}
function put(pc, name, r) { const f = path.join(pc, name + '.req.json'); fs.writeFileSync(f, JSON.stringify(r)); return f; }
const rdirOf = (pc, id) => path.join(pc, 'work', 'farm', id);
const stateOf = (pc, id) => JSON.parse(fs.readFileSync(path.join(rdirOf(pc, id), 'state.json'), 'utf8'));
const readLog = (pc, id, f) => { try { return fs.readFileSync(path.join(rdirOf(pc, id), f), 'utf8'); } catch (e) { return ''; } };
function faults(pc, id, f) { fs.mkdirSync(rdirOf(pc, id), { recursive: true }); fs.writeFileSync(path.join(rdirOf(pc, id), 'fake_faults.json'), JSON.stringify(f)); }
function drive(pc, id, until, o = {}) {      // tick until until(result) is true (or give up)
  let last = null;
  for (let i = 0; i < (o.max || 60); i++) {
    const r = farm('tick', id, pc); last = r.j;
    if (r.code !== 0 && r.code !== 3) throw new Error('tick exit ' + r.code + ': ' + JSON.stringify(r.j) + r.err.slice(-300));
    if (until(r.j)) return r.j;
    sleep(o.sleep || 400);
  }
  throw new Error('no end after ' + (o.max || 60) + ' ticks; last: ' + JSON.stringify(last).slice(0, 500));
}
const finished = j => ['done', 'done_with_left', 'stopped', 'budget_stop'].includes(j.phase);
const check = (cond, what) => { if (!cond) throw new Error(what); };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const folderOf = (pc, id, mid) => path.join(rdirOf(pc, id), 'fake', mid);
const framesIn = d => fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.h')).length : 0;
const plates = (pc, ep, tier) => path.join(pc, 'work', ep, 'en', 'plates', ...(tier ? ['_tier_' + tier] : []));
function noBlender(maxMin = 15) {
  const t0 = Date.now();
  for (;;) {
    // Windows: tasklist. Linux and macOS (untested): pgrep, which prints the pids of processes named blender.
    const out = process.platform === 'win32' ? (spawnSync('tasklist', ['/FI', 'IMAGENAME eq blender.exe', '/NH'], { encoding: 'utf8' }).stdout || '')
      : ((spawnSync('pgrep', ['-x', 'blender'], { encoding: 'utf8' }).stdout || '').trim() ? 'blender.exe' : '');
    if (!/^blender\.exe\s/im.test(out)) return;      // the program by its own name: mcp-for-blender.exe (the editor's bridge) is not a Blender that traces
    if (Date.now() - t0 > maxMin * 60000) throw new Error('another Blender has been running for ' + maxMin + ' minutes: the GPU is not mine to share');
    say('  a Blender is running: waiting for the GPU'); sleep(15000);
  }
}
// Fake machines a failed case (or a run that was killed) left running: the processes whose command line names this proof's own
// work folder. They would hold their folders (Windows refuses to remove a folder a process stands in) and keep a GPU or a pid busy.
// Windows: the process list with command lines from PowerShell. Linux and macOS (untested): ps.
function strays() {
  const key = W.toLowerCase();
  const rows = process.platform === 'win32'
    // PowerShell answers in the console's code page unless told otherwise: a folder with an accent in its name then never matched, and the sweep was blind there
    ? (spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Where-Object { $_.CommandLine } | ForEach-Object { "$($_.ProcessId)`t$($_.CommandLine)" }'], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout || '').split(/\r?\n/)
    : (spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout || '').split('\n').map(l => l.trim().replace(/^(\d+)\s+/, '$1\t'));
  return rows.map(l => l.split('\t')).filter(c => c.length >= 2 && c[1].toLowerCase().includes(key) && parseInt(c[0]) !== process.pid && !/proof[\\/]farm\.cjs/.test(c[1])).map(c => parseInt(c[0]));
}
function sweep(when) {
  const pids = strays();
  for (const pid of pids) { try { process.kill(pid); } catch (e) { } }
  if (pids.length) { say('  ' + when + ': stopped ' + pids.length + ' process(es) of fake machines left running under ' + W); sleep(800); }
  return pids.length;
}
const THREE = [{ gpu: 'NVIDIA GeForce RTX 4090', price: 0.40 }, { gpu: 'NVIDIA GeForce RTX 3090', price: 0.25 }, { gpu: 'NVIDIA GeForce RTX 5080', price: 0.30 }];      // distinct kinds: the farm rents one machine of an unmeasured kind
const cases = [];
const addCase = (name, fn) => cases.push([name, fn]);

// ------------------------------------------------------------------ plan_refusals
addCase('plan_refusals', () => {
  const pc = mkpc('pc_plan'); synth(pc, 't_plan', { s1: 8 });
  const base = req({ ep: 't_plan', id: 'p1' });
  const refused = (over, word) => {
    const o = { ...base, ...over }; for (const k of Object.keys(over)) if (over[k] === undefined) delete o[k];
    const r = farm('plan', put(pc, 'x', o), pc);
    check(r.code === 2 && r.j.refused && r.j.refused.includes(word), 'expected a refusal mentioning "' + word + '", got exit ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 300));
  };
  refused({ ceiling: undefined }, 'ceiling'); refused({ ceiling: 0 }, 'ceiling'); refused({ ceiling: -3 }, 'ceiling'); refused({ ceiling: '9' }, 'ceiling');
  refused({ providers: undefined }, 'providers'); refused({ providers: ['nowhere'] }, 'provider');
  refused({ colour: 'x' }, 'keys the farm does not know');
  refused({ quality: { tier: 'ultra' } }, 'tier');
  refused({ frames: { s1: [3, 99] } }, 'outside');
  refused({ shots: ['nope'] }, 'no shot');
  const plates1 = path.relative(path.join(pc, 'work'), plates(pc, 't_plan')).replace(/\\/g, '/');
  refused({ dest: plates1 }, 'must not go into the film');
  const ok = farm('plan', put(pc, 'ok', base), pc);
  check(ok.code === 0 && ok.j.frames.total === 8 && ok.j.frames.to_trace === 8 && ok.j.offers.length >= 1 && ok.j.expected.cost >= 0 && ok.j.quality.tier === STUBT && ok.j.quality.scale === 10, 'a good plan (the name preview with other numbers is "custom"): ' + JSON.stringify(ok.j).slice(0, 400));
  check(!fs.existsSync(rdirOf(pc, 'p1')), 'a plan must leave no folder behind');
  check(!fs.existsSync(path.join(pc, 'work', 'farm')) || fs.readdirSync(path.join(pc, 'work', 'farm')).length === 0, 'a plan wrote into the farm folder');
  // the same request without a ceiling cannot be started either, and starting needs an export
  const noexp = farm('plan', put(pc, 'y', { ...base, ep: 't_missing' }), pc);
  check(noexp.code === 2 && /no export/.test(noexp.j.refused || ''), 'no export is refused: ' + JSON.stringify(noexp.j));
  const unk = py([FARM, 'plan', '--colour=1']);
  check(unk.status === 1 && /usage/.test(unk.stdout), 'an unknown option is an error, not ignored');
  return 'refusals: ceiling missing, zero, negative, a string; providers missing or unknown; unknown key; unknown tier; frames out of range; unknown shot; preview into the film\'s plates; no export; unknown option. A plan wrote nothing.';
});

// ------------------------------------------------------------------ real_blender
addCase('real_blender', () => {
  if (opt['skip-real']) return 'skipped (--skip-real)';
  const pc = mkpc('pc_real'), ep = 'e13_3.2', srcCy = path.join(H, 'work', ep, 'en', 'cy'), cy = path.join(pc, 'work', ep, 'en', 'cy');
  if (!fs.existsSync(path.join(srcCy, 'set.json'))) {
    say('  no export of ' + ep + ' under proof/work: running cycles/export.cjs (see proof/plates.cjs)');
    const r = spawnSync(process.execPath, [path.join(ENGINE, 'cycles', 'export.cjs'), ep, '--lang=en', '--project=' + path.join(H, 'ania.project.json')], { encoding: 'utf8', cwd: ENGINE });
    check(r.status === 0, 'the engine export failed: ' + (r.stderr || '').slice(-300));
  }
  // the farm works on a copy of the export (its own work folder), so proof/work/e13_3.2 is only read: set.json, textures, assets, every shot's json, the one shot's frames
  fs.rmSync(path.join(pc, 'work'), { recursive: true, force: true });
  for (const d of ['shots']) fs.mkdirSync(path.join(cy, d), { recursive: true });
  fs.copyFileSync(path.join(srcCy, 'set.json'), path.join(cy, 'set.json'));
  fs.cpSync(path.join(srcCy, 'tex'), path.join(cy, 'tex'), { recursive: true }); fs.cpSync(path.join(srcCy, 'assets'), path.join(cy, 'assets'), { recursive: true });
  for (const f of fs.readdirSync(path.join(srcCy, 'shots'))) if (f.endsWith('.json') || f === 'g_seventh.bin') fs.copyFileSync(path.join(srcCy, 'shots', f), path.join(cy, 'shots', f));
  const shot = JSON.parse(fs.readFileSync(path.join(cy, 'shots', 'g_seventh.json'), 'utf8'));
  const a = 40, b = 43;                                             // four frames in the middle of the shot
  const id = 'real1';
  const r0 = req({ id, ep, shots: ['g_seventh'], frames: { g_seventh: [a, b] }, quality: { tier: 'preview', samples: 16, noise: 0.05, scale: 50 }, chunk: 4, test_frames: 4, measure_min: 4,
                   silent: 120, idle: 300, stall: 180, ceiling: 5, max_secs: 120, max_per_1000: 100, fake: { stub: false, fast: true, retry_wait: 0 } });
  delete r0.blender;                                                // the version this PC's Blender reports
  const f = put(pc, 'real', r0);
  const plan = farm('plan', f, pc);
  check(plan.code === 0 && plan.j.frames.to_trace === 4 && plan.j.blender && plan.j.dest.endsWith('_tier_preview'), 'plan: ' + JSON.stringify(plan.j).slice(0, 400));
  noBlender();
  const t0 = Date.now();
  const st = farm('start', f, pc);
  check(st.code === 0 && st.j.rented === 1, 'start: ' + JSON.stringify(st.j) + st.err.slice(-300));
  const end = drive(pc, id, finished, { max: 400, sleep: 2000 });
  const secs = (Date.now() - t0) / 1000;
  check(end.phase === 'done' && end.frames.in_place === 4 && end.frames.traced_in_cloud === 4 && Object.keys(end.refused).length === 0, 'end: ' + JSON.stringify(end).slice(0, 500));
  const d = path.join(plates(pc, ep, 'preview'), 'g_seventh');
  let sizes = [];
  for (let k = a; k <= b; k++) {
    const n = 'f_' + String(k).padStart(5, '0');
    check(fs.readFileSync(path.join(d, n + '.h'), 'utf8').trim() === shot.hash[k], 'frame ' + k + ' stamp is not the shot\'s hash');
    const q = JSON.parse(fs.readFileSync(path.join(d, n + '.q'), 'utf8'));
    check(q.tier === 'preview' && q.samples === 16 && q.scale === 50 && q.noise === 0.05 && q.blender, 'frame ' + k + ' quality stamp: ' + JSON.stringify(q));
    const raw = fs.readFileSync(path.join(d, n + '.exr')); sizes.push(raw.length);
    check(raw.readUInt32LE(0) === 0x01312f76, 'frame ' + k + ' is not an OpenEXR file');
  }
  check(!fs.existsSync(path.join(plates(pc, ep), 'g_seventh')), 'a preview frame went into the film\'s plates folder');
  const s = stateOf(pc, id), m = Object.values(s.machines)[0];
  check(m.end && m.why === 'done' && m.frames === 4, 'the machine was not deleted when done: ' + JSON.stringify(m).slice(0, 300));
  check(fs.existsSync(path.join(folderOf(pc, id, m.id), 'DELETED')), 'the fake machine is not marked deleted');
  // the frames decode in Blender's own image library at the size asked (half of 1920x1080)
  noBlender();
  const px = spawnSync(M.blender, ['-b', '--factory-startup', '--python-expr', "import bpy,sys\nim=bpy.data.images.load(sys.argv[-1]);print('SIZE',im.size[0],im.size[1])", '--', path.join(d, 'f_' + String(a).padStart(5, '0') + '.exr')], { encoding: 'utf8' });
  check(/SIZE 960 540/.test(px.stdout), 'a frame is not 960x540: ' + (px.stdout || '').slice(-200));
  const spent = end.spent;
  // the CPU-denoise guard is not blind at this preview tier: Cycles' log named the device, and nothing is booked as unverified
  check(typeof m.denoise_device === 'string' && m.denoise_device.length > 2 && !/\bCPU\b/i.test(m.denoise_device) && !end.unverified && !(s.unverified || {}).denoise_device,
    'at the preview tier the log must name the denoise device: ' + JSON.stringify([m.denoise_device, end.unverified]));
  // Blender was started so that a failing script ends it with an error: --python-exit-code 1 before -P (the machine's own record of what it started)
  const starts = fs.readFileSync(path.join(folderOf(pc, id, m.id), 'farm', 'starts.log'), 'utf8');
  check(/\tstarted pid \d+\t.* -b --python-exit-code 1 .* -P .*task\.py --/.test(starts), 'Blender was not started with --python-exit-code 1: ' + starts.slice(0, 400));
  // the stamp is the one render.py wrote on the machine, completed by the controller: the same keys a local trace writes, and the farm's own
  const q0 = JSON.parse(fs.readFileSync(path.join(d, 'f_' + String(a).padStart(5, '0') + '.q'), 'utf8'));
  check(q0.provider === 'fake' && q0.request === id && q0.traced_at && q0.device && /^\d+\.\d+/.test(q0.blender) && TIERS_CJS.same(q0, r0.quality), 'the farm\'s stamp completes render.py\'s: ' + JSON.stringify(q0));
  // ---- the same shot, two frames, WITH passes: the frames in place have none, so they are traced again, and the real passes file must pass the farm's checks
  const id2 = 'real2', f2 = put(pc, 'real2', { ...r0, id: id2, frames: { g_seventh: [a, a + 1] }, passes: true });
  const plan2 = farm('plan', f2, pc);
  check(plan2.code === 0 && plan2.j.passes === true && plan2.j.frames.to_trace === 2 && plan2.j.frames.in_place === 0, 'frames without passes are not in place for a request with passes: ' + JSON.stringify(plan2.j).slice(0, 300));
  noBlender();
  const st2 = farm('start', f2, pc); check(st2.code === 0 && st2.j.rented === 1, 'start with passes: ' + JSON.stringify(st2.j) + st2.err.slice(-300));
  const end2 = drive(pc, id2, finished, { max: 400, sleep: 2000 });
  check(end2.phase === 'done' && end2.frames.in_place === 2 && end2.frames.traced_in_cloud === 2 && Object.keys(end2.refused).length === 0 && end2.passes === true, 'end with passes: ' + JSON.stringify(end2).slice(0, 500));
  const pj = JSON.parse(fs.readFileSync(path.join(d, 'passes.json'), 'utf8')), psizes = [];
  for (let k = a; k <= a + 1; k++) {
    const n = 'f_' + String(k).padStart(5, '0'), praw = fs.readFileSync(path.join(d, n + '.passes.exr')); psizes.push(praw.length);
    check(praw.readUInt32LE(0) === 0x01312f76 && praw.length > 100000, 'the passes of frame ' + k + ' are not an OpenEXR file of a real size: ' + praw.length);
    check(pj.frames[String(k)] && pj.frames[String(k)].hash === shot.hash[k] && pj.frames[String(k)].slots, 'passes.json has no line for frame ' + k + ': ' + JSON.stringify(pj.frames).slice(0, 200));
    const q = JSON.parse(fs.readFileSync(path.join(d, n + '.q'), 'utf8')); check(q.passes === true && q.tier === 'preview' && q.request === id2, 'the stamp of frame ' + k + ' does not say passes: ' + JSON.stringify(q));
  }
  check(Array.isArray(pj.lights) && pj.lights.length >= 1 && pj.set && pj.shot === 'g_seventh', 'passes.json is render.py\'s own record (set, lights, families): ' + JSON.stringify(pj).slice(0, 200));
  check(!fs.existsSync(path.join(d, 'f_' + String(a + 2).padStart(5, '0') + '.passes.exr')), 'a frame the request did not ask for got passes');
  const m2 = Object.values(stateOf(pc, id2).machines)[0]; check(m2.end && m2.why === 'done', 'the second machine was deleted: ' + JSON.stringify(m2).slice(0, 200));
  extra.real = { frames: 4, seconds: Math.round(secs), spent_usd: spent, machine_device: m.device, denoise_device: m.denoise_device, exr_bytes: sizes, shot_hash_unique: new Set(shot.hash).size,
    passes_frames: 2, passes_bytes: psizes, passes_lights: pj.lights.length, passes_families: (pj.families || []).length };
  return 'plan, start and ' + end.ticks + ' ticks carried 4 frames (' + a + ' to ' + b + ') of ' + ep + ' g_seventh through ONE Blender at 16 samples, half size, in ' + Math.round(secs) + ' s; verified, stamped (tier preview, 16 spl, scale 50), machine deleted; denoiser device reported: ' + m.denoise_device
    + '; Blender ran with --python-exit-code 1; then 2 of them again with passes through a second Blender: passes files of ' + psizes.join(' and ') + ' bytes whole by the farm\'s own check, on record in passes.json (' + pj.lights.length + ' lights), stamped passes';
});

// ------------------------------------------------------------------ quality_stamp
addCase('quality_stamp', () => {
  const pc = mkpc('pc_q'), ep = 't_q'; synth(pc, ep, { s1: 6 });
  const d = path.join(plates(pc, ep, STUBT), 's1'); fs.mkdirSync(d, { recursive: true });
  const hashes = JSON.parse(fs.readFileSync(path.join(pc, 'work', ep, 'en', 'cy', 'shots', 's1.json'), 'utf8')).hash;
  const frame = (k, q) => { const n = path.join(d, 'f_' + String(k).padStart(5, '0')); fs.writeFileSync(n + '.exr', Buffer.alloc(9000, 7)); if (q) fs.writeFileSync(n + '.q', JSON.stringify(q)); fs.writeFileSync(n + '.h', hashes[k]); };
  frame(0, { tier: 'standard', samples: 48, noise: 0.05, scale: 10 });       // right hash, other samples
  frame(1, { tier: 'preview', samples: 16, noise: 0.02, scale: 10 });        // other noise threshold
  frame(2, { tier: 'preview', samples: 16, noise: 0.05, scale: 20 });        // other size
  frame(3, null);                                                            // no stamp: traced at unknown settings
  frame(4, { tier: 'preview', samples: 16, noise: 0.05, scale: 10 });        // right
  const id = 'q1', f = put(pc, 'q', req({ id, ep }));
  const plan = farm('plan', f, pc);
  check(plan.code === 0 && plan.j.frames.in_place === 1 && plan.j.frames.to_trace === 5, 'only the frame at the same settings is in place: ' + JSON.stringify(plan.j.frames));
  const lax = farm('plan', put(pc, 'q2', req({ id: 'q2', ep, accept_unstamped: true })), pc);
  check(lax.j.frames.in_place === 2, 'accept_unstamped counts the unstamped frame too: ' + JSON.stringify(lax.j.frames));
  check(farm('start', f, pc).code === 0, 'start');
  const end = drive(pc, id, finished);
  check(end.phase === 'done' && end.frames.in_place === 6 && end.frames.traced_in_cloud === 5, 'end: ' + JSON.stringify(end).slice(0, 300));
  for (let k = 0; k < 6; k++) { const q = JSON.parse(fs.readFileSync(path.join(d, 'f_' + String(k).padStart(5, '0') + '.q'), 'utf8')); check(q.samples === 16 && q.noise === 0.05 && q.scale === 10 && q.tier === (k === 4 ? 'preview' : STUBT) && !!q.request === (k !== 4), 'frame ' + k + ' still carries other settings (frame 4 was in place and keeps the stamp it had): ' + JSON.stringify(q)); }
  // the stamp is written last: install() is run with a write that dies on the .h, and what it leaves behind is looked at (units: install_order)
  // ---- the farm's stamp has the shape of the one cycles/render.py writes on a builder's PC (and wrote on the machine): the same keys, numbers as numbers
  const fq = JSON.parse(fs.readFileSync(path.join(d, 'f_00000.q'), 'utf8'));
  for (const k of ['tier', 'samples', 'noise', 'scale', 'device', 'provider', 'blender', 'at']) check(fq[k] !== undefined && fq[k] !== null, 'the farm\'s stamp lacks ' + k + ', which a local trace writes: ' + JSON.stringify(fq));
  check(typeof fq.samples === 'number' && typeof fq.noise === 'number' && typeof fq.scale === 'number' && fq.provider === 'fake' && fq.request === id && fq.gpu && fq.traced_at && fq.blender === 'stub',
    'the stamp holds JSON numbers, the machine\'s own stamp (its Blender, its time) and what the controller adds: ' + JSON.stringify(fq));
  check(TIERS_CJS.same(fq, { samples: 16, noise: 0.05, scale: 10 }) && TIERS_CJS.nameOf(fq) === fq.tier, 'cycles/tiers.cjs (the driver\'s reader) takes the farm\'s stamp for the request\'s quality: ' + JSON.stringify(fq));
  // ---- stamps of other origins, shot s2 of another film: what counts and what is traced again
  const ep2 = 't_q2'; synth(pc, ep2, { s2: 7 });
  const d2 = path.join(plates(pc, ep2, STUBT), 's2'); fs.mkdirSync(d2, { recursive: true });
  const h2 = JSON.parse(fs.readFileSync(path.join(pc, 'work', ep2, 'en', 'cy', 'shots', 's2.json'), 'utf8')).hash;
  const frame2 = (k, q) => { const n = path.join(d2, 'f_' + String(k).padStart(5, '0')); fs.writeFileSync(n + '.exr', Buffer.alloc(9000, 7)); if (q !== null) fs.writeFileSync(n + '.q', typeof q === 'string' ? q : JSON.stringify(q)); fs.writeFileSync(n + '.h', h2[k]); };
  const variant = { theme: 'night', base: 'ania', made_from: 'x', lights: {}, materials: {}, tool: 'cycles/variant.py 1' };
  frame2(0, { tier: 'custom', samples: 16, noise: 0.05, scale: 10, device: 'OPTIX', provider: 'local', blender: '5.2.4 LTS', at: '2026-12-26T10:00:00' });      // what a local render.py writes: in place
  frame2(1, { tier: 'custom', samples: '16', noise: '0.05', scale: '10' });                                    // words for numbers: no stamp
  frame2(2, { tier: 'variant', variant, samples: 16, noise: 0.05, scale: 10, blender: '5.2.4', traced_with: '5.2.4', at: 't' });      // a variant of plates of this quality: in place for its look
  frame2(3, { tier: 'variant', variant, samples: 64, noise: 0.02, scale: 10 });                                 // a variant of plates of another quality: not this quality
  frame2(4, { tier: 'custom', samples: 16, noise: 0.05 });                                                      // one of the three is missing: no stamp
  frame2(5, '{"tier": "custom", "samples": 16, ');                                                              // a stamp cut short: no stamp
  frame2(6, { tier: 'final', samples: 16, noise: 0.05, scale: 10 });                                            // another name, the same numbers: the name does not count
  const idv = 'q3', fv = put(pc, 'q3', req({ id: idv, ep: ep2 }));
  const planv = farm('plan', fv, pc);
  check(planv.code === 0 && planv.j.frames.in_place === 3 && planv.j.frames.to_trace === 4, 'a local stamp, a variant of the same quality and another name for the same numbers are in place; words for numbers, a variant of another quality, a stamp without its size and a cut stamp are not: ' + JSON.stringify(planv.j.frames));
  const laxv = farm('plan', put(pc, 'q4', req({ id: 'q4', ep: ep2, accept_unstamped: true })), pc);
  check(laxv.j.frames.in_place === 6, 'accept_unstamped takes the three frames whose stamp says nothing, never the variant of another quality: ' + JSON.stringify(laxv.j.frames));
  check(farm('start', fv, pc).code === 0, 'start q3');
  const endv = drive(pc, idv, finished);
  check(endv.phase === 'done' && endv.frames.in_place === 7 && endv.frames.traced_in_cloud === 4, 'end q3: ' + JSON.stringify(endv).slice(0, 300));
  for (const k of [0, 2, 6]) {
    const n = path.join(d2, 'f_' + String(k).padStart(5, '0'));
    check(fs.readFileSync(n + '.exr').equals(Buffer.alloc(9000, 7)), 'frame ' + k + ' was in place and was traced again all the same');
  }
  const kept = JSON.parse(fs.readFileSync(path.join(d2, 'f_00002.q'), 'utf8')); check(kept.tier === 'variant' && kept.variant.theme === 'night', 'the variant\'s frame lost its stamp: ' + JSON.stringify(kept));
  for (const k of [1, 3, 4, 5]) { const q = JSON.parse(fs.readFileSync(path.join(d2, 'f_' + String(k).padStart(5, '0') + '.q'), 'utf8')); check(q.request === idv && q.samples === 16 && q.tier === STUBT, 'frame ' + k + ' was not traced again: ' + JSON.stringify(q)); }
  return 'frames at other samples, noise, size or with no stamp are not in place (plan: 1 of 6) and are traced again and restamped; the farm\'s stamp has the keys of a local trace\'s and JSON numbers, and the driver\'s reader takes it; a frame stamped by a local render.py, a variant\'s frame of the same quality and another name for the same numbers stayed untouched (3 of 7), words for numbers, a variant of another quality, a stamp without its size and a cut stamp were traced again (4)';
});

// ------------------------------------------------------------------ machine_dies
addCase('machine_dies', () => {
  const pc = mkpc('pc_die'), ep = 't_die'; synth(pc, ep, { s1: 12 });
  const id = 'die1'; faults(pc, id, { 1: { die_after: 2 } });
  const f = put(pc, 'd', req({ id, ep, chunk: 6, test_frames: 6 }));
  check(farm('start', f, pc).code === 0, 'start');
  const end = drive(pc, id, finished, { max: 80 });
  const s = stateOf(pc, id), ms = Object.values(s.machines);
  check(end.phase === 'done' && end.frames.in_place === 12, 'end: ' + JSON.stringify(end).slice(0, 300));
  check(ms.length >= 2 && ms[0].why === 'gone', 'the first machine should be recorded as gone, and a second rented: ' + JSON.stringify(ms.map(m => [m.id, m.why])));
  check(/LOST machine fake-1 is gone/.test(readLog(pc, id, 'events.log')), 'the loss is an event');
  check(ms.every(m => m.end), 'every machine is closed at the end');
  check(framesIn(path.join(plates(pc, ep, STUBT), 's1')) === 12, 'all 12 frames are in place');
  return 'machine 1 died after 2 frames of its range; the controller saw it gone, queued its 6 frames again and rented machine 2: ' + ms.length + ' machines, 12 of 12 frames in place';
});

// ------------------------------------------------------------------ bad_frames
addCase('bad_frames', () => {
  const pc = mkpc('pc_bad'), ep = 't_bad'; synth(pc, ep, { s1: 12 });
  const id = 'bad1'; faults(pc, id, { 1: { black: [7], truncate: [9], wrong_hash: [10] } });
  const f = put(pc, 'b', req({ id, ep, chunk: 12, test_frames: 12 }));
  check(farm('start', f, pc).code === 0, 'start');
  const end = drive(pc, id, finished, { max: 60 });
  check(end.phase === 'done' && end.frames.in_place === 12, 'end: ' + JSON.stringify(end).slice(0, 400));
  check(end.refused.black === 1 && end.refused['truncated file'] === 1 && end.refused['rendered from another export'] === 1 && Object.keys(end.refused).length === 3, 'refusals counted by reason: ' + JSON.stringify(end.refused));
  const sus = readLog(pc, id, 'suspects.tsv').trim().split('\n');
  check(sus.length === 3 && sus.some(l => l.includes('\tblack\t')) && sus.some(l => l.includes('truncated file')), 'suspects.tsv: ' + sus.join(' | '));
  const s = stateOf(pc, id); check(Object.keys(s.tries).length === 3, 'each refused frame has a try on the books: ' + JSON.stringify(s.tries));
  const d = path.join(plates(pc, ep, STUBT), 's1');
  for (const k of [7, 9, 10]) { const raw = fs.readFileSync(path.join(d, 'f_' + String(k).padStart(5, '0') + '.exr')); check(raw.length > 5000, 'frame ' + k + ' was traced again'); }
  return 'a black frame, a truncated file and a frame with another hash were each refused once (counted: ' + JSON.stringify(end.refused) + '), written to suspects.tsv, traced again and accepted; 12 of 12 in place';
});

// ------------------------------------------------------------------ wrong_settings
addCase('wrong_settings', () => {
  const pc = mkpc('pc_ws'), ep = 't_ws'; synth(pc, ep, { s1: 3 });
  const id = 'ws1'; faults(pc, id, { '*': { wrong_samples: true } });
  const f = put(pc, 'w', req({ id, ep, chunk: 3, test_frames: 3, max_machines: 1 }));
  check(farm('start', f, pc).code === 0, 'start');
  const end = drive(pc, id, finished, { max: 60 });
  check(end.phase === 'done_with_left' && end.frames.in_place === 0 && end.frames.left_to_local === 3 && end.refused['traced at other settings than the request'] === 9, 'end: ' + JSON.stringify(end).slice(0, 500));
  check(framesIn(path.join(plates(pc, ep, STUBT), 's1')) === 0, 'no frame at other settings was installed');
  // the task reports what it was asked for, but the stamp render.py left beside one frame names other samples: that frame is refused, and traced again
  const ep2 = 't_ws2'; synth(pc, ep2, { s1: 4 });
  const id2 = 'ws2'; faults(pc, id2, { '*': { stamp_other: [1] } });
  check(farm('start', put(pc, 'w2', req({ id: id2, ep: ep2 })), pc).code === 0, 'start 2');
  const end2 = drive(pc, id2, finished, { max: 60 });
  check(end2.phase === 'done' && end2.frames.in_place === 4 && end2.refused['traced at other settings than the request'] === 1 && Object.keys(end2.refused).length === 1, 'a frame whose own stamp names other samples than the request is refused once, by that reason: ' + JSON.stringify(end2).slice(0, 400));
  const q1 = JSON.parse(fs.readFileSync(path.join(plates(pc, ep2, STUBT), 's1', 'f_00001.q'), 'utf8'));
  check(q1.samples === 16 && /\ts1\t1\ttraced at other settings/.test(readLog(pc, id2, 'suspects.tsv')), 'the frame in place is the second trace, stamped at the request\'s samples: ' + JSON.stringify(q1));
  return 'a machine that traced at other samples than the request: 9 refusals ("traced at other settings"), nothing installed, 3 frames left to the local renderer after three tries each; a frame whose task reported the right numbers but whose own stamp (f_<k>.q) named others was refused once and traced again';
});

// ------------------------------------------------------------------ ceiling
addCase('ceiling', () => {
  const pc = mkpc('pc_ceil'), ep = 't_ceil'; synth(pc, ep, { s1: 12 });
  // (1) a ceiling that cannot pay for an hour of the cheapest machine: nothing is rented
  const a = farm('start', put(pc, 'c1', req({ id: 'c1', ep, ceiling: 0.2 })), pc);
  check(a.code === 2 && /ceiling/.test(a.j.refused) && /no room/.test(a.j.refused), 'start with a ceiling too small: ' + JSON.stringify(a.j));
  check(!fs.existsSync(path.join(rdirOf(pc, 'c1'), 'fake')) && !fs.existsSync(path.join(rdirOf(pc, 'c1'), 'state.json')), 'a refused start rented nothing and left no books');
  // (2) the ceiling reached in the middle of a request: the books are aged to look like a long run
  const id = 'c2'; faults(pc, id, { 1: { stall_after: 0 } });
  const f = put(pc, 'c2', req({ id, ep, ceiling: 3, stall: 600, chunk: 4, max_machines: 2 }));
  check(farm('start', f, pc).code === 0, 'start c2');
  drive(pc, id, j => j.machines.states.working === 1, { max: 20 });
  const sp = path.join(rdirOf(pc, id), 'state.json'), st = JSON.parse(fs.readFileSync(sp, 'utf8'));
  for (const m of Object.values(st.machines)) m.start -= 30 * 3600;              // 30 hours at US$0.40 an hour is US$12
  fs.writeFileSync(sp, JSON.stringify(st));
  const before = st.rented;
  const r = farm('tick', id, pc);
  check(r.code === 0 && r.j.phase === 'budget_stop' && /ceiling/.test(r.j.message) && r.j.left.length === 0 && r.j.deleted.length >= 1, 'the tick at the ceiling: ' + JSON.stringify(r.j).slice(0, 400));
  check(fs.existsSync(path.join(rdirOf(pc, id), 'BUDGET_STOP')) && stateOf(pc, id).rented === before, 'BUDGET_STOP is written and nothing was rented');
  const again = farm('tick', id, pc);
  check(again.j.phase === 'budget_stop' && stateOf(pc, id).rented === before && Object.values(stateOf(pc, id).machines).every(m => m.end), 'a later tick rents nothing');
  for (const m of Object.values(stateOf(pc, id).machines)) check(fs.existsSync(path.join(folderOf(pc, id, m.id), 'DELETED')), m.id + ' is not deleted');
  check(/BLOCK spend US\$/.test(readLog(pc, id, 'events.log')), 'the block is an event with a clear message');
  // (3) a ceiling that pays for three machines of six wanted: each live machine reserves 30 minutes and a range (US$0.2006 at US$0.40 an hour), and a
  // rental needs an hour of its price in hand: 0.90, 0.70 and 0.50 are over 0.40, 0.30 is not
  const SIX = ['RTX 4090', 'RTX 3090', 'RTX 5080', 'RTX 4080', 'L40S', 'RTX 5090'].map(g => ({ gpu: 'NVIDIA ' + g, price: 0.40 }));
  const ep3 = 't_ceil3'; synth(pc, ep3, { s1: 48 }); faults(pc, 'c3', { '*': { stall_after: 0 } });
  const s3 = farm('start', put(pc, 'c3', req({ id: 'c3', ep: ep3, ceiling: 0.9, max_machines: 6, stall: 600, fake: { ...req().fake, offers: SIX } })), pc);
  check(s3.code === 0 && s3.j.rented === 3 && /no offer fits/.test(s3.j.blocked) && Math.abs(s3.j.reserve - 0.6018) < 0.002, 'a ceiling of US$0.90 rents three machines of six wanted: ' + JSON.stringify(s3.j).slice(0, 400));
  for (let i = 0; i < 3; i++) { const t3 = farm('tick', 'c3', pc); check(t3.j.machines.rented_total === 3 && t3.j.rented === 0 && /no offer fits|ceiling/.test(t3.j.blocked || ''), 'later ticks rent no fourth machine: ' + JSON.stringify(t3.j).slice(0, 300)); }
  check(fs.readdirSync(path.join(rdirOf(pc, 'c3'), 'fake')).length === 3, 'three machines exist, not more');
  farm('stop', 'c3', pc);
  return 'a ceiling of US$0.20 against US$0.40 an hour: start refused (exit 2, "no room"), nothing rented. A running request aged to US$12 against US$3: the next tick wrote BUDGET_STOP, deleted every machine and rented nothing, nor did the tick after it. A ceiling of US$0.90 rented three machines of the six wanted (each reserves US$0.2006) and no fourth in three more ticks';
});

// ------------------------------------------------------------------ stall
addCase('stall', () => {
  const pc = mkpc('pc_stall'), ep = 't_stall'; synth(pc, ep, { s1: 8 });
  const id = 'st1'; faults(pc, id, { 1: { stall_after: 1 } });
  const f = put(pc, 's', req({ id, ep, chunk: 8, test_frames: 8, stall: 4 }));
  check(farm('start', f, pc).code === 0, 'start');
  let pid = null;
  const end = drive(pc, id, j => { if (pid === null) { const p = findPid(folderOf(pc, id, 'fake-1')); if (p) pid = parseInt(fs.readFileSync(p, 'utf8')); } return finished(j); }, { max: 80, sleep: 700 });
  const s = stateOf(pc, id), ms = Object.values(s.machines);
  check(end.phase === 'done' && end.frames.in_place === 8, 'end: ' + JSON.stringify(end).slice(0, 300));
  check(ms[0].why === 'stalled' && ms.length >= 2, 'machine 1 should have been deleted as stalled: ' + JSON.stringify(ms.map(m => [m.id, m.why])));
  check(/STALL task .* made no frame in 4 s/.test(readLog(pc, id, 'events.log')), 'the stall is an event');
  if (pid) check(!alive(pid), 'the hung task process (' + pid + ') was killed');
  return 'a task that hung after 1 frame: the controller saw no new frame in 4 s, killed the task, deleted the machine (why "stalled") and a second machine finished the shot (8 of 8)';
});
function findPid(machineDir) {
  const t = path.join(machineDir, 'farm', 't'); if (!fs.existsSync(t)) return '';
  for (const d of fs.readdirSync(t)) { const p = path.join(t, d, 'pid'); if (fs.existsSync(p)) return p; }
  return '';
}

// ------------------------------------------------------------------ dead_man
addCase('dead_man', () => {
  const pc = mkpc('pc_dm'), ep = 't_dm'; synth(pc, ep, { s1: 8 });
  const id = 'dm1'; faults(pc, id, { 1: { stall_after: 1 } });
  const f = put(pc, 'm', req({ id, ep, chunk: 8, test_frames: 8, silent: 4, idle: 600, stall: 600, ceiling: 5 }));
  check(farm('start', f, pc).code === 0, 'start');
  drive(pc, id, j => j.machines.states.working === 1, { max: 20 });
  const mdir = folderOf(pc, id, 'fake-1'), root = path.join(mdir, 'farm');
  const wd = parseInt(fs.readFileSync(path.join(root, 'watchdog.pid'), 'utf8')), tpid = parseInt(fs.readFileSync(findPid(mdir), 'utf8'));
  check(alive(wd) && alive(tpid), 'the watchdog (' + wd + ') and the task (' + tpid + ') run before the controller goes silent');
  // the controller "loses power": no more ticks. The machine must delete itself within silent + poll + a margin.
  const t0 = Date.now(); let gone = false;
  while (Date.now() - t0 < 40000) { if (fs.existsSync(path.join(mdir, 'DELETED'))) { gone = true; break; } sleep(500); }
  const secs = (Date.now() - t0) / 1000;
  check(gone, 'the machine did not delete itself within 40 s of the controller going silent');
  check(secs >= 2, 'it deleted itself suspiciously early (' + secs + ' s)');
  const log = fs.readFileSync(path.join(root, 'watchdog.log'), 'utf8');
  check(/the controller has been silent for \d+ s: this machine deletes itself/.test(log), 'the watchdog log names the reason: ' + log.slice(-300));
  sleep(1500); check(!alive(tpid), 'the watchdog killed the running task (' + tpid + ') before deleting');
  // the next tick sees it gone and (the books say so) rents another: then `stop` ends it
  const r = farm('tick', id, pc);
  check(Object.values(stateOf(pc, id).machines)[0].why === 'gone', 'the controller learned the machine was gone: ' + JSON.stringify(r.j).slice(0, 200));
  const stp = farm('stop', id, pc); check(stp.code === 0, 'stop afterwards');
  extra.dead_man_seconds_to_delete = Math.round(secs * 10) / 10;
  return 'with the controller silent (silent limit 4 s) the machine\'s own watchdog killed its running task and deleted the machine after about ' + Math.round(secs) + ' s; its log says why';
});

// ------------------------------------------------------------------ watchdog_rules (the pod side on its own)
addCase('watchdog_rules', () => {
  const WD = path.join(ENGINE, 'farm', 'pod', 'watchdog.py'), root = path.join(W, 'wd_root'); fs.rmSync(root, { recursive: true, force: true }); fs.mkdirSync(path.join(root, 't', 'x'), { recursive: true });
  const marker = path.join(root, 'DELETED');
  const del = [M.python, path.join(ENGINE, 'farm', 'pod', 'self_delete_fake.py'), 'delete', root];
  fs.writeFileSync(path.join(root, 'self_delete.json'), JSON.stringify({ check: [M.python, path.join(ENGINE, 'farm', 'pod', 'self_delete_fake.py'), 'check', root], delete: del, fallback: null, wipe: false }));
  const env = { ...ENV, FARM_ROOT: root, FARM_WD_RETRY: '1' };
  const run = a => spawnSync(M.python, [...PYARGS, WD, ...a], { encoding: 'utf8', env });
  const touch = () => { const f = path.join(root, 'hb'); fs.closeSync(fs.openSync(f, 'a')); const n = new Date(); fs.utimesSync(f, n, n); };
  check(/FARM_WATCHDOG ok/.test(run(['check']).stdout), 'check says ok');
  const st = run(['start', '600', '3', '1']);
  check(/FARM_WATCHDOG running 600 3/.test(st.stdout), 'start proves the loop runs: ' + st.stdout + st.stderr);
  const wd = parseInt(fs.readFileSync(path.join(root, 'watchdog.pid'), 'utf8')); check(alive(wd) && fs.existsSync(path.join(root, 'watchdog.alive')), 'pid alive and the alive file written');
  // a task is running (a live process with its pid file): the idle rule must NOT fire, however long the controller keeps talking
  const sleeper = spawnSync(M.python, [...PYARGS, '-c', 'import subprocess,sys;p=subprocess.Popen([sys.executable,"-c","import time;time.sleep(9)"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,stdin=subprocess.DEVNULL);print(p.pid)'], { encoding: 'utf8' });
  const tp = parseInt(sleeper.stdout.trim()); fs.writeFileSync(path.join(root, 't', 'x', 'pid'), String(tp));
  const t0 = Date.now();
  while (Date.now() - t0 < 6500) { touch(); sleep(400); check(!fs.existsSync(marker), 'the machine deleted itself while a task was running (the idle rule counted it as no work)'); }
  // the task ends (the process is killed): within the idle limit (3 s) plus a poll, with the controller still talking, the machine deletes itself
  try { process.kill(tp); } catch (e) { }
  const t1 = Date.now(); let fired = false;
  while (Date.now() - t1 < 15000) { touch(); if (fs.existsSync(marker)) { fired = true; break; } sleep(300); }
  const idleSecs = (Date.now() - t1) / 1000;
  check(fired, 'the idle rule never fired (a watchdog that never runs is the failure of 8 Dec 2026)');
  const log = fs.readFileSync(path.join(root, 'watchdog.log'), 'utf8'); check(/no task to run for \d+ s/.test(log), 'the log names the idle rule: ' + log.slice(-200));
  // a watchdog whose delete command is missing is refused at check time
  fs.writeFileSync(path.join(root, 'self_delete.json'), '{}');
  check(/FARM_WATCHDOG missing/.test(run(['check']).stdout), 'a machine that cannot delete itself says so');
  sleep(4500); check(!alive(wd), 'the loop ended after it deleted the machine');
  extra.watchdog_idle_seconds = Math.round(idleSecs * 10) / 10;
  return 'start proved the loop alive; a live task kept it from firing for 6.5 s (idle limit 3 s) with the controller talking; after the task ended the idle rule fired in ' + idleSecs.toFixed(1) + ' s and said why; check refuses a machine with no delete command';
});

// ------------------------------------------------------------------ stop
addCase('stop', () => {
  const pc = mkpc('pc_stop'), ep = 't_stop'; synth(pc, ep, { s1: 48 });
  const id = 'stop1', f = put(pc, 'st', req({ id, ep, chunk: 6, test_frames: 6, max_machines: 3, ceiling: 20, fake: { ...req().fake, offers: THREE } }));
  const s = farm('start', f, pc); check(s.code === 0 && s.j.rented === 3, 'three machines rented at start: ' + JSON.stringify(s.j).slice(0, 300));
  drive(pc, id, j => j.machines.states.working >= 1, { max: 20 });
  // an orphan of THIS request (rented, never booked) and a machine of another request on the same cloud
  const prefix = 'film-farm-' + JSON.parse(readLog(pc, id, 'request.json')).rental_namespace + '-', other = 'film-farm-' + sha1(id).slice(0, 8) + '-';
  const mk = (n, label) => { const d = path.join(rdirOf(pc, id), 'fake', n); fs.mkdirSync(path.join(d, 'farm'), { recursive: true }); fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify({ id: n, label, price: 0.4, gpu: 'x', started: 0 })); return d; };
  const orphan = mk('fake-90', prefix + 'orphan'), foreign = mk('fake-91', other + 'x');
  const live = Object.values(stateOf(pc, id).machines).filter(m => !m.end).map(m => m.id);
  const wdPids = live.map(mid => { try { return parseInt(fs.readFileSync(path.join(folderOf(pc, id, mid), 'farm', 'watchdog.pid'), 'utf8')); } catch (e) { return 0; } }).filter(Boolean);
  const r = farm('stop', id, pc);
  check(r.code === 0 && r.j.left.length === 0 && r.j.phase === 'stopped', 'stop: ' + JSON.stringify(r.j).slice(0, 400));
  for (const mid of [...live, 'fake-90']) check(r.j.deleted.includes(mid) && fs.existsSync(path.join(folderOf(pc, id, mid), 'DELETED')), mid + ' is not reported and marked deleted');
  check(!fs.existsSync(path.join(foreign, 'DELETED')), 'a machine of another request was deleted');
  check(/every machine of this request is deleted/.test(r.j.message), 'it says so: ' + r.j.message);
  sleep(800); for (const p of wdPids) check(!alive(p), 'watchdog ' + p + ' is still running after stop');
  const s2 = stateOf(pc, id); check(s2.phase === 'stopped' && Object.values(s2.machines).every(m => m.end), 'books closed');
  const t = farm('tick', id, pc); check(t.j.phase === 'stopped' && stateOf(pc, id).rented === s2.rented, 'a tick after stop rents nothing');
  // the STOP file does the same at the next tick
  const id2 = 'stop2', f2 = put(pc, 'st2', req({ id: id2, ep, chunk: 6, test_frames: 6, max_machines: 2, ceiling: 20, fake: { ...req().fake, offers: THREE } }));
  check(farm('start', f2, pc).code === 0, 'start 2'); fs.writeFileSync(path.join(rdirOf(pc, id2), 'STOP'), '');
  const t2 = farm('tick', id2, pc); check(t2.j.phase === 'stopped' && t2.j.deleted.length === 2, 'the STOP file: ' + JSON.stringify(t2.j).slice(0, 300));
  return 'stop deleted the 3 machines of the request and an orphan of it (labelled with the request\'s prefix), left a machine of another request alone, killed the watchdogs, and said so; the STOP file did the same at the next tick';
});

// ------------------------------------------------------------------ pickup
addCase('pickup', () => {
  const A = mkpc('pc_pickA'), B = mkpc('pc_pickB'), ep = 't_pick'; synth(A, ep, { s1: 16 }); synth(B, ep, { s1: 16 });
  const id = 'pick1', cloud = path.join(W, 'shared_cloud'); fs.rmSync(cloud, { recursive: true, force: true });
  const r0 = req({ id, ep, chunk: 4, test_frames: 4, max_machines: 1, ceiling: 20, fake: { stub: true, fast: true, retry_wait: 0, stub_seconds: 0.15, watchdog_retry: 1, base: cloud } });
  check(farm('start', put(A, 'p', r0), A).code === 0, 'start on A');
  const mid = drive(A, id, j => j.frames.in_place >= 4 && !finished(j), { max: 30 });
  const aState = stateOf(A, id), aHave = framesIn(path.join(plates(A, ep, STUBT), 's1'));
  check(aHave >= 4 && aHave < 16, 'A has made some progress: ' + aHave);
  // PC A is gone. PC B gets the request's folder and the plates made so far (a shared disk would do the same)
  fs.cpSync(rdirOf(A, id), rdirOf(B, id), { recursive: true });
  fs.rmSync(path.join(rdirOf(B, id), 'LOCK'), { force: true });
  fs.cpSync(plates(A, ep, STUBT), plates(B, ep, STUBT), { recursive: true });
  const end = drive(B, id, finished, { max: 60 });
  check(end.phase === 'done' && end.frames.in_place === 16, 'B finished it: ' + JSON.stringify(end).slice(0, 300));
  check(stateOf(A, id).ticks === aState.ticks && stateOf(B, id).ticks > aState.ticks, 'B did the work, A did not move');
  check(framesIn(path.join(plates(B, ep, STUBT), 's1')) === 16, 'all frames are in B\'s plates');
  check(Object.values(stateOf(B, id).machines).every(m => m.end), 'B deleted the machines');
  return 'request started and run by controller A to ' + aHave + ' of 16 frames; its folder and plates copied to controller B (own project, own export copy, the same fake cloud); B ticked it to the end (16 of 16, machines deleted) while A\'s books did not move';
});

// ------------------------------------------------------------------ fallbacks
addCase('fallbacks', () => {
  const pc = mkpc('pc_fb'), notes = [];
  const one = (name, fault, over = {}, o = {}) => {
    const ep = 't_fb_' + name; synth(pc, ep, { s1: 2 }); const id = 'fb_' + name; faults(pc, id, fault);
    const f = put(pc, name, req({ id, ep, chunk: 2, test_frames: 2, ceiling: 8, ...over }));
    const s = farm('start', f, pc); if (o.startRefused) return { s };
    check(s.code === 0, name + ' start: ' + JSON.stringify(s.j));
    return { s, id, end: drive(pc, id, o.until || finished, { max: 50 }) };
  };
  // (1) no route to blender.org: the controller sends the verified archive it keeps
  const fix = path.join(W, 'blender_fixture.tar.xz'), py1 = py(['-c', "import tarfile,io,sys\nt=tarfile.open(sys.argv[1],'w:xz')\nfor n,b in (('blender-fixture/blender',b'#fixture'),('blender-fixture/readme.txt',b'x')):\n i=tarfile.TarInfo(n);i.size=len(b);t.addfile(i,io.BytesIO(b))\nt.close()", fix]);
  check(py1.status === 0, 'fixture: ' + py1.stderr);
  const fixSha = crypto.createHash('sha256').update(fs.readFileSync(fix)).digest('hex');
  let r = one('inet', { 1: { no_internet: true } }, { blender_archive: fix, blender_sha256: fixSha });
  check(r.end.phase === 'done' && /cannot reach blender.org/.test(readLog(pc, r.id, 'events.log')), 'the download fallback: ' + readLog(pc, r.id, 'events.log').slice(-400));
  const bp = fs.readFileSync(path.join(folderOf(pc, r.id, 'fake-1'), 'farm', 'blender_path'), 'utf8'); check(bp.replace(/\\/g, '/').endsWith('/blender/blender'), 'the archive was unpacked and blender_path points into it: ' + bp);
  notes.push('no route to blender.org: archive sent and unpacked');
  // (1b) the archive on this PC does not match the checksum: it is not sent, the machine is refused
  r = one('badsha', { 1: { no_internet: true } }, { blender_archive: fix, blender_sha256: 'a'.repeat(64), max_machines: 1 }, { until: j => j.blocked || j.machines.rented_total >= 2 || finished(j) });
  const e1 = Object.values(stateOf(pc, r.id).machines)[0]; check(/error: .*does not match the checksum/.test(e1.why), 'a wrong archive is not sent: ' + e1.why);
  farm('stop', r.id, pc); notes.push('a wrong checksum is refused before anything is sent');
  // (2) driver too old for OptiX: CUDA with a note, never the CPU
  r = one('driver', { 1: { old_driver: true } });
  const m2 = Object.values(stateOf(pc, r.id).machines)[0]; check(m2.device === 'CUDA' && /driver 535 is older than the 575 OptiX needs: CUDA is used/.test(readLog(pc, r.id, 'events.log')), 'old driver: ' + m2.device + ' ' + readLog(pc, r.id, 'events.log').slice(-300));
  notes.push('old driver: CUDA with a note');
  // (3) no device Blender can use: setup fails, the machine is deleted; it never falls back to the CPU
  r = one('nogpu', { 1: { no_gpu: true } });
  const m3 = Object.values(stateOf(pc, r.id).machines)[0]; check(/setup failed.*FARM_NO_GPU_DEVICE/.test(m3.why) && m3.frames === 0, 'no GPU: ' + m3.why);
  check(!/CPU/.test(JSON.stringify(Object.values(stateOf(pc, r.id).machines).map(m => m.device))), 'no machine used the CPU');
  notes.push('no GPU device: setup fails, machine deleted, never CPU');
  // (4) another Blender version
  r = one('wrongver', { 1: { wrong_blender: true } });
  check(/FARM_WRONG_VERSION wanted 5.2.4/.test(Object.values(stateOf(pc, r.id).machines)[0].why), 'wrong Blender version refused'); notes.push('wrong Blender version: refused');
  // (5) a machine that cannot delete itself never gets work
  r = one('nowd', { 1: { no_watchdog: true } }, {}, { startRefused: true });
  const m5 = Object.values(stateOf(pc, 'fb_nowd').machines)[0]; check(r.s.code === 0 && r.s.j.phase === 'running' && r.s.j.errors.length && m5.end && /cannot delete itself/.test(m5.why) && m5.frames === 0 && !m5.task, 'no watchdog: ' + m5.why); notes.push('no watchdog: deleted at start');
  // (6) every machine fails: after four in a row nothing more is rented (a loop that rents and deletes forever costs money)
  r = one('streak', { '*': { no_gpu: true } }, { ceiling: 8 }, { until: j => !!j.blocked && /4 machines in a row/.test(j.blocked) });
  const s6 = stateOf(pc, r.id); check(s6.rented === 4 && Object.values(s6.machines).every(m => m.end), 'four machines, then no more: ' + s6.rented);
  farm('stop', r.id, pc); notes.push('four failing machines in a row: renting stops');
  return notes.join('; ');
});


// ------------------------------------------------------------------ export_changed, disk, lock
addCase('guards', () => {
  const pc = mkpc('pc_guards'), ep = 't_guard'; synth(pc, ep, { s1: 12 });
  const notes = [];
  // (1) the export changes under a running request: the tick refuses and the machines are deleted
  const id = 'g1', f = put(pc, 'g', req({ id, ep, chunk: 4, test_frames: 4, ceiling: 8 })); faults(pc, id, { 1: { stall_after: 0 } });
  check(farm('start', f, pc).code === 0, 'start'); drive(pc, id, j => j.machines.states.working === 1, { max: 20 });
  const sj = path.join(pc, 'work', ep, 'en', 'cy', 'shots', 's1.json'), S = JSON.parse(fs.readFileSync(sj, 'utf8')); S.hash[3] = 'ffffffffffffffff'; fs.writeFileSync(sj, JSON.stringify(S));
  const r = farm('tick', id, pc);
  check(r.code === 2 && /export changed/.test(r.j.refused) && /Every machine of the request was deleted/.test(r.j.refused), 'the changed export: ' + JSON.stringify(r.j));
  check(stateOf(pc, id).phase === 'blocked' && Object.values(stateOf(pc, id).machines).every(m => m.end), 'books closed after a changed export');
  notes.push('a changed export refuses the tick and deletes the machines');
  // (2) disk short: nothing claimed, said once
  const ep2 = 't_guard2'; synth(pc, ep2, { s1: 4 });
  const id2 = 'g2', f2 = put(pc, 'g2', req({ id: id2, ep: ep2, min_free_gb: 100000000 }));
  check(farm('start', f2, pc).code === 0, 'start 2');
  const t = drive(pc, id2, j => j.machines.states.ready === 1, { max: 20 });
  for (let i = 0; i < 3; i++) farm('tick', id2, pc);
  const ev = readLog(pc, id2, 'events.log'); check(/BLOCK disk short for the plates/.test(ev) && (ev.match(/disk short/g) || []).length === 1, 'disk short is one event: ' + ev);
  check(stateOf(pc, id2).machines['fake-1'].task === null && framesIn(path.join(plates(pc, ep2, STUBT), 's1')) === 0, 'no range was claimed');
  farm('stop', id2, pc); notes.push('disk short: nothing claimed, one event');
  // (2b) ... and nothing more is rented while it is short: the idle machine goes after `grace`, and no pass rents another to sit idle in its place
  const ep2b = 't_guard2b'; synth(pc, ep2b, { s1: 8 });
  const id2b = 'g2b'; check(farm('start', put(pc, id2b, req({ id: id2b, ep: ep2b, min_free_gb: 100000000, grace: 1, no_rent_passes: 2 })), pc).code === 0, 'start 2b');
  drive(pc, id2b, j => j.machines.live === 0, { max: 30, sleep: 600 });
  let l2b = null; for (let i = 0; i < 4; i++) l2b = farm('tick', id2b, pc);
  const s2b = stateOf(pc, id2b);
  check(l2b.code === 0 && l2b.j.phase === 'running' && s2b.rented === 1 && l2b.j.machines.live === 0 && /disk short/.test(l2b.j.blocked) && s2b.no_rent === 0 && framesIn(path.join(plates(pc, ep2b, STUBT), 's1')) === 0,
    'with the disk short the idle machine is deleted and no other is rented in its place (and the request is not ended for it): ' + JSON.stringify([l2b.j.phase, s2b.rented, l2b.j.machines, l2b.j.blocked, s2b.no_rent]));
  farm('stop', id2b, pc); notes.push('disk short: the idle machine went after its grace and 4 more passes rented none');
  // (3) a second tick while one runs: exit 3
  const id3 = 'g3', f3 = put(pc, 'g3', req({ id: id3, ep: ep2 })); check(farm('start', f3, pc).code === 0, 'start 3');
  const flag = path.join(W, 'lock_held.flag'); fs.rmSync(flag, { force: true });
  const holder = spawn(M.python, [...PYARGS, '-c', 'import sys,time;sys.path[:0]=[sys.argv[1]];import farm;f=farm.lock(sys.argv[2]);open(sys.argv[3],"w").write("held");time.sleep(8)', path.join(ENGINE, 'farm'), rdirOf(pc, id3), flag], { stdio: 'ignore', env: ENV });
  const t0 = Date.now(); while (!fs.existsSync(flag) && Date.now() - t0 < 20000) sleep(100);
  const busy = farm('tick', id3, pc); holder.kill();
  check(busy.code === 3 && busy.j.busy === true, 'a second tick while one runs exits 3: ' + busy.code + ' ' + JSON.stringify(busy.j));
  farm('stop', id3, pc); notes.push('a second tick exits 3 (busy)');
  return notes.join('; ');
});


// ------------------------------------------------------------------ the real adapters against a stand-in command line program (no provider is contacted)
const STUBCLI = `
import json, os, sys
st = os.environ['STUB_STATE']; os.makedirs(st, exist_ok=True); f = os.path.join(st, 'pods.json')
pods = json.load(open(f)) if os.path.exists(f) else []
a = sys.argv[1:]
open(os.path.join(st, 'calls.log'), 'a').write(json.dumps(dict(argv=a, key=os.environ.get('RUNPOD_API_KEY') or os.environ.get('VAST_API_KEY'))) + '\\n')
def out(x): print(json.dumps(x))
mode = os.environ.get('STUB_MODE', '')
if a[:1] in (['show'], ['search'], ['create'], ['destroy'], ['attach']):          # vastai's verbs; runpod's are catalog and pod
    raw = [x for x in a if x != '--raw']
    if raw[:2] == ['show', 'instances']: out({'instances': pods})
    elif raw[:2] == ['search', 'offers']:
        gpu = raw[2].split('gpu_name=')[1].split()[0].replace('_', ' ')
        out([dict(id=11, gpu_name=gpu, num_gpus=1, rentable=True, rented=False, hosting_type=1, reliability=0.995, geolocation='Texas, US', dph_total=0.31, machine_id=7, inet_up_cost=0.001, inet_down_cost=0.002),
             dict(id=12, gpu_name=gpu, num_gpus=1, rentable=True, rented=False, hosting_type=0, reliability=0.985, geolocation='Texas, US', dph_total=0.20, machine_id=8),
             dict(id=13, gpu_name=gpu, num_gpus=1, rentable=True, rented=False, hosting_type=1, reliability=0.999, geolocation='Beijing, CN', dph_total=0.10, machine_id=9),
             dict(id=14, gpu_name='Mystery 9000', num_gpus=1, rentable=True, rented=False, hosting_type=1, reliability=0.999, geolocation='Texas, US', dph_total=0.05, machine_id=10)])
    elif raw[:2] == ['create', 'instance']:
        if mode == 'gone': out({'success': False, 'error': 'no_such_ask'}); sys.exit(0)
        if mode == 'lost': sys.exit(1)
        label = raw[raw.index('--label') + 1]
        pods.append(dict(id=555, label=label, dph_total=0.31, actual_status='running', intended_status='running', public_ipaddr='5.6.7.8', ports={'22/tcp': [{'HostPort': '40022'}]}))
        json.dump(pods, open(f, 'w')); out({'success': True, 'new_contract': 555})
    elif raw[:2] == ['destroy', 'instance']:
        pods = [p for p in pods if p['id'] != int(raw[2])]; json.dump(pods, open(f, 'w')); out({'success': True})
    elif raw[:2] == ['attach', 'ssh']: out({'success': True})
    elif raw[:2] == ['show', 'invoices-v1']: out({'rows': [dict(instance_id=555, amount=0.07), dict(instance_id=999, amount=5)]})
    else: out({'error': 'unknown ' + ' '.join(raw)})
else:
    if a[:1] == ['catalog']:
        t = a[a.index('--cloud') + 1]
        out([dict(id='NVIDIA GeForce RTX 4090', secure=True, community=True, price={'secure': 0.89, 'community': 0.34}, availability='HIGH'),
             dict(id='NVIDIA Mystery 9000', secure=True, community=True, price={'secure': 0.1, 'community': 0.1}, availability='HIGH'),
             dict(id='NVIDIA RTX A6000', secure=True, community=False, price={'secure': 0.69}, availability='NONE')])
    elif a[:2] == ['pod', 'create']:
        if mode == 'stock': sys.stderr.write('there is no secure stock for this GPU\\n'); sys.exit(1)
        if mode == 'lost': sys.exit(0)
        pods.append(dict(id='pod1', name=a[2], status='RUNNING', cost=0.89, cloud='SECURE', dataCenterId='EU-1', ssh=dict(direct=dict(host='1.2.3.4', port=2222))))
        json.dump(pods, open(f, 'w')); out(pods[-1])
    elif a[:2] == ['pod', 'get']:
        p = [x for x in pods if x['id'] == a[2]]
        if p: out(p[0])
        else: sys.exit(1)
    elif a[:2] == ['pod', 'list']: out(pods)
    elif a[:2] == ['pod', 'delete']:
        pods = [x for x in pods if x['id'] != a[2]]; json.dump(pods, open(f, 'w')); print('{}')
`;
addCase('adapters', () => {
  fs.mkdirSync(W, { recursive: true });
  const script = path.join(W, 'stubcli.py'); fs.writeFileSync(script, STUBCLI);
  const TEST = `
import json, os, sys, shutil
E = ${JSON.stringify(ENGINE.replace(/\\/g, '/'))}
sys.path[:0] = [E + '/farm', E + '/tools', E + '/cycles']
import providers
from providers import Refused, Unknown
st = sys.argv[1]; shutil.rmtree(st, ignore_errors=True); os.environ['STUB_STATE'] = st
providers.settings.machine = lambda: {'runpod': [sys.executable, sys.argv[2]], 'vastai': [sys.executable, sys.argv[2]], 'ssh_key': os.path.join(st, 'nokey')}
os.environ['FARM_SSH_PUBKEY'] = 'ssh-ed25519 AAAAPUBLIC test'
os.environ['RUNPOD_API_KEY'] = 'rp-DUMMY-1111'; os.environ['VAST_API_KEY'] = 'vast-DUMMY-2222'
out = {}
ctx = dict(rdir=st, request={'tiers': ['secure', 'community']}, fast=True)
rp = providers.get('runpod', ctx)
offs = rp.offers()
out['rp_offers'] = sorted((o['kind'], o['price'], o['stock']) for o in offs)
o4 = [o for o in offs if o['tier'] == 'secure'][0]
r = rp.rent(o4, 'film-farm-abc-1', {})
out['rp_rent'] = [r['id'], r['price']]
s = rp.status('pod1'); out['rp_status'] = [s['state'], s['host'], s['port']]
out['rp_list'] = [x['label'] for x in rp.list_ours('film-farm-abc-')]
out['rp_list_other_prefix'] = rp.list_ours('film-farm-zzz-')
out['rp_delete'] = rp.delete('pod1'); out['rp_after'] = rp.list_ours('film-farm')
out['rp_gone'] = rp.status('pod1')['state']
os.environ['STUB_MODE'] = 'stock'
try: rp.rent(o4, 'film-farm-abc-2', {}); out['rp_stock'] = 'rented'
except Refused as e: out['rp_stock'] = 'Refused'
os.environ['STUB_MODE'] = 'lost'
try: rp.rent(o4, 'film-farm-abc-3', {}); out['rp_lost'] = 'rented'
except Unknown as e: out['rp_lost'] = 'Unknown'
os.environ['STUB_MODE'] = ''
calls = [json.loads(l) for l in open(os.path.join(st, 'calls.log'))]
assert all('--wait' not in c['argv'] for c in calls)
out['rp_key_in_env'] = all(c['key'] == 'rp-DUMMY-1111' for c in calls)
out['rp_key_not_in_argv'] = not any('rp-DUMMY' in ' '.join(c['argv']) for c in calls)
out['rp_pubkey_goes_in_env_var_of_pod'] = any('PUBLIC_KEY=ssh-ed25519 AAAAPUBLIC test' in c['argv'] for c in calls)
shutil.rmtree(st); os.environ['STUB_STATE'] = st
vs = providers.get('vast', ctx)
offs = vs.offers()
out['vast_offers'] = sorted((o['id'], o['price'], o['dc']) for o in offs)
r = vs.rent(offs[0], 'film-farm-abc-v', {})
out['vast_rent'] = [r['id'], r['price'], r['dc']]
s = vs.status(r['id']); out['vast_status'] = [s['state'], s['host'], s['port']]
out['vast_list'] = [x['id'] for x in vs.list_ours('film-farm-abc-')]
import time
invoice_calls = lambda: [c['argv'] for c in (json.loads(l) for l in open(os.path.join(st, 'calls.log'))) if 'invoices-v1' in c['argv']]
m = dict(id=r['id'], iid=555, start=time.time() - 3 * 86400)          # as farm.py's books hold it: seconds, not a date
out['vast_billed'] = vs.billed([m])
out['vast_billed_since'] = [a[a.index('-s') + 1] for a in invoice_calls()]
out['vast_billed_expect_since'] = time.strftime('%Y-%m-%d', time.gmtime(m['start']))
n_calls = len(invoice_calls())
out['vast_billed_next_tick'] = providers.get('vast', ctx).billed([m])   # the next tick is a new process: within 15 minutes it must not ask Vast again
out['vast_billed_calls_by_next_tick'] = len(invoice_calls()) - n_calls
os.makedirs(os.path.join(st, 'other'), exist_ok=True)                   # another request's folder: nothing kept there yet
out['vast_billed_text_start'] = providers.get('vast', dict(ctx, rdir=os.path.join(st, 'other'))).billed([dict(m, start='2026-12-01T00:00:00Z')])
out['vast_billed_text_since'] = invoice_calls()[-1][invoice_calls()[-1].index('-s') + 1]
out['vast_delete'] = vs.delete(r['id']); out['vast_after'] = vs.list_ours('film-farm')
os.environ['STUB_MODE'] = 'gone'
try: vs.rent(offs[0], 'film-farm-abc-w', {}); out['vast_gone'] = 'rented'
except Refused: out['vast_gone'] = 'Refused'
os.environ['STUB_MODE'] = 'lost'
try: vs.rent(offs[0], 'film-farm-abc-x', {}); out['vast_lost'] = 'rented'
except Unknown: out['vast_lost'] = 'Unknown'
print(json.dumps(out))
`;
  const f = path.join(W, 'adapters_test.py'); fs.writeFileSync(f, TEST);
  const r = spawnSync(M.python, [...PYARGS, f, path.join(W, 'stub_state'), script], { encoding: 'utf8', env: ENV });
  check(r.status === 0, 'adapter test failed: ' + (r.stderr || '').slice(-700));
  const o = JSON.parse(r.stdout.trim().split('\n').pop());
  check(JSON.stringify(o.rp_offers) === JSON.stringify([['NVIDIA GeForce RTX 4090', 0.89, true], ['NVIDIA GeForce RTX 4090 [community]', 0.34, true], ['NVIDIA RTX A6000', 0.69, false]]), 'runpod offers (the unknown card is left out, a card with no stock is listed as such): ' + JSON.stringify(o.rp_offers));
  check(o.rp_rent[0] === 'pod1' && o.rp_rent[1] === 0.89 && o.rp_status[0] === 'running' && o.rp_status[1] === '1.2.3.4' && o.rp_status[2] === 2222, 'runpod rent and status: ' + JSON.stringify(o));
  check(o.rp_list.length === 1 && Array.isArray(o.rp_list_other_prefix) && o.rp_list_other_prefix.length === 0 && o.rp_delete === true && o.rp_after.length === 0 && o.rp_gone === 'gone', 'runpod list and delete');
  check(o.rp_stock === 'Refused' && o.rp_lost === 'Unknown', 'a clean refusal is Refused, a lost answer is Unknown: ' + o.rp_stock + ' ' + o.rp_lost);
  check(o.rp_key_in_env && o.rp_key_not_in_argv && o.rp_pubkey_goes_in_env_var_of_pod, 'the key travels in the environment only: ' + JSON.stringify([o.rp_key_in_env, o.rp_key_not_in_argv]));
  check(JSON.stringify(o.vast_offers.map(x => x[0])) === JSON.stringify([11]), 'Vast offers: only the datacenter host (11) passes; 12 is not a datacenter host and under 0.99, 13 is in China, 14 is an unknown card: ' + JSON.stringify(o.vast_offers));
  check(o.vast_rent[0] === 'vast-555' && o.vast_status[0] === 'running' && o.vast_status[1] === '5.6.7.8' && o.vast_status[2] === 40022 && o.vast_list[0] === 'vast-555' && o.vast_delete === true && o.vast_after.length === 0, 'vast rent, status, list, delete: ' + JSON.stringify(o));
  check(o.vast_billed === 0.07 && o.vast_gone === 'Refused' && o.vast_lost === 'Unknown', 'vast charges read for our instance only; refusal and lost answer: ' + JSON.stringify([o.vast_billed, o.vast_gone, o.vast_lost]));
  check(o.vast_billed_since.length === 1 && o.vast_billed_since[0] === o.vast_billed_expect_since && o.vast_billed_text_start === 0.07 && o.vast_billed_text_since === '2026-12-01',
    'the charges are asked for from the day the first machine started, whether the books hold seconds (as farm.py does) or a date: ' + JSON.stringify([o.vast_billed_since, o.vast_billed_expect_since, o.vast_billed_text_start, o.vast_billed_text_since]));
  check(o.vast_billed_next_tick === 0.07 && o.vast_billed_calls_by_next_tick === 0, 'a new process within 15 minutes reads the kept figure and does not ask Vast again: ' + JSON.stringify([o.vast_billed_next_tick, o.vast_billed_calls_by_next_tick]));
  return 'runpod and vast adapters against a stand-in command line program: offers parsed (the unknown card, the Chinese host and the 0.985 non-datacenter host are left out by the series rules), rent, status, list by prefix, delete confirmed by the list, a clean refusal is Refused, a lost answer is Unknown, Vast charges counted for our instance only, the key only in the program environment';
});

// ------------------------------------------------------------------ cpu_denoise
addCase('cpu_denoise', () => {
  const pc = mkpc('pc_cpu'), ep = 't_cpu'; synth(pc, ep, { s1: 4 });
  const id = 'cpu1'; faults(pc, id, { 1: { cpu_denoise: true } });
  const f = put(pc, 'c', req({ id, ep, chunk: 4, test_frames: 4, ceiling: 8 }));
  check(farm('start', f, pc).code === 0, 'start');
  const end = drive(pc, id, j => j.alerts.length > 0 || finished(j), { max: 30 });
  check(end.alerts.some(a => /denoiser on the CPU/.test(a)), 'alert: ' + JSON.stringify(end.alerts));
  const s = stateOf(pc, id), m = Object.values(s.machines)[0];
  check(m.why === 'denoiser on the CPU' && m.end, 'the machine was deleted: ' + JSON.stringify(m).slice(0, 200));
  check(/BLOCK machine fake-1: the denoiser ran on the CPU .* 5\.6 s instead of 0\.13 s/.test(readLog(pc, id, 'events.log')), 'the event says why, loudly');
  check(framesIn(path.join(plates(pc, ep, STUBT), 's1')) === 0, 'no frame from that task was installed');
  farm('stop', id, pc);
  // and the real task's own check exists in task.py, which a real Blender run records
  const t = fs.readFileSync(path.join(ENGINE, 'farm', 'pod', 'task.py'), 'utf8');
  check(/Denoising on: \(\.\*\?\) \\\[/.test(t) && /the denoiser ran on the CPU/.test(t), 'task.py reads the Cycles log line and fails on a CPU');
  // the agent starts Blender so that a failing script is an error (exit 1), and a running task whose log already names a CPU fails at once
  const ag = fs.readFileSync(path.join(ENGINE, 'farm', 'pod', 'agent.py'), 'utf8');
  check(/\[blender_path\(\), '-b', '--python-exit-code', '1', [^\]]*'-P'/.test(ag), 'agent.py does not start Blender with --python-exit-code 1 before -P');
  const root = path.join(W, 'poll_root'), T = path.join(root, 't', 'x'); fs.rmSync(root, { recursive: true, force: true }); fs.mkdirSync(T, { recursive: true });
  const agent = a => spawnSync(M.python, [...PYARGS, path.join(ENGINE, 'farm', 'pod', 'agent.py'), ...a], { encoding: 'utf8', env: { ...ENV, FARM_ROOT: root } });
  check(/^NONE/.test(agent(['poll', 'x']).stdout) && /^NONE/.test(agent(['poll', 'never']).stdout), 'a task that was never started is NONE, not DEAD');
  const sl = spawnSync(M.python, [...PYARGS, '-c', 'import subprocess,sys;p=subprocess.Popen([sys.executable,"-c","import time;time.sleep(20)"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,stdin=subprocess.DEVNULL);print(p.pid)'], { encoding: 'utf8' });
  const tp = parseInt(sl.stdout.trim()); fs.writeFileSync(path.join(T, 'pid'), String(tp));
  fs.writeFileSync(path.join(T, 'log'), 's1 0/4 in 0.1 s (0 min so far)\nI0000 denoise.cpp:1] Denoising on: NVIDIA GeForce RTX 4090 (OptiX) [OPTIX_x]\n');
  check(/^RUN 1/.test(agent(['poll', 'x']).stdout), 'a running task whose log names the GPU runs on: ' + agent(['poll', 'x']).stdout);
  fs.appendFileSync(path.join(T, 'log'), 'I0000 denoise.cpp:1] Denoising on: Intel Core i9 CPU [CPU]\n');
  const early = agent(['poll', 'x']).stdout; try { process.kill(tp); } catch (e) { }
  check(/^FAIL the denoiser ran on the CPU \(Intel Core i9 CPU\)/.test(early), 'a running task whose log names a CPU fails at the next poll, not at the end of its range: ' + early);
  // a task's report is whole or not there (written under another name, then renamed), and poll never says DONE with half a one: the controller
  // reads what follows DONE as JSON, and a report caught half written ended the machine on an error and lost its range
  for (const f of ['task.py', 'stub_task.py']) { const src = fs.readFileSync(path.join(ENGINE, 'farm', 'pod', f), 'utf8');
    check(/os\.replace\(os\.path\.join\(T, 'DONE\.tmp'\), os\.path\.join\(T, 'DONE'\)\)/.test(src) && !/open\(os\.path\.join\(T, 'DONE'\), 'w'\)/.test(src), f + ' must write its DONE report under another name and rename it'); }
  const T2 = path.join(root, 't', 'y'); fs.mkdirSync(T2, { recursive: true }); fs.writeFileSync(path.join(T2, 'pid'), '0');
  fs.writeFileSync(path.join(T2, 'DONE'), '{"shot": "s1", "k0": 0, "k1"');
  const half = agent(['poll', 'y']).stdout; check(/^FAIL the report of the task \(DONE, 28 bytes\) cannot be read/.test(half), 'half a report is not answered as DONE: ' + half);
  fs.writeFileSync(path.join(T2, 'DONE'), '{"shot": "s1", "k0": 0, "k1": 3, "rendered": 4}');
  const whole = agent(['poll', 'y']).stdout.trim(); check(/^DONE \{/.test(whole) && JSON.parse(whole.slice(5)).k1 === 3, 'a whole report is answered as DONE with it: ' + whole);
  // task.py's own rule, run without Blender (a stand-in render.py that names a GPU device): EVERY "Denoising on:" line of the task's log counts, not only the last
  const troot = path.join(W, 'task_root'), tjob = path.join(troot, 'jobs', 'K'), tcy = path.join(tjob, 'cy'), tT = path.join(troot, 't', 'T1');
  fs.rmSync(troot, { recursive: true, force: true }); fs.mkdirSync(path.join(tcy, 'shots'), { recursive: true }); fs.mkdirSync(tT, { recursive: true }); fs.mkdirSync(path.join(troot, 'out'), { recursive: true });
  fs.writeFileSync(path.join(tjob, 'render.py'), ['class D:', "    name, use, type = 'Fake GPU', True, 'OPTIX'", 'class P:', "    devices, compute_device_type = [D()], 'OPTIX'", 'class C:', "    device = 'GPU'", "prefs, cy_, done, skipped, times, SAMPLES, NOISE, SCALE, TIER = P(), C(), 0, 0, [], 16, 0.05, 10, 'custom'", ''].join('\n'));
  fs.writeFileSync(path.join(tcy, 'shots', 's.json'), JSON.stringify({ id: 's', n: 1, f0: 0, f1: 0, hash: ['a'] }));
  const task = log => {
    for (const x of ['FAIL', 'DONE']) fs.rmSync(path.join(tT, x), { force: true });
    fs.writeFileSync(path.join(tT, 'log'), log);
    const r = spawnSync(M.python, [...PYARGS, path.join(ENGINE, 'farm', 'pod', 'task.py'), '--', tcy, path.join(troot, 'out'), 's', '--frames=0:0', '--samples=16', '--noise=0.05', '--scale=10', '--device=OPTIX', '--farmtask=' + tT], { encoding: 'utf8', env: ENV });
    return { code: r.status, fail: fs.existsSync(path.join(tT, 'FAIL')) ? fs.readFileSync(path.join(tT, 'FAIL'), 'utf8') : '', done: fs.existsSync(path.join(tT, 'DONE')) };
  };
  const GPU = 'I0000 denoise.cpp:1] Denoising on: NVIDIA GeForce RTX 4090 (OptiX) [OPTIX_x]\n', CPU = 'I0000 denoise.cpp:1] Denoising on: Intel Core i9 CPU [CPU]\n';
  const midCpu = task(CPU + GPU + GPU), allGpu = task(GPU + GPU);      // the CPU on the first frame only: the last device named is the GPU
  check(midCpu.code === 1 && !midCpu.done && /the denoiser ran on the CPU \(Intel Core i9 CPU\)/.test(midCpu.fail), 'task.py: a CPU on one frame fails the task, though every later line names the GPU: exit ' + midCpu.code + ' ' + midCpu.fail.slice(-200));
  check(allGpu.code === 1 && allGpu.fail && !/denoiser/.test(allGpu.fail), 'task.py: a log that names only the GPU passes the denoise check (the stand-in then fails where it looks for the frame it never made): ' + allGpu.fail.slice(-200));
  return 'a task whose denoiser ran on the CPU failed with the reason, raised an alert and a BLOCK event, deleted and banned the machine and installed nothing; agent.py starts Blender with --python-exit-code 1, calls a task it never started NONE, and fails a running task at the first poll after its log names a CPU; task.py itself (run on a stand-in render.py, no Blender) fails on a CPU named anywhere in its log, not only on the last line; a task writes its report whole (renamed into place) and poll answers half a report as a failure, never as DONE';
});

addCase('safety', () => {
  const r = py(['-B', '-c', `
import contextlib, io, json, os, sys, tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0, sys.argv[1])
import farm, watch
from providers import fake
import watchdog
farm.settings.machine = lambda: {}
fake.local_blender = lambda: sys.executable
with tempfile.TemporaryDirectory(dir=sys.argv[2]) as d:
    cloud = Path(d, 'cloud')
    def start(name):
        root = Path(d, name)
        P = SimpleNamespace(here=str(root), root=str(root), work=str(root), cfg={})
        shots = root / 'ep/en/cy/shots'
        shots.mkdir(parents=True)
        (shots.parent / 'set.json').write_text('{}')
        (shots / 's.json').write_text('{"id":"s","n":1,"hash":["h"]}')
        (shots / 's.bin').write_bytes(b'')
        f = root / 'ask.json'
        f.write_text(json.dumps(dict(id='same', ep='ep', lang='en', shots=['s'], quality=dict(scale=10), ceiling=5, silent=20, providers=['fake'], blender='5.2.4', fake=dict(base=str(cloud), stub=True))))
        return P, farm.cmd_start(P, str(f))
    A, (_, rc) = start('A')
    B, (_, rc2) = start('B')
    assert rc == rc2 == 0
    R = farm.load_run(A, 'same')
    assert R.live()[0]['watchdog'] and (cloud / 'fake-1/farm/watchdog.alive').exists()
    farm.check_watchdog(R, R.live()[0])
    assert farm.reconcile(R) and not (cloud / 'fake-2/DELETED').exists()
    with patch.object(fake.Fake, 'billed', side_effect=OSError()), patch.object(R, 'cost', return_value=3):
        assert R.spent() == 3
    with farm.lock(R.rdir), patch.object(farm, 'read_state', side_effect=AssertionError()):
        assert farm.cmd_tick(A, 'same')[1] == farm.cmd_stop(A, 'same')[1] == 3
    assert farm.cmd_stop(A, 'same')[0]['deleted'] == ['fake-1']
    assert not (cloud / 'fake-2/DELETED').exists()
    Path(B.work, 'ep/en/cy/shots/s.json').unlink()
    res, rc = farm.cmd_tick(B, 'same')
    assert rc == 2 and res['deleted'] == ['fake-2']
    rent = fake.Fake.rent
    def lost(*args):
        rent(*args)
        raise farm.Unknown('lost')
    with patch.object(fake.Fake, 'rent', lost), patch.object(fake.Fake, 'list_ours', return_value=[]):
        C, (res, rc) = start('C')
        assert rc == 1 and res['unconfirmed'] == res['pending'] and 'stop same' in res['message']
    assert farm.cmd_stop(C, 'same', res['pending'][0])[0]['deleted'] == ['fake-3']
    with patch.object(fake.Fake, 'rent', side_effect=farm.Unknown('lost')):
        D, (res, rc) = start('D')
    label, = res['pending']
    assert rc == 1 and farm.cmd_stop(D, 'same')[1] == farm.cmd_stop(D, 'same', 'wrong')[1] == 1
    with patch.object(fake.Fake, 'list_ours', return_value=None):
        assert farm.cmd_stop(D, 'same', label)[0]['pending'] == [label]
    assert farm.cmd_stop(D, 'same', label)[1] == farm.cmd_stop(D, 'same')[1] == 0
    assert 'acknowledged pending rental ' + label in Path(D.work, 'farm/same/events.log').read_text()
    with patch.object(fake.Fake, 'faults_for', return_value=dict(no_watchdog=True, delete_fails=3)):
        E, (res, rc) = start('E')
    assert rc == 1 and res['phase'] == 'blocked' and res['left'] == ['fake-4']
    assert farm.cmd_stop(E, 'same')[1] == 0
    stuck = (0, dict(phase='budget_stop', left=['m'], machines=dict(live=1)), '')
    with contextlib.redirect_stdout(io.StringIO()), patch.object(watch, 'farm', side_effect=[stuck, (0, dict(phase='budget_stop', left=[], machines=dict(live=0)), '')]) as calls:
        assert watch.main(['same', '--every=0']) == 0 and calls.call_args.args[0] == 'stop'
    with contextlib.redirect_stdout(io.StringIO()) as output, patch.object(watch, 'farm', return_value=stuck):
        assert watch.main(['same', '--every=0']) == 1
        assert json.loads(output.getvalue().splitlines()[-1])['left'] == ['m']
    with patch.object(watchdog, 'R', d), patch.object(watchdog, 'open', create=True, side_effect=OSError('disk full')), patch.object(watchdog, 'conf', return_value={'delete':['fake']}), patch.object(watchdog, 'run_argv', return_value=(0,'')) as delete, patch.object(watchdog.time, 'sleep'):
        watchdog.loop(1, 1, 1)
        assert delete.call_count == 3
    a = str(Path(d, 'a.exr'))
    Path(a + '.cmp.json').write_text('[{"psnr":99}]')
    with patch.object(farm, 'flat_exr', return_value=None), patch.object(farm.cyreq, 'blender', return_value='unused'), patch.object(farm.subprocess, 'run') as run:
        try: farm.compare_frames(a, 'b')
        except FileNotFoundError: pass
        else: raise AssertionError('a previous comparison passed')
        assert run.call_args.kwargs['check'] and '--python-exit-code' in run.call_args.args[0]
    R.req['accept_unstamped'] = True
    row = dict(hash='h', sha='a', sha_local='a')
    farm.verdict(R, 's', {0:row}, R.state['quality'])
    assert 'quality stamp' in row['why']
`, path.dirname(FARM), W], { timeout: 30000 });
  check(r.status === 0, 'farm safety: ' + (r.error || r.stderr));
  return 'same id in two projects, busy books, missing shot, lost answer, explicit acknowledgement, stuck delete, full disk, billing fallback, stale comparison and missing stamp';
});

addCase('boot', () => {
  const r = py(['-B', '-c', `
import json, sys, tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0, sys.argv[1])
import farm
from providers import fake, runpod, vast
farm.settings.machine = lambda: {}
fake.local_blender = lambda: sys.executable
with tempfile.TemporaryDirectory(dir=sys.argv[2]) as d:
    P = SimpleNamespace(here=d, root=d, work=d, cfg={})
    shots = Path(d, 'ep/en/cy/shots')
    shots.mkdir(parents=True)
    (shots.parent / 'set.json').write_text('{}')
    (shots / 's.json').write_text(json.dumps(dict(hash=['h']*24, id='s', n=24)))
    (shots / 's.bin').write_bytes(b'')
    req = json.loads(sys.argv[3])
    f = Path(d, 'ask.json')
    f.write_text(json.dumps(req))
    rd = Path(d, 'farm/test')
    rd.mkdir(parents=True)
    (rd / 'fake_faults.json').write_text(json.dumps({'*':dict(stall_after=0), '1':dict(no_watchdog=True)}))
    status, agent = fake.Fake.status, fake.Fake.agent
    seen = []
    def slow(self, mid):
        if mid == 'fake-1' and not seen:
            seen.append('lost')
            raise ConnectionError('provider status dropped')
        if mid in ('fake-1', 'fake-3') and mid not in seen:
            seen.append(mid)
        if mid == 'fake-1' and 'start' not in seen:
            return dict(state='starting')
        if mid == 'fake-3' and 'poll' not in seen:
            return dict(state='starting')
        return status(self, mid)
    def calls(self, m, verb, *args, **kw):
        if verb == 'start' and m['id'] == 'fake-2':
            seen.append('start')
        if verb == 'poll' and 'fake-3' in seen:
            seen.append('poll')
        return agent(self, m, verb, *args, **kw)
    try:
        with patch.object(fake.Fake, 'status', slow), patch.object(fake.Fake, 'agent', calls):
            res, rc = farm.cmd_start(P, str(f))
            assert rc == 0 and res['machines']['states']['working'] == 1 and res['errors'], res
            R = farm.load_run(P, 'test')
            assert R.state['machines']['fake-1']['end'] and 'cannot delete itself' in res['errors'][0] and R.live()[0]['watchdog']
            res, rc = farm.cmd_tick(P, 'test')
            assert rc == 0 and 'poll' in seen and res['machines']['states']['working'] == 2, res
        R = farm.load_run(P, 'test')
        m, other = R.live()
        assert m['task']['k1'] != other['task']['k1']
        root = Path(R.prov('fake').pod_root(m))
        pid = (root / 'watchdog.pid').read_text()
        (root / 'watchdog.py').write_text('raise SystemExit("no status")')
        del m['watchdog']
        del m['watchdog_status']
        farm.advance(R, m, [])
        assert not m['end'] and m['watchdog'] and (root / 'watchdog.pid').read_text() == pid
        with patch.object(fake.Fake, 'run_ok', side_effect=ConnectionError('ssh dropped')):
            farm.advance(R, m, [])
            assert m['fails_conn'] == 1 and not m['end']
        farm.advance(R, m, [])
        assert m['fails_conn'] == 0 and not m['end']
        with patch.object(fake.Fake, 'run_ok', side_effect=ConnectionError('ssh dropped')):
            for i in range(4):
                farm.advance(R, m, [])
                assert bool(m['end']) == (i == 3)
        for adapter in (runpod, vast):
            prov = farm.providers.get(adapter.__name__.split('.')[-1], dict(rdir=d, request=req))
            with patch.object(adapter, 'public_key', side_effect=RuntimeError('missing')), patch.object(prov, 'cli') as cli:
                R._prov[prov.name] = prov
                offer = dict(provider=prov.name, tier='secure', kind='x', gpu='x', id=1, price=0.1)
                machine, why = farm.rent_one(R, offer, 0.0001, 1, seen.append)
                assert not machine and why.startswith('refused') and not R.state['pending']
                cli.assert_not_called()
    finally:
        farm.cmd_stop(P, 'test')
`, path.dirname(FARM), W, JSON.stringify(req({ id: 'test', ep: 'ep', silent: 9, max_machines: 2, boot_wait: 12, min_free_gb: 0, fake: { ...req().fake, offers: THREE } }))], { timeout: 45000 });
  check(r.status === 0, 'farm boot: ' + (r.error || r.stderr));
  return 'independent boots, working while renting, confirmed deletion, missed passes, old watchdog and pre-create errors';
});

// ------------------------------------------------------------------ units (Python, made-up offers)
const UNIT = `
import json, os, sys, tempfile, time
sys.path[:0] = [os.path.join(${JSON.stringify(ENGINE.replace(/\\/g, '/'))}, 'farm'), os.path.join(${JSON.stringify(ENGINE.replace(/\\/g, '/'))}, 'tools'), os.path.join(${JSON.stringify(ENGINE.replace(/\\/g, '/'))}, 'cycles')]
import farm, providers
out = {}
# ---- the allowance
a = farm.allowance
out['cap_binds_when_few_frames_left'] = a(headroom=100.0, frames_left=1, abs_cap=0.0005)          # the series' formula would give 100
out['share_when_many_frames'] = a(headroom=10.0, frames_left=100000, abs_cap=0.0005)
out['share_below_cap'] = a(headroom=0.05, frames_left=1000, abs_cap=0.0005)
out['no_headroom'] = a(headroom=0.0, frames_left=1000, abs_cap=0.0005)
out['negative_headroom'] = a(headroom=-3.0, frames_left=10, abs_cap=0.0005)
out['nothing_left'] = a(headroom=10.0, frames_left=0, abs_cap=0.0005)
out['no_cap_is_the_share'] = a(headroom=2.0, frames_left=4, abs_cap=0)
series = lambda headroom, total, done: max(0.0, headroom) / max(1, total - done)
out['series_formula_at_the_end'] = series(100.0, 383000, 382999)        # what it did: the cap became the whole headroom
# ---- the offer choice on made-up offers
q = dict(tier='standard', samples=48, noise=0.02, scale=100)
offers = [dict(provider='x', kind='A [slow cheap]', gpu='NVIDIA RTX A6000', price=0.25, stock=True),
          dict(provider='x', kind='B [fast dear]', gpu='NVIDIA GeForce RTX 4090', price=0.55, stock=True),
          dict(provider='x', kind='C [fastest, no stock]', gpu='NVIDIA GeForce RTX 5090', price=0.30, stock=False),
          dict(provider='x', kind='D [unknown card]', gpu='NVIDIA Mystery 9000', price=0.05, stock=True),
          dict(provider='x', kind='E [mid]', gpu='NVIDIA GeForce RTX 3090', price=0.30, stock=True)]
secs = lambda o: providers.prior_secs(o['gpu'], q)
per = {o['kind']: (farm.est_per_frame(o, secs(o)) * 1000 if secs(o) else None) for o in offers}
out['usd_per_1000'] = {k: (round(v, 4) if v else None) for k, v in per.items()}
pick = lambda cap, head=50.0, **kw: farm.pick_offer(offers, secs, cap, head, **kw)
best = pick(1.0)
out['cheapest_per_frame_is'] = best[0]['kind']
out['cheapest_hourly_is'] = min((o for o in offers if o['stock'] and secs(o)), key=lambda o: o['price'])['kind']
out['cap_below_everything'] = bool(pick(0.0000001, measured_of=lambda o: True))
out['cap_exact_on_cheapest'] = bool(pick(best[1] * 1.0001, measured_of=lambda o: True))
out['unmeasured_may_exceed_cap_by_30pct'] = bool(pick(best[1] / 1.2))
out['unmeasured_not_beyond_30pct'] = bool(pick(best[1] / 1.5))
out['taken_kind_skipped_until_measured'] = pick(1.0, taken_kinds={best[0]['kind']})[0]['kind']
out['taken_kind_ok_once_measured'] = pick(1.0, taken_kinds={best[0]['kind']}, measured_of=lambda o: True)[0]['kind']
out['too_slow_skipped'] = pick(1.0, measured_of=lambda o: True, maxsecs=0.5) is None
out['no_headroom_no_rent'] = pick(1.0, head=0.2) is None
out['banned_skipped'] = pick(1.0, banned=lambda o: o['kind'] == best[0]['kind'])[0]['kind']
out['prior_secs_ratio_5090_to_a6000'] = round(providers.prior_secs('NVIDIA RTX A6000', q) / providers.prior_secs('NVIDIA GeForce RTX 5090', q), 2)
# ---- logs: rate limited and deduplicated
d = tempfile.mkdtemp()
L = farm.Log(d, window=60, burst=2)
for i in range(1000): L.line('cannot read the job of e%d: ValueError(Empty export)' % (i % 9))
L.line('a different line')
L.close()
lines = open(os.path.join(d, 'farm.log')).read().splitlines()
out['log_lines_written_for_1001'] = len(lines)
out['log_has_suppression_report'] = any('suppressed' in l for l in lines)
st = dict(events_seen=[])
for i in range(500): L.event(st, 'NOTE', 'Projection US$250 would pass the ceiling')
out['events_written_for_500'] = len(open(os.path.join(d, 'events.log')).read().splitlines())
# ---- secrets: from the environment or the file machine.json names; never in a log
import types
kf = os.path.join(d, 'dummy.key'); open(kf, 'w').write('sk-DUMMY-NOT-A-REAL-KEY-12345\\n')
providers.settings.machine = lambda: {'key_files': {'runpod': kf}}
os.environ.pop('RUNPOD_API_KEY', None)
out['key_from_file'] = providers.secret('runpod', 'RUNPOD_API_KEY') == 'sk-DUMMY-NOT-A-REAL-KEY-12345'
os.environ['VAST_API_KEY'] = 'env-DUMMY-67890'
out['key_from_env'] = providers.secret('vast', 'VAST_API_KEY') == 'env-DUMMY-67890'
out['redacted'] = providers.redact('cmd failed with sk-DUMMY-NOT-A-REAL-KEY-12345 and env-DUMMY-67890') == 'cmd failed with *** and ***'
L2 = farm.Log(d)
L2.line('oops sk-DUMMY-NOT-A-REAL-KEY-12345')
out['log_redacts'] = 'sk-DUMMY' not in open(os.path.join(d, 'farm.log')).read()
out['no_key_no_error'] = providers.secret('nothing', 'NOTHING_API_KEY') is None
# ---- EXR structure checks without a decoder
import struct
raw = open(os.path.join(${JSON.stringify(ENGINE.replace(/\\/g, '/'))}, 'farm', 'pod', 'stub_task.py')).read()
ns = {}
exec(compile(raw.split('try:\\n    SH = json.load')[0].replace("argv = sys.argv[1:]", "argv = ['x','y','z','--farmtask=' + os.path.join(os.environ['TMP_T'], 't', 'id')]"), 'stub', 'exec'), ns)
p = os.path.join(d, 'a.exr'); ns['write_exr'](p, 40, 20, 0.5)
b = open(p, 'rb').read(); h = farm.exr_head(b)
out['exr_head'] = list(h[:3]); out['exr_whole'] = farm.exr_whole(b, h)
ns['write_exr'](p, 40, 20, 0.5, truncate=True); b2 = open(p, 'rb').read()
out['exr_truncated_is_not_whole'] = not farm.exr_whole(b2, farm.exr_head(b2))
out['not_exr'] = farm.exr_head(b'hello') is None
# ---- a multi-part OpenEXR (what render.py --passes writes: one part per pass), built by hand: whole, cut short, a hole in its table, another size
def mp_attr(n, t, v): return n.encode() + b'\\0' + t.encode() + b'\\0' + struct.pack('<i', len(v)) + v
def mp_part(name, w, h):
    return (mp_attr('name', 'string', name.encode()) + mp_attr('type', 'string', b'scanlineimage') + mp_attr('channels', 'chlist', b'R\\0' + struct.pack('<iiii', 1, 0, 1, 1) + b'\\0')
            + mp_attr('compression', 'compression', b'\\0') + mp_attr('dataWindow', 'box2i', struct.pack('<4i', 0, 0, w - 1, h - 1)) + mp_attr('displayWindow', 'box2i', struct.pack('<4i', 0, 0, w - 1, h - 1))
            + mp_attr('chunkCount', 'int', struct.pack('<i', h)) + b'\\0')
def multipart(w=8, h=4, parts=3):
    head = b'\\x76\\x2f\\x31\\x01' + struct.pack('<i', 2 | 0x1000) + b''.join(mp_part('p%d' % i, w, h) for i in range(parts)) + b'\\0'
    row = w * 2                                              # one half channel
    base = len(head) + 8 * h * parts
    tables = b''.join(struct.pack('<q', base + (p * h + y) * (12 + row)) for p in range(parts) for y in range(h))
    chunks = b''.join(struct.pack('<iii', p, y, row) + bytes(row) for p in range(parts) for y in range(h))
    return head + tables + chunks, len(head)
mp, table_at = multipart()
out['mp_parts'] = [list(p) for p in farm.exr_parts(mp)[0]]
out['mp_whole'] = [farm.exr_whole_any(mp), farm.exr_whole_any(mp, (8, 4))]
out['mp_other_size'] = farm.exr_whole_any(mp, (9, 4))
out['mp_cut'] = [farm.exr_whole_any(mp[:-5]), farm.exr_whole_any(mp[:len(mp) // 2]), farm.exr_whole_any(mp[:table_at + 20])]
hole = bytearray(mp); hole[table_at + 8 * 5:table_at + 8 * 6] = bytes(8)      # a chunk that was never written: its place in the table is still zero
out['mp_hole'] = farm.exr_whole_any(bytes(hole))
bad = bytearray(b); struct.pack_into('<Q', bad, h[3], len(b) + 1)
assert not farm.exr_whole(bad, h)
middle = struct.unpack_from('<Q', mp, table_at + 8 * 5)[0]
for at, value in ((middle, 0), (middle + 4, 7), (middle + 8, len(mp))):
    bad = bytearray(mp); struct.pack_into('<i', bad, at, value)
    assert not farm.exr_whole_any(bad)
out['mp_single_part'] = [farm.exr_whole_any(b, (40, 20)), farm.exr_whole_any(b2, (40, 20)), farm.exr_whole_any(b'hello'), farm.exr_whole_any(b, (41, 20))]
# ---- the stamp is written last: install() with a write that dies on the .h must leave the picture and its quality stamp and NO .h
class J: pass
job = J(); job.dest = os.path.join(d, 'plates'); job.shots = {'s': ['hash0']}; job.inputs = {'s': ['scan0']}; job.valid = lambda shot, k: False
R = J(); R.job = job; R.state = dict(quality=dict(tier='custom', samples=16, noise=0.05, scale=10)); R.req = dict(blender='5.2.4', id='x')
# ---- the stamp: the request's quality in the table's shape, the machine's own stamp completed by the controller, never the machine's numbers
mine = farm.stamp_of(R, dict(gpu='g', provider='fake', device='OPTIX', gpu_line='Fake GPU, 616.56, 11264 MiB'),
                     dict(q=dict(tier='hero', samples=999, noise=0.5, scale=50, device='CUDA', provider='local', blender='5.2.4 LTS', at='2026-12-26T10:00:00')))
out['stamp'] = mine
out['stamp_keys_first'] = list(mine)[:4]
out['stamp_no_machine_stamp'] = farm.stamp_of(R, dict(gpu='g', provider='fake'))
src = os.path.join(d, 'src.exr'); open(src, 'wb').write(b'x' * 9000)
os.makedirs(os.path.join(job.dest, 's')); open(os.path.join(job.dest, 's', 'f_00000.inputs'), 'w').write('an older scan')
order = []; real_write = farm.write
def dying(path, text):
    order.append(os.path.splitext(path)[1])
    if path.endswith('.h'): raise OSError('the power went')
    real_write(path, text)
farm.write = dying
res = farm.install(R, dict(gpu='g', provider='fake'), 's', 0, src)
farm.write = real_write
fd = os.path.join(job.dest, 's')
out['install_order'] = order
out['install_crash_leaves'] = sorted(os.listdir(fd))
out['install_crash_result'] = res
out['install_then'] = [farm.install(R, dict(gpu='g', provider='fake'), 's', 0, src), sorted(os.listdir(fd)), open(os.path.join(fd, 'f_00000.h')).read(), open(os.path.join(fd, 'f_00000.inputs')).read()]
# ---- write(): a file another program holds open is replaced once it lets go (Windows refuses the replace while it is held)
import threading
target = os.path.join(d, 'state.json'); farm.write(target, 'one')
held = open(target); threading.Timer(1.5, held.close).start()
t0 = time.time(); farm.write(target, 'two'); out['write_under_reader'] = [open(target).read(), round(time.time() - t0, 1)]
out['write_leaves_no_tmp'] = [f for f in os.listdir(d) if f.endswith('.tmp')]
# ---- no program is looked for at a fixed place
providers.settings.machine = lambda: {}
import shutil as _sh
out['ssh_from_path_only'] = providers.ssh_program() in ('ssh', _sh.which('ssh'))
src_all = ''.join(open(os.path.join(root, f), encoding='utf-8').read() for root, _, fs_ in os.walk(os.path.join(${JSON.stringify(ENGINE.replace(/\\/g, '/'))}, 'farm')) for f in fs_ if f.endswith(('.py', '.sh')))
import re as _re
out['drive_letters_in_farm'] = _re.findall(r"(?<![A-Za-z])[A-Za-z]:[\\\\/][A-Za-z]", src_all)
# ---- the ceiling at the moment of a rental: rent_one() on its own, with a provider that counts what it is asked to rent
class Counting:
    trusted = True
    def __init__(self): self.rented = 0
    def rent(self, offer, label, spec): self.rented += 1; return dict(id='m%d' % self.rented, price=offer['price'])
    def billed(self, machines): return None
    def delete(self, mid): return True
cp = Counting()
R3 = farm.Run(None, tempfile.mkdtemp(), dict(id='x', chunk=4, providers=['fake']), farm.blank_state(dict(id='x', ceiling=0.5, quality=dict(tier='preview', samples=16, noise=0.05, scale=10))))
R3._prov = {'fake': cp}
offer = dict(provider='fake', kind='k [fake]', gpu='NVIDIA GeForce RTX 4090', price=0.40)
booked = []
m1, why1 = farm.rent_one(R3, offer, 0.0001, 0.6, booked.append)
assert booked == [m1]
out['rent_first'] = [bool(m1), why1, cp.rented, round(R3.reserve(), 4), round(R3.headroom(), 4)]
m2, why2 = farm.rent_one(R3, offer, 0.0001, 0.6, booked.append)     # the first machine's reserve leaves US$0.30: not an hour of US$0.40
out['rent_second'] = [bool(m2), why2, cp.rented, len(R3.state['pending']), len(R3.state['machines'])]
R3.state['machines']['m1']['end'] = R3.state['machines']['m1']['start']; R3.state['machines']['m1']['start'] -= 2 * 3600      # it ran two hours: US$0.80 against a ceiling of 0.50
m3, why3 = farm.rent_one(R3, dict(offer, price=0.01), 0.0001, 0.6, booked.append)
out['rent_over_ceiling'] = [bool(m3), why3, cp.rented, round(R3.spent(), 2)]
# ---- nothing is called that is not there: the series' Blender fallback was deleted in a refactor and its two callers failed 56 machines.
# Every name a farm file reads must be defined somewhere in that file (or be a builtin), and every <module>.<name> on one of the
# farm's own modules must exist in that module.
import ast, builtins, importlib
FARMDIR = os.path.join(${JSON.stringify(ENGINE.replace(/\\/g, '/'))}, 'farm')
sys.path[:0] = [os.path.join(FARMDIR, 'pod')]
own = {'farm': farm, 'providers': providers, 'settings': importlib.import_module('settings'), 'cyreq': importlib.import_module('request'), 'request': importlib.import_module('request'),
       'podlib': importlib.import_module('podlib'), 'tiers': importlib.import_module('tiers')}
def static(path):
    tree = ast.parse(open(path, encoding='utf-8').read())
    known = set(dir(builtins)) | {'__file__', '__name__', '__doc__'}
    alias = {}
    for n in ast.walk(tree):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)): known.add(n.name)
        elif isinstance(n, ast.Import):
            for a in n.names:
                known.add((a.asname or a.name).split('.')[0]); alias[a.asname or a.name] = a.name
        elif isinstance(n, ast.ImportFrom): known.update(a.asname or a.name for a in n.names)
        elif isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del)): known.add(n.id)
        elif isinstance(n, ast.arg): known.add(n.arg)
        elif isinstance(n, ast.ExceptHandler) and n.name: known.add(n.name)
        elif isinstance(n, (ast.Global, ast.Nonlocal)): known.update(n.names)
    bad = sorted({n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load) and n.id not in known})
    for n in ast.walk(tree):
        if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and alias.get(n.value.id, n.value.id) in own and n.value.id in alias:
            mod = own[alias[n.value.id]]
            if not hasattr(mod, n.attr): bad.append('%s.%s' % (n.value.id, n.attr))
    return bad
out['static'] = {}
n_files = 0
for root, _, names in os.walk(FARMDIR):
    for f in names:
        if f.endswith('.py'):
            n_files += 1
            b = static(os.path.join(root, f))
            if b: out['static'][os.path.relpath(os.path.join(root, f), FARMDIR).replace(os.sep, '/')] = b
out['static_files'] = n_files
out['static_sees_tiers'] = hasattr(own['tiers'], 'quality') and not hasattr(own['tiers'], 'quality_equal')
src = chr(10).join(['import os', 'def f():', "    return gone_function(1) + os.nowhere('x')", ''])
tmp = os.path.join(d, 'broken.py'); open(tmp, 'w').write(src); own['os'] = os
out['static_sees_a_missing_name'] = static(tmp)
# ---- machine.json farm_max_ceiling: a number of dollars above 0 is the limit, 0 or nothing is none; anything else is refused by name
import settings as _st
_real = _st.machine
P0 = type('P', (), dict(here=d, work=d, root=d, cfg={}))()
def mc(v, ceiling=5):
    _st.machine = lambda: dict(_real(), farm_max_ceiling=v)
    try:
        farm.normalise(dict(ep='e', lang='en', ceiling=ceiling, providers=['fake'], blender='5.2.4', quality=dict(tier='final')), P0)
        return 'ok'
    except farm.Refusal as e:
        return 'refused: ' + str(e)
    except Exception as e:
        return 'ERROR ' + repr(e)
    finally:
        _st.machine = _real
out['max_ceiling'] = dict(none=mc(0), under=mc(8), over=mc(3), text=mc('40'), negative=mc(-1), yes=mc(True), null=mc(None), empty=mc(''))
print(json.dumps(out))
`;
addCase('units', () => {
  fs.mkdirSync(W, { recursive: true });
  const f = path.join(W, 'units.py'); fs.writeFileSync(f, UNIT);
  const r = spawnSync(M.python, [...PYARGS, f], { encoding: 'utf8', env: { ...ENV, TMP_T: W } });
  check(r.status === 0, 'the unit script failed: ' + (r.stderr || '').slice(-600));
  const o = JSON.parse(r.stdout.trim().split('\n').pop());
  check(o.cap_binds_when_few_frames_left === 0.0005 && Math.abs(o.series_formula_at_the_end - 100) < 1e-9, 'the cap holds with 1 frame left (' + o.cap_binds_when_few_frames_left + ') where the series\' formula gave ' + o.series_formula_at_the_end);
  check(o.share_when_many_frames < 0.0005 && o.share_when_many_frames > 0 && Math.abs(o.share_when_many_frames - 0.0001) < 1e-9, 'the share over many frames: ' + o.share_when_many_frames);
  check(Math.abs(o.share_below_cap - 0.00005) < 1e-12 && o.no_headroom === 0 && o.negative_headroom === 0 && o.nothing_left === 0 && Math.abs(o.no_cap_is_the_share - 0.5) < 1e-12, 'allowance cases: ' + JSON.stringify(o));
  check(o.cheapest_per_frame_is !== o.cheapest_hourly_is, 'the cheapest per frame (' + o.cheapest_per_frame_is + ') is not the cheapest per hour (' + o.cheapest_hourly_is + ')');
  check(/fast dear/.test(o.cheapest_per_frame_is) || /mid/.test(o.cheapest_per_frame_is), 'cheapest per frame is a faster card: ' + o.cheapest_per_frame_is);
  check(o.usd_per_1000['C [fastest, no stock]'] !== null && o.usd_per_1000['D [unknown card]'] === null, 'an unknown card has no estimate');
  check(o.cap_below_everything === false && o.cap_exact_on_cheapest === true, 'cap cases');
  check(o.unmeasured_may_exceed_cap_by_30pct === true && o.unmeasured_not_beyond_30pct === false, 'the 30 % rule for an unmeasured kind');
  check(o.taken_kind_skipped_until_measured !== o.cheapest_per_frame_is && o.taken_kind_ok_once_measured === o.cheapest_per_frame_is, 'one machine of an unmeasured kind');
  check(o.too_slow_skipped && o.no_headroom_no_rent && o.banned_skipped !== o.cheapest_per_frame_is, 'slow, no headroom, banned');
  check(o.log_lines_written_for_1001 <= 30 && o.log_has_suppression_report && o.events_written_for_500 === 1, 'logs: ' + o.log_lines_written_for_1001 + ' lines for 1001, ' + o.events_written_for_500 + ' event lines for 500');
  check(o.key_from_file && o.key_from_env && o.redacted && o.log_redacts && o.no_key_no_error, 'secrets: ' + JSON.stringify(o));
  check(JSON.stringify(o.exr_head) === '[40,20,0]' && o.exr_whole && o.exr_truncated_is_not_whole && o.not_exr, 'exr checks: ' + JSON.stringify(o));
  check(JSON.stringify(o.mp_parts) === '[[8,4,0,4],[8,4,0,4],[8,4,0,4]]' && o.mp_whole[0] === true && o.mp_whole[1] === true, 'a whole multi-part OpenEXR (the passes file) is read part by part: ' + JSON.stringify([o.mp_parts, o.mp_whole]));
  check(o.mp_other_size === false && o.mp_cut.every(x => x === false) && o.mp_hole === false, 'a multi-part file of another size, cut short (3 ways) or with an unwritten chunk is not whole: ' + JSON.stringify([o.mp_other_size, o.mp_cut, o.mp_hole]));
  check(JSON.stringify(o.mp_single_part) === '[true,false,false,false]', 'the same check on a single-part file: whole, cut short, not an EXR, another size: ' + JSON.stringify(o.mp_single_part));
  check(JSON.stringify(o.stamp_keys_first) === '["tier","samples","noise","scale"]' && o.stamp.tier === 'custom' && o.stamp.samples === 16 && o.stamp.noise === 0.05 && o.stamp.scale === 10,
    'the stamp holds the request\'s quality (never the numbers a machine wrote), in the order of cycles/tiers.py stamp(): ' + JSON.stringify(o.stamp));
  check(o.stamp.provider === 'fake' && o.stamp.device === 'OPTIX' && o.stamp.gpu === 'g' && o.stamp.machine === 'Fake GPU, 616.56, 11264 MiB' && o.stamp.blender === '5.2.4 LTS' && o.stamp.traced_at === '2026-12-26T10:00:00' && o.stamp.request === 'x' && o.stamp.passes === undefined,
    'the machine\'s stamp is completed with the provider, the machine and the request: ' + JSON.stringify(o.stamp));
  check(o.stamp_no_machine_stamp.blender === '5.2.4' && o.stamp_no_machine_stamp.traced_at === undefined && o.stamp_no_machine_stamp.samples === 16, 'without the machine\'s stamp the request\'s Blender version stands: ' + JSON.stringify(o.stamp_no_machine_stamp));
  check(o.static_sees_tiers === true, 'the static check knows cycles/tiers.py');
  const mxc = o.max_ceiling;
  check(mxc.none === 'ok' && mxc.under === 'ok' && mxc.null === 'ok' && mxc.empty === 'ok' && /^refused: ceiling 5 is above machine.json farm_max_ceiling 3/.test(mxc.over), 'machine.json farm_max_ceiling: 0, nothing or a higher limit let a ceiling of 5 through, a limit of 3 refuses it: ' + JSON.stringify(mxc));
  check([mxc.text, mxc.negative, mxc.yes].every(x => /^refused: machine.json farm_max_ceiling must be a number/.test(x)), 'a farm_max_ceiling that is text, negative or true is refused by name (never "no limit", never a Python error): ' + JSON.stringify([mxc.text, mxc.negative, mxc.yes]));
  check(JSON.stringify(o.install_order) === '[".q",".inputs",".h"]' && JSON.stringify(o.install_crash_leaves) === '["f_00000.exr","f_00000.inputs","f_00000.q"]' && o.install_crash_result === 'busy',
    'install() writes the quality stamp, then the stamp, and a crash on the stamp leaves a frame without one: ' + JSON.stringify([o.install_order, o.install_crash_leaves, o.install_crash_result]));
  check(o.install_then[0] === 'new' && o.install_then[1].includes('f_00000.h') && o.install_then[2] === 'hash0' && o.install_then[3] === 'scan0', 'the same frame installs whole the next time, with the record of the scans it was traced from in place of the older one: ' + JSON.stringify(o.install_then));
  check(o.write_under_reader[0] === 'two' && o.write_leaves_no_tmp.length === 0, 'a file held open by a reader is replaced once the reader lets go: ' + JSON.stringify([o.write_under_reader, o.write_leaves_no_tmp]));
  if (process.platform === 'win32') check(o.write_under_reader[1] >= 1, 'on Windows the replace had to wait for the reader (it took ' + o.write_under_reader[1] + ' s): the test did not hold the file');
  check(o.rent_first[0] === true && o.rent_first[2] === 1 && Math.abs(o.rent_first[3] - 0.2006) < 0.001, 'the first rental under a ceiling of US$0.50 at US$0.40 an hour: ' + JSON.stringify(o.rent_first));
  check(o.rent_second[0] === false && /ceiling leaves no room/.test(o.rent_second[1]) && o.rent_second[2] === 1 && o.rent_second[3] === 0 && o.rent_second[4] === 1, 'rent_one refuses the second machine (US$0.30 left after the first one\'s reserve) without asking the provider: ' + JSON.stringify(o.rent_second));
  check(o.rent_over_ceiling[0] === false && /ceiling leaves no room/.test(o.rent_over_ceiling[1]) && o.rent_over_ceiling[2] === 1 && o.rent_over_ceiling[3] === 0.8, 'rent_one refuses any machine once the spend is over the ceiling: ' + JSON.stringify(o.rent_over_ceiling));
  check(o.static_files >= 12 && Object.keys(o.static).length === 0, 'a name is used that is defined nowhere (a function deleted in a refactor fails machines, not the build): ' + JSON.stringify(o.static));
  check(JSON.stringify(o.static_sees_a_missing_name) === '["gone_function","os.nowhere"]', 'the static check itself sees a missing function and a missing module attribute: ' + JSON.stringify(o.static_sees_a_missing_name));
  check(o.ssh_from_path_only && o.drive_letters_in_farm.length === 0, 'no program at a fixed place, no drive letter in farm/: ' + JSON.stringify([o.ssh_from_path_only, o.drive_letters_in_farm]));
  extra.units = { usd_per_1000_frames_made_up_offers: o.usd_per_1000, cheapest_per_frame: o.cheapest_per_frame_is, cheapest_per_hour: o.cheapest_hourly_is, log_lines_for_1001: o.log_lines_written_for_1001 };
  return 'allowance: ' + o.cap_binds_when_few_frames_left + ' with 1 frame left (series formula: ' + o.series_formula_at_the_end + '), ' + o.share_when_many_frames + ' over 100,000, 0 without headroom; the offer chosen is the cheapest per frame (' + o.cheapest_per_frame_is + '), not per hour (' + o.cheapest_hourly_is + '); 1001 repeating lines wrote ' + o.log_lines_written_for_1001 + '; 500 identical events wrote 1; keys read from env or file and redacted; truncation found without a decoder, in single-part and multi-part files; the stamp is the request\'s quality completed with the machine\'s; a crash on the stamp leaves a frame with no stamp; a file held by a reader is replaced when it lets go (' + o.write_under_reader[1] + ' s); no drive letter in farm/; no name used that is defined nowhere in ' + o.static_files + ' Python files';
});

// ------------------------------------------------------------------ watch
addCase('watch', () => {
  const pc = mkpc('pc_watch'), ep = 't_watch'; synth(pc, ep, { s1: 8 });
  const id = 'w1', f = put(pc, 'w', req({ id, ep, chunk: 4, test_frames: 4, max_machines: 1 }));
  check(farm('start', f, pc).code === 0, 'start');
  const r = spawnSync(M.python, [...PYARGS, WATCH, id, '--every=1', '--project=' + path.join(pc, 'project.json'), '--max-ticks=60'], { encoding: 'utf8', env: ENV, timeout: 240000 });
  const lines = (r.stdout || '').trim().split('\n'), last = JSON.parse(lines[lines.length - 1]);
  check(r.status === 0 && last.phase === 'done' && last.frames.in_place === 8, 'watch: exit ' + r.status + ' ' + (r.stdout || '').slice(-300) + (r.stderr || '').slice(-200));
  const prog = lines.filter(l => l.startsWith('@progress ')).map(l => JSON.parse(l.slice(10)));
  check(prog.length >= 2 && prog[prog.length - 1].done === 8 && prog[prog.length - 1].total === 8, 'watch reports progress the way tools/job.cjs reads it: ' + JSON.stringify(prog));
  const bad = spawnSync(M.python, [...PYARGS, WATCH, id, '--colour=1'], { encoding: 'utf8', env: ENV });
  check(bad.status === 1, 'watch refuses an unknown option');
  // a request that cannot go on (the disk is short, so no range is claimed): the passes run out, the exit says "still running", and the same line is not printed every pass
  const ep2 = 't_watch2'; synth(pc, ep2, { s1: 8 });
  const id2 = 'w2'; check(farm('start', put(pc, 'w2', req({ id: id2, ep: ep2, min_free_gb: 100000000, grace: 600 })), pc).code === 0, 'start 2');
  const r2 = spawnSync(M.python, [...PYARGS, WATCH, id2, '--every=0.3', '--project=' + path.join(pc, 'project.json'), '--max-ticks=8'], { encoding: 'utf8', env: ENV, timeout: 240000 });
  const l2 = (r2.stdout || '').trim().split('\n'), ticks2 = stateOf(pc, id2).ticks;
  check(r2.status === 3 && JSON.parse(l2[l2.length - 1]).phase === 'running', 'watch whose passes ran out exits 3 (still running), not 0: exit ' + r2.status + ' ' + (r2.stdout || '').slice(-200));
  check(ticks2 === 8 && l2.length <= 5, 'watch printed ' + l2.length + ' lines for ' + ticks2 + ' passes: it must say only what changed');
  farm('stop', id2, pc);
  return 'farm/watch.py ticked the request to the end (8 of 8 frames, exit 0) and reported progress ' + prog.length + ' times; on a request that could not move it printed ' + l2.length + ' lines for 8 passes and exited 3';
});

// ------------------------------------------------------------------ request_shape
addCase('request_shape', () => {
  const pc = mkpc('pc_shape'), ep = 't_shape'; synth(pc, ep, { s1: 8, s2: 8 });
  const base = req({ ep, id: 'sh1' });
  const refused = (over, word, what) => {
    const r = farm('plan', put(pc, 'x', { ...base, ...over }), pc);
    check(r.code === 2 && r.j.refused && r.j.refused.includes(word), (what || JSON.stringify(over)) + ': expected a refusal mentioning "' + word + '", got exit ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 300));
    check(!fs.existsSync(path.join(pc, 'work', 'farm')), 'a refused plan left a farm folder');
  };
  // a range for a shot that is not traced was ignored in silence, and the whole of every other shot traced in its place
  refused({ frames: { s9: [0, 1] } }, 'which the export does not have');
  refused({ shots: ['s1'], frames: { s2: [0, 1] } }, 'not among the request');
  refused({ frames: { s1: [3] } }, '[first, last]'); refused({ frames: { s1: '0:3' } }, '[first, last]'); refused({ frames: { s1: [0.5, 2] } }, '[first, last]'); refused({ frames: [0, 3] }, 'frames must be an object');
  refused({ shots: 's1' }, 'shots must be a list'); refused({ shots: [] }, 'shots must be a list'); refused({ shots: ['s1', 's1'] }, 'shots must be a list');
  // numbers the farm divides by or waits for
  for (const k of ['chunk', 'max_machines', 'test_frames', 'rent_per_tick', 'measure_min', 'silent', 'idle', 'stall', 'grace', 'boot_wait']) { refused({ [k]: 0 }, k + ' must be'); refused({ [k]: 2.5 }, k + ' must be'); refused({ [k]: '4' }, k + ' must be'); }
  refused({ max_per_1000: -1 }, 'max_per_1000 must be'); refused({ max_per_1000: 0 }, 'max_per_1000 must be'); refused({ max_per_1000: 'x' }, 'max_per_1000 must be'); refused({ max_secs: -2 }, 'max_secs must be');
  refused({ min_free_gb: -1 }, 'min_free_gb'); refused({ quality: 'preview' }, 'quality must be an object'); refused({ quality: { tier: 'preview', samples: 'x' } }, 'whole number'); refused({ quality: { tier: 'preview', colour: 1 } }, 'quality has keys'); refused({ quality: { tier: 7 } }, 'tier is a name');
  refused({ no_rent_passes: 0 }, 'no_rent_passes must be'); refused({ passes: 'yes' }, 'passes must be true or false');
  refused({ ep: '../' + ep }, 'ep and lang'); refused({ lang: 7 }, 'ep and lang'); refused({ lang: 'en/..' }, 'ep and lang');
  refused({ allow_black: 's1' }, 'allow_black must be a list'); refused({ tiers: ['spot'] }, 'tiers must be'); refused({ device: 'CPU' }, 'never traces on the CPU');
  refused({ blender: 5.2 }, 'blender must be'); refused({ blender: 'latest' }, 'version like'); refused({ blender_sha256: 'abc' }, '64 hex'); refused({ accept_unstamped: 'yes' }, 'true or false');
  // an empty export must not count as a finished film
  const ep0 = 't_shape_empty'; synth(pc, ep0, {});
  for (const cmd of ['plan', 'start']) { const r = farm(cmd, put(pc, 'e', { ...base, ep: ep0, id: 'sh_e' }), pc); check(r.code === 2 && /has no shots/.test(r.j.refused || ''), cmd + ' of an empty export: ' + r.code + ' ' + JSON.stringify(r.j)); }
  check(!fs.existsSync(rdirOf(pc, 'sh_e')), 'an empty export left books behind');
  const epz = 't_shape_zero'; synth(pc, epz, { s1: 0 });
  const rz = farm('plan', put(pc, 'z', { ...base, ep: epz, id: 'sh_z' }), pc); check(rz.code === 2 && /no frames/.test(rz.j.refused || ''), 'a shot with no frames: ' + JSON.stringify(rz.j));
  // files that are not a request
  fs.writeFileSync(path.join(pc, 'half.req.json'), '{"ep": "t_shape", '); let r = farm('plan', path.join(pc, 'half.req.json'), pc); check(r.code === 2 && /is not JSON/.test(r.j.refused || ''), 'a request file cut short: ' + JSON.stringify(r.j));
  fs.writeFileSync(path.join(pc, 'list.req.json'), '[1, 2]'); r = farm('plan', path.join(pc, 'list.req.json'), pc); check(r.code === 2 && /JSON object/.test(r.j.refused || ''), 'a request that is a list: ' + JSON.stringify(r.j));
  // every command prints ONE line of JSON, also when the project cannot be read, an argument is missing or an option belongs elsewhere
  const one = (a, code, re, what) => { const x = py([FARM, ...a]), lines = (x.stdout || '').trim().split('\n'); let j = null; try { j = JSON.parse(lines[0]); } catch (e) { }
    check(lines.length === 1 && j && x.status === code && re.test(JSON.stringify(j)), what + ': exit ' + x.status + ', stdout ' + JSON.stringify((x.stdout || '').slice(0, 200))); };
  const proj = '--project=' + path.join(pc, 'project.json');
  one(['plan', 'x', '--project=' + path.join(pc, 'nowhere', 'project.json')], 1, /no episodes folder/, 'a project that is not there');
  one([], 1, /usage/, 'no arguments'); one(['tick', proj], 1, /usage/, 'tick without a request'); one(['plan', 'a', 'b', proj], 1, /usage/, 'two requests');
  one(['plan', 'x', '--project'], 1, /usage/, 'an option without its value'); one(['tick', 'nope', proj], 2, /no request/, 'an unknown request'); one(['stop', 'nope', proj], 2, /no request/, 'stop of an unknown request');
  one(['plan', put(pc, 'ok', base), proj, '--ceiling=900'], 1, /usage/, 'an option of `request` given to `plan` (it would be ignored: the ceiling stays the file\'s)');
  one(['request', proj], 2, /--ep/, 'request without a film'); one(['request', '--ep=' + ep, '--ceiling=abc', '--providers=fake', proj], 2, /not a number/, 'request with a ceiling that is no number');
  one(['request', '--ep=' + ep, '--ceiling=3', '--providers=fake', '--frames=s1:0', proj], 2, /shot:first:last/, 'request with a malformed range');
  // the request command: the id it gives can be planned and started; without a ceiling it is not ready
  const rq = py([FARM, 'request', '--ep=' + ep, '--ceiling=3', '--providers=fake', '--tier=preview', '--scale=10', '--frames=s1:0:3', proj]), rj = JSON.parse(rq.stdout.trim());      // no --shots: every shot, s1 only from 0 to 3
  check(rq.status === 0 && fs.existsSync(rj.request_file) && /ready/.test(rj.note), 'request: ' + rq.stdout);
  const byId = farm('plan', rj.id, pc), byFile = farm('plan', rj.request_file, pc);
  check(byId.code === 0 && byId.j.frames.to_trace === 12 && byId.j.request === rj.id && byFile.code === 0 && byFile.j.request === rj.id, 'plan by the id the request command gave, and by its file: ' + JSON.stringify(byId.j).slice(0, 200));
  // --id names the request (its file and its folder); a name that is not one folder name is refused, and so is a film that is a path: nothing is written outside <work>/farm/requests
  const ri = py([FARM, 'request', '--ep=' + ep, '--ceiling=3', '--providers=fake', '--tier=preview', '--scale=10', '--id=my.own-id_2', proj]), rij = JSON.parse(ri.stdout.trim());
  check(ri.status === 0 && rij.id === 'my.own-id_2' && path.basename(rij.request_file) === 'my.own-id_2.json' && farm('plan', 'my.own-id_2', pc).j.request === 'my.own-id_2', 'request --id: ' + ri.stdout);
  one(['request', '--ep=' + ep, '--ceiling=3', '--providers=fake', '--id=../x', proj], 2, /request id is letters/, 'request with an id that is a path');
  one(['request', '--ep=' + ep, '--id=..', proj], 2, /request id is letters/, 'request with the id ..');
  one(['request', '--ep=../../outside', proj], 2, /one folder name/, 'request (no ceiling yet) for a film that is a path');
  check(!fs.existsSync(path.join(pc, 'work', 'outside_en.json')) && !fs.existsSync(path.join(pc, 'outside_en.json')) && fs.readdirSync(path.join(pc, 'work', 'farm', 'requests')).every(x => /^[\w.-]+\.json$/.test(x)), 'the request command wrote outside its folder: ' + fs.readdirSync(path.join(pc, 'work', 'farm', 'requests')));
  const idNoCeiling = py([FARM, 'request', '--ep=' + ep, '--id=later', proj]); check(idNoCeiling.status === 0 && /needs a ceiling/.test(JSON.parse(idNoCeiling.stdout.trim()).note), 'a request with an id and no ceiling is not called ready: ' + idNoCeiling.stdout);
  const nc = py([FARM, 'request', '--ep=' + ep, proj]), ncj = JSON.parse(nc.stdout.trim()), ncp = farm('plan', ncj.request_file, pc);
  check(nc.status === 0 && /needs a ceiling/.test(ncj.note) && ncp.code === 2 && /ceiling/.test(ncp.j.refused), 'a request without a ceiling is written but cannot be planned: ' + nc.stdout + JSON.stringify(ncp.j));
  // the driver's own trace request (tools/pipeline.cjs) gives the film, the language, the tier by its name and whether the trace is with passes; both read cycles/tiers.json
  const tr = path.join(pc, 'trace.request.json');
  const driver = over => { fs.writeFileSync(tr, JSON.stringify({ request: 'abc123', ep, lang: 'en', cy: 'x', plates: 'y', export: 'z-the-drivers-own-hash', frames: 16, have: 0, at: 't', seen_at: 't', ...over }));
    const x = py([FARM, 'request', '--from=' + tr, '--ceiling=9', '--providers=fake', proj]); let j = {}; try { j = JSON.parse(x.stdout.trim()); } catch (e) { }
    return { x, j, file: j.request_file ? JSON.parse(fs.readFileSync(j.request_file, 'utf8')) : null, plan: j.id ? farm('plan', j.id, pc) : null }; };
  let fr = driver({ tier: 'hero', samples: 256, noise: 0.02, scale: 100 });
  check(fr.x.status === 0 && fr.plan.code === 0 && fr.plan.j.quality.tier === 'hero' && fr.plan.j.quality.samples === 256 && fr.plan.j.frames.total === 16 && fr.plan.j.passes === false, 'request --from the driver\'s trace request keeps its tier by name (hero, 256 samples): ' + JSON.stringify(fr.plan.j).slice(0, 300));
  check(fr.file.export === undefined && fr.file.passes === undefined, 'the driver\'s export (its own short hash, not request.digest()) must not be copied into the farm\'s request, nor passes it did not ask: ' + JSON.stringify(fr.file));
  fr = driver({ tier: 'between', samples: 128, noise: 0.02, scale: 100, passes: true });        // a tier the farm's old table did not have, and passes
  check(fr.plan.code === 0 && fr.plan.j.quality.tier === 'between' && fr.plan.j.quality.samples === 128 && fr.plan.j.passes === true && fr.file.passes === true && /_between_/.test(fr.j.id), 'the driver\'s tier between and its passes are kept: ' + JSON.stringify([fr.j, fr.plan.j]).slice(0, 400));
  const withP = fr.j.id; fr = driver({ tier: 'between', samples: 128, noise: 0.02, scale: 100 });
  check(fr.j.id !== withP, 'a request with passes and one without are two requests: ' + fr.j.id);
  fr = driver({ tier: 'custom', samples: 20, noise: 0.03, scale: 100 });                          // numbers the table has no name for, as the driver writes them
  check(fr.plan.code === 0 && fr.plan.j.quality.tier === 'custom' && fr.plan.j.quality.samples === 20 && fr.plan.j.quality.noise === 0.03, 'the driver\'s custom numbers are valid input: ' + JSON.stringify(fr.plan.j).slice(0, 300));
  fr = driver({ tier: 'A', samples: 16, noise: 0.0001, scale: 100 });
  const po = py([FARM, 'request', '--from=' + tr, '--ceiling=9', '--providers=fake', '--passes=on', proj]), poj = JSON.parse(po.stdout.trim());
  check(fr.plan.j.quality.tier === 'A' && po.status === 0 && JSON.parse(fs.readFileSync(poj.request_file, 'utf8')).passes === true, '--passes=on beside --from asks for passes: ' + po.stdout);
  one(['request', '--from=' + tr, '--ceiling=9', '--providers=fake', '--passes=maybe', proj], 2, /--passes=on/, 'request with a passes value that is neither on nor off');
  const raw = farm('plan', tr, pc); check(raw.code === 2 && /keys the farm does not know/.test(raw.j.refused), 'the driver\'s file itself is not a farm request (no ceiling, no providers): ' + JSON.stringify(raw.j).slice(0, 200));
  // a film whose name has a space and an accent, in a folder with both, in another language
  const pc2 = mkpc('pc sp ñé'), ep2 = 'film ñ 1'; synth(pc2, ep2, { 's 1': 4 }, 'es');
  const st = farm('start', put(pc2, 'a', req({ ep: ep2, lang: 'es' })), pc2); check(st.code === 0 && /_es_custom_/.test(st.j.request), 'start in a folder with spaces and accents: ' + JSON.stringify(st.j).slice(0, 200) + st.err.slice(-200));
  const end = drive(pc2, st.j.request, finished); check(end.phase === 'done' && end.frames.in_place === 4 && framesIn(path.join(pc2, 'work', ep2, 'es', 'plates', '_tier_' + STUBT, 's 1')) === 4, 'the Spanish film with spaces and accents: ' + JSON.stringify(end).slice(0, 200));
  return 'refused by name: a range for a shot that is not traced (2 ways), malformed ranges and shot lists, 10 numbers at 0, 2.5 and as text, a negative or zero price cap, a path as film or language, CPU as device, an empty export and a shot with no frames (plan and start), a file cut short, a list; one JSON line for 11 wrong command lines (a missing project, an option of another command); the request command\'s id plans; --from keeps the driver\'s tier by name (hero 256, between, A, custom numbers) and its passes, never its export hash; a Spanish film with spaces and accents in its name and folder ran to the end';
});

// ------------------------------------------------------------------ books
addCase('books', () => {
  const pc = mkpc('pc_books'), ep = 't_books'; synth(pc, ep, { s1: 40 });
  const id = 'bk1', f = put(pc, 'b', req({ id, ep, fake: { ...req().fake, stub_seconds: 0.4 } }));
  check(farm('start', f, pc).code === 0, 'start');
  const sp = path.join(rdirOf(pc, id), 'state.json'), notes = [];
  // (1) a reader holds state.json open while a tick writes it (on Windows the replace is refused while it is held)
  const flag = path.join(W, 'reader.flag'); fs.rmSync(flag, { force: true });
  const holder = spawn(M.python, [...PYARGS, '-c', 'import sys,time\nf=open(sys.argv[1]);open(sys.argv[2],"w").write("held");time.sleep(5)', sp, flag], { stdio: 'ignore' });
  const t0 = Date.now(); while (!fs.existsSync(flag) && Date.now() - t0 < 20000) sleep(100);
  let r = farm('tick', id, pc); holder.kill();
  check(r.code === 0 && r.j.ticks === 1 && stateOf(pc, id).ticks === 1, 'a tick while a reader holds state.json: exit ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 200) + r.err.slice(-200));
  check(fs.readdirSync(rdirOf(pc, id)).filter(x => x.endsWith('.tmp')).length === 0, 'the tick left a .tmp file');
  notes.push('a tick kept its books while a reader held state.json open');
  // (2) tick and status by the request FILE (not only the id)
  r = farm('tick', f, pc); check(r.code === 0 && r.j.request === id && r.j.ticks === 2, 'tick by the request file: ' + JSON.stringify(r.j).slice(0, 200));
  r = farm('status', f, pc); check(r.code === 0 && r.j.ticks === 2, 'status by the request file');
  notes.push('tick and status take the request file as well as the id');
  // (3) state.json cut short (a power cut, a copy in progress): the books of the pass before are used, and it says so once
  drive(pc, id, j => j.machines.states.working === 1, { max: 20 });
  const good = fs.readFileSync(sp, 'utf8'); fs.writeFileSync(sp, good.slice(0, Math.floor(good.length / 2)));
  r = farm('status', id, pc); check(r.code === 0 && /state\.json could not be read/.test(r.j.problem || ''), 'status with state.json cut short: ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 300));
  r = farm('tick', id, pc);
  check(r.code === 0 && /state\.json could not be read/.test(r.j.problem || '') && /NOTE state\.json could not be read/.test(readLog(pc, id, 'events.log')), 'a tick with state.json cut short: ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 300) + r.err.slice(-200));
  JSON.parse(fs.readFileSync(sp, 'utf8'));                         // whole again
  r = farm('tick', id, pc); check(r.code === 0 && !r.j.problem, 'the tick after it has whole books again');
  const tdir = path.join(folderOf(pc, id, 'fake-1'), 'farm', 't'), live = fs.existsSync(tdir) ? fs.readdirSync(tdir).filter(d => { try { return alive(parseInt(fs.readFileSync(path.join(tdir, d, 'pid'), 'utf8'))); } catch (e) { return false; } }) : [];
  check(live.length <= 1, 'two tasks run side by side on one machine after the books fell a pass behind: ' + live);
  notes.push('state.json cut short: the pass before was used, said once, and no task ran beside another');
  // (4) both lost: tick and status fail with a sentence that names the way out; stop deletes the machines by their label, without books
  drive(pc, id, j => j.machines.states.working === 1, { max: 20 });
  fs.writeFileSync(sp, '{"machines": '); fs.writeFileSync(path.join(rdirOf(pc, id), 'state.prev.json'), '');
  for (const cmd of ['tick', 'status']) { r = farm(cmd, id, pc); check(r.code === 1 && /cannot be read/.test(r.j.error || '') && /farm\.py stop/.test(r.j.error || ''), cmd + ' without books: ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 300)); }
  const before = fs.readdirSync(path.join(rdirOf(pc, id), 'fake')).filter(d => !fs.existsSync(path.join(folderOf(pc, id, d), 'DELETED')));
  check(before.length >= 1, 'a machine is running before the stop');
  r = farm('stop', id, pc);
  check(r.code === 0 && r.j.left.length === 0 && before.every(d => r.j.deleted.includes(d) && fs.existsSync(path.join(folderOf(pc, id, d), 'DELETED'))) && /cannot be read/.test(r.j.problem || ''), 'stop without books: ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 400));
  check(fs.existsSync(sp + '.unreadable') && stateOf(pc, id).phase === 'stopped', 'the unreadable books are kept aside and new ones say stopped');
  r = farm('status', id, pc); check(r.code === 0 && r.j.phase === 'stopped' && r.j.machines.live === 0, 'status after the rescue');
  notes.push('both books lost: tick and status say to stop, stop deleted ' + before.length + ' machine by its label and wrote new books');
  return notes.join('; ');
});

// ------------------------------------------------------------------ stop_always
addCase('stop_always', () => {
  const pc = mkpc('pc_stopx'), notes = [];
  const begin = (ep, id) => { synth(pc, ep, { s1: 24 }); faults(pc, id, { 1: { stall_after: 0 } }); check(farm('start', put(pc, id, req({ id, ep, stall: 600 })), pc).code === 0, 'start ' + id); drive(pc, id, j => j.machines.states.working === 1, { max: 20 }); };
  const gone = id => fs.readdirSync(path.join(rdirOf(pc, id), 'fake')).every(d => fs.existsSync(path.join(folderOf(pc, id, d), 'DELETED')));
  // (1) the export changed: stop used to be refused with the export's message and deleted nothing
  begin('t_sx1', 'sx1');
  const sj = path.join(pc, 'work', 't_sx1', 'en', 'cy', 'shots', 's1.json'), S = JSON.parse(fs.readFileSync(sj, 'utf8')); S.hash[3] = 'ffffffffffffffff'; fs.writeFileSync(sj, JSON.stringify(S));
  let r = farm('status', 'sx1', pc); check(r.code === 0 && /export changed/.test(r.j.problem || '') && r.j.machines.live === 1, 'status still reads the books when the export changed: ' + JSON.stringify(r.j).slice(0, 300));
  r = farm('stop', 'sx1', pc); check(r.code === 0 && r.j.deleted.length === 1 && r.j.left.length === 0 && gone('sx1') && stateOf(pc, 'sx1').phase === 'stopped', 'stop after the export changed: ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 300));
  notes.push('export changed: stop deleted the machine');
  // (2) the export is gone: stop works, and so does the tick (it refuses and deletes)
  begin('t_sx2', 'sx2'); fs.rmSync(path.join(pc, 'work', 't_sx2'), { recursive: true, force: true });
  r = farm('stop', 'sx2', pc); check(r.code === 0 && r.j.deleted.length === 1 && gone('sx2'), 'stop after the export was removed: ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 300));
  begin('t_sx3', 'sx3'); fs.rmSync(path.join(pc, 'work', 't_sx3'), { recursive: true, force: true });
  r = farm('tick', 'sx3', pc); check(r.code === 2 && /no export/.test(r.j.refused) && /Every machine of the request was deleted/.test(r.j.refused) && gone('sx3') && stateOf(pc, 'sx3').phase === 'blocked', 'a tick after the export was removed: ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 300));
  notes.push('export removed: stop deleted the machine; a tick refused and deleted it too');
  return notes.join('; ');
});

// ------------------------------------------------------------------ ghost
addCase('ghost', () => {
  const pc = mkpc('pc_ghost'), ep = 't_ghost'; synth(pc, ep, { s1: 24 });
  const closeInBooks = id => { const sp = path.join(rdirOf(pc, id), 'state.json'), st = JSON.parse(fs.readFileSync(sp, 'utf8')); for (const m of Object.values(st.machines)) { m.end = Date.now() / 1000; m.why = 'gone'; m.task = null; } fs.writeFileSync(sp, JSON.stringify(st)); };
  const marked = (id, mid) => fs.existsSync(path.join(folderOf(pc, id, mid), 'DELETED'));
  // a machine the books closed (seen gone, exited or stopped: Vast calls a stopped instance gone, and bills its disk) that the provider still lists
  const id = 'gh1'; faults(pc, id, { '*': { stall_after: 0 } }); check(farm('start', put(pc, id, req({ id, ep, stall: 600 })), pc).code === 0, 'start'); drive(pc, id, j => j.machines.states.working === 1, { max: 20 });
  closeInBooks(id); check(!marked(id, 'fake-1'), 'the machine is still there, only the books call it closed');
  let r = farm('tick', id, pc);
  check(r.code === 0 && marked(id, 'fake-1') && /machine fake-1 was closed in the books .* still listed it: it is deleted now/.test(readLog(pc, id, 'events.log')), 'the tick deletes the ghost and says so: ' + JSON.stringify(r.j).slice(0, 200) + readLog(pc, id, 'events.log').slice(-300));
  // and stop: it must delete it and name it, not say "every machine is deleted" over a machine that still runs
  drive(pc, id, j => j.machines.states.working === 1, { max: 20 }); const liveNow = Object.values(stateOf(pc, id).machines).filter(m => !m.end).map(m => m.id);
  closeInBooks(id); r = farm('stop', id, pc);
  check(r.code === 0 && liveNow.length === 1 && r.j.deleted.includes(liveNow[0]) && marked(id, liveNow[0]) && r.j.left.length === 0, 'stop deletes the ghost and reports it: ' + JSON.stringify(r.j).slice(0, 300));
  check(fs.readdirSync(path.join(rdirOf(pc, id), 'fake')).every(d => marked(id, d)), 'no machine of the request is left running');
  return 'a machine closed in the books but still listed by the provider: the next tick deleted it and said so; stop deleted and reported another';
});

// ------------------------------------------------------------------ dear_slow
addCase('dear_slow', () => {
  let pc = mkpc('pc_dear'); const notes = [];      // a project for each part: what one measures (work/farm/speeds.json) the next would start from
  // (1) the table says 0.6 s a frame (US$0.067 per 1,000 at US$0.40 an hour); the cap is US$0.08; the machine takes over 1.5 s a frame (US$0.17)
  let ep = 't_dear'; synth(pc, ep, { s1: 16 });
  let id = 'dear1'; check(farm('start', put(pc, id, req({ id, ep, max_per_1000: 0.08, max_secs: 60, fake: { ...req().fake, stub_seconds: 1.5 } })), pc).code === 0, 'start dear');      // max_secs out of the way: this part is about the price
  let end = drive(pc, id, j => !!j.blocked && j.machines.live === 0, { max: 60, sleep: 700 });
  let s = stateOf(pc, id), ms = Object.values(s.machines);
  check(ms.length === 1 && ms[0].why === 'too dear' && ms[0].frames === 4 && end.frames.in_place === 4 && s.rented === 1, 'the dear machine made its first range and no more: ' + JSON.stringify(ms.map(m => [m.id, m.why, m.frames])) + JSON.stringify(end.frames));
  check(/no offer fits/.test(end.blocked) && /costs US\$0\.\d+ per 1,000 frames, measured; the request allows US\$0\.080: it goes/.test(readLog(pc, id, 'events.log')), 'it says why and rents no other of the kind: ' + end.blocked + readLog(pc, id, 'events.log').slice(-300));
  for (let i = 0; i < 3; i++) farm('tick', id, pc);
  check(stateOf(pc, id).rented === 1, 'later ticks rent nothing of a kind measured over the cap');
  farm('stop', id, pc); notes.push('a machine measured at over twice the cap was deleted after its first range (4 frames kept), and its kind is not rented again');
  // (2) too slow: max_secs 0.05 against a stub that takes 0.3 s a frame
  check(Object.values(JSON.parse(fs.readFileSync(path.join(pc, 'work', 'farm', 'speeds.json'), 'utf8')))[0].frames === 4, 'what was measured is kept for the next request of the project');
  pc = mkpc('pc_slow'); ep = 't_slow'; synth(pc, ep, { s1: 16 }); id = 'slow1';
  check(farm('start', put(pc, id, req({ id, ep, max_secs: 0.05, max_per_1000: 50, fake: { ...req().fake, stub_seconds: 0.3 } })), pc).code === 0, 'start slow');
  end = drive(pc, id, j => Object.values(stateOf(pc, id).machines).some(m => m.why === 'slow host'), { max: 40, sleep: 600 });
  const m1 = Object.values(stateOf(pc, id).machines)[0];
  check(m1.why === 'slow host' && m1.end && m1.frames === 4, 'the slow machine goes after its first range: ' + JSON.stringify([m1.why, m1.frames]));
  farm('stop', id, pc); notes.push('a machine slower than max_secs was deleted after its first range');
  // (3) the same machines under generous limits finish the request (the rules above are what stopped them)
  pc = mkpc('pc_fine'); ep = 't_fine'; synth(pc, ep, { s1: 8 }); id = 'fine1';
  check(farm('start', put(pc, id, req({ id, ep, max_per_1000: 50, max_secs: 60, fake: { ...req().fake, stub_seconds: 0.3 } })), pc).code === 0, 'start fine');
  end = drive(pc, id, finished, { max: 60, sleep: 500 }); check(end.phase === 'done' && Object.values(stateOf(pc, id).machines).every(m => m.why === 'done'), 'under generous limits the same machine finishes: ' + JSON.stringify(end).slice(0, 200));
  return notes.join('; ');
});

// ------------------------------------------------------------------ reach
addCase('reach', () => {
  const pc = mkpc('pc_reach'); let ep = 't_reach1'; synth(pc, ep, { s1: 4 });      // a film for each part: frames in place would leave nothing to rent for
  // (1) the provider says running, the machine does not answer yet (ssh comes up later): it is waited for, not closed as failed
  let id = 'rc1'; faults(pc, id, { 1: { unreachable: 3 } });
  check(farm('start', put(pc, id, req({ id, ep })), pc).code === 0, 'start');
  check(+fs.readFileSync(path.join(folderOf(pc, id, 'fake-1'), 'asked.count')) === 4 && stateOf(pc, id).machines['fake-1'].task, 'start waited through three missed probes and gave work');
  let end = drive(pc, id, finished); let ms = Object.values(stateOf(pc, id).machines);
  check(end.phase === 'done' && ms.length === 1 && ms[0].why === 'done', 'the machine that answered late did the work: ' + JSON.stringify(ms.map(m => [m.id, m.why])));
  // ... but not for ever
  ep = 't_reach2'; synth(pc, ep, { s1: 4 }); id = 'rc2'; faults(pc, id, { '*': { unreachable: 999 } });
  const r2 = farm('start', put(pc, id, req({ id, ep, boot_wait: 2, max_machines: 1 })), pc);
  check(r2.code === 0 && !r2.j.machines.live && /not reachable after 2 s/.test(Object.values(stateOf(pc, id).machines)[0].why || ''), 'a machine that never answers is closed after boot_wait: ' + JSON.stringify(r2.j).slice(0, 300));
  farm('stop', id, pc);
  // (2) setup loses its connection once: it is run again (it is safe to repeat), not counted as a failed machine
  ep = 't_reach3'; synth(pc, ep, { s1: 4 }); id = 'rc3'; faults(pc, id, { 1: { setup_drops: 1 } });
  check(farm('start', put(pc, id, req({ id, ep })), pc).code === 0, 'start 3');
  end = drive(pc, id, finished); ms = Object.values(stateOf(pc, id).machines);
  check(end.phase === 'done' && ms.length === 1 && /setup lost its connection: once more/.test(readLog(pc, id, 'farm.log')), 'setup was run again on the same machine: ' + JSON.stringify(ms.map(m => [m.id, m.why])));
  ep = 't_reach4'; synth(pc, ep, { s1: 4 }); id = 'rc4'; faults(pc, id, { 1: { setup_drops: 2 } });
  check(farm('start', put(pc, id, req({ id, ep })), pc).code === 0, 'start 4');
  end = drive(pc, id, finished); ms = Object.values(stateOf(pc, id).machines);
  check(end.phase === 'done' && ms.length === 2 && /setup failed \(255\)/.test(ms[0].why), 'a setup that loses its connection twice ends that machine; another finishes: ' + JSON.stringify(ms.map(m => [m.id, m.why])));
  // (3) reset: a task the books do not know is stopped and forgotten
  const root = path.join(W, 'reset_root'); fs.rmSync(root, { recursive: true, force: true }); fs.mkdirSync(path.join(root, 't', 'old'), { recursive: true });
  const sl = spawnSync(M.python, [...PYARGS, '-c', 'import subprocess,sys;p=subprocess.Popen([sys.executable,"-c","import time;time.sleep(30)"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,stdin=subprocess.DEVNULL);print(p.pid)'], { encoding: 'utf8' });
  const tp = parseInt(sl.stdout.trim()); fs.writeFileSync(path.join(root, 't', 'old', 'pid'), String(tp)); check(alive(tp), 'the stand-in task runs');
  const ag = spawnSync(M.python, [...PYARGS, path.join(ENGINE, 'farm', 'pod', 'agent.py'), 'reset'], { encoding: 'utf8', env: { ...ENV, FARM_ROOT: root } });
  sleep(500); check(ag.status === 0 && /reset 1/.test(ag.stdout) && !alive(tp) && fs.readdirSync(path.join(root, 't')).length === 0 && fs.existsSync(path.join(root, 'hb')), 'agent reset: ' + ag.stdout + ag.stderr);
  return 'a machine that ran but did not answer was asked again for 3 passes and then did the work; one that never answers is closed after boot_wait; a setup that lost its connection once was run again on the same machine, twice ends the machine; reset stopped a task the books did not know';
});

// ------------------------------------------------------------------ undeletable
addCase('undeletable', () => {
  const pc = mkpc('pc_undel'), notes = [];
  const marked = (id, mid) => fs.existsSync(path.join(folderOf(pc, id, mid), 'DELETED'));
  // (1) a stalled machine whose delete cannot be confirmed (the provider's list still shows it) must not come back as "ready" and get work
  let ep = 't_undel1'; synth(pc, ep, { s1: 8 });
  let id = 'ud1'; faults(pc, id, { 1: { stall_after: 0, delete_fails: 2 } });
  check(farm('start', put(pc, id, req({ id, ep, chunk: 8, test_frames: 8, stall: 3, max_machines: 1 })), pc).code === 0, 'start');
  drive(pc, id, j => /STALL/.test(readLog(pc, id, 'events.log')), { max: 40, sleep: 600 });
  let m = stateOf(pc, id).machines['fake-1'];
  check(!m.end && m.state === 'closing' && m.task === null && !marked(id, 'fake-1'), 'after a delete that was not confirmed the machine is closing, not ended: ' + JSON.stringify([m.state, m.end, m.task]));
  check(/BLOCK machine fake-1 could not be confirmed deleted/.test(readLog(pc, id, 'events.log')), 'it says so');
  let r = farm('tick', id, pc); m = stateOf(pc, id).machines['fake-1'];
  check(r.j.machines.states.closing === 1 && m.task === null && !m.end && r.j.frames.in_flight === 0, 'the next pass tried again and gave it no work: ' + JSON.stringify(r.j.machines) + JSON.stringify(m.task));
  check(r.j.reserve > 0, 'it keeps its money reserve while it may still be billed');
  r = farm('tick', id, pc); m = stateOf(pc, id).machines['fake-1'];
  check(m.end && m.why === 'stalled' && marked(id, 'fake-1'), 'the third try deleted it: ' + JSON.stringify([m.end, m.why]));
  const end = drive(pc, id, finished, { max: 60 }); check(end.phase === 'done' && end.frames.in_place === 8 && Object.keys(stateOf(pc, id).machines).length === 2, 'another machine finished the shot: ' + JSON.stringify(end).slice(0, 200));
  notes.push('a stalled machine whose delete was not confirmed stayed "closing" with no work for 2 passes, then was deleted; another finished the shot');
  // (2) stop says what it could NOT delete, and exits 1; a later tick finishes the job
  ep = 't_undel2'; synth(pc, ep, { s1: 8 }); id = 'ud2'; faults(pc, id, { 1: { stall_after: 0, delete_fails: 2 } });
  check(farm('start', put(pc, id, req({ id, ep, stall: 600 })), pc).code === 0, 'start 2'); drive(pc, id, j => j.machines.states.working === 1, { max: 20 });
  r = farm('stop', id, pc);
  check(r.code === 1 && r.j.left.includes('fake-1') && !r.j.deleted.includes('fake-1') && /NOT CONFIRMED DELETED/.test(r.j.message) && r.j.phase === 'stopped' && !marked(id, 'fake-1'), 'a stop that cannot confirm a delete says so and exits 1: ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 400));
  r = farm('tick', id, pc);
  check(r.code === 0 && r.j.deleted.includes('fake-1') && r.j.left.length === 0 && marked(id, 'fake-1') && r.j.phase === 'stopped' && stateOf(pc, id).rented === 1, 'the tick after it deletes the machine and rents nothing: ' + JSON.stringify(r.j).slice(0, 300));
  // (3) one failed try inside a stop that then succeeds is reported as deleted, not as both
  ep = 't_undel3'; synth(pc, ep, { s1: 8 }); id = 'ud3'; faults(pc, id, { 1: { stall_after: 0, delete_fails: 1 } });
  check(farm('start', put(pc, id, req({ id, ep, stall: 600 })), pc).code === 0, 'start 3'); drive(pc, id, j => j.machines.states.working === 1, { max: 20 });
  r = farm('stop', id, pc);
  check(r.code === 0 && r.j.deleted.includes('fake-1') && r.j.left.length === 0 && marked(id, 'fake-1'), 'a delete that worked at the second try is reported once, as deleted: ' + r.code + ' ' + JSON.stringify(r.j).slice(0, 300));
  notes.push('stop named the machine it could not delete and exited 1; the next tick deleted it; a second try that worked is reported as deleted only');
  return notes.join('; ');
});

// ------------------------------------------------------------------ host_ban
addCase('host_ban', () => {
  const pc = mkpc('pc_ban'), notes = [];
  // two hosts with the same card; hostA is the cheaper and would be picked every time
  const TWO = [{ gpu: 'NVIDIA GeForce RTX 4090', price: 0.30, machine: 'hostA' }, { gpu: 'NVIDIA GeForce RTX 4090', price: 0.40, machine: 'hostB' }];
  // (1) the reference frame. A host that is not the controller's own (Vast: every host) traces one frame this PC already holds and it is compared here.
  let ep = 't_ban1'; synth(pc, ep, { s1: 8 });
  check(farm('start', put(pc, 'seed', req({ id: 'seed', ep, frames: { s1: [0, 3] } })), pc).code === 0, 'start seed');
  check(drive(pc, 'seed', finished).phase === 'done', 'the first four frames are in place (traced by a trusted machine)');
  let id = 'ref1'; faults(pc, id, { 1: { value_shift: 0.2 } });                    // the first machine's pictures are brighter than this PC's
  check(farm('start', put(pc, id, req({ id, ep, fake: { ...req().fake, trusted: false, offers: TWO } })), pc).code === 0, 'start ref');
  let end = drive(pc, id, finished, { max: 60 }); let s = stateOf(pc, id), ms = Object.values(s.machines);
  check(end.phase === 'done' && end.frames.in_place === 8, 'end: ' + JSON.stringify(end).slice(0, 300));
  check(ms.length === 2 && ms[0].machine === 'hostA' && /host fails the reference frame \(\d+\.\d dB, 55 wanted\)/.test(ms[0].why) && ms[0].frames === 0, 'the host whose frame differs is refused before it gets a range: ' + JSON.stringify(ms.map(m => [m.machine, m.why, m.frames])));
  check(/reference frame/.test(s.banned.hostA || '') && ms[1].machine === 'hostB' && ms[1].why === 'done', 'the refused host is not rented again though it is the cheaper: ' + JSON.stringify([s.banned, ms.map(m => m.machine)]));
  const log = readLog(pc, id, 'farm.log'), db = (log.match(/reference frame against this PC: (\d+\.\d) dB/g) || []);
  check(db.length === 2 && /: 99\.0 dB/.test(db[1]) && parseFloat(db[0].match(/(\d+\.\d) dB/)[1]) < 55, 'both hosts were measured: ' + JSON.stringify(db));
  // by hand: the stub's frame 0 is 0.25 everywhere here and 0.45 there: mse 0.04, 10 log10(1 / 0.04) = 13.98 dB
  check(/: 14\.0 dB/.test(db[0]), 'the measured difference is the one the pictures have (0.25 against 0.45 is 14.0 dB): ' + db[0]);
  notes.push('reference frame: the host whose picture differed (14.0 dB) was refused before any range and not rented again; the other measured 99 dB and did the work');
  // nothing to compare with yet: no check, and the log says so
  ep = 't_ban2'; synth(pc, ep, { s1: 4 }); id = 'ref2';
  check(farm('start', put(pc, id, req({ id, ep, fake: { ...req().fake, trusted: false } })), pc).code === 0, 'start ref2');
  check(drive(pc, id, finished).phase === 'done' && /reference frame: nothing to compare with yet/.test(readLog(pc, id, 'farm.log')), 'with no frame in place there is nothing to compare, and the log says so');
  // (2) the CPU denoise ban is by host too
  ep = 't_ban3'; synth(pc, ep, { s1: 4 }); id = 'cpuban'; faults(pc, id, { 1: { cpu_denoise: true } });
  check(farm('start', put(pc, id, req({ id, ep, fake: { ...req().fake, offers: TWO } })), pc).code === 0, 'start cpuban');
  end = drive(pc, id, finished, { max: 60 }); s = stateOf(pc, id); ms = Object.values(s.machines);
  check(end.phase === 'done' && ms.length === 2 && ms[0].machine === 'hostA' && ms[0].why === 'denoiser on the CPU' && s.banned.hostA === 'denoiser on the CPU' && ms[1].machine === 'hostB',
    'the host that denoised on the CPU is not used again: ' + JSON.stringify([s.banned, ms.map(m => [m.machine, m.why])]));
  notes.push('a host whose denoiser ran on the CPU is banned by its host id: the next machine came from the other host');
  return notes.join('; ');
});

// ------------------------------------------------------------------ tiers (the one table: cycles/tiers.json)
addCase('tiers', () => {
  const pc = mkpc('pc_tiers'), ep = 't_tiers'; synth(pc, ep, { s1: 2 });
  const plan = (quality, name) => { const r = req({ ep, id: 't_' + (name || 'x'), quality }); if (quality === undefined) delete r.quality; return farm('plan', put(pc, name || 'x', r), pc); };
  const same = (q, t) => q.samples === t.samples && Math.abs(q.noise - t.noise) < 1e-9 && q.scale === t.scale;
  // every tier of the table, by its name: the table's numbers, the table's name
  const names = Object.keys(TABLE.tiers); check(names.length >= 9 && TABLE.tiers.hero.samples === 256 && TABLE.default === 'final', 'cycles/tiers.json is not the table this proof was written against: ' + names.join(', '));
  for (const n of names) {
    const r = plan({ tier: n }, n);
    check(r.code === 0 && r.j.quality.tier === n && same(r.j.quality, TABLE.tiers[n]), 'tier ' + n + ' plans at other numbers than cycles/tiers.json says: ' + JSON.stringify(r.j.quality || r.j) + ' against ' + JSON.stringify(TABLE.tiers[n]));
    // a full-size tier goes to the film's plates folder, a reduced one to the folder cycles/tiers.cjs names (where the driver counts it)
    check(path.resolve(r.j.dest) === path.resolve(TIERS_CJS.dirOf(plates(pc, ep), r.j.quality)), 'tier ' + n + ' goes to ' + r.j.dest + ', the driver looks in ' + TIERS_CJS.dirOf(plates(pc, ep), r.j.quality));
  }
  // every alias: the tier it names, under the tier's own name
  for (const [alias, n] of Object.entries(TABLE.aliases)) { const r = plan({ tier: alias }, alias); check(r.code === 0 && r.j.quality.tier === n && same(r.j.quality, TABLE.tiers[n]), 'alias ' + alias + ': ' + JSON.stringify(r.j.quality || r.j)); }
  // hero is the lab's 256 samples (the farm's old 96 is hero96, alias farm_hero); no quality at all is the table's default, not "standard"
  const hero = plan({ tier: 'hero' }, 'h'); check(hero.j.quality.samples === 256 && hero.j.quality.noise === 0.02, 'hero: ' + JSON.stringify(hero.j.quality));
  const none = plan(undefined, 'none'); check(none.code === 0 && none.j.quality.tier === TABLE.default && same(none.j.quality, TABLE.tiers[TABLE.default]), 'no quality is the table\'s default: ' + JSON.stringify(none.j).slice(0, 200));
  const empty = plan({}, 'empty'); check(empty.j.quality.tier === TABLE.default, 'an empty quality is the default too');
  const auto = req({ ep }); delete auto.quality; const ar = farm('plan', put(pc, 'auto', auto), pc); check(ar.code === 0 && new RegExp('_' + TABLE.default + '_').test(ar.j.request), 'the id of a request names the tier: ' + ar.j.request);
  // a name always means its own numbers: other numbers take the table's name for them, or "custom"
  let r = plan({ tier: 'final', samples: 256 }, 'f256'); check(r.j.quality.tier === 'hero' && r.j.quality.samples === 256, 'final with 256 samples is hero: ' + JSON.stringify(r.j.quality));
  r = plan({ tier: 'final', samples: 70 }, 'f70'); check(r.j.quality.tier === 'custom' && r.j.quality.samples === 70 && r.j.quality.noise === 0.02, 'final with 70 samples is custom: ' + JSON.stringify(r.j.quality));
  r = plan({ tier: 'custom', samples: 20, noise: 0.03, scale: 100 }, 'c'); check(r.code === 0 && r.j.quality.tier === 'custom' && r.j.quality.samples === 20, 'custom with three numbers is valid input: ' + JSON.stringify(r.j));
  r = plan({ tier: 'custom', samples: 64, noise: 0.02, scale: 100 }, 'c2'); check(r.j.quality.tier === 'final', 'custom numbers that are a tier\'s are called by its name: ' + JSON.stringify(r.j.quality));
  r = plan({ samples: 48, noise: 0.02, scale: 100 }, 'n'); check(r.j.quality.tier === 'standard', 'three numbers without a name: ' + JSON.stringify(r.j.quality));
  const refusedQ = (q, word) => { const x = plan(q, 'bad'); check(x.code === 2 && (x.j.refused || '').includes(word), JSON.stringify(q) + ': expected a refusal mentioning "' + word + '", got ' + x.code + ' ' + JSON.stringify(x.j).slice(0, 200)); };
  refusedQ({ tier: 'custom' }, 'no such tier'); refusedQ({ tier: 'ultra' }, 'no such tier: ultra'); refusedQ({ tier: 'ultra', samples: 10, noise: 0.1, scale: 100 }, 'no such tier');
  refusedQ({ tier: 'final', samples: 0 }, 'samples'); refusedQ({ tier: 'final', samples: 12.5 }, 'samples'); refusedQ({ tier: 'final', noise: 1 }, 'noise'); refusedQ({ tier: 'final', scale: 201 }, 'scale'); refusedQ({ tier: 'final', noise: '0.02' }, 'noise');
  check(/tiers: .*final.*hero/.test(plan({ tier: 'ultra' }, 'bad').j.refused), 'a refusal for an unknown tier lists the table\'s names');
  // the farm has no table of its own, and the Python reader agrees with the JavaScript one
  const src = fs.readFileSync(FARM, 'utf8');
  check(!/^TIERS\s*=/m.test(src) && !/quality_equal/.test(src) && /tiers\.quality\(/.test(src) && /tiers\.same\(/.test(src) && /tiers\.dir_of\(/.test(src) && /tiers\.stamp\(/.test(src), 'farm.py must read cycles/tiers.py and hold no tier of its own');
  const tp = py([path.join(ENGINE, 'cycles', 'tiers.py')]), tj = JSON.parse(tp.stdout.trim());
  check(tp.status === 0 && tj.default === TABLE.default && Object.keys(tj.tiers).length === names.length && names.every(n => same(tj.tiers[n], TIERS_CJS.resolve(n))), 'cycles/tiers.py and cycles/tiers.cjs read the same table');
  check(!fs.existsSync(path.join(pc, 'work', 'farm')), 'the plans wrote something');
  return names.length + ' tiers and ' + Object.keys(TABLE.aliases).length + ' aliases of cycles/tiers.json each plan at the table\'s numbers under the tier\'s own name, into the folder the driver looks in; hero is 256 samples; no quality is ' + TABLE.default + '; other numbers are called by the table\'s name for them (final with 256: hero) or custom; custom with three numbers is valid; 8 wrong qualities refused by name; farm.py holds no tier';
});

// ------------------------------------------------------------------ passes
addCase('passes', () => {
  const pc = mkpc('pc_passes'), ep = 't_passes', cy = synth(pc, ep, { s1: 6 });
  fs.writeFileSync(path.join(cy, 'digest.cache.json'), '{}');                 // what cycles/request.py digest() keeps in the export's folder
  const hashes = JSON.parse(fs.readFileSync(path.join(cy, 'shots', 's1.json'), 'utf8')).hash;
  const id = 'pa1'; faults(pc, id, { 1: { passes_cut: [1], passes_sha: [2], passes_no_line: [3] } });      // one frame for each way a passes file does not count
  const f = put(pc, 'pa', req({ id, ep, chunk: 3, test_frames: 3, passes: true }));
  fs.mkdirSync(path.join(cy, 'inputs'), { recursive: true });
  const scans = hashes.map((_, k) => 'scan' + k), inputsFile = path.join(cy, 'inputs', 's1.json'); fs.writeFileSync(inputsFile, JSON.stringify(scans));
  const plan = farm('plan', f, pc); check(plan.code === 0 && plan.j.passes === true && plan.j.frames.to_trace === 6, 'plan: ' + JSON.stringify(plan.j).slice(0, 300));
  check(farm('start', f, pc).code === 0, 'start');
  const end = drive(pc, id, finished, { max: 80 });
  check(end.phase === 'done' && end.frames.in_place === 6 && end.passes === true, 'end: ' + JSON.stringify(end).slice(0, 400));
  check(Object.keys(end.refused).length === 3 && end.refused['passes file truncated or not a 192x108 OpenEXR'] === 1 && end.refused['passes sha256 differs after the transfer'] === 1 && end.refused['passes.json does not hold the frame'] === 1,
    'the cut passes file, the one with another sha256 than the machine measured and the one the machine\'s passes.json did not hold were each refused once, by their reasons: ' + JSON.stringify(end.refused));
  const d = path.join(plates(pc, ep, STUBT), 's1'), n = k => path.join(d, 'f_' + String(k).padStart(5, '0'));
  const pj = () => JSON.parse(fs.readFileSync(path.join(d, 'passes.json'), 'utf8'));
  for (let k = 0; k < 6; k++) {
    const p = fs.readFileSync(n(k) + '.passes.exr'), q = JSON.parse(fs.readFileSync(n(k) + '.q', 'utf8'));
    check(p.length > 100000 && p.readUInt32LE(0) === 0x01312f76, 'frame ' + k + ' has no whole passes file (' + p.length + ' bytes)');
    check(q.passes === true && q.request === id, 'the stamp of frame ' + k + ' does not say passes: ' + JSON.stringify(q));
    check(pj().frames[String(k)] && pj().frames[String(k)].hash === hashes[k] && pj().frames[String(k)].slots === 'stub ' + k, 'passes.json lacks frame ' + k + ': ' + JSON.stringify(pj().frames));
    check(fs.readFileSync(n(k) + '.h', 'utf8').trim() === hashes[k], 'frame ' + k + ' is not stamped');
  }
  check(pj().set === 'stub set' && pj().lights.length === 1 && pj().shot === 's1' && pj().n === 6, 'passes.json keeps the machine\'s record of what the passes were traced with: ' + JSON.stringify(pj()).slice(0, 200));
  const sus = readLog(pc, id, 'suspects.tsv'); check(/\ts1\t1\tpasses file truncated/.test(sus), 'the refused frame is in suspects.tsv: ' + sus);
  // the pack carries the named files of the export and render.py, never the digest's cache
  const packs = fs.readdirSync(path.join(rdirOf(pc, id), 'pack')).filter(x => x.endsWith('.tar.xz')); check(packs.length === 1, 'one pack: ' + packs);
  const ls = py(['-c', 'import tarfile,sys,json;print(json.dumps(tarfile.open(sys.argv[1]).getnames()))', path.join(rdirOf(pc, id), 'pack', packs[0])]), names = JSON.parse(ls.stdout.trim());
  check(names.includes('render.py') && names.includes('cy/set.json') && names.includes('cy/shots/s1.bin') && names.includes('cy/inputs/s1.json') && !names.some(x => /digest\.cache/.test(x)) && fs.existsSync(path.join(cy, 'digest.cache.json')), 'the pack: ' + names.join(', '));
  // in place for a request with passes: only with the passes file AND its line in passes.json. Without passes asked, the plate alone counts
  const count = (name, over) => farm('plan', put(pc, name, req({ id: name, ep, ...over })), pc).j.frames.in_place;
  check(count('pb', { passes: true }) === 6 && count('pc', {}) === 6, 'all six are in place, with and without passes asked');
  check([0, 1, 2, 3, 4, 5].every(k => fs.readFileSync(n(k) + '.inputs', 'utf8') === scans[k]), 'every frame carries the record of the scans it was traced from');
  fs.writeFileSync(inputsFile, JSON.stringify(['another scan', ...scans.slice(1)]));
  check(count('pd', {}) === 5, 'a frame whose scan changed since is traced again, and only that one');
  fs.writeFileSync(inputsFile, JSON.stringify(scans));
  fs.rmSync(n(5) + '.passes.exr');
  check(count('pb', { passes: true }) === 5 && count('pc', {}) === 6, 'a frame whose passes file is gone is not in place for a request with passes, and still is for one without');
  const j = pj(); delete j.frames['4']; fs.writeFileSync(path.join(d, 'passes.json'), JSON.stringify(j));
  check(count('pb', { passes: true }) === 4, 'a frame that passes.json does not hold is not in place for a request with passes');
  j.frames['3'].hash = 'another'; fs.writeFileSync(path.join(d, 'passes.json'), JSON.stringify(j));
  check(count('pb', { passes: true }) === 3, 'nor one whose line there is of another hash');
  // a variant's frame has no passes of its own (they are with the plates it was made from): in place all the same, not traced again
  fs.writeFileSync(n(3) + '.q', JSON.stringify({ tier: 'variant', variant: { theme: 'night', base: 'ania' }, samples: 16, noise: 0.05, scale: 10 })); fs.rmSync(n(3) + '.passes.exr');
  check(count('pb', { passes: true }) === 4, 'a variant\'s frame is in place for a request with passes');
  // the request with passes traces again exactly the two that lack them, and their lines come back
  const id2 = 'pb'; check(farm('start', put(pc, id2, req({ id: id2, ep, chunk: 3, test_frames: 3, passes: true })), pc).code === 0, 'start pb');
  const end2 = drive(pc, id2, finished, { max: 60 });
  check(end2.phase === 'done' && end2.frames.in_place === 6 && end2.frames.traced_in_cloud === 2, 'the two frames without passes were traced again, the variant\'s was not: ' + JSON.stringify(end2).slice(0, 300));
  check(pj().frames['4'].hash === hashes[4] && pj().frames['5'].hash === hashes[5] && pj().frames['0'].hash === hashes[0] && pj().frames['3'].hash === 'another' && !fs.existsSync(n(3) + '.passes.exr'), 'passes.json was merged, not replaced: ' + JSON.stringify(pj().frames));
  // a frame traced again WITHOUT passes loses the passes of the picture it replaces
  fs.rmSync(n(0) + '.h');
  const id3 = 'pd'; check(farm('start', put(pc, id3, req({ id: id3, ep })), pc).code === 0, 'start pd');
  const end3 = drive(pc, id3, finished, { max: 60 });
  check(end3.phase === 'done' && end3.frames.traced_in_cloud === 1 && !fs.existsSync(n(0) + '.passes.exr') && fs.existsSync(n(1) + '.passes.exr') && !JSON.parse(fs.readFileSync(n(0) + '.q', 'utf8')).passes, 'a frame replaced without passes keeps no stale passes file: ' + JSON.stringify(end3).slice(0, 200));
  // the pack's key holds "passes": a machine never takes a frame it traced without passes for one with them (same film, same quality, same frames)
  check(stateOf(pc, id).key && stateOf(pc, id3).key && stateOf(pc, id).key !== stateOf(pc, id3).key && stateOf(pc, id).key === stateOf(pc, id2).key, 'the request with passes and the one without must not share a pack key: ' + [stateOf(pc, id).key, stateOf(pc, id2).key, stateOf(pc, id3).key]);
  return '6 frames with passes through the fake farm: each came home with its passes file and its line in the shot\'s passes.json, stamped passes; a cut passes file, one with another sha256 and one missing from the machine\'s passes.json were each refused by name and traced again; the pack key differs with passes; the pack held ' + names.length + ' named files and no digest.cache.json; for a request with passes a frame without its passes file, without its line or with a line of another hash is not in place (6, 5, 4, 3) while a variant\'s frame is; the second request traced exactly the 2 that lacked passes and merged passes.json; a frame replaced without passes lost its stale passes file';
});

// ------------------------------------------------------------------ unverified
addCase('unverified', () => {
  const pc = mkpc('pc_unv'), ep = 't_unv'; synth(pc, ep, { s1: 8 });
  const id = 'un1'; faults(pc, id, { '*': { no_denoise_line: true } });
  check(farm('start', put(pc, id, req({ id, ep, chunk: 4, test_frames: 4 })), pc).code === 0, 'start');
  const end = drive(pc, id, finished, { max: 60 });
  const s = stateOf(pc, id), u = (s.unverified || {}).denoise_device, ev = readLog(pc, id, 'events.log');
  check(end.phase === 'done' && end.frames.in_place === 8, 'the frames are in place: ' + JSON.stringify(end).slice(0, 300));
  check(u && u.tasks === 2 && u.frames === 8 && u.machines.length === 1 && u.first, 'the books count every task whose denoise device is not known: ' + JSON.stringify(s.unverified));
  check((ev.match(/UNVERIFIED/g) || []).length === 1 && /could not run for its frames/.test(ev), 'it is said once in events.log: ' + ev);
  check(s.alerts.filter(a => /^unverified/.test(a)).length === 1 && end.unverified && end.unverified.denoise_device.tasks === 2, 'one alert, and the tick line carries it: ' + JSON.stringify([s.alerts, end.unverified]));
  const done = JSON.parse(readLog(pc, id, 'DONE.json')); check(done.unverified.denoise_device.frames === 8, 'DONE.json says so: ' + JSON.stringify(done.unverified));
  check(farm('status', id, pc).j.unverified.denoise_device.tasks === 2, 'status says so');
  // and a request whose tasks all named their device books nothing
  const ep2 = 't_unv2'; synth(pc, ep2, { s1: 4 });
  check(farm('start', put(pc, 'un2', req({ id: 'un2', ep: ep2 })), pc).code === 0, 'start 2');
  const end2 = drive(pc, 'un2', finished); const s2 = stateOf(pc, 'un2');
  check(end2.phase === 'done' && !end2.unverified && Object.keys(s2.unverified).length === 0 && Object.values(s2.machines)[0].denoise_device === 'stub GPU' && !/UNVERIFIED/.test(readLog(pc, 'un2', 'events.log')), 'a request whose tasks named the device has nothing unverified: ' + JSON.stringify(s2.unverified));
  return 'two tasks whose log named no denoise device: 8 frames in place, the books count 2 tasks and 8 frames as unverified, one event, one alert, in the tick line, status and DONE.json; a request whose tasks named the device books nothing';
});

// ------------------------------------------------------------------ killed_tick
addCase('killed_tick', () => {
  const pc = mkpc('pc_kill'), ep = 't_kill'; synth(pc, ep, { s1: 12 });
  const id = 'kt1';
  // the controller's own process ends (exit 70, nothing more written) right after the 1st and the 2nd task were started on the machine
  const k1 = farm('start', put(pc, id, req({ id, ep, chunk: 4, test_frames: 4, fake: { ...req().fake, stub_seconds: 0.5, die_after_start: [1, 2] } })), pc);
  check(k1.code === 70, 'the first pass should have been killed right after it started a task: exit ' + k1.code + ' ' + JSON.stringify(k1.j).slice(0, 200));
  let s = stateOf(pc, id), m = s.machines['fake-1'];
  check(m.state === 'working' && m.task && m.task.intent && m.task.k0 === 8 && m.task.k1 === 11, 'the books hold the range as an intent, written before the machine was told: ' + JSON.stringify([m.state, m.task]));
  const tid1 = m.task.id, startsFile = path.join(folderOf(pc, id, 'fake-1'), 'farm', 'starts.log'), started = () => fs.readFileSync(startsFile, 'utf8').trim().split('\n').filter(l => /\tstarted pid /.test(l)).map(l => l.split('\t')[1]);
  check(started().length === 1 && started()[0] === tid1, 'the machine was told once: ' + started());
  // the next pass asks the machine, finds the task and takes it up
  let deaths = 1, end = null;
  for (let i = 0; i < 80 && !end; i++) {
    const r = farm('tick', id, pc);
    if (r.code === 70) { deaths++; const mm = stateOf(pc, id).machines['fake-1']; check(mm.next && mm.next.intent && mm.task && mm.task.id === tid1, 'the second death left the next range as an intent beside the finished one: ' + JSON.stringify([mm.task, mm.next])); continue; }
    check(r.code === 0, 'tick exit ' + r.code + ': ' + JSON.stringify(r.j).slice(0, 300) + r.err.slice(-300));
    if (finished(r.j)) end = r.j; else sleep(300);
  }
  check(end && end.phase === 'done' && end.frames.in_place === 12 && deaths === 2 && Object.keys(end.refused).length === 0, 'the request ended whole after two killed passes: ' + deaths + ' ' + JSON.stringify(end).slice(0, 300));
  const tids = started(), ranges = tids.map(t => t.split('-').slice(0, 2).join('-'));
  check(tids.length === 3 && new Set(ranges).size === 3, 'each of the three ranges was started exactly once on the machine (a range started twice is two tasks side by side): ' + tids.join(', '));
  check(!/again: not started/.test(fs.readFileSync(startsFile, 'utf8')), 'the controller asked the machine first and did not send a second start');
  const ev = readLog(pc, id, 'events.log'); check((ev.match(/was started by a pass that ended before it wrote the books: it is taken up/g) || []).length === 2, 'both tasks were taken up, and the events say so: ' + ev);
  s = stateOf(pc, id); check(Object.keys(s.machines).length === 1 && s.frames_cloud === 12, 'one machine did it all: ' + Object.keys(s.machines));
  // the machine's own half: a start for an id that is running is not a second process
  const root = path.join(W, 'again_root'); fs.rmSync(root, { recursive: true, force: true }); fs.mkdirSync(path.join(root, 'jobs', 'K', 'cy', 'shots'), { recursive: true }); fs.writeFileSync(path.join(root, 'stub'), '1');
  fs.writeFileSync(path.join(root, 'faults.json'), JSON.stringify({ stall_after: 0 })); fs.writeFileSync(path.join(root, 'jobs', 'K', 'cy', 'shots', 's.json'), JSON.stringify({ id: 's', n: 2, f0: 0, f1: 1, hash: ['a', 'b'] }));
  const ag = a => spawnSync(M.python, [...PYARGS, path.join(ENGINE, 'farm', 'pod', 'agent.py'), ...a], { encoding: 'utf8', env: { ...ENV, FARM_ROOT: root } });
  const args = ['start', '--key', 'K', '--shot', 's', '--k0', '0', '--k1', '1', '--tid', 'T1', '--samples', '16', '--noise', '0.05', '--scale', '10', '--device', 'OPTIX'];
  const a1 = ag(args), a2 = ag(args), p1 = parseInt((a1.stdout.match(/started (\d+)/) || [])[1]), p2 = parseInt((a2.stdout.match(/started (\d+)/) || [])[1]);
  check(a1.status === 0 && a2.status === 0 && p1 > 0 && p1 === p2 && /already/.test(a2.stdout) && alive(p1), 'agent.py start, asked twice, names the one process: ' + a1.stdout + a2.stdout + a2.stderr);
  ag(['kill', 'T1']); sleep(500); check(!alive(p1), 'the stand-in task was stopped');
  return 'the controller was killed right after it started the first task and again after the second (the next range, started while the first travelled home): each time the books already held the range as an intent, the next pass asked the machine, found the task and took it up; 3 ranges, 3 starts, 12 of 12 frames, no refusal; agent.py start asked twice for one id runs one process';
});

// ------------------------------------------------------------------ transfer_fails
addCase('transfer_fails', () => {
  const pc = mkpc('pc_xfer'), ep = 't_xfer'; synth(pc, ep, { s1: 4 });
  const id = 'xf1'; faults(pc, id, { '*': { lose: [2] } });               // frame 2 is traced and measured every time and never comes home
  check(farm('start', put(pc, id, req({ id, ep, chunk: 4, test_frames: 4 })), pc).code === 0, 'start');
  const end = drive(pc, id, finished, { max: 80 });
  const s = stateOf(pc, id);
  check(end.phase === 'done_with_left' && end.frames.in_place === 3 && end.frames.left_to_local === 1 && end.refused['not in the transfer'] === 3 && Object.keys(end.refused).length === 1,
    'a frame whose transfer never works is refused three times and left to the local renderer: ' + JSON.stringify(end).slice(0, 400));
  check(s.tries['s1:2'] === 3 && s.left['s1:2'] === 'not in the transfer' && Object.values(s.machines).every(m => m.end), 'three tries on the books, the reason kept, no machine left: ' + JSON.stringify([s.tries, s.left]));
  const sus = readLog(pc, id, 'suspects.tsv').trim().split('\n'); check(sus.length === 3 && sus.every((l, i) => l.includes('\tnot in the transfer\t') && l.includes('\ttry ' + (i + 1) + '\t')), 'suspects.tsv counts the tries: ' + sus.join(' | '));
  const done = JSON.parse(readLog(pc, id, 'DONE.json')); check(done.left['s1:2'] === 'not in the transfer' && done.in_place === 3, 'DONE.json names the frame that is left: ' + JSON.stringify(done.left));
  // a fetch that breaks before anything came home (the connection is lost while the finished task's stats are asked for): the range stays in
  // the books as finished, the next pass fetches it; it is not dropped, queued and traced a second time
  const ep2 = 't_xfer2'; synth(pc, ep2, { s1: 8 });
  const id2 = 'xf2'; faults(pc, id2, { 1: { stats_drops: 3 } });
  check(farm('start', put(pc, id2, req({ id: id2, ep: ep2, chunk: 4, test_frames: 4 })), pc).code === 0, 'start 2');
  let held = null, end2 = null;
  for (let i = 0; i < 80 && !end2; i++) {
    const r = farm('tick', id2, pc); check(r.code === 0, 'tick 2 exit ' + r.code + ': ' + JSON.stringify(r.j).slice(0, 300) + r.err.slice(-300));
    const mm = stateOf(pc, id2).machines['fake-1'];
    if (!held && mm && mm.fails_conn === 1) held = mm;
    if (finished(r.j)) end2 = r.j; else sleep(300);
  }
  check(held && held.task && held.task.done && held.task.k0 === 4 && held.task.k1 === 7 && !held.end, 'after the fetch that broke, the books still hold the finished range on its machine: ' + JSON.stringify(held && [held.task, held.next, held.end]));
  const startsOf = fs.readFileSync(path.join(folderOf(pc, id2, 'fake-1'), 'farm', 'starts.log'), 'utf8').trim().split('\n').filter(l => /\tstarted pid /.test(l));
  check(end2 && end2.phase === 'done' && end2.frames.in_place === 8 && Object.keys(end2.refused).length === 0 && startsOf.length === 2 && Object.keys(stateOf(pc, id2).machines).length === 1 && /not reachable/.test(readLog(pc, id2, 'farm.log')),
    'the range whose fetch broke was fetched by the next pass, not traced again: ' + startsOf.length + ' starts, ' + JSON.stringify(end2).slice(0, 300));
  // an answer DONE that arrives cut short (half a report): asked again at the next pass; the machine is not ended on a Python error and its range is not lost
  const ep3 = 't_xfer3'; synth(pc, ep3, { s1: 4 });
  const id3 = 'xf3'; faults(pc, id3, { 1: { cut_done: 1 } });
  check(farm('start', put(pc, id3, req({ id: id3, ep: ep3 })), pc).code === 0, 'start 3');
  const end3 = drive(pc, id3, finished, { max: 60 }), s3 = stateOf(pc, id3);
  check(end3.phase === 'done' && end3.frames.in_place === 4 && Object.keys(s3.machines).length === 1 && s3.machines['fake-1'].why === 'done' && /with a report that cannot be read/.test(readLog(pc, id3, 'farm.log')) && !/ends on an error/.test(readLog(pc, id3, 'farm.log')),
    'half an answer DONE is asked again, on the same machine: ' + JSON.stringify([end3.phase, end3.frames, Object.keys(s3.machines), s3.machines['fake-1'] && s3.machines['fake-1'].why]));
  return 'frame 2 never came home in three fetches (each tries the transfer three times): 3 refusals "not in the transfer", then left to the local renderer; the request ended done_with_left with 3 of 4 in place after ' + end.ticks + ' passes, not never; a fetch that lost its connection left the finished range in the books and the next pass brought it home (2 ranges, 2 starts); an answer DONE cut short was asked again and the machine finished its range';
});

// ------------------------------------------------------------------ gives_up
addCase('gives_up', () => {
  const pc = mkpc('pc_giveup'), ep = 't_giveup'; synth(pc, ep, { s1: 16 });
  // as dear_slow: the only kind on offer is measured at over twice the cap after its first range, so nothing can be rented again
  const id = 'gu1';
  check(farm('start', put(pc, id, req({ id, ep, max_per_1000: 0.08, max_secs: 60, no_rent_passes: 3, fake: { ...req().fake, stub_seconds: 1.5 } })), pc).code === 0, 'start');
  const first = drive(pc, id, j => !!j.blocked && j.machines.live === 0, { max: 60, sleep: 700 });
  check(first.phase === 'running' && /no offer fits/.test(first.blocked) && stateOf(pc, id).no_rent === 1, 'the first pass that cannot rent is counted, the request still runs: ' + JSON.stringify([first.phase, first.blocked, stateOf(pc, id).no_rent]));
  const second = farm('tick', id, pc); check(second.j.phase === 'running' && stateOf(pc, id).no_rent === 2, 'the second: ' + JSON.stringify([second.j.phase, stateOf(pc, id).no_rent]));
  // nothing in stock is the provider's answer of the moment, not the request's cap: such a pass is not counted, and it ends the row
  const rqf = path.join(rdirOf(pc, id), 'request.json'), rq0 = fs.readFileSync(rqf, 'utf8'), rqn = JSON.parse(rq0);
  rqn.fake.offers = [{ gpu: 'NVIDIA GeForce RTX 4090', price: 0.40, stock: false }]; fs.writeFileSync(rqf, JSON.stringify(rqn));
  for (let i = 0; i < 2; i++) { const ns = farm('tick', id, pc); check(ns.code === 0 && ns.j.phase === 'running' && /no offer fits/.test(ns.j.blocked) && stateOf(pc, id).no_rent === 0, 'a pass with nothing in stock is not counted and starts the count again: ' + JSON.stringify([ns.j.phase, ns.j.blocked, stateOf(pc, id).no_rent])); }
  fs.writeFileSync(rqf, rq0);
  for (let i = 1; i <= 2; i++) { const bk = farm('tick', id, pc); check(bk.j.phase === 'running' && stateOf(pc, id).no_rent === i, 'in stock again and over the cap: counted from one (' + i + '): ' + JSON.stringify([bk.j.phase, stateOf(pc, id).no_rent])); }
  const third = farm('tick', id, pc);
  check(third.code === 0 && third.j.phase === 'blocked' && /nothing could be rented in 3 passes in a row \(no offer fits/.test(third.j.blocked) && /4 of 16 frames in place/.test(third.j.blocked), 'the third pass ends the request as blocked, and says why: ' + JSON.stringify(third.j).slice(0, 400));
  const b = JSON.parse(readLog(pc, id, 'BLOCKED.json')); check(b.passes === 3 && b.in_place === 4 && b.frames === 16 && /no offer fits/.test(b.why), 'BLOCKED.json: ' + JSON.stringify(b).slice(0, 200));
  check(/BLOCK nothing could be rented in 3 passes in a row/.test(readLog(pc, id, 'events.log')), 'the block is an event');
  const ticks = stateOf(pc, id).ticks, later = farm('tick', id, pc);
  check(later.code === 0 && later.j.phase === 'blocked' && later.j.machines.rented_total === 1 && /nothing could be rented/.test(later.j.blocked) && stateOf(pc, id).ticks === ticks + 1, 'a later tick rents nothing and still says why: ' + JSON.stringify(later.j).slice(0, 300));
  check(farm('status', id, pc).j.phase === 'blocked', 'status says blocked');
  // the message's own advice can be followed: the same request with a higher cap has the same id (the id is the film, the quality and the frames) and is
  // refused with the way out; under another id it starts and traces exactly what is left
  const more = req({ id, ep, max_per_1000: 50, max_secs: 60 }), same = farm('start', put(pc, 'gu1again', more), pc);      // the same id, as the same request without an id of its own would have
  check(same.code === 2 && /already started \(phase blocked\)/.test(same.j.refused) && /under another id/.test(same.j.refused) && /under another "id"/.test(third.j.blocked), 'an ended request says how to ask for what is left: ' + JSON.stringify(same.j).slice(0, 300));
  check(farm('start', put(pc, 'gu1b', { ...more, id: 'gu1b' }), pc).code === 0, 'start under another id');
  const endB = drive(pc, 'gu1b', finished, { max: 80 }); check(endB.phase === 'done' && endB.frames.in_place === 16 && endB.frames.traced_in_cloud === 12, 'the request under another id traced the 12 that were left: ' + JSON.stringify(endB).slice(0, 300));
  // watch.py ends on it (exit 2), it does not loop
  const w = spawnSync(M.python, [...PYARGS, WATCH, id, '--every=0.2', '--project=' + path.join(pc, 'project.json'), '--max-ticks=50'], { encoding: 'utf8', env: ENV, timeout: 120000 });
  check(w.status === 2 && stateOf(pc, id).ticks === ticks + 2, 'watch.py ends at once with exit 2 on a blocked request: exit ' + w.status + ', ' + (stateOf(pc, id).ticks - ticks - 1) + ' passes');
  // a request that can rent is never counted: with a cap that fits, a new request finishes the film
  const pc2 = mkpc('pc_giveup2'), ep2 = 't_giveup2'; synth(pc2, ep2, { s1: 8 });      // its own project: what the first measured (work/farm/speeds.json) would be this one's start
  const id2 = 'gu2'; check(farm('start', put(pc2, id2, req({ id: id2, ep: ep2, max_per_1000: 50, max_secs: 60, no_rent_passes: 3 })), pc2).code === 0, 'start gu2');
  const end2 = drive(pc2, id2, finished, { max: 80 }); check(end2.phase === 'done' && end2.frames.in_place === 8 && stateOf(pc2, id2).no_rent === 0, 'a request that can rent is never counted: ' + JSON.stringify(end2).slice(0, 200));
  return 'a request whose only offer was measured over its cap: three passes in a row could rent nothing (no_rent_passes 3; two passes with nothing in stock in between were not counted and started the count again), the third ended it as blocked with the reason, BLOCKED.json and an event (4 of 16 frames in place, kept); the same request with a higher cap is refused with the way out (another id), and under another id it traced the 12 frames left; later ticks rent nothing; watch.py exits 2; a request with a cap that fits was never counted';
});

// ------------------------------------------------------------------ manifest
addCase('manifest', () => {
  const pc = mkpc('pc_manifest');
  const FULL = { tier: 'custom', samples: 16, noise: 0.05, scale: 100 };       // full size: the frames go into the film's plates folder, which the page reads
  const man = (ep, shot) => JSON.parse(fs.readFileSync(path.join(plates(pc, ep), shot, 'manifest.json'), 'utf8'));
  // (1) a whole film: the last tick runs cycles/manifest.py --complete
  let ep = 't_man1'; synth(pc, ep, { s1: 2, s2: 1 });
  let id = 'mn1'; check(farm('start', put(pc, id, req({ id, ep, quality: FULL })), pc).code === 0, 'start');
  let end = drive(pc, id, finished, { max: 80, sleep: 500 });
  check(end.phase === 'done' && end.frames.in_place === 3 && end.manifest && end.manifest.ran && end.manifest.complete === true && end.manifest.ok === true && end.manifest.have === 3 && end.manifest.frames === 3, 'the last tick wrote the manifests of the whole film: ' + JSON.stringify(end).slice(0, 500));
  check(JSON.stringify(man(ep, 's1').have) === '[1,1]' && man(ep, 's1').request === id && /^[0-9a-f]{64}$/.test(man(ep, 's1').export) && JSON.stringify(man(ep, 's2').have) === '[1]', 'manifest.json of each shot: ' + JSON.stringify(man(ep, 's1')));
  check(JSON.parse(readLog(pc, id, 'DONE.json')).manifest.ok === true && stateOf(pc, id).manifest.ok === true, 'DONE.json and the books say so');
  // (2) some frames of a film: manifests without --complete (which would refuse a partial film), and they say what is there
  ep = 't_man2'; synth(pc, ep, { s1: 3 }); id = 'mn2';
  check(farm('start', put(pc, id, req({ id, ep, quality: FULL, frames: { s1: [0, 1] } })), pc).code === 0, 'start 2');
  end = drive(pc, id, finished, { max: 80, sleep: 500 });
  check(end.phase === 'done' && end.manifest.ran && end.manifest.complete === false && end.manifest.ok === true && end.manifest.have === 2 && end.manifest.frames === 3 && JSON.stringify(man(ep, 's1').have) === '[1,1,0]', 'part of a film: ' + JSON.stringify(end.manifest));
  // (3) a request that finds every frame in place writes them at start
  fs.rmSync(path.join(plates(pc, 't_man1'), 's1', 'manifest.json'));
  const again = farm('start', put(pc, 'mn3', req({ id: 'mn3', ep: 't_man1', quality: FULL })), pc);
  check(again.code === 0 && /already in place/.test(again.j.message) && fs.existsSync(path.join(plates(pc, 't_man1'), 's1', 'manifest.json')) && stateOf(pc, 'mn3').manifest.ok === true, 'a start with nothing to trace writes the manifests too: ' + JSON.stringify(again.j).slice(0, 200));
  // (4) a reduced size is for looking: no manifest, and the books say why
  ep = 't_man4'; synth(pc, ep, { s1: 1 }); id = 'mn4';
  check(farm('start', put(pc, id, req({ id, ep })), pc).code === 0, 'start 4');
  end = drive(pc, id, finished);
  check(end.phase === 'done' && end.manifest.ran === false && /not in the film's plates folder/.test(end.manifest.why) && !fs.existsSync(path.join(plates(pc, ep, STUBT), 's1', 'manifest.json')) && !fs.existsSync(path.join(plates(pc, ep), 's1')), 'a reduced size gets no manifest: ' + JSON.stringify(end.manifest));
  // (5) manifests that cannot be written are said, not swallowed: a shot whose json the farm can trace from and manifest.py cannot read (no f0)
  ep = 't_man5'; const cy5 = synth(pc, ep, { s1: 1 }); id = 'mn5';
  const sj = path.join(cy5, 'shots', 's1.json'), S = JSON.parse(fs.readFileSync(sj, 'utf8')); delete S.f0; fs.writeFileSync(sj, JSON.stringify(S));
  check(farm('start', put(pc, id, req({ id, ep, quality: FULL })), pc).code === 0, 'start 5');
  end = drive(pc, id, finished, { max: 80, sleep: 500 });
  check(end.phase === 'done' && end.frames.in_place === 1 && end.manifest.ran && end.manifest.ok === false && end.manifest.error && end.alerts.some(a => /^manifests not written/.test(a)), 'a manifest that failed is in the tick line and the alerts: ' + JSON.stringify([end.manifest, end.alerts]));
  check(/BLOCK the plates are in place but their manifests could not be written \(cycles\/manifest\.py --complete/.test(readLog(pc, id, 'events.log')) && JSON.parse(readLog(pc, id, 'DONE.json')).manifest.ok === false, 'and an event and DONE.json say so');
  // (6) a project whose file is not called project.json (as proof/ania.project.json), alone in its folder: manifest.py is given that file, not the folder
  const other = path.join(pc, 'other name ñ'); fs.mkdirSync(other, { recursive: true });
  const pfile = path.join(other, 'film.project.json'); fs.writeFileSync(pfile, JSON.stringify({ root: path.relative(other, SERIES).replace(/\\/g, '/'), work: 'work' }));
  ep = 't_man6'; synth(other, ep, { s1: 2 }); id = 'mn6';
  const fo = (cmd, ref, env = {}) => { const r = py([FARM, cmd, ref, ...(env.FILM_PROJECT ? [] : ['--project=' + pfile])], { env: { ...ENV, ...env } }); let j = {}; try { j = JSON.parse((r.stdout || '').trim().split('\n').pop()); } catch (e) { } return { code: r.status, j, err: r.stderr || '' }; };
  check(fo('start', put(other, id, req({ id, ep, quality: FULL }))).code === 0, 'start 6');
  for (let i = 0; i < 80; i++) { const r = fo('tick', id); end = r.j; check(r.code === 0, 'tick 6: ' + JSON.stringify(r.j).slice(0, 200) + r.err.slice(-200)); if (finished(end)) break; sleep(500); }
  const man6 = () => JSON.parse(fs.readFileSync(path.join(other, 'work', ep, 'en', 'plates', 's1', 'manifest.json'), 'utf8'));
  check(end.phase === 'done' && end.manifest.ok === true && end.manifest.have === 2 && JSON.stringify(man6().have) === '[1,1]' && man6().request === id, 'a project file of another name: the manifests are written for that project: ' + JSON.stringify(end.manifest));
  // ... and the same project named by FILM_PROJECT instead of --project
  fs.rmSync(path.join(other, 'work', ep, 'en', 'plates', 's1', 'manifest.json'));
  const st7 = fo('start', put(other, 'mn7', req({ id: 'mn7', ep, quality: FULL })), { FILM_PROJECT: pfile });
  check(st7.code === 0 && /already in place/.test(st7.j.message) && JSON.stringify(man6().have) === '[1,1]' && man6().request === 'mn7', 'the project from FILM_PROJECT: ' + JSON.stringify(st7.j).slice(0, 300) + st7.err.slice(-200));
  return 'a whole film at full size: the last tick ran cycles/manifest.py --complete (3 of 3; each shot\'s manifest.json names the request and the export); part of a film: manifests without --complete ([1,1,0]); every frame already in place: written at start; a reduced size: none, and the books say why; manifests that could not be written: an alert, an event and ok false in DONE.json; a project whose file has another name than project.json (given with --project or FILM_PROJECT) gets its manifests too. The farm writes them; the driver\'s manifest stage runs --complete again and finds them current';
});

// ------------------------------------------------------------------ manifest_window
// Second integration, item 3: a farm trace of part of a film (a window) is complete inside its window, and cycles/manifest.py --window says so
addCase('manifest_window', () => {
  const pc = mkpc('pc_window'), FULL = { tier: 'custom', samples: 16, noise: 0.05, scale: 100 }, ep = 't_win'; synth(pc, ep, { s1: 10 });
  // the film's clock sits in the project's episodes folder above the work folder (cycles/clock.py looks there): no breath, so a film second is the world's
  fs.mkdirSync(path.join(pc, 'episodes', ep, 'en'), { recursive: true });
  fs.writeFileSync(path.join(pc, 'episodes', ep, 'en', 'time.json'), JSON.stringify({ episode: ep, lang: 'en', total: 10 / 30, fps: 30, frames: 10, lines: [] }));
  const id = 'wn1'; check(farm('start', put(pc, id, req({ id, ep, quality: FULL, frames: { s1: [0, 2] } })), pc).code === 0, 'start');
  const end = drive(pc, id, finished, { max: 80, sleep: 500 });
  check(end.phase === 'done' && end.frames.in_place === 3 && end.manifest && end.manifest.complete === false && end.manifest.have === 3 && end.manifest.frames === 10, 'a part of the film is traced and the farm\'s last tick says it is not the whole film: ' + JSON.stringify(end.manifest));
  // the project's episodes folder is the course's; the clock was put where the walk up from the export finds it
  const man = (...a) => { const r = py([path.join(ENGINE, 'cycles', 'manifest.py'), ep, 'en', '--project=' + path.join(pc, 'project.json'), '--out=' + path.join(pc, 'mf'), ...a]); let j = null; try { j = JSON.parse((r.stdout || '').trim().split('\n').pop()); } catch (e) { } return { code: r.status, j, err: r.stderr || '' }; };
  const whole = man('--complete'), inside = man('--window=0,0.1', '--complete'), past = man('--window=0,0.2', '--complete');
  check(whole.code === 1 && /Incomplete or changed export/.test(whole.err), 'without a window the film is not complete (3 of 10): exit ' + whole.code);
  check(inside.code === 0 && inside.j && inside.j.window && inside.j.window.have === 3 && inside.j.window.frames === 3 && JSON.stringify(inside.j.window.world_frames) === '[0,2]', 'complete inside the window 0 to 0.1 s (frames 0 to 2, all three traced): ' + JSON.stringify(inside.j) + inside.err.slice(-200));
  check(past.code === 1 && /inside the window: 3 of 6/.test(past.err) && past.j.window.world_frames[1] === 5, 'a window that runs past the traced frames is incomplete, and says how many are there (3 of 6): exit ' + past.code + ' ' + past.err.slice(-160));
  return 'a farm trace of frames 0 to 2 of 10: manifest.py --complete refuses the whole film and accepts the window 0 to 0.1 s (3 of 3 plates), and refuses 0 to 0.2 s (3 of 6)';
});

// ------------------------------------------------------------------ doctor_farm
addCase('doctor_farm', () => {
  const pc = mkpc('pc_doctor'), DOC = path.join(ENGINE, 'tools', 'doctor.cjs');
  const secret = 'sk-DUMMY-NOT-A-REAL-KEY-98765', keyFile = path.join(pc, 'dummy.key'), sshKey = path.join(pc, 'id_test');
  fs.writeFileSync(keyFile, secret + '\n'); fs.writeFileSync(sshKey, 'PRIVATE ' + secret + '\n'); fs.writeFileSync(sshKey + '.pub', 'ssh-ed25519 AAAA test\n');
  const proj = (name, cfg) => { const d = path.join(pc, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'project.json'), JSON.stringify(cfg)); return path.join(d, 'project.json'); };
  const farmP = proj('farm', { root: '.', pipeline: { trace: 'farm' } }), localP = proj('local', { root: '.', pipeline: { trace: 'local' } });
  const mach = (name, m) => { const f = path.join(pc, name + '.machine.json'); fs.writeFileSync(f, JSON.stringify(m)); return f; };
  const run = (project, machineFile, env = {}) => {
    const jf = path.join(pc, 'doctor.out.json'); fs.rmSync(jf, { force: true });
    const r = spawnSync(process.execPath, [DOC, '--only=farm', ...(project ? ['--project=' + project] : []), '--machine=' + machineFile, '--json=' + jf], { encoding: 'utf8', env: { ...ENV, RUNPOD_API_KEY: '', VAST_API_KEY: '', FARM_SSH_PUBKEY: '', FILM_PROJECT: '', ...env } });
    const lines = (r.stdout || '').trim().split('\n'); let j = null; try { j = JSON.parse(lines[0]); } catch (e) { }
    return { code: r.status, j, lines: lines.length, all: (r.stdout || '') + (r.stderr || '') + (fs.existsSync(jf) ? fs.readFileSync(jf, 'utf8') : ''), file: fs.existsSync(jf) ? JSON.parse(fs.readFileSync(jf, 'utf8')) : null };
  };
  const nowhere = path.join(pc, 'no', 'such', 'program');
  // (1) a project that traces on the farm, on a machine with no ssh and no provider program: not ready, each named
  let r = run(farmP, mach('none', { ssh: nowhere, runpod: nowhere, vastai: [nowhere, '-m', 'x'], ssh_key: path.join(pc, 'no_key'), key_files: { runpod: path.join(pc, 'no.key') } }));
  check(r.code === 1 && r.lines === 1 && r.j && r.j.ok === false && r.j.missing.includes('farm:ssh') && r.j.missing.includes('farm:provider'), 'no ssh and no provider program: ' + r.code + ' ' + JSON.stringify(r.j));
  check(r.j.warnings.some(w => /ssh_key/.test(w)) && r.j.warnings.some(w => /key_files\.runpod/.test(w)), 'a key file that is not there is a warning: ' + JSON.stringify(r.j.warnings));
  // (2) ssh and one provider's program present (a program may be a list): ready; the other provider is a note, not a failure. No key is opened
  r = run(farmP, mach('one', { ssh: process.execPath, runpod: [M.python, '-m', 'runpod'], vastai: nowhere, ssh_key: sshKey, key_files: { runpod: keyFile } }));
  check(r.code === 0 && r.j.ok === true && r.j.missing.length === 0 && r.file.farm.asked === true && r.file.farm.ssh.found && r.file.farm.providers.runpod.found && !r.file.farm.providers.vastai.found, 'ssh and one provider program: ' + r.code + ' ' + JSON.stringify(r.j) + JSON.stringify(r.file && r.file.farm));
  check(r.file.farm.ssh_key.private === true && r.file.farm.ssh_key.public === true && r.file.farm.providers.runpod.key === 'file', 'the keys are reported as there, by their files: ' + JSON.stringify(r.file.farm));
  check(!r.all.includes(secret) && !r.all.includes('AAAA test'), 'the doctor printed a key\'s content');
  // a key in the environment is reported as "environment", never its value
  r = run(farmP, mach('env', { ssh: process.execPath, runpod: process.execPath, vastai: process.execPath }), { VAST_API_KEY: secret });
  check(r.code === 0 && r.file.farm.providers.vastai.key === 'environment' && r.file.farm.providers.runpod.key === 'none' && !r.all.includes(secret), 'a key in the environment: ' + JSON.stringify(r.file.farm.providers));
  // (3) a project that traces locally, and no project at all: the farm is not asked for, and nothing is required
  r = run(localP, mach('none2', { ssh: nowhere, runpod: nowhere, vastai: nowhere }));
  check(r.code === 0 && r.j.ok === true && r.file.farm.asked === false, 'a project that traces locally needs no ssh: ' + r.code + ' ' + JSON.stringify(r.j));
  r = run(null, mach('none3', { ssh: nowhere, runpod: nowhere, vastai: nowhere }));
  check(r.code === 0 && r.j.ok === true && r.file.farm.asked === false && /--project/.test(r.file.farm.note), 'without a project nothing is required, and it says how to ask: ' + JSON.stringify(r.file && r.file.farm));
  // (3b) a project named with --project that cannot be read is not "ready" (the check did not run); found in FILM_PROJECT it is a warning
  r = run(path.join(pc, 'no such', 'project.json'), mach('none4', { ssh: process.execPath, runpod: process.execPath }));
  check(r.code === 1 && r.j.ok === false && r.j.missing.includes('farm:project') && r.file.farm.unreadable === true, 'a project given with --project that cannot be read: ' + r.code + ' ' + JSON.stringify(r.j));
  r = run(null, mach('none5', { ssh: process.execPath, runpod: process.execPath }), { FILM_PROJECT: path.join(pc, 'no such', 'project.json') });
  check(r.code === 0 && r.j.ok === true && r.j.warnings.some(w => /could not read the project/.test(w)), 'a project from FILM_PROJECT that cannot be read is a warning: ' + r.code + ' ' + JSON.stringify(r.j));
  // a project file that starts with a byte order mark (farm/farm.py reads it): the doctor reads it too
  const bomP = path.join(pc, 'bom ñ', 'project.json'); fs.mkdirSync(path.dirname(bomP), { recursive: true }); fs.writeFileSync(bomP, '\uFEFF' + JSON.stringify({ root: '.', pipeline: { trace: 'farm' } }));
  r = run(bomP, mach('none6', { ssh: nowhere, runpod: nowhere, vastai: nowhere }));
  check(r.code === 1 && r.file.farm.asked === true && r.j.missing.includes('farm:ssh') && !r.j.missing.includes('farm:project'), 'a project file with a byte order mark is read: ' + r.code + ' ' + JSON.stringify(r.j));
  // --project without a value is an error, never "no project" (the line would say ok)
  for (const bare of ['--project', '--project=']) { const b = spawnSync(process.execPath, [DOC, '--only=farm', bare, '--machine=' + mach('none7', {})], { encoding: 'utf8', env: { ...ENV, FILM_PROJECT: '' } }); let bj = null; try { bj = JSON.parse((b.stdout || '').trim()); } catch (e) { }
    check(b.status === 1 && bj && bj.ok === false && /--project needs a value/.test(bj.warnings.join(' ')), bare + ' without a value: exit ' + b.status + ' ' + (b.stdout || '').slice(0, 200)); }
  // ssh is one path or name (farm/providers ssh_program): a list is not found, and said
  r = run(farmP, mach('sshlist', { ssh: [process.execPath, '-x'], runpod: process.execPath }));
  check(r.code === 1 && r.j.missing.includes('farm:ssh') && /not a list/.test(r.file.farm.ssh.bad || ''), 'ssh given as a list: ' + r.code + ' ' + JSON.stringify(r.file && r.file.farm.ssh));
  // a farm_max_ceiling the farm would refuse every request for (text, a negative number) is said here first
  r = run(farmP, mach('badmax', { ssh: process.execPath, runpod: process.execPath, farm_max_ceiling: '40' }));
  check(r.code === 1 && r.j.missing.includes('farm:max_ceiling') && r.j.missing.length === 1, 'farm_max_ceiling as text: ' + r.code + ' ' + JSON.stringify(r.j));
  r = run(farmP, mach('okmax', { ssh: process.execPath, runpod: process.execPath, farm_max_ceiling: 40 }));
  check(r.code === 0 && r.file.farm.max_ceiling === 40 && r.file.farm.max_ceiling_bad === false, 'farm_max_ceiling 40: ' + r.code + ' ' + JSON.stringify(r.file && r.file.farm.max_ceiling));
  // (4) machine.example.json documents the farm's keys and the two others, and their values are what the tools already take as "not set"
  const ex = JSON.parse(fs.readFileSync(path.join(ENGINE, 'machine.example.json'), 'utf8'));
  for (const k of ['runpod', 'vastai', 'ssh', 'ssh_key', 'key_files', 'farm_python3', 'farm_max_ceiling', 'locks', 'cycles_device']) check(k in ex && new RegExp('\\b' + k + '\\b').test(ex._farm + ' ' + ex._locks + ' ' + ex._cycles_device), 'machine.example.json does not document ' + k);
  check(ex.runpod === 'runpod' && ex.vastai === 'vastai' && ex.farm_python3 === 'python3' && !ex.ssh && !ex.ssh_key && !ex.locks && !ex.cycles_device && !ex.farm_max_ceiling && JSON.stringify(ex.key_files) === '{}', 'the example\'s values must be the tools\' own defaults: ' + JSON.stringify(ex));
  // (5) the Python tools' machine() has the same defaults per system as tools/lib.cjs
  const sd = py(['-c', 'import sys,json;sys.path.insert(0,sys.argv[1]);import settings;print(json.dumps({p:settings.system_defaults(p) for p in ("win32","linux","darwin")}))', path.join(ENGINE, 'tools')], { cwd: pc });
  const pd = JSON.parse(sd.stdout.trim()), lib = require('../tools/lib.cjs');
  for (const p of ['win32', 'linux', 'darwin']) check(JSON.stringify(pd[p]) === JSON.stringify(lib.systemDefaults(p)), 'tools/settings.py and tools/lib.cjs differ on ' + p + ': ' + JSON.stringify([pd[p], lib.systemDefaults(p)]));
  check(pd.linux.python === 'python3' && pd.darwin.python === 'python3' && pd.win32.python === undefined, 'python3 is the default where there is no "python": ' + JSON.stringify(pd));
  return 'tools/doctor.cjs --only=farm: a project that traces on the farm with no ssh and no provider program is not ready (farm:ssh, farm:provider), with ssh and one provider\'s program it is; key files and a key in the environment are reported as there, their content never printed; a project that traces locally, or none, requires nothing; a project given with --project that cannot be read is not ready (farm:project), one with a byte order mark is read, --project without a value is an error, ssh as a list is not found; machine.example.json documents the 9 keys at the tools\' own defaults; settings.py and lib.cjs give the same defaults for Windows, Linux and macOS';
});

// ------------------------------------------------------------------ proof_itself
addCase('proof_itself', () => {
  const r = spawnSync(process.execPath, [__filename, '--only=no_such_case', '--no-sweep'], { encoding: 'utf8' });
  check(r.status === 1 && /no_such_case/.test(r.stdout), 'this proof must fail when asked for a case it does not have (it would pass on nothing): exit ' + r.status + ' ' + (r.stdout || '').slice(0, 200));
  const u = spawnSync(process.execPath, [__filename, '--colour=1', '--no-sweep'], { encoding: 'utf8' });
  check(u.status === 1, 'an unknown option fails');
  return 'asked for a case it does not have, the proof exits 1; an unknown option exits 1';
});

// ------------------------------------------------------------------ run
fs.mkdirSync(W, { recursive: true });
if (!opt['no-sweep']) sweep('before the run');                 // --no-sweep: the run this proof starts to test itself must not stop its parent's machines
if (!only || !only.length) {
  // a clean slate: every case builds its own folders under proof/work/_farm
  for (const d of fs.existsSync(W) ? fs.readdirSync(W) : []) if (/^(pc_|pc |wd_root|reset_root|poll_root|again_root|task_root|shared_cloud)/.test(d)) fs.rmSync(path.join(W, d), { recursive: true, force: true, maxRetries: 30, retryDelay: 1000 });
}
const unknownCases = (only || []).filter(n => !cases.some(c => c[0] === n));
if (unknownCases.length) { console.log(JSON.stringify({ ok: false, error: 'no such case: ' + unknownCases.join(', '), cases: cases.map(c => c[0]) })); say('FARM PROOF FAILED: no such case ' + unknownCases.join(', ')); process.exit(1); }
let failed = 0, skipped = 0;
for (const [name, fn] of cases) {
  if (only && !only.includes(name)) continue;
  const t0 = Date.now();
  try {
    const msg = fn();
    if (/^skipped/.test(msg)) { skipped++; results[name] = 'SKIPPED: ' + msg; say('SKIP ' + name + ': ' + msg); continue; }
    results[name] = 'pass: ' + msg; say('PASS ' + name + ' (' + Math.round((Date.now() - t0) / 1000) + ' s): ' + msg);
  } catch (e) { failed++; results[name] = 'FAIL: ' + e.message; say('FAIL ' + name + ': ' + e.message); }
}
const left = opt['no-sweep'] ? 0 : sweep('after the run');   // a case that passed deletes its machines; one that failed may not have
if (left && !failed) { failed++; results.leftover_processes = 'FAIL: ' + left + ' process(es) of fake machines were still running after every case passed'; }
const total = Object.keys(results).length, passed = total - failed - skipped, ok = failed === 0 && passed > 0;
console.log(JSON.stringify({ ok, cases: total, passed, failed, skipped, results, ...extra }));
say(ok ? 'FARM PROOF OK: ' + passed + ' cases' + (skipped ? ' (' + skipped + ' skipped, not proved)' : '') : 'FARM PROOF FAILED: ' + failed + ' of ' + total + ' cases' + (passed ? '' : ', none passed'));
process.exit(ok ? 0 : 1);
