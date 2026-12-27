// The driver: takes one film, in one language, from its script to its delivered file. A state machine, not a supervisor.
//
//   node tools/pipeline.cjs status  <ep> [--lang=en]                 where the film stands and what is needed next; changes nothing
//   node tools/pipeline.cjs next    <ep> [--lang=en] [options]       does what can be done now, then stops (see "How a call ends")
//   node tools/pipeline.cjs run     <ep> --until=<stage> [options]   the same, and stops once that stage is done
//   node tools/pipeline.cjs reset   <ep> --from=<stage>              that stage and every later one will run again (files are kept).
//                                                                    --from=capture draws every frame again; a reset from an
//                                                                    earlier stage keeps the frames unless the page changes
//   node tools/pipeline.cjs approve <ep> --by="<who>" --report=<file> the review step: records that a reviewer passed the sheets
//   node tools/pipeline.cjs approve <ep> --stage=order --by="<who>" --report=<file>   the order step: records that a reader passed the story's order
//                                                                    (--stage=review is the default and means the sheets, as before)
//   Every command takes --project=<project.json or its folder> and prints ONE line of JSON. Detail goes to
//   <work>/<ep>/<lang>/pipeline.log and to each job's log; what a person reads goes to stderr.
//
// STAGES, in this order (cheap before dear):
//   script       tools/guion.py: the script in Markdown to script.json
//   order        NEEDS A MODEL, before the voice is paid for. Writes <work>/<ep>/<lang>/order/narration.txt: one line on the audience
//                (project.json "audience"; when absent the note says so, it does not fail), then only what the voice says, one
//                block per section headed by its number in brackets: no titles, no picture notes, no on-screen text. The line
//                carries the brief command for a review_script (the task is agents/tasks/review_order.md). `approve --stage=order`
//                passes it, and only when the report's first line starts with pass. What it is made from is the spoken words and
//                their order: a change of on-screen text or of a picture note does not ask again, any change of what is said or
//                of its order does and makes the approval stale. Off for sources "given" and for a language that is not the
//                project's main one (the order is reviewed once, in the main language). A film that is already past the voice
//                when this stage arrives stops here at its next call, shown as unreviewed; nothing after it runs again, and
//                once the order is approved the stages that were done stay done (their inputs did not change)
//   voice        tools/voz.mjs: lists the takes it would record and STOPS for a go-ahead (recording spends credits); --voice=go records
//   clock        tools/tiempo.py: the takes and pauses to the voice track and time.json
//   build        a private tree of real copies of the film's sources (tools/worktree.cjs) and the page bundle made from it.
//                Every later stage reads the tree, so what the gate checks is what the capture draws
//   gate_draft   tools/gate.cjs before anything dear. BLOCKING. Its report is validated, not trusted
//   fingerprint  tools/fingerprint.cjs: which shots changed
//   review       tools/sheet.cjs makes contact sheets of the changed shots, then the stage NEEDS A MODEL: the line carries the
//                brief command for a review_still. `approve` records the reviewer's pass; nothing else gets past this stage.
//                Only the shots the approved sheets SHOWED count as reviewed: a window build shows the window's shots,
//                and sheets hold a limited number, so the rest is shown at the next call, until every shot was seen.
//                An answer is a pass when its first line says pass, does not take it back, and no finding in it blocks
//   export       cycles/export.cjs: what the path tracer needs
//   preview      optional (--preview=<a preview tier>): a quick trace to look at before the dear one (cycles/tiers.json)
//   trace        looks at the plates through cycles/manifest.py. A plate is there when its .h is the frame's hash in the
//                export AND its quality stamp (.q) is of the tier asked for (see THE PLATES below). All there: nothing to
//                do. Else, locally, cycles/render.py as a job; or, with project.json "pipeline": {"trace": "farm"}, writes
//                <work>/<ep>/<lang>/trace.request.json and stops. A theme that changed in its trace tier over plates that
//                have their passes: the stage offers a variant (cycles/variant.py) instead of a trace (see THE LOOK)
//   manifest     cycles/manifest.py: tells the page which plates it may show
//   capture      tools/captura.cjs as a job, under the machine's capture lock (tools/lock.cjs): one capture at a time
//   recapture    tools/recapture.cjs: frames that do not belong are captured once more, short runs held; what is left fails the film
//   sound        tools/sonido.cjs: the sound effects from the page's cues
//   encode       tools/encode.py into <work>/<ep>/<lang>/stage (never straight into the deliver folder)
//   subtitles    the subtitle file in the stage folder is what tools/subs.py writes from the clock now
//   music        tools/musica.py, only when the project has a bed (finish.music.bed)
//   patches      every patch the project lists for the film was applied by the encode
//   check        tools/check.py on the encoded file
//   gate_full    tools/gate.cjs again, with the frames there; writes gate.full.json with the sha256 of every finished file
//   deliver      tools/deliver.py: copies to the deliver folder, each copy verified with an uncached read
//
// HOW A CALL ENDS
//   exit 0  {"done":true}                          every stage (or every stage up to --until) is done
//   exit 0  {"needs":{...}}                        a person or a model must act: a go-ahead for the voice, a review, the farm
//   exit 3  {"waiting":{"stage","job"}}            a long stage runs as a job (tools/job.cjs). Wait for it with ONE call,
//                                                  node tools/job.cjs wait <job>, then run next again. Never loop on status.
//   exit 2  {"refused":"..."}                      a rule said no (the standard is not frozen, tiers would be mixed, ...)
//   exit 1  {"failed":{"stage","why"}}             a stage failed; it runs again when its inputs change, or with --retry
//   A long stage is started as a job and given --wait seconds (20) to finish inside the call: a short job costs no second
//   call, a long one returns its id. --wait=0 returns at once.
//
// STATE: <work>/<ep>/<lang>/state.json. For each stage: todo, running (with its job), done (with the hash of its inputs),
// failed, needs, or off (it does not apply to this project). A stage is done only while the hash of its inputs is the one
// recorded, so a rerun does only what is stale, and a change in the script reaches exactly the stages that read what changed.
// The inputs are the film's own: its sources, its data, the project's settings, the files the earlier stages made. The
// engine's tools are NOT among them: an edit to a shared tool once made every film of the course stale at the same moment.
// A film is moved to a newer tool on purpose, with reset --from=<stage>. The page is different: its code is part of the
// film, so a change in the engine's page that changes the film's bundle does make the film stale from the gate on.
//
// OPTIONS of next and run
//   --voice=go          record the takes the voice stage listed (any other value is an error, never taken for a yes)
//   --window=a,b        build only seconds a to b of the film (a test or a look): capture, recapture, encode and check are cut
//                       to it, the review shows only its shots, and nothing is delivered. It stays set until --window=off
//   --tier=<name>  --samples=N    the trace's quality: a tier of cycles/tiers.json (the one table the farm reads too; the
//                       default is its "default", the course's final settings, or project.json pipeline.tier).
//                       --samples is a whole number in the table's range (1 to 4096, what the farm takes too).
//                       A second quality in one film is refused unless --mix. A tier that was refused is not kept: the
//                       film's options go back to what they were, so a plain next afterwards goes on with the film's own
//   --preview=<name>    run the preview stage at a preview tier of the table (off again with --preview=off)
//   --passes            trace with the passes a variant needs (cycles/render.py --passes; about 16 MB more a frame);
//                       it stays set (--passes=off ends it). The same as project.json "pipeline": {"passes": true}
//   --variant=go|trace  the answer to "needs: variant" (see THE LOOK): go makes the variant, trace traces the look instead
//   --retry             run a failed stage again though its inputs are the same
//   --wait=<seconds>    how long a job is given inside this call        --lock-dir=<folder>  where the machine's locks are
//
// project.json "pipeline" (all optional):
//   sources   "given": the project's script.json, takes and time.json are final and are never written (a delivered film read
//             where it is). script, voice and clock then write what they make into <work>/<ep>/<lang>/given and compare
//   tree      folders and files beside the episode that its page imports, from the project's root: ["cast"]
//   trace     "local" (default), "farm" or "none" (a film with no path-traced plates)
//   tier, passes (false), pr (2), workers (3), preview_step (15)
//   args      {"<stage>": ["--option=value"]}: more arguments for that stage's tool
//
// THE GUARDS (each one is a lesson of the course series; lab/understand/pipeline.json has the incident behind it):
//   the gate's report is validated   checkGateReport(): every check the standard turns on is in it once, each says pass, the
//                                    verdict agrees with them, it was made now, from this film, under this standard
//   one capture at a time            the capture job holds the lock file "capture"; a lock is never cleared by guessing
//   private tree                     tools/worktree.cjs: real copies with a marker, never links
//   stamped frames                   captura.cjs stamps each frame plate or raster; a rerun captures only what changed, and
//                                    every frame again when the page itself changed. What the frames are drawn from is
//                                    written down when a capture BEGINS (capture.begun.json), so a capture that was stopped
//                                    half way goes on from the frames it drew instead of starting the film again
//   a lock nobody will give back     a job that waits behind a lock whose holder does not live says so in the result line
//                                    ("lock": who, and the command a person releases it with); the driver clears nothing
//   bad frames                       tools/recapture.cjs; every held frame is in repairs.json
//   no mixed tiers                   see --tier and THE PLATES
//   one pilot before a series        rules.requireStandard, before any stage
//   one call at a time on a film     the lock file <work>/<ep>/<lang>/pipeline.lock, for the length of a call
//
// THE PLATES. A frame's files in the plates folder: f_<k>.exr (the picture), f_<k>.h (the hash of the frame it was traced
// from) and f_<k>.q (the quality stamp: tier, samples, noise, scale; written by cycles/render.py, by the farm and by
// cycles/variant.py). The stamps are the record of what a film was traced with, wherever the frames came from:
//   stamped with the quality asked for     the plate is there; plates that arrive from the farm, or from a trace the
//                                          driver did not start, are recognised by their stamps and need no --mix
//   stamped with another quality           one film is not traced at two qualities: refused, unless --mix
//   no stamp (traced before stamps)        its quality is what the film's state recorded when the driver traced it; with
//                                          no record either, a film whose plates are ALL there is taken as it is (the
//                                          delivered course), and adding to a partly traced one is refused unless --mix
// A stamp is three numbers: one that cannot be read, or that holds words where its numbers should be, is no stamp. The
// stamps become the film's record only when EVERY plate carries one of the quality asked for; the stamps of some plates
// are never taken as the quality of the others.
// Frames of a reduced size (a tier whose scale is under 100) never go into the plates folder, where the page would show
// them as full frames: they are traced into, and counted in, <plates>/_tier_<tier>/<shot>/ (the farm's place for them
// too). Such a trace is for looking: the stage then stops with "needs: tier" and the film goes on at a full-size tier.
// A DONE trace is checked against the export and quality stamps at every call: plates
// or manifests taken away by hand make the stage stale, status says how many are gone, and next traces (or asks the
// farm for) exactly what is missing. Nothing passes on the word of the state alone.
//
// THE LOOK. With passes (--passes), every plate has beside it what a look in other colours needs. When the theme then
// changes in its trace tier (a material's tint, a light's colour), every frame's hash changes and a trace of the whole
// film would follow. Instead the stage asks cycles/variant.py --plan and
//   stops with needs: variant        the look can be made from the traced plates in about a second a frame.
//                                    next --variant=go: the traced plates are moved aside ONCE to <plates>.traced (a
//                                    rename; they stay the source of every later look), cycles/variant.py runs as a job
//                                    and writes the look's plates into the plates folder; frames it could not make
//                                    (traced without passes) are traced after it. next --variant=trace traces the look
//   refuses, with variant.py's reason    where a variant cannot follow the theme (a roughness, tinted glass, a moved
//                                    light, geometry, marks in view, ...): the line gives --variant=trace
// A theme that goes back to the one the plates were traced with puts the traced plates back (--variant=go; the look's
// plates are kept beside, as <plates>.look_<id>). A plates folder that is a link (project.json plates_store) is never
// moved: the variant is refused there, with the command to run by hand. What the plates were traced under is kept in
// <work>/<ep>/<lang>/trace.theme.json.
//
// THE LANGUAGE is --lang, else the project's main one (project.json "main_lang"), else en.
// COMMANDS IN A RESULT LINE (needs.brief, needs.then, next) are written to be run as they are from the folder the call was
// made in: the tool by its path from there, the project when one was named, and every argument with a space in quotes.
// A STATE FILE THAT CANNOT BE READ is an error, never an empty state: a film whose record was lost would start a second
// job beside one that runs. Move it aside to start the film's record again (the film's files stay and are used).
//
// AFTER THE BUILD STAGE the film's project is the private tree's project file (<work>/<ep>/<lang>/tree/project.json): the
// gate result was made from it. Give that file as --project to tools/brief.cjs (the review's brief command does) and to
// tools/standard.cjs freeze; the project's own file would be told that the film changed since its gate.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const lib = require('./lib.cjs');
const rules = require('./rules.cjs');
const worktree = require('./worktree.cjs');
const locks = require('./lock.cjs');
const tiers = require('../cycles/tiers.cjs');

const STAGES = ['script', 'order', 'voice', 'clock', 'build', 'gate_draft', 'fingerprint', 'review', 'export', 'preview', 'trace', 'manifest',
  'capture', 'recapture', 'sound', 'encode', 'subtitles', 'music', 'patches', 'check', 'gate_full', 'deliver'];
// The tiers are data: cycles/tiers.json (what each is for, and what the render lab measured), read through cycles/tiers.cjs.
// The farm reads the same file through cycles/tiers.py. No tier's numbers are written in this file.
const TIERS = tiers.table();
const PREVIEWS = Object.keys(TIERS).filter(n => TIERS[n].kind === 'preview');
const OPTIONS = {
  status: [], reset: ['from'], approve: ['by', 'report', 'stage'],
  next: ['until', 'wait', 'voice', 'window', 'tier', 'samples', 'mix', 'preview', 'retry', 'lock-dir', 'passes', 'variant'],
};
OPTIONS.run = OPTIONS.next;
const FLAGS = ['mix', 'retry', 'passes'];
const USAGE = 'usage: node tools/pipeline.cjs status|next|run|reset|approve <ep> [--lang=en] [--project=..] (see the head of tools/pipeline.cjs)';
const BIG = 4 << 20;            // a file over this size is hashed once and remembered by its size and time
const LANG_DATA = ['script.json', 'time.json', 'cues.json', 'spoken.json', 'plan.json'];

const say = text => process.stderr.write(text + '\n');
const sha = (...parts) => {
  const h = crypto.createHash('sha1');
  for (const p of parts) {
    h.update(Buffer.isBuffer(p) ? p : String(p));
    h.update('\0');
  }
  return h.digest('hex').slice(0, 16);
};
const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    return fallback;
  }
};
function writeWhole(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}
// The last line of a text that is a JSON object (a tool's result line, in its output or in a job's log).
function lastJson(text) {
  const lines = String(text || '').trim().split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].startsWith('{')) {
      try {
        return JSON.parse(lines[i]);
      } catch (e) {
        // not that line
      }
    }
  }
  return null;
}
// A path as short as it can be said: from the current folder when that is shorter.
function short(file) {
  const rel = path.relative(process.cwd(), file);
  return rel && !rel.startsWith('..' + path.sep + '..' + path.sep + '..') && rel.length < file.length ? rel.split(path.sep).join('/') : file.split(path.sep).join('/');
}

