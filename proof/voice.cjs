// Proof for tools/voz.mjs.
//   1. Three episodes, both languages, with --dry and the project's own takes as the cache: nothing to record, and every line
//      names the file the series has (the engine's cache keys equal the series' takes.json, and the file is there).
//   2. The trimming, against the series' own files and at no cost: the series kept the untrimmed takes of its Spanish voice
//      (out/heygen_raw). The tool cuts those of one episode again (--raw, --only, --tries=0 so the service is never called,
//      --out under proof/work) and every .mp3 and .words.json must be byte for byte the take the series built its film from.
//      Also: two lines with the same text are one take, made once (the series has such scripts; a second call would be a second spend).
//   3. ONE real take, the only spend: «Esta es una prueba del motor.» with the project's Spanish voice, under proof/work/voice_test.
//      A valid audio file between 1 and 5 seconds, and a second run records nothing.
// Exits 0 only when all of it holds. `--no-spend` skips part 3.
const fs = require('fs'), path = require('path'), { execFileSync, spawnSync } = require('child_process');
const { machine } = require('../tools/lib.cjs'), M = machine();
const ENG = path.resolve(__dirname, '..'), PROJ = path.join(__dirname, 'ania.project.json'), cfg = JSON.parse(fs.readFileSync(PROJ, 'utf8'));
const SERIES = path.resolve(path.dirname(PROJ), cfg.root), VOZ = path.join(ENG, 'tools', 'voz.mjs'), fails = [];
const bad = m => { fails.push(m); console.error('FAIL ' + m); };
const run = (a, o = {}) => { const r = spawnSync(process.execPath, [VOZ, ...a], { encoding: 'utf8', cwd: ENG, ...o }); let j = null; try { j = JSON.parse(r.stdout.trim().split('\n').pop()); } catch (e) { } return { status: r.status, j, err: r.stderr }; };

// Bad options must stop before looking for a project or recording anything.
for (const option of ['--dry-run', '--lang', '--tries=-1', '--only=']) {
  const r = run(['ep_missing', '--dry', option]);
  if (r.status !== 1 || !r.j || !r.j.error) bad('did not reject ' + option);
}

// 1. cache keys against the series
let checked = 0;
for (const ep of ['e02_1.2', 'e13_3.2', 'e21_4.4']) for (const lang of ['en', 'es']) {
  const r = run([ep, `--lang=${lang}`, `--project=${PROJ}`, '--dry']), tag = `${ep} ${lang}`;
  if (!r.j) { bad(`${tag}: no JSON from the tool: ${r.err.slice(0, 200)}`); continue; }
  const dirS = path.join(SERIES, 'episodes', ep, lang), series = JSON.parse(fs.readFileSync(path.join(dirS, 'takes.json'), 'utf8'));
  if (r.j.to_record.length) bad(`${tag}: ${r.j.to_record.length} takes to record, expected 0`);
  const ids = Object.keys(series); if (JSON.stringify(Object.keys(r.j.takes)) !== JSON.stringify(ids)) bad(`${tag}: line ids differ`);
  for (const id of ids) { if (r.j.takes[id] !== series[id]) bad(`${tag} ${id}: key ${r.j.takes[id]} against the series' ${series[id]}`);
    for (const x of ['.mp3', '.words.json']) if (!fs.existsSync(path.join(dirS, 'takes', series[id] + x))) bad(`${tag} ${id}: the series' file ${series[id] + x} is missing`); checked++; }
}
console.error(`cache keys: ${checked} takes compared with the series' takes.json`);

