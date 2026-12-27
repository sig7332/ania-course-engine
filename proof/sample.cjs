// Proof of the whole engine on a NEW project: from the template to a delivered, path-traced film, driven the way a
// builder drives it, with tools/pipeline.cjs alone. Then the same film's trace through the farm's fake provider.
//
//   node proof/sample.cjs [--skip-farm] [--only-farm] [--only-page] [--tier=final]
//   Run it as a job (about 12 minutes, two Blender runs of about 3 minutes each, one at a time):
//     node tools/job.cjs start --name=sample --dir=proof/work/jobs -- node proof/sample.cjs      then ONE job.cjs wait
//   Exit 0 only if every case passes. One summary line of JSON on stdout; each case on stderr; every command and its
//   answer in proof/work/sample.log. It writes only under proof/work (sample, sample_farm, sample_broken).
//
// THE WALK (proof/work/sample), each step one command a builder types:
//    1  tools/new.cjs makes the project from templates/project with the theme "taller"; a second new.cjs into the same
//       folder is refused
//    2  a review brief asked for before any gate ran is refused (rule 3)
//    3  pipeline.cjs status, then run --until=voice: the template ships its one recorded take, so 0 takes are to record.
//       If a take WOULD be recorded the proof stops here and records nothing
//    4  pipeline.cjs next --voice=go (the go-ahead; nothing is left to record): script to the review. The brief command
//       the driver printed is run as printed: accepted now, and it names a model of a cheap tier. No model is started
//    5  a reviewer's answer that does not pass is not taken; one that passes is (the proof writes it: nobody looked.
//       The integrator looked at the sheet and at three delivered frames by eye, see README.md)
//    6  tools/standard.cjs freeze on the pilot, through the project's own file
//    7  next, job.cjs wait for each job the driver hands back, next again, until {"done":true}: export, the TRACE of
//       every frame on this GPU as one job, manifest, capture, recapture, sound, encode, subtitles, check, the full
//       gate, delivery with the uncached read
//    8  the film: it exists, plays for the clock's length, has a sound track that is not silent, every captured frame
//       was drawn over a path-traced plate, the full gate passed, deliverables.json names the film with the sha256 the
//       file has now, the walk printed under 8,000 characters on stdout, one JSON line a call, and the ledger holds
//       only the two briefs (no model was called by anything here)
//    9  status and next once more: nothing is built again (no stage runs, no job starts, no file changes)
//   10  a second tier asked for a film whose plates are all there is refused
//
// THE FARM (proof/work/sample_farm: the same sources, a second work folder, "trace": "farm"):
//   11  the driver goes to the trace and stops with needs: farm and its request file
//   12  farm/farm.py request --from=<that file> --ceiling=5 --providers=fake --machines=1, plan, start; farm/watch.py as
//       a job; one wait. The fake provider rents a folder on this PC and runs the real Blender there, one at a time
//   13  every frame came back with a quality stamp (.q) of the driver's tier; the driver then sees every plate
//   14  a second tier is refused, with every plate there and with three plates taken away; after a reset the film's own
//       tier is taken and the driver asks the farm for exactly the three missing frames
//
// A BROKEN PAGE (proof/work/sample_broken; --only-page runs it alone):
//   15  a film whose script stops with an error before boot() runs, and that does not import devices.js, used to make
//       every tool wait ten minutes and say nothing: tools/shot.cjs now fails in about half a minute with the page's error
//
// THE TIER. The course traced at "final" (64 samples, noise 0.02). The sample is 291 frames; over SMALL (250) frames
// this proof traces at preview tier A (16 samples, full size) and says so in its summary line, to keep the shared GPU
// free. Give --tier=final to trace at the course's settings.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { ENGINE, machine, args } = require('../tools/lib.cjs');

const M = machine();
const { opt } = args();
const OPTIONS = ['skip-farm', 'only-farm', 'only-page', 'tier'];
const WORK = path.join(__dirname, 'work');
const LOG = path.join(WORK, 'sample.log');
const PROJ = 'proof/work/sample';                    // as a builder would type it, from the engine's folder
const FARM = 'proof/work/sample_farm';
const BROKEN = 'proof/work/sample_broken';
const LANG = 'es';
const SMALL = 250;
const STDOUT_MAX = 8000;