// One argument of a command a person will run: in double quotes when it holds a space or a character a shell would take
// for its own. An option keeps its name outside the quotes (--task="a b/c.md"), which cmd, PowerShell and sh all read as
// one argument. <placeholders> are left as they are: a person fills them in.
function quoteArg(arg, platform = process.platform) {
  const a = String(arg);
  if (!/[\s"&|;()^$`'!*?~#]/.test(a)) {
    return a;
  }
  // Windows (cmd, PowerShell): double quotes. Elsewhere (sh): single quotes, in which nothing is expanded (untested there
  // on a real system; proved here through Git's sh)
  const wrap = platform === 'win32' ? v => '"' + v.replace(/"/g, '\\"') + '"' : v => "'" + v.replace(/'/g, "'\\''") + "'";
  const m = a.match(/^(--[\w-]+=)([\s\S]*)$/);
  return m ? m[1] + wrap(m[2]) : wrap(a);
}
// A command of the engine as it can be run from the current folder. project: the project file to name instead of the
// call's own, or null for a tool that takes none.
function command(ctx, tool, a, project) {
  const named = project === null ? [] : project ? ['--project=' + short(project)]
    : [...(ctx.opt.project ? ['--project=' + short(ctx.P.file || ctx.P.root)] : []), ...(ctx.opt.work ? ['--work=' + short(ctx.P.work)] : [])];
  return ['node', short(path.join(lib.ENGINE, ...tool.split('/'))), ...a, ...named].map(x => quoteArg(x)).join(' ');
}
const self = (ctx, verb, ...a) => command(ctx, 'tools/pipeline.cjs', [verb, ctx.ep, '--lang=' + ctx.lang, ...a]);

class Failed extends Error {}

// ================================================================ the gate's report is validated, not trusted
// text: the bytes of gate.json. want: {ep, lang, on: [ids the standard turns on], standard_hash, input_hash, since (ms), mode}.
// Returns {ok, why, gate}. Nothing in the report is believed that the report does not show.
function checkGateReport(text, want) {
  let g;
  try {
    g = JSON.parse(text);
  } catch (e) {
    return { ok: false, why: 'the gate report cannot be read (cut short or not JSON): ' + String(e.message).split('\n')[0] };
  }
  if (!g || typeof g !== 'object' || Array.isArray(g)) {
    return { ok: false, why: 'the gate report holds no result' };
  }
  if (g.ep !== want.ep || g.lang !== want.lang) {
    return { ok: false, why: 'the gate report is of ' + g.ep + ' ' + g.lang + ', not of ' + want.ep + ' ' + want.lang };
  }
  if (g.partial) {
    return { ok: false, why: 'the gate report is of a partial run (--only): it never counts' };
  }
  if (!Array.isArray(g.checks)) {
    return { ok: false, why: 'the gate report lists no checks' };
  }
  const seen = {};
  for (const c of g.checks) {
    if (!c || typeof c.id !== 'string' || typeof c.pass !== 'boolean') {
      return { ok: false, why: 'the gate report has a check without a name or a verdict' };
    }
    seen[c.id] = (seen[c.id] || 0) + 1;
  }
  const missing = want.on.filter(id => !seen[id]);
  if (missing.length) {
    return { ok: false, why: 'the gate report lacks checks the standard turns on: ' + missing.join(', ') + ' (a check that did not run is not a pass)' };
  }
  const twice = Object.keys(seen).filter(id => seen[id] > 1);
  if (twice.length) {
    return { ok: false, why: 'the gate report lists a check more than once: ' + twice.join(', ') };
  }
  // a check that could not run (c.error) is a fault of the tool, not a verdict on the film: it is said apart from the checks that judged and failed
  const failing = g.checks.filter(c => !c.pass && !c.error).map(c => c.id);
  const broke = g.checks.filter(c => !c.pass && c.error).map(c => c.id);
  if (failing.length) {
    return { ok: false, why: 'the gate failed: ' + failing.join(', ') + (broke.length ? ' (and the gate tool could not run ' + broke.join(', ') + ')' : ''), failing, broke, gate: g };
  }
  if (broke.length) {
    return { ok: false, tool: true, why: 'the gate TOOL could not run ' + broke.length + ' check' + (broke.length > 1 ? 's' : '') + ' (' + broke.join(', ') + '): a tool error, not a verdict on the film; see "detail" in the gate report. Nothing in the film to fix', broke, gate: g };
  }
  if (g.pass !== true) {
    return { ok: false, why: 'the gate report does not say pass though no check in it fails: it is not whole' };
  }
  if (g.standard_hash !== want.standard_hash) {
    return { ok: false, why: 'the gate report was made under another standard' };
  }
  if (typeof g.input_hash !== 'string' || g.input_hash !== want.input_hash) {
    return { ok: false, why: 'the gate report was made from another state of the film' };
  }
  const at = Date.parse(g.at);
  if (!(at >= want.since - 2000)) {
    return { ok: false, why: 'the gate report is older than this run (' + g.at + '): the gate did not write a new one' };
  }
  if (want.mode === 'full' && want.on.includes('frames_ok')) {
    const frames = g.checks.find(c => c.id === 'frames_ok');
    if (/no frames yet/i.test(String(frames.detail))) {
      return { ok: false, why: 'the full gate ran without the captured frames (frames_ok: ' + frames.detail + ')' };
    }
  }
  return { ok: true, gate: g };
}

// ================================================================ the film, its folders and its state
function setUp(verb) {
  const { pos, opt } = lib.args();
  const known = ['project', 'work', 'lang', ...OPTIONS[verb]];
  const rest = pos.slice(1);
  for (const k of Object.keys(opt)) {
    if (!known.includes(k)) {
      throw new Error('no such option for ' + verb + ': --' + k + '. ' + USAGE);
    }
    if ((k === 'mix' || k === 'retry') && opt[k] !== true) {
      throw new Error('--' + k + ' is a flag: give it without a value, or leave it out');
    }
    if (opt[k] === true && !FLAGS.includes(k)) {
      throw new Error('--' + k + ' needs a value (--' + k + '=...). ' + USAGE);
    }
  }
  if (rest.length !== 1) {
    throw new Error('one episode at a time, and every option written --name=value. ' + USAGE);
  }
  const P = lib.project(opt);
  const ep = rest[0];
  const lang = opt.lang || lib.mainLang(P);      // --lang, else the project's main one, trimmed
  if (opt.voice !== undefined && opt.voice !== 'go') {
    throw new Error('--voice=go is the go-ahead to record (it spends credits); --voice=' + opt.voice + ' is not understood');
  }
  if (opt.variant !== undefined && !['go', 'trace'].includes(opt.variant)) {
    throw new Error('--variant=go makes the look from the traced plates, --variant=trace traces it instead; --variant=' + opt.variant + ' is not understood');
  }
  if (opt.passes !== undefined && ![true, 'on', 'off'].includes(opt.passes)) {
    throw new Error('--passes (or --passes=on) traces with the passes a variant needs, --passes=off ends it; --passes=' + opt.passes + ' is not understood');
  }
  if (!fs.readdirSync(P.episodes).includes(ep) || !fs.statSync(P.ep(ep)).isDirectory()) {
    throw new Error('no such episode in ' + P.episodes + ': ' + ep);
  }
  if (!/^[A-Za-z0-9_-]+$/.test(lang) || !fs.existsSync(path.join(P.ep(ep), lang))) {
    throw new Error('episode ' + ep + ' has no language ' + lang + (opt.lang ? '' : ' (name it: --lang=<language>, or give the project its main one: project.json "main_lang")'));
  }
  rules.requireStandard(P, [ep]);                      // rule 6, before any stage on an episode
  const W = P.out(ep, lang);
  if (verb !== 'status') {
    fs.mkdirSync(W, { recursive: true });
  }
  const cfg = (P.cfg && P.cfg.pipeline) || {};
  return { verb, P, ep, lang, W, opt, cfg };
}

function loadState(ctx) {
  const { W, ep, lang, cfg, P } = ctx;
  const stateFile = path.join(W, 'state.json');
  const S = fs.existsSync(stateFile) ? readJson(stateFile) : { version: 1, ep, lang, options: {}, trace: null, stages: {} };
  const whole = v => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!whole(S) || (S.stages !== undefined && !whole(S.stages)) || (S.options !== undefined && !whole(S.options))
    || (S.ep !== undefined && S.ep !== ep) || (S.lang !== undefined && S.lang !== lang)) {
    throw new Error('the record of this film cannot be read, or is of another film (' + stateFile + '). Nothing was started. Look at it; to start the record again, '
      + 'move that file aside and run next: the film\'s files stay, and what is still good is found again');
  }
  S.stages = S.stages || {};
  S.options = S.options || {};
  for (const id of Object.keys(S.stages)) {
    if (!whole(S.stages[id])) {
      S.stages[id] = { state: 'todo' };                // an entry that holds no record is a stage to do
    }
  }
  Object.assign(ctx, { S, stateFile, M: lib.machine(), given: cfg.sources === 'given', ran: [], notes: {} });
  ctx.save = () => writeWhole(stateFile, JSON.stringify(S, null, 1));
  ctx.log = text => fs.appendFileSync(path.join(W, 'pipeline.log'), new Date().toISOString() + ' ' + text + '\n');
  ctx.src = (...r) => path.join(P.ep(ep), ...r);                     // the live sources
  ctx.made = f => ctx.given ? path.join(W, 'given', f) : ctx.src(lang, f);   // where script, voice and clock write
  return ctx;
}

// The hash of a file's bytes ('none' when it is not there). A big file is hashed once and remembered by size and time.
function fileHash(ctx, file, verify = false) {
  let st;
  try {
    st = fs.statSync(file);
  } catch (e) {
    return 'none';
  }
  if (st.size <= BIG) {
    return sha(fs.readFileSync(file));
  }
  if (verify) {
    return hashBytes(file, 'sha1').slice(0, 16);
  }
  const cacheFile = path.join(ctx.W, 'hash.cache.json');
  ctx.hashes = ctx.hashes || readJson(cacheFile, {});
  const key = file + '|' + st.size + '|' + Math.round(st.mtimeMs);
  if (!ctx.hashes[key]) {
    const hash = hashBytes(file, 'sha1').slice(0, 16);
    for (const k of Object.keys(ctx.hashes)) {
      if (k.startsWith(file + '|')) {
        delete ctx.hashes[k];
      }
    }
    ctx.hashes[key] = hash;
    if (ctx.verb !== 'status') {                       // status changes nothing, not even this
      writeWhole(cacheFile, JSON.stringify(ctx.hashes));
    }
  }
  return ctx.hashes[key];
}
const extraArgs = (ctx, stage) => (ctx.cfg.args && Array.isArray(ctx.cfg.args[stage]) ? ctx.cfg.args[stage].map(String) : []);
// --work: the tools of the script, voice and clock stages take the project's own file, so they are told where the work folder is (the file's own `work` otherwise)
const workArg = ctx => (ctx.opt.work ? ['--work=' + ctx.P.work] : []);
const python = (ctx, tool, ...args) => [ctx.M.python, '-I', '-X', 'utf8', '-u', path.join(lib.ENGINE, ...tool.split('/')), ...args];
const node = (tool, ...args) => [process.execPath, path.join(lib.ENGINE, ...tool.split('/')), ...args];