// 2. the trimming against the series: its untrimmed takes, cut again by the tool, must give the series' own files
const RAW = path.join(SERIES, 'out', 'heygen_raw'), TEP = 'e13_3.2', TLANG = 'es', dirT = path.join(SERIES, 'episodes', TEP, TLANG); let trimmed = 0, trimSame = 0;
{ const series = JSON.parse(fs.readFileSync(path.join(dirT, 'takes.json'), 'utf8')), both = (d, h) => fs.existsSync(path.join(d, h + '.mp3')) && fs.existsSync(path.join(d, h + '.words.json'));
  const ids = Object.keys(series).filter(id => both(RAW, series[id])), OUT = path.join(__dirname, 'work', 'voice_raw'); fs.rmSync(OUT, { recursive: true, force: true });
  if (ids.length < 10) bad(`${TEP} ${TLANG}: only ${ids.length} untrimmed takes kept by the series, too few to compare`);
  else { const r = run([TEP, `--lang=${TLANG}`, `--project=${PROJ}`, `--only=${ids.join(',')}`, '--tries=0', `--raw=${RAW}`, `--out=${OUT}`]);
    if (!r.j || r.status !== 0 || r.j.made.length !== ids.length) bad(`trimming run: ${r.j ? 'made ' + r.j.made.length + ' of ' + ids.length + ', failed ' + r.j.failed.length : r.err.slice(-300)}`);
    for (const h of new Set(ids.map(id => series[id]))) for (const x of ['.mp3', '.words.json']) { trimmed++; const f = path.join(OUT, 'takes', h + x);
      if (fs.existsSync(f) && fs.readFileSync(f).equals(fs.readFileSync(path.join(dirT, 'takes', h + x)))) trimSame++; else bad(`trimming: ${h + x} is not the series' file`); } }
  console.error(`trimming: ${trimSame} of ${trimmed} files cut from the series' untrimmed takes are byte for byte the series' takes (${TEP} ${TLANG})`);
  // the same text twice is one take, made once
  const D = path.join(__dirname, 'work', 'voice_dup'), first = JSON.parse(fs.readFileSync(path.join(dirT, 'script.json'), 'utf8')).lines.find(l => ids.includes(l.id));
  if (first) { fs.rmSync(D, { recursive: true, force: true }); fs.mkdirSync(path.join(D, 'episodes', 'ep_dup', TLANG), { recursive: true });
    fs.writeFileSync(path.join(D, 'project.json'), JSON.stringify({ root: '.', work: 'work', voices: cfg.voices }, null, 1));
    fs.writeFileSync(path.join(D, 'episodes', 'ep_dup', TLANG, 'script.json'), JSON.stringify({ lines: [{ id: 'd1', text: first.text }, { id: 'd2', text: first.text }] }, null, 1));
    const r = run(['ep_dup', `--lang=${TLANG}`, `--project=${path.join(D, 'project.json')}`, '--tries=0', `--raw=${RAW}`, `--out=${path.join(D, 'out')}`]);
    if (!r.j || r.status !== 0 || r.j.made.length !== 1 || r.j.takes.d1 !== r.j.takes.d2 || r.j.takes.d1 !== series[first.id]) bad('the same text on two lines: ' + (r.j ? 'made ' + JSON.stringify(r.j.made) + ', takes ' + JSON.stringify(r.j.takes) : r.err.slice(-300)));
    else {
      console.error('the same text on two lines: one take, made once');
      const file = path.join(D, 'out', 'takes', r.j.takes.d1 + '.words.json');
      const saved = fs.readFileSync(file);
      fs.writeFileSync(file, '[{"word":"wrong","start":0,"end":1}]');
      const dry = run(['ep_dup', '--dry', '--lang=' + TLANG, '--project=' + D, '--out=' + path.join(D, 'out')]);
      if (dry.status !== 1 || !/not as they were recorded.*--keep/.test(dry.j?.error || '')) bad('a take edited by hand did not stop the tool: ' + dry.err.slice(-200));
      const again = extra => run(['ep_dup', '--lang=' + TLANG, '--project=' + D, '--out=' + path.join(D, 'out'), '--tries=0', '--raw=' + path.join(D, 'nothing'), ...extra]);
      const keep = again(['--keep']), after = again([]);
      if (keep.status !== 0 || keep.j?.to_record.length || after.status !== 0 || after.j?.to_record.length || !fs.readFileSync(file, 'utf8').includes('wrong')) bad('--keep did not accept the edited take as it is');
      fs.writeFileSync(file, saved);
      again(['--keep']);
      fs.writeFileSync(file, saved.toString().replace(/\n/g, '\r\n'));
      const crlf = again([]);
      if (crlf.status !== 0 || crlf.j?.to_record.length) bad('other line endings in the word times were taken for a change');
      fs.writeFileSync(file, saved);
      console.error('a take edited by hand stops the tool, --keep accepts it, and other line endings are no change: nothing is bought again unasked');
    } } }