const say = text => process.stderr.write(text + '\n');
const results = [];
function step(name, ok, detail) {
  results.push({ name, ok: !!ok });
  say((ok ? '  ok    ' : '  FAIL  ') + name + (detail ? '  (' + String(detail).slice(0, 260) + ')' : ''));
  return !!ok;
}
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback;
  }
};
const abs = (...p) => path.join(ENGINE, ...p);

// One command, as typed from the engine's folder. Its stdout is counted: that is what a model driving the film reads.
const printed = { chars: 0, calls: 0, notOneLine: [] };
function run(cmd, a, o = {}) {
  const r = spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 27, cwd: ENGINE, shell: !!o.shell });
  const out = r.stdout || '';
  fs.appendFileSync(LOG, '\n$ ' + path.basename(String(cmd)) + ' ' + a.join(' ') + '\n-> exit ' + r.status + '\n' + out + String(r.stderr || '').split(/\r?\n/).slice(-12).join('\n') + '\n');
  if (!o.quiet) {
    printed.chars += out.length;
    printed.calls++;
    if (out.trim().split(/\r?\n/).length !== 1) {
      printed.notOneLine.push(path.basename(String(a[0] || cmd)));
    }
  }
  let json = null;
  try {
    json = JSON.parse(out.trim().split(/\r?\n/).pop());
  } catch (e) {
    json = null;
  }
  return { code: r.status, out, err: r.stderr || '', json };
}
const node = (tool, ...a) => run(process.execPath, [tool, ...a]);
const py = (tool, ...a) => run(M.python, ['-I', '-X', 'utf8', tool, ...a]);
// A command a result line carries (needs.brief), run as it is printed.
const asPrinted = line => run(line.replace(/^node /, '"' + process.execPath + '" '), [], { shell: true });