// Runs a short tool inside this call. Its stderr goes to the film's log; its result line comes back.
function inline(ctx, cmd, what) {
  const r = spawnSync(cmd[0], cmd.slice(1), { encoding: 'utf8', cwd: lib.ENGINE, maxBuffer: 1 << 28 });
  ctx.log('$ ' + what + ' -> exit ' + (r.error ? r.error.message : r.status) + '\n' + String(r.stderr || '').trim().split(/\r?\n/).slice(-30).join('\n'));
  const json = lastJson(r.stdout);
  return { code: r.error ? -1 : r.status, json, err: (json && (json.error || json.refused)) || whyOf(r.stderr) || (r.error ? r.error.message : ''), out: r.stdout };
}
// Why a tool failed, from what it wrote for a person: its last line that says so. A program that fell over ends with
// lines that say nothing (the runtime's version, a stack): the line that names the error is taken instead.
function whyOf(stderr) {
  const lines = String(stderr || '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^Node\.js v\d/.test(l) && !/^at /.test(l) && !/^[\^~ ]+$/.test(l) && l !== '}' && l !== '{');
  const named = lines.filter(l => /error|failed|refused|cannot|no such|not found|missing|exception/i.test(l));
  return (named.length ? named[named.length - 1] : lines[lines.length - 1] || '').slice(0, 300);
}

// ---- jobs (tools/job.cjs): started detached, asked once
const jobsDir = ctx => path.join(ctx.P.work, 'jobs');
function jobStart(ctx, name, cmd) {
  const r = spawnSync(process.execPath, [path.join(lib.ENGINE, 'tools', 'job.cjs'), 'start', '--name=' + name, '--dir=' + jobsDir(ctx), '--cwd=' + lib.ENGINE, '--', ...cmd], { encoding: 'utf8' });
  const j = lastJson(r.stdout);
  if (r.status !== 0 || !j || !j.id) {
    throw new Failed('the job ' + name + ' could not be started: ' + String(r.stderr || r.stdout).trim().split(/\r?\n/).pop());
  }
  ctx.log('job ' + j.id + ': ' + cmd.join(' '));
  return { id: j.id, dir: j.dir };
}
function jobWait(job, seconds) {
  const r = spawnSync(process.execPath, [path.join(lib.ENGINE, 'tools', 'job.cjs'), 'wait', job.dir, '--timeout=' + seconds], { encoding: 'utf8' });
  const st = lastJson(r.stdout);
  return st || { state: 'failed', last: 'the job\'s status cannot be read: ' + String(r.stderr).trim().split(/\r?\n/).pop() };
}
const jobLog = job => {
  try {
    return fs.readFileSync(path.join(job.dir, 'log.txt'), 'utf8');
  } catch (e) {
    return '';
  }
};

// ---- names and numbers of the film
function filmName(ctx) {
  const m = ctx.ep.match(/^e(\d+)_(.+)$/);
  const template = (ctx.P.cfg.finish && ctx.P.cfg.finish.name) || '{nn}_{id}';
  return m ? template.replace('{nn}', m[1]).replace('{id}', m[2]) : ctx.ep;
}
const stageDir = ctx => path.join(ctx.W, ctx.S.options.window ? 'stage_window' : 'stage');
const framesDir = ctx => path.join(ctx.W, 'frames');
const treeProject = ctx => ctx.S.stages.build && ctx.S.stages.build.out ? ctx.S.stages.build.out.project : null;
const pageHash = ctx => ctx.S.stages.build.out.page;
const treeFile = (ctx, ...r) => path.join(path.dirname(treeProject(ctx)), ctx.S.stages.build.out.episodes, ctx.ep, ...r);
function frameRange(ctx) {
  const T = readJson(treeFile(ctx, ctx.lang, 'time.json'));
  if (!T || !T.frames) {
    throw new Failed('the film has no clock (time.json) in ' + treeFile(ctx, ctx.lang));
  }
  const fps = T.fps || 30;
  const w = ctx.S.options.window;
  return w ? { from: Math.round(w[0] * fps), to: Math.min(T.frames, Math.round(w[1] * fps)), fps, all: T.frames } : { from: 0, to: T.frames, fps, all: T.frames };
}
// The quality of this run: the tier the film's options name (else the project's, else the table's default), with
// --samples laid over it. A count of samples that is not the tier's own makes it the table's name for those numbers,
// or "custom": a name always means its own numbers.
function tierOf(ctx) {
  const q = tiers.quality(ctx.S.options.tier || ctx.cfg.tier || tiers.DEFAULT, { samples: ctx.S.options.samples });
  return { tier: q.tier, samples: q.samples, noise: q.noise, scale: q.scale };
}
const sameTier = tiers.same;
const passesOn = ctx => (ctx.S.options.passes !== undefined ? !!ctx.S.options.passes : ctx.cfg.passes === true);
const platesOf = ctx => ctx.P.plates(ctx.ep, ctx.lang);
// One film, one quality. recorded: what the film's state says its plates were traced with (the state's "trace"), or null
// when the driver never traced it; wanted: the tier of this run; seen: the plates there now, {have, frames} and, when
// the look read the stamps, {unstamped, qualities: [{tier, samples, noise, scale, frames}]} (without them every plate is
// taken as unstamped). pending: false when no request can be out at a farm (a local trace): a film with no plate at all
// then takes any tier, since nothing is there to mix with (the plates were moved aside to trace the film again).
// Returns why not, or null. See THE PLATES at the head of this file.
function mixRefusal(recorded, wanted, seen, mix, pending) {
  if (mix) {
    return null;
  }
  const other = (seen.qualities || []).filter(q => q.frames > 0 && !sameTier(q, wanted));
  if (other.length) {
    const o = other[0];
    return o.frames + ' of ' + seen.frames + ' plates carry the stamp of ' + o.samples + ' samples' + (o.scale !== 100 ? ' at ' + o.scale + ' % size' : '') + ' (tier ' + tiers.nameOf(o)
      + ') and this run asks for ' + wanted.samples + (wanted.scale !== 100 ? ' at ' + wanted.scale + ' % size' : '') + ' (tier ' + wanted.tier + '): one film is not traced at two qualities. Use the same tier, or say --mix';
  }
  const unstamped = seen.unstamped === undefined ? seen.have : seen.unstamped;
  if (unstamped > 0 && !recorded && seen.have < seen.frames) {
    return unstamped + ' of ' + seen.frames + ' plates are there with no record of the samples they were traced with: tracing the rest at '
      + wanted.samples + ' samples could mix two qualities in one film. Say --mix to accept that, or trace the whole film again';
  }
  // the record counts for plates that carry no stamp, and for a film that has no plate yet while a request may be at the farm
  if (recorded && !sameTier(recorded, wanted) && (unstamped > 0 || (seen.have === 0 && pending !== false))) {
    return 'this film\'s plates were traced, or asked for, at ' + recorded.samples + ' samples (tier ' + recorded.tier + ') and this run asks for ' + wanted.samples
      + ' (tier ' + wanted.tier + '): one film is not traced at two qualities. Use the same tier, or say --mix';
  }
  return null;
}
// more: {passes: trace with the passes a variant needs, plain: a reduced size goes into <outDir>/<shot>, not <shot>_<size>}
function traceCommand(ctx, tier, outDir, step, more = {}) {
  const device = ctx.M.cycles_device ? ['--device=' + ctx.M.cycles_device] : [];
  // --python-exit-code: without it a Python error inside Blender ends with exit code 0, and the job would count as done
  return [ctx.M.blender, '-b', '--python-exit-code', '1', '-P', path.join(lib.ENGINE, 'cycles', 'render.py'), '--', path.join(ctx.W, 'cy'), outDir, 'all',
    '--samples=' + tier.samples, '--noise=' + tier.noise, '--scale=' + tier.scale, '--tier=' + tier.tier, ...(step > 1 ? ['--step=' + step] : []),
    ...(more.passes ? ['--passes'] : []), ...(more.plain ? ['--plain-folders'] : []), ...device];
}
// The options that ask for the film's full-size quality, for the command a reduced size ends with: what the film's
// full-size plates were traced with when that is on record (a call for any other quality would be refused: one film,
// one quality), else the project's tier, else the table's default. Numbers the table has no name for are asked as a
// tier of the same threshold with their own count of samples; when no tier has that threshold, the default is named.
function fullSizeAsk(ctx) {
  const rec = ctx.S.trace && tiers.numbers(ctx.S.trace) && ctx.S.trace.scale === 100 ? ctx.S.trace : null;
  if (rec) {
    const name = tiers.nameOf(rec);
    if (name !== tiers.CUSTOM) {
      return ['--tier=' + name];
    }
    const near = tiers.names().find(n => { const t = tiers.resolve(n); return t.scale === 100 && Math.abs(t.noise - rec.noise) < 1e-9; });
    if (near) {
      try {
        tiers.quality(near, { samples: rec.samples });
        return ['--tier=' + near, '--samples=' + rec.samples];
      } catch (e) {
        // a count of samples the table's range does not hold: the default is named below
      }
    }
  }
  const mine = ctx.cfg.tier;
  return ['--tier=' + (mine && tiers.has(mine) && tiers.resolve(mine).scale === 100 ? tiers.resolve(mine).tier : tiers.DEFAULT)];
}
// A refusal of the tier this call (or an earlier one) asked for. The film's options go back to what they were before
// that tier was asked for, so the refused tier is not carried into the next call.
function refuseTier(ctx, why) {
  const b = ctx.S.tier_before;
  if (b) {
    for (const k of ['tier', 'samples']) {
      if (b[k] === null || b[k] === undefined) {
        delete ctx.S.options[k];
      } else {
        ctx.S.options[k] = b[k];
      }
    }
    delete ctx.S.tier_before;
    ctx.save();
    let stays = '';
    try {
      const t = tierOf(ctx);
      stays = '. The film\'s tier stays ' + t.tier + ' (' + t.samples + ' samples): a call without --tier goes on with it';
    } catch (e) {
      stays = '';
    }
    rules.refuse(why + stays);
  }
  rules.refuse(why);
}
// What the export is, as a hash: the set and every shot's frame hashes.
function exportHash(ctx) {
  const cy = path.join(ctx.W, 'cy');
  let names;
  try {
    names = fs.readdirSync(path.join(cy, 'shots')).filter(n => n.endsWith('.json')).sort();
  } catch (e) {
    return 'none';
  }
  return sha(fileHash(ctx, path.join(cy, 'set.json')), ...names.map(n => n + fileHash(ctx, path.join(cy, 'shots', n))));
}
// Looks at the plates without writing in their folder: manifest.py writes what it sees into <work>/<ep>/<lang>/plates_seen.
// dir: the folder to look in when it is not the film's plates folder (a reduced size's own: <plates>/_tier_<tier>).
// Returns {have, frames, seen, dir, stamped, unstamped, qualities, passes}: the stamps say what the plates were traced with.
function seePlates(ctx, again, dir) {
  const plates = platesOf(ctx);
  dir = dir || plates;
  ctx.seenPlates = ctx.seenPlates || {};
  if (ctx.seenPlates[dir] && !again) {
    return ctx.seenPlates[dir];                        // one look a call: the plates may sit on a slow disk
  }
  const own = dir === plates;
  const seen = path.join(ctx.W, own ? 'plates_seen' : 'plates_seen' + path.basename(dir));
  const r = inline(ctx, python(ctx, 'cycles/manifest.py', ctx.ep, ctx.lang, '--project=' + treeProject(ctx), '--out=' + seen, ...(own ? [] : ['--plates=' + dir])), 'manifest.py (look)');
  if (r.code !== 0 || !r.json || typeof r.json.frames !== 'number') {
    throw new Failed('the plates could not be read (cycles/manifest.py): ' + r.err);
  }
  const j = r.json;
  ctx.seenPlates[dir] = { have: j.have, frames: j.frames, seen, dir, stamped: j.stamped || 0, unstamped: j.unstamped === undefined ? j.have : j.unstamped,
    qualities: Array.isArray(j.qualities) ? j.qualities : [], passes: j.passes || 0 };
  return ctx.seenPlates[dir];
}
// A manifest needs the shot folders. For a cached trace also check the stamps and identify the generation
// by the ordered frame hashes, qualities and picture metadata, without reading gigabytes of EXRs.
function platesListed(ctx, dir, wanted) {
  const generation = crypto.createHash('sha256');
  let other = 0, unstamped = 0;
  const shotsDir = path.join(ctx.W, 'cy', 'shots');
  let have = 0;
  let frames = 0;
  const shots = [];
  let names;
  try {
    names = fs.readdirSync(shotsDir).filter(n => n.endsWith('.json')).sort();
  } catch (e) {
    return { have: 0, frames: 0, shots };
  }
  for (const n of names) {
    const S = readJson(path.join(shotsDir, n));
    if (!S || !Number.isInteger(S.n)) {
      continue;
    }
    frames += S.n;
    let there;
    try {
      there = new Set(fs.readdirSync(path.join(dir, S.id)));
    } catch (e) {
      continue;
    }
    let got = 0;
    const inputs = readJson(path.join(ctx.W, 'cy', 'inputs', S.id + '.json')) || [];      // the scans and light shapes each frame reads; older exports have none
    for (let k = 0; k < S.n; k++) {
      const f = 'f_' + String(k).padStart(5, '0');
      if (there.has(f + '.exr') && there.has(f + '.h')) {
        if (wanted) {
          const file = path.join(dir, S.id, f);
          const picture = fs.statSync(file + '.exr', { throwIfNoEntry: false });
          if (!picture || picture.size <= 5000 || fs.readFileSync(file + '.h', 'utf8').trim() !== S.hash[k]) continue;
          if (inputs[k] && there.has(f + '.inputs') && fs.readFileSync(file + '.inputs', 'utf8').trim() !== inputs[k]) continue;
          const q = there.has(f + '.q') ? readJson(file + '.q') : null;
          const numbers = tiers.numbers(q);
          if (!numbers) unstamped++;
          else if (!sameTier(q, wanted)) other++;
          generation.update(JSON.stringify([S.id, k, S.hash[k], numbers, picture.size]));
        }
        got++;
      }
    }
    have += got;
    if (got) {
      shots.push(S.id);
    }
  }
  if (wanted) {
    ctx.plateGeneration = generation.update(JSON.stringify(tiers.numbers(wanted))).digest('hex');
    if (unstamped && ctx.S.trace && !sameTier(ctx.S.trace, wanted)) other += unstamped;
    return { have, frames, shots, other };
  }
  return { have, frames, shots };
}
function patchesOf(ctx) {
  return (((ctx.P.cfg.patches || {})[ctx.ep] || {})[ctx.lang]) || [];
}
function record(ctx, stage, files, from) {
  const r = inline(ctx, python(ctx, 'tools/deliver.py', 'record', ctx.ep, ctx.lang, '--project=' + treeProject(ctx), '--stage=' + stage,
    '--files=' + files.join(','), '--from=' + JSON.stringify(from)), 'deliver.py record ' + stage);
  if (r.code !== 0) {
    throw new Failed('the deliverables manifest could not be updated: ' + r.err);
  }
}

// ================================================================ the stages
// Each stage: off(ctx) -> why it does not apply, or null; inputs(ctx) -> the hash of what it is made from;
// outputs(ctx) -> files that must be there for it to count as done; start(ctx, entry) -> {done, note, out} | {job: {name, cmd}}
// | {needs: {...}}; finish(ctx, entry, status) after its job ended well -> the same; explain(ctx, entry, status) -> why its
// job failed, in words. start is called again for a stage that "needs": it answers done once the need is met.
const stage = {};

stage.script = {
  off: ctx => (ctx.P.cfg.scripts && ctx.P.cfg.scripts[ctx.lang]) ? null : 'the project names no script for ' + ctx.lang + ' (project.json "scripts"): script.json is the source',
  file(ctx) {
    const s = ctx.P.cfg.scripts;
    const m = ctx.ep.match(/^e(\d+)_(.+)$/);
    const rel = s[ctx.lang].replace('{ep}', ctx.ep).replace('{nn}', m ? m[1] : '').replace('{id}', m ? m[2] : ctx.ep);
    return path.resolve(path.dirname(ctx.P.file || ctx.P.root), s.base || '.', rel);
  },
  inputs: ctx => sha(fileHash(ctx, stage.script.file(ctx)), fileHash(ctx, ctx.src('plan.json')), JSON.stringify((ctx.P.cfg.voices || {})[ctx.lang] || null), ctx.given),
  outputs: ctx => [ctx.made('script.json')],
  command(ctx) {
    const out = ctx.given ? ['--out=' + path.join(ctx.W, 'given')] : [];
    return python(ctx, 'tools/guion.py', ctx.ep, ctx.lang, '--project=' + (ctx.P.file || ctx.P.root), ...workArg(ctx), ...out, ...extraArgs(ctx, 'script'));
  },
  start(ctx) {
    if (ctx.given) {
      fs.mkdirSync(path.join(ctx.W, 'given'), { recursive: true });
    }
    const r = inline(ctx, stage.script.command(ctx), 'guion.py');
    if (r.code !== 0) {
      throw new Failed('guion.py failed: ' + r.err);
    }
    if (!ctx.given) {
      return { done: true, note: 'script.json written' };
    }
    const same = fileHash(ctx, ctx.made('script.json')) === fileHash(ctx, ctx.src(ctx.lang, 'script.json'));
    return { done: true, note: same ? 'the film\'s script.json is what its script gives' : 'the film\'s own script.json differs from what its script gives now; the film\'s own is kept (sources are given)', out: { same } };
  },
};

// THE ORDER. What the voice says, section by section, in the order it is said: the words of script.json's takes, grouped by
// the section each take belongs to (its "part"). A picture note, a section title or a line of on-screen text is not in it.
function spokenOf(ctx) {
  const S = readJson(ctx.made('script.json'));
  if (!S || !Array.isArray(S.lines)) {
    return null;
  }
  const blocks = [];
  for (const l of S.lines) {
    const m = String(l.part || l.id || '').match(/\d+/);
    const n = m ? String(Number(m[0])) : String(l.part || l.id || '?');
    const text = String(l.text || '').replace(/\s+/g, ' ').trim();
    if (!text) {
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last && last.n === n) {
      last.text.push(text);
    } else {
      blocks.push({ n, text: [text] });
    }
  }
  return blocks.map(b => ({ n: b.n, text: b.text.join(' ') }));
}
const spokenText = blocks => blocks.map(b => '[' + b.n + ']\n' + b.text).join('\n\n') + '\n';
const audienceOf = ctx => (typeof ctx.P.cfg.audience === 'string' ? ctx.P.cfg.audience.replace(/\s+/g, ' ').trim() : '');
const orderOk = ctx => path.join(ctx.W, 'order.ok.json');

stage.order = {
  off: ctx => ctx.given ? 'the sources are given (a finished film): its script is not reviewed again'
    : (ctx.lang !== lib.mainLang(ctx.P) ? 'the order of the story is reviewed once, in the project\'s main language (' + lib.mainLang(ctx.P) + '), not in ' + ctx.lang : null),
  // the spoken words and their order, nothing else: on-screen text, picture notes and titles are not in it
  inputs(ctx) {
    const b = spokenOf(ctx);
    return sha('order', b ? spokenText(b) : 'none');
  },
  start(ctx, entry, inputs) {
    const ok = readJson(orderOk(ctx));
    if (ok && ok.inputs === inputs) {
      return { done: true, note: 'order passed by ' + ok.by + ' (' + ok.at + ')', out: { by: ok.by } };
    }
    const blocks = spokenOf(ctx);
    if (!blocks || !blocks.length) {
      throw new Failed('script.json holds no spoken lines to review (' + short(ctx.made('script.json')) + ')');
    }
    const audience = audienceOf(ctx);
    const file = path.join(ctx.W, 'order', 'narration.txt');
    writeWhole(file, 'Audience: ' + (audience || 'not stated') + '\n\n' + spokenText(blocks));
    const task = path.join(lib.ENGINE, 'agents', 'tasks', 'review_order.md');
    const note = [];
    if (!audience) {
      note.push('project.json gives no "audience": the reviewer was told none was stated. Add one line, "audience": "<who watches>"');
    }
    if (ctx.S.stages.voice && ctx.S.stages.voice.state === 'done') {
      note.push('the voice is already recorded: an order that changes means takes recorded again');
    }
    return { needs: { what: 'model', kind: 'review_script', sections: blocks.length, words: blocks.reduce((n, b) => n + b.text.split(' ').length, 0),
      file: short(file), audience: audience || null, ...(note.length ? { note: note.join('. ') } : {}),
      brief: command(ctx, 'tools/brief.cjs', ['--kind=review_script', '--ep=' + ctx.ep, '--lang=' + ctx.lang, '--title=Review the order of ' + ctx.ep + ' ' + ctx.lang,
        '--task=' + short(task), '--files=' + short(file)]),
      then: self(ctx, 'approve', '--stage=order', '--by=<who>') + ' --report=<the reviewer\'s answer, saved to a file>' } };
  },
};

stage.voice = {
  off: ctx => ((ctx.P.cfg.voices || {})[ctx.lang] || !fs.existsSync(ctx.src(ctx.lang, 'takes.json'))) ? null : 'the project names no voice for ' + ctx.lang + ': its takes are given',
  inputs: ctx => sha(fileHash(ctx, ctx.src(ctx.lang, 'script.json')), fileHash(ctx, ctx.src('plan.json')), JSON.stringify((ctx.P.cfg.voices || {})[ctx.lang] || null)),
  args: ctx => [ctx.ep, '--lang=' + ctx.lang, '--project=' + (ctx.P.file || ctx.P.root), ...workArg(ctx), ...(ctx.given ? ['--out=' + path.join(ctx.W, 'given')] : []), ...extraArgs(ctx, 'voice')],
  start(ctx) {
    const r = inline(ctx, node('tools/voz.mjs', ...stage.voice.args(ctx), '--dry'), 'voz.mjs --dry');
    if (r.code !== 0 || !r.json || !Array.isArray(r.json.to_record)) {
      throw new Failed('voz.mjs could not list the takes: ' + r.err);
    }
    const todo = r.json.to_record;
    if (!todo.length) {
      if (!ctx.given || !fs.existsSync(ctx.src(ctx.lang, 'takes.json'))) {
        const w = inline(ctx, node('tools/voz.mjs', ...stage.voice.args(ctx)), 'voz.mjs (index only: nothing to record)');
        if (w.code !== 0) {
          throw new Failed('voz.mjs failed: ' + w.err);
        }
      }
      return { done: true, note: 'all ' + r.json.lines + ' takes are there, 0 to record', out: { takes: r.json.lines, recorded: 0 } };
    }
    const list = path.join(ctx.W, 'voice.todo.json');
    writeWhole(list, JSON.stringify(todo, null, 1));
    const chars = todo.reduce((n, t) => n + String(t.text).length, 0);
    if (ctx.opt.voice !== 'go') {
      return { needs: { what: 'go-ahead', for: 'voice', why: 'recording spends credits', takes: todo.length, chars, list: short(list),
        then: self(ctx, 'next', '--voice=go') } };
    }
    return { job: { name: 'voice', cmd: node('tools/voz.mjs', ...stage.voice.args(ctx)) }, note: todo.length + ' takes to record' };
  },
  finish(ctx) {
    const r = inline(ctx, node('tools/voz.mjs', ...stage.voice.args(ctx), '--dry'), 'voz.mjs --dry (after recording)');
    if (r.code !== 0 || !r.json || r.json.to_record.length) {
      throw new Failed('takes are still missing after the recording: ' + (r.json ? r.json.to_record.map(t => t.id).join(' ') : r.err));
    }
    return { done: true, note: 'all ' + r.json.lines + ' takes are there', out: { takes: r.json.lines } };
  },
  explain(ctx, entry, status) {
    const r = lastJson(jobLog(entry.job));
    return r && Array.isArray(r.failed) && r.failed.length
      ? r.failed.length + ' of ' + r.lines + ' takes were not made (' + r.failed.slice(0, 8).join(' ') + (r.failed.length > 8 ? ' ...' : '') + ')' + (r.error ? ': ' + r.error : '') + '. See the job\'s log'
      : status.last;
  },
};

stage.clock = {
  inputs: ctx => sha(fileHash(ctx, ctx.src(ctx.lang, 'script.json')), fileHash(ctx, ctx.given ? ctx.src(ctx.lang, 'takes.json') : ctx.made('takes.json')),
    fileHash(ctx, ctx.src('plan.json')), ctx.given),
  outputs: ctx => [ctx.made('time.json'), path.join(ctx.W, 'voz.wav')],
  command(ctx) {
    const out = ctx.given ? ['--out=' + path.join(ctx.W, 'given')] : [];
    return python(ctx, 'tools/tiempo.py', ctx.ep, ctx.lang, '--project=' + (ctx.P.file || ctx.P.root), ...workArg(ctx), ...out, ...extraArgs(ctx, 'clock'));
  },
  start(ctx) {
    const r = inline(ctx, stage.clock.command(ctx), 'tiempo.py');
    if (r.code !== 0) {
      throw new Failed('tiempo.py failed: ' + r.err);
    }
    if (!ctx.given) {
      return { done: true, note: 'time.json and the voice track written' };
    }
    const mine = readJson(ctx.made('time.json'));
    const film = readJson(ctx.src(ctx.lang, 'time.json'));
    const same = !!mine && !!film && rules.canon(mine) === rules.canon(film);
    return { done: true, note: same ? 'the film\'s time.json is what its takes give' : 'the film\'s own time.json differs from what its takes give now; the film\'s own is kept (sources are given)', out: { same } };
  },
};

function engineHash(ctx) {
  const parts = [];
  for (const dir of ['page', 'world']) {
    const d = path.join(lib.ENGINE, dir);
    for (const name of fs.existsSync(d) ? fs.readdirSync(d).sort() : []) {
      const f = path.join(d, name);
      if (fs.statSync(f).isFile()) {
        parts.push(name + fileHash(ctx, f));
      }
    }
  }
  return sha(...parts);
}
stage.build = {
  inputs: ctx => sha(worktree.sourceHash(ctx.P, ctx.ep), engineHash(ctx), JSON.stringify(ctx.P.cfg), ...(ctx.P.themeFiles || []).map(f => fileHash(ctx, f))),
  outputs: ctx => [path.join(worktree.treeDir(ctx.P, ctx.ep, ctx.lang), 'project.json'), ctx.P.out(ctx.ep, ctx.lang, 'page.bundle.js')],
  async start(ctx, sameInputs, inputs, entry) {
    let made;
    try {
      made = worktree.make(ctx.P, ctx.ep, ctx.lang);
    } catch (e) {
      if (e.refused) {
        rules.refuse(e.message);
      }
      throw new Failed('the private tree could not be made: ' + e.message);
    }
    const Pt = lib.project({ project: made.project });
    let bundleFile;
    try {
      bundleFile = await lib.bundle(Pt, ctx.ep, { lang: ctx.lang });      // the language's own bundle (what gate.cjs and the others serve)
    } catch (e) {
      throw new Failed('the page does not build from its private tree: ' + String(e.message).split('\n').slice(0, 2).join(' | ').slice(0, 300)
        + '. If it imports a folder beside the episode, name it in project.json: "pipeline": {"tree": ["<folder>"]}');
    }
    const data = [];
    for (const f of LANG_DATA) {
      for (const p of [path.join(Pt.ep(ctx.ep), ctx.lang, f), path.join(Pt.ep(ctx.ep), f)]) {
        data.push(f + fileHash(ctx, p));
      }
    }
    // the film's page: its program, the stage it runs on, its data, and its look (the theme is served beside the bundle)
    const page = sha(fs.readFileSync(bundleFile), fileHash(ctx, path.join(lib.ENGINE, 'page', 'page.html')), JSON.stringify(Pt.theme ? Pt.theme(ctx.ep) : null), ...data);
    // a project setting or an engine file changed and the film's page came out the same: nothing was built again
    const quiet = !made.made && !!entry && entry.out && entry.out.page === page;
    return { done: true, quiet, note: (made.made ? 'private tree made (' + made.files + ' files copied)' : 'private tree is current') + ', page ' + page,
      out: { project: made.project, page, files: made.files, episodes: path.relative(path.dirname(made.project), Pt.episodes) } };
  },
};

// Read the bytes even when size and modification time match a previous reading.
const digestFile = file => hashBytes(file, 'sha256');
function hashBytes(file, algorithm) {
  const h = crypto.createHash(algorithm);
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(1 << 20);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      h.update(buf.subarray(0, n));
    }
    return h.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}
