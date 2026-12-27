// Proof of the sending copy's size (tools/encode.py): the small file for messaging follows the film's length and is never
// larger than the film file beside it.
//
//   node proof/rules/encode_test.cjs             exits 0 only if every case passes (under a minute: two films of three seconds are encoded)
//   node proof/rules/encode_test.cjs --plan-only  only the sizes the tool would aim at (a few seconds, nothing is encoded)
//
// The fault it guards: the copy aimed at 29 MiB whatever the film's length, so a film of nine seconds came out with a
// 29.4 MB "small" copy beside a 1.9 MB film file.
//
// What is proved
//   the plan (encode.py --size-plan, which reads the clock and writes nothing):
//     a short film's copy aims at 6.25 MB for each minute, not at the ceiling; a long film's at the ceiling, with the very
//       bitrate the old formula gave; a film file smaller than both sets the target; --chat-mib and --chat-mb-per-min move
//       it; --no-chat plans no copy
//     every film of the delivered course (58, read where they are through proof/ania.project.json) keeps the bitrate it
//       was delivered with, to the kilobit: its copy is still bound by the ceiling
//   the encode: a film of three seconds (a moving gradient under grain, which an encoder given 29 MiB makes megabytes
//     of) is encoded whole; its copy is smaller than its film file and near the size its length gives, and the result line
//     says what set it. And a film of three seconds of noise, which no encoder makes small: where the copy would still
//     come out larger than the film file, the film file itself is delivered as the copy
//
// Everything is written under proof/work/_encode_test (emptied first). The course is only read: its work folder and its
// deliver folder are sent to the test's own folder.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ENGINE = path.resolve(__dirname, '..', '..');
const lib = require(path.join(ENGINE, 'tools', 'lib.cjs'));
const M = lib.machine();
const ENCODE = path.join(ENGINE, 'tools', 'encode.py');
const BASE = path.join(ENGINE, 'proof', 'work', '_encode_test');
const ROOT = path.join(BASE, 'short film');
const ANIA = path.join(ENGINE, 'proof', 'ania.project.json');
const PLAN_ONLY = process.argv.includes('--plan-only');
const MIB = 1048576;

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) {
    passed += 1;
    console.log('ok    ' + name);
    return;
  }
  failures.push(name);
  console.log('FAIL  ' + name + (detail === undefined ? '' : '\n        ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 900)));
}

const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

// encode.py as a caller runs it: its one line of JSON.
function encode(args, timeoutMs = 60000) {
  const r = spawnSync(M.python, ['-I', '-X', 'utf8', ENCODE, ...args], { cwd: ENGINE, encoding: 'utf8', maxBuffer: 1 << 26, timeout: timeoutMs });
  const lines = String(r.stdout || '').split(/\r?\n/).filter(l => l.trim() && !l.startsWith('@progress'));
  let json = null;
  try {
    json = JSON.parse(lines[lines.length - 1]);
  } catch (e) {
    json = null;
  }
  return { code: r.status, json, lines, err: String(r.stderr || '').slice(-600) };
}

// The bitrate the copy had before this change, whatever the film's length: 29 MiB less 72 kbit/s for sound and container.
const oldKbps = (seconds, mib = 29) => Math.trunc(mib * 8 * 1024 * 1024 / 1000 / seconds - 72);

// A film: its clock and its plan. `seconds` is all the tool needs for a plan.
function film(ep, seconds) {
  const words = ['One', 'two', 'three.'].map((w, i) => ({ w, s: 0.2 + i * 0.3, e: 0.45 + i * 0.3 }));
  write(path.join(ROOT, 'episodes', ep, 'episode.js'), '// a stand-in: the encoder never reads the page\n');
  write(path.join(ROOT, 'episodes', ep, 'plan.json'), JSON.stringify({ head: 0.2, tail: 0.5 }));
  write(path.join(ROOT, 'episodes', ep, 'en', 'time.json'), JSON.stringify({
    episode: ep, lang: 'en', head: 0.2, total: seconds, fps: 30, frames: Math.round(seconds * 30),
    lines: [{ id: 's01a', part: 's01', start: 0.2, end: 1.1, text: 'One two three.', words }],
  }));
}

function build() {
  fs.rmSync(BASE, { recursive: true, force: true });
  write(path.join(ROOT, 'project.json'), JSON.stringify({ _: 'A film of three seconds, for encode_test.cjs', work: 'out', pilot: 'e01_short' }));
  write(path.join(ROOT, 'tiny master.project.json'), JSON.stringify({ work: 'out', pilot: 'e01_short', finish: { mb: 0.2 } }));
  film('e01_short', 3);
  film('e02_long', 540);
  film('e03_edge', 300);
}

function planCases() {
  console.log('\n--- the sizes the tool would aim at (--size-plan)');
  const project = '--project=' + path.join(ROOT, 'project.json');
  const before = fs.existsSync(path.join(ROOT, 'out')) ? fs.readdirSync(path.join(ROOT, 'out'), { recursive: true }).filter(n => /\.(mp4|srt|wav)$/.test(n)) : [];
  const everything = () => fs.readdirSync(BASE, { recursive: true }).map(String).sort().join('\n');
  const allBefore = everything();

  let r = encode(['e01_short', 'en', project, '--size-plan']);
  let c = (r.json || {}).chat || {};
  const follow = 6.25e6 * 3 / 60;
  check('a film of 3 s: one line, exit 0; the film file aims at 12.5 MB a minute (0.625 MB)', r.code === 0 && r.lines.length === 1 && r.json && r.json.seconds === 3 && r.json.master.mb === 0.625 && r.json.master.video_kbps === Math.trunc(0.625 * 8000 / 3 - 200), r.json || r.err);
  check('  its copy follows its length: 6.25 MB a minute, 0.3125 MB, "by": "length", not the 29 MiB ceiling', c.by === 'length' && Math.abs(c.mib * MIB - follow) < 600 && c.video_kbps === Math.trunc(follow * 8 / 1000 / 3 - 72), c);
  check('  the old target for the same film was 29 MiB at ' + oldKbps(3) + ' kbit/s: the new one is ' + c.video_kbps, c.video_kbps < oldKbps(3) / 50 && c.mib < 29 / 50, c);
  check('  and the copy\'s target is under the film file\'s', c.mib * MIB < r.json.master.mb * 1e6, [c.mib, r.json.master.mb]);

  r = encode(['e02_long', 'en', project, '--size-plan']);
  c = (r.json || {}).chat || {};
  check('a film of 9 minutes: its copy is bound by the ceiling (29 MiB), with the very bitrate the old formula gave (' + oldKbps(540) + ' kbit/s)', r.code === 0 && c.by === 'chat_mib' && c.mib === 29 && c.video_kbps === oldKbps(540), c);
  r = encode(['e03_edge', 'en', project, '--size-plan']);
  c = (r.json || {}).chat || {};
  check('a film of 5 minutes: still the ceiling (6.25 MB a minute would give 31.25 MB)', c.by === 'chat_mib' && c.video_kbps === oldKbps(300), c);
  r = encode(['e03_edge', '--lang=en', project, '--size-plan', '--chat-aac-kbps=128']);
  check('the copy budgets the configured audio bitrate', r.code === 0 && r.json.chat.video_kbps === oldKbps(300) - 64, r.json || r.err);
  r = encode(['e03_edge', 'en', project, '--size-plan', '--chat-mb-per-min=3']);
  c = (r.json || {}).chat || {};
  check('--chat-mb-per-min=3 on the same film: its length sets the size now (15 MB)', c.by === 'length' && Math.abs(c.mib * MIB - 15e6) < 600, c);
  r = encode(['e01_short', 'en', project, '--size-plan', '--chat-mib=0.1']);
  c = (r.json || {}).chat || {};
  check('--chat-mib=0.1 on the short film: the ceiling is the least again, and the bitrate is the formula\'s', c.by === 'chat_mib' && c.mib === 0.1 && c.video_kbps === oldKbps(3, 0.1), c);
  r = encode(['e01_short', 'en', '--project=' + path.join(ROOT, 'tiny master.project.json'), '--size-plan']);
  c = (r.json || {}).chat || {};
  check('a project whose film file is smaller still (finish.mb 0.2): the copy never aims over the film file ("by": "master")', r.json && r.json.master.mb === 0.2 && c.by === 'master' && Math.abs(c.mib * MIB - 0.2e6) < 600, r.json || r.err);
  r = encode(['e01_short', 'en', project, '--size-plan', '--no-chat']);
  check('--no-chat: no copy is planned', r.code === 0 && r.json && r.json.chat === null, r.json || r.err);
  r = encode(['e01_short', 'en', project, '--size-plan', '--from=1', '--len=1']);
  c = (r.json || {}).chat || {};
  check('a stretch of one second (--from, --len): both sizes follow the stretch, not the film', r.json && r.json.seconds === 1 && Math.abs(r.json.master.mb - 12.5 / 60) < 0.001 && c.by === 'length' && Math.abs(c.mib * MIB - 6.25e6 / 60) < 600, r.json || r.err);
  const after = fs.existsSync(path.join(ROOT, 'out')) ? fs.readdirSync(path.join(ROOT, 'out'), { recursive: true }).filter(n => /\.(mp4|srt|wav)$/.test(n)) : [];
  check('a plan writes no film, no subtitles and no sound', before.length === 0 && after.length === 0, after);
  check('  and nothing else: not a file and not a folder (the work and deliver folders are made only by a run that encodes)', everything() === allBefore, everything().split('\n').filter(n => !allBefore.split('\n').includes(n)).slice(0, 5));
}

// Every film of the delivered course: its copy must keep the bitrate it was delivered with.
function courseCases() {
  console.log('\n--- the delivered course keeps its sizes');
  const P = lib.project({ project: ANIA });
  const films = [];
  for (const ep of fs.readdirSync(P.episodes).sort()) {
    for (const lang of ['en', 'es']) {
      const time = path.join(P.ep(ep), lang, 'time.json');
      if (fs.existsSync(time) && fs.existsSync(path.join(P.ep(ep), 'plan.json'))) {
        films.push({ ep, lang, total: lib.readJSON(time).total });
      }
    }
  }
  const work = path.join(BASE, 'ania work');
  const moved = [];
  for (const f of films) {
    const r = encode([f.ep, f.lang, '--project=' + ANIA, '--work=' + work, '--out=' + path.join(BASE, 'ania deliver'), '--size-plan']);
    const c = (r.json || {}).chat || {};
    if (r.code !== 0 || c.by !== 'chat_mib' || c.video_kbps !== oldKbps(f.total) || r.json.master.video_kbps !== Math.trunc(12.5 * f.total / 60 * 8000 / f.total - 200)) {
      moved.push(f.ep + ' ' + f.lang + ' (' + f.total + ' s): ' + JSON.stringify(r.json || r.err).slice(0, 160));
    }
  }
  const shortest = films.reduce((a, b) => (a.total < b.total ? a : b), films[0] || { total: 0 });
  check('all ' + films.length + ' films of the course (the shortest ' + shortest.total + ' s): the copy is bound by the 29 MiB ceiling and has the bitrate the old formula gave, and the film file its own', films.length >= 50 && moved.length === 0, moved.slice(0, 5));
  check('nothing was written in the course, and a plan makes no folder at all: neither the work folder nor the deliver folder the test named', !fs.existsSync(path.join(P.root, 'deliver')) && !fs.existsSync(work) && !fs.existsSync(path.join(BASE, 'ania deliver')));
}

// Frames for a film: `kind` "soft" is a slow gradient under a light grain (a picture an encoder can make small or large,
// as it is told), "noise" is noise alone (the dearest picture there is: no encoder makes it small).
function makeFilm(ep, kind) {
  const out = path.join(ROOT, 'out', ep, 'en');
  const py = path.join(BASE, 'make_frames.py');
  write(py, [
    'import os, sys',
    'import numpy as np',
    'from PIL import Image',
    'out, n, kind = sys.argv[1], int(sys.argv[2]), sys.argv[3]',
    'os.makedirs(out, exist_ok=True)',
    'rng = np.random.default_rng(11)',
    'y, x = np.mgrid[0:270, 0:480]',
    'for i in range(n):',
    '    if kind == "noise":',
    '        a = rng.integers(0, 256, (270, 480, 3), dtype=np.uint8)',
    '        im = Image.fromarray(a, "RGB").resize((1920, 1080), Image.NEAREST)',
    '    else:',
    '        g = 90 + 60 * np.sin((x + 3 * i) / 70.0) * np.cos((y - 2 * i) / 50.0)',
    '        a = np.clip(g[..., None] + rng.normal(0, 9, (270, 480, 3)), 0, 255).astype(np.uint8)',
    '        im = Image.fromarray(a, "RGB").resize((1920, 1080), Image.BILINEAR)',
    '    im.save(os.path.join(out, "f_%05d.jpg" % i), quality=92)',
    'print("frames", n)',
  ].join('\n') + '\n');
  const r = spawnSync(M.python, ['-I', '-X', 'utf8', py, path.join(out, 'frames'), '90', kind], { encoding: 'utf8' });
  // the voice (a tone) and the effects (silence), three seconds each
  const tone = spawnSync(M.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=3:sample_rate=48000', '-af', 'volume=0.3', '-ac', '2', path.join(out, 'voz.wav')], { encoding: 'utf8' });
  const quiet = spawnSync(M.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '3', path.join(out, 'sfx.wav')], { encoding: 'utf8' });
  check('setup, ' + ep + ': 90 frames (' + kind + ') at 1920 x 1080, a voice track and an effects track', r.status === 0 && tone.status === 0 && quiet.status === 0, String(r.stderr) + String(tone.stderr) + String(quiet.stderr));
  return out;
}

// One film encoded whole: { j: the result line, master, chat: bytes of the two files, dir: the deliver folder }.
function encoded(ep, name) {
  const r = encode([ep, 'en', '--project=' + path.join(ROOT, 'project.json')], 540000);
  const j = r.json || {};
  const size = file => {
    const f = (j.files || []).find(x => path.basename(x.file) === file);
    return f ? f.bytes : null;
  };
  const dir = path.join(ROOT, 'out', 'deliver', 'en');
  const master = size(name + '.mp4');
  const chat = size(name + '_chat.mp4');
  check(ep + ' is encoded: exit 0, one line, the film file and its copy are there', r.code === 0 && r.lines.length === 1 && master > 0 && chat > 0 && fs.statSync(path.join(dir, name + '_chat.mp4')).size === chat, r.json || r.err);
  return { j, master, chat, dir };
}

function encodeCase() {
  console.log('\n--- two films of three seconds, encoded');
  // a picture an encoder can make small: the copy comes out at the size its length gives
  let out = makeFilm('e01_short', 'soft');
  let e = encoded('e01_short', '01_short');
  check('the copy (' + e.chat + ' bytes) is smaller than the film file (' + e.master + ' bytes)', e.chat !== null && e.master !== null && e.chat < e.master, [e.chat, e.master]);
  check('  and is near the size its length gives (312,500 bytes), a hundredth of the old 29 MiB', e.chat !== null && e.chat < 2 * 312500 && e.chat < 29 * MIB / 40, e.chat);
  check('the result line says what set the copy\'s size: "chat": {"by": "length"}, its target, its bitrate and its bytes', e.j.chat && e.j.chat.by === 'length' && Math.abs(e.j.chat.mib * MIB - 312500) < 600 && e.j.chat.video_kbps === 761 && e.j.chat.bytes === e.chat && e.j.chat.copy_of_master === false, e.j.chat);
  check('no temporary file is left beside the films', !fs.readdirSync(e.dir).some(n => /\.tmp$/.test(n)) && !fs.readdirSync(out).some(n => /^encode_/.test(n)), fs.readdirSync(out));

  // A cut with colour only inside it. The old whole-folder sample missed frames 12 through 20.
  const tint = spawnSync(M.python, ['-I', '-c', [
    'from PIL import Image',
    'import os, sys',
    'for i in range(90):',
    '    im = Image.new("RGB", (480, 270), "red" if 12 <= i < 21 else "grey")',
    '    im.save(os.path.join(sys.argv[1], "f_%05d.jpg" % i))',
  ].join('\n'), path.join(out, 'frames')], { encoding: 'utf8' });
  const cut = encode(['e01_short', 'en', '--project=' + ROOT, '--from=0.4', '--len=0.3', '--no-chat', '--name=cut']);
  check('colour in the cut warns even when the rest of the film is grey', tint.status === 0 && cut.code === 0 && /frames have colour/.test(cut.err), cut.err);

  // a picture no encoder makes small: whatever the copy's target, the copy that is delivered is not the larger file
  film('e04_noise', 3);
  out = makeFilm('e04_noise', 'noise');
  e = encoded('e04_noise', '04_noise');
  check('noise: the copy (' + e.chat + ' bytes) is not larger than the film file (' + e.master + ' bytes)', e.chat !== null && e.master !== null && e.chat <= e.master, [e.chat, e.master]);
  const sameFile = e.chat === e.master && fs.readFileSync(path.join(e.dir, '04_noise_chat.mp4')).equals(fs.readFileSync(path.join(e.dir, '04_noise.mp4')));
  check('  where the encoder could not get under the film file, the film file itself is the copy, and the line says so ("copy_of_master")', e.j.chat && (e.j.chat.copy_of_master ? sameFile : e.chat < e.master), e.j.chat);
  check('  no temporary file is left there either', !fs.readdirSync(e.dir).some(n => /\.tmp$/.test(n)) && !fs.readdirSync(out).some(n => /^encode_/.test(n)), fs.readdirSync(e.dir));
}

// Item 6 of the second integration: which AAC coder is the default. proof/rules/aac_coder.py encodes a voice with ffmpeg's default
// coder, with "twoloop" named and with "fast", decodes it again and measures it against the WAV. The default is chosen by these numbers
// (tools/encode.py, the head): same loudness, nearer in the spectrum (rms, log-spectral distance, the band above 10 kHz), and
// at the sending copy's 64 kbit/s fast loses the top. Fast wins on the waveform and in the mean, which is said and not decided by.
function aacCase() {
  console.log('\n--- the AAC coder: the default, measured against the alternative (voice only, stereo, from the WAV)');
  const helper = path.join(ENGINE, 'proof', 'rules', 'aac_coder.py');
  const take = path.join(ENGINE, 'templates', 'project', 'episodes', 'e01_demo', 'es', 'takes', '8a090b673c81.mp3');
  const pilot = path.resolve(ENGINE, '..', 'explicador_ania', 'work', 'piloto_s06', 'e01_metodo', 'es', 'voz.wav');
  const measure = (src, more = []) => {
    const r = spawnSync(M.python, ['-I', '-X', 'utf8', helper, M.ffmpeg, src, ...more], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 300000 });
    try {
      return JSON.parse(String(r.stdout).trim().split('\n').pop());
    } catch (e) {
      return { error: String(r.stderr).slice(-400) };
    }
  };
  const judge = (label, j) => {
    const at = (kbps, coder) => (j.runs || []).find(x => x.kbps === kbps && x.coder === coder) || {};
    const d192 = at(192, 'default'), f192 = at(192, 'fast'), d64 = at(64, 'default'), f64 = at(64, 'fast'), t192 = at(192, 'twoloop');
    check(label + ': measured (6 encodes, aligned to the sample), and naming "twoloop" is the default coder, byte for byte', !j.error && (j.runs || []).length === 6 && t192.bytes === d192.bytes && t192.spec_rms_db === d192.spec_rms_db && Math.abs(d192.lag) < 3000, j.error || j);
    check('  192 kbit/s: both keep the loudness of the sound they were given (within 0.15 LU)', Math.abs(d192.dLU) <= 0.15 && Math.abs(f192.dLU) <= 0.15, [d192.dLU, f192.dLU]);
    check('  192 kbit/s: the default is nearer in the spectrum: rms ' + d192.spec_rms_db + ' dB against fast ' + f192.spec_rms_db + ', above 10 kHz ' + d192.hf_db + ' against ' + f192.hf_db, d192.spec_rms_db < f192.spec_rms_db && d192.hf_db > f192.hf_db, [d192, f192]);
    check('  64 kbit/s (the sending copy): the default keeps more of the top (' + d64.hf_db + ' dB against ' + f64.hf_db + ') and is nearer in rms (' + d64.spec_rms_db + ' against ' + f64.spec_rms_db + ')', d64.hf_db > f64.hf_db && d64.spec_rms_db < f64.spec_rms_db, [d64, f64]);
    return j;
  };
  judge('the template\'s recorded voice (2 s)', measure(take));
  if (fs.existsSync(pilot)) {
    const j = judge('the pilot voice of explicador_ania (15.8 s, read where it is)', measure(pilot, ['--from=156', '--len=15.8']));
    const d = (j.runs || []).find(x => x.kbps === 192 && x.coder === 'default') || {};
    check('  and the figures the tool\'s head quotes: rms 2.17 dB, log-spectral distance 4.67, above 10 kHz 0.16 dB low', d.spec_rms_db === 2.169 && d.lsd === 4.672 && d.hf_db === -0.162, d);
  } else {
    console.log('skip  the explicador pilot voice is not beside the engine: its figures are not reproduced');
  }
  const src = fs.readFileSync(ENCODE, 'utf8');
  check('the tool\'s default is still ffmpeg\'s own coder (aac_coder defaults to nothing, so no -aac_coder is passed), and "fast" is an option only', /CODER = get\('aac_coder', ''\)/.test(src) && /\(\['-aac_coder', CODER\] if CODER else \[\]\)/.test(src));
}

build();
planCases();
courseCases();
if (!PLAN_ONLY) {
  encodeCase();
  aacCase();
}
for (const own of [ENCODE, __filename]) {
  check('no long dash in ' + path.basename(own), !/[\u2013\u2014]/.test(fs.readFileSync(own, 'utf8')));
}
console.log('\n' + passed + ' passed, ' + failures.length + ' failed' + (PLAN_ONLY ? ' (nothing was encoded: --plan-only)' : ''));
if (failures.length) {
  console.log('FAILED:\n  ' + failures.join('\n  '));
}
process.exit(failures.length ? 1 : 0);