// Removes a folder of this proof: only proof/work/sample, sample_farm or sample_broken, and never through a link.
function clear(rel) {
  const dir = abs(rel);
  if (![abs(PROJ), abs(FARM), abs(BROKEN)].includes(dir)) {
    throw new Error('not a folder of this proof: ' + dir);
  }
  if (fs.existsSync(dir)) {
    if (fs.lstatSync(dir).isSymbolicLink()) {
      throw new Error('a link where a folder of this proof should be: ' + dir);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// next, and one job.cjs wait for each job the driver hands back, until the driver stops for another reason.
function drive(project, ep, first, more = []) {
  const ran = [];
  let waits = 0;
  let r = node('tools/pipeline.cjs', 'next', ep, '--project=' + project, ...first);
  for (let i = 0; i < 40; i++) {
    ran.push(...((r.json || {}).ran || []));
    if (r.code !== 3 || !r.json || !r.json.waiting) {
      break;
    }
    let w = node('tools/job.cjs', 'wait', r.json.waiting.job, '--timeout=540');
    waits++;
    for (let k = 0; k < 3 && w.code === 3; k++) {
      w = node('tools/job.cjs', 'wait', r.json.waiting.job, '--timeout=540');
    }
    r = node('tools/pipeline.cjs', 'next', ep, '--project=' + project, ...more);
  }
  return { r, ran, waits };
}

function walk(tier) {
  say('\nTHE WALK: a new project, script to delivered film, tier ' + tier);
  clear(PROJ);
  let r = node('tools/new.cjs', PROJ, '--name=Sample film', '--lang=' + LANG, '--theme=taller');
  const ep = (r.json || {}).pilot;
  const cfg = readJson(abs(PROJ, 'project.json'), {});
  step('1 new.cjs makes the project from the template, with the theme taller', r.code === 0 && !!ep && cfg.theme === 'taller' && cfg.main_lang === LANG, ep);
  if (!ep) {
    return null;
  }
  r = node('tools/new.cjs', PROJ, '--name=Again');
  step('1 a second new.cjs into the same folder is refused', r.code === 2 && !!(r.json || {}).refused);

  const W = abs(PROJ, 'out', ep, LANG);
  const state = () => readJson(path.join(W, 'state.json'), { stages: {} });
  const takesDir = abs(PROJ, 'episodes', ep, LANG, 'takes');
  const takes = () => fs.readdirSync(takesDir).filter(n => n.endsWith('.mp3')).sort().map(n => n + ':' + sha256(path.join(takesDir, n))).join(' ');
  const takesBefore = takes();
  const clock = readJson(abs(PROJ, 'episodes', ep, LANG, 'time.json'), {});

  fs.writeFileSync(abs(PROJ, 'too_early.md'), 'Look at the sheets.\n');
  r = node('tools/brief.cjs', '--kind=review_still', '--ep=' + ep, '--lang=' + LANG, '--title=Too early', '--task=' + PROJ + '/too_early.md',
    '--images=' + PROJ + '/out/' + ep + '/' + LANG + '/review/sheet_01.jpg', '--project=' + PROJ);
  step('2 a review brief before any gate ran is refused', r.code === 2 && /gate/.test((r.json || {}).refused || ''), ((r.json || {}).refused || r.out).slice(0, 90));

  r = node('tools/pipeline.cjs', 'status', ep, '--project=' + PROJ);
  step('3 status: the film stands at its first stage', r.code === 0 && r.json.at === 'script' && r.json.done === 0, r.out.trim().slice(0, 100));
  r = node('tools/pipeline.cjs', 'run', ep, '--until=voice', '--project=' + PROJ);
  const orderNeeds = (r.json || {}).needs || {};
  step('3 the order of the story stops the film before the voice: a review_script, and the voice stage has not run', r.code === 0 && orderNeeds.kind === 'review_script' && !state().stages.voice, JSON.stringify(orderNeeds).slice(0, 120));
  const ob = asPrinted(orderNeeds.brief || '');
  step('3 the order\'s brief command runs as printed', ob.code === 0 && (ob.json || {}).kind === 'review_script', (ob.json || {}).model);
  fs.writeFileSync(abs(PROJ, 'order_yes.md'), 'pass: nothing blocks (written by proof/sample.cjs: this proves the step, not the film)\n');
  r = node('tools/pipeline.cjs', 'approve', ep, '--stage=order', '--by=proof/sample.cjs', '--report=' + PROJ + '/order_yes.md', '--project=' + PROJ);
  step('3 the order is approved', r.code === 0 && r.json.approved === 'order');
  r = node('tools/pipeline.cjs', 'run', ep, '--until=voice', '--project=' + PROJ);
  const voice = state().stages.voice || {};
  const nothingToRecord = r.code === 0 && !(r.json || {}).needs && voice.state === 'done' && voice.out && voice.out.recorded === 0 && voice.out.takes >= 1;
  step('3 the voice stage finds every take there: nothing is to be recorded', nothingToRecord, voice.note || r.out.trim().slice(0, 200));
  if (!nothingToRecord) {
    say('  STOPPED: a take would be recorded. Nothing was recorded; the proof ends here.');
    return null;
  }

  r = node('tools/pipeline.cjs', 'next', ep, '--project=' + PROJ, '--voice=go', '--tier=' + tier);
  const needs = (r.json || {}).needs || {};
  step('4 next, with the voice go-ahead, runs to the review and stops for a reviewer', r.code === 0 && needs.kind === 'review_still' && needs.sheets >= 1
    && ['clock', 'build', 'gate_draft', 'fingerprint'].every(s => r.json.ran.includes(s)), JSON.stringify((r.json || {}).ran || r.json));
  if (needs.kind !== 'review_still') {
    return null;
  }
  const b = asPrinted(needs.brief);
  const brief = b.json || {};
  const policy = readJson(abs('agents', 'policy.json'), { tiers: {} });
  const cheap = [policy.tiers.standard, policy.tiers.small].filter(Boolean);
  step('4 the brief command runs as printed: accepted after the gate, and it names a cheap model', b.code === 0 && brief.kind === 'review_still' && fs.existsSync(brief.brief || '')
    && cheap.includes(brief.model) && brief.images >= 1, 'model ' + brief.model + ', ' + brief.chars + ' characters, ' + brief.images + ' sheet');

  fs.writeFileSync(abs(PROJ, 'review_no.md'), 'fail\n- bench 0:06.3: the label MOTOR points at the weight (blocks)\n');
  r = node('tools/pipeline.cjs', 'approve', ep, '--by=proof/sample.cjs', '--report=' + PROJ + '/review_no.md', '--project=' + PROJ);
  step('5 a reviewer\'s answer that does not pass is not taken', r.code !== 0 && (state().stages.review || {}).state !== 'done', r.out.trim().slice(0, 120));
  fs.writeFileSync(abs(PROJ, 'review_yes.md'), 'pass: nothing blocks (written by proof/sample.cjs: this proves the step, not the film)\n');
  r = node('tools/pipeline.cjs', 'approve', ep, '--by=proof/sample.cjs', '--report=' + PROJ + '/review_yes.md', '--project=' + PROJ);
  step('5 a reviewer\'s pass is recorded', r.code === 0 && r.json.approved === 'review');

  r = node('tools/standard.cjs', 'freeze', '--pilot=' + ep, '--by=proof/sample.cjs', '--project=' + PROJ);
  step('6 the standard is frozen on the pilot, through the project\'s own file', r.code === 0 && r.json.frozen === true && fs.existsSync(abs(PROJ, 'standard.lock')), r.out.trim().slice(0, 120));

  const t0 = Date.now();
  const d = drive(PROJ, ep, ['--voice=go']);
  r = d.r;
  const S = state();
  const order = ['export', 'trace', 'manifest', 'capture', 'recapture', 'sound', 'encode', 'subtitles', 'check', 'gate_full', 'deliver'];
  step('7 next and one wait a job, to the end: export, trace, capture, sound, encode, subtitles, check, full gate, deliver', r.code === 0 && r.json.done === true
    && order.every(s => d.ran.includes(s)) && order.every(s => (S.stages[s] || {}).state === 'done'), d.waits + ' jobs waited for, ' + Math.round((Date.now() - t0) / 1000) + ' s; '
    + JSON.stringify(r.json && (r.json.failed || r.json.refused || r.json.needs || d.ran)).slice(0, 200));
  if (!(r.json && r.json.done)) {
    return null;
  }

  // ---- the film
  const to = abs(PROJ, 'out', 'deliver', LANG);
  const D = (readJson(abs(PROJ, 'out', 'deliverables.json'), { films: {} }).films[ep + '/' + LANG] || {}).files || {};
  const name = Object.keys(D).find(k => /\.mp4$/.test(k) && !/_chat/.test(k));
  const film = name ? path.join(to, name) : '';
  step('8 the film is in the deliver folder', !!name && fs.existsSync(film), name);
  if (!name || !fs.existsSync(film)) {
    return null;
  }
  const probe = run(M.ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,nb_frames', '-of', 'json', film], { quiet: true });
  const info = JSON.parse(probe.out || '{}');
  const seconds = Number((info.format || {}).duration);
  const video = (info.streams || []).find(s => s.codec_type === 'video');
  const audio = (info.streams || []).find(s => s.codec_type === 'audio');
  step('8 it plays for the clock\'s length', Math.abs(seconds - clock.total) < 0.12 && !!video && Number(video.nb_frames) === clock.frames, seconds + ' s, ' + (video || {}).nb_frames + ' frames; the clock says '
    + clock.total + ' s, ' + clock.frames + ' frames');
  const vol = run(M.ffmpeg, ['-hide_banner', '-nostats', '-i', film, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { quiet: true });
  const mean = Number((/mean_volume: (-?[\d.]+) dB/.exec(vol.err) || [])[1]);
  step('8 it has a sound track, and the track is not silent', !!audio && Number.isFinite(mean) && mean > -50, 'mean volume ' + mean + ' dB');
  const stamps = Object.values(readJson(path.join(W, 'frames', 'frames.json'), {}));
  const jpgs = fs.readdirSync(path.join(W, 'frames')).filter(n => /^f_\d+\.jpg$/.test(n)).length;
  const plates = fs.readdirSync(path.join(W, 'plates')).reduce((n, shot) => n + fs.readdirSync(path.join(W, 'plates', shot)).filter(f => f.endsWith('.exr')).length, 0);
  step('8 every frame of the film was drawn over a path-traced plate', stamps.length === clock.frames && stamps.every(x => x === 'p') && jpgs === clock.frames && plates === clock.frames
    && S.stages.capture.out.raster === 0 && S.trace.tier === tier, stamps.length + ' frames, ' + stamps.filter(x => x === 'p').length + ' over plates, ' + plates + ' plates, tier ' + (S.trace || {}).tier + ' at '
    + (S.trace || {}).samples + ' samples');
  const full = readJson(path.join(W, 'gate.full.json'), {});
  step('8 the full gate passed, on the finished files', full.pass === true && !full.window && S.stages.gate_full.state === 'done' && Object.keys(full.files || {}).length >= 1, 'gate.full.json, ' + Object.keys(full.files || {}).length + ' files');
  const rec = D[name] || {};
  step('8 deliverables.json names the film with the sha256 the delivered file has, read past the cache', !!rec.delivered && rec.delivered.sha256 === sha256(film) && rec.sha256 === rec.delivered.sha256
    && !/CACHED/i.test(rec.delivered.read), (rec.delivered || {}).read);
  step('8 the voice: nothing was recorded, the template\'s take is untouched', takes() === takesBefore && state().stages.voice.out.recorded === 0);
  step('8 the whole walk printed under ' + STDOUT_MAX + ' characters on stdout, one line a call', printed.chars < STDOUT_MAX && printed.notOneLine.length === 0, printed.chars + ' characters in ' + printed.calls
    + ' calls' + (printed.notOneLine.length ? '; not one line: ' + printed.notOneLine.join(' ') : ''));
  const ledger = fs.existsSync(abs(PROJ, 'out', 'ledger.jsonl')) ? fs.readFileSync(abs(PROJ, 'out', 'ledger.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
  step('8 no model was called: the ledger holds the briefs this proof wrote (the script\'s and the picture\'s), and nothing here starts a model', ledger.length === 2 && ledger[0].kind === 'review_script' && ledger[1].kind === 'review_still' && ledger[1].id === brief.id, ledger.length + ' line');

  // ---- once more
  const jobsDir = abs(PROJ, 'out', 'jobs');
  const snap = () => [fs.readdirSync(jobsDir).length, fs.statSync(film).mtimeMs, fs.statSync(path.join(W, 'frames', 'f_00100.jpg')).mtimeMs, fs.statSync(path.join(W, 'plates', 'bench', 'f_00010.exr')).mtimeMs,
    fs.statSync(path.join(W, 'stage', name)).mtimeMs].join(' ');
  const before = snap();
  const st = node('tools/pipeline.cjs', 'status', ep, '--project=' + PROJ);
  r = node('tools/pipeline.cjs', 'next', ep, '--project=' + PROJ);
  step('9 a second run builds nothing: no stage runs, no job starts, no file changes', st.code === 0 && st.json.at === 'done' && r.code === 0 && r.json.done === true && r.json.ran.length === 0 && snap() === before,
    JSON.stringify(r.json && r.json.ran));

  const other = tier === 'final' ? 'A' : 'final';
  r = node('tools/pipeline.cjs', 'next', ep, '--project=' + PROJ, '--tier=' + other);
  step('10 another tier for a film whose plates are all there is refused', r.code === 2 && /two qualities/.test((r.json || {}).refused || ''), ((r.json || {}).refused || r.out).slice(0, 110));
  r = node('tools/pipeline.cjs', 'next', ep, '--project=' + PROJ, '--tier=' + tier);
  step('10 the film\'s own tier again: nothing is traced, nothing is captured', r.code === 0 && r.json.done === true && !r.json.ran.includes('capture') && snap() === before, JSON.stringify(r.json && r.json.ran));
  return { ep, film, seconds, frames: clock.frames, name, stdout: printed.chars, calls: printed.calls };
}

function farm(tier) {
  say('\nTHE FARM: the same film, a second work folder, traced by the fake provider at tier ' + tier);
  const src = readJson(abs(PROJ, 'project.json'));
  if (!src || !fs.existsSync(abs(PROJ, 'standard.lock'))) {
    step('11 the sample project of the walk is there, with its standard frozen', false, 'run the walk first');
    return;
  }
  clear(FARM);
  fs.mkdirSync(abs(FARM), { recursive: true });
  const ep = src.pilot;
  // the same sources (root), another work folder; "given": this project writes nothing among the first one's sources
  const cfg = { ...src, _: 'The sample project of proof/sample.cjs once more: the same sources, built into this folder, its plates traced by the farm.', root: '../sample', work: 'out',
    scripts: { ...src.scripts, base: '../sample/' + src.scripts.base }, pipeline: { trace: 'farm', tier, sources: 'given' } };
  fs.writeFileSync(abs(FARM, 'project.json'), JSON.stringify(cfg, null, 1));
  const W = abs(FARM, 'out', ep, LANG);
  const state = () => readJson(path.join(W, 'state.json'), { stages: {} });

  let r = node('tools/pipeline.cjs', 'next', ep, '--project=' + FARM);
  if (r.json && r.json.needs && r.json.needs.kind === 'review_still') {
    asPrinted(r.json.needs.brief);
    fs.writeFileSync(abs(FARM, 'review_yes.md'), 'pass: nothing blocks (written by proof/sample.cjs: this proves the step, not the film)\n');
    node('tools/pipeline.cjs', 'approve', ep, '--by=proof/sample.cjs', '--report=' + FARM + '/review_yes.md', '--project=' + FARM);
    r = drive(FARM, ep, []).r;
  }
  const needs = (r.json || {}).needs || {};
  const request = needs.request ? path.resolve(ENGINE, needs.request) : '';
  const asked = readJson(request, {});
  step('11 the driver stops at the trace with needs: farm, and its request names the tier', r.code === 0 && needs.what === 'farm' && asked.tier === tier && asked.frames > 0 && asked.have === 0,
    JSON.stringify(r.json && (r.json.needs || r.json.failed || r.json.refused)).slice(0, 200));
  if (needs.what !== 'farm') {
    return;
  }

  r = py('farm/farm.py', 'request', '--from=' + needs.request, '--ceiling=5', '--providers=fake', '--machines=1', '--project=' + FARM);
  const file = (r.json || {}).request_file;
  step('12 farm.py request --from the driver\'s file writes a request', r.code === 0 && !!file && fs.existsSync(file), r.out.trim().slice(0, 160));
  if (!file) {
    return;
  }
  // the fake provider's own options (farm/README.md, "First try"): the real Blender, no waiting between its made-up steps
  const req = readJson(file);
  req.fake = { stub: false, fast: true, retry_wait: 0 };
  fs.writeFileSync(file, JSON.stringify(req, null, 1));
  const plan = py('farm/farm.py', 'plan', file, '--project=' + FARM);
  const q = (plan.json || {}).quality || {};
  step('12 plan: every frame is to trace, at the driver\'s samples, noise and size', plan.code === 0 && plan.json.frames.to_trace === asked.frames && q.samples === asked.samples && q.noise === asked.noise && q.scale === asked.scale,
    JSON.stringify(plan.json && (plan.json.refused || { frames: plan.json.frames, quality: q })).slice(0, 220));
  const start = py('farm/farm.py', 'start', file, '--project=' + FARM);
  const id = (start.json || {}).request;
  step('12 start: one fake machine is rented', start.code === 0 && !!id && start.json.rented === 1, start.out.trim().slice(0, 200));
  if (!id) {
    return;
  }
  const job = node('tools/job.cjs', 'start', '--name=farm', '--project=' + FARM, '--', M.python, '-I', '-X', 'utf8', abs('farm', 'watch.py'), id, '--every=5', '--project=' + abs(FARM));
  let w = { code: 1 };
  if (job.json && job.json.dir) {
    w = node('tools/job.cjs', 'wait', job.json.dir, '--timeout=540');
    for (let k = 0; k < 3 && w.code === 3; k++) {
      w = node('tools/job.cjs', 'wait', job.json.dir, '--timeout=540');
    }
  }
  const status = py('farm/farm.py', 'status', id, '--project=' + FARM);
  const fr = (status.json || {}).frames || {};
  step('12 watch.py as a job carries the request to its end: every frame in place, none refused', w.code === 0 && status.code === 0 && status.json.phase === 'done' && fr.in_place === asked.frames
    && !status.json.blocked && !status.json.problem, JSON.stringify(status.json && { phase: status.json.phase, frames: fr, spent: status.json.spent, refused: status.json.refused }).slice(0, 240));
  if (w.code !== 0) {
    py('farm/farm.py', 'stop', id, '--project=' + FARM);       // nothing of this proof is left running
    return;
  }

  let stamped = 0;
  let frames = 0;
  const odd = [];
  const platesDir = path.join(W, 'plates');
  for (const shot of fs.readdirSync(platesDir).filter(n => !n.startsWith('_') && fs.statSync(path.join(platesDir, n)).isDirectory())) {
    for (const f of fs.readdirSync(path.join(platesDir, shot)).filter(n => n.endsWith('.exr'))) {
      frames++;
      const stampOf = readJson(path.join(platesDir, shot, f.replace(/\.exr$/, '.q')), {});
      if (stampOf.tier === tier && stampOf.samples === asked.samples && stampOf.noise === asked.noise && stampOf.scale === asked.scale && fs.existsSync(path.join(platesDir, shot, f.replace(/\.exr$/, '.h')))) {
        stamped++;
      } else if (odd.length < 3) {
        odd.push(shot + '/' + f + ' ' + JSON.stringify(stampOf).slice(0, 80));
      }
    }
  }
  step('13 every frame came back stamped with the driver\'s tier', frames === asked.frames && stamped === frames, stamped + ' of ' + frames + ' frames stamped tier ' + tier + ', ' + asked.samples + ' samples' + (odd.length ? '; ' + odd.join(' | ') : ''));
  r = node('tools/pipeline.cjs', 'run', ep, '--until=manifest', '--project=' + FARM);
  const tr = state().stages.trace || {};
  step('13 the driver sees every plate and goes on', r.code === 0 && tr.state === 'done' && tr.out.have === asked.frames && (state().stages.manifest || {}).state === 'done', tr.note);

  const other = tier === 'final' ? 'A' : 'final';
  r = node('tools/pipeline.cjs', 'run', ep, '--until=manifest', '--project=' + FARM, '--tier=' + other);
  step('14 a second tier, with every plate there: refused', r.code === 2 && /two qualities/.test((r.json || {}).refused || ''), ((r.json || {}).refused || r.out).slice(0, 100));
  const aside = path.join(W, 'plates_aside');
  fs.mkdirSync(aside, { recursive: true });
  const shot = fs.readdirSync(platesDir).filter(n => !n.startsWith('_')).sort()[0];
  const moved = fs.readdirSync(path.join(platesDir, shot)).filter(n => /^f_0000[012]\./.test(n));
  for (const n of moved) {
    fs.renameSync(path.join(platesDir, shot, n), path.join(aside, n));
  }
  r = node('tools/pipeline.cjs', 'run', ep, '--until=trace', '--project=' + FARM, '--tier=' + other);
  step('14 a second tier for the three plates that are missing: refused, the film is not mixed', r.code === 2 && /two qualities/.test((r.json || {}).refused || '') && !fs.existsSync(path.join(platesDir, shot, 'f_00000.exr')),
    ((r.json || {}).refused || r.out).slice(0, 100));
  // (a stage that is done is not looked at again while its inputs are the same: the plates were taken away behind the
  // driver's back, so it is told with reset, as a builder would after losing plates)
  node('tools/pipeline.cjs', 'reset', ep, '--from=trace', '--project=' + FARM);
  r = node('tools/pipeline.cjs', 'run', ep, '--until=trace', '--project=' + FARM, '--tier=' + tier);
  const again = readJson(request, {});
  step('14 the film\'s own tier for them is taken: the driver asks the farm for exactly three frames', r.code === 0 && ((r.json || {}).needs || {}).what === 'farm' && again.tier === tier && again.frames - again.have === 3,
    JSON.stringify((r.json || {}).needs || r.json).slice(0, 160));
  for (const n of moved) {
    fs.renameSync(path.join(aside, n), path.join(platesDir, shot, n));
  }
  r = node('tools/pipeline.cjs', 'run', ep, '--until=manifest', '--project=' + FARM, '--tier=' + tier);
  step('14 the plates put back: the driver sees them all again', r.code === 0 && (state().stages.trace || {}).state === 'done' && state().stages.trace.out.have === asked.frames, (state().stages.trace || {}).note);
}

function broken() {
  say('\nA BROKEN PAGE: the wait ends with the page\'s own error');
  clear(BROKEN);
  const r0 = node('tools/new.cjs', BROKEN, '--name=Broken on purpose', '--lang=' + LANG);
  const ep = (r0.json || {}).pilot;
  if (!ep) {
    step('15 a project to break', false, r0.out.trim().slice(0, 120));
    return;
  }
  fs.writeFileSync(abs(BROKEN, 'episodes', ep, 'episode.js'), '// a film whose script stops before boot() runs (proof/sample.cjs)\nthrow new Error(\'broken on purpose\');\n');
  const t0 = Date.now();
  const r = node('tools/shot.cjs', ep, '1', '--lang=' + LANG, '--plates=0', '--project=' + BROKEN);
  const secs = (Date.now() - t0) / 1000;
  step('15 a film whose script throws before boot fails in under a minute, with the page\'s error, on one line', r.code === 1 && /broken on purpose/.test((r.json || {}).error || '') && secs < 60,
    Math.round(secs) + ' s: ' + ((r.json || {}).error || r.out).slice(0, 110));
  clear(BROKEN);
}

function main() {
  for (const k of Object.keys(opt)) {
    if (!OPTIONS.includes(k)) {
      throw new Error('no such option: --' + k + ' (options: --skip-farm, --only-farm, --only-page, --tier=final|A)');
    }
  }
  fs.mkdirSync(WORK, { recursive: true });
  fs.writeFileSync(LOG, 'proof/sample.cjs ' + new Date().toISOString() + '\n');
  const frames = (readJson(abs('templates', 'project', 'episodes', 'e01_demo', 'es', 'time.json'), {}).frames) || 0;
  const tier = typeof opt.tier === 'string' ? opt.tier : frames > SMALL ? 'A' : 'final';
  const t0 = Date.now();
  let made = null;
  if (!opt['only-farm'] && !opt['only-page']) {
    made = walk(tier);
  }
  if (!opt['only-farm']) {
    broken();
  }
  if (!opt['skip-farm'] && !opt['only-page'] && (made || opt['only-farm'])) {
    farm(tier);
  }
  const failed = results.filter(x => !x.ok).map(x => x.name);
  const summary = { pass: failed.length === 0 && results.length > 0, cases: results.length, failed, tier,
    tier_note: tier === 'A' ? 'the template film is ' + frames + ' frames, over ' + SMALL + ': traced at preview tier A (16 samples, full size), not at the course\'s final tier' : 'traced at tier ' + tier,
    film: made ? path.relative(ENGINE, made.film).split(path.sep).join('/') : null, seconds: made ? made.seconds : null, frames: made ? made.frames : null,
    walk_stdout_chars: made ? made.stdout : null, walk_calls: made ? made.calls : null, farm: opt['skip-farm'] || opt['only-page'] ? 'skipped' : 'run', took_s: Math.round((Date.now() - t0) / 1000), log: 'proof/work/sample.log' };
  process.stdout.write(JSON.stringify(summary) + '\n');
  process.exitCode = summary.pass ? 0 : 1;
}

try {
  main();
} catch (e) {
  say(String(e && e.stack || e));
  process.stdout.write(JSON.stringify({ pass: false, error: String(e && e.message || e) }) + '\n');
  process.exitCode = 1;
}