const stagedName = (ctx, f) => path.relative(stageDir(ctx), f).split(path.sep).join('_');
function verifiedFiles(ctx, ids) {
  const files = {};
  for (const id of ids) {
    const entry = ctx.S.stages[id];
    if (id === 'music' && (!entry || entry.state === 'off')) {
      continue;
    }
    const out = entry && entry.out;
    if (!out || !out.files || !out.files.length) {
      return null;
    }
    for (const [i, file] of out.files.entries()) {
      const name = stagedName(ctx, file);
      if (!fs.existsSync(file) || files[name]) {
        return null;
      }
      const sha256 = digestFile(file);
      if (out.sha256) {
        if (sha256 !== out.sha256[i]) return null;
      } else if (id === 'encode') {
        // Older state records only the original short file hashes.
        if (!out.sha || fileHash(ctx, file, true) !== out.sha[i]) return null;
      } else {
        const manifest = readJson(path.join(ctx.P.work, 'deliverables.json'));
        const film = manifest?.films?.[ctx.ep + '/' + ctx.lang];
        const rec = Object.values(film?.files || {}).find(r => r.file === file && r.stage === id);
        const gated = readJson(path.join(ctx.W, 'gate.full.json'))?.files?.[name];
        const expected = rec || (gated?.file === file ? gated : null);
        if (sha256 !== expected?.sha256) return null;
      }
      files[name] = { file, sha256, size: fs.statSync(file).size };
    }
  }
  return files;
}
const finishedStages = ['encode', 'check', 'music'];

function gateStage(mode) {
  return {
    inputs: ctx => mode === 'draft'
      ? sha(pageHash(ctx), rules.standardHash(ctx.P), mode)
      : sha(pageHash(ctx), rules.standardHash(ctx.P), mode, ctx.S.stages.check.inputs, fileHash(ctx, path.join(ctx.W, 'capture.json')), fileHash(ctx, path.join(ctx.W, 'repairs.json'))),
    outputs: ctx => mode === 'full' ? [path.join(ctx.W, 'gate.full.json')] : [],
    fresh(ctx) {
      if (mode !== 'full') return true;
      const gate = readJson(path.join(ctx.W, 'gate.full.json'));
      const files = ctx.checkedFiles || verifiedFiles(ctx, finishedStages);
      return !!files && JSON.stringify(files) === JSON.stringify(gate?.files);
    },
    start: ctx => ({ job: { name: 'gate', cmd: node('tools/gate.cjs', ctx.ep, '--lang=' + ctx.lang, '--project=' + treeProject(ctx), ...extraArgs(ctx, 'gate')) } }),
    async verdict(ctx, entry) {
      const Pt = lib.project({ project: treeProject(ctx) });
      const standard = rules.standard(Pt);
      const on = Object.keys(standard.checks).filter(id => standard.checks[id] && standard.checks[id].on);
      let text = '';
      try {
        text = fs.readFileSync(rules.gateFile(Pt, ctx.ep, ctx.lang), 'utf8');
      } catch (e) {
        return { ok: false, why: 'the gate wrote no report (' + rules.gateFile(Pt, ctx.ep, ctx.lang) + ')' };
      }
      return checkGateReport(text, { ep: ctx.ep, lang: ctx.lang, on, standard_hash: rules.standardHash(Pt), input_hash: await rules.inputHash(Pt, ctx.ep, ctx.lang),
        since: Date.parse(entry.started), mode });
    },
    async finish(ctx, entry) {
      const v = await this.verdict(ctx, entry);
      if (!v.ok) {
        throw new Failed(v.why);
      }
      const out = { checks: v.gate.checks.length, at: v.gate.at };
      if (mode === 'full') {
        // the record a delivery needs: this gate, and the sha256 of every finished file it stands for
        const files = verifiedFiles(ctx, finishedStages);
        if (!files) {
          throw new Failed('a staged file changed since it was recorded: rebuild it before the full gate');
        }
        const gateJson = rules.gateFile(lib.project({ project: treeProject(ctx) }), ctx.ep, ctx.lang);
        writeWhole(path.join(ctx.W, 'gate.full.json'), JSON.stringify({ ep: ctx.ep, lang: ctx.lang, pass: true, at: v.gate.at, input_hash: v.gate.input_hash,
          standard_hash: v.gate.standard_hash, gate_sha256: crypto.createHash('sha256').update(fs.readFileSync(gateJson)).digest('hex'),
          window: ctx.S.options.window || null, files }, null, 1));
        out.files = Object.keys(files).length;
      }
      return { done: true, note: 'gate passed, ' + v.gate.checks.length + ' checks, report validated', out };
    },
    async explain(ctx, entry) {
      const said = lastJson(jobLog(entry.job));
      if (said && said.running) {
        return 'another gate of this episode was running and held its page (it may be the other language\'s): when it has ended, run next --retry';
      }
      // three different things end a gate job badly, and they are said apart: the film failed a check; a check could not run
      // (the tool's fault, the result line carries "error"); the tool died (no result line at all, or a line that is not a result)
      if (!said || (said.pass === undefined && !said.error)) {
        const tail = jobLog(entry.job).trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 220);
        return 'the gate TOOL crashed (it ended without a result line), which says nothing of the film: ' + (tail || 'its log is empty') + '. Run next --retry';
      }
      const v = await this.verdict(ctx, entry).catch(e => ({ ok: false, why: e.message }));
      if (v.ok) {
        return 'the gate tool failed though its report passes';
      }
      if (!v.tool && !v.failing && said.error) {
        return 'the gate TOOL failed, not the film: ' + said.error;
      }
      return v.why;
    },
  };
}
stage.gate_draft = gateStage('draft');
stage.gate_full = gateStage('full');

stage.fingerprint = {
  inputs: ctx => sha(pageHash(ctx), rules.standardHash(ctx.P)),
  outputs: ctx => [path.join(ctx.W, 'shots.fp.json')],
  start: ctx => ({ job: { name: 'fingerprint', cmd: node('tools/fingerprint.cjs', ctx.ep, '--lang=' + ctx.lang, '--project=' + treeProject(ctx)) } }),
  finish(ctx) {
    const fp = readJson(path.join(ctx.W, 'shots.fp.json'));
    if (!fp || !Array.isArray(fp.shots)) {
      throw new Failed('fingerprint.cjs wrote no fingerprint');
    }
    return { done: true, note: fp.shots.length + ' shots fingerprinted', out: { shots: fp.shots.length } };
  },
};

const reviewOk = ctx => path.join(ctx.W, 'review.ok.json');
const fpNow = ctx => readJson(path.join(ctx.W, 'shots.fp.json'), { shots: [] });
const baselineFile = ctx => path.join(ctx.W, 'shots.fp.baseline.json');
const inWindow = (ctx, s) => {
  const w = ctx.S.options.window;
  return !w || (s.t0 < w[1] && s.t1 > w[0]);
};
const approvedFile = ctx => path.join(ctx.W, 'reviews', 'approved.json');
const sameShot = (s, old) => !!old && old.fp === s.fp && (old.legacy || old.materials === s.materials);
// The old baseline holds the fingerprints, but only a retained approval says which shots were shown.
function approvals(ctx) {
  const file = approvedFile(ctx);
  if (fs.existsSync(file)) return readJson(file);
  const base = readJson(baselineFile(ctx));
  const here = r => r && (!ctx.ep || !r.ep || r.ep === ctx.ep) && (!ctx.lang || !r.lang || r.lang === ctx.lang);
  if (!here(base) || !Array.isArray(base.shots)) return null;
  const dir = path.dirname(file);
  const rounds = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => /^ok\..+\.json$/.test(n)).sort().map(n => path.join(dir, n)) : [];
  const shown = new Map();
  for (const name of [...rounds, reviewOk(ctx)]) {
    const ok = readJson(name);
    if (!here(ok) || !Array.isArray(ok.shown)) continue;
    for (const id of ok.shown) shown.set(id, ok.report);
  }
  const shots = base.shots.filter(s => typeof s?.fp === 'string' && shown.has(s.id)).map(s => ({ ...s, legacy: true, report: shown.get(s.id) }));
  const saved = { ...base, shots: [...verifiedShots(shots).values()] };
  if (ctx.verb !== 'status') writeWhole(file, JSON.stringify(saved));
  return saved;
}
function verifiedShots(shots) {
  const passed = new Map();
  const reports = new Map();
  for (const s of shots || []) {
    const r = s.report;
    if (!r?.file) continue;
    if (!reports.has(r.file)) {
      reports.set(r.file, fs.existsSync(r.file) ? digestFile(r.file) : null);
    }
    if (r.sha256 && reports.get(r.file) === r.sha256) passed.set(s.id, s);
  }
  return passed;
}
const passedShots = ctx => verifiedShots(approvals(ctx)?.shots);
// The shots of this build (of the window, or of the whole film) that no reviewer has passed as they are now.
function unreviewed(ctx) {
  const passed = passedShots(ctx);
  return fpNow(ctx).shots.filter(s => inWindow(ctx, s) && !sameShot(s, passed.get(s.id))).map(s => s.id);
}
// The baseline is what reviewers have passed: after an approval, the shots the approved sheets SHOWED, as they are now,
// and the shots the baseline before held unchanged. Nothing else goes in. A review of a window showed only the window's
// shots, and sheets hold a limited number of shots (the rest is listed as left out): if the whole fingerprint became the
// baseline, the rest of the film would count as reviewed without anyone having seen it.
function saveBaseline(ctx, shown, report) {
  const now = fpNow(ctx);
  const passed = passedShots(ctx);
  const keep = now.shots.filter(s => shown.includes(s.id) || sameShot(s, passed.get(s.id)));
  const approved = keep.map(s => shown.includes(s.id) ? { ...s, report } : { ...passed.get(s.id), ...s });
  writeWhole(approvedFile(ctx), JSON.stringify({ ...now, shots: approved }));
  writeWhole(baselineFile(ctx), JSON.stringify({ ...now, shots: keep }));
  return keep.length;
}
// Bind the review to every sheet and its tile list when the sheet job finishes.
function sheetEvidence(ctx, R) {
  if (!R || !Array.isArray(R.sheets) || !R.sheets.length) return null;
  const sheets = [];
  const shown = new Set();
  for (const s of R.sheets) {
    if (!s?.file || !Array.isArray(s.tiles) || !s.tiles.length) return null;
    const file = path.resolve(ctx.W, 'review', s.file);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    sheets.push({ file, sha256: digestFile(file) });
    for (const t of s.tiles) shown.add(t.shot);
  }
  const materials = fpNow(ctx).shots.map(s => s.materials);
  return { sheets, shown: [...shown], hash: sha(JSON.stringify([R, sheets, materials])) };
}
stage.review = {
  inputs(ctx) {
    const fp = fpNow(ctx);
    return sha(...fp.shots.map(s => s.id + ':' + s.fp), JSON.stringify(ctx.S.options.window || null));
  },
  fresh: ctx => !unreviewed(ctx).length,
  start(ctx, entry, inputs) {
    const ok = readJson(reviewOk(ctx));
    let more = false;
    if (ok && ok.inputs === inputs) {
      if (!unreviewed(ctx).length) {
        return { done: true, note: 'review passed by ' + ok.by + ' (' + ok.at + ')', out: { by: ok.by } };
      }
      // the approved sheets did not show every shot: that approval is used up (it stays on file), and the rest is shown now
      fs.mkdirSync(path.join(ctx.W, 'reviews'), { recursive: true });
      fs.renameSync(reviewOk(ctx), path.join(ctx.W, 'reviews', 'ok.' + rules.stamp().replace(/[:]/g, '') + '.json'));
      more = true;
    }
    if (!more && entry?.sheets_for === inputs && (entry.evidence || entry.state === 'needs')) {
      const R = readJson(path.join(ctx.W, 'review', 'review.json'));
      const proof = sheetEvidence(ctx, R);
      if (proof && (entry.evidence === undefined || proof.hash === entry.evidence)) return stage.review.finish(ctx, null, null, { R, proof });
    }
    const mode = [];
    const w = ctx.S.options.window;
    if (w) {
      if (!fpNow(ctx).shots.some(s => inWindow(ctx, s))) {
        throw new Failed('no shot lies in the window ' + w.join(' to ') + ' s');
      }
      const rest = unreviewed(ctx);
      if (!rest.length) {
        return { done: true, note: 'every shot of the window was passed by a reviewer as it is now: nothing to look at', out: { sheets: 0 } };
      }
      mode.push('--shots=' + rest.join(','));
    } else {
      const saved = approvals(ctx);
      const passed = verifiedShots(saved?.shots);
      if (!passed.size) mode.push('--all');
      else if (passed.size !== saved.shots.length || saved.shots.some(s => s.legacy)) {
        const rest = unreviewed(ctx);
        if (!rest.length) return { done: true, note: 'every shot was reviewed', out: { sheets: 0 } };
        mode.push('--shots=' + rest.join(','));
      } else mode.push('--since=' + approvedFile(ctx));
    }
    return { job: { name: 'sheets', cmd: node('tools/sheet.cjs', ctx.ep, '--lang=' + ctx.lang, '--project=' + treeProject(ctx), ...mode, ...extraArgs(ctx, 'review')) }, mark: { sheets_for: inputs } };
  },
  finish(ctx, entry, status, verified) {
    const dir = path.join(ctx.W, 'review');
    const R = verified?.R || readJson(path.join(dir, 'review.json'));
    if (!R || !Array.isArray(R.sheets)) {
      throw new Failed('sheet.cjs wrote no review.json');
    }
    if (!R.sheets.length) {
      if (unreviewed(ctx).length) {
        throw new Failed('sheet.cjs made no sheet though ' + unreviewed(ctx).length + ' shots were never passed by a reviewer');
      }
      return { done: true, note: 'no shot changed since the reviewed baseline: nothing to look at', out: { sheets: 0 } };
    }
    const standard = rules.standard(ctx.P) || { bar: [] };
    const evidence = verified?.proof || sheetEvidence(ctx, R);
    if (!evidence) throw new Failed('a review sheet or its tiles are missing: run next --retry');
    const sheets = evidence.sheets.map(s => s.file);
    const task = path.join(dir, 'task.md');
    writeWhole(task, ['Look at the contact sheets of ' + ctx.ep + ' (' + ctx.lang + ') before its capture is paid for.',
      'Each tile is one frame of a shot that changed, with the shot and the film time under it.', '',
      'The bar (what blocks):', ...standard.bar.map(b => '- ' + b), '',
      'Report only what a script cannot judge. Name the shot and the time of every finding.'].join('\n') + '\n');
    return { evidence: evidence.hash, needs: { what: 'model', kind: 'review_still', sheets: sheets.length, left_out: (R.left_out || []).length,
      brief: command(ctx, 'tools/brief.cjs', ['--kind=review_still', '--ep=' + ctx.ep, '--lang=' + ctx.lang, '--title=Review stills ' + ctx.ep + ' ' + ctx.lang,
        '--task=' + short(task), '--images=' + sheets.map(short).join(',')], treeProject(ctx)),
      then: self(ctx, 'approve', '--by=<who>') + ' --report=<the reviewer\'s answer, saved to a file>' } };
  },
};

const traceMode = ctx => ctx.cfg.trace || 'local';
const noPlates = ctx => traceMode(ctx) === 'none' ? 'the project traces no plates (pipeline.trace is "none")' : null;

stage.export = {
  off: noPlates,
  inputs: ctx => sha(pageHash(ctx), 'export'),
  outputs: ctx => [path.join(ctx.W, 'cy', 'set.json')],
  start: ctx => ({ job: { name: 'export', cmd: node('cycles/export.cjs', ctx.ep, '--lang=' + ctx.lang, '--project=' + treeProject(ctx), ...extraArgs(ctx, 'export')) } }),
  finish(ctx) {
    const dir = path.join(ctx.W, 'cy', 'shots');
    const shots = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.json')) : [];
    if (!shots.length) {
      throw new Failed('the export wrote no shots');
    }
    return { done: true, note: shots.length + ' shots exported', out: { shots: shots.length, export: exportHash(ctx) } };
  },
};

