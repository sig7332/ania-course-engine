// A film's sound effects, made from the cues its page gives.
//   node tools/sonido.cjs <ep> [--project=..] [--lang=<language, default: the project's main_lang>] [--out=<folder>] [--nobuild]
//   -> <work>/<ep>/<lang>/sfx.json (the cue list, the pauses, the texts used, the shots) and sfx.wav     (--out sends both elsewhere)
//   stdout: one line of JSON {ep, lang, cues, seconds, sounds, peak, json, wav}; the human summary goes to stderr.
// The page lists its cues through window.__sfx() as [[seconds, instrument, {gain, pan, f, dur, n, every}], ...] with times taken
// from the voice (at, line) or from a shot's start. tools/sonido.py synthesises every instrument: no samples, no music.
// The page is opened at pr=1 with the plates off: only the cue list is wanted, so no picture is drawn at full cost.
// Python and the browser come from the machine (machine.json), the film's page and folders from the project.
const { project, machine, bundle, serve, chrome, open, args, mainLang } = require('./lib.cjs'), path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
(async () => { const { pos, opt } = args(), ep = pos[0]; if (!ep) throw new Error('usage: node tools/sonido.cjs <ep> [--project=..] [--lang=<language>] [--out=<folder>]');
  const P = project(opt), lang = opt.lang || pos[1] || mainLang(P), M = machine(), out = opt.out ? path.resolve(opt.out) : P.out(ep, lang); fs.mkdirSync(out, { recursive: true }); const own = opt.nobuild ? {} : { lang };      // this language's own bundle, unless the caller built the film's (as shot.cjs)
  if (!opt.nobuild) await bundle(P, ep, own);
  const srv = await serve(P, ep, 0, own), br = await chrome({ steady: !P.legacy.length }); let S;
  // The series waits up to 10 minutes for a film's page to be ready. tools/lib.cjs open() hands that limit to Playwright in the wrong place, so
  // its own 30 s would apply: the page is given the 10 minutes here, and loading the address keeps the 30 s it had.
  const patient = { newPage: async o => { const pg = await br.newPage(o); pg.setDefaultTimeout(600000); pg.setDefaultNavigationTimeout(30000); return pg; } };
  try { const p = await open(patient, srv.address().port, { pr: 1, lang, plates: 0 });
    S = await p.evaluate(() => window.__sfx()); S.text_used = await p.evaluate(() => window.__textUsed()); S.shots = await p.evaluate(() => window.__shots); } finally { await br.close(); srv.close(); }
  const json = path.join(out, 'sfx.json'), wav = path.join(out, 'sfx.wav'); fs.writeFileSync(json, JSON.stringify(S));
  // the identity of the sound comes from the film's theme (its "sound" group); it goes beside the cue list, not into it, so sfx.json stays the page's cues and nothing else
  const look = path.join(out, 'sfx.theme.json'); fs.writeFileSync(look, JSON.stringify(P.theme(ep).sound || {}));
  const r = JSON.parse(execFileSync(M.python, ['-I', '-X', 'utf8', path.join(__dirname, 'sonido.py'), json, wav, '--theme=' + look], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).trim().split('\n').pop());
  console.log(JSON.stringify({ ep, lang, cues: S.cues.length, seconds: S.total, sounds: r.sounds, peak: r.peak, json, wav })); })().catch(e => { console.error('SOUND FAILED', e.message); process.exit(1); });
