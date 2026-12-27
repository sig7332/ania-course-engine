// Voice takes of an episode, with text to speech (HeyGen). Port of the series' voz.mjs.
//   node tools/voz.mjs <ep> [--lang=<language, default: main_lang of the project>] [--project=..] [--out=<folder>] [--dry] [--only=id,id] [--list]
//
// Reads <episodes>/<ep>/<lang>/script.json (its `lines`), and the project's `voices` (project.json:
//   "voices": {"<lang>": {"id": "<voice id>", "lang": "<language hint or null>", "speed": 1.0}}; owner's rule: speed 1.0).
// A take is stored by the hash of what was read (voice id, speed, spoken text): sha1 of "id|speed|text", first 12 hex digits,
//   <takes>/<hash>.mp3 and <hash>.words.json  ([{word,start,end}] in seconds, on the trimmed file)
// so cutting the script differently only makes the takes whose text is new. The same text with the same voice and speed gives
// the same file, so a take found by its hash is the take the series made. It also writes <folder>/takes.json ({line id: hash}),
// which tools/tiempo.py reads. The layout is the series' own:
//   default      <episodes>/<ep>/<lang>/takes/        and  <episodes>/<ep>/<lang>/takes.json
//   --out=<dir>  <dir>/takes/                         and  <dir>/takes.json      (what would be written into the project's sources
//                goes there instead; takes already in the project's own folder are still found and used as the cache)
//
//   --dry     list what would be recorded, record nothing, write nothing.
//   --keep    accept takes whose files were changed by hand since they were recorded (see below); records nothing for them.
//   --only    record again these line ids even if they are cached.
//   --list    print the takes still to make as JSON (for recording through another route) and stop; makes nothing.
//   --raw=<dir>  takes made some other way (HeyGen's MCP server): <dir>/<hash>.mp3 and <hash>.words.json are used in place of the
//             call to the text to speech command. Default: project.json "heygen_raw", else <work>/heygen_raw.
//   --trim=sound|words   how the ends of a take are cut. sound (default, the series' and the welcome film's): by the sound itself,
//             and silence is added where the file starts or ends on sound. words (for takes already placed by hand): by HeyGen's word times only,
//             no padding added, 44.1 kHz, quality 2. They differ because HeyGen's word times can start after the sound does.
//   --pad=0.15   seconds of air kept around the first and last word.   --tries=3   calls per take before giving up
//             (--tries=0 never calls the service: only takes found under --raw are made).
//
// A take edited by hand after it was recorded (a corrected word time), or cut short while being replaced, STOPS the tool: a take
// that was paid for is never bought again without being asked. --keep accepts the files as they are, --only=<id> records again.
//
// The command that reaches the service comes from machine.json:
//   "heygen_tts"      path of heygen-tts.mjs (HyperFrames' media-use audio script), run with node. It signs in by itself (an
//                     API key in the environment or HyperFrames' saved login); this tool never reads or passes a key.
//   "heygen_refresh"  command that renews that login when a call is refused. Not given: `npx hyperframes auth refresh`, the
//                     series' own, so the retry after an expired login is never lost; "" turns it off.
// Without "heygen_tts" the tool looks where the series did: %APPDATA%/npm/node_modules/hyperframes/... (and says so on stderr).
// Credit pool: HeyGen's own web plan pays for takes made through its MCP server (--raw); the HyperFrames CLI route is the
// other pool and refused voices on a Free plan (16 Dec 2026).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
const { args, project, machine, mainLang } = createRequire(import.meta.url)('./lib.cjs');
const { pos, opt } = args(), say = m => process.stderr.write(m + '\n');
const fail = error => { console.log(JSON.stringify({ error })); process.exit(1); };
const flags = ['dry', 'list', 'keep'], values = ['lang', 'project', 'work', 'out', 'only', 'raw', 'trim', 'pad', 'tries'];
for (const [k, v] of Object.entries(opt)) {
  if (flags.includes(k) ? v !== true : !values.includes(k) || v === true || !v.trim()) fail('unknown option or invalid value: --' + k);
}
if (process.argv.slice(2).filter(a => a.startsWith('--')).length !== Object.keys(opt).length) fail('duplicate option');
if (!pos.length || pos.length > 3 || pos.some(a => !a.trim() || a.startsWith('-')) || (opt.lang && pos[1]) || (opt.only && pos[2])) fail('usage: voz.mjs <ep> [lang] [--only=id,id] [--dry]');
const PAD = opt.pad !== undefined ? +opt.pad : 0.15, TRIES = opt.tries !== undefined ? +opt.tries : 3, TRIM = opt.trim || 'sound';
if (!['sound', 'words'].includes(TRIM)) fail('--trim is sound or words');
if (!Number.isFinite(PAD) || PAD < 0 || !Number.isSafeInteger(TRIES) || TRIES < 0) fail('invalid --pad or --tries');
const P = project(opt), ep = pos[0], lang = opt.lang || pos[1] || mainLang(P), only = opt.only || pos[2] ? (opt.only || pos[2]).split(',') : [];
const M = machine(), FFMPEG = M.ffmpeg, FFPROBE = M.ffprobe;
const BASE = path.join(P.ep(ep), lang), S = JSON.parse(fs.readFileSync(path.join(BASE, 'script.json'), 'utf8'));
for (const id of only) if (!id || !S.lines.some(l => l.id === id)) fail('unknown take: ' + id);
// the voice: the project's, for this language. The script file may carry its own (the series' did): if it differs, the project wins
const V = (P.cfg.voices || {})[lang] || (S.voice_id ? { id: S.voice_id, lang: S.voice_lang || null, speed: S.speed } : null);
if (!V || !V.id) { say(`project.json gives no voice for language ${lang} (key "voices")`); process.exit(2); }
if (S.voice_id && (S.voice_id !== V.id || (S.speed !== undefined && String(S.speed) !== String(V.speed)))) say(`note: script.json names another voice or speed than project.json; project.json is used`);
const SPEED = V.speed === undefined ? 1.0 : V.speed;
const PLAN_F = path.join(P.ep(ep), 'plan.json'), PLAN = fs.existsSync(PLAN_F) ? JSON.parse(fs.readFileSync(PLAN_F, 'utf8')) : {}, SAY = (PLAN[lang] || {}).say || {};
// the spellings the voice reads better; the captions keep the script's own
const spoken = t => { for (const [a, b] of Object.entries(SAY)) t = t.split(a).join(b); return t; };
const hashOf = text => crypto.createHash('sha1').update([V.id, SPEED, text].join('|')).digest('hex').slice(0, 12);
const OUT = opt.out && opt.out !== true ? path.resolve(String(opt.out)) : BASE, dir = path.join(OUT, 'takes'), own = path.join(BASE, 'takes');
const RAW = opt.raw && opt.raw !== true ? path.resolve(String(opt.raw)) : P.cfg.heygen_raw ? path.resolve(path.dirname(P.file || P.root), P.cfg.heygen_raw.replace(/\{work\}/g, P.work)) : path.join(P.work, 'heygen_raw');
// a take is found where the project keeps its own or where --out put it; both files must be there (a half-written take is not one)
const digest = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
// Keep the receipts with the raw takes, outside the film's source hash. Old films have no receipts.
// the words by what they say, so a checkout that changes line endings changes nothing
const wordsDigest = f => crypto.createHash('sha256').update(JSON.stringify(JSON.parse(fs.readFileSync(f, 'utf8')))).digest('hex');
const changed = new Set();
const receipt = (d, h) => path.join(d, '..', 'takes_raw', h + '.complete.json');
const held = f => fail('a take is being written by another run, or one was cut short: ' + f + ' (if no other run is going, delete that file)');
const have = h => [dir, own].find(d => {
  const mp3 = path.join(d, h + '.mp3'), wj = path.join(d, h + '.words.json'), mark = receipt(d, h);
  if (fs.existsSync(path.join(d, h + '.lock'))) held(path.join(d, h + '.lock'));
  if (!fs.existsSync(mp3) || !fs.existsSync(wj) || !fs.statSync(mp3).size) return false;
  try {
    const words = JSON.parse(fs.readFileSync(wj, 'utf8'));
    if (!Array.isArray(words) || !words.length) return false;
    if (!fs.existsSync(mark)) return true;
    const saved = JSON.parse(fs.readFileSync(mark, 'utf8'));
    const same = saved && saved.mp3 === digest(mp3) && (saved.words === wordsDigest(wj) || saved.words === digest(wj));
    if (!same && opt.keep && !opt.dry && !opt.list) fs.writeFileSync(mark, JSON.stringify({ mp3: digest(mp3), words: wordsDigest(wj) }));
    else if (!same) changed.add(h);
    return true;                                       // both files are whole: never bought again unasked
  } catch (e) { if (e instanceof SyntaxError) return false; throw e; }
});
function publish(h, mp3, wj) {
  const lock = path.join(dir, h + '.lock'), mark = receipt(dir, h), next = wj + '.complete';
  fs.writeFileSync(next, JSON.stringify({ mp3: digest(mp3), words: wordsDigest(wj) }));
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); }
  catch (e) { if (e.code === 'EEXIST') held(lock); throw e; }
  try {
    // Invalidate a legacy pair before replacing either file. Only the last rename commits both.
    fs.writeFileSync(mark, '{}');
    fs.renameSync(mp3, path.join(dir, h + '.mp3'));
    fs.renameSync(wj, path.join(dir, h + '.words.json'));
    fs.renameSync(next, mark);
  } finally { fs.unlinkSync(lock); }
}
const ext = h => fs.existsSync(path.join(RAW, h + '.mp3')) && fs.existsSync(path.join(RAW, h + '.words.json'));
const lines = S.lines.map(l => { const t = spoken(l.text); return { id: l.id, text: t, hash: hashOf(t) }; });
const index = Object.fromEntries(lines.map(l => [l.id, l.hash]));
// two lines with the same spoken text share one take (the series has such scripts): it is recorded once, as in the series, where
// the second line found the file the first had just made. --only records its ids again whatever is there.
const seen = new Set(), todo = lines.filter(l => { const need = !(have(l.hash) || seen.has(l.hash)) || only.includes(l.id); if (need) seen.add(l.hash); return need; });
const edited = lines.filter(l => changed.has(l.hash) && !lines.some(o => o.hash === l.hash && only.includes(o.id))).map(l => l.id);
if (edited.length && !opt.keep) fail('these takes are not as they were recorded (edited by hand, or cut short while being replaced): ' + edited.join(',') + '. Listen, then --keep to accept the files as they are, or --only=' + edited.join(',') + ' to record them again (that is paid)');
const summary = (extra = {}) => ({ ep, lang, voice_id: V.id, speed: SPEED, lines: lines.length, found: lines.length - todo.length, to_record: todo.map(l => ({ id: l.id, hash: l.hash, text: l.text, via: ext(l.hash) ? 'raw' : 'tts' })), takes: index, ...extra });
if (opt.list) { console.log(JSON.stringify({ voice_id: V.id, speed: SPEED, out: RAW, takes: todo.filter(l => !ext(l.hash)) }, null, 1)); process.exit(0); }
if (opt.dry) { say(`${ep} ${lang}: ${todo.length} of ${lines.length} takes to record (dry run, nothing written)`); console.log(JSON.stringify(summary({ dry: true }))); process.exit(0); }
if (!todo.length) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'takes.json'), JSON.stringify(index, null, 1)); say(`${ep} ${lang}: all ${lines.length} takes found, nothing recorded`); console.log(JSON.stringify(summary({ made: [], failed: [] }))); process.exit(0); }