stage.preview = {
  off: ctx => noPlates(ctx) || (PREVIEWS.includes(ctx.S.options.preview) ? null : 'not asked for (--preview=' + PREVIEWS.join(' or --preview=') + ')'),
  inputs: ctx => sha(exportHash(ctx), ctx.S.options.preview, ctx.cfg.preview_step || 15),
  start(ctx) {
    const tier = tiers.resolve(ctx.S.options.preview);
    const out = path.join(ctx.W, 'preview_' + tier.tier);
    return { job: { name: 'preview', cmd: [...node('tools/lock.cjs', 'run', '--name=trace', '--owner=' + ctx.ep + ' ' + ctx.lang + ' preview', '--queue', ...lockDirArg(ctx), '--'),
      ...traceCommand(ctx, tier, out, ctx.cfg.preview_step || 15), ...extraArgs(ctx, 'preview')] }, mark: { dir: out, ...lockMark(ctx, 'trace') } };
  },
  finish: (ctx, entry) => ({ done: true, note: 'preview traced into ' + short(entry.dir) + ': look at it before the trace', out: { dir: entry.dir } }),
};

// ---- the look: the theme's trace tier (what a trace reads of a theme: the materials' tints and the lights' colours)
function traceLook(ctx) {
  if (!ctx.look) {
    const T = lib.project({ project: treeProject(ctx) }).theme(ctx.ep);
    const tier2 = { name: T.name, materials: T.materials || {}, lights: T.lights || {} };
    ctx.look = { name: T.name, hash: sha(JSON.stringify([tier2.materials, tier2.lights])), tier2 };
  }
  return ctx.look;
}
// Every plate of the film is in its plates folder, traced: what they were traced under is put on record (the state's
// "traced" and <work>/<ep>/<lang>/trace.theme.json, a theme file cycles/variant.py reads as --base), so that a later
// change of the theme can be told from it. Not while the plates folder holds a look made by a variant.
function noteTraced(ctx) {
  if (ctx.S.variant) {
    return;
  }
  const L = traceLook(ctx);
  const file = path.join(ctx.W, 'trace.theme.json');
  if (!ctx.S.traced || ctx.S.traced.hash !== L.hash || !fs.existsSync(file)) {
    writeWhole(file, JSON.stringify({ _: 'Written by tools/pipeline.cjs: the trace tier of the theme this film\'s plates were traced under.', ...L.tier2 }, null, 1));
    ctx.S.traced = { theme: L.name, hash: L.hash, file, at: rules.stamp() };
  }
}
const hasPasses = dir => {
  try {
    return fs.readdirSync(dir).some(n => fs.existsSync(path.join(dir, n, 'passes.json')));
  } catch (e) {
    return false;
  }
};
const isLink = dir => {
  try {
    return fs.lstatSync(dir).isSymbolicLink();         // a junction too
  } catch (e) {
    return false;
  }
};
// The theme changed in its trace tier and the traced plates have their passes: a variant instead of a trace.
// Returns null (this is not that case: trace as always), {again: true} (the traced plates were put back: look again),
// or the stage's answer ({needs} or {job}). Refuses, with variant.py's own reason, a look a variant cannot make.
function variantStep(ctx, seen, wanted) {
  const plates = platesOf(ctx);
  const V = ctx.S.variant;
  if (V && V.moving) {                                 // a call was stopped between the record and the move
    if (!fs.existsSync(V.base.dir) && hasPasses(plates)) {
      fs.renameSync(plates, V.base.dir);
    }
    delete V.moving;
    ctx.save();
  }
  const base = V ? V.base : (ctx.S.traced ? { dir: plates, theme: ctx.S.traced } : null);
  if (!base || !base.theme || !base.theme.hash || !fs.existsSync(base.theme.file)) {
    return null;
  }
  const L = traceLook(ctx);
  if (!V && base.theme.hash === L.hash) {
    return null;                                       // the theme's trace tier is what the plates were traced under
  }
  if (V && V.now && V.now.hash === L.hash) {
    return null;                                       // this look was made from the traced plates: what is still missing is traced
  }
  if (!hasPasses(base.dir)) {
    return null;                                       // no passes: only a trace can make the look
  }
  const key = sha(L.hash, extraArgs(ctx, 'variant').join(' '));
  if (ctx.opt.variant === 'trace') {
    ctx.S.variant_decided = { for: key, how: 'trace', at: rules.stamp() };
    delete ctx.S.variant_refused;
    ctx.save();
  }
  if (ctx.S.variant_decided && ctx.S.variant_decided.for === key && ctx.S.variant_decided.how === 'trace') {
    return null;
  }
  const go = ctx.opt.variant === 'go';
  const traceInstead = self(ctx, 'next', '--variant=trace');
  // ---- the theme is again the one the plates were traced under: the traced plates go back
  if (V && base.theme.hash === L.hash) {
    if (!go) {
      return { needs: { what: 'variant', why: 'the theme is again the one this film\'s plates were traced under (' + base.theme.theme + '): the traced plates, kept in ' + short(base.dir)
        + ', are put back and the look\'s plates are kept beside them', then: self(ctx, 'next', '--variant=go'), or: traceInstead + ' (traces what is missing instead)' } };
    }
    let aside = plates + '.look_' + String((V.now && V.now.hash) || 'x').slice(0, 8);
    for (let i = 2; fs.existsSync(aside); i++) {
      aside = plates + '.look_' + String((V.now && V.now.hash) || 'x').slice(0, 8) + '_' + i;
    }
    try {
      if (fs.existsSync(plates)) {
        fs.renameSync(plates, aside);
      }
      fs.renameSync(base.dir, plates);
    } catch (e) {
      throw new Failed('the traced plates could not be put back (' + String(e.message).split('\n')[0] + '): close what holds ' + short(plates) + ' or ' + short(base.dir) + ' and run next --variant=go again');
    }
    delete ctx.S.variant;
    ctx.save();
    ctx.log('trace: the traced plates were put back from ' + base.dir + '; the look\'s plates are in ' + aside);
    say('trace: the traced plates were put back; the look\'s plates are kept in ' + short(aside));
    return { again: true };
  }
  // ---- a look in other colours
  if (ctx.S.variant_refused && ctx.S.variant_refused.for === key) {
    rules.refuse(ctx.S.variant_refused.why + '. This look cannot be made from the traced plates. To trace it: ' + traceInstead);
  }
  const themeNow = path.join(ctx.W, 'variant.theme.json');
  if (ctx.verb !== 'status') {
    writeWhole(themeNow, JSON.stringify({ _: 'Written by tools/pipeline.cjs: the trace tier of the film\'s theme now, for cycles/variant.py.', ...L.tier2 }, null, 1));
  }
  const cy = path.join(ctx.W, 'cy');
  const args = src => ['--theme=' + themeNow, '--base=' + base.theme.file, '--cy=' + cy, ...extraArgs(ctx, 'variant')].concat(src ? [] : ['--plan']);
  const p = inline(ctx, python(ctx, 'cycles/variant.py', base.dir, path.join(ctx.W, 'variant_plan'), ...args(false)), 'variant.py --plan');
  if (p.code === 2 && p.json && p.json.refused) {
    ctx.S.variant_refused = { for: key, why: String(p.json.refused).slice(0, 600), at: rules.stamp() };
    ctx.save();
    rules.refuse(ctx.S.variant_refused.why + '. This look cannot be made from the traced plates. To trace it: ' + traceInstead);
  }
  if (p.code !== 0 || !p.json || !p.json.ok) {
    throw new Failed('the variant could not be planned (cycles/variant.py --plan): ' + p.err);
  }
  if (p.json.unchanged || !p.json.frames) {
    return null;                                       // nothing a variant would change, or no frame with passes: a trace
  }
  const what = { lights: p.json.lights || {}, materials: p.json.materials || {}, frames: p.json.frames, missing: p.json.missing || 0 };
  if (!go) {
    return { needs: { what: 'variant', why: 'the theme changed in its trace tier (' + [...Object.keys(what.lights).map(k => 'light ' + k), ...Object.keys(what.materials)].join(', ') + ') and the plates traced under '
      + base.theme.theme + ' have their passes: ' + what.frames + ' of ' + seen.frames + ' frames can be recoloured in about a second each, without a trace'
      + (what.missing ? ' (' + what.missing + ' have no passes and are traced after it)' : '') + (p.json.unmeasured && p.json.unmeasured.length ? '. Not measured for: ' + p.json.unmeasured.join(', ') : ''),
      ...what, then: self(ctx, 'next', '--variant=go'), or: traceInstead + ' (traces the look instead)' } };
  }
  if (!V) {
    // the traced plates are moved aside, once: they stay the source of every later look
    if (isLink(plates) || ctx.P.cfg.plates_store) {
      rules.refuse('the plates folder ' + short(plates) + ' is a link to the plates store: the driver does not move plates through a link. Make the look by hand into another folder ('
        + [short(ctx.M.python), short(path.join(lib.ENGINE, 'cycles', 'variant.py')), short(plates), '<out folder>', ...args(true)].map(x => quoteArg(x)).join(' ') + '), or trace it: ' + traceInstead);
    }
    const aside = plates + '.traced';
    if (fs.existsSync(aside)) {
      rules.refuse('there is a folder ' + short(aside) + ' that this film\'s record does not know: look at it and move it away before a variant. Or trace the look: ' + traceInstead);
    }
    ctx.S.variant = { base: { dir: aside, theme: ctx.S.traced }, now: null, moving: true, at: rules.stamp() };
    ctx.save();
    try {
      fs.renameSync(plates, aside);
    } catch (e) {
      delete ctx.S.variant;
      ctx.save();
      throw new Failed('the traced plates could not be moved aside to ' + short(aside) + ' (' + String(e.message).split('\n')[0] + '): close what holds them and run next --variant=go again');
    }
    delete ctx.S.variant.moving;
    ctx.save();
    ctx.log('trace: the traced plates were moved aside to ' + aside);
  }
  fs.mkdirSync(plates, { recursive: true });
  return { job: { name: 'variant', cmd: [...node('tools/lock.cjs', 'run', '--name=trace', '--owner=' + ctx.ep + ' ' + ctx.lang + ' variant', '--queue', ...lockDirArg(ctx), '--'),
    ...python(ctx, 'cycles/variant.py', ctx.S.variant.base.dir, plates, ...args(true))] },
  note: what.frames + ' frames to recolour for the theme ' + L.name, mark: { kind: 'variant', look: { theme: L.name, hash: L.hash }, key, ...lockMark(ctx, 'trace') } };
}

// The farm's request file records that the plates it asked for came: when every plate is there, the request is marked answered. A later
// ask for the same thing (plates lost or taken away, the stage reset) is then a NEW request, with a new id: the farm has already served
// the old id and would answer it with nothing.
function answerRequest(ctx, seen) {
  const file = path.join(ctx.W, 'trace.request.json');
  const was = readJson(file);
  if (was && typeof was === 'object' && !was.answered_at) {
    writeWhole(file, JSON.stringify({ ...was, have: seen.have, frames: seen.frames, answered_at: rules.stamp() }, null, 1));
  }
}
stage.trace = {
  off: noPlates,
  // the tier asked for is one of the inputs: a call that asks for another tier looks at the plates again
  inputs: ctx => { const t = tierOf(ctx); return sha(exportHash(ctx), traceMode(ctx), t.samples, t.noise, t.scale, ...(passesOn(ctx) ? ['passes'] : [])); },
  // Never accept a cached trace on filenames alone.
  gone(ctx) {
    const o = (ctx.S.stages.trace || {}).out || {};
    if (!o.have) {
      return 0;
    }
    const wanted = tierOf(ctx);
    const seen = platesListed(ctx, tiers.dirOf(platesOf(ctx), wanted), wanted);
    const mixed = ctx.S.trace?.mixed || ctx.S.stages.trace.mixed;
    return Math.max(0, o.have - seen.have) + (mixed ? 0 : seen.other || 0);
  },
  fresh(ctx) {
    if (stage.trace.gone(ctx)) return false;
    // An existing film with a current trace keeps its original capture hash.
    if (!ctx.S.plateBase && ctx.plateGeneration) {
      ctx.S.plateBase = ctx.plateGeneration;
      if (ctx.verb !== 'status') ctx.save();
    }
    return true;
  },
  stale(ctx) {
    const n = stage.trace.gone(ctx);
    return n ? n + ' of the ' + ctx.S.stages.trace.out.have + ' plates this stage counted are no longer in ' + short(tiers.dirOf(platesOf(ctx), tierOf(ctx))) + ' with the expected stamps: next checks the tier and counts again' : null;
  },
  start(ctx, sameInputs, inputs, entry) {
    delete ctx.plateGeneration;
    const wanted = tierOf(ctx);
    const plates = platesOf(ctx);
    const dir = tiers.dirOf(plates, wanted);
    const small = dir !== plates;                      // a reduced size: its own folder, for looking
    let seen = seePlates(ctx, false, dir);
    const before = entry && entry.state === 'done' && entry.out ? entry.out.have || 0 : 0;
    const gone = Math.max(0, before - seen.have);
    if (gone) {
      ctx.log('trace: ' + gone + ' of ' + before + ' plates that were there are gone from ' + dir + ': counted again');
      say('trace: ' + gone + ' of ' + before + ' plates that were there are gone: counted again');
    }
    // one film, one quality: the stamps on the plates, and the state's record for plates that carry none
    const recorded = small ? null : ctx.S.trace;
    const pending = traceMode(ctx) === 'farm';
    const no = mixRefusal(recorded, wanted, seen, !!ctx.opt.mix, pending);
    if (no) {
      refuseTier(ctx, no + (seen.frames > 0 && seen.have === seen.frames ? '. Every plate of this film is there; to trace it again at the new tier, move ' + short(dir) + ' aside first' : ''));
    }
    // Keep the quality of an older capture before replacing the film's trace record.
    const captured = !small && (fs.existsSync(begunFile(ctx)) || fs.existsSync(path.join(ctx.W, 'capture.json')));
    if (captured && tiers.numbers(recorded) && !ctx.S.captureQuality) {
      ctx.S.captureQuality = recorded;
    }
    if (ctx.S.tier_before !== undefined) {
      delete ctx.S.tier_before;                        // the tier asked for is taken
      ctx.save();
    }
    // a theme that changed in its trace tier, over plates that have their passes: a variant, not a trace
    if (!small && seen.frames > 0 && seen.have < seen.frames) {
      const v = variantStep(ctx, seen, wanted);
      if (v && v.again) {
        seen = seePlates(ctx, true, dir);                // the traced plates are back: the rule of one quality, on them
        const back = mixRefusal(recorded, wanted, seen, !!ctx.opt.mix, pending);
        if (back) {
          refuseTier(ctx, back);
        }
      } else if (v) {
        return v;
      }
    }
    // a look's plates are made from the traced ones, which hold the passes: beside them nothing is traced with passes
    // (render.py --passes takes a plate without its passes as missing, and would trace the whole look again)
    const passes = passesOn(ctx) && !ctx.S.variant;
    const lack = passes ? seen.have - Math.min(seen.have, seen.passes) : 0;
    if (seen.frames > 0 && seen.have === seen.frames && !lack) {
      // Every plate is there, at a quality this run takes. Plates that came with stamps and no record (the farm's, a trace
      // somebody ran by hand) become the film's record.
      if (!small) {
        // Only when EVERY plate carries the stamp: one plate without it has no quality on record, and a record made
        // from the others' stamps would let the film be added to later as if that plate's quality were known.
        const stampedAll = seen.stamped > 0 && seen.unstamped === 0 && seen.qualities.every(q => sameTier(q, wanted));
        if (stampedAll && !sameTier(ctx.S.trace, wanted)) {
          ctx.S.trace = { ...wanted, at: rules.stamp(), from: 'the plates\' stamps' };
        }
        noteTraced(ctx);
        answerRequest(ctx, seen);
        return { done: true, mixed: !!ctx.opt.mix && !stampedAll, note: 'all ' + seen.frames + ' plates are there: nothing to trace' + (gone ? ' (counted again)' : ''), out: { have: seen.have, frames: seen.frames } };
      }
      return stage.trace.lookOnly(ctx, wanted, dir, seen);
    }
    if (!small) {
      // A retrace before the first stamp check cannot inherit an older capture.
      if (captured && !ctx.S.plateBase && (seen.have < seen.frames || lack)) {
        ctx.S.plateBase = 'unknown';
      }
      ctx.S.trace = { ...wanted, at: rules.stamp(), mixed: !!ctx.opt.mix || undefined };
    }
    const todo = seen.frames - seen.have;
    const why = (todo ? todo + ' of ' + seen.frames + ' plates to trace' : lack + ' plates to trace again with their passes') + (gone ? ' (' + gone + ' that were there are gone)' : '');
    if (traceMode(ctx) === 'farm') {
      const request = path.join(ctx.W, 'trace.request.json');
      const was = readJson(request);
      const asks = { ep: ctx.ep, lang: ctx.lang, cy: path.join(ctx.W, 'cy'), plates, export: exportHash(ctx), ...wanted, ...(passes ? { passes: true } : {}) };
      // a request that asks for the same thing keeps its id, so the farm does not see a new one at every call
      // ... but plates that were there and are gone (the farm had answered, and they were taken away or lost) are a NEW ask: the farm
      // has already served the old id, and would answer the same id with nothing
      const sameAsk0 = !!was && Object.keys(asks).every(k => JSON.stringify(was[k]) === JSON.stringify(asks[k])) && !!was.passes === !!asks.passes;
      const again = sameAsk0 && ((Number.isFinite(was.have) && seen.have < was.have) || !!was.answered_at);
      const sameAsk = sameAsk0 && !again;
      writeWhole(request, JSON.stringify({ request: sameAsk ? was.request : crypto.randomBytes(6).toString('hex'), ...(sameAsk ? (was.replaces ? { replaces: was.replaces } : {}) : (was && was.request ? { replaces: was.request } : {})), ...asks, frames: seen.frames, have: seen.have,
        at: sameAsk ? was.at : rules.stamp(), seen_at: rules.stamp() }, null, 1));
      return { needs: { what: 'farm', why, request: short(request), then: 'when the plates are in ' + short(dir) + ', run next again' } };
    }
    if (!ctx.M.blender || (path.isAbsolute(ctx.M.blender) && !fs.existsSync(ctx.M.blender))) {
      throw new Failed('Blender is not where machine.json says ("blender": ' + ctx.M.blender + '): run tools/doctor.cjs');
    }
    fs.mkdirSync(dir, { recursive: true });
    return { job: { name: 'trace', cmd: [...node('tools/lock.cjs', 'run', '--name=trace', '--owner=' + ctx.ep + ' ' + ctx.lang, '--queue', ...lockDirArg(ctx), '--'),
      ...traceCommand(ctx, wanted, dir, 1, { passes, plain: small }), ...extraArgs(ctx, 'trace')] },
    note: why + ' at ' + wanted.samples + ' samples' + (passes ? ', with passes' : ''), mark: { dir, tier: wanted, passes, ...lockMark(ctx, 'trace') } };
  },
  // A reduced size is for looking: its frames are in their own folder, the page never shows them, and the film goes on
  // only at a full-size tier.
  lookOnly(ctx, wanted, dir, seen) {
    return { needs: { what: 'tier', why: 'tier ' + wanted.tier + ' is ' + wanted.scale + ' % size: its ' + seen.frames + ' frames are in ' + short(dir)
      + ' to look at. The page shows only full-size plates, so the film goes on at a full-size tier', dir: short(dir), then: self(ctx, 'next', ...fullSizeAsk(ctx)) } };
  },
  finish(ctx, entry) {
    const plates = platesOf(ctx);
    if (entry.kind === 'variant') {
      const r = lastJson(jobLog(entry.job)) || {};
      if (!r.ok) {
        throw new Failed('the variant ended without its frames: ' + (r.error || r.refused || 'no result line'));
      }
      ctx.S.variant.now = { ...entry.look, at: rules.stamp() };
      delete ctx.S.variant_refused;
      const seen = seePlates(ctx, true, plates);
      const note = (r.frames || 0) + ' plates recoloured' + (r.copied ? ' and ' + r.copied + ' copied' : '') + (r.skipped ? ', ' + r.skipped + ' already there' : '') + ' for the theme ' + entry.look.theme
        + ', from the plates traced under ' + ctx.S.variant.base.theme.theme + ' (kept in ' + short(ctx.S.variant.base.dir) + ')';
      if (seen.have === seen.frames) {
        return { done: true, note, out: { have: seen.have, frames: seen.frames } };
      }
      // what the variant could not make (frames traced without passes) is traced now, under the theme as it is
      ctx.log('trace: ' + note + '; ' + (seen.frames - seen.have) + ' frames are left to trace');
      const wanted = tierOf(ctx);
      if (traceMode(ctx) === 'farm') {
        return stage.trace.start(ctx, null, entry.inputs, { state: 'todo' });
      }
      return { job: { name: 'trace', cmd: [...node('tools/lock.cjs', 'run', '--name=trace', '--owner=' + ctx.ep + ' ' + ctx.lang, '--queue', ...lockDirArg(ctx), '--'),
        ...traceCommand(ctx, wanted, plates, 1, {}), ...extraArgs(ctx, 'trace')] }, mark: { dir: plates, tier: wanted, passes: false, ...lockMark(ctx, 'trace') } };
    }
    const dir = entry.dir || plates;
    const seen = seePlates(ctx, true, dir);
    if (seen.have !== seen.frames) {
      throw new Failed('the trace ended with ' + seen.have + ' of ' + seen.frames + ' plates: run next --retry to go on (a frame already traced is not traced again)');
    }
    if (entry.passes && seen.passes < seen.frames) {
      throw new Failed('the trace ended with the passes of ' + seen.passes + ' of ' + seen.frames + ' plates: run next --retry to go on');
    }
    if (dir !== plates) {
      return stage.trace.lookOnly(ctx, entry.tier || tierOf(ctx), dir, seen);
    }
    noteTraced(ctx);
    return { done: true, note: 'all ' + seen.frames + ' plates traced at ' + ctx.S.trace.samples + ' samples' + (entry.passes ? ', with passes' : ''), out: { have: seen.have, frames: seen.frames } };
  },
  // a variant that refused while it ran (marks in view, which only the pictures show): the driver refuses with its reason
  explain(ctx, entry, status) {
    const r = lastJson(jobLog(entry.job));
    if (entry.kind === 'variant' && r && r.refused) {
      ctx.S.variant_refused = { for: entry.key, why: String(r.refused).slice(0, 600), at: rules.stamp() };
      setEntry(ctx, 'trace', { state: 'todo' });
      rules.refuse(ctx.S.variant_refused.why + '. This look cannot be made from the traced plates as they are. To trace it: ' + self(ctx, 'next', '--variant=trace')
        + ' (or allow it: project.json "pipeline": {"args": {"variant": ["--allow-marks"]}})');
    }
    return (r && (r.error || r.refused)) || status.last;
  },
};

