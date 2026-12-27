// Looks at frames of a film.
//
//   node tools/shot.cjs <ep> "12.5,40,s05a+1.2" [--project=..] [--lang=en] [--pr=1] [--plates=0] [--only=ids] [--name=f]
//                           [--nobuild] [--notype] [--work=<folder>] [--theme=<name or path>]
//   -> <work>/<ep>/look/<name>_<seconds>.jpg     Times may be seconds, take cues (s05a+1.2) or shot ids. A time that is
//      none of these (a take or a shot the film does not have) is an error, never a frame of second 0.
//   A time is on the FILM's clock (the one with the voice's breaths: a take's start, a shot's start as the page gives it in t0f) and
//   is taken to the film's frame it falls in (a half frame goes to the later one); "frame" is that frame, "world_frame" the world's
//   frame the page drew from it. A bare shot id is that shot's first frame (never the shot before it). With --plates asked (not
//   --plates=0) a frame that comes out without its plate is an error (exit 1, the line names the frames and carries them).
//   stdout: ONE line of JSON {ep, lang, total, shots, frames: [{spec, t, frame, world_frame, ms, shot, plate, file}], missing, fonts, messages};
//           the human lines go to stderr.   exit 0 done, 1 failed ({"error"}).
//
// --notype hides the type layer. Each frame is stamped in the result with what it was made from: "plate": true for a
// path-traced plate under the page, false for the page's own raster.
// Before the first frame every font of the page is loaded and the page must report them loaded (see tools/captura.cjs:
// a caption measured with a font that is still loading is laid out wrong).
// A frame is drawn and kept as the capture does it (lib.cjs seekTo, picture). In a new project it is the picture the
// capture makes of that moment at the same --pr (the capture draws at 2, this at 1 unless told), whatever was looked at
// before it (proof/pure.cjs), drawn by the same browser as the capture's (lib.cjs chrome({ steady }) in a new project).
// The page's bundle is this language's own (lib.cjs bundle()); with --nobuild the page is
// served the film's bundle without a language, as the caller built it.
'use strict';
const fs = require('fs');
const path = require('path');
const { project, bundle, bundleFile, serve, chrome, open, args, loadFonts, seekTo, picture, mainLang } = require('./lib.cjs');

const OPTIONS = ['project', 'work', 'theme', 'lang', 'pr', 'plates', 'only', 'name', 'nobuild', 'notype'];
const FLAGS = ['nobuild', 'notype'];
const USAGE = 'usage: node tools/shot.cjs <ep> "12.5,40,s05a+1.2" [--project=..] [--lang=en] [--pr=1] [--plates=0] [--only=ids] [--name=f] [--nobuild] [--notype]';

const say = text => process.stderr.write(text + '\n');