// 3. one real take
const W = path.join(__dirname, 'work', 'voice_test'); let spent = false;
if (!process.argv.includes('--no-spend')) {
  fs.mkdirSync(path.join(W, 'episodes', 'ep_test', 'es'), { recursive: true });
  fs.writeFileSync(path.join(W, 'project.json'), JSON.stringify({ root: '.', work: 'work', voices: cfg.voices }, null, 1));
  fs.writeFileSync(path.join(W, 'episodes', 'ep_test', 'es', 'script.json'), JSON.stringify({ lines: [{ id: 't1', text: 'Esta es una prueba del motor.' }] }, null, 1));
  const OUT = path.join(W, 'out'), a = ['ep_test', '--lang=es', `--project=${path.join(W, 'project.json')}`, `--out=${OUT}`, '--tries=2'];
  const first = run(a); spent = !!(first.j && first.j.made && first.j.made.length);
  console.error(first.err.trim().split('\n').slice(-6).join('\n'));
  if (!first.j || first.status !== 0) bad('recording failed: ' + (first.j ? JSON.stringify({ failed: first.j.failed, error: first.j.error }) : first.err.slice(0, 300)));
  else {
    const h = first.j.takes.t1, mp3 = path.join(OUT, 'takes', h + '.mp3'), wj = path.join(OUT, 'takes', h + '.words.json');
    if (!fs.existsSync(mp3) || !fs.existsSync(wj)) bad('the take files are not written');
    else {
      const pr = spawnSync(M.ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_name,sample_rate,channels', '-of', 'json', mp3], { encoding: 'utf8' }), pj = JSON.parse(pr.stdout || '{}'), d = +(pj.format || {}).duration;
      if (!(d >= 1 && d <= 5)) bad('duration ' + d + ' s is not between 1 and 5'); else console.error(`take ${h}: ${d.toFixed(2)} s, ${pj.streams[0].codec_name} ${pj.streams[0].sample_rate} Hz`);
      const dec = spawnSync(M.ffmpeg, ['-v', 'error', '-i', mp3, '-f', 'null', '-'], { encoding: 'utf8' }); if (dec.status !== 0 || dec.stderr.trim()) bad('the audio does not decode cleanly: ' + dec.stderr.slice(0, 200));
      const w = JSON.parse(fs.readFileSync(wj, 'utf8')); if (w.map(x => x.word).join(' ').replace(/[^\p{L} ]/gu, '').toLowerCase() !== 'esta es una prueba del motor') bad('words: ' + JSON.stringify(w.map(x => x.word)));
      if (w[0].start < 0.1 || w[w.length - 1].end > d - 0.1) bad('the take opens or closes on a cut: first word at ' + w[0].start + ', last ends ' + w[w.length - 1].end + ' of ' + d);
      const tk = JSON.parse(fs.readFileSync(path.join(OUT, 'takes.json'), 'utf8')); if (tk.t1 !== h) bad('takes.json does not name the take');
    }
    const second = run(a); if (!second.j || second.status !== 0 || second.j.to_record.length || (second.j.made && second.j.made.length)) bad('a second run records again'); else console.error('second run: nothing recorded');
    const dry = run([...a.filter(x => !x.startsWith('--tries')), '--dry']); if (!dry.j || dry.j.to_record.length) bad('dry after recording still lists takes');
  }
}
const ok = !fails.length;
console.log(`voice proof ${ok ? 'PASS' : 'FAIL'}: ${checked} cache keys equal the series' (3 episodes x 2 languages, 0 to record); ${trimSame} of ${trimmed} files trimmed from the series' untrimmed takes equal its takes; real take ${process.argv.includes('--no-spend') ? 'skipped' : spent ? 'recorded once' : 'not recorded'}${ok ? '' : '; ' + fails.length + ' failures: ' + fails.slice(0, 3).join(' | ')}`);
process.exit(ok ? 0 : 1);