stage.manifest = {
  off: noPlates,
  inputs: ctx => sha(exportHash(ctx), JSON.stringify(ctx.S.stages.trace.out || null)),
  // done, and the manifests are still there: a shot's folder that holds plates and no manifest.json (taken away, or the
  // folder put back by hand) makes the stage stale, and the page is told again which plates it may show
  missing(ctx) {
    const plates = platesOf(ctx);
    return platesListed(ctx, plates).shots.filter(id => !fs.existsSync(path.join(plates, id, 'manifest.json')));
  },
  fresh: ctx => stage.manifest.missing(ctx).length === 0,
  stale(ctx) {
    const m = stage.manifest.missing(ctx);
    return m.length ? 'the manifest of ' + m.length + ' shots (' + m.slice(0, 4).join(', ') + (m.length > 4 ? ', ...' : '') + ') is no longer in the plates folder: next writes them again' : null;
  },
  start(ctx) {
    const seen = seePlates(ctx);
    const plates = platesOf(ctx);
    const key = m => m ? JSON.stringify([m.id, m.f0, m.n, m.have]) : null;
    let stale = 0;
    for (const shot of fs.existsSync(seen.seen) ? fs.readdirSync(seen.seen) : []) {
      if (key(readJson(path.join(seen.seen, shot, 'manifest.json'))) !== key(readJson(path.join(plates, shot, 'manifest.json')))) {
        stale++;
      }
    }
    if (!stale) {
      return { done: true, note: 'the plates\' manifests are current (' + seen.have + ' of ' + seen.frames + ' frames)', out: { have: seen.have, frames: seen.frames, written: 0 } };
    }
    const r = inline(ctx, python(ctx, 'cycles/manifest.py', ctx.ep, ctx.lang, '--project=' + treeProject(ctx), '--complete'), 'manifest.py --complete');
    if (r.code !== 0) {
      throw new Failed('the manifests could not be written (cycles/manifest.py --complete): ' + r.err);
    }
    return { done: true, note: stale + ' manifests written', out: { have: seen.have, frames: seen.frames, written: stale } };
  },
};

// Where the machine's locks are, for this call and for the jobs it starts (the same folder, said to each of them).
const lockDirOf = ctx => locks.lockDir({ dir: ctx.opt['lock-dir'] });
const lockDirArg = ctx => ['--dir=' + lockDirOf(ctx)];
const lockMark = (ctx, name) => ({ lock: { name, dir: lockDirOf(ctx) } });
// A job that waits may be waiting behind a lock that nobody will give back (its holder was killed, or works on another
// computer). The driver clears no lock; it says who holds it and what a person can do. Nothing when the job itself holds
// the lock, or when no stage of this kind takes one.
function lockNote(ctx, id, entry) {
  const l = entry && entry.lock;
  if (!l || !l.name || !l.dir) {
    return undefined;
  }
  const d = locks.describe(l.name, l.dir);
  const mine = ctx.ep + ' ' + ctx.lang;
  if (!d.held || (d.owner && (d.owner === mine || d.owner.startsWith(mine + ' ')) && d.alive === true)) {
    return undefined;
  }
  return d.alive === true ? { name: l.name, held_by: d.owner } : { name: l.name, held_by: d.owner || null, alive: d.alive, advice: d.advice };
}
// What the frames in the frames folder were drawn from: the page, plates and pixel ratio of the capture that BEGAN last
// (capture.begun.json), or, for a film captured before that record existed, of the last one that ended (capture.json).
const begunFile = ctx => path.join(ctx.W, 'capture.begun.json');
// The decision, apart from any file. of: that record or null; page, pr: what would be drawn now; have: frames are there.
// A different plate at the same quality needs captura.cjs to check each frame, with its stamps intact.
function capturePlan(of, page, pr, have, plates, generation, qualityChanged) {
  const reuse = !!of && of.page === page && of.pr === pr && !qualityChanged;
  const same = reuse && (!of.plates || of.plates === plates) && (!of.generation || of.generation === generation);
  return { same, reset: !reuse && !!have };
}
// Accepting existing plates with --mix does not make them the newly requested quality.
const captureQuality = ctx => noPlates(ctx) ? undefined : ctx.S.stages.trace?.mixed ? ctx.S.trace : tierOf(ctx);
function qualityChanged(ctx) {
  const now = captureQuality(ctx);
  return !!now && !!ctx.S.captureQuality && !sameTier(ctx.S.captureQuality, now);
}
function platesHash(ctx) {
  if (noPlates(ctx)) return 'none';
  if (!ctx.plateGeneration) {
    platesListed(ctx, platesOf(ctx), tierOf(ctx));
  }
  if (!ctx.S.plateBase) ctx.S.plateBase = ctx.plateGeneration;
  const changed = ctx.S.plateBase !== ctx.plateGeneration;
  return sha(JSON.stringify(ctx.S.stages.manifest.out || null), exportHash(ctx), ...(changed ? [ctx.plateGeneration] : []));
}
function framesThere(ctx, range) {
  const how = readJson(path.join(framesDir(ctx), 'frames.json'), {});
  let names;
  try {
    names = new Set(fs.readdirSync(framesDir(ctx)));
  } catch (e) {
    return { all: false, plate: false };
  }
  let all = true;
  let plate = true;
  for (let f = range.from; f < range.to; f++) {
    if (!how[f] || !names.has('f_' + String(f).padStart(5, '0') + '.jpg')) {
      all = false;
      break;
    }
    plate = plate && how[f] === 'p';
  }
  return { all, plate: all && plate };
}
stage.capture = {
  inputs: ctx => sha(pageHash(ctx), platesHash(ctx), JSON.stringify(ctx.S.options.window || null), ctx.cfg.pr || 2),
  outputs: ctx => [path.join(ctx.W, 'capture.json')],
  fresh: ctx => !qualityChanged(ctx) && framesThere(ctx, frameRange(ctx)).all,
  start(ctx) {
    const range = frameRange(ctx);
    const pr = ctx.cfg.pr || 2;
    const begun = readJson(begunFile(ctx));
    const previous = readJson(path.join(ctx.W, 'capture.json'));
    const plates = platesHash(ctx);
    const of = begun ? { ...begun, plates: begun.plates || previous?.plates } : previous;
    const plan = capturePlan(of, pageHash(ctx), pr, fs.existsSync(framesDir(ctx)), plates, ctx.plateGeneration, qualityChanged(ctx));
    const there = framesThere(ctx, range);
    if (plan.same && there.plate) {
      // nothing would be drawn: no job, and no wait behind another film's capture
      return stage.capture.finish(ctx, null, null, { frames: range.to - range.from, captured: 0, plate: range.to - range.from, raster: 0 });
    }
    // The page changed, or what the frames were drawn from is on no record: no frame that is there counts. Their stamps are
    // put aside (never a blanket --force), so every frame is drawn again ONCE: a capture that is stopped half way, by a
    // crash or a kill, goes on from the frames it drew and stamped instead of starting the film again.
    if (plan.reset) {
      const stamps = path.join(framesDir(ctx), 'frames.json');
      if (fs.existsSync(stamps)) {
        fs.renameSync(stamps, path.join(framesDir(ctx), 'frames.before.json'));
      }
    }
    ctx.S.captureQuality = captureQuality(ctx);
    writeWhole(begunFile(ctx), JSON.stringify({ page: pageHash(ctx), pr, plates, generation: ctx.plateGeneration, at: rules.stamp() }, null, 1));
    const cmd = [...node('tools/lock.cjs', 'run', '--name=capture', '--owner=' + ctx.ep + ' ' + ctx.lang, '--queue', ...lockDirArg(ctx), '--'),
      ...node('tools/captura.cjs', ctx.ep, '--lang=' + ctx.lang, '--project=' + treeProject(ctx), '--from=' + range.from, '--to=' + range.to,
        '--workers=' + (ctx.cfg.workers || 3), '--pr=' + pr, ...extraArgs(ctx, 'capture'))];
    return { job: { name: 'capture', cmd }, note: (range.to - range.from) + ' frames' + (plan.reset ? ', all drawn again (the page changed)' : ''), mark: lockMark(ctx, 'capture') };
  },
  finish(ctx, entry, status, given) {
    const range = frameRange(ctx);
    const r = given || lastJson(jobLog(entry.job));
    if (!r || r.error || typeof r.captured !== 'number') {
      throw new Failed('the capture printed no result' + (r && r.error ? ': ' + r.error : ''));
    }
    if (!framesThere(ctx, range).all) {
      throw new Failed('the capture ended with frames missing between ' + range.from + ' and ' + range.to);
    }
    if (!given) delete ctx.plateGeneration;
    const plates = platesHash(ctx);
    const begun = readJson(begunFile(ctx));
    if ((begun?.plates && begun.plates !== plates) || (begun?.generation && begun.generation !== ctx.plateGeneration)) {
      throw new Failed('the plates changed during capture: run next --retry');
    }
    writeWhole(path.join(ctx.W, 'capture.json'), JSON.stringify({ page: pageHash(ctx), plates, from: range.from, to: range.to, pr: ctx.cfg.pr || 2,
      plate: r.plate, raster: r.raster, stamps: fileHash(ctx, path.join(framesDir(ctx), 'frames.json')) }, null, 1));
    return { done: true, note: r.captured + ' of ' + r.frames + ' frames captured (' + r.plate + ' over plates, ' + r.raster + ' raster)', out: { frames: r.frames, captured: r.captured, plate: r.plate, raster: r.raster } };
  },
  explain: (ctx, entry, status) => {
    const r = lastJson(jobLog(entry.job));
    return r && r.error ? r.error : r && r.refused ? r.refused : status.last;
  },
};

stage.recapture = {
  inputs: ctx => sha(fileHash(ctx, path.join(ctx.W, 'capture.json'))),
  start(ctx) {
    const range = frameRange(ctx);
    // the second capture draws with what the first drew with: the same pixel ratio, the same extra arguments
    const more = extraArgs(ctx, 'capture');
    return { job: { name: 'recapture', cmd: node('tools/recapture.cjs', ctx.ep, '--lang=' + ctx.lang, '--project=' + treeProject(ctx), '--from=' + range.from, '--to=' + range.to,
      '--pr=' + (ctx.cfg.pr || 2), ...(more.length ? ['--capture-args=' + JSON.stringify(more)] : []), '--lock-dir=' + lockDirOf(ctx), ...extraArgs(ctx, 'recapture')) }, mark: lockMark(ctx, 'capture') };
  },
  finish(ctx, entry) {
    const r = lastJson(jobLog(entry.job));
    if (!r || !Array.isArray(r.found) || r.left.length) {
      throw new Failed('the frame check gave no clean result');
    }
    return { done: true, note: r.found.length ? r.found.length + ' runs found: ' + r.cleared.length + ' cleared by a second capture, ' + r.held.length + ' held (see repairs.json)' : 'no frame that does not belong',
      out: { found: r.found.length, cleared: r.cleared.length, held: r.held.length } };
  },
  explain(ctx, entry, status) {
    const r = lastJson(jobLog(entry.job));
    return r && Array.isArray(r.left) && r.left.length ? 'frames still do not belong after a second capture: ' + r.left.map(([f, k]) => f + 'x' + k).join(' ') + ' (moved frames are in ' + short(r.bad_dir) + ')'
      : r && r.error ? r.error : status.last;
  },
};

stage.sound = {
  inputs: ctx => sha(pageHash(ctx), 'sound'),
  outputs: ctx => [path.join(ctx.W, 'sfx.json'), path.join(ctx.W, 'sfx.wav')],
  start: ctx => ({ job: { name: 'sound', cmd: node('tools/sonido.cjs', ctx.ep, '--lang=' + ctx.lang, '--project=' + treeProject(ctx), ...extraArgs(ctx, 'sound')) } }),
  finish(ctx, entry) {
    const r = lastJson(jobLog(entry.job)) || {};
    return { done: true, note: (r.cues === undefined ? '' : r.cues + ' cues, ') + 'sfx.wav written', out: { cues: r.cues } };
  },
};

const finishHash = ctx => sha(JSON.stringify(ctx.P.cfg.finish || null), JSON.stringify(patchesOf(ctx)), JSON.stringify(ctx.S.options.window || null),
  fileHash(ctx, treeFile(ctx, ctx.lang, 'time.json')), fileHash(ctx, treeFile(ctx, 'plan.json')));