// the text to speech command, from the machine (see the head of this file)
const appdata = process.env.APPDATA, guess = appdata ? path.join(appdata, 'npm/node_modules/hyperframes/dist/skills/media-use/audio/scripts/heygen-tts.mjs') : '';
const TTS = M.heygen_tts || guess, REFRESH = M.heygen_refresh !== undefined ? M.heygen_refresh : 'npx hyperframes auth refresh';
if (!M.heygen_tts) say('machine.json has no "heygen_tts"; looking where the series did: ' + guess);
const needCall = todo.some(l => !ext(l.hash));
if (needCall && (!TTS || !fs.existsSync(TTS))) { say('the text to speech script is not at ' + TTS + ' (set "heygen_tts" in machine.json)'); console.log(JSON.stringify(summary({ made: [], failed: todo.map(l => l.id), error: 'no heygen_tts' }))); process.exit(1); }
const dur = f => +execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim();
fs.mkdirSync(dir, { recursive: true });
const staging = path.join(OUT, 'takes_raw'); fs.mkdirSync(staging, { recursive: true });
const tmp = fs.mkdtempSync(path.join(staging, 'film-voz-')), made = [], failed = [];
for (const l of todo) { const h = l.hash, mp3 = path.join(tmp, h + '.trim.mp3'), wj = path.join(tmp, h + '.words.json'), raw = path.join(tmp, h + '.mp3'), rawW = raw + '.words.json';
  let ok = false;
  if (ext(h)) { fs.copyFileSync(path.join(RAW, h + '.mp3'), raw); fs.copyFileSync(path.join(RAW, h + '.words.json'), rawW); ok = true; }
  for (let k = 0; k < TRIES && !ok; k++) {
    try { execFileSync(process.execPath, [TTS, l.text, '-o', raw, '--voice', V.id, ...(V.lang ? ['--lang', V.lang] : []), '--words', rawW, '--speed', String(SPEED)], { stdio: ['ignore', 'ignore', 'inherit'] }); ok = fs.existsSync(raw) && fs.existsSync(rawW); }
    catch (e) { say(`${l.id}: call failed (${String(e.message).split('\n')[0]})`); if (k < TRIES - 1 && REFRESH) { say('renewing the session and trying again'); try { execFileSync(REFRESH, { stdio: 'ignore', shell: true }); } catch (e2) { } } } }
  if (!ok) { say(`${l.id}: NOT MADE`); failed.push(l.id); continue; }
  const words = JSON.parse(fs.readFileSync(rawW, 'utf8'));
  // no words back means the service returned nothing to cut by: do not store an empty take under a hash that would then count as made
  if (!words.length) { say(`${l.id}: the service returned no words, NOT MADE`); failed.push(l.id); continue; }
  const d0 = dur(raw); let a;
  if (TRIM === 'sound') {
    // trim by the sound itself: HeyGen's word times can start after the sound does (it began mid-consonant), and where the file
    // starts or ends on sound, silence is added so the take never opens or closes on a cut
    const pcm = execFileSync(FFMPEG, ['-v', 'error', '-i', raw, '-f', 's16le', '-ac', '1', '-ar', '48000', '-'], { maxBuffer: 1 << 28 }), sm = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
    let i0 = 0, i1 = sm.length - 1; while (i0 < sm.length && Math.abs(sm[i0]) < 200) i0++; while (i1 > 0 && Math.abs(sm[i1]) < 200) i1--;
    const on = Math.min(words[0].start, i0 / 48000), off = Math.max(words[words.length - 1].end, i1 / 48000);
    const lead = Math.max(0, PAD - on), trail = Math.max(0, off + PAD - d0), a0 = Math.max(0, on - PAD), b = Math.min(d0, off + PAD); a = a0 - lead;
    execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', raw, '-af', `atrim=${a0.toFixed(3)}:${b.toFixed(3)},asetpts=PTS-STARTPTS,adelay=${Math.round(lead * 1000)}:all=1,apad=pad_dur=${trail.toFixed(3)}`, '-ar', '48000', '-ac', '1', '-codec:a', 'libmp3lame', '-q:a', '1', mp3]);
  } else {
    a = Math.max(0, words[0].start - PAD); const b = Math.min(d0, words[words.length - 1].end + PAD);
    execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', raw, '-ss', a.toFixed(3), '-to', b.toFixed(3), '-ar', '44100', '-ac', '1', '-codec:a', 'libmp3lame', '-q:a', '2', mp3]);
  }
  const out = words.map(w => ({ word: w.text, start: +(w.start - a).toFixed(3), end: +(w.end - a).toFixed(3) })); fs.writeFileSync(wj, JSON.stringify(out, null, 1));
  const seconds = dur(mp3);
  if (!(seconds > 0 && Number.isFinite(seconds)) || !out.every(w => typeof w.word === 'string' && Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start)) {
    const aside = path.join(staging, h + '.invalid.mp3');      // what was paid for is kept to be looked at
    fs.copyFileSync(raw, aside); fs.copyFileSync(rawW, aside + '.words.json');
    say(l.id + ': invalid take, NOT MADE (what the service sent: ' + aside + ')'); failed.push(l.id); continue;
  }
  publish(h, mp3, wj);
  const gap = Math.max(0, ...out.slice(1).map((w, i) => w.start - out[i].end)); made.push(l.id);
  say(`${l.id} ${h}: ${seconds.toFixed(2)} s, ${out.length} words, longest gap ${gap.toFixed(2)} s`); }
fs.writeFileSync(path.join(OUT, 'takes.json'), JSON.stringify(index, null, 1)); fs.rmSync(tmp, { recursive: true, force: true });
say(`takes ${lines.length}: made ${made.length}, failed ${failed.length}`);
console.log(JSON.stringify(summary({ made, failed }))); process.exit(failed.length ? 1 : 0);