async function main() {
  const { pos, opt } = args();
  for (const k of Object.keys(opt)) {
    if (!OPTIONS.includes(k)) {
      throw new Error('no such option: --' + k + '. ' + USAGE);
    }
    if (opt[k] === true && !FLAGS.includes(k)) {
      throw new Error('--' + k + ' needs a value (--' + k + '=...). ' + USAGE);
    }
  }
  if (pos.length < 1 || pos.length > 2) {
    throw new Error(USAGE);
  }
  const ep = pos[0];
  const P = project(opt);
  const lang = opt.lang || mainLang(P);                            // --lang, else the project's main one
  const own = opt.nobuild ? {} : { lang };      // this language's own bundle, unless the caller built the film's
  if (!opt.nobuild) {
    await bundle(P, ep, own);
  } else if (!fs.existsSync(bundleFile(P, ep))) {
    throw new Error('--nobuild serves the film\'s bundle as its caller built it, and there is none at ' + bundleFile(P, ep) + ': leave --nobuild out');
  }
  const out = P.out(ep, 'look');
  fs.mkdirSync(out, { recursive: true });
  const server = await serve(P, ep, 0, own);
  const browser = await chrome({ steady: !P.legacy.length });      // as the capture: a new project's frames are drawn through the steady backend (lib.cjs chrome)
  const started = Date.now();
  try {
    const page = await open(browser, server.address().port, { pr: opt.pr || 1, lang, plates: opt.plates, only: opt.only });
    if (opt.notype) {
      await page.addStyleTag({ content: '#type>div:not(.cue){visibility:hidden!important}' });
    }
    const fonts = await loadFonts(page);
    const shots = await page.evaluate(() => window.__shots);
    const T = await page.evaluate(() => window.__time);
    say('ready in ' + ((Date.now() - started) / 1000).toFixed(1) + ' s; total ' + T.total + '; shots ' + shots.map(s => s.id + '@' + s.t0.toFixed(1)).join(' '));
    const frames = [];
    for (const spec of (pos[1] || '1').split(',')) {
      // A time is a FILM time (the clock with the voice's breaths): a take's start is on it (window.__time), and so is a shot's
      // start as the page reports it in t0f; the shot's own t0 is on the world's clock, which differs whenever the film has
      // breaths. The time is then taken to the film's frame it falls in (never rounded below the frame), the unit the page draws.
      let t, wanted = null;                                        // wanted: the shot a bare shot id asks for
      const m = spec.match(/^([a-z]\w*?)([+-][\d.]+)?$/i);
      if (m && isNaN(+spec)) {
        const line = T.lines.find(l => l.id === m[1]);
        const shot = shots.find(s => s.id === m[1]);
        if (!line && !shot) {
          throw new Error('no take and no shot is called ' + m[1] + ' (in "' + spec + '"): takes ' + T.lines.map(l => l.id).slice(0, 12).join(' ') + '; shots ' + shots.map(s => s.id).slice(0, 12).join(' '));
        }
        t = (line ? line.start : (shot.t0f !== undefined ? shot.t0f : shot.t0)) + (+m[2] || 0);
        if (!line && !m[2]) {
          wanted = shot.id;
        }
      } else {
        t = +spec;
      }
      if (!Number.isFinite(t) || t < 0) {
        throw new Error('not a time: "' + spec + '" (seconds, a take with an offset as in s05a+1.2, or a shot id)');
      }
      const fps = T.fps || 30;
      let frame = Math.round(t * fps + 1e-6);                      // the film's frame the time falls on (a half frame goes to the later one)
      t = frame / fps;
      const t1 = Date.now();
      let { shot, plate } = await seekTo(page, t);
      // a shot's very first film frame can still show the shot before it (the same edge fingerprint.cjs notes): the id of a shot means
      // that shot, so it goes on to its first frame (a few at most)
      for (let k = 0; wanted && shot !== wanted && k < 4; k++) {
        frame += 1;
        t = frame / fps;
        ({ shot, plate } = await seekTo(page, t));
      }
      if (wanted && shot !== wanted) {
        throw new Error('the shot ' + wanted + ' (film time ' + t.toFixed(3) + ' s) is drawn as the shot ' + shot + ': the film\'s clock and the shot do not agree there');
      }
      const worldFrame = await page.evaluate(() => window.__state.f);      // the world's frame the page drew (the film's with its breaths taken out)
      const file = path.join(out, (opt.name || 'f') + '_' + t.toFixed(2).padStart(7, '0') + '.jpg');
      await picture(page, file);
      frames.push({ spec, t, frame, world_frame: worldFrame, ms: Date.now() - t1, shot, plate: !!plate, file });
      say(spec + ' ' + t.toFixed(2) + ' ' + (Date.now() - t1) + ' ms ' + JSON.stringify([shot, plate]) + ' ' + file);
    }
    // --plates asked (not --plates=0): a frame drawn without its plate is a different picture, and is never handed back as if it were
    const noPlate = frames.filter(f => !f.plate);
    if (opt.plates !== undefined && opt.plates !== '0' && noPlate.length) {
      const e = new Error('--plates asked, and no plate was found for ' + noPlate.length + ' of ' + frames.length + ' frames (' + noPlate.slice(0, 6).map(f => f.spec + ' = frame ' + f.frame + ' in shot ' + f.shot).join('; ') + '): the shot has no traced plate there (not traced yet, not a traced shot, or this language has none at ' + P.plates(ep, lang) + ')');
      e.frames = frames;
      throw e;
    }
    const missing = await page.evaluate(() => window.__missing());
    if (missing.length) {
      say('cues without words in this language: ' + JSON.stringify(missing));
    }
    const messages = [...new Set(page.__errs)].slice(0, 12);
    if (messages.length) {
      say('page messages: ' + JSON.stringify(messages));
    }
    process.stdout.write(JSON.stringify({ ep, lang, total: T.total, shots: shots.length, frames, missing, fonts,
      messages: messages.map(m => m.slice(0, 160)) }) + '\n');
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
}

main().catch(e => {
  say('SHOT FAILED ' + (e && e.stack || e));
  process.stdout.write(JSON.stringify({ error: String(e && e.message || e).split('\n')[0].slice(0, 400), ...(e && e.frames ? { frames: e.frames } : {}) }) + '\n');
  process.exit(1);
});