function encodeFiles(ctx, result) {
  const chat = path.join(stageDir(ctx), filmName(ctx) + '_chat.mp4');
  const files = [result.mp4, result.srt].filter(f => f && fs.existsSync(f));
  if ((result.files || []).some(item => item.file === chat)) files.push(chat);
  return files;
}
stage.encode = {
  inputs: ctx => sha(fileHash(ctx, path.join(ctx.W, 'capture.json')), fileHash(ctx, path.join(ctx.W, 'repairs.json')), fileHash(ctx, path.join(ctx.W, 'voz.wav')),
    fileHash(ctx, path.join(ctx.W, 'sfx.wav')), finishHash(ctx), JSON.stringify(extraArgs(ctx, 'encode'))),
  outputs: ctx => (ctx.S.stages.encode.out || {}).files || [path.join(stageDir(ctx), 'missing')],
  start(ctx) {
    const range = frameRange(ctx);
    const w = ctx.S.options.window;
    fs.mkdirSync(stageDir(ctx), { recursive: true });
    const cut = w ? ['--from=' + range.from / range.fps, '--len=' + (range.to - range.from) / range.fps, '--no-chat'] : [];
    return { job: { name: 'encode', cmd: python(ctx, 'tools/encode.py', ctx.ep, ctx.lang, '--project=' + treeProject(ctx), '--out=' + stageDir(ctx), '--name=' + filmName(ctx), ...cut, ...extraArgs(ctx, 'encode')) } };
  },
  finish(ctx, entry) {
    const r = lastJson(jobLog(entry.job));
    if (!r || !r.mp4 || !fs.existsSync(r.mp4)) {
      throw new Failed('the encode printed no film');
    }
    const files = encodeFiles(ctx, r);
    record(ctx, 'encode', files, { inputs: entry.inputs, page: pageHash(ctx), window: ctx.S.options.window || null });
    return { done: true, note: files.length + ' files in ' + short(stageDir(ctx)) + ', mix ' + r.lufs + ' LUFS', out: { files, patches: r.patches, lufs: r.lufs, sha: files.map(f => fileHash(ctx, f, true)), sha256: files.map(digestFile) } };
  },
};

stage.subtitles = {
  inputs: ctx => sha(finishHash(ctx), fileHash(ctx, path.join(stageDir(ctx), filmName(ctx) + '.srt'))),
  start(ctx) {
    const scratch = path.join(ctx.W, 'subs_now');
    const name = filmName(ctx);
    const r = inline(ctx, python(ctx, 'tools/subs.py', ctx.ep, ctx.lang, '--project=' + treeProject(ctx), '--out=' + scratch, '--name=' + name), 'subs.py');
    if (r.code !== 0 || !r.json) {
      throw new Failed('subs.py failed: ' + r.err);
    }
    const mine = path.join(stageDir(ctx), name + '.srt');
    if (!fs.existsSync(mine) || !fs.readFileSync(mine).equals(fs.readFileSync(path.join(scratch, name + '.srt')))) {
      throw new Failed('the subtitle file in the stage folder is not what the film\'s clock gives now (' + short(mine) + ')');
    }
    return { done: true, note: r.json.cues + ' cues, the same as the clock gives now', out: { cues: r.json.cues } };
  },
};

const musicBed = ctx => ctx.P.cfg.finish && ctx.P.cfg.finish.music && ctx.P.cfg.finish.music.bed;
// Keep the established stage hash. Track the actual command and bed separately.
function musicSource(ctx) {
  const args = extraArgs(ctx, 'music');
  const bed = args.filter(a => a.startsWith('--bed=')).pop();
  const file = bed ? path.resolve(lib.ENGINE, bed.slice(6)) : path.resolve(ctx.P.file ? path.dirname(ctx.P.file) : ctx.P.root, musicBed(ctx));
  return { file, args, sha256: fs.existsSync(file) && fs.statSync(file).isFile() ? digestFile(file) : null };
}
stage.music = {
  off: ctx => !musicBed(ctx) ? 'the project has no music bed (finish.music.bed)' : ctx.S.options.window ? 'not for a window build' : null,
  inputs: ctx => sha(JSON.stringify(ctx.P.cfg.finish.music), ...(ctx.S.stages.encode.out.sha || [])),
  fresh(ctx) {
    const e = ctx.S.stages.music;
    const source = musicSource(ctx);
    if (!source.sha256) return false;
    if (!e.out.source) {
      // Older builds have no bed digest. The job log has the command, and a newer bed is stale.
      if (fs.statSync(source.file).mtimeMs > fs.statSync(e.out.files[0]).mtimeMs) return false;
      const log = path.join(ctx.W, 'pipeline.log');
      if (fs.existsSync(log)) {
        const last = fs.readFileSync(log, 'utf8').split(/\r?\n/).reverse().find(l => l.includes('musica.py ') && l.includes(' --to='));
        if (last && !last.endsWith(['--to=' + e.out.files[0], ...source.args].join(' '))) return false;
      }
      e.out.source = source;
      if (ctx.verb !== 'status') ctx.save();
    }
    return JSON.stringify(source) === JSON.stringify(e.out.source);
  },
  outputs: ctx => (ctx.S.stages.music.out || {}).files || [path.join(stageDir(ctx), 'missing')],
  start(ctx) {
    const name = filmName(ctx);
    fs.mkdirSync(path.join(stageDir(ctx), 'music'), { recursive: true });
    return { mark: { source: musicSource(ctx) }, job: { name: 'music', cmd: python(ctx, 'tools/musica.py', ctx.ep, ctx.lang, '--project=' + treeProject(ctx), '--film=' + path.join(stageDir(ctx), name + '.mp4'),
      '--to=' + path.join(stageDir(ctx), 'music', name + '.mp4'), ...extraArgs(ctx, 'music')) } };
  },
  finish(ctx, entry) {
    const r = lastJson(jobLog(entry.job));
    if (!r || !r.out || !fs.existsSync(r.out)) {
      throw new Failed('musica.py printed no film');
    }
    if (r.subtitles_identical !== true || r.picture_identical !== true) {
      throw new Failed('the music step changed the picture or the subtitles (picture_identical ' + r.picture_identical + ', subtitles_identical ' + r.subtitles_identical + ')');
    }
    const source = musicSource(ctx);
    if (entry.source !== undefined && (!source.sha256 || JSON.stringify(source) !== JSON.stringify(entry.source))) {
      throw new Failed('the music bed or arguments changed while the music was being made');
    }
    record(ctx, 'music', [r.out], { inputs: entry.inputs, film: path.join(stageDir(ctx), filmName(ctx) + '.mp4') });
    return { done: true, note: 'music laid under the film: ' + r.loudness + ' LUFS, ' + r.length + ' s', out: { files: [r.out], loudness: r.loudness, source, sha256: [digestFile(r.out)] } };
  },
};

stage.patches = {
  inputs: ctx => sha(JSON.stringify(patchesOf(ctx)), ctx.S.stages.encode.inputs),
  start(ctx) {
    const listed = patchesOf(ctx).length;
    const applied = ctx.S.stages.encode.out.patches;
    if (listed !== applied) {
      throw new Failed('the project lists ' + listed + ' patches for ' + ctx.ep + ' ' + ctx.lang + ' and the encode applied ' + applied + ': encode again');
    }
    return { done: true, note: listed ? listed + ' patches listed, all applied by the encode' : 'no patch listed for this film', out: { patches: listed } };
  },
};

stage.check = {
  inputs: ctx => sha(...(ctx.S.stages.encode.out.sha || []), fileHash(ctx, path.join(ctx.W, 'capture.json')), fileHash(ctx, path.join(ctx.W, 'repairs.json')),
    fileHash(ctx, path.join(ctx.W, 'sfx.json')), finishHash(ctx), JSON.stringify(extraArgs(ctx, 'check'))),
  fresh(ctx) {
    ctx.checkedFiles = verifiedFiles(ctx, finishedStages);
    return !!ctx.checkedFiles;
  },
  outputs: ctx => (ctx.S.stages.check.out || {}).files || [path.join(stageDir(ctx), 'missing')],
  start(ctx) {
    const w = ctx.S.options.window;
    const name = filmName(ctx);
    return { job: { name: 'check', cmd: python(ctx, 'tools/check.py', ctx.ep, ctx.lang, '--project=' + treeProject(ctx), '--file=' + path.join(stageDir(ctx), name + '.mp4'),
      '--out=' + stageDir(ctx), ...(w ? ['--window=' + w.join(','), '--cut'] : []), ...extraArgs(ctx, 'check')) } };
  },
  finish(ctx, entry) {
    const r = lastJson(jobLog(entry.job));
    if (!r || r.ok !== true) {
      throw new Failed('check.py did not say ok');
    }
    // the film that was checked is the film that was encoded: nothing changed it in between
    if (!verifiedFiles(ctx, ['encode', 'music'])) {
      throw new Failed('a finished file changed between the encode and the check');
    }
    const name = filmName(ctx);
    const files = [name + '_check.txt', name + '_sheet.jpg'].map(f => path.join(stageDir(ctx), f)).filter(f => fs.existsSync(f));
    if (!files.length || !fs.existsSync(files[0])) {
      throw new Failed('check.py wrote no check file');
    }
    record(ctx, 'check', files, { inputs: entry.inputs, notes: (r.notes || []).length });
    return { done: true, note: 'the finished file passes its checks (' + (r.notes || []).length + ' notes)', out: { files, notes: (r.notes || []).length, sha256: files.map(digestFile) } };
  },
  explain(ctx, entry, status) {
    const r = lastJson(jobLog(entry.job));
    return r && Array.isArray(r.problems) && r.problems.length ? 'check.py: ' + r.problems.slice(0, 3).join(' | ').slice(0, 300) : status.last;
  },
};

stage.deliver = {
  off: ctx => ctx.S.options.window ? 'a window build is a test: nothing is delivered' : null,
  inputs: ctx => sha(fileHash(ctx, path.join(ctx.W, 'gate.full.json')), (ctx.P.cfg.finish || {}).deliver || ''),
  outputs: ctx => { const o = (ctx.S.stages.deliver || {}).out || {}; return o.to ? (o.files || []).map(n => path.join(o.to, n)) : []; },
  start: ctx => ({ job: { name: 'deliver', cmd: python(ctx, 'tools/deliver.py', 'deliver', ctx.ep, ctx.lang, '--project=' + treeProject(ctx)) } }),
  finish(ctx, entry) {
    const r = lastJson(jobLog(entry.job));
    if (!r || !Array.isArray(r.delivered) || !r.delivered.length) {
      throw new Failed('deliver.py delivered nothing');
    }
    return { done: true, note: r.delivered.length + ' files delivered to ' + short(r.to) + ', each read back: ' + r.read, out: { to: r.to, files: r.delivered } };
  },
  explain(ctx, entry, status) {
    const r = lastJson(jobLog(entry.job));
    return r && (r.refused || r.error) ? (r.refused || r.error) : status.last;
  },
};

// ================================================================ the walk
const entryOf = (ctx, id) => ctx.S.stages[id] || (ctx.S.stages[id] = { state: 'todo' });
function setEntry(ctx, id, fields) {
  ctx.S.stages[id] = { ...fields, at: rules.stamp() };
  ctx.save();
}
// Is this stage done, on these very inputs, with its files there?
function isFresh(ctx, id, inputs) {
  const e = ctx.S.stages[id];
  if (!e || e.state !== 'done' || e.inputs !== inputs) {
    return false;
  }
  const st = stage[id];
  if (st.outputs && !st.outputs(ctx).every(f => fs.existsSync(f))) {
    return false;
  }
  return !st.fresh || st.fresh(ctx);
}
// Reads the options of this call into a copy of the film's own and returns it; a wrong option is an error here, before
// anything runs. The copy becomes the film's options only after a job that was running has been judged: that job was
// started under the options as they were (a capture of a window is whole when its window is, not when the film is).
// Until then they are kept in the state as "wanted", so an option given in a call that ends waiting is not lost.
function takeOptions(ctx) {
  const o = ctx.opt;
  const S = { options: JSON.parse(JSON.stringify(ctx.S.wanted || ctx.S.options)) };
  if (o.window !== undefined) {
    if (o.window === 'off') {
      delete S.options.window;
    } else {
      const w = String(o.window).split(',').map(Number);
      if (w.length !== 2 || !w.every(Number.isFinite) || w[0] < 0 || w[1] <= w[0]) {
        throw new Error('--window=<from>,<to> in seconds, with from < to (or --window=off)');
      }
      S.options.window = w;
    }
  }
  if (o.tier !== undefined) {
    S.options.tier = tiers.resolve(o.tier).tier;       // an alias is kept as the tier it names; a name the table lacks is an error
    delete S.options.samples;
  }
  if (o.passes !== undefined) {
    if (o.passes === 'off') {
      delete S.options.passes;
    } else {
      S.options.passes = true;
    }
  }
  if (o.samples !== undefined) {
    // the table's own range (cycles/tiers.json, read by the farm too): a count the farm would refuse is refused here
    const n = o.samples === true ? NaN : Number(o.samples);
    const [low, high] = tiers.LIMITS.samples;
    if (!Number.isInteger(n) || n < low || n > high) {
      throw new Error('--samples is a whole number from ' + low + ' to ' + high);
    }
    S.options.samples = n;
  }
  if (o.preview !== undefined) {
    if (![...PREVIEWS, 'off'].includes(o.preview)) {
      throw new Error('--preview=' + PREVIEWS.join(', --preview=') + ' or --preview=off (the preview tiers of cycles/tiers.json)');
    }
    if (o.preview === 'off') {
      delete S.options.preview;
    } else {
      S.options.preview = o.preview;
    }
  }
  return S.options;
}
const waitSeconds = ctx => {
  const n = ctx.opt.wait === undefined ? 20 : Number(ctx.opt.wait);
  if (!Number.isFinite(n) || n < 0 || n > 540) {
    throw new Error('--wait is a number of seconds from 0 to 540');
  }
  return n;
};
const line = (ctx, more) => ({ ep: ctx.ep, lang: ctx.lang, ran: ctx.ran, ...more, ...(ctx.S.options.window ? { window: ctx.S.options.window } : {}) });

// Applies what a stage answered. Returns null to go on with the next stage, or the result line that ends the call.
async function settle(ctx, id, inputs, answer, entry) {
  const st = stage[id];
  for (;;) {
    if (answer.done) {
      setEntry(ctx, id, { state: 'done', inputs, note: answer.note, out: answer.out || {}, ...(answer.mixed ? { mixed: true } : {}), ...(entry && entry.sheets_for ? { sheets_for: entry.sheets_for } : {}) });
      ctx.log(id + ': done. ' + (answer.note || ''));
      if (!answer.quiet) {
        ctx.ran.push(id);
        say(id + ': ' + (answer.note || 'done'));
      }
      return null;
    }
    if (answer.needs) {
      setEntry(ctx, id, { state: 'needs', inputs, needs: answer.needs, ...(answer.evidence ? { evidence: answer.evidence } : {}), ...(entry && entry.sheets_for ? { sheets_for: entry.sheets_for } : {}) });
      ctx.log(id + ': needs ' + JSON.stringify(answer.needs));
      say(id + ': stopped, it needs ' + answer.needs.what);
      return [line(ctx, { at: id, needs: answer.needs }), 0];
    }
    // a job
    const job = jobStart(ctx, ctx.ep + '-' + ctx.lang + '-' + answer.job.name, answer.job.cmd);
    entry = { state: 'running', inputs, job, started: new Date().toISOString(), ...(answer.mark || {}) };
    setEntry(ctx, id, entry);
    say(id + ': started as job ' + job.id);
    const status = jobWait(job, waitSeconds(ctx));
    if (status.state === 'running') {
      return [line(ctx, { at: id, waiting: { stage: id, job: short(job.dir), progress: status.progress || undefined, lock: lockNote(ctx, id, entry) } }), 3];
    }
    answer = await afterJob(ctx, id, entry, status);
    if (answer.failed) {
      return [line(ctx, { at: id, failed: answer.failed }), 1];
    }
  }
}
// A job ended: the stage's own finish says what that means. Returns {done} | {needs} | {job} | {failed}.
async function afterJob(ctx, id, entry, status) {
  const st = stage[id];
  try {
    if (status.state !== 'done') {
      const why = st.explain ? await st.explain(ctx, entry, status) : status.last;
      throw new Failed(String(why || 'the job ' + status.state).slice(0, 400));
    }
    return await st.finish(ctx, entry, status);
  } catch (e) {
    if (e.refused) {
      throw e;
    }
    const why = String(e.message).slice(0, 400);
    setEntry(ctx, id, { state: 'failed', inputs: entry.inputs, why, job: entry.job });
    ctx.log(id + ': FAILED. ' + why + (e instanceof Failed ? '' : '\n' + e.stack));
    say(id + ': FAILED. ' + why);
    return { failed: { stage: id, why, log: short(path.join(entry.job.dir, 'log.txt')) } };
  }
}

async function advance(ctx) {
  waitSeconds(ctx);                                    // a wrong --wait is an error before anything runs, not after a job started
  const prior = ctx.S.wanted || ctx.S.options;
  const wanted = takeOptions(ctx);
  // a tier (or a count of samples) that this call asks for and the film did not have: what the film had is kept until
  // the trace stage takes the new one. If it refuses, the film's options go back (refuseTier)
  if ((wanted.tier !== prior.tier || wanted.samples !== prior.samples) && ctx.S.tier_before === undefined) {
    ctx.S.tier_before = { tier: prior.tier === undefined ? null : prior.tier, samples: prior.samples === undefined ? null : prior.samples };
  }
  const until = ctx.opt.until;
  if (ctx.verb === 'run' && !until) {
    throw new Error('run needs --until=<stage> (stages: ' + STAGES.join(', ') + ')');
  }
  if (until && !STAGES.includes(until)) {
    throw new Error('no such stage: ' + until + ' (stages: ' + STAGES.join(', ') + ')');
  }
  ctx.S.wanted = wanted;                               // every option of the call is right: from here on things are done
  ctx.save();
  // 1. a job that was running: one stage at a time works on a film
  for (const id of STAGES) {
    const e = ctx.S.stages[id];
    if (!e || e.state !== 'running') {
      continue;
    }
    if (!e.job || !e.job.dir) {
      setEntry(ctx, id, { state: 'todo' });            // a record of a job without the job: the stage is done again
      continue;
    }
    const status = jobWait(e.job, waitSeconds(ctx));
    if (status.state === 'running') {
      return [line(ctx, { at: id, waiting: { stage: id, job: short(e.job.dir), progress: status.progress || undefined, lock: lockNote(ctx, id, e) } }), 3];
    }
    const answer = await afterJob(ctx, id, e, status);
    if (answer.failed) {
      return [line(ctx, { at: id, failed: answer.failed }), 1];
    }
    const end = await settle(ctx, id, e.inputs, answer, e);
    if (end) {
      return end;
    }
  }
  // 2. every stage in order, under the options of this call: skip what is done on its current inputs, do the rest
  ctx.S.options = ctx.S.wanted;
  delete ctx.S.wanted;
  ctx.save();
  for (const id of STAGES) {
    const st = stage[id];
    const off = st.off ? st.off(ctx) : null;
    if (off) {
      if (!ctx.S.stages[id] || ctx.S.stages[id].state !== 'off' || ctx.S.stages[id].why !== off) {
        setEntry(ctx, id, { state: 'off', why: off });
      }
      if (id === until) {
        break;
      }
      continue;
    }
    const inputs = await st.inputs(ctx);
    const e = entryOf(ctx, id);
    if (!isFresh(ctx, id, inputs)) {
      if (e.state === 'failed' && e.inputs === inputs && !ctx.opt.retry) {
        return [line(ctx, { at: id, failed: { stage: id, why: e.why, again: 'it runs again when what it is made from changes, or with --retry' } }), 1];
      }
      let answer;
      try {
        answer = await st.start(ctx, e.inputs === inputs ? e : null, inputs, e);
      } catch (err) {
        if (err.refused) {
          throw err;
        }
        const why = String(err.message).slice(0, 400);
        setEntry(ctx, id, { state: 'failed', inputs, why });
        ctx.log(id + ': FAILED. ' + why + (err instanceof Failed ? '' : '\n' + err.stack));
        say(id + ': FAILED. ' + why);
        return [line(ctx, { at: id, failed: { stage: id, why } }), 1];
      }
      const end = await settle(ctx, id, inputs, answer, { ...(answer.mark || {}), ...(e.sheets_for ? { sheets_for: e.sheets_for } : {}) });
      if (end) {
        return end;
      }
    }
    if (id === until) {
      return [line(ctx, { done: true, until }), 0];
    }
  }
  return [line(ctx, { done: true }), 0];
}

// Where the film stands. Nothing is started, built or written.
async function status(ctx) {
  let at = null;
  let done = 0;
  let of = 0;
  let upstream = true;
  const info = {};
  for (const id of STAGES) {
    const st = stage[id];
    let off = null;
    try {
      off = st.off ? st.off(ctx) : null;
    } catch (e) {
      off = null;
    }
    if (off) {
      continue;
    }
    of++;
    const e = ctx.S.stages[id] || { state: 'todo' };
    if (at) {
      continue;
    }
    let fresh = false;
    if (upstream && e.state === 'done') {
      try {
        fresh = isFresh(ctx, id, await st.inputs(ctx));
      } catch (err) {
        fresh = false;
      }
    }
    if (fresh) {
      done++;
      continue;
    }
    at = id;
    upstream = false;
    info.state = e.state === 'done' ? 'stale' : e.state;
    if (e.state === 'done' && st.stale) {
      try {
        info.why = st.stale(ctx) || undefined;         // plates or manifests taken away since the stage was done
      } catch (err) {
        info.why = undefined;
      }
    }
    if (e.state === 'running' && !(e.job && e.job.dir)) {
      info.state = 'todo';
      info.next = self(ctx, 'next');
    } else if (e.state === 'running') {
      const j = jobWait(e.job, 0);
      info.job = short(e.job.dir);
      info.job_state = j.state;
      info.progress = j.progress || undefined;
      info.next = j.state === 'running' ? 'wait: ' + command(ctx, 'tools/job.cjs', ['wait', short(e.job.dir)], null) + ', then next' : 'run next: the job ended (' + j.state + ')';
      info.lock = j.state === 'running' ? lockNote(ctx, id, e) : undefined;
    } else if (e.state === 'needs') {
      info.needs = e.needs;
      info.next = e.needs.then || e.needs.brief || 'see needs';
    } else if (e.state === 'failed') {
      info.why = e.why;
      info.next = 'fix what it names (it runs again when its inputs change), or next --retry';
    } else {
      info.next = self(ctx, 'next');
    }
    if (id === 'order' && e.state !== 'running' && e.state !== 'failed') {
      info.why = 'the order of what the voice says was ' + (e.state === 'done' ? 'changed since it was reviewed' : 'never reviewed')
        + '; stages after it that are done stay as they are until it is approved';
    }
  }
  const out = { ep: ctx.ep, lang: ctx.lang, at: at || 'done', done, of, ...info };
  if (ctx.S.options.window) {
    out.window = ctx.S.options.window;
  }
  if (ctx.S.trace) {
    out.trace = { tier: ctx.S.trace.tier, samples: ctx.S.trace.samples };
  }
  if (ctx.S.variant && ctx.S.variant.now) {
    out.look = { theme: ctx.S.variant.now.theme, made_from: short(ctx.S.variant.base.dir) };
  }
  if (!at) {
    out.next = ctx.S.options.window ? 'a window build: nothing is delivered. --window=off builds the whole film' : 'nothing: the film is delivered';
  }
  say(ctx.ep + ' ' + ctx.lang + ': ' + (at ? 'at ' + at + ' (' + info.state + '), ' + done + ' of ' + of + ' stages done. Next: ' + info.next : 'every stage is done'));
  return [out, 0];
}

function reset(ctx) {
  const from = ctx.opt.from;
  if (!STAGES.includes(from)) {
    throw new Error('reset needs --from=<stage> (stages: ' + STAGES.join(', ') + ')');
  }
  const running = STAGES.find(id => ctx.S.stages[id] && ctx.S.stages[id].state === 'running' && ctx.S.stages[id].job && ctx.S.stages[id].job.dir && jobWait(ctx.S.stages[id].job, 0).state === 'running');
  if (running) {
    rules.refuse('the stage ' + running + ' is running as a job (' + ctx.S.stages[running].job.id + '): wait for it, or stop it with tools/job.cjs kill, before a reset');
  }
  const cleared = [];
  for (const id of STAGES.slice(STAGES.indexOf(from))) {
    if (ctx.S.stages[id] && !['todo', 'off'].includes(ctx.S.stages[id].state)) {
      cleared.push(id);
    }
    ctx.S.stages[id] = { state: 'todo', at: rules.stamp(), reset: true };
  }
  if (from === 'order') {
    fs.rmSync(orderOk(ctx), { force: true });          // asked for again by name; a reset from an earlier stage keeps it (it holds only for the same words in the same order)
  }
  if (STAGES.indexOf(from) <= STAGES.indexOf('review')) {
    if (!fs.existsSync(approvedFile(ctx))) approvals(ctx);  // keep the last round's proof before removing its record
    fs.rmSync(reviewOk(ctx), { force: true });         // a review of an earlier state of the film does not carry over
  }
  let note = 'files are kept; the stages run again at the next call';
  if (from === 'capture') {
    // capture again means draw again: without the record of what the frames were drawn from, none of them counts
    // (a reset from an earlier stage keeps the frames: they are drawn again only if the page comes out different)
    fs.rmSync(begunFile(ctx), { force: true });
    fs.rmSync(path.join(ctx.W, 'capture.json'), { force: true });
    note = 'every frame will be drawn again at the next call (the frames there are kept until then); the other files are kept';
  }
  ctx.save();
  ctx.log('reset from ' + from + ': ' + cleared.join(' '));
  return [{ ep: ctx.ep, lang: ctx.lang, reset: cleared, from, note }, 0];
}

// Reads a reviewer's answer (the brief asks for: first line `pass` or `findings`, then each finding marked `blocks` or
// `minor`). Returns why it is not a pass, or null. An answer that says pass and then lists a finding that blocks is not a
// pass, and neither is "pass": false.
function reviewRefusal(text, again = 'the new sheets') {
  const lines = String(text || '').trim().split(/\r?\n/);
  const first = lines[0] || '';
  const m = first.match(/^[^A-Za-z0-9]*pass(?:es|ed)?\b(.*)$/i);
  // "pass": false, pass: no, pass = 0 take the word back; "pass, no finding blocks" does not
  if (!m || /^[^A-Za-z0-9]*(?:(?:false|not|0|null|fail\w*)\b|no\b(?!\s+[A-Za-z]))/i.test(m[1])) {
    return 'the review does not begin with "pass" (' + JSON.stringify(first.slice(0, 80)) + '): fix its findings, run next again, and have ' + again + ' reviewed';
  }
  const negated = /\b(?:nothing(?:\s+here)?|none(?:\s+of\s+the\s+findings)?|no(?:\s+findings?(?:\s+that)?)?|not|never|nor)\s+block(?:s|ing|ed)?\b|\bblock(?:s|ing)?\s*:\s*none\b/gi;
  const blocking = [m[1], ...lines.slice(1)].filter(l => /\bblock(s|ing|ed)?\b/i.test(l.replace(negated, '')));
  if (blocking.length) {
    return 'the review says pass and then lists ' + blocking.length + ' finding' + (blocking.length > 1 ? 's' : '') + ' that block (' + JSON.stringify(blocking[0].trim().slice(0, 80))
      + '): a finding that blocks is fixed first. Fix it, run next again, and have ' + again + ' reviewed';
  }
  return null;
}

// The review step: a reviewer (a person, or a model given the brief) looked at the sheets and passed them. The driver never
// approves by itself, and there is no approval without the reviewer's answer on file.
async function approve(ctx) {
  const which = ctx.opt.stage === undefined ? 'review' : ctx.opt.stage;
  if (!['review', 'order'].includes(which)) {
    throw new Error('--stage=review (the pictures, the default) or --stage=order (the order of the story); --stage=' + which + ' is not understood');
  }
  if (which === 'order') {
    return approveOrder(ctx);
  }
  const e = ctx.S.stages.review;
  if (!e || e.state !== 'needs') {
    const waiting = ctx.S.stages.order && ctx.S.stages.order.state === 'needs' ? '; the order of the story is waiting for its own approval: approve --stage=order' : '';
    rules.refuse('the review of ' + ctx.ep + ' ' + ctx.lang + ' is not waiting for an approval (it is ' + (e ? e.state : 'todo') + '): run next first' + waiting);
  }
  if (!ctx.opt.by || !ctx.opt.report) {
    throw new Error('approve needs --by="<who looked>" and --report=<file with the reviewer\'s answer>');
  }
  const inputs = await stage.review.inputs(ctx);
  if (inputs !== e.inputs) {
    rules.refuse('the film changed since the sheets were made: run next again to make new sheets, then review those');
  }
  const report = path.resolve(ctx.opt.report);
  let text;
  try {
    text = fs.readFileSync(report, 'utf8');
  } catch (err) {
    rules.refuse('there is no review on file (' + report + '): an approval needs the reviewer\'s answer');
  }
  const no = reviewRefusal(text);
  if (no) {
    rules.refuse(no);
  }
  const dir = path.join(ctx.W, 'review');
  const R = readJson(path.join(dir, 'review.json'), { sheets: [] });
  const proof = sheetEvidence(ctx, R);
  if (!proof || (e.evidence !== undefined && proof.hash !== e.evidence)) {
    rules.refuse('a contact sheet or its tile list is missing or changed: run next to make new sheets');
  }
  const { sheets, shown } = proof;
  const base = path.join(ctx.W, 'reviews', rules.stamp().replace(/[:]/g, ''));
  let kept = base + '.md';
  for (let i = 1; fs.existsSync(kept); i++) kept = base + '.' + i + '.md';
  writeWhole(kept, text);                              // the evidence is kept with the film, not in a scratch folder
  // which shots the reviewer saw: only these become "passed" (see saveBaseline)
  const evidence = { file: kept, sha256: crypto.createHash('sha256').update(text).digest('hex') };
  saveBaseline(ctx, shown, evidence);
  writeWhole(reviewOk(ctx), JSON.stringify({ ep: ctx.ep, lang: ctx.lang, by: String(ctx.opt.by), at: rules.stamp(), inputs, sheets, shown, report: evidence }, null, 1));
  ctx.log('review approved by ' + ctx.opt.by + ' (' + kept + '), shots shown: ' + shown.join(' '));
  return [{ ep: ctx.ep, lang: ctx.lang, approved: 'review', by: String(ctx.opt.by), sheets: sheets.length, next: self(ctx, 'next') }, 0];
}

// The order step: a reviewer (a person, or a model given the brief) read the narration and passed its order. As for the
// pictures, the driver never approves by itself and there is no approval without the reviewer's answer on file.
async function approveOrder(ctx) {
  const e = ctx.S.stages.order;
  if (!e || e.state !== 'needs') {
    rules.refuse('the order of ' + ctx.ep + ' ' + ctx.lang + ' is not waiting for an approval (it is ' + (e ? e.state : 'todo') + '): run next first');
  }
  if (!ctx.opt.by || !ctx.opt.report) {
    throw new Error('approve --stage=order needs --by="<who read it>" and --report=<file with the reviewer\'s answer>');
  }
  const inputs = await stage.order.inputs(ctx);
  if (inputs !== e.inputs) {
    rules.refuse('what the voice says, or the order it says it in, changed since the narration was written: run next again, then have the new order reviewed');
  }
  const report = path.resolve(ctx.opt.report);
  let text;
  try {
    text = fs.readFileSync(report, 'utf8');
  } catch (err) {
    rules.refuse('there is no review on file (' + report + '): an approval needs the reviewer\'s answer');
  }
  const no = reviewRefusal(text, 'the new order');
  if (no) {
    rules.refuse(no);
  }
  const kept = path.join(ctx.W, 'order', 'reports', rules.stamp().replace(/[:]/g, '') + '.md');
  writeWhole(kept, text);                              // the evidence is kept with the film
  const narration = path.join(ctx.W, 'order', 'narration.txt');
  writeWhole(orderOk(ctx), JSON.stringify({ ep: ctx.ep, lang: ctx.lang, by: String(ctx.opt.by), at: rules.stamp(), inputs,
    narration: fs.existsSync(narration) ? crypto.createHash('sha256').update(fs.readFileSync(narration)).digest('hex') : null,
    report: { file: kept, sha256: crypto.createHash('sha256').update(text).digest('hex') } }, null, 1));
  ctx.log('order approved by ' + ctx.opt.by + ' (' + kept + ')');
  return [{ ep: ctx.ep, lang: ctx.lang, approved: 'order', by: String(ctx.opt.by), next: self(ctx, 'next') }, 0];
}

async function main() {
  const verb = process.argv[2];
  if (!Object.keys(OPTIONS).includes(verb)) {
    throw new Error((verb ? 'no such command: ' + verb + '. ' : '') + USAGE);
  }
  const ctx = setUp(verb);
  if (verb === 'status') {
    const result = await status(loadState(ctx));
    return rules.out1(result[0], result[1]);
  }
  // One call at a time changes a film's state: a second call at the same moment could start the same job twice. The lock
  // is a file in the film's work folder, kept only for the length of this call. Left behind by a call that was killed, it
  // is not cleared by guessing: the refusal gives the command that releases it.
  let held;
  try {
    held = locks.acquire('pipeline', verb + ' ' + ctx.ep + ' ' + ctx.lang, { dir: ctx.W, cmd: 'pipeline.cjs ' + verb });
  } catch (e) {
    if (!e.held) {
      throw e;
    }
    const h = e.holder;
    if (h.alive === true) {
      return rules.out1({ ep: ctx.ep, lang: ctx.lang, running: 'another pipeline call is working on this film (' + h.owner + ', process ' + h.pid + '): wait for it to end' }, 3);
    }
    if (!h.id) {
      rules.refuse('the lock of this film holds no record (' + short(h.file) + '): ' + h.advice);
    }
    rules.refuse('a pipeline call on this film ended without giving its lock back (' + (h.owner || 'unknown') + ', ' + (h.at || '?') + '). Check that no pipeline.cjs runs, then: '
      + command(ctx, 'tools/lock.cjs', ['release', '--name=pipeline', '--id=' + h.id, '--dir=' + short(ctx.W)], null));
  }
  let result;
  try {
    loadState(ctx);
    if (verb === 'reset') {
      result = reset(ctx);
    } else if (verb === 'approve') {
      result = await approve(ctx);
    } else {
      result = await advance(ctx);
    }
  } finally {
    held.release();
  }
  rules.out1(result[0], result[1]);
}

if (require.main === module) {
  rules.run(main);
}

// stage and noteTraced are for the proofs (proof/driver.cjs, proof/variant.cjs), which drive one stage on a film they made up.
module.exports = { workArg, answerRequest, whyOf, takeOptions, STAGES, TIERS, PREVIEWS, checkGateReport, lastJson, sameTier, mixRefusal, traceCommand, platesListed, capturePlan, reviewRefusal, quoteArg, unreviewed, saveBaseline,
  stage, noteTraced, encodeFiles };
