// Proof of the driver (tools/pipeline.cjs) and of the guards it carries.
//
//   node proof/driver.cjs [--skip-walk] [--skip-units] [--only=<unit>,<unit>] [--farm-only]
//   Exit 0 only if every case passes (and at least one case ran). One summary line of JSON on stdout; each case on stderr; detail in proof/work/driver.
//
// THE WALK. The course series' episode e13_3.2, English, through the driver, with a copy of the project file that sends
// everything built to a fresh folder (proof/work/driver/walk). The series is read, never written: the copy says
// "sources": "given", so script.json, the takes and time.json of the film are final. Nothing is traced (its plates exist)
// and nothing is recorded (its takes exist).
//    1  status: at the first stage; a second episode is refused until the standard is frozen
//    2  next --window=148.5,152.5: script, voice (0 takes to record: passes through), clock, build, the draft gate,
//       fingerprint, the sheets; stops at the review, with the brief command (which is then run: it must write a brief)
//    3  approve: refused for a review with findings, taken for one that passes
//    4  next --wait=0: the export starts as a job and the call returns its id at once; one job.cjs wait; next: the trace
//       stage sees every plate through the manifest and does nothing, the capture of the 4 second window starts as a job
//    5  run --until=check: recapture (nothing found, or repaired), sound, the encode of the window, subtitles, patches, check
//    6  next: the full gate; a window build delivers nothing
//       the capture asked again draws nothing; three frames taken away, exactly three are drawn again
//    7  next again: nothing runs
//    8  the script is touched: exactly the script stage runs again
//    9  a finishing setting of the project is changed: exactly encode, subtitles, patches, check and the full gate run again
//   10  reset --from=check: status is back at check
//   11  every call printed one line of JSON, and the stdout of the whole walk is under 6,000 characters
//   12  THE FRAMES. captura.cjs now waits for the page's fonts. The 120 frames the walk captured are compared, pixel by
//       pixel, with the same frames captured by the engine's captura.cjs as it was before (kept inside this file), once as
//       it was and once with only the series' own font line added (24 Dec 2026). See "What the frame comparison can say".
//   13  THE FARM AND THE TIERS. The same film with an empty plates folder and "trace": "farm": the trace stage writes its
//       request, with the tier and the samples, and stops; a second tier is refused; --mix accepts it. Nothing is traced.
//       A refused count of samples is not carried into the next plain call. Plates that arrive with a quality stamp and
//       no record in the film's state are recognised; plates stamped with another quality are refused. --passes goes
//       into the farm's request and stays set until --passes=off. Then every plate arrives (made up here: small files
//       with the frame's hash and the film's stamp), the trace stage is done, and a shot's plates are taken away by
//       hand: status says the done stage is stale and how many plates are gone, and next asks for exactly those.
//
// THE UNITS, each on made-up folders under proof/work/driver/units:
//   gate      a gate report cut short, one that lacks a check, one whose verdict disagrees with its checks, a check without
//             a verdict, a partial run, another film's state, an old report, a full gate that saw no frames: none is a pass
//   lock      a lock held by a process that is dead: reported as such, not cleared, a second holder refused and a queued
//             one left waiting; released only by its id; a lock in use refuses a second holder
//   tree      a tree is real copies with a marker; the remover refuses a folder without the marker, one outside the work
//             folder, and one reached through a link; a link inside a tree is unlinked and its target left whole
//   recapture a run of 2 bad frames that comes out the same again is held on the frame before it, the frames it replaces
//             kept; a run of 5 is left and fails; a run that the second capture clears; a finder that fails is a failure
//   deliver   no full gate: refused; a file changed after its gate: refused; a window build: refused; a good delivery is
//             read back uncached and recorded; one byte changed in the delivered copy afterwards is caught
//   tiers     plates with no record of their samples, and a second tier, are refused without --mix; the trace command;
//             the tiers come from cycles/tiers.json (the driver's and the farm's, one default, aliases) and
//             tools/pipeline.cjs holds no tier's numbers; a stamp of another quality is refused, a stamp of the same goes on
//   plates    the trace stage itself on a made-up film (four frames, files written here, Blender never started): plates
//             count by .h AND .q; stamped plates with no record are taken and become the record; another quality is
//             refused and the refused tier is put back; --mix; unstamped plates as before; a reduced size is traced into
//             and counted in <plates>/_tier_<tier> and ends in "needs: tier"; passes ("pipeline": {"passes": true} or
//             --passes) go into the trace command and a plate without its passes is traced again; plates or a manifest
//             taken away after the stage was done make it stale, and next counts again
//   new       no template: fails clearly; a template: a project with its name, language, voice and pilot; a folder that
//             holds something: refused
//   normal    a project whose sources are made: the script stage writes script.json, the voice stage lists the takes and
//             stops for a go-ahead (nothing is recorded, nothing is spent); touching the script runs the script stage again
//   options   captura.cjs and shot.cjs refuse an option they do not know; shot.cjs prints one line with the frame's stamp;
//             a record of the frames that cannot be read, and a take the film does not have, are errors
//   review    what counts as a reviewer's pass; only the shots the approved sheets showed count as reviewed (a window
//             build, or sheets that left shots out, is not a way round the review)
//   capture   a capture that was stopped goes on from the frames it drew; a page that changed puts every frame aside
//   BY NAME ONLY (--only=template): a new project from the engine's template, in a folder with a space and an accent,
//             Spanish, no plates, the whole way to a delivered file: 291 frames, about three minutes
//
// What the frame comparison can say. Two captures of the same frames by the same tool are not always the same bytes on
// this computer: a few frames differ by one to three levels in a few dozen pixels (measured here with the old tool
// against itself: 7 of 120 frames, at most 64 pixels, at most 2 levels). So "equal" is stated as: every frame is either
// identical or within that noise (NOISE below). Against the old tool with the font line, every frame must be that.
// Against the old tool as it was, the frames where a headline first appears differ in the dark plate behind the
// headline, which the old tool sized while the font was still loading: that is the fault the font wait removes, and the
// proof reports those frames and requires the difference to stay small and inside one band of the picture.
// One more thing was measured while this proof was written: a frame of this film captured ALONE (after the warm-up, with
// no frame of its run drawn before it) differs from the same frame captured in its run by up to 35 levels over three
// quarters of the picture. That is the film's grain: the series' page, kept as it was for the series' films, seeds the
// grain from the count of frames the page drew. So the comparison is of frames captured the same way, in the same runs.
// And on 26 Dec 2026 one whole capture of the walk, by the unchanged capture path, had ONE such frame (4458: 35 levels in
// 1,246,957 pixels, against both kept captures of the old tool, which agree with each other), while a second capture of the
// same frames by the same tool had none. So when at most 3 of the 120 frames differ beyond noise, the proof captures the
// window once more with the tool as it is and judges that capture: a fault of the tool comes back, one capture's grain
// does not. The case's line says when this happened and names the frames. More than 3 frames is a failure at once.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, spawn } = require('child_process');
const { ENGINE, machine, args } = require('../tools/lib.cjs');
const pipeline = require('../tools/pipeline.cjs');
const worktree = require('../tools/worktree.cjs');

const H = __dirname;
const WORK = path.join(H, 'work', 'driver');
const WALK = path.join(WORK, 'walk');
const UNITS = path.join(WORK, 'units');
const M = machine();
const { opt } = args();
const EP = 'e13_3.2';
const LANG = 'en';
const WINDOW = [148.5, 152.5];                       // 4 seconds: frames 4455 to 4575, 120 frames, all over plates
const FRAMES = [4455, 4575];
const NOISE = { levels: 6, pixels: 2000 };           // what two captures of one frame may differ by (see the head of this file)
const FONT_FIX = { levels: 16, band_px: 260 };       // the plate behind a headline, sized with the font loaded
const ONE_CAPTURE = 3;                               // frames of 120 that one capture may draw with another grain (see the head of this file)
// The engine's tools/captura.cjs as it was before the driver was built (21 Dec 2026), base64: the "before" of the frame proof.
const OLD_CAPTURA = 'Ly8gQ2FwdHVyZXMgYSBmaWxtIGZyYW1lIGJ5IGZyYW1lIGZyb20gaXRzIHBhZ2UuCi8vICAgbm9kZSB0b29scy9jYXB0dXJhLmNqcyA8ZXA+IFstLXByb2plY3Q9Li5dIFstLWxhbmc9ZW5dIFstLWZyb209MF0gWy0tdG89YWxsXSBbLS13b3JrZXJzPTNdIFstLXByPTJdIFstLXBsYXRlcz0wXSBbLS1mb3JjZV0gWy0tbm90eXBlXSBbLS1kaXI9PGZvbGRlcj5dCi8vICAgLT4gPHdvcms+LzxlcD4vPGxhbmc+L2ZyYW1lcy9mXzAwMDAwLmpwZyAuLi4gICBGcmFtZSBuIGlzIHRoZSBmaWxtIGF0IG4vZnBzIHM6IGFueSByYW5nZSBjYW4gYmUgcmVkb25lIGFsb25lIGFuZCBjb21lcyBvdXQgdGhlIHNhbWUuCi8vIEEgZnJhbWUgaXMgc3RhbXBlZCB3aXRoIHdoYXQgaXQgd2FzIG1hZGUgZnJvbSAoYSBwYXRoLXRyYWNlZCBwbGF0ZSAncCcsIG9yIHRoZSBwYWdlJ3Mgb3duIHJhc3RlciAncicpIGluIGZyYW1lcy5qc29uOyBydW4gaXQKLy8gYWdhaW4gYWZ0ZXIgbW9yZSBwbGF0ZXMgYXJyaXZlIGFuZCBvbmx5IHRoZSBmcmFtZXMgd2hvc2UgcGxhdGUgaXMgbmV3IGFyZSBjYXB0dXJlZCBhZ2Fpbi4gRXhpc3RpbmcgZnJhbWVzIGFyZSBrZXB0IHVubGVzcyAtLWZvcmNlLgovLyAtLW5vdHlwZSBoaWRlcyB0aGUgdHlwZSBsYXllciAoaGVhZGxpbmVzLCBsYWJlbHMsIHBpbnMpIGFuZCBrZWVwcyB0aGUgY3VlczogY2xlYW4gcGljdHVyZXMgZm9yIGEgY3V0LWRvd24gaW4gYW5vdGhlciBsYW5ndWFnZS4KY29uc3QgeyBwcm9qZWN0LCBidW5kbGUsIHNlcnZlLCBjaHJvbWUsIG9wZW4sIGFyZ3MsIHJlYWRKU09OIH0gPSByZXF1aXJlKCcuL2xpYi5janMnKSwgcGF0aCA9IHJlcXVpcmUoJ3BhdGgnKSwgZnMgPSByZXF1aXJlKCdmcycpOwooYXN5bmMgKCkgPT4geyBjb25zdCB7IHBvcywgb3B0IH0gPSBhcmdzKCksIGVwID0gcG9zWzBdLCBsYW5nID0gb3B0LmxhbmcgfHwgJ2VuJywgUCA9IHByb2plY3Qob3B0KTsgaWYgKCFvcHQubm9idWlsZCkgYXdhaXQgYnVuZGxlKFAsIGVwKTsgY29uc3QgVCA9IHJlYWRKU09OKHBhdGguam9pbihQLmVwKGVwKSwgbGFuZywgJ3RpbWUuanNvbicpKSwgZnBzID0gVC5mcHMgfHwgMzA7CiAgY29uc3QgZGlyID0gb3B0LmRpciA/IHBhdGgucmVzb2x2ZShvcHQuZGlyKSA6IFAub3V0KGVwLCBsYW5nLCBvcHQubm90eXBlID8gJ2NsZWFuJyA6ICdmcmFtZXMnKTsgZnMubWtkaXJTeW5jKGRpciwgeyByZWN1cnNpdmU6IHRydWUgfSk7IGNvbnN0IHNqID0gcGF0aC5qb2luKGRpciwgJ2ZyYW1lcy5qc29uJyksIGhvdyA9IGZzLmV4aXN0c1N5bmMoc2opID8gcmVhZEpTT04oc2opIDoge307CiAgY29uc3QgZnJvbSA9ICsob3B0LmZyb20gfHwgMCksIHRvID0gKyhvcHQudG8gfHwgVC5mcmFtZXMpLCBXbiA9ICsob3B0LndvcmtlcnMgfHwgMyksIG4gPSB0byAtIGZyb20sIHBlciA9IE1hdGguY2VpbChuIC8gV24pLCBzcnYgPSBhd2FpdCBzZXJ2ZShQLCBlcCksIHQwID0gRGF0ZS5ub3coKTsgbGV0IGRvbmUgPSAwLCBtYWRlID0gMDsgY29uc3QgZXJycyA9IFtdOwogIGF3YWl0IFByb21pc2UuYWxsKEFycmF5LmZyb20oeyBsZW5ndGg6IFduIH0sIGFzeW5jIChfLCB3KSA9PiB7IGNvbnN0IGEgPSBmcm9tICsgdyAqIHBlciwgYiA9IE1hdGgubWluKHRvLCBhICsgcGVyKTsgaWYgKGEgPj0gYikgcmV0dXJuOyBjb25zdCBiciA9IGF3YWl0IGNocm9tZSgpLCBwID0gYXdhaXQgb3Blbihiciwgc3J2LmFkZHJlc3MoKS5wb3J0LCB7IHByOiBvcHQucHIgfHwgMiwgbGFuZywgcGxhdGVzOiBvcHQucGxhdGVzIH0pOwogICAgaWYgKG9wdC5ub3R5cGUpIGF3YWl0IHAuYWRkU3R5bGVUYWcoeyBjb250ZW50OiAnI3R5cGU+ZGl2Om5vdCguY3VlKXt2aXNpYmlsaXR5OmhpZGRlbiFpbXBvcnRhbnR9JyB9KTsKICAgIGZvciAobGV0IGsgPSAwOyBrIDwgNDsgaysrKSB7IGF3YWl0IHAuZXZhbHVhdGUodCA9PiB3aW5kb3cuX19zZWVrKHQpLCBhIC8gZnBzKTsgYXdhaXQgcC5zY3JlZW5zaG90KHsgdHlwZTogJ2pwZWcnLCBxdWFsaXR5OiA1MCB9KTsgfSAgICAgIC8vIHRoZSBmaXJzdCBmcmFtZXMgYSBwYWdlIGRyYXdzIGNhbiBsYWNrIHdoYXQgaXMgc3RpbGwgYmVpbmcgdXBsb2FkZWQKICAgIGZvciAobGV0IGYgPSBhOyBmIDwgYjsgZisrKSB7IGNvbnN0IGZpbGUgPSBwYXRoLmpvaW4oZGlyLCAnZl8nICsgU3RyaW5nKGYpLnBhZFN0YXJ0KDUsICcwJykgKyAnLmpwZycpLCBoYXMgPSBmcy5leGlzdHNTeW5jKGZpbGUpICYmIGZzLnN0YXRTeW5jKGZpbGUpLnNpemUgPiAyMDAwOyBkb25lKys7CiAgICAgIGlmIChoYXMgJiYgIW9wdC5mb3JjZSAmJiBob3dbZl0gPT09ICdwJykgY29udGludWU7IGF3YWl0IHAuZXZhbHVhdGUodCA9PiB3aW5kb3cuX19zZWVrKHQpLCBmIC8gZnBzKTsgY29uc3Qgc3QgPSBhd2FpdCBwLmV2YWx1YXRlKCgpID0+IHdpbmRvdy5fX3N0YXRlLnBsYXRlID8gJ3AnIDogJ3InKTsgaWYgKGhhcyAmJiAhb3B0LmZvcmNlICYmIGhvd1tmXSA9PT0gc3QpIGNvbnRpbnVlOwogICAgICBhd2FpdCBwLnNjcmVlbnNob3QoeyBwYXRoOiBmaWxlLCB0eXBlOiAnanBlZycsIHF1YWxpdHk6IDk2IH0pOyBob3dbZl0gPSBzdDsgbWFkZSsrOyBpZiAobWFkZSAlIDUwMCA9PT0gMCkgeyBjb25zb2xlLmxvZyhgJHtkb25lfS8ke259IHNlZW4sICR7bWFkZX0gY2FwdHVyZWQsICR7KChEYXRlLm5vdygpIC0gdDApIC8gNjAwMDApLnRvRml4ZWQoMSl9IG1pbmApOyBmcy53cml0ZUZpbGVTeW5jKHNqLCBKU09OLnN0cmluZ2lmeShob3cpKTsgfSB9CiAgICBlcnJzLnB1c2goLi4ucC5fX2VycnMpOyBhd2FpdCBici5jbG9zZSgpOyB9KSk7CiAgZnMud3JpdGVGaWxlU3luYyhzaiwgSlNPTi5zdHJpbmdpZnkoaG93KSk7IHNydi5jbG9zZSgpOyBjb25zdCBpbnIgPSBPYmplY3QuZW50cmllcyhob3cpLmZpbHRlcigoW2ZdKSA9PiArZiA+PSBmcm9tICYmICtmIDwgdG8pLCBucCA9IGluci5maWx0ZXIoKFssIHhdKSA9PiB4ID09PSAncCcpLmxlbmd0aDsKICBjb25zb2xlLmxvZyhgY2FwdHVyZWQgJHttYWRlfSBmcmFtZXMgaW4gJHsoKERhdGUubm93KCkgLSB0MCkgLyA2MDAwMCkudG9GaXhlZCgxKX0gbWluICgke21hZGUgPyAoKERhdGUubm93KCkgLSB0MCkgLyBtYWRlIC8gMTAwMCkudG9GaXhlZCgyKSA6IDB9IHMgYSBmcmFtZSk7IG9mIGZyYW1lcyAke2Zyb219IHRvICR7dG99LCAke25wfSBhcmUgcGF0aC10cmFjZWQgYW5kICR7aW5yLmxlbmd0aCAtIG5wfSBhcmUgdGhlIHBhZ2UncyByYXN0ZXJgLCBlcnJzLmxlbmd0aCA/ICdwYWdlIG1lc3NhZ2VzOiAnICsgSlNPTi5zdHJpbmdpZnkoWy4uLm5ldyBTZXQoZXJycyldLnNsaWNlKDAsIDUpKSA6ICcnKTsgfSkoKS5jYXRjaChlID0+IHsgY29uc29sZS5lcnJvcignQ0FQVFVSRSBGQUlMRUQnLCBlLm1lc3NhZ2UpOyBwcm9jZXNzLmV4aXQoMSk7IH0pOwo=';
const FONT_LINE = '    await p.evaluate(async () => { await Promise.all([...document.fonts].map(f => f.load())); await document.fonts.ready; });';

const say = (...a) => console.error(...a);
const results = [];
function step(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || '' });
  say((ok ? '  ok    ' : '  FAIL  ') + name + (detail ? '  (' + String(detail).slice(0, 300) + ')' : ''));
  return !!ok;
}
const sha256 = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const readJson = (f, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) {
    return fallback;
  }
};
function lastJson(text) {
  const lines = String(text || '').trim().split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const v = JSON.parse(lines[i]);
      if (v && typeof v === 'object') {
        return v;
      }
    } catch (e) {
      // not that line
    }
  }
  return null;
}
function run(cmd, a, o = {}) {
  const r = spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 28, cwd: o.cwd || ENGINE, env: o.env || process.env, shell: !!o.shell });
  fs.appendFileSync(path.join(WORK, 'driver.log'), '\n$ ' + path.basename(cmd) + ' ' + a.join(' ') + '\n-> exit ' + r.status + '\n' + (r.stdout || '') + '\n' + String(r.stderr || '').split(/\r?\n/).slice(-25).join('\n') + '\n');
  return { code: r.status, out: r.stdout || '', err: r.stderr || '', json: lastJson(r.stdout) };
}
const node = (tool, a, o) => run(process.execPath, [path.join(ENGINE, ...tool.split('/')), ...a], o);
const py = (tool, a, o) => run(M.python, ['-I', '-X', 'utf8', path.join(ENGINE, ...tool.split('/')), ...a], o);

// Empties a folder of this proof. Only under proof/work/driver, never through a link: a link met inside is unlinked itself.
function clear(dir) {
  const real = path.resolve(dir);
  const rel = path.relative(WORK, real);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('not a folder of this proof: ' + real);
  }
  if (!fs.existsSync(real)) {
    return;
  }
  if (fs.lstatSync(real).isSymbolicLink()) {
    throw new Error('a link where a folder of this proof should be: ' + real);
  }
  const walk = d => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) {
        try {
          fs.unlinkSync(p);
        } catch (e) {
          fs.rmdirSync(p);
        }
      } else if (st.isDirectory()) {
        walk(p);
        fs.rmdirSync(p);
      } else {
        fs.unlinkSync(p);
      }
    }
  };
  walk(real);
  fs.rmdirSync(real);
}

// ================================================================ the walk
let walkOut = 0;          // characters of stdout of every call of the walk
let walkCalls = 0;
let oneLineEach = true;
function walkCall(what, r) {
  walkCalls++;
  walkOut += r.out.length;
  const lines = r.out.trim().split(/\r?\n/).filter(Boolean);
  let json = false;
  try {
    json = lines.length === 1 && typeof JSON.parse(lines[0]) === 'object';
  } catch (e) {
    json = false;
  }
  if (!json) {
    oneLineEach = false;
    say('  NOT ONE JSON LINE: ' + what + ': ' + r.out.slice(0, 200));
  }
  return r;
}
const projectOf = () => path.join(WALK, 'project.json');
const pl = (verb, ...a) => walkCall('pipeline ' + verb, node('tools/pipeline.cjs', [verb, EP, '--lang=' + LANG, '--project=' + projectOf(), ...a]));
const next = (...a) => pl('next', '--lock-dir=' + path.join(WALK, 'locks'), ...a);
const jobWait = job => walkCall('job wait', node('tools/job.cjs', ['wait', path.resolve(ENGINE, job), '--timeout=500']));
const stateOf = () => readJson(path.join(WALK, EP, LANG, 'state.json'), { stages: {} });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function setUpWalk() {
  clear(WALK);
  fs.mkdirSync(path.join(WALK, 'scripts', 'guiones_en'), { recursive: true });
  const src = path.join(H, 'ania.project.json');
  const cfg = JSON.parse(fs.readFileSync(src, 'utf8'));
  const rel = p => path.relative(WALK, path.resolve(H, p)).split(path.sep).join('/');
  // the script is copied, so that the walk can touch it; the series' own is only read
  fs.copyFileSync(path.resolve(H, cfg.scripts.base, cfg.scripts.en.replace('{nn}', '13').replace('{id}', '3.2')), path.join(WALK, 'scripts', 'guiones_en', 'v13_3.2.md'));
  // the standard is copied too: this walk's own, with no lock beside it, so only the pilot can be built
  fs.copyFileSync(path.resolve(H, cfg.standard), path.join(WALK, 'standard.json'));
  cfg._ = 'Written by proof/driver.cjs from ania.project.json: the same series, read where it is; everything built goes to this folder.';
  cfg.root = rel(cfg.root);
  cfg.work = '.';
  cfg.standard = 'standard.json';
  cfg.scripts = { base: 'scripts', en: cfg.scripts.en };
  cfg.pipeline = { sources: 'given', tree: ['cast'], args: { check: ['--no-whisper'] } };
  fs.writeFileSync(projectOf(), JSON.stringify(cfg, null, 1));
}

function walk() {
  say('\nTHE WALK: ' + EP + ' ' + LANG + ', built in ' + path.relative(ENGINE, WALK));
  setUpWalk();
  let r;

  // 1
  r = pl('status');
  step('status: a film that was never built is at the script', r.code === 0 && r.json && r.json.at === 'script' && r.json.done === 0, r.out.trim().slice(0, 160));
  step('status changes nothing', !fs.existsSync(path.join(WALK, EP)));
  r = walkCall('status of a second episode', node('tools/pipeline.cjs', ['next', 'e02_1.2', '--lang=en', '--project=' + projectOf()]));
  step('a second episode is refused until the standard is frozen', r.code === 2 && r.json && /not frozen/.test(r.json.refused || ''), (r.json && r.json.refused || r.out).slice(0, 120));

  // 2
  r = next('--window=' + WINDOW.join(','), '--wait=300');
  const first = r.json || {};
  step('next runs the stages that need nobody, in order, to the review', r.code === 0 && same(first.ran, ['script', 'voice', 'clock', 'build', 'gate_draft', 'fingerprint']) && first.at === 'review', JSON.stringify(first.ran));
  let S = stateOf();
  step('voice: 0 takes to record, so it passes through without a go-ahead', S.stages.voice && S.stages.voice.state === 'done' && S.stages.voice.out.recorded === 0, S.stages.voice && S.stages.voice.note);
  step('the series was not written: script.json and time.json were made in the work folder', fs.existsSync(path.join(WALK, EP, LANG, 'given', 'script.json')) && fs.existsSync(path.join(WALK, EP, LANG, 'given', 'time.json')));
  step('clock: the film\'s own time.json is what its takes give', S.stages.clock && S.stages.clock.out.same === true, S.stages.clock && S.stages.clock.note);
  const tree = path.join(WALK, EP, LANG, 'tree');
  const marker = readJson(path.join(tree, worktree.MARKER));
  const episodeJs = path.join(tree, 'episodes', EP, 'episode.js');
  step('build: a private tree of real files with its marker', !!marker && marker.complete === true && fs.existsSync(episodeJs) && !fs.lstatSync(episodeJs).isSymbolicLink() && fs.statSync(episodeJs).nlink === 1
    && !fs.lstatSync(path.join(tree, 'cast')).isSymbolicLink(), marker ? marker.files + ' files copied' : 'no marker');
  step('the draft gate passed and its report was validated', S.stages.gate_draft && S.stages.gate_draft.state === 'done' && /validated/.test(S.stages.gate_draft.note), S.stages.gate_draft && S.stages.gate_draft.note);
  const needs = first.needs || {};
  step('the review stops for a model, with the brief command', needs.what === 'model' && needs.kind === 'review_still' && /tools\/brief\.cjs --kind=review_still/.test(needs.brief || '') && needs.sheets >= 1, (needs.brief || '').slice(0, 110));
  if (needs.brief) {
    const b = walkCall('the brief command', run(needs.brief.replace(/^node /, '"' + process.execPath + '" '), [], { shell: true }));
    step('the brief command runs as printed and writes a brief for the policy\'s model', b.code === 0 && b.json && b.json.kind === 'review_still' && fs.existsSync(b.json.brief), b.json ? 'model ' + b.json.model + ', ' + b.json.chars + ' characters, ' + b.json.images + ' image(s)' : b.err.slice(-200));
  }
  r = next('--wait=5');
  step('next again while the review is open: nothing runs, the same need', r.code === 0 && r.json && same(r.json.ran, []) && r.json.needs && r.json.needs.kind === 'review_still');

  // 3
  const findings = path.join(WALK, 'review_findings.md');
  const passes = path.join(WALK, 'review_pass.md');
  fs.writeFileSync(findings, 'findings: the headline at 150 s is cut (a made-up answer, for this proof)\n');
  fs.writeFileSync(passes, 'pass: nothing blocks (written by proof/driver.cjs: no reviewer looked; this proves the step, not the film)\n');
  r = pl('approve', '--by=proof', '--report=' + findings);
  step('approve refuses a review that has findings', r.code === 2 && r.json && /does not begin with "pass"/.test(r.json.refused || ''));
  const notPass = path.join(WALK, 'review_json_false.md');
  const passBut = path.join(WALK, 'review_pass_but.md');
  fs.writeFileSync(notPass, '{"pass": false, "findings": ["the headline at 150 s is cut"]}\n');
  fs.writeFileSync(passBut, 'Pass, with one finding.\n- sheet 1, shot g_arrive 150.2 s: the headline is cut at the right edge. blocks\n');
  r = pl('approve', '--by=proof', '--report=' + notPass);
  step('approve refuses an answer that says "pass": false', r.code === 2 && !fs.existsSync(path.join(WALK, EP, LANG, 'review.ok.json')), (r.json && (r.json.refused || JSON.stringify(r.json)) || '').slice(0, 90));
  r = pl('approve', '--by=proof', '--report=' + passBut);
  step('approve refuses an answer that says pass and then lists a finding that blocks', r.code === 2 && /finding that block/.test((r.json || {}).refused || '') && !fs.existsSync(path.join(WALK, EP, LANG, 'review.ok.json')));
  r = pl('approve', '--by=proof/driver.cjs', '--report=' + passes);
  step('approve records a passing review, with the reviewer\'s answer kept', r.code === 0 && r.json && r.json.approved === 'review' && fs.readdirSync(path.join(WALK, EP, LANG, 'reviews')).filter(f => f.endsWith('.md')).length === 1);

  // 4
  r = next('--wait=0');
  let w = (r.json || {}).waiting || {};
  step('next --wait=0 starts the export as a job and returns its id at once', r.code === 3 && w.stage === 'export' && !!w.job && same(r.json.ran, ['review']), JSON.stringify(r.json && r.json.ran) + ' ' + (w.job || ''));
  // the review was of the window: only the shots it showed count as reviewed, the rest of the film is still to be shown
  const passed = (readJson(path.join(WALK, EP, LANG, 'shots.fp.baseline.json'), { shots: [] }).shots || []).map(x => x.id);
  const shownIds = (readJson(path.join(WALK, EP, LANG, 'review.ok.json'), {}).shown || []);
  const allShots = (readJson(path.join(WALK, EP, LANG, 'shots.fp.json'), { shots: [] }).shots || []).length;
  step('the reviewed baseline holds only the shots the approved sheets showed, not the whole film', passed.length >= 1 && same(passed.slice().sort(), shownIds.slice().sort()) && passed.length < allShots,
    passed.length + ' of ' + allShots + ' shots passed: ' + passed.join(' '));
  r = pl('status');
  step('status while a job runs says what to wait for', r.code === 0 && r.json && r.json.at === 'export' && /job\.cjs wait/.test(r.json.next || ''), (r.json && r.json.next || '').slice(0, 100));
  if (w.job) {
    jobWait(w.job);
  }
  r = next('--wait=0');
  w = (r.json || {}).waiting || {};
  S = stateOf();
  step('the trace stage sees every plate through the manifest and traces nothing', S.stages.trace && S.stages.trace.state === 'done' && S.stages.trace.out.have === S.stages.trace.out.frames && S.stages.trace.out.frames > 0 && !S.stages.trace.job,
    S.stages.trace && S.stages.trace.note);
  step('the manifest stage writes nothing in the series', S.stages.manifest && S.stages.manifest.out.written === 0, S.stages.manifest && S.stages.manifest.note);
  step('the capture of the 4 second window starts as a job', r.code === 3 && w.stage === 'capture' && same(r.json.ran, ['export', 'trace', 'manifest']), JSON.stringify(r.json && r.json.ran));
  if (w.job) {
    jobWait(w.job);
  }

  // 5
  r = pl('run', '--until=check', '--lock-dir=' + path.join(WALK, 'locks'), '--wait=300');
  S = stateOf();
  step('run --until=check: capture, recapture, sound, encode, subtitles, patches, check, then it stops', r.code === 0 && r.json && r.json.done === true && r.json.until === 'check'
    && same(r.json.ran, ['capture', 'recapture', 'sound', 'encode', 'subtitles', 'patches', 'check']), JSON.stringify(r.json && (r.json.ran || r.json.failed)));
  step('capture: 120 frames, every one stamped as made over a plate', S.stages.capture && S.stages.capture.out.frames === 120 && S.stages.capture.out.plate === 120, S.stages.capture && S.stages.capture.note);
  step('the capture lock was given back', !fs.existsSync(path.join(WALK, 'locks', 'capture.lock')));
  const begun = readJson(path.join(WALK, EP, LANG, 'capture.begun.json'), {});
  step('capture: what the frames are drawn from is on record from the moment the capture begins (a stopped capture can go on)', begun.page === S.stages.build.out.page && begun.pr === 2
    && !/--force/.test(fs.readFileSync(path.join(WALK, EP, LANG, 'pipeline.log'), 'utf8').split('\n').filter(l => /captura\.cjs/.test(l)).join('\n')), JSON.stringify(begun));
  step('recapture: nothing found, or what was found was repaired', S.stages.recapture && S.stages.recapture.state === 'done', S.stages.recapture && S.stages.recapture.note);
  const stage = path.join(WALK, EP, LANG, 'stage_window');
  step('encode: the window\'s film and its subtitles, in the stage folder, not in the deliver folder', fs.existsSync(path.join(stage, '13_3.2.mp4')) && fs.existsSync(path.join(stage, '13_3.2.srt')) && !fs.existsSync(path.join(WALK, 'deliver')));
  step('check: the encoded window passes', S.stages.check && S.stages.check.state === 'done', S.stages.check && S.stages.check.note);
  const D = readJson(path.join(WALK, 'deliverables.json'), { films: {} });
  const files = ((D.films[EP + '/' + LANG] || {}).files) || {};
  step('the deliverables manifest was updated by the encode and by the check', files['13_3.2.mp4'] && files['13_3.2.mp4'].stage === 'encode' && files['13_3.2.mp4'].sha256 === sha256(path.join(stage, '13_3.2.mp4'))
    && files['13_3.2_check.txt'] && files['13_3.2_check.txt'].stage === 'check', Object.keys(files).join(' '));

  // 6
  r = next('--wait=400');
  step('next: the full gate, with the frames there; a window build delivers nothing', r.code === 0 && r.json && r.json.done === true && same(r.json.ran, ['gate_full']) && stateOf().stages.deliver.state === 'off', JSON.stringify(r.json && (r.json.ran || r.json.failed)));
  const full = readJson(path.join(WALK, EP, LANG, 'gate.full.json'));
  step('the full gate\'s record names every finished file with its sha256', !!full && full.pass === true && full.files['13_3.2.mp4'] && full.files['13_3.2.mp4'].sha256 === sha256(path.join(stage, '13_3.2.mp4')));
  r = py('tools/deliver.py', ['deliver', EP, LANG, '--project=' + path.join(tree, 'project.json')]);
  step('deliver.py itself refuses a window build', r.code === 2 && r.json && /window build/.test(r.json.refused || ''));

  // the stamps: a second capture of the same frames draws nothing, and only frames that are missing are drawn again.
  // Done on a copy of the frames: a frame of this film drawn alone has another grain than the same frame drawn in its
  // run (the series' page counts the frames it drew; see "What the frame comparison can say"), and the walk's own frames
  // are compared pixel by pixel further down.
  const stamped = path.join(WALK, 'stamps', 'frames');
  fs.mkdirSync(stamped, { recursive: true });
  for (const n of fs.readdirSync(path.join(WALK, EP, LANG, 'frames'))) {
    fs.copyFileSync(path.join(WALK, EP, LANG, 'frames', n), path.join(stamped, n));
  }
  const again = (...a) => node('tools/captura.cjs', [EP, '--lang=' + LANG, '--project=' + path.join(tree, 'project.json'), '--from=' + FRAMES[0], '--to=' + FRAMES[1], '--workers=3', '--dir=' + stamped, ...a]);
  r = again();
  step('capture: asked again for frames already stamped as made over their plates, it draws none', r.code === 0 && r.json && r.json.captured === 0 && r.json.kept === 120 && r.out.trim().split('\n').length === 1, r.out.trim().slice(0, 120));
  for (const n of [4460, 4500, 4570]) {
    fs.unlinkSync(path.join(stamped, 'f_0' + n + '.jpg'));
  }
  r = again();
  step('capture: three frames taken away: exactly those three are drawn again', r.code === 0 && r.json && r.json.captured === 3 && r.json.kept === 117 && r.json.fonts >= 1, r.json ? r.json.captured + ' captured, ' + r.json.kept + ' kept, ' + r.json.fonts + ' fonts loaded first' : r.err.slice(-200));

  // 7: a rerun does nothing. If another builder changed the engine's page meanwhile, the film really is stale: say so and settle first.
  const pageBefore = stateOf().stages.build.out.page;
  r = next('--wait=400');
  if (r.json && r.json.ran && r.json.ran.length && stateOf().stages.build.out.page !== pageBefore) {
    say('  note: the engine\'s page changed while the proof ran (other builders at work): the film was stale; settling and asking again');
    for (let i = 0; i < 6 && r.code === 3; i++) {
      jobWait(r.json.waiting.job);
      r = next('--wait=400');
    }
    r = next('--wait=400');
  }
  step('a rerun does nothing', r.code === 0 && r.json && r.json.done === true && same(r.json.ran, []), JSON.stringify(r.json && r.json.ran));

  // 8
  fs.appendFileSync(path.join(WALK, 'scripts', 'guiones_en', 'v13_3.2.md'), '\n<!-- touched by proof/driver.cjs -->\n');
  r = next('--wait=400');
  step('touching the script makes exactly the script stage run again (the film\'s own script.json is given, so nothing after it is stale)', r.code === 0 && r.json && same(r.json.ran, ['script']), JSON.stringify(r.json && r.json.ran));

  // 9
  const cfg = JSON.parse(fs.readFileSync(projectOf(), 'utf8'));
  cfg.finish = { ...cfg.finish, sfx_gain: 0.5 };
  fs.writeFileSync(projectOf(), JSON.stringify(cfg, null, 1));
  const framesBefore = fs.statSync(path.join(WALK, EP, LANG, 'frames', 'f_04455.jpg')).mtimeMs;
  r = next('--wait=400');
  step('changing a finishing setting makes exactly encode, subtitles, patches, check and the full gate run again', r.code === 0 && r.json && same(r.json.ran, ['encode', 'subtitles', 'patches', 'check', 'gate_full']), JSON.stringify(r.json && (r.json.ran || r.json.failed)));
  step('and no frame was captured again', fs.statSync(path.join(WALK, EP, LANG, 'frames', 'f_04455.jpg')).mtimeMs === framesBefore);

  // 10
  r = pl('reset', '--from=check');
  const r2 = pl('status');
  step('reset --from=check: status is back at check', r.code === 0 && r.json && same(r.json.reset, ['check', 'gate_full']) && r2.json && r2.json.at === 'check', JSON.stringify(r.json && r.json.reset));

  // 11
  step('every call of the walk printed one line of JSON', oneLineEach, walkCalls + ' calls');
  step('the stdout of the whole walk is under 6,000 characters', walkOut < 6000, walkOut + ' characters in ' + walkCalls + ' calls');

  // 12
  frames();
  // 13
  farmAndTiers();
}

// ---- 13: the walk's film again, as if its plates were not there and the project traced on a farm. Nothing is traced.
function farmAndTiers() {
  say('\nTHE FARM AND THE TIERS, on the walk\'s film with an empty plates folder');
  const call = (...a) => node('tools/pipeline.cjs', ['next', EP, '--lang=' + LANG, '--project=' + projectOf(), '--lock-dir=' + path.join(WALK, 'locks'), ...a]);
  const cfg = JSON.parse(fs.readFileSync(projectOf(), 'utf8'));
  const noPlates = path.join(WALK, 'no_plates', EP, LANG);
  if (fs.existsSync(noPlates)) {
    clear(noPlates);
  }
  cfg.plates = '{work}/no_plates/{ep}/{lang}';
  cfg.pipeline = { ...cfg.pipeline, trace: 'farm' };
  fs.writeFileSync(projectOf(), JSON.stringify(cfg, null, 1));
  let r = call('--wait=5');
  const n = (r.json || {}).needs || {};
  const requestFile = path.join(WALK, EP, LANG, 'trace.request.json');
  const req = readJson(requestFile, {});
  step('farm: with no plates there, the trace stage writes a request and stops for the farm', r.code === 0 && n.what === 'farm' && same(r.json.ran, []) && req.ep === EP && req.frames > 0 && req.have === 0 && !!req.request
    && fs.existsSync(path.join(req.cy, 'set.json')), n.why);
  step('farm: the request carries the tier and the samples (the final tier: 64 samples, threshold 0.02)', req.tier === 'final' && req.samples === 64 && req.noise === 0.02 && req.scale === 100);
  const S = stateOf();
  step('farm: the tier is recorded in the film\'s state', S.trace && S.trace.samples === 64 && S.trace.tier === 'final');
  r = call('--wait=5');
  step('farm: asked again, the same request (the same id) is still waiting', r.code === 0 && r.json.needs && readJson(requestFile, {}).request === req.request);
  r = call('--samples=48', '--wait=5');
  step('tiers: the same film asked for at 48 samples is refused: one film is not traced at two qualities', r.code === 2 && /64 samples.*48/.test((r.json || {}).refused || ''), ((r.json || {}).refused || '').slice(0, 130));
  r = call('--wait=5');
  step('tiers: the refused count of samples is not carried: a plain next afterwards asks the farm for the film\'s own tier again', r.code === 0 && r.json.needs && readJson(requestFile, {}).samples === 64
    && readJson(requestFile, {}).request === req.request && stateOf().options.samples === undefined && stateOf().trace.samples === 64, JSON.stringify(stateOf().options));
  r = call('--samples=48', '--mix', '--wait=5');
  const req2 = readJson(requestFile, {});
  step('tiers: --mix accepts it by name, and the request and the state then say 48', r.code === 0 && r.json.needs && req2.samples === 48 && req2.request !== req.request && stateOf().trace.samples === 48 && stateOf().trace.mixed === true);
  r = node('tools/pipeline.cjs', ['status', EP, '--lang=' + LANG, '--project=' + projectOf()]);
  step('farm: status says the film waits for the farm, and what it was traced with', r.code === 0 && r.json && r.json.at === 'trace' && r.json.state === 'needs' && r.json.trace && r.json.trace.samples === 48, r.out.trim().slice(0, 200));

  // plates that arrive with a stamp and no record in the film's state (the farm's, or a trace somebody ran by hand)
  const shotsDir = path.join(WALK, EP, LANG, 'cy', 'shots');
  const shot = readJson(path.join(shotsDir, fs.readdirSync(shotsDir).filter(n => n.endsWith('.json')).sort()[0]), {});
  const frame = k => path.join(noPlates, shot.id, 'f_' + String(k).padStart(5, '0'));
  const arrive = (k, stamp) => {
    fs.mkdirSync(path.join(noPlates, shot.id), { recursive: true });
    fs.writeFileSync(frame(k) + '.exr', Buffer.alloc(9000, 1));
    fs.writeFileSync(frame(k) + '.q', JSON.stringify(stamp));
    fs.writeFileSync(frame(k) + '.h', shot.hash[k]);
  };
  const standard = { tier: 'standard', samples: 48, noise: 0.02, scale: 100, provider: 'fake', request: 'made-up' };
  for (let k = 0; k < 3; k++) {
    arrive(k, standard);
  }
  const st = path.join(WALK, EP, LANG, 'state.json');
  const forget = () => { const S = readJson(st); delete S.trace; fs.writeFileSync(st, JSON.stringify(S, null, 1)); };
  forget();
  r = call('--wait=5');
  let req3 = readJson(requestFile, {});
  step('stamps: three plates arrive stamped with the film\'s quality and the state has no record: they are counted and the rest is asked for, with no --mix', r.code === 0 && r.json.needs && r.json.needs.what === 'farm'
    && req3.have === 3 && req3.samples === 48 && stateOf().trace && stateOf().trace.samples === 48, JSON.stringify(r.json).slice(0, 200));
  arrive(1, { tier: 'hero', samples: 256, noise: 0.02, scale: 100, provider: 'fake' });
  r = call('--wait=5');
  step('stamps: one of them stamped with another quality: refused, and the line says which', r.code === 2 && /1 of \d+ plates carry the stamp of 256 samples \(tier hero\).*two qualities/.test((r.json || {}).refused || ''), ((r.json || {}).refused || r.out).slice(0, 150));
  fs.rmSync(frame(1) + '.q');
  forget();
  r = call('--wait=5');
  step('stamps: a plate with no stamp beside stamped ones, and no record: refused (its quality is not on record)', r.code === 2 && /1 of \d+ plates are there with no record of the samples/.test((r.json || {}).refused || ''), ((r.json || {}).refused || r.out).slice(0, 150));
  arrive(1, standard);
  // passes: asked for on the command line, they go into the request and stay set
  r = call('--passes', '--wait=5');
  req3 = readJson(requestFile, {});
  step('passes: --passes goes into the farm\'s request and stays in the film\'s options', r.code === 0 && r.json.needs && req3.passes === true && stateOf().options.passes === true, JSON.stringify(stateOf().options));
  r = call('--wait=5');
  step('passes: a plain next keeps them', r.code === 0 && readJson(requestFile, {}).passes === true && readJson(requestFile, {}).request === req3.request);
  r = call('--passes=off', '--wait=5');
  step('passes: --passes=off ends it (a new request without them)', r.code === 0 && readJson(requestFile, {}).passes === undefined && stateOf().options.passes === undefined && readJson(requestFile, {}).request !== req3.request);
  r = call('--variant=maybe');
  step('options: --variant takes go or trace, anything else is an error', r.code === 1 && /--variant=go/.test((r.json || {}).error || ''));

  // Every plate arrives, the trace stage is done; then a shot's plates are taken away by hand. The stage's inputs (the
  // export, the tier) are what they were: only a recount can tell. It must not pass on the word of the state.
  let total = 0;
  const first = shot.id;
  for (const n of fs.readdirSync(shotsDir).filter(x => x.endsWith('.json'))) {
    const sh = readJson(path.join(shotsDir, n), {});
    fs.mkdirSync(path.join(noPlates, sh.id), { recursive: true });
    for (let k = 0; k < sh.n; k++) {
      const b = path.join(noPlates, sh.id, 'f_' + String(k).padStart(5, '0'));
      fs.writeFileSync(b + '.exr', Buffer.alloc(5100, 1));
      fs.writeFileSync(b + '.q', JSON.stringify(standard));
      fs.writeFileSync(b + '.h', sh.hash[k]);
      total++;
    }
  }
  const until = (...a) => node('tools/pipeline.cjs', ['run', EP, '--until=trace', '--lang=' + LANG, '--project=' + projectOf(), '--lock-dir=' + path.join(WALK, 'locks'), '--wait=5', ...a]);
  r = until();
  let tr = stateOf().stages.trace || {};
  step('plates taken away: first every plate is there with the film\'s stamp, and the trace stage is done', r.code === 0 && r.json && r.json.done === true && tr.state === 'done' && tr.out.have === total && tr.out.frames === total, tr.note || JSON.stringify(r.json).slice(0, 200));
  const reqBefore = readJson(requestFile, {});
  clear(path.join(noPlates, first));
  r = node('tools/pipeline.cjs', ['status', EP, '--lang=' + LANG, '--project=' + projectOf()]);
  step('plates taken away: status says the done trace is stale and how many plates are gone (it does not pass on the word of the state)', r.code === 0 && r.json && r.json.at === 'trace' && r.json.state === 'stale'
    && new RegExp('^' + shot.n + ' of the ' + total + ' plates this stage counted are no longer in').test(r.json.why || ''), JSON.stringify(r.json).slice(0, 240));
  r = until();
  step('plates taken away: next counts again and asks the farm for exactly the plates that are gone', r.code === 0 && r.json && r.json.needs && r.json.needs.what === 'farm'
    && new RegExp('^' + shot.n + ' of ' + total + ' plates to trace \\(' + shot.n + ' that were there are gone\\)').test(r.json.needs.why) && readJson(requestFile, {}).have === total - shot.n, JSON.stringify(r.json.needs || r.json).slice(0, 200));
  // item 3 of the integration list: the farm answered the first request (every plate came), so asking again is a NEW request
  const reqAgain = readJson(requestFile, {});
  step('item 3: the request the farm answered says so (answered_at), and the ask after the plates were taken away has a NEW id that names the one it replaces',
    !!reqBefore.request && !!reqBefore.answered_at && !!reqAgain.request && reqAgain.request !== reqBefore.request && reqAgain.replaces === reqBefore.request && !reqAgain.answered_at, JSON.stringify([reqBefore, reqAgain]).slice(0, 300));
  r = until();
  step('item 3: and asked again with nothing new it is the same request, not a third id', r.code === 0 && r.json && r.json.needs && readJson(requestFile, {}).request === reqAgain.request && readJson(requestFile, {}).replaces === reqBefore.request, JSON.stringify(readJson(requestFile, {})).slice(0, 200));
}

// ---- the frames: the walk's capture against the old tool
function oldTool(name, withFonts) {
  const dir = path.join(WORK, 'old');
  fs.mkdirSync(dir, { recursive: true });
  let src = Buffer.from(OLD_CAPTURA, 'base64').toString('utf8').replace("require('./lib.cjs')", 'require(' + JSON.stringify(path.join(ENGINE, 'tools', 'lib.cjs')) + ')');
  if (withFonts) {
    const anchor = "if (opt.notype) await p.addStyleTag({ content: '#type>div:not(.cue){visibility:hidden!important}' });";
    if (src.split(anchor).length !== 2) {
      throw new Error('the old captura.cjs kept in this proof is not the text expected');
    }
    src = src.replace(anchor, anchor + '\n' + FONT_LINE);
  }
  const file = path.join(dir, name + '.cjs');
  fs.writeFileSync(file, src);
  return file;
}
function captureOld(tool, dir) {
  fs.mkdirSync(dir, { recursive: true });
  return run(process.execPath, [tool, EP, '--project=' + path.join(H, 'ania.project.json'), '--lang=' + LANG, '--from=' + FRAMES[0], '--to=' + FRAMES[1], '--dir=' + dir, '--workers=3', '--force']);
}
const haveFrames = dir => fs.existsSync(dir) && fs.readdirSync(dir).filter(n => /^f_\d{5}\.jpg$/.test(n)).length === FRAMES[1] - FRAMES[0];
function compare(a, b) {
  const script = path.join(WORK, 'compare.py');
  fs.writeFileSync(script, [
    'import json, os, sys, numpy as np',
    'from PIL import Image',
    'A, B, lo, hi = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]); out = []',
    'for n in range(lo, hi):',
    "    f = 'f_%05d.jpg' % n; a = np.asarray(Image.open(os.path.join(A, f)).convert('RGB'), np.int16); b = np.asarray(Image.open(os.path.join(B, f)).convert('RGB'), np.int16)",
    '    d = np.abs(a - b).max(axis=2); ys = np.nonzero((d > 3).max(axis=1))[0]      # the rows that differ by more than capture noise does',
    '    out.append([n, int(d.max()), int((d > 0).sum()), int(ys.min()) if len(ys) else -1, int(ys.max()) if len(ys) else -1])',
    'print(json.dumps(out))'].join('\n'));
  const r = run(M.python, ['-I', '-X', 'utf8', script, a, b, String(FRAMES[0]), String(FRAMES[1])]);
  if (r.code !== 0 || !Array.isArray(r.json)) {
    throw new Error('the frames could not be compared: ' + r.err.slice(-300));
  }
  const rows = r.json.map(([frame, max, pixels, y0, y1]) => ({ frame, max, pixels, y0, y1 }));
  const identical = rows.filter(x => x.max === 0);
  const noise = rows.filter(x => x.max > 0 && x.max <= NOISE.levels && x.pixels <= NOISE.pixels);
  const more = rows.filter(x => x.max > NOISE.levels || x.pixels > NOISE.pixels);
  return { rows, identical: identical.length, noise: noise.length, more, worst: rows.reduce((m, x) => Math.max(m, x.max), 0), most: rows.reduce((m, x) => Math.max(m, x.pixels), 0) };
}
function frames() {
  say('\nTHE FRAMES: the walk\'s capture against the tool as it was');
  const mine = path.join(WALK, EP, LANG, 'frames');
  const before = path.join(WORK, 'before', 'frames');           // the old tool, as it was
  const fonts = path.join(WORK, 'before_fonts', 'frames');      // the old tool with the series' font line and nothing else
  if (!haveFrames(mine)) {
    step('the frames of the walk are there to compare', false, mine);
    return;
  }
  if (!haveFrames(before)) {
    say('  capturing the "before" frames with the old tool (120 frames)');
    captureOld(oldTool('captura.old', false), before);
  }
  if (!haveFrames(fonts)) {
    say('  capturing the "before, with the font line" frames (120 frames)');
    captureOld(oldTool('captura.oldfonts', true), fonts);
  }
  let reference = fonts;
  let c = compare(reference, mine);
  let note = '';
  if (c.more.length > ONE_CAPTURE) {
    // the kept frames were made from the engine's page as it was then. If the page changed since (other builders), make them again now.
    say('  the kept frames differ beyond noise in ' + c.more.length + ' frames: capturing them again from the engine as it is now');
    reference = path.join(WORK, 'before_fonts_now', 'frames');
    captureOld(oldTool('captura.oldfonts', true), reference);
    c = compare(reference, mine);
    note = ' (against a fresh capture: the frames kept from before no longer match, the engine\'s page changed since)';
  }
  // A few frames that still differ: is it the tool, or was it that one capture? The tool as it is now captures the same
  // frames once more. What the tool does wrong it does again; a frame that one capture drew with another grain it does not.
  let shown = mine;
  if (c.more.length && c.more.length <= ONE_CAPTURE) {
    const odd = c.more.map(x => x.frame + ' (' + x.max + ' levels in ' + x.pixels + ' pixels)');
    say('  ' + c.more.length + ' frame(s) of the walk differ beyond noise: ' + odd.join(', ') + '. Capturing the window once more with the tool as it is now');
    const again = path.join(WORK, 'again', 'frames');
    clear(path.join(WORK, 'again'));
    fs.mkdirSync(again, { recursive: true });
    node('tools/captura.cjs', [EP, '--project=' + path.join(H, 'ania.project.json'), '--lang=' + LANG, '--from=' + FRAMES[0], '--to=' + FRAMES[1], '--dir=' + again, '--workers=3', '--pr=2']);
    const c2 = haveFrames(again) ? compare(reference, again) : null;
    if (c2 && !c2.more.length) {
      c = c2;
      shown = again;
      note += ' (in a second capture by the same tool. The walk\'s own capture had ' + odd.length + ' frame(s) with another grain, ' + odd.join(', ') + ': one capture\'s, not the tool\'s; see "What the frame comparison can say")';
    }
  }
  step('the same frames come out as from the old tool with the series\' font line: every frame identical or within capture noise', c.more.length === 0,
    c.identical + ' of ' + c.rows.length + ' frames pixel for pixel identical, ' + c.noise + ' within noise (at most ' + c.worst + ' levels in at most ' + c.most + ' pixels of 2,073,600)' + note);
  const o = compare(before, shown);
  const rowsOf = o.more.filter(x => x.y0 >= 0);
  const band = rowsOf.length ? [Math.min(...rowsOf.map(x => x.y0)), Math.max(...rowsOf.map(x => x.y1))] : null;
  const small = o.more.every(x => x.max <= FONT_FIX.levels) && (!band || band[1] - band[0] <= FONT_FIX.band_px);
  step('against the old tool as it was: what differs beyond noise is small and in one band of the picture (the plate behind a headline, which the old tool sized before its font had loaded)', small,
    o.identical + ' identical, ' + o.noise + ' within noise, ' + o.more.length + ' differ more'
    + (o.more.length ? ': frames ' + o.more[0].frame + ' to ' + o.more[o.more.length - 1].frame + ', at most ' + Math.max(...o.more.map(x => x.max)) + ' levels' + (band ? ', and what is over 3 levels lies in rows ' + band[0] + ' to ' + band[1] + ' of 1080' : '') : ''));
}

// ================================================================ the units
const unit = {};
const unitDir = name => {
  const d = path.join(UNITS, name);
  fs.mkdirSync(d, { recursive: true });
  return d;
};

unit.gate = () => {
  const on = ['clock', 'type_floor', 'frames_ok'];
  const good = { ep: 'e01_x', lang: 'en', pass: true, at: new Date().toISOString(), input_hash: 'aaaa', standard_hash: 'bbbb',
    checks: [{ id: 'clock', pass: true, count: 0, detail: 'ok' }, { id: 'type_floor', pass: true, count: 0, detail: 'ok' }, { id: 'frames_ok', pass: true, count: 0, detail: '120 frames read' }] };
  const want = { ep: 'e01_x', lang: 'en', on, standard_hash: 'bbbb', input_hash: 'aaaa', since: Date.now() - 5000, mode: 'full' };
  const text = JSON.stringify(good, null, 1);
  const verdict = (g, w = want) => pipeline.checkGateReport(typeof g === 'string' ? g : JSON.stringify(g), w);
  const copy = change => {
    const g = JSON.parse(text);
    change(g);
    return g;
  };
  step('gate: a whole, passing report made now from this film is a pass', verdict(text).ok === true);
  let v = verdict(text.slice(0, Math.floor(text.length * 0.6)));
  step('gate: a report cut short is not a pass', v.ok === false && /cannot be read/.test(v.why), v.why);
  v = verdict('');
  step('gate: an empty report is not a pass', v.ok === false, v.why);
  v = verdict(copy(g => g.checks.pop()));
  step('gate: a report that lacks a check the standard turns on is not a pass', v.ok === false && /lacks checks.*frames_ok/.test(v.why), v.why);
  v = verdict(copy(g => { delete g.checks[1].pass; }));
  step('gate: a check without a verdict (its tool did not finish) is not a pass', v.ok === false && /without a name or a verdict/.test(v.why), v.why);
  v = verdict(copy(g => { g.checks[0].pass = false; }));
  step('gate: "pass": true over a failing check is not a pass', v.ok === false && /gate failed: clock/.test(v.why), v.why);
  v = verdict(copy(g => { g.pass = false; }));
  step('gate: no verdict of the whole, though every check passes, is not a pass', v.ok === false, v.why);
  v = verdict(copy(g => { g.partial = true; }));
  step('gate: a partial run is not a pass', v.ok === false && /partial/.test(v.why), v.why);
  v = verdict(copy(g => { g.input_hash = 'zzzz'; }));
  step('gate: a report made from another state of the film is not a pass', v.ok === false && /another state/.test(v.why), v.why);
  v = verdict(copy(g => { g.standard_hash = 'zzzz'; }));
  step('gate: a report made under another standard is not a pass', v.ok === false && /another standard/.test(v.why), v.why);
  v = verdict(copy(g => { g.at = '2026-01-01T00:00:00Z'; }));
  step('gate: a report older than the run (the gate wrote nothing new) is not a pass', v.ok === false && /older than this run/.test(v.why), v.why);
  v = verdict(copy(g => { g.checks[2].detail = 'no frames yet'; }));
  step('gate: a full gate that saw no frames is not a pass', v.ok === false && /without the captured frames/.test(v.why), v.why);
  step('gate: the same report is a pass for a draft gate, which runs before the capture', verdict(copy(g => { g.checks[2].detail = 'no frames yet'; }), { ...want, mode: 'draft' }).ok === true);
  v = verdict(copy(g => { g.ep = 'e02_y'; }));
  step('gate: the report of another film is not a pass', v.ok === false, v.why);
  // item 3: a check that could not run is the tool's fault, said apart from a check that judged and failed
  v = verdict(copy(g => { g.pass = false; g.checks[1] = { id: 'type_floor', pass: false, error: true, count: 1, detail: 'the check could not run: boom', findings: ['boom'] }; g.errors = ['type_floor']; }));
  step('item 3: a gate whose check could not run is a TOOL error: the why says so, names the check, and says nothing of the film to fix', v.ok === false && v.tool === true && /gate TOOL could not run 1 check \(type_floor\)/.test(v.why) && /not a verdict on the film/.test(v.why) && !/gate failed/.test(v.why) && v.broke.join() === 'type_floor', v.why);
  v = verdict(copy(g => { g.pass = false; g.checks[0].pass = false; g.checks[1] = { id: 'type_floor', pass: false, error: true, count: 1, detail: 'could not run', findings: [] }; }));
  step('item 3: a film that failed one check while another could not run says both, the failure first', v.ok === false && !v.tool && /^the gate failed: clock \(and the gate tool could not run type_floor\)/.test(v.why) && v.failing.join() === 'clock' && v.broke.join() === 'type_floor', v.why);
  v = verdict(copy(g => { g.checks[1].pass = false; }));
  step('item 3: a check that judged and failed is still "the gate failed", with no tool error in it', v.ok === false && /^the gate failed: type_floor$/.test(v.why) && !v.tool && v.broke.length === 0, v.why);
};

// item 3: how a gate job that ended badly is explained: the film failed, a check could not run, or the tool died
unit.gate_ended = () => {
  const failedFilm = { ok: false, why: 'the gate failed: clock', failing: ['clock'] };
  const explain = (log, verdict = failedFilm) => {
    const dir = unitDir('gate_ended');
    fs.writeFileSync(path.join(dir, 'log.txt'), log);
    const ctx = { ep: 'e01_x', lang: 'en', W: dir, P: { work: dir, cfg: {} }, opt: {}, S: { stages: {}, options: {} } };
    return pipeline.stage.gate_draft.explain.call({ verdict: async () => verdict }, ctx, { job: { dir } });
  };
  return (async () => {
    let why = await explain('gate e01_x en: FAILED\n{"pass":false,"failed":["clock"],"file":"x"}\n');
    step('item 3: a gate that judged the film and failed it is explained by the verdict', /the gate failed: clock/.test(why), why);
    why = await explain('some table\nTypeError: boom\n    at main\n');
    step('item 3: a gate tool that died (no result line) is reported as a crash of the tool, with the end of its log, not as a failed film', /gate TOOL crashed/.test(why) && /TypeError: boom/.test(why) && /not a verdict|says nothing of the film/.test(why) && !/gate failed/.test(why), why);
    why = await explain('');
    step('item 3: a gate job with an empty log is a crash too', /gate TOOL crashed/.test(why) && /its log is empty/.test(why), why);
    why = await explain('{"pass":false,"failed":[],"file":"x","errors":["type_floor"],"error":"the check type_floor could not run: a tool error, not a verdict on the film. See gate.json"}\n', { ok: false, tool: true, why: 'the gate TOOL could not run 1 check (type_floor): a tool error, not a verdict on the film' });
    step('item 3: a result line with "error" and no failed check is the tool\'s error, said as such', /gate TOOL could not run 1 check \(type_floor\)/.test(why) && !/gate failed/.test(why), why);
    why = await explain('{"pass":false,"failed":[],"file":"x","error":"the check type_floor could not run"}\n', { ok: false, why: 'the gate wrote no report (x)' });
    step('item 3: when the report itself is missing but the result line has an "error", the line\'s error is the why', /gate TOOL failed, not the film: the check type_floor could not run/.test(why), why);
    why = await explain('{"running":true,"why":"another gate is still running"}\n');
    step('item 3: a gate that found another gate running is still said to be waiting for it', /another gate of this episode was running/.test(why), why);
  })();
};

unit.lock = async () => {
  const dir = unitDir('locks');
  const lock = (verb, ...a) => node('tools/lock.cjs', [verb, '--dir=' + dir, ...a]);
  // a process that has ended: its id is what a dead holder leaves in a lock
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  const record = JSON.stringify({ id: 'deadbeef0001', owner: 'e09_9.9 en (made up)', pid: Number(dead.stdout), host: os.hostname(), at: '2026-12-18T08:01:00.000Z', cmd: 'captura.cjs' });
  const file = path.join(dir, 'capture.lock');
  fs.writeFileSync(file, record);
  let r = lock('status', '--name=capture');
  const l = r.json && r.json.locks && r.json.locks[0];
  step('lock: a lock whose holder is dead is reported as held, by whom, and that the process does not live', r.code === 0 && l && l.held === true && l.alive === false && l.owner === 'e09_9.9 en (made up)' && /release --name=capture --id=deadbeef0001/.test(l.advice), l && l.advice.slice(0, 110));
  r = lock('run', '--name=capture', '--owner=second', '--', process.execPath, '-e', 'process.exit(0)');
  step('lock: a second holder is refused, and the dead holder\'s lock is not cleared', r.code === 2 && r.json && r.json.refused && fs.readFileSync(file, 'utf8') === record);
  r = lock('run', '--name=capture', '--owner=queued', '--queue', '--poll=0.2', '--wait=1', '--', process.execPath, '-e', 'process.exit(0)');
  step('lock: a queued holder waits and gives up after its limit; the lock is still not cleared', r.code === 3 && r.json && r.json.waiting && fs.readFileSync(file, 'utf8') === record);
  r = lock('release', '--name=capture', '--id=wrong');
  step('lock: a release without the id written in the lock is refused', r.code === 2 && fs.existsSync(file));
  r = lock('release', '--name=capture', '--id=deadbeef0001');
  step('lock: a person releases it by its id', r.code === 0 && r.json && r.json.released === true && !fs.existsSync(file));
  // a lock in use
  const holder = spawn(process.execPath, [path.join(ENGINE, 'tools', 'lock.cjs'), 'run', '--name=capture', '--owner=first', '--dir=' + dir, '--', process.execPath, '-e', 'setTimeout(() => {}, 2500)'], { stdio: 'ignore' });
  const ended = new Promise(res => holder.on('exit', res));
  for (let i = 0; i < 50 && !fs.existsSync(file); i++) {
    await new Promise(res => setTimeout(res, 100));
  }
  r = lock('status', '--name=capture');
  const live = r.json && r.json.locks[0];
  const second = lock('run', '--name=capture', '--owner=second', '--', process.execPath, '-e', 'process.exit(0)');
  step('lock: while a holder works, the lock says so and a second holder is refused', live && live.held && live.alive === true && live.owner === 'first' && second.code === 2);
  const queued = lock('run', '--name=capture', '--owner=queued', '--queue', '--poll=0.2', '--wait=20', '--', process.execPath, '-e', 'console.log(JSON.stringify({ran: true}))');
  await ended;
  step('lock: a queued holder runs once the first has given the lock back, and gives it back itself', queued.code === 0 && queued.json && queued.json.ran === true && !fs.existsSync(file));
  r = lock('run', '--name=capture', '--owner=fails', '--', process.execPath, '-e', 'process.exit(7)');
  step('lock: the command\'s own exit code comes back, and the lock is given back after a failure too', r.code === 7 && !fs.existsSync(file));
  step('lock: the advice to release names the folder of a lock that is not in the machine\'s usual one', l && l.advice.includes('--dir=' + dir), l && l.advice.slice(-90));
  // a lock is created, then written: a reader that comes between the two must not take it for a lock without a record
  fs.writeFileSync(file, '');
  const writer = spawn(process.execPath, ['-e', 'setTimeout(() => require("fs").writeFileSync(process.argv[1], process.argv[2]), 350)', file, record], { stdio: 'ignore' });
  r = lock('status', '--name=capture');
  await new Promise(res => writer.on('exit', res));
  const late = r.json && r.json.locks && r.json.locks[0];
  step('lock: a lock found empty while it is being written is read again, and its owner is known', late && late.held === true && late.id === 'deadbeef0001' && late.owner === 'e09_9.9 en (made up)', late && JSON.stringify(late).slice(0, 100));
  fs.writeFileSync(file, '');
  r = lock('status', '--name=capture');
  step('lock: a lock that stays empty is still a lock: held, with no record', r.json && r.json.locks[0].held === true && r.json.locks[0].id === null);
  fs.unlinkSync(file);
};

unit.tree = () => {
  const dir = unitDir('tree');
  const proj = path.join(dir, 'project');
  fs.mkdirSync(path.join(proj, 'episodes', 'e01_x', 'en'), { recursive: true });
  fs.mkdirSync(path.join(proj, 'shared'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'episodes', 'e01_x', 'episode.js'), 'export const film = 1;\n');
  fs.writeFileSync(path.join(proj, 'episodes', 'e01_x', 'en', 'script.json'), '{"lines": []}');
  fs.writeFileSync(path.join(proj, 'shared', 'kit.js'), 'export const kit = 1;\n');
  fs.writeFileSync(path.join(proj, 'project.json'), JSON.stringify({ work: 'out', pilot: 'e01_x', pipeline: { tree: ['shared'] } }));
  const pj = '--project=' + path.join(proj, 'project.json');
  const out = path.join(proj, 'out');
  const P = require('../tools/lib.cjs').project({ project: proj });
  const copy = fs.copyFileSync;
  let refused = false;
  try {
    fs.copyFileSync = (src, dst, flags) => {
      copy(src, dst, flags);
      if (path.basename(src) === 'episode.js') fs.writeFileSync(dst, 'different during copy');
    };
    worktree.make(P, 'e01_x', 'en');
  } catch (e) {
    refused = /sources changed/.test(e.message);
  } finally {
    fs.copyFileSync = copy;
  }
  step('tree: a different copy with unchanged live sources stays incomplete', refused && !worktree.status(P, 'e01_x', 'en').current);
  let r = node('tools/worktree.cjs', ['make', 'e01_x', pj]);
  const tree = r.json && r.json.tree;
  const copyJs = tree && path.join(tree, 'episodes', 'e01_x', 'episode.js');
  step('tree: made of real copies (no link, no hard link), with its marker and its own project file', r.code === 0 && r.json.made === true && r.json.files === 3 && fs.existsSync(path.join(tree, worktree.MARKER))
    && fs.existsSync(path.join(tree, 'shared', 'kit.js')) && !fs.lstatSync(copyJs).isSymbolicLink() && fs.statSync(copyJs).nlink === 1 && fs.existsSync(r.json.project), r.json ? r.json.files + ' files' : r.err.slice(-200));
  fs.writeFileSync(copyJs, 'changed in the tree\n');
  step('tree: writing in the tree does not reach the live file', fs.readFileSync(path.join(proj, 'episodes', 'e01_x', 'episode.js'), 'utf8') === 'export const film = 1;\n');
  r = node('tools/worktree.cjs', ['make', 'e01_x', pj]);
  step('tree: asked again with the same sources, the tree is kept', r.code === 0 && r.json.made === false);
  fs.writeFileSync(path.join(proj, 'episodes', 'e01_x', 'episode.js'), 'export const film = 2;\n');
  r = node('tools/worktree.cjs', ['make', 'e01_x', pj]);
  step('tree: after a change in the sources it is made again', r.code === 0 && r.json.made === true && fs.readFileSync(copyJs, 'utf8') === 'export const film = 2;\n');

  const plain = path.join(out, 'not_a_tree');
  fs.mkdirSync(plain, { recursive: true });
  fs.writeFileSync(path.join(plain, 'keep.txt'), 'keep');
  r = node('tools/worktree.cjs', ['remove', plain, pj]);
  step('tree: the remover refuses a folder without the marker', r.code === 2 && r.json && /marker/.test(r.json.refused) && fs.existsSync(path.join(plain, 'keep.txt')), r.json && r.json.refused.slice(0, 100));
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, worktree.MARKER), JSON.stringify({ made_by: 'tools/worktree.cjs', complete: true }));
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
  r = node('tools/worktree.cjs', ['remove', outside, pj]);
  step('tree: the remover refuses a marked folder that is not under the work folder', r.code === 2 && r.json && /under the project's work folder/.test(r.json.refused) && fs.existsSync(path.join(outside, 'keep.txt')));
  r = node('tools/worktree.cjs', ['remove', out, pj]);
  step('tree: the remover refuses the work folder itself', r.code === 2 && fs.existsSync(tree));

  // links: made here only to prove that they are never followed. If this system does not let a link be made, the two cases are skipped.
  const live = path.join(dir, 'live');
  fs.mkdirSync(live, { recursive: true });
  fs.writeFileSync(path.join(live, 'precious.txt'), 'the live folder');
  let linked = true;
  try {
    fs.symlinkSync(live, path.join(tree, 'link_to_live'), 'junction');
    fs.symlinkSync(tree, path.join(out, 'tree_by_link'), 'junction');
  } catch (e) {
    linked = false;
    say('  skipped: this system did not let the proof make a directory link (' + e.code + ')');
  }
  if (linked) {
    r = node('tools/worktree.cjs', ['remove', path.join(out, 'tree_by_link'), pj]);
    step('tree: the remover refuses a tree reached through a link', r.code === 2 && fs.existsSync(tree) && fs.existsSync(path.join(tree, worktree.MARKER)), r.json && r.json.refused.slice(0, 90));
    fs.rmdirSync(path.join(out, 'tree_by_link'));      // the link itself
  }
  if (linked) {
    // a marked tree reached through a link INSIDE the work folder: refused. The same project reached through a link ABOVE
    // its work folder (as /tmp is on macOS, or a home folder that is a link): that is the computer's layout, and it works.
    const real = path.join(out, 'real_dir');
    fs.mkdirSync(path.join(real, 'tree2'), { recursive: true });
    fs.writeFileSync(path.join(real, 'tree2', worktree.MARKER), JSON.stringify({ made_by: 'tools/worktree.cjs', complete: true }));
    fs.symlinkSync(real, path.join(out, 'link_dir'), 'junction');
    r = node('tools/worktree.cjs', ['remove', path.join(out, 'link_dir', 'tree2'), pj]);
    step('tree: a marked tree behind a link inside the work folder is refused', r.code === 2 && /through a link/.test((r.json || {}).refused || '') && fs.existsSync(path.join(real, 'tree2', worktree.MARKER)), r.json && r.json.refused.slice(0, 90));
    fs.rmdirSync(path.join(out, 'link_dir'));
    fs.symlinkSync(proj, path.join(dir, 'project_by_link'), 'junction');
    const pl2 = '--project=' + path.join(dir, 'project_by_link', 'project.json');
    r = node('tools/worktree.cjs', ['make', 'e01_x', '--lang=es', pl2]);
    const t2 = r.json && r.json.tree;
    const r3 = t2 ? node('tools/worktree.cjs', ['remove', t2, pl2]) : { code: -1 };
    step('tree: a project that is itself reached through a link (a link above its work folder) makes and removes its trees', r.code === 0 && r3.code === 0 && !fs.existsSync(t2), r3.json && (r3.json.refused || r3.json.files + ' files removed'));
    fs.rmdirSync(path.join(dir, 'project_by_link'));
  }
  r = node('tools/worktree.cjs', ['remove', tree, pj]);
  step('tree: the remover takes a marked tree under the work folder', r.code === 0 && r.json && r.json.files >= 4 && !fs.existsSync(tree), r.json ? r.json.files + ' files, ' + r.json.links + ' link(s) unlinked' : r.err.slice(-200));
  if (linked) {
    step('tree: a link inside the tree was unlinked and the folder it pointed to is whole', r.json && r.json.links === 1 && fs.readFileSync(path.join(live, 'precious.txt'), 'utf8') === 'the live folder');
  }
};

unit.recapture = () => {
  const dir = unitDir('recapture');
  // 40 small frames of a slow move; a "bad" frame has a block of the picture missing (drawn white)
  const make = path.join(dir, 'frames.py');
  fs.writeFileSync(make, [
    'import os, sys, numpy as np',
    'from PIL import Image',
    'out, bad = sys.argv[1], set(int(x) for x in sys.argv[2].split(",") if x); os.makedirs(out, exist_ok=True)',
    'x = np.linspace(0, 1, 480)[None, :]; y = np.linspace(0, 1, 270)[:, None]',
    'for n in range(40):',
    '    a = np.clip(40 + 150 * x + 40 * y + n * 0.3, 0, 255) * np.ones((270, 480)); a = a.astype(np.uint8)',
    '    if n in bad: a[60:210, 120:360] = 255',
    "    Image.fromarray(a).convert('RGB').save(os.path.join(out, 'f_%05d.jpg' % n), quality=90)"].join('\n'));
  // what a second capture gives: the same bad picture again (it was moved to frames_bad), or the good one
  const again = path.join(dir, 'capture_same.cjs');
  const good = path.join(dir, 'capture_good.cjs');
  const hook = from => [
    "const fs = require('fs'), path = require('path'); const o = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => a.slice(2).split('=')));",
    "for (let f = +o.from; f < +o.to; f++) { const n = 'f_' + String(f).padStart(5, '0') + '.jpg', to = path.join(o.dir, n); if (!fs.existsSync(to)) fs.copyFileSync(path.join(o.dir, '..', '" + from + "', n), to); }",
    "fs.writeFileSync(path.join(o.dir, '..', 'capture_argv.json'), JSON.stringify(process.argv.slice(2)));",
    "console.log(JSON.stringify({ captured: 1 }));"].join('\n');
  fs.writeFileSync(again, hook('frames_bad'));
  fs.writeFileSync(good, hook('good'));
  const finder5 = path.join(dir, 'finder5.cjs');
  fs.writeFileSync(finder5, "console.log(JSON.stringify({ frames: 40, bad: [{ frame: 20, count: 5 }] })); process.exit(1);\n");
  const broken = path.join(dir, 'finder_broken.cjs');
  fs.writeFileSync(broken, "console.error('the detector fell over'); process.exit(3);\n");
  const setUp = (name, bad) => {
    const base = path.join(dir, name);
    const r = run(M.python, ['-I', '-X', 'utf8', make, path.join(base, 'frames'), bad.join(',')]);
    run(M.python, ['-I', '-X', 'utf8', make, path.join(base, 'good'), '']);
    if (r.code !== 0) {
      throw new Error('the made-up frames could not be drawn: ' + r.err.slice(-200));
    }
    return base;
  };
  const rec = (base, ...a) => node('tools/recapture.cjs', ['e01_x', '--frames=' + path.join(base, 'frames'), '--no-lock', ...a]);
  const bytes = (base, n, folder = 'frames') => fs.readFileSync(path.join(base, folder, 'f_' + String(n).padStart(5, '0') + '.jpg'));

  // a run of 2, found by the real detector, that comes out the same again: held
  let base = setUp('run2', [10, 11]);
  const was10 = bytes(base, 10);
  let r = rec(base, '--capture=' + again);
  let j = r.json || {};
  const heldFiles = fs.existsSync(path.join(base, 'frames_bad')) ? fs.readdirSync(path.join(base, 'frames_bad')).filter(n => n.endsWith('.held.jpg')) : [];
  step('recapture: glitch.py finds the run of 2, it is moved aside with one neighbour each side and captured once more', JSON.stringify(j.found) === '[[10,2]]' && j.moved === 4, JSON.stringify(j.found) + ', ' + j.moved + ' moved');
  step('recapture: the run of 2 comes out the same again and is held on the frame before it', r.code === 0 && JSON.stringify(j.held) === '[[10,2]]' && j.left.length === 0
    && bytes(base, 10).equals(bytes(base, 9)) && bytes(base, 11).equals(bytes(base, 9)), 'exit ' + r.code);
  step('recapture: the frames it replaced are kept, and the ledger names them', heldFiles.length === 2 && fs.readFileSync(path.join(base, 'frames_bad', heldFiles[0])).equals(was10)
    && (readJson(path.join(base, 'repairs.json'), [])).filter(e => /^held on frame 9$/.test(e.action)).length === 2, heldFiles.join(' '));

  // a run of 5: too long to hold. It is left, and the film fails
  base = setUp('run5', [20, 21, 22, 23, 24]);
  const was = [20, 21, 22, 23, 24].map(n => bytes(base, n));
  r = rec(base, '--capture=' + again, '--finder=' + finder5);
  j = r.json || {};
  step('recapture: a run of 5 is not held: it is left as it was and the film fails', r.code === 1 && JSON.stringify(j.left) === '[[20,5]]' && j.held.length === 0 && [20, 21, 22, 23, 24].every((n, i) => bytes(base, n).equals(was[i]))
    && (readJson(path.join(base, 'repairs.json'), [])).some(e => /still flagged/.test(e.action)), 'exit ' + r.code + ', left ' + JSON.stringify(j.left));

  // a run the second capture clears
  base = setUp('cleared', [30]);
  r = rec(base, '--capture=' + good);
  j = r.json || {};
  step('recapture: a bad frame that the second capture draws right is cleared, nothing is held', r.code === 0 && JSON.stringify(j.cleared) === '[[30,1]]' && j.held.length === 0 && bytes(base, 30).equals(bytes(base, 30, 'good')), JSON.stringify(j.cleared));

  const argv = readJson(path.join(base, 'capture_argv.json'), []);
  step('recapture: without --pr the second capture is told none (captura.cjs draws at its own)', argv.length > 0 && !argv.some(a => a.startsWith('--pr')), argv.join(' ').slice(0, 120));
  base = setUp('pr', [30]);
  r = rec(base, '--capture=' + good, '--pr=1', '--capture-args=' + JSON.stringify(['--plates=0', '--notype']));
  const argv2 = readJson(path.join(base, 'capture_argv.json'), []);
  step('recapture: the second capture draws as the first did: it is given the capture\'s pixel ratio and its other arguments', r.code === 0 && argv2.includes('--pr=1') && argv2.includes('--plates=0') && argv2.includes('--notype'), argv2.join(' ').slice(0, 140));
  r = rec(base, '--capture=' + good, '--capture-args=--plates=0');
  step('recapture: --capture-args that is not a JSON list is an error', r.code === 1 && /JSON list/.test((r.json || {}).error || ''));
  r = rec(base, '--capture=' + good, '--pr=0');
  step('recapture: a pixel ratio of 0 is an error', r.code === 1 && /pixel ratio/.test((r.json || {}).error || ''));

  // clean frames, and a detector that fails
  base = setUp('clean', []);
  r = rec(base, '--capture=' + again);
  step('recapture: clean frames: nothing found, nothing moved', r.code === 0 && r.json && r.json.found.length === 0 && !fs.existsSync(path.join(base, 'frames_bad')));
  r = rec(base, '--capture=' + again, '--finder=' + broken);
  step('recapture: a detector that does not finish is a failure, never "nothing found"', r.code === 1 && r.json && /did not finish/.test(r.json.error || ''), r.json && r.json.error);
};

unit.deliver = async () => {
  const dir = unitDir('deliver');
  const proj = path.join(dir, 'project');
  const W = path.join(proj, 'out', 'e01_x', 'en');
  const stage = path.join(W, 'stage');
  fs.mkdirSync(path.join(proj, 'episodes', 'e01_x', 'en'), { recursive: true });
  fs.mkdirSync(stage, { recursive: true });
  fs.writeFileSync(path.join(proj, 'project.json'), JSON.stringify({ work: 'out', pilot: 'e01_x' }));
  const film = path.join(stage, '01_x.mp4');
  const srt = path.join(stage, '01_x.srt');
  fs.writeFileSync(film, crypto.randomBytes(300000));
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:02,000\nA made-up line.\n');
  const pj = '--project=' + proj;
  const deliver = () => py('tools/deliver.py', ['deliver', 'e01_x', 'en', pj]);
  const to = path.join(proj, 'out', 'deliver', 'en');

  let r = py('tools/deliver.py', ['record', 'e01_x', 'en', pj, '--stage=encode', '--files=' + film + ',' + srt, '--from=' + JSON.stringify({ inputs: 'abc' })]);
  let Mf = readJson(path.join(proj, 'out', 'deliverables.json'), { films: {} });
  let e = ((Mf.films['e01_x/en'] || {}).files || {})['01_x.mp4'];
  step('deliver: a finishing stage records its files in the one manifest: size, sha256, what they were built from, when', r.code === 0 && e && e.size === 300000 && e.sha256 === sha256(film) && e.stage === 'encode' && e.built_from.inputs === 'abc' && !!e.at);
  r = deliver();
  step('deliver: a film with no passing full gate is refused', r.code === 2 && r.json && /no passing full gate/.test(r.json.refused) && !fs.existsSync(to), r.json && r.json.refused.slice(0, 90));

  const music = path.join(stage, 'music', '01_x.mp4');
  fs.mkdirSync(path.dirname(music)); fs.writeFileSync(music, 'music');
  r = py('tools/deliver.py', ['record', 'e01_x', 'en', pj, '--stage=music', '--files=' + music]);
  const files = readJson(path.join(proj, 'out', 'deliverables.json')).films['e01_x/en'].files;
  step('deliver: recording the music version preserves the film', r.code === 0 && files['01_x.mp4'].file === film && files['music_01_x.mp4']?.file === music);

  const gate = path.join(W, 'gate.json');
  const episode = path.join(proj, 'episodes', 'e01_x', 'episode.js');
  fs.writeFileSync(episode, 'window.test = 1;');
  const rules = require('../tools/rules.cjs'), P = require('../tools/lib.cjs').project({ project: proj });
  const hashes = { input_hash: await rules.inputHash(P, 'e01_x', 'en'), standard_hash: rules.standardHash(P) };
  fs.writeFileSync(gate, JSON.stringify({ ep: 'e01_x', lang: 'en', pass: true, ...hashes, checks: [] }));
  const full = extra => fs.writeFileSync(path.join(W, 'gate.full.json'), JSON.stringify({ ep: 'e01_x', lang: 'en', pass: true, at: 'now', ...hashes, gate_sha256: sha256(gate), window: null,
    files: { '01_x.mp4': { file: film, sha256: sha256(film), size: 300000 }, '01_x.srt': { file: srt, sha256: sha256(srt), size: fs.statSync(srt).size } }, ...extra }));
  full({ window: [10, 14] });
  r = deliver();
  step('deliver: a window build is refused', r.code === 2 && /window build/.test(r.json.refused));
  full({ pass: false });
  r = deliver();
  step('deliver: a full gate record that is not a pass is refused', r.code === 2);
  full({});
  fs.writeFileSync(gate, JSON.stringify({ ep: 'e01_x', lang: 'en', pass: false, checks: [] }));
  r = deliver();
  step('deliver: a gate result that changed since it was recorded is refused', r.code === 2 && /gate result changed/.test(r.json.refused));
  fs.writeFileSync(gate, JSON.stringify({ ep: 'e01_x', lang: 'en', pass: true, ...hashes, checks: [] }));
  full({});
  const original = fs.readFileSync(film);
  const changed = Buffer.from(original);
  changed[150000] ^= 0x01;
  fs.writeFileSync(film, changed);
  r = deliver();
  step('deliver: a file changed after its full gate is refused', r.code === 2 && /changed after its full gate/.test(r.json.refused) && !fs.existsSync(to));
  fs.writeFileSync(film, original);
  fs.writeFileSync(episode, 'window.test = 2;');
  r = deliver();
  step('deliver: current inputs must match the gate', r.code === 2 && /changed/.test(r.json.refused));
  fs.writeFileSync(episode, 'window.test = 1;');
  const held = path.join(to, '.deliver.writing');
  fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(held, 'another delivery');
  r = deliver();
  step('deliver: a held destination stays untouched', r.code === 1 && !fs.existsSync(path.join(to, '01_x.mp4')) && fs.existsSync(held));
  fs.unlinkSync(held);

  r = deliver();
  Mf = readJson(path.join(proj, 'out', 'deliverables.json'), { films: {} });
  e = ((Mf.films['e01_x/en'] || {}).files || {})['01_x.mp4'];
  const copy = path.join(to, '01_x.mp4');
  step('deliver: a gated film is copied, each copy read back past the cache, and the manifest says so', r.code === 0 && r.json && r.json.delivered.length === 2 && fs.readFileSync(copy).equals(original)
    && e && e.delivered && e.delivered.sha256 === sha256(film) && e.stage === 'encode', r.json ? r.json.read : r.err.slice(-200));
  const uncached = r.json && !/CACHED/.test(r.json.read);
  step('deliver: the read back is truly uncached on this system', uncached, r.json && r.json.read);

  // one byte of the delivered copy changes after the copy (a bad disk, a bad cable): the uncached verify catches it
  r = py('tools/deliver.py', ['verify', copy, '--sha256=' + e.sha256]);
  step('deliver: verify passes on the delivered copy as it was written', r.code === 0 && r.json && r.json.ok === true);
  r = run(M.python, ['-I', '-c', [
    "import sys; sys.path.insert(0, 'tools'); import deliver",
    "def broken(path): raise OSError(5, 'disk failure')",
    "deliver._windows = deliver._linux = deliver._mac = broken",
    "try: deliver.sha256_uncached(sys.argv[1])",
    "except RuntimeError as e: sys.exit(0 if 'disk failure' in str(e) else 2)",
    "sys.exit(1)",
  ].join('\n'), copy]);
  step('deliver: an uncached read error cannot pass through the cache', r.code === 0, r.err);
  const bad = Buffer.from(original);
  bad[123456] ^= 0x04;
  fs.writeFileSync(copy, bad);
  r = py('tools/deliver.py', ['verify', copy, '--sha256=' + e.sha256]);
  step('deliver: one byte changed in the delivered copy afterwards is caught', r.code === 1 && r.json && r.json.ok === false && r.json.sha256 !== e.sha256, r.json && r.json.read);
  r = py('tools/deliver.py', ['verify', copy, '--against=' + film]);
  step('deliver: and caught against the source file too', r.code === 1 && r.json && r.json.ok === false);

  r = deliver();
  const previous = fs.readdirSync(to).filter(n => n.endsWith('.previous'));
  step('deliver: delivering again sets aside the copy that had changed and puts the good one in place; the file that was right is left as it is', r.code === 0 && previous.length === 1 && /^01_x\.mp4\./.test(previous[0])
    && fs.readFileSync(path.join(to, previous[0])).equals(bad) && fs.readFileSync(copy).equals(original) && same(r.json.already_there, ['01_x.srt']), previous.join(' ') + '; already there: ' + (r.json && r.json.already_there));
  r = deliver();
  step('deliver: a third delivery of the same film copies nothing and sets nothing aside (each file read past the cache)', r.code === 0 && r.json.delivered.length === 2 && r.json.already_there.length === 2 && !/CACHED/.test(r.json.read)
    && fs.readdirSync(to).filter(n => n.endsWith('.previous')).length === 1 && fs.readdirSync(to).length === 3, fs.readdirSync(to).join(' '));
  r = py('tools/deliver.py', ['list', pj]);
  step('deliver: list reads the manifest', r.code === 0 && r.json && r.json.films['e01_x/en'].delivered === 2);
};

unit.tiers = () => {
  const final = { tier: 'final', ...pipeline.TIERS.final };
  const lower = { tier: 'custom', samples: 48, noise: 0.02, scale: 100 };
  const seen = { have: 400, frames: 1000 };
  let why = pipeline.mixRefusal(null, final, seen, false);
  step('tiers: plates that are there with no record of their samples are not added to without --mix', !!why && /no record of the samples/.test(why), why && why.slice(0, 100));
  why = pipeline.mixRefusal(lower, final, seen, false);
  step('tiers: a film traced at 48 samples is not continued at 64 (the fault of one film of the course)', !!why && /48 samples.*64/.test(why), why && why.slice(0, 100));
  step('tiers: the same tier goes on', pipeline.mixRefusal(final, final, seen, false) === null);
  step('tiers: --mix accepts it, by name', pipeline.mixRefusal(lower, final, seen, true) === null);
  step('tiers: a film with no plates yet takes any tier', pipeline.mixRefusal(null, lower, { have: 0, frames: 1000 }, false) === null);
  const cmd = pipeline.traceCommand({ M: { blender: 'blender', cycles_device: 'CUDA' }, W: path.join('w', 'e01_x', 'en') }, { tier: 'B', ...pipeline.TIERS.B }, 'out', 15);
  step('tiers: the preview B command is 16 samples at half size, every 15th frame, on the machine\'s device', cmd[0] === 'blender' && cmd.includes('--samples=16') && cmd.includes('--scale=50') && cmd.includes('--step=15') && cmd.includes('--device=CUDA')
    && cmd.includes(path.join(ENGINE, 'cycles', 'render.py')), cmd.slice(4).join(' '));
  step('tiers: the final tier is the lab\'s recommendation (64 samples, threshold 0.02, full size)', pipeline.TIERS.final.samples === 64 && pipeline.TIERS.final.noise === 0.02 && pipeline.TIERS.final.scale === 100);
  // ---- one table: cycles/tiers.json, read by the driver (JavaScript) and by the farm (Python) alike
  const table = readJson(path.join(ENGINE, 'cycles', 'tiers.json'), {});
  const T = require('../cycles/tiers.cjs');
  const names = Object.keys(table.tiers || {});
  step('tiers: the table holds every tier the driver had (final, hero, between, A, B) and every tier the farm had (preview, draft, standard, final, and its hero as hero96)',
    ['final', 'hero', 'between', 'A', 'B', 'preview', 'draft', 'standard', 'hero96'].every(n => names.includes(n)), names.join(' '));
  step('tiers: the default is the course\'s final settings, and every tier says what it is for and which denoiser it means', table.default === 'final' && T.DEFAULT === 'final'
    && names.every(n => typeof table.tiers[n].for === 'string' && table.tiers[n].for.length > 20 && table.tiers[n].denoiser === 'oidn' && table.denoisers.oidn));
  step('tiers: the driver\'s table IS the file (every name, every number)', same(Object.keys(pipeline.TIERS), names)
    && names.every(n => ['samples', 'noise', 'scale'].every(k => pipeline.TIERS[n][k] === table.tiers[n][k])));
  const src = fs.readFileSync(path.join(ENGINE, 'tools', 'pipeline.cjs'), 'utf8');
  const numbers = src.split('\n').filter(l => /\b(samples|noise|scale)\s*:\s*[\d.]+/.test(l) && !/^\s*\/\//.test(l));
  step('tiers: tools/pipeline.cjs holds no tier\'s numbers (no "samples: 64" in its code)', numbers.length === 0 && /require\('\.\.\/cycles\/tiers\.cjs'\)/.test(src), numbers.slice(0, 2).join(' | '));
  step('tiers: an alias is the tier it names; a name the table lacks is an error that lists the names', T.resolve('baseline').tier === 'final' && T.resolve('farm_hero').samples === 96 && T.resolve('preview_b').scale === 50
    && (() => { try { T.resolve('best'); return false; } catch (e) { return /no such tier: best \(tiers: final, /.test(e.message); } })());
  step('tiers: a tier with another count of samples is called by the table\'s name for those numbers, or custom: a name means its own numbers',
    T.quality('final', { samples: 48 }).tier === 'standard' && T.quality('final', { samples: 50 }).tier === 'custom' && T.quality('hero', {}).tier === 'hero' && T.quality(undefined, {}).tier === 'final');
  step('tiers: frames of a reduced size have a folder of their own; full-size frames are in the plates folder', T.dirOf('p', T.resolve('B')) === path.join('p', '_tier_B') && T.dirOf('p', T.resolve('hero')) === 'p');
  const pyT = py('cycles/tiers.py', []);
  const jsT = { default: T.DEFAULT, tiers: T.table(), aliases: T.aliases() };
  step('tiers: the Python reader (the farm\'s) gives the same table as the JavaScript one (the driver\'s)', pyT.code === 0 && same(pyT.json, jsT), pyT.err.slice(-120));
  const pyQ = run(M.python, ['-I', '-X', 'utf8', '-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); import tiers as t; print(json.dumps([t.quality("final", dict(samples=48)), t.quality("farm_hero"), t.same(dict(samples=64, noise=0.02, scale=100), t.resolve("final")), t.dir_of("p", t.resolve("B")), t.stamp(t.resolve("A"), device="OPTIX")]))', path.join(ENGINE, 'cycles')]);
  step('tiers: both readers name a quality the same way, and a stamp is {tier, samples, noise, scale} and what is added', pyQ.code === 0 && pyQ.json && same(pyQ.json[0], T.quality('final', { samples: 48 })) && same(pyQ.json[1], T.resolve('farm_hero'))
    && pyQ.json[2] === true && pyQ.json[3] === path.join('p', '_tier_B') && same(pyQ.json[4], T.stamp(T.resolve('A'), { device: 'OPTIX' })) && same(Object.keys(pyQ.json[4]), ['tier', 'samples', 'noise', 'scale', 'device']), pyQ.err.slice(-160));
  // ---- the two readers on input that is wrong, and on the name they give themselves ("custom"): the same answer or
  // an error in both, nothing rounded in one and kept in the other
  const Q = { samples: 80, noise: 0.02, scale: 100 };
  const F = { samples: 64, noise: 0.02, scale: 100 };
  const asks = [['quality', ['custom', Q]], ['quality', ['custom', F]], ['quality', ['custom', { samples: 80 }]], ['quality', ['final', { samples: '48' }]], ['quality', ['final', { samples: 48.5 }]],
    ['quality', ['final', { samples: 0 }]], ['quality', ['final', { samples: 4096 }]], ['quality', ['final', { samples: 4097 }]], ['quality', ['final', { scale: 4 }]], ['quality', ['final', { noise: 1 }]],
    ['quality', ['final', { samples: true }]], ['quality', ['best', Q]], ['quality', [null, { samples: 16, noise: 0.0001, scale: 50 }]], ['quality', ['', {}]],
    ['same', [{ ...F, samples: '64' }, F]], ['same', [{ ...F, samples: 64.5 }, F]], ['same', [{ samples: 64, noise: 0.02 }, { samples: 64, noise: 0.02 }]], ['same', [{ ...F, noise: '0.02' }, F]], ['same', [[1], F]],
    ['same', ['abc', F]], ['same', [null, F]], ['same', [{ ...F, samples: true }, { ...F, samples: 1 }]], ['same', [{ ...F, noise: 0.02 + 1e-12, tier: 'x' }, F]], ['same', [{ ...F, scale: 50 }, F]], ['same', [{ ...F, samples: 65 }, F]],
    ['name_of', [{ ...F, noise: 0.02 + 1e-12 }]], ['name_of', [{ samples: 64, noise: 0.02 }]], ['numbers', [{ ...F, tier: 'final' }]], ['numbers', [{ ...F, scale: '100' }]], ['numbers', [7]]];
  const jsFn = { quality: T.quality, same: T.same, name_of: T.nameOf, numbers: T.numbers };
  const jsAns = asks.map(([fn, a]) => { try { return jsFn[fn](...a); } catch (e) { return 'ERROR'; } });
  const pyAns = run(M.python, ['-I', '-X', 'utf8', '-c', ['import sys, json', 'sys.path.insert(0, sys.argv[1])', 'import tiers as t', 'out = []', 'for fn, a in json.loads(sys.argv[2]):',
    '    try: out.append(getattr(t, fn)(*a))', '    except (KeyError, ValueError): out.append("ERROR")', 'print(json.dumps(out))'].join('\n'), path.join(ENGINE, 'cycles'), JSON.stringify(asks)]);
  const differ = asks.map((c, i) => (same(jsAns[i], (pyAns.json || [])[i]) ? null : c[0] + ' ' + JSON.stringify(c[1]) + ': js ' + JSON.stringify(jsAns[i]) + ', py ' + JSON.stringify((pyAns.json || [])[i]))).filter(Boolean);
  step('tiers: the two readers answer ' + asks.length + ' questions alike, wrong input included (a string, a fraction of a sample, a number out of range, a stamp without its numbers)', pyAns.code === 0 && differ.length === 0, differ.slice(0, 2).join(' | ') || pyAns.err.slice(-160));
  const at = name => jsAns[asks.findIndex(c => JSON.stringify(c) === JSON.stringify(name))];
  step('tiers: "custom", the name the readers give to numbers the table has no name for, is read back with its three numbers (the driver\'s request to the farm), and not without them',
    same(at(['quality', ['custom', Q]]), { tier: 'custom', ...Q, denoiser: 'oidn' }) && at(['quality', ['custom', F]]).tier === 'final' && at(['quality', ['custom', { samples: 80 }]]) === 'ERROR' && at(['quality', ['best', Q]]) === 'ERROR');
  step('tiers: a number that is not a quality\'s is an error, never rounded or kept (48.5 samples, "48", 0, 4097, scale 4, noise 1); 4096 is the last count taken',
    [['final', { samples: '48' }], ['final', { samples: 48.5 }], ['final', { samples: 0 }], ['final', { samples: 4097 }], ['final', { scale: 4 }], ['final', { noise: 1 }], ['final', { samples: true }]].every(a => at(['quality', a]) === 'ERROR')
    && at(['quality', ['final', { samples: 4096 }]]).samples === 4096);
  step('tiers: two qualities are the same by their three numbers only: another size or count is another quality, and a stamp that lacks a number or holds a string is the same as nothing',
    T.same(T.resolve('A'), T.resolve('B')) === false && T.same(T.resolve('final'), T.resolve('hero')) === false && T.same({ ...F, tier: 'series' }, T.resolve('final')) === true
    && at(['same', [{ ...F, samples: '64' }, F]]) === false && at(['same', [{ samples: 64, noise: 0.02 }, { samples: 64, noise: 0.02 }]]) === false && at(['same', [{ ...F, scale: 50 }, F]]) === false);
  const opts = o => { try { return pipeline.takeOptions({ opt: o, S: { options: {} } }); } catch (e) { return e.message; } };
  step('tiers: --samples takes the table\'s range and nothing else (the farm refuses the rest): 4096 yes; 4097, 0, 48.5, a word and a bare --samples no',
    same(opts({ samples: '4096' }), { samples: 4096 }) && ['4097', '0', '48.5', 'many', true].every(v => /--samples is a whole number from 1 to 4096/.test(String(opts({ samples: v })))), JSON.stringify(opts({ samples: '4097' })));
  // a table that is wrong is refused by both readers, with the file's name: each is run on a copy beside a bad table
  const bench = unitDir('tiers');
  const good = JSON.parse(fs.readFileSync(path.join(ENGINE, 'cycles', 'tiers.json'), 'utf8'));
  for (const f of ['tiers.cjs', 'tiers.py']) {
    fs.copyFileSync(path.join(ENGINE, 'cycles', f), path.join(bench, f));
  }
  const withTable = change => {
    const J = JSON.parse(JSON.stringify(good));
    change(J);
    fs.writeFileSync(path.join(bench, 'tiers.json'), JSON.stringify(J));
    const a = run(process.execPath, [path.join(bench, 'tiers.cjs')]);
    const b = run(M.python, ['-I', '-X', 'utf8', path.join(bench, 'tiers.py')]);
    return { js: a.code === 0 ? 'ok' : ((a.json || {}).error || 'no line'), py: b.code === 0 ? 'ok' : ((b.json || {}).error || 'no line') };
  };
  const wrong = { 'a tier named custom': J => { J.tiers.custom = { ...J.tiers.final }; }, 'a tier that is not an object': J => { J.tiers.final = null; }, 'samples as a string': J => { J.tiers.hero.samples = '256'; },
    'half a sample': J => { J.tiers.hero.samples = 64.5; }, 'a scale of 0': J => { J.tiers.B.scale = 0; }, 'an alias of a tier that is not there': J => { J.aliases.old = 'gone'; }, 'an alias named custom': J => { J.aliases.custom = 'final'; },
    'a default that is not a tier': J => { J.default = 'best'; }, 'no tiers': J => { J.tiers = {}; } };
  const verdicts = Object.entries(wrong).map(([what, change]) => [what, withTable(change)]);
  const unrefused = verdicts.filter(([, v]) => !/tier table .*tiers\.json/.test(v.js) || !/tier table .*tiers\.json/.test(v.py)).map(([what, v]) => what + ': js ' + v.js.slice(0, 60) + ', py ' + v.py.slice(0, 60));
  const whole = withTable(() => {});
  step('tiers: a table that is wrong (' + Object.keys(wrong).join('; ') + ') is refused by both readers with the file\'s name, and the table as it is passes both', unrefused.length === 0 && whole.js === 'ok' && whole.py === 'ok',
    unrefused.slice(0, 2).join(' | ') || JSON.stringify(whole));
  // ---- the stamps are the record
  const stamped = (n, tier) => ({ have: n, frames: 1000, unstamped: 0, qualities: [{ ...T.resolve(tier), frames: n }] });
  why = pipeline.mixRefusal(null, final, stamped(400, 'hero'), false);
  step('tiers: plates stamped with another quality are refused, and the line says which', !!why && /400 of 1000 plates carry the stamp of 256 samples \(tier hero\).*asks for 64.*two qualities/.test(why), why && why.slice(0, 120));
  step('tiers: plates stamped with the quality asked for go on with no record in the film\'s state and no --mix (the farm\'s frames, a trace run by hand)', pipeline.mixRefusal(null, final, stamped(400, 'final'), false) === null);
  step('tiers: the stamps win over an older record that says otherwise', pipeline.mixRefusal(lower, final, stamped(400, 'final'), false) === null);
  step('tiers: a stamp under another name with the same numbers is the same quality', pipeline.mixRefusal(null, final, { have: 5, frames: 9, unstamped: 0, qualities: [{ tier: 'series', samples: 64, noise: 0.02, scale: 100, frames: 5 }] }, false) === null);
  step('tiers: a film whose plates are ALL there without stamps or record is taken as it is (the delivered course)', pipeline.mixRefusal(null, final, { have: 1000, frames: 1000, unstamped: 1000, qualities: [] }, false) === null);
  const cmdP = pipeline.traceCommand({ M: { blender: 'blender' }, W: 'w' }, { tier: 'B', ...pipeline.TIERS.B }, 'out', 1, { passes: true, plain: true });
  step('tiers: the trace command names the tier for the stamp, and takes --passes and --plain-folders only when asked', cmd.includes('--tier=B') && !cmd.includes('--passes') && !cmd.includes('--plain-folders')
    && cmdP.includes('--passes') && cmdP.includes('--plain-folders'), cmdP.slice(8).join(' '));
};

// ---- the trace stage on a film made up here. Nothing is traced: the stage's answer is read, and a job it would start is not started.
unit.plates = () => {
  const dir = unitDir('plates');
  const T = require('../cycles/tiers.cjs');
  const project = require('../tools/lib.cjs').project;
  const W = path.join(dir, 'work', 'f1', 'en');
  const cy = path.join(W, 'cy');
  const plates = path.join(W, 'plates');
  const HASH = ['h0', 'h1', 'h2', 'h3'];
  fs.mkdirSync(path.join(cy, 'shots'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'episodes', 'f1', 'en'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ work: 'work' }));
  fs.writeFileSync(path.join(cy, 'set.json'), '{}');
  fs.writeFileSync(path.join(cy, 'shots', 's1.json'), JSON.stringify({ id: 's1', f0: 0, f1: 3, n: 4, slots: 1, hash: HASH }));
  fs.writeFileSync(path.join(cy, 'shots', 's1.bin'), Buffer.alloc(4 * 80));
  // a frame: the picture, its passes (when asked), its quality stamp (when given), and its hash stamp last
  const put = (k, tier, o = {}) => {
    const f = path.join(o.where || plates, 's1', 'f_0000' + k);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f + '.exr', Buffer.alloc(9000, 1));
    fs.rmSync(f + '.q', { force: true });
    fs.rmSync(f + '.passes.exr', { force: true });
    if (o.passes) {
      fs.writeFileSync(f + '.passes.exr', Buffer.alloc(30000, 2));
    }
    if (tier) {
      fs.writeFileSync(f + '.q', JSON.stringify(T.stamp(T.resolve(tier), { device: 'OPTIX', provider: 'local' })));
    }
    fs.writeFileSync(f + '.h', HASH[k]);
  };
  const take = k => { for (const e of ['.exr', '.h', '.q', '.passes.exr']) fs.rmSync(path.join(plates, 's1', 'f_0000' + k + e), { force: true }); };
  const wipe = () => { if (fs.existsSync(plates)) clear(plates); };
  const film = (o = {}) => ({ verb: 'next', P: project({ project: path.join(dir, 'project.json') }), ep: 'f1', lang: 'en', W, opt: o.opt || {}, cfg: o.cfg || {}, M, ran: [], save() {}, log() {},
    S: { options: o.options || {}, trace: o.trace || null, tier_before: o.before, stages: { build: { out: { project: path.join(dir, 'project.json'), page: 'p', episodes: 'episodes' } }, ...(o.stages || {}) } } });
  // every call of the driver is a new process: what one call saw of the plates is not kept for the next
  const start = (c, entry) => {
    delete c.seenPlates;
    try {
      return { ...pipeline.stage.trace.start(c, null, 'in', entry || c.S.stages.trace || null) };
    } catch (e) {
      return e.refused ? { refused: e.message } : { error: String(e.stack || e) };
    }
  };
  const cmdOf = r => ((r.job || {}).cmd || []);
  const all = (tier, o) => { wipe(); for (let k = 0; k < 4; k++) put(k, tier, o); };

  // 1. stamped plates, no record
  all('final');
  let c = film();
  let r = start(c);
  step('plates: every plate there with the stamp of the tier asked for: nothing to trace, and the stamps become the film\'s record', r.done === true && same(r.out, { have: 4, frames: 4 }) && c.S.trace && c.S.trace.tier === 'final'
    && c.S.trace.samples === 64 && /stamps/.test(c.S.trace.from || ''), JSON.stringify(r.error || r.refused || c.S.trace).slice(0, 200));
  step('plates: what the plates were traced under is put on record (the theme\'s trace tier, as a theme file a variant can read)', c.S.traced && c.S.traced.theme === 'ania' && fs.existsSync(c.S.traced.file)
    && !!readJson(c.S.traced.file, {}).materials);
  // 2. another quality: refused, and the refused tier is not kept
  c = film({ options: { tier: 'hero' }, before: { tier: null, samples: null } });
  r = start(c);
  step('plates: every plate there, stamped final, and the run asks for hero: refused (one film is not traced at two qualities)', !!r.refused && /4 of 4 plates carry the stamp of 64 samples \(tier final\).*asks for 256 \(tier hero\).*two qualities/.test(r.refused), (r.refused || r.error || '').slice(0, 160));
  step('plates: the refused tier is put back: the film\'s options are what they were, and the refusal says which tier stays', c.S.options.tier === undefined && c.S.tier_before === undefined && /tier stays final/.test(r.refused || ''), JSON.stringify(c.S.options));
  c = film({ options: { tier: 'hero' }, opt: { mix: true }, before: { tier: null, samples: null } });
  r = start(c);
  step('plates: --mix keeps the plates as they are, and the film\'s record does not claim the tier that was asked', r.done === true && !(c.S.trace && c.S.trace.tier === 'hero') && c.S.options.tier === 'hero');
  c.S.stages.trace = { state: 'done', out: r.out, mixed: r.mixed };
  c.opt = {};
  step('plates: accepting existing plates with --mix lasts for the completed stage', r.mixed && pipeline.stage.trace.fresh(c));
  // 3. partly traced, stamped, no record: recognised
  take(2);
  take(3);
  c = film();
  r = start(c);
  step('plates: a film partly traced, its plates stamped and no record in its state: recognised, the rest is traced at the same tier without --mix', !r.refused && !r.error && cmdOf(r).some(x => /render\.py$/.test(x))
    && cmdOf(r).includes('--tier=final') && cmdOf(r).includes('--samples=64') && !cmdOf(r).includes('--passes') && cmdOf(r).includes(plates) && /2 of 4 plates to trace/.test(r.note || '') && c.S.trace.tier === 'final',
  (r.refused || r.error || r.note || '').slice(0, 160));
  c = film({ cfg: { trace: 'farm' } });
  r = start(c);
  const asked = readJson(path.join(W, 'trace.request.json'), {});
  step('plates: the same film on the farm: the request names the tier, its numbers and what is there', (r.needs || {}).what === 'farm' && asked.tier === 'final' && asked.samples === 64 && asked.noise === 0.02 && asked.scale === 100
    && asked.frames === 4 && asked.have === 2 && asked.passes === undefined, JSON.stringify(r.needs || r).slice(0, 160));
  // 4. no stamps
  wipe();
  put(0, null);
  put(1, null);
  r = start(film());
  step('plates: a film partly traced with no stamps and no record: refused, as before', !!r.refused && /2 of 4 plates are there with no record of the samples/.test(r.refused), (r.refused || '').slice(0, 110));
  r = start(film({ trace: { ...T.resolve('final') } }));
  step('plates: plates without stamps are of the quality the film\'s state recorded: the same tier goes on', cmdOf(r).includes('--tier=final') && !r.refused);
  r = start(film({ trace: { ...T.resolve('standard') } }));
  step('plates: and another tier is refused', !!r.refused && /48 samples.*64.*two qualities/.test(r.refused));
  // the refusal says: to trace the film again at the new tier, move the plates aside. With them gone, the new tier is taken
  wipe();
  c = film({ trace: { ...T.resolve('standard') }, options: { tier: 'hero' } });
  r = start(c);
  step('plates: a film whose plates were moved aside takes the new tier (nothing is left to mix with), and its record follows', cmdOf(r).includes('--tier=hero') && !r.refused && c.S.trace.tier === 'hero', (r.refused || r.error || '').slice(0, 120));
  r = start(film({ trace: { ...T.resolve('standard') }, options: { tier: 'hero' }, cfg: { trace: 'farm' } }));
  step('plates: on the farm, where a request for the old tier may still be out, the same call is refused', !!r.refused && /asked for, at 48 samples.*256.*two qualities/.test(r.refused), (r.refused || r.error || '').slice(0, 120));
  all(null);
  c = film();
  r = start(c);
  step('plates: every plate there with no stamp and no record (the delivered course): taken as it is, nothing is traced, no record is invented', r.done === true && c.S.trace === null, JSON.stringify(r).slice(0, 120));
  // 5. a stamp that is of another quality on one plate only
  all('final');
  put(3, 'A');
  r = start(film());
  step('plates: ONE plate stamped with another quality is enough to refuse', !!r.refused && /1 of 4 plates carry the stamp of 16 samples \(tier A\)/.test(r.refused), (r.refused || '').slice(0, 110));
  // 5b. some plates stamped, some not, no record: the stamps of some are not the record of all
  all('final');
  put(2, null);
  put(3, null);
  c = film();
  r = start(c);
  step('plates: two plates stamped, two without a stamp, all there, no record: taken as it is, and NO record is made from the stamps of some', r.done === true && c.S.trace === null, JSON.stringify(c.S.trace));
  take(3);
  r = start(c);
  step('plates: and when one of them goes, the rest is not traced on the word of the others\' stamps: refused (no record of the samples)', !!r.refused && /1 of 4 plates are there with no record of the samples/.test(r.refused), (r.refused || r.note || r.error || '').slice(0, 120));
  // a stamp that cannot be read, or that holds no numbers, is no stamp: the plate is not counted under any quality
  all('final');
  fs.writeFileSync(path.join(plates, 's1', 'f_00002.q'), '{"tier": "hero", "samples": 2');
  fs.writeFileSync(path.join(plates, 's1', 'f_00003.q'), JSON.stringify({ tier: 'hero', samples: '256', noise: '0.02', scale: '100' }));
  c = film();
  r = start(c);
  step('plates: a stamp cut short and a stamp that holds words for numbers ("256") are no stamps: the plate is under no quality (not hero), so the film is taken as it is and no record is made',
    r.done === true && c.S.trace === null, (r.refused || r.note || r.error || '').slice(0, 120));
  r = start(film({ options: { tier: 'hero' } }));
  step('plates: and a run that asks for hero is told of the two plates that are stamped final', !!r.refused && /2 of 4 plates carry the stamp of 64 samples \(tier final\)/.test(r.refused), (r.refused || r.note || r.error || '').slice(0, 120));
  // numbers the table has no name for: the request says "custom", and the farm's reader takes it back as the same numbers
  wipe();
  c = film({ options: { tier: 'final', samples: 80 }, cfg: { trace: 'farm' } });
  r = start(c);
  const customAsk = readJson(path.join(W, 'trace.request.json'), {});
  const readBack = run(M.python, ['-I', '-X', 'utf8', '-c', ['import sys, json', 'sys.path.insert(0, sys.argv[1])', 'import tiers as t', 'q = json.load(open(sys.argv[2], encoding="utf-8"))',
    'print(json.dumps(t.stamp(t.quality(q.get("tier"), q))))'].join('\n'), path.join(ENGINE, 'cycles'), path.join(W, 'trace.request.json')]);
  step('plates: 80 samples of final is asked of the farm as "custom" with its numbers, and the farm\'s reader (tiers.quality(tier, request)) reads exactly that back', (r.needs || {}).what === 'farm' && customAsk.tier === 'custom'
    && customAsk.samples === 80 && readBack.code === 0 && same(readBack.json, { tier: 'custom', samples: 80, noise: 0.02, scale: 100 }), JSON.stringify(readBack.json || readBack.err.slice(-160)));
  // 6. a reduced size
  all('final');
  c = film({ options: { tier: 'B' } });
  r = start(c);
  const small = path.join(plates, '_tier_B');
  step('plates: a half-size tier is traced into its own folder, <plates>/_tier_B/<shot>, never into the plates folder; full-size plates do not count for it', cmdOf(r).includes(small) && cmdOf(r).includes('--plain-folders') && cmdOf(r).includes('--scale=50')
    && cmdOf(r).includes('--tier=B') && /4 of 4 plates to trace/.test(r.note || '') && c.S.trace === null, (r.refused || r.error || cmdOf(r).slice(8).join(' ')).slice(0, 200));
  for (let k = 0; k < 4; k++) put(k, 'B', { where: small });
  r = start(c);
  step('plates: with every half-size frame there the stage does not pass: it stops with "needs: tier" and the command for a full-size tier', !r.done && (r.needs || {}).what === 'tier' && /next f1 --lang=en --tier=final/.test((r.needs || {}).then || '')
    && /50 % size/.test(r.needs.why), JSON.stringify(r.needs || r).slice(0, 200));
  r = start(film());
  step('plates: and the film\'s own tier still sees its four full-size plates (the half-size folder is not a shot)', r.done === true && same(r.out, { have: 4, frames: 4 }));
  r = start(film({ options: { tier: 'B' }, trace: { tier: 'custom', samples: 80, noise: 0.02, scale: 100 } }));
  step('plates: the command a reduced size ends with asks for the quality the film\'s full-size plates are on record with (80 samples of final), not for a tier that would be refused',
    (r.needs || {}).what === 'tier' && /next f1 --lang=en --tier=final --samples=80$/.test((r.needs || {}).then || ''), JSON.stringify((r.needs || r).then || r).slice(0, 160));
  r = start(film({ options: { tier: 'B' }, trace: { ...T.resolve('hero') } }));
  step('plates: and by its name when the table has one (hero)', /--tier=hero$/.test((r.needs || {}).then || ''), JSON.stringify((r.needs || r).then || r).slice(0, 160));
  r = start(film({ options: { tier: 'preview' }, trace: { ...T.resolve('final') }, cfg: { trace: 'farm' } }));
  const smallAsk = readJson(path.join(W, 'trace.request.json'), {});
  step('plates: a reduced size asked of the farm is not judged by the record of the film\'s full-size plates (they are another folder): the request is written, for <plates>/_tier_preview',
    (r.needs || {}).what === 'farm' && smallAsk.tier === 'preview' && smallAsk.scale === 50 && smallAsk.have === 0 && /_tier_preview/.test((r.needs || {}).then || ''), (r.refused || r.error || JSON.stringify(r.needs || r)).slice(0, 160));
  // 7. passes
  all('final');
  c = film({ cfg: { passes: true } });
  r = start(c);
  step('plates: "pipeline": {"passes": true}: plates without their passes are traced again with them (--passes in the trace command)', cmdOf(r).includes('--passes') && /4 plates to trace again with their passes/.test(r.note || ''), (r.note || r.refused || r.error || '').slice(0, 140));
  const viaOption = film({ options: pipeline.takeOptions({ opt: { passes: true }, S: { options: {} } }) });
  step('plates: --passes does the same, stays set, and --passes=off ends it', cmdOf(start(viaOption)).includes('--passes') && same(pipeline.takeOptions({ opt: {}, S: { options: { passes: true } } }), { passes: true })
    && same(pipeline.takeOptions({ opt: { passes: 'off' }, S: { options: { passes: true } } }), {}));
  step('plates: turning passes on changes what the trace stage is made from (it looks again); a film without passes keeps the hash it had', pipeline.stage.trace.inputs(c) !== pipeline.stage.trace.inputs(film()));
  all('final', { passes: true });
  r = start(film({ cfg: { passes: true } }));
  step('plates: with every plate and its passes there, nothing is traced', r.done === true);
  c = film({ cfg: { passes: true, trace: 'farm' } });
  take(0);
  r = start(c);
  step('plates: on the farm the request says that passes are wanted', (r.needs || {}).what === 'farm' && readJson(path.join(W, 'trace.request.json'), {}).passes === true);
  // 8. plates taken away after the stage was done
  all('final');
  c = film();
  r = start(c);
  c.S.stages.trace = { state: 'done', inputs: 'in', out: r.out };
  step('plates: a done trace whose plates are all there is fresh', r.done === true && pipeline.stage.trace.fresh(c) === true && pipeline.stage.trace.stale(c) === null);
  const stamp = path.join(plates, 's1', 'f_00000');
  fs.writeFileSync(stamp + '.h', HASH[1]);
  step('plates: a different hash stamp invalidates the trace', !pipeline.stage.trace.fresh(c));
  put(0, 'A');
  step('plates: a different quality stamp invalidates the trace', !pipeline.stage.trace.fresh(c));
  put(0, 'final');
  take(1);
  take(2);
  step('plates: two plates taken away by hand: the done stage is stale, and it says how many are gone', pipeline.stage.trace.fresh(c) === false && /2 of the 4 plates this stage counted are no longer in/.test(pipeline.stage.trace.stale(c) || ''), pipeline.stage.trace.stale(c));
  r = start(c);
  step('plates: next counts again and traces exactly what is missing; nothing passes on the word of the state', cmdOf(r).some(x => /render\.py$/.test(x)) && /2 of 4 plates to trace.*2 that were there are gone/.test(r.note || ''), (r.note || r.refused || r.error || '').slice(0, 140));
  r = start(film({ cfg: { trace: 'farm' }, stages: { trace: c.S.stages.trace } }));
  step('plates: on the farm the same recount asks for the two frames', (r.needs || {}).what === 'farm' && /2 of 4 plates to trace \(2 that were there are gone\)/.test(r.needs.why) && readJson(path.join(W, 'trace.request.json'), {}).have === 2, JSON.stringify(r.needs || r).slice(0, 160));
  step('item 3: that recount on the farm is a new request: it names the answered one it replaces', !!readJson(path.join(W, 'trace.request.json'), {}).replaces, JSON.stringify(readJson(path.join(W, 'trace.request.json'), {})).slice(0, 200));
  all('final');
  c = film();
  fs.writeFileSync(path.join(plates, 's1', 'manifest.json'), '{}');
  const freshWith = pipeline.stage.manifest.fresh(c);
  fs.rmSync(path.join(plates, 's1', 'manifest.json'));
  step('plates: a manifest taken away from a shot\'s folder makes the done manifest stage stale, by name', freshWith === true && pipeline.stage.manifest.fresh(c) === false && /manifest of 1 shots \(s1\)/.test(pipeline.stage.manifest.stale(c) || ''), pipeline.stage.manifest.stale(c));
  const listed = pipeline.platesListed(c, plates);
  step('plates: the recount reads only the folders\' listings', same(listed, { have: 4, frames: 4, shots: ['s1'] }), JSON.stringify(listed));

  // An old state has no plateBase, and a stopped capture recorded only the page and pixel ratio.
  const state = path.join(W, 'state.json'), stamps = path.join(W, 'frames', 'frames.json');
  fs.mkdirSync(path.dirname(stamps));
  fs.writeFileSync(stamps, '{"0":"p"}');
  fs.writeFileSync(path.join(W, 'frames', 'f_00000.jpg'), 'frame');
  fs.writeFileSync(path.join(dir, 'episodes', 'f1', 'en', 'time.json'), '{"frames":4}');
  fs.writeFileSync(path.join(W, 'capture.begun.json'), '{"page":"p","pr":2}');
  fs.writeFileSync(state, JSON.stringify(film({ trace: T.resolve('final'), stages: { trace: { state: 'todo', reset: true }, manifest: { out: { have: 4, frames: 4, written: 0 } } } }).S));
  c = film();
  c.S = readJson(state);
  step('plates: resetting trace with every plate present keeps the old capture hash', start(c).done && !c.S.plateBase);
  const inputs = pipeline.stage.capture.inputs(c);
  fs.utimesSync(stamp + '.exr', 1000000, 1000000);
  delete c.plateGeneration;
  step('plates: copying a plate with different file times keeps the capture current', pipeline.stage.capture.inputs(c) === inputs);
  step('capture: the old interrupted capture keeps its stamps', pipeline.stage.capture.start(c).job && readJson(stamps)?.[0] === 'p');
  fs.appendFileSync(stamp + '.exr', 'new');
  delete c.plateGeneration;
  step('capture: a replacement at the same quality reaches the per-frame check with stamps intact', pipeline.stage.capture.inputs(c) !== inputs && pipeline.stage.capture.start(c).job && readJson(stamps)?.[0] === 'p');
  all('hero');
  c.S.options.tier = 'hero';
  step('capture: changing quality still puts the old stamps aside', start(c).done && pipeline.stage.capture.start(c).job && !fs.existsSync(stamps));
  c.S = readJson(state);
  all('final');
  take(0);
  step('plates: a real retrace before the first stamp check marks the old generation unknown', start(c).job && c.S.plateBase === 'unknown');
  put(0, 'A');
  c.S = readJson(state);
  c.S.trace.mixed = true;
  c.S.stages.trace = { state: 'done', out: { have: 4, frames: 4 } };
  fs.writeFileSync(state, JSON.stringify(c.S));
  c = film();
  c.S = readJson(state);
  step('plates: a completed mixed trace stays fresh without another --mix', pipeline.stage.trace.fresh(c));
  take(1);
  step('plates: even a mixed trace must still have every plate', !pipeline.stage.trace.fresh(c));
};

// item 3 and 4 of the integration list: --work and the language reach the tools the driver starts
unit.work = () => {
  const dir = unitDir('work');
  fs.mkdirSync(path.join(dir, 'episodes', 'e01_x', 'en'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'episodes', 'e01_x', 'es'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'episodes', 'e01_x', 'es', 'script.json'), '{}');
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ main_lang: ' es ', scripts: { base: '.', es: 'a.md' }, voices: { es: { id: 'v', lang: 'es', speed: 1 } }, pilot: 'e01_x' }));
  const lib = require(path.join(ENGINE, 'tools', 'lib.cjs'));
  const P = lib.project({ project: path.join(dir, 'project.json'), work: path.join(dir, 'elsewhere') });
  const ctx = (opt, lang = 'es') => ({ P, ep: 'e01_x', lang, W: P.out('e01_x', lang), opt, cfg: {}, M: { python: 'python' }, given: false });
  const has = (cmd, re) => cmd.some(x => re.test(x));
  const w = '--work=' + P.work;
  step('item 3: with --work the script stage tells guion.py where the work folder is', has(pipeline.stage.script.command(ctx({ work: P.work })), new RegExp('^' + w.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') + '$')), pipeline.stage.script.command(ctx({ work: P.work })).slice(-4).join(' '));
  step('item 3: with --work the voice stage tells voz.mjs, the dry run too', pipeline.stage.voice.args(ctx({ work: P.work })).includes(w), pipeline.stage.voice.args(ctx({ work: P.work })).join(' '));
  step('item 3: with --work the clock stage tells tiempo.py, so voz.wav is written in the work folder and not in the project\'s', has(pipeline.stage.clock.command(ctx({ work: P.work })), new RegExp('^' + w.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') + '$')) && P.out('e01_x', 'es', 'voz.wav').startsWith(path.join(dir, 'elsewhere')), pipeline.stage.clock.command(ctx({ work: P.work })).slice(-4).join(' '));
  step('item 3: without --work none of the three says anything of it (the project file\'s own "work" stands)', ![pipeline.stage.script.command(ctx({})), pipeline.stage.voice.args(ctx({})), pipeline.stage.clock.command(ctx({}))].some(c => c.some(x => /^--work=/.test(x))));
  // trim main_lang: " es " is Spanish, in the driver and in lib
  step('item 3: main_lang is trimmed (" es " is es)', lib.mainLang(P) === 'es');
  fs.writeFileSync(path.join(dir, 'standard.json'), JSON.stringify({ bar: [], checks: {} }));
  const r = node('tools/pipeline.cjs', ['status', 'e01_x', '--project=' + path.join(dir, 'project.json'), '--work=' + P.work]);
  step('item 3: the driver takes the trimmed main_lang as the film\'s language: status without --lang looks at es, not at a language called " es "', r.json && r.json.lang === 'es', JSON.stringify(r.json).slice(0, 200));
};

// item 5: a byte order mark at the head of a JSON file, as Windows editors and PowerShell leave it, is not part of the JSON
unit.bom = () => {
  const dir = unitDir('bom');
  const lib = require(path.join(ENGINE, 'tools', 'lib.cjs'));
  const f = path.join(dir, 'x.json');
  fs.writeFileSync(f, '\uFEFF{"a":1}');
  step('item 5: lib.readJSON reads a file that starts with a byte order mark', lib.readJSON(f).a === 1);
  fs.writeFileSync(f, '{"a":2}');
  step('item 5: and one that does not', lib.readJSON(f).a === 2);
  fs.writeFileSync(f, '\uFEFF');
  let threw = false;
  try {
    lib.readJSON(f);
  } catch (e) {
    threw = true;
  }
  step('item 5: a file that holds nothing but the mark is still not JSON', threw);
  // the driver reads its project's time.json and state through the same rule: a project file with a mark builds a project
  fs.mkdirSync(path.join(dir, 'episodes', 'e01_x'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), '\uFEFF' + JSON.stringify({ main_lang: 'pt', pilot: 'e01_x' }));
  step('item 5: lib.project reads a project file that starts with a byte order mark', lib.project({ project: path.join(dir, 'project.json') }).cfg.main_lang === 'pt');
  const state = path.join(dir, 'out', 'e01_x', 'pt');
  fs.mkdirSync(path.join(dir, 'episodes', 'e01_x', 'pt'), { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(dir, 'standard.json'), JSON.stringify({ bar: [], checks: {} }));
  fs.writeFileSync(path.join(state, 'state.json'), '\uFEFF' + JSON.stringify({ version: 1, ep: 'e01_x', lang: 'pt', options: {}, trace: null, stages: {} }));
  const r = node('tools/pipeline.cjs', ['status', 'e01_x', '--project=' + path.join(dir, 'project.json')]);
  step('item 5: the driver reads its state file when it starts with a byte order mark (it was an error: a record that cannot be read)', r.code === 0 && r.json && r.json.lang === 'pt' && !r.json.error, JSON.stringify(r.json).slice(0, 200));
};

// item 4: the language every tool takes is the project's main one, and every tool that draws opens the browser as the capture does
unit.defaults = () => {
  const read = f => fs.readFileSync(path.join(ENGINE, f), 'utf8');
  const code = f => read(f).split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
  const tools = ['tools/gate.cjs', 'tools/fingerprint.cjs', 'tools/sonido.cjs', 'tools/shot.cjs', 'tools/captura.cjs', 'tools/recapture.cjs', 'tools/rules.cjs', 'tools/pipeline.cjs', 'cycles/export.cjs'];
  const bare = tools.filter(f => /opt\.lang \|\| (pos\[1\] \|\| )?'en'/.test(code(f)) || /lang = 'en'\)/.test(code(f)) || /\blang: opt\.lang,/.test(code(f)));
  step('item 4: no tool defaults to \'en\' where the project names its main language', bare.length === 0, bare);
  const draws = ['tools/gate.cjs', 'tools/fingerprint.cjs', 'tools/sonido.cjs', 'tools/shot.cjs', 'tools/captura.cjs', 'cycles/export.cjs'];
  const plain = draws.filter(f => /\bchrome\(\)/.test(code(f)));
  step('item 4: every tool that draws a frame opens the browser with chrome({ steady }), as the capture does', plain.length === 0 && draws.every(f => /chrome\(\{ steady: !P\.legacy\.length \}\)/.test(code(f))), plain);
  const noLang = ['tools/gate.cjs', 'tools/fingerprint.cjs', 'tools/sonido.cjs', 'cycles/export.cjs'].filter(f => /\bserve\(P, ep\)/.test(code(f)) || !/serve\(P, ep, 0, (own|\{ lang \})\)|serve\(P, ep, 0, \{ lang \}\)/.test(code(f)));
  step('item 4: gate, fingerprint, sonido and export serve the language\'s own bundle', noLang.length === 0, noLang);
  step('item 4: rules.inputHash builds the language\'s own bundle, and the driver\'s build does too', /bundle\(P, ep, lang \? \{ lang \} : \{\}\)/.test(code('tools/rules.cjs')) && /lib\.bundle\(Pt, ctx\.ep, \{ lang: ctx\.lang \}\)/.test(code('tools/pipeline.cjs')));
  const m = JSON.parse(read('machine.example.json'));
  step('item 7: machine.example.json carries steady_backend and its note', 'steady_backend' in m && /_steady_backend/.test(JSON.stringify(Object.keys(m))));
};

unit.new = () => {
  const dir = unitDir('new');
  let r = node('tools/new.cjs', [path.join(dir, 'a'), '--name=A course', '--template=' + path.join(dir, 'no_such_template')]);
  step('new: without the template it fails and says where the template should be', r.code === 1 && r.json && /template is not there/.test(r.json.error) && !fs.existsSync(path.join(dir, 'a')), r.json && r.json.error.slice(0, 100));
  const t = path.join(dir, 'template');
  fs.mkdirSync(path.join(t, 'episodes', 'e01_demo', 'en'), { recursive: true });
  fs.mkdirSync(path.join(t, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(t, 'project.json'), JSON.stringify({ pilot: 'e01_demo', scripts: { base: 'scripts', en: 'v{nn}_{id}.md' }, voices: { en: { id: 'template-voice', lang: null, speed: 1 } } }));
  fs.writeFileSync(path.join(t, 'README.md'), '# {{name}}\nA course in {{lang}}, started {{date}}.\n');
  fs.writeFileSync(path.join(t, 'scripts', 'v01_demo.md'), '# Video 1\n');
  fs.writeFileSync(path.join(t, 'episodes', 'e01_demo', 'en', 'time.json'), JSON.stringify({ episode: 'e01_demo', lang: 'en', frames: 30 }));
  fs.writeFileSync(path.join(t, 'episodes', 'e01_demo', 'episode.js'), 'export const film = 1;\n');
  const p = path.join(dir, 'made');
  r = node('tools/new.cjs', [p, '--name=Water law', '--pilot=intro', '--template=' + t]);
  step('new: a pilot the script cannot read is refused before copying', r.code === 1 && /--pilot/.test(r.json.error) && !fs.existsSync(p));
  r = node('tools/new.cjs', [p, '--name=Water law', '--lang=en', '--voice=voice-123', '--pilot=e01_intro', '--template=' + t]);
  const cfg = readJson(path.join(p, 'project.json'), {});
  step('new: the project carries its name, language and voice, and its first episode is the pilot', r.code === 0 && cfg.name === 'Water law' && cfg.main_lang === 'en' && cfg.voices.en.id === 'voice-123' && cfg.pilot === 'e01_intro'
    && r.json.pilot === 'e01_intro', JSON.stringify({ name: cfg.name, pilot: cfg.pilot, voice: cfg.voices && cfg.voices.en }));
  step('new: the pilot was renamed whole: its folder, its script and the name inside its data', fs.existsSync(path.join(p, 'episodes', 'e01_intro', 'episode.js')) && fs.existsSync(path.join(p, 'scripts', 'v01_intro.md'))
    && readJson(path.join(p, 'episodes', 'e01_intro', 'en', 'time.json'), {}).episode === 'e01_intro' && !fs.existsSync(path.join(p, 'episodes', 'e01_demo')));
  step('new: the template\'s text is filled in, and it says what to do next', /^# Water law\nA course in en, started \d{4}-\d\d-\d\d\.\n$/.test(fs.readFileSync(path.join(p, 'README.md'), 'utf8')) && r.json.next.some(n => /pipeline\.cjs next e01_intro/.test(n)), r.json && r.json.next.length + ' steps');
  r = node('tools/new.cjs', [p, '--name=Again', '--template=' + t]);
  step('new: a folder that already holds something is refused', r.code === 2 && readJson(path.join(p, 'project.json'), {}).name === 'Water law');
  r = node('tools/new.cjs', [path.join(dir, 'b'), '--template=' + t]);
  step('new: without a name it fails', r.code === 1);
  r = node('tools/new.cjs', [path.join(dir, 'c'), '--name=C', '--theme=no_such_theme', '--template=' + t]);
  step('new: a theme that does not exist fails before anything is made (the same command can be given again)', r.code === 1 && /no theme no_such_theme/.test((r.json || {}).error || '') && !fs.existsSync(path.join(dir, 'c')), (r.json && r.json.error || '').slice(0, 80));
  r = node('tools/new.cjs', [path.join(dir, 'c'), '--name=C', '--theme=taller', '--template=' + t]);
  step('new: with a theme of the engine it is made, and the project names the theme', r.code === 0 && readJson(path.join(dir, 'c', 'project.json'), {}).theme === 'taller');
  r = node('tools/new.cjs', [path.join(dir, 'with space ñ'), '--name=S', '--template=' + t]);
  const cmd = ((r.json || {}).next || []).find(x => /pipeline\.cjs next/.test(x)) || '';
  step('new: in a folder with a space in its name, the commands it prints carry the folder in quotes', r.code === 0 && cmd.includes('--project="' + path.join(dir, 'with space ñ') + '"'), cmd.slice(-110));
  // item 4 of the integration list: without --lang a new project is in the template's own language (its main_lang), else en
  const t2 = path.join(dir, 'template_pt');
  fs.cpSync(t, t2, { recursive: true });
  fs.writeFileSync(path.join(t2, 'project.json'), JSON.stringify({ ...readJson(path.join(t, 'project.json'), {}), main_lang: 'pt' }));
  r = node('tools/new.cjs', [path.join(dir, 'pt'), '--name=P', '--template=' + t2]);
  step('item 4: new without --lang takes the template\'s main_lang (pt), and the result line says so', r.code === 0 && r.json.lang === 'pt' && readJson(path.join(dir, 'pt', 'project.json'), {}).main_lang === 'pt', JSON.stringify(r.json).slice(0, 160));
  r = node('tools/new.cjs', [path.join(dir, 'pt_en'), '--name=P', '--lang=en', '--template=' + t2]);
  step('item 4: --lang still wins over the template\'s main_lang', r.code === 0 && r.json.lang === 'en' && readJson(path.join(dir, 'pt_en', 'project.json'), {}).main_lang === 'en');
  r = node('tools/new.cjs', [path.join(dir, 'en_default'), '--name=P', '--template=' + t]);
  step('item 4: a template that names no main_lang gives en', r.code === 0 && r.json.lang === 'en' && readJson(path.join(dir, 'en_default', 'project.json'), {}).main_lang === 'en');
  // the engine's own template, as it is at this moment (another builder writes it)
  const own = path.join(ENGINE, 'templates', 'project');
  r = node('tools/new.cjs', [path.join(dir, 'from_engine'), '--name=From the engine']);
  if (fs.existsSync(own)) {
    const c = readJson(path.join(dir, 'from_engine', 'project.json'), {});
    step('new: the engine\'s own template, as it is now, makes a project with a pilot', r.code === 0 && c.name === 'From the engine' && !!c.pilot && fs.existsSync(path.join(dir, 'from_engine', 'episodes', c.pilot)), r.json ? r.json.files + ' files, pilot ' + r.json.pilot : r.err.slice(-200));
  } else {
    step('new: the engine has no templates/project yet, and the tool says so', r.code === 1 && /template is not there/.test((r.json || {}).error || ''));
  }
};

unit.normal = () => {
  // a project whose script.json, takes and clock are MADE by the driver (the usual case; the walk's are given)
  const dir = unitDir('normal');
  const cfg = JSON.parse(fs.readFileSync(path.join(H, 'ania.project.json'), 'utf8'));
  const series = path.resolve(H, cfg.root);
  fs.mkdirSync(path.join(dir, 'episodes', 'e01_pilot', 'en'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(path.resolve(H, cfg.scripts.base, 'guiones_en', 'v13_3.2.md'), path.join(dir, 'scripts', 'v01_pilot.md'));
  fs.copyFileSync(path.join(series, 'episodes', EP, 'plan.json'), path.join(dir, 'episodes', 'e01_pilot', 'plan.json'));
  fs.copyFileSync(path.resolve(H, cfg.standard), path.join(dir, 'standard.json'));
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ work: 'out', pilot: 'e01_pilot', scripts: { base: 'scripts', en: 'v{nn}_{id}.md' }, voices: { en: { id: 'made-up-voice', lang: null, speed: 1 } } }));
  const call = (...a) => node('tools/pipeline.cjs', [...a, 'e01_pilot', '--lang=en', '--project=' + dir]);
  let r = call('next');
  let n = (r.json || {}).needs || {};
  const script = path.join(dir, 'episodes', 'e01_pilot', 'en', 'script.json');
  step('normal: the script stage writes script.json into the project', fs.existsSync(script) && (readJson(script, {}).lines || []).length > 10 && same((r.json || {}).ran, ['script']) && n.kind === 'review_script', JSON.stringify((r.json || {}).ran || r.json));
  step('normal: the order stage stops first, before any voice is paid for, with the brief command of a review_script', r.code === 0 && n.kind === 'review_script' && /--kind=review_script/.test(n.brief || '') && same((r.json || {}).ran, ['script']), JSON.stringify(n).slice(0, 160));
  fs.writeFileSync(path.join(dir, 'order pass.md'), 'pass: nothing blocks (written by proof/driver.cjs: no reader looked; this proves the step, not the film)\n');
  step('normal: approve --stage=order passes it', call('approve', '--stage=order', '--by=proof/driver.cjs', '--report=' + path.join(dir, 'order pass.md')).code === 0);
  r = call('next');
  n = (r.json || {}).needs || {};
  step('normal: the voice stage lists what it would record and stops for a go-ahead', r.code === 0 && n.what === 'go-ahead' && n.for === 'voice' && n.takes > 10 && n.chars > 1000 && /--voice=go/.test(n.then)
    && fs.existsSync(path.resolve(ENGINE, n.list)), n.takes + ' takes, ' + n.chars + ' characters');
  step('normal: nothing was recorded and nothing was spent', !fs.existsSync(path.join(dir, 'episodes', 'e01_pilot', 'en', 'takes')) && !fs.existsSync(path.join(dir, 'episodes', 'e01_pilot', 'en', 'takes.json')));
  r = call('next');
  step('normal: asked again without the go-ahead, it stops at the same place and runs nothing', r.code === 0 && same((r.json || {}).ran, []) && r.json.needs && r.json.needs.takes === n.takes);
  r = call('status');
  step('normal: status says what is needed', r.code === 0 && r.json && r.json.at === 'voice' && r.json.state === 'needs' && /--voice=go/.test(r.json.next || ''));
  const md = path.join(dir, 'scripts', 'v01_pilot.md');
  fs.appendFileSync(md, '\n<!-- touched -->\n');
  r = call('next');
  step('normal: touching the script runs the script stage again, and the voice still waits', r.code === 0 && same((r.json || {}).ran, ['script']) && r.json.needs && r.json.needs.for === 'voice', JSON.stringify((r.json || {}).ran));
  // with the go-ahead the recording starts as a job. Here the service is switched off (voz.mjs --tries=0 never calls it), so
  // the job makes no take: the stage fails and says so, and still nothing is spent.
  const pj = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
  pj.pipeline = { args: { voice: ['--tries=0'] } };
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(pj));
  r = call('next', '--voice=go', '--wait=120');
  const vs = readJson(path.join(dir, 'out', 'e01_pilot', 'en', 'state.json'), { stages: {} }).stages.voice || {};
  step('normal: with --voice=go the recording runs as a job; with the service off no take is made and the stage fails', r.code === 1 && r.json && r.json.failed && r.json.failed.stage === 'voice' && vs.state === 'failed' && !!vs.job
    && /takes were not made/.test(r.json.failed.why) && !(fs.existsSync(path.join(dir, 'episodes', 'e01_pilot', 'en', 'takes')) && fs.readdirSync(path.join(dir, 'episodes', 'e01_pilot', 'en', 'takes')).length),
    r.json && r.json.failed ? r.json.failed.why.slice(0, 120) : JSON.stringify(r.json).slice(0, 200));
  r = call('next');
  step('normal: a failed stage is not run again by itself; --retry or a change of its inputs does', r.code === 1 && r.json && r.json.failed && /--retry/.test(r.json.failed.again || ''));
  // a pipeline call that was killed leaves its lock: the next call is refused with the command that releases it
  const W = path.join(dir, 'out', 'e01_pilot', 'en');
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  fs.writeFileSync(path.join(W, 'pipeline.lock'), JSON.stringify({ id: 'feedface0002', owner: 'next e01_pilot en', pid: Number(dead.stdout), host: os.hostname(), at: '2026-12-25T00:00:00.000Z' }));
  r = call('next');
  step('normal: the lock of a pipeline call that died is not cleared: the call is refused and names the release command', r.code === 2 && r.json && /lock\.cjs release --name=pipeline --id=feedface0002/.test(r.json.refused || '')
    && fs.existsSync(path.join(W, 'pipeline.lock')), (r.json && r.json.refused || '').slice(0, 140));
  step('normal: status still answers while the lock is there', call('status').code === 0);
  r = node('tools/lock.cjs', ['release', '--name=pipeline', '--id=feedface0002', '--dir=' + W]);
  step('normal: released by its id, the film can be worked on again', r.code === 0 && call('reset', '--from=voice').code === 0);
  r = call('run');
  step('normal: run without --until is an error, not a guess', r.code === 1 && r.json && /--until/.test(r.json.error || ''));
  r = call('next', '--until=nowhere');
  step('normal: a stage that does not exist is an error', r.code === 1 && r.json && /no such stage/.test(r.json.error || ''));
  r = call('next', '--tier=best');
  step('normal: a tier that does not exist is an error', r.code === 1 && r.json && /no such tier/.test(r.json.error || ''));
  r = node('tools/pipeline.cjs', ['next', 'e99_none', '--project=' + dir]);
  step('normal: an episode that does not exist is an error', r.code === 1 && r.json && /no such episode/.test(r.json.error || ''));
  // reset --from=capture means draw again: the record of what the frames were drawn from goes; an earlier reset keeps it
  fs.writeFileSync(path.join(W, 'capture.begun.json'), JSON.stringify({ page: 'made-up', pr: 2 }));
  r = call('reset', '--from=sound');
  const keptRecord = fs.existsSync(path.join(W, 'capture.begun.json'));
  r = call('reset', '--from=capture');
  step('normal: reset --from=capture puts the record of the frames aside, so every frame is drawn again; a reset from another stage keeps it', r.code === 0 && keptRecord && !fs.existsSync(path.join(W, 'capture.begun.json'))
    && /every frame will be drawn again/.test((r.json || {}).note || ''));
  r = call('next', '--voice=yes');
  step('normal: --voice takes only "go": anything else is an error, never a yes', r.code === 1 && /--voice=go/.test((r.json || {}).error || ''));
  // a wrong option is an error BEFORE anything runs: the script stage is stale here, and must stay so
  fs.appendFileSync(md, '\n<!-- touched again -->\n');
  const stateFile = path.join(W, 'state.json');
  const stateBefore = fs.readFileSync(stateFile, 'utf8');
  r = call('next', '--wait=soon');
  step('normal: a wrong --wait is an error before any stage runs', r.code === 1 && /--wait/.test((r.json || {}).error || '') && fs.readFileSync(stateFile, 'utf8') === stateBefore);
  // the film's record cut short, emptied, or of another film: an error that names it, never an empty state
  for (const [what, text] of [['cut short', stateBefore.slice(0, 200)], ['a list', '[]'], ['of another film', JSON.stringify({ ...JSON.parse(stateBefore), ep: 'e02_other' })]]) {
    fs.writeFileSync(stateFile, text);
    r = call('next');
    const st = call('status');
    step('normal: a state file that is ' + what + ' is an error that names the file; nothing is started and it is not written over', r.code === 1 && /record of this film cannot be read/.test((r.json || {}).error || '')
      && st.code === 1 && fs.readFileSync(stateFile, 'utf8') === text, (r.json && r.json.error || '').slice(0, 70));
  }
  // a record that says a job runs, without the job: the stage is simply done again
  const broken = JSON.parse(stateBefore);
  broken.stages.script = { state: 'running' };
  fs.writeFileSync(stateFile, JSON.stringify(broken));
  r = call('status');
  step('normal: a stage recorded as running with no job is a stage to do, not a crash', r.code === 0 && r.json && r.json.at === 'script' && r.json.state === 'todo', r.out.trim().slice(0, 120));
  r = call('next');
  step('normal: and next does it again', r.code === 0 && same((r.json || {}).ran, ['script']), JSON.stringify(r.json).slice(0, 120));

  // the language: --lang, else the project's main one, else en
  const es = path.join(dir, 'es_only');
  fs.mkdirSync(path.join(es, 'episodes', 'e01_solo', 'es'), { recursive: true });
  fs.copyFileSync(path.resolve(H, cfg.standard), path.join(es, 'standard.json'));
  fs.writeFileSync(path.join(es, 'project.json'), JSON.stringify({ work: 'out', pilot: 'e01_solo' }));
  r = node('tools/pipeline.cjs', ['status', 'e01_solo', '--project=' + es]);
  step('normal: a film that has no English, asked for without --lang, is an error that says how to name the language', r.code === 1 && /has no language en.*main_lang/.test((r.json || {}).error || ''), (r.json && r.json.error || '').slice(0, 110));
  fs.writeFileSync(path.join(es, 'project.json'), JSON.stringify({ work: 'out', pilot: 'e01_solo', main_lang: 'es' }));
  r = node('tools/pipeline.cjs', ['status', 'e01_solo', '--project=' + es]);
  step('normal: with the project\'s main language named, that language is the one worked on', r.code === 0 && r.json && r.json.lang === 'es', r.out.trim().slice(0, 100));
  // the commands in a result line run as printed from the folder of the call: the project is named, a space is quoted
  const spaced = path.join(dir, 'with space ñ');
  fs.mkdirSync(path.join(spaced, 'episodes', 'e01_solo', 'es'), { recursive: true });
  fs.copyFileSync(path.resolve(H, cfg.standard), path.join(spaced, 'standard.json'));
  fs.writeFileSync(path.join(spaced, 'project.json'), JSON.stringify({ work: 'out', pilot: 'e01_solo', main_lang: 'es' }));
  r = node('tools/pipeline.cjs', ['status', 'e01_solo', '--project=' + spaced]);
  const printed = (r.json || {}).next || '';
  const again = printed ? run(printed.replace(/^node /, '"' + process.execPath + '" ').replace(/ next /, ' status '), [], { shell: true }) : { code: -1 };
  step('normal: the command a result line gives names the project, quotes a path with a space, and runs as printed', r.code === 0 && /--project="[^"]*with space ñ[^"]*"/.test(printed) && again.code === 0 && again.json && again.json.lang === 'es', printed.slice(0, 140));
};

// ---- what a reviewer has passed, and what counts as a pass
unit.review = () => {
  const no = pipeline.reviewRefusal;
  const refused = ['pass\nNo captions in shot 2: blocks', 'pass, shot 3 blocks release', 'pass\nNothing blocks. Shot 3 blocks release.', 'findings: the title is cut', '{"pass": false, "findings": ["x"]}', 'pass: false', 'pass: no', 'PASS = 0', 'pass: not yet', 'password: x', '',
    'pass\n- sheet 1, shot a 1.0 s: the label is cut. blocks', 'Pass, with one finding.\n- shot b 2 s: wrong number, blocking'];
  const taken = ['pass: nothing blocks', 'Pass.', '**pass** no finding blocks', 'pass, no findings', '{"pass": true}', 'pass\n- shot a: a little low. minor\nNothing blocks.', 'pass\nNo blocking findings.'];
  taken.push('pass\nNothing here blocks', 'pass\nnone of the findings block', 'pass\nBlocking: none', 'pass, no finding that blocks');
  refused.push('pass\nBlocking: none. Shot 3 blocks release.');
  step('review: an answer is a pass only when its first line says pass, does not take it back, and no finding in it blocks', refused.every(t => !!no(t)) && taken.every(t => no(t) === null),
    'wrongly taken: ' + JSON.stringify(refused.filter(t => !no(t))) + ', wrongly refused: ' + JSON.stringify(taken.filter(t => no(t))));

  // the baseline: only shots a reviewer was shown become "passed"
  const dir = unitDir('review');
  const shot = (id, t0, t1, fp) => ({ id, t0, t1, f0: Math.round(t0 * 30), f1: Math.round(t1 * 30) - 1, fp, samples: [] });
  const fpFile = path.join(dir, 'shots.fp.json');
  const write = shots => fs.writeFileSync(fpFile, JSON.stringify({ ep: 'e01_x', lang: 'en', probe: 1, frames_per_shot: 3, gap_s: 1, shots }));
  write([shot('a', 0, 5, 'fa'), shot('b', 5, 10, 'fb'), shot('c', 10, 15, 'fc')]);
  const ctx = { W: dir, S: { options: { window: [0, 4] } } };
  step('review: in a window build only the window\'s shots wait for a reviewer', same(pipeline.unreviewed(ctx), ['a']));
  fs.copyFileSync(fpFile, path.join(dir, 'shots.fp.baseline.json'));
  step('review: a comparison baseline approves nothing', same(pipeline.unreviewed(ctx), ['a']));
  const report = { file: path.join(dir, 'pass.md') };
  fs.writeFileSync(report.file, 'pass');
  report.sha256 = sha256(report.file);
  pipeline.saveBaseline(ctx, ['a'], report);                    // the approved sheets showed shot a
  const base = readJson(path.join(dir, 'shots.fp.baseline.json'), {});
  step('review: after the window\'s review the baseline holds the shot that was shown and nothing else, and is still a fingerprint file of the film', same((base.shots || []).map(x => x.id), ['a']) && base.ep === 'e01_x' && base.frames_per_shot === 3);
  step('review: the window is reviewed', same(pipeline.unreviewed(ctx), []));
  ctx.S.options = {};
  step('review: with the window off, the shots nobody saw still wait for a reviewer (a window build is not a way round the review)', same(pipeline.unreviewed(ctx), ['b', 'c']));
  pipeline.saveBaseline(ctx, ['b'], report);                    // sheets that could not hold shot c (left out)
  step('review: a shot the sheets left out is not passed by the approval of the sheets', same(pipeline.unreviewed(ctx), ['c']));
  write([shot('a', 0, 5, 'fa2'), shot('b', 5, 10, 'fb'), shot('c', 10, 15, 'fc')]);
  step('review: a shot that changed after it was passed waits again', same(pipeline.unreviewed(ctx), ['a', 'c']));
  const fp = require('../tools/fingerprint.cjs');
  const live = materials => ({ probe: fp.PROBE, shots: [{ id: 'b', fp: 'fb', f0: 0, f1: 1, samples: [], materials }] });
  step('review: a material change alone shows the shot again', same(fp.compare(live('large'), live('small')).changed, [{ shot: 'b', what: ['live'] }]));
  fs.writeFileSync(report.file, 'changed');
  step('review: a different report cannot prove an approval', same(pipeline.unreviewed(ctx), ['a', 'b', 'c']));
  step('review: a command argument with a space is quoted, with its option name outside the quotes', pipeline.quoteArg('--task=a b/c.md', 'win32') === '--task="a b/c.md"' && pipeline.quoteArg('--lang=en') === '--lang=en' && pipeline.quoteArg('a "b"', 'win32') === '"a \\"b\\""');
  // the quoting for sh, proved through a real sh when this computer has one (Git's, on Windows): nothing inside is expanded
  const tricky = '--task=a $HOME/it\'s `x` b.md';
  const sh = process.platform === 'win32' ? ['C:/Program Files/Git/bin/sh.exe', 'C:/Program Files/Git/usr/bin/sh.exe'].find(x => fs.existsSync(x)) : '/bin/sh';
  if (sh) {
    const got = spawnSync(sh, ['-c', 'printf %s ' + pipeline.quoteArg(tricky, 'linux')], { encoding: 'utf8' });
    step('review: quoted for sh, an argument with a space, a $, a quote and a backtick arrives as it was written', got.stdout === tricky, JSON.stringify(got.stdout));
  } else {
    say('  skipped: no sh on this computer to prove the quoting for Linux and macOS');
  }
  step('review: why a tool failed is the line that names the error, not the last line it printed', pipeline.whyOf('node:fs:624\n    return x;\n       ^\n\nError: ENOENT: no such file, open script.json\n    at Object.readFileSync (node:fs:624:20)\n  errno: -4058,\n}\n\nNode.js v26.13.0\n') === 'Error: ENOENT: no such file, open script.json');
};

// ---- a capture that was stopped goes on; a page that changed starts it again
unit.python_checks = async () => {
  const dir = unitDir('python_checks');
  const f = path.join(dir, 'crash.py');
  fs.writeFileSync(f, 'print(\'{"pass":true}\')\nraise SystemExit("after verdict")\n');
  const r = await require('../tools/gate.cjs').runPython(f, [], dir, 5);
  step('gate: a pass followed by a crash is a tool error', !r.result && /exit 1.*after verdict/.test(r.error));
  const theme = path.join(dir, 'look', 'theme.json');
  fs.mkdirSync(path.dirname(theme));
  fs.writeFileSync(theme, '{}');
  const code = "import sys; sys.path.insert(0, sys.argv[1]); import settings; print(settings._find_theme(r'look\\theme.json', sys.argv[2]))";
  const found = run(M.python, ['-I', '-B', '-c', code, path.join(ENGINE, 'tools'), dir]);
  step('theme: a Windows path finds the same file on every platform', found.code === 0 && found.out.trim() === theme);
};

unit.freshness = async () => {
  const dir = unitDir('freshness');
  const project = path.join(dir, 'project.json');
  const W = path.join(dir, 'out', 'e01_x', 'en');
  const stage = path.join(W, 'stage');
  const film = path.join(stage, '01_x.mp4'), chat = path.join(stage, '01_x_chat.mp4');
  const check = path.join(stage, '01_x_check.txt'), bed = path.join(dir, 'bed.wav');
  fs.mkdirSync(path.join(dir, 'episodes', 'e01_x', 'en'), { recursive: true });
  fs.mkdirSync(stage, { recursive: true });
  fs.writeFileSync(project, JSON.stringify({ pilot: 'e01_x', finish: { music: { bed: 'bed.wav' } } }));
  fs.writeFileSync(path.join(dir, 'standard.json'), '{}');
  for (const f of [film, chat, check, bed]) fs.writeFileSync(f, 'abc');
  const P = require('../tools/lib.cjs').project({ project });
  const stages = { build: { out: { project } }, encode: { out: { files: [film], sha256: [sha256(film)] } },
    check: { out: { files: [check], sha256: [sha256(check)] } } };
  const c = { W, ep: 'e01_x', lang: 'en', P, M, cfg: {}, opt: {}, S: { options: {}, stages }, log() {} };
  const state = path.join(W, 'state.json');
  const result = { mp4: film, files: [{ file: film }] };
  step('encode: no chat in this result leaves an old copy out', same(pipeline.encodeFiles(c, result), [film]));
  result.files.push({ file: chat });
  step('encode: a current chat copy is included', same(pipeline.encodeFiles(c, result), [film, chat]));
  step('check: staged bytes match', pipeline.stage.check.fresh(c));
  const t = fs.statSync(film).mtime;
  fs.writeFileSync(film, 'xyz');
  fs.utimesSync(film, t, t);
  step('check: a replacement of the same size and time is stale', !pipeline.stage.check.fresh(c));
  const pass = { verdict: async () => ({ ok: true, gate: { checks: [] } }) };
  let why = '';
  try { await pipeline.stage.gate_full.finish.call(pass, c, {}); } catch (e) { why = e.message; }
  step('gate: a replacement is never certified', /staged file changed/.test(why) && !fs.existsSync(path.join(W, 'gate.full.json')));
  const music = path.join(stage, 'music', '01_x.mp4');
  fs.mkdirSync(path.dirname(music));
  fs.writeFileSync(music, 'output');
  fs.writeFileSync(path.join(W, 'log.txt'), JSON.stringify({ out: music, picture_identical: true, subtitles_identical: true }));
  stages.music = { state: 'running', inputs: pipeline.stage.music.inputs(c), job: { dir: W } };
  fs.writeFileSync(state, JSON.stringify(c.S));
  const finished = pipeline.stage.music.finish(c, readJson(state).stages.music);
  step('music: a job started before source tracking finishes with the bed on record', finished.done && finished.out.source.sha256 === sha256(bed));
  stages.music = { out: { source: pipeline.stage.music.start(c).mark.source } };
  step('music: an unchanged bed stays current', pipeline.stage.music.fresh(c));
  fs.writeFileSync(bed, 'xyz');
  step('music: replacing the bed invalidates the stage', !pipeline.stage.music.fresh(c));
  let changed = false;
  try { pipeline.stage.music.finish(c, { job: { dir: W }, source: stages.music.out.source }); } catch (e) { changed = /bed or arguments changed/.test(e.message); }
  step('music: a newer job still rejects a changed bed at completion', changed);
  c.cfg.args = { music: ['--bed=' + check, '--level=-25'] };
  stages.music.out.source = pipeline.stage.music.start(c).mark.source;
  c.cfg.args.music[1] = '--level=-26';
  step('music: the command bed and level count', stages.music.out.source.file === check && !pipeline.stage.music.fresh(c));

  const rules = require('../tools/rules.cjs');
  const { hash, standard } = rules.standardSnapshot(P);
  const original = rules.standardHash(P);
  fs.writeFileSync(rules.standardFile(P), '{"checks":{"clock":{"on":true}}}');
  step('gate: snapshot keeps the old checks and their original hash together', hash === original && !standard.checks.clock && rules.standardHash(P) !== hash);
  fs.writeFileSync(rules.standardFile(P), '{}');
  fs.writeFileSync(rules.lockFile(P), JSON.stringify({ hash }));
  let refused = false;
  try { rules.requireStandard(P, ['e02_x']); } catch (e) { refused = e.refused; }
  step('standard: a matching hash alone is not a freeze', refused && hash === rules.standardHash(P));
  const call = (verb, ...opts) => node('tools/pipeline.cjs', [verb, c.ep, '--project=' + project, ...opts]);
  fs.writeFileSync(state, '{');
  const held = require('../tools/lock.cjs').acquire('pipeline', 'proof', { dir: W });
  try {
    step('driver: a competing writer cannot read unfinished state', call('reset', '--from=review').code === 3);
  } finally {
    held.release();
  }
  for (const flag of ['--mix=false', '--mix=0', '--retry=false']) {
    step('driver: reject ' + flag + ' before reading state', /is a flag/.test(call('next', flag).json.error));
  }
  const review = path.join(W, 'review');
  fs.mkdirSync(review);
  const sheets = ['a', 'b'].map(shot => ({ file: path.join(review, shot + '.jpg'), tiles: [{ shot }] }));
  for (const s of sheets) fs.writeFileSync(s.file, 'image');
  fs.writeFileSync(path.join(review, 'review.json'), JSON.stringify({ sheets, shown: ['a', 'b', 'c'] }));
  fs.writeFileSync(path.join(W, 'shots.fp.json'), JSON.stringify({ shots: ['a', 'b', 'c'].map(id => ({ id, fp: id })) }));
  const inputs = pipeline.stage.review.inputs(c);
  stages.review = { state: 'needs', inputs, evidence: pipeline.stage.review.finish(c).evidence };
  fs.writeFileSync(state, JSON.stringify(c.S));
  fs.writeFileSync(check, 'pass');
  const approve = () => call('approve', '--by=proof', '--report=' + check);
  fs.unlinkSync(sheets[1].file);
  step('review: every expected sheet is required', approve().code === 2);
  fs.writeFileSync(sheets[1].file, 'other');
  step('review: replacing one sheet invalidates approval', approve().code === 2);
  fs.writeFileSync(sheets[1].file, 'image');
  step('review: only verified tiles are approved', approve().code === 0 && same(pipeline.unreviewed(c), ['c']));
  stages.review = { state: 'needs', inputs, sheets_for: inputs };
  fs.writeFileSync(state, JSON.stringify(c.S));
  fs.unlinkSync(sheets[1].file);
  step('review: old sheets without evidence still need every listed file', approve().code === 2);
  fs.writeFileSync(sheets[1].file, 'image');
  step('review: old sheets awaiting approval can pass without an evidence hash', approve().code === 0 && same(pipeline.unreviewed(c), ['c']));
  fs.unlinkSync(path.join(W, 'reviews', 'approved.json'));
  step('review: a reset saves old approvals before removing the last round', call('reset', '--from=review').code === 0 && same(pipeline.unreviewed(c), ['c']));
};

unit.upgrade = () => {
  const W = unitDir('upgrade'), reviews = path.join(W, 'reviews'), file = path.join(reviews, 'approved.json');
  const state = path.join(W, 'state.json'), fp = path.join(W, 'shots.fp.json');
  const c = { W, ep: 'f1', lang: 'en', cfg: {}, verb: 'status', S: { options: {}, stages: {} } };
  const shots = ['a', 'b', 'c', 'd'].map(id => ({ id, fp: id }));
  fs.mkdirSync(reviews);
  fs.writeFileSync(path.join(W, 'shots.fp.baseline.json'), JSON.stringify({ shots }));
  fs.writeFileSync(fp, JSON.stringify({ shots: [{ ...shots[0], materials: 'new' }, shots[1]] }));
  const inputs = pipeline.stage.review.inputs(c);
  fs.writeFileSync(state, JSON.stringify({ options: {}, stages: { review: { state: 'done', inputs } } }));
  c.S = readJson(state);
  for (const id of ['a', 'b', 'd']) {
    const report = path.join(reviews, id + '.md');
    fs.writeFileSync(report, 'pass ' + id);
    const ok = { ep: c.ep, lang: c.lang, inputs, shown: [id], report: { file: report, sha256: sha256(report) } };
    fs.writeFileSync(id === 'b' ? path.join(W, 'review.ok.json') : path.join(reviews, 'ok.' + id + '.json'), JSON.stringify(ok));
    if (id === 'd') fs.writeFileSync(report, 'changed');
  }
  step('review: status recognises both old rounds without writing', pipeline.stage.review.fresh(c) && !fs.existsSync(file));
  c.verb = 'next';
  step('review: only shown shots with intact reports migrate', pipeline.stage.review.fresh(c) && same(readJson(file).shots.map(s => s.id), ['a', 'b']));
  fs.writeFileSync(fp, JSON.stringify({ shots: [{ ...shots[0], materials: 'new' }, { id: 'b', fp: 'changed' }, ...shots.slice(2)] }));
  const next = pipeline.stage.review.start(c, null, pipeline.stage.review.inputs(c));
  step('review: old shots compare by fingerprint and only changed or unapproved shots need sheets', next.job.cmd.includes('--shots=b,c,d'));
  fs.writeFileSync(path.join(reviews, 'b.md'), 'changed');
  fs.writeFileSync(fp, JSON.stringify({ shots }));
  step('review: migrated reports are still verified', same(pipeline.unreviewed(c), ['b', 'c', 'd']));
};

unit.capture = () => {
  const plan = pipeline.capturePlan;
  const of = { page: 'p1', pr: 2 };
  step('capture: frames drawn from this very page at this pixel ratio count: a stopped capture goes on, no frame is forced', same(plan(of, 'p1', 2, true), { same: true, reset: false }));
  step('capture: a different quality invalidates the stamps', plan(of, 'p1', 2, true, 'p', 'new', true).reset);
  step('capture: replacing the picture within one tier checks frames individually', same(plan({ ...of, plates: 'p', generation: 'old' }, 'p1', 2, true, 'p', 'new'), { same: false, reset: false }));
  step('capture: frames of another page do not count: their stamps are put aside and every frame is drawn again', same(plan(of, 'p2', 2, true), { same: false, reset: true }));
  step('capture: frames drawn at another pixel ratio do not count', same(plan(of, 'p1', 1, true), { same: false, reset: true }));
  step('capture: frames with no record of what they were drawn from do not count', same(plan(null, 'p1', 2, true), { same: false, reset: true }));
  step('capture: a first capture has nothing to put aside', same(plan(null, 'p1', 2, false), { same: false, reset: false }));
  // an option of this call does not reach a job that is still running: that job is judged under the options it was started with
  const film = { opt: { window: 'off', tier: 'hero' }, S: { options: { window: [0, 4] } } };
  const wanted = pipeline.takeOptions(film);
  step('capture: the options of a call are read into a copy; the film\'s own stay as they are until the running job has been judged', same(wanted, { tier: 'hero' }) && same(film.S.options, { window: [0, 4] }));
  const later = { opt: {}, S: { options: { window: [0, 4] }, wanted: { tier: 'hero' } } };
  step('capture: options given in a call that ended waiting are still wanted at the next call', same(pipeline.takeOptions(later), { tier: 'hero' }));
};

unit.options = () => {
  let r = node('tools/captura.cjs', [EP, '--project=' + path.join(H, 'ania.project.json'), '--frm=10']);
  step('options: captura.cjs refuses an option it does not know, in one line of JSON', r.code === 1 && r.json && /no such option: --frm/.test(r.json.error || '') && r.out.trim().split('\n').length === 1);
  r = node('tools/captura.cjs', [EP, '--project=' + path.join(H, 'ania.project.json'), '--lang']);
  step('options: captura.cjs refuses an option without its value', r.code === 1 && r.json && /needs a value/.test(r.json.error || ''));
  r = node('tools/shot.cjs', [EP, '150', '--project=' + path.join(H, 'ania.project.json'), '--plate=0']);
  step('options: shot.cjs refuses an option it does not know', r.code === 1 && r.json && /no such option: --plate/.test(r.json.error || ''));
  const stamps = path.join(unitDir('options'), 'frames');
  fs.mkdirSync(stamps, { recursive: true });
  fs.writeFileSync(path.join(stamps, 'frames.json'), '{"4455": "p", "44');
  r = node('tools/captura.cjs', [EP, '--project=' + path.join(H, 'ania.project.json'), '--lang=' + LANG, '--from=4455', '--to=4456', '--nobuild', '--dir=' + stamps]);
  step('options: captura.cjs fails on a record of the frames that cannot be read, and draws nothing on its word', r.code === 1 && /record of the frames cannot be read/.test((r.json || {}).error || '') && fs.readdirSync(stamps).length === 1, (r.json && r.json.error || '').slice(0, 90));
  // plates asked for and no manifest: the capture refuses (no browser is opened), --raster says it is meant to be raster
  { const { plateRefusal } = require(path.join(H, '..', 'tools', 'captura.cjs'));
    const base = { ep: 'e1', lang: 'en', project: 'p.json', asked: { raster: false, plates: undefined, trace: undefined }, shots: ['s1', 's2'] };
    const none = Object.assign(() => null, { expected: id => 'plates/' + id + '/manifest.json' });
    const some = Object.assign(id => (id === 's2' ? 'plates/s2/manifest.json' : null), { expected: none.expected });
    const why = plateRefusal({ ...base, manifest: none });
    step('capture: plates asked for and no manifest: refused, in one line that names the manifest and the command that writes it', typeof why === 'string' && !/\n/.test(why) && /plates\/s1\/manifest\.json/.test(why) && /cycles\/manifest\.py e1 en --project=p\.json --complete/.test(why), why);
    step('capture: --raster, --plates=0, a project that traces no plates, or a film with no path-traced shots: not refused', [{ raster: true }, { plates: '0' }, { trace: 'none' }].every(a => plateRefusal({ ...base, asked: { ...base.asked, ...a }, manifest: none }) === null) && plateRefusal({ ...base, shots: [], manifest: none }) === null);
    step('capture: a manifest for some shot is there: not refused', plateRefusal({ ...base, manifest: some }) === null);
    const fake = path.join(unitDir('options'), 'noplates');
    fs.mkdirSync(path.join(fake, 'out', 'e1', 'en', 'cy', 'shots'), { recursive: true });
    fs.writeFileSync(path.join(fake, 'out', 'e1', 'en', 'cy', 'shots', 's1.json'), '{"id":"s1","n":2}');
    fs.mkdirSync(path.join(fake, 'episodes', 'e1'), { recursive: true });
    fs.writeFileSync(path.join(fake, 'project.json'), '{"work":"out","main_lang":"en"}');
    r = node('tools/captura.cjs', ['e1', '--project=' + path.join(fake, 'project.json')]);
    step('capture: captura.cjs on a film with a path-traced export and no manifest exits 1 with one line of JSON naming the command', r.code === 1 && r.json && /plates are expected/.test(r.json.error || '') && /cycles\/manifest\.py e1 en/.test(r.json.error) && r.out.trim().split('\n').length === 1, (r.json && r.json.error || r.err).slice(0, 120)); }
  r = node('tools/shot.cjs', [EP, 'no_such_take+1', '--project=' + path.join(H, 'ania.project.json'), '--lang=' + LANG, '--name=driver_proof']);
  step('options: shot.cjs fails on a take or shot the film does not have (it is not shown second 0 instead)', r.code === 1 && /no take and no shot is called no_such_take/.test((r.json || {}).error || ''), (r.json && r.json.error || '').slice(0, 90));
  r = node('tools/shot.cjs', [EP, '150', '--project=' + path.join(H, 'ania.project.json'), '--lang=' + LANG, '--name=driver_proof']);
  const f = r.json && r.json.frames && r.json.frames[0];
  step('options: shot.cjs prints one line of JSON, with the frame\'s stamp (plate or raster) and the fonts it waited for', r.code === 0 && r.out.trim().split('\n').length === 1 && f && f.plate === true && fs.existsSync(f.file) && r.json.fonts >= 1,
    f ? 'shot ' + f.shot + ', plate ' + f.plate + ', ' + r.json.fonts + ' fonts loaded' : r.err.slice(-200));
};

// THE ORDER. A made-up film from the series' script of 3.2, driven by the stage that asks a reader about the order of the
// story before the voice is recorded. No voice is recorded, nothing is spent.
unit.order = () => {
  const dir = unitDir('order');
  const cfg0 = JSON.parse(fs.readFileSync(path.join(H, 'ania.project.json'), 'utf8'));
  const series = path.resolve(H, cfg0.root);
  const md = path.join(dir, 'scripts', 'v01_pilot.md');
  fs.mkdirSync(path.join(dir, 'episodes', 'e01_pilot', 'en'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'episodes', 'e01_pilot', 'es'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(path.resolve(H, cfg0.scripts.base, 'guiones_en', 'v13_3.2.md'), md);
  fs.copyFileSync(md, path.join(dir, 'scripts', 'v01_pilot_es.md'));
  fs.copyFileSync(path.join(series, 'episodes', EP, 'plan.json'), path.join(dir, 'episodes', 'e01_pilot', 'plan.json'));
  fs.copyFileSync(path.resolve(H, cfg0.standard), path.join(dir, 'standard.json'));
  const voices = { en: { id: 'made-up-voice', lang: null, speed: 1 }, es: { id: 'made-up-voice', lang: null, speed: 1 } };
  const cfg = { work: 'out', pilot: 'e01_pilot', scripts: { base: 'scripts', en: 'v{nn}_{id}.md', es: 'v{nn}_{id}_es.md' }, voices };
  const pj = path.join(dir, 'project.json');
  const setCfg = extra => fs.writeFileSync(pj, JSON.stringify({ ...cfg, ...extra }));
  setCfg({});
  const W = path.join(dir, 'out', 'e01_pilot', 'en');
  const call = (...a) => node('tools/pipeline.cjs', [...a, 'e01_pilot', '--lang=en', '--project=' + dir]);
  const state = () => readJson(path.join(W, 'state.json'), { stages: {} });
  const narration = path.join(W, 'order', 'narration.txt');
  const reports = {
    pass: 'pass: nothing blocks (written by proof/driver.cjs: no reader looked; this proves the step, not the film)\n',
    changes: 'changes: section 3 explains a term that section 2 already used\n1. blocks: the term is used before it is explained\n',
    passBut: 'pass\n1. sections 4 and 5: blocks, the viewer loses the thread\n',
    notPass: 'pass: false\n',
  };
  const report = name => {
    const f = path.join(dir, 'report_' + name + '.md');
    fs.writeFileSync(f, reports[name]);
    return f;
  };
  const approveOrder = name => call('approve', '--stage=order', '--by=proof/driver.cjs', '--report=' + report(name));
  const edit = fn => fs.writeFileSync(md, fn(fs.readFileSync(md, 'utf8')));

  // 1. it asks before the voice, and writes only what the voice says
  let r = call('next');
  let n = (r.json || {}).needs || {};
  const S = readJson(path.join(dir, 'episodes', 'e01_pilot', 'en', 'script.json'), { lines: [], sections: [] });
  const text = fs.existsSync(narration) ? fs.readFileSync(narration, 'utf8') : '';
  step('order: the stage stops after the script and before the voice, needing a model (kind review_script)', r.code === 0 && same(r.json.ran, ['script']) && r.json.at === 'order'
    && n.what === 'model' && n.kind === 'review_script' && !state().stages.voice && !fs.existsSync(path.join(W, 'voice.todo.json')), JSON.stringify(n).slice(0, 200));
  const heads = text.split(/\r?\n/).filter(l => /^\[\d+\]$/.test(l));
  const body = text.split(/\r?\n\r?\n/).slice(1).join('\n\n');
  const spoken = S.lines.map(l => l.text).join(' ').replace(/\s+/g, ' ');
  step('order: narration.txt is one block per section headed by its number, and holds only the spoken words', heads.length === n.sections && heads.length >= 3 && heads[0] === '[1]'
    && body.replace(/\[\d+\]\r?\n/g, '').replace(/\s+/g, ' ').trim() === spoken, heads.length + ' blocks');
  const others = S.sections.flatMap(x => [x.title, x.image, ...(x.texto || [])]).filter(t => t && t.length > 6 && !spoken.includes(t));
  step('order: no section title, picture note or on-screen text is in the narration', others.length > 5 && others.every(t => !text.includes(t)), others.length + ' texts looked for');
  step('order: no audience in project.json: the first line says so and the note says it is missing, the stage does not fail', /^Audience: not stated$/.test(text.split(/\r?\n/)[0]) && /no "audience"/.test(n.note || '') && n.audience === null);
  const b = run(n.brief.replace(/^node /, '"' + process.execPath + '" '), [], { shell: true });
  step('order: the brief command runs as printed: a review_script for the standard model, with the narration as its one file and no image',
    b.code === 0 && b.json && b.json.kind === 'review_script' && b.json.model === 'sonnet' && b.json.files === 1 && b.json.images === 0 && fs.existsSync(b.json.brief)
    && /review_order\.md|viewer/.test(fs.readFileSync(b.json.brief, 'utf8')), n.brief.slice(0, 140));
  r = call('status');
  step('order: status stands at the order, which needs a model', r.code === 0 && r.json.at === 'order' && r.json.state === 'needs' && /--stage=order/.test(r.json.next || ''));

  // 2. what counts as a pass
  r = approveOrder('changes');
  step('order: a report that does not start with pass is refused', r.code === 2 && /does not begin with "pass"/.test((r.json || {}).refused || '') && !fs.existsSync(path.join(W, 'order.ok.json')));
  r = approveOrder('notPass');
  step('order: "pass: false" is refused', r.code === 2 && !fs.existsSync(path.join(W, 'order.ok.json')));
  r = approveOrder('passBut');
  step('order: pass followed by a fault that blocks is refused, and says the new order must be reviewed', r.code === 2 && /new order/.test((r.json || {}).refused || '') && !fs.existsSync(path.join(W, 'order.ok.json')));
  r = call('approve', '--by=proof/driver.cjs', '--report=' + report('pass'));
  step('order: approve without --stage still means the pictures: refused, and it points at --stage=order', r.code === 2 && /review of e01_pilot en is not waiting/.test((r.json || {}).refused || '') && /--stage=order/.test((r.json || {}).refused || ''));
  r = call('approve', '--stage=nothing', '--by=x', '--report=' + report('pass'));
  step('order: a stage that does not exist is an error', r.code === 1 && /--stage/.test((r.json || {}).error || ''));
  r = call('approve', '--stage=order', '--report=' + report('pass'));
  step('order: approve needs --by', r.code === 1 && /--by/.test((r.json || {}).error || ''));
  r = approveOrder('pass');
  const ok = readJson(path.join(W, 'order.ok.json'), {});
  step('order: a report that starts with pass is recorded, with the answer kept', r.code === 0 && r.json.approved === 'order' && ok.by === 'proof/driver.cjs' && !!ok.report && fs.existsSync(ok.report.file));
  r = call('next');
  step('order: then the voice stage asks for its own go-ahead, and the order stage is done', r.code === 0 && same(r.json.ran, ['order']) && (r.json.needs || {}).for === 'voice' && state().stages.order.state === 'done');
  r = approveOrder('pass');
  step('order: approving again, when the stage is not waiting, is refused', r.code === 2 && /not waiting/.test((r.json || {}).refused || ''));

  // 3. what asks again and what does not
  edit(t => t.replace(/(\*\*TEXTO\.\*\* ?«)([^»]*)/, '$1On-screen words that were changed for the proof').replace(/(\*\*IMAGEN\.\*\* ?)/, '$1A changed picture note. '));
  r = call('next');
  step('order: changing on-screen text and a picture note runs the script stage and does not ask again', r.code === 0 && same(r.json.ran, ['script']) && (r.json.needs || {}).for === 'voice' && state().stages.order.state === 'done',
    JSON.stringify(r.json.ran) + ' ' + JSON.stringify(r.json.needs || {}).slice(0, 80));
  edit(t => t.replace(/(\*\*VOZ\.\*\* ?«)/, '$1A new sentence the voice has to say. '));
  r = call('next');
  step('order: changing one spoken sentence makes the approval stale: the stage asks again', r.code === 0 && same(r.json.ran, ['script']) && (r.json.needs || {}).kind === 'review_script' && r.json.at === 'order');
  step('order: and status says so', call('status').json.at === 'order');
  r = approveOrder('pass');
  step('order: the new order passes', r.code === 0);
  r = call('next');
  step('order: and the voice is next again', r.code === 0 && (r.json.needs || {}).for === 'voice');
  const spokenHeads = fs.readFileSync(narration, 'utf8').split(/\r?\n/).filter(l => /^\[\d+\]$/.test(l)).map(l => l.slice(1, -1));
  const swap = t => {
    const parts = t.split(/^(?=## )/m);
    const at = x => parts.findIndex(p => p.startsWith('## ' + x + '. '));
    const i = at(spokenHeads[1]);
    const j = at(spokenHeads[2]);
    [parts[i], parts[j]] = [parts[j], parts[i]];
    return parts.join('');
  };
  edit(swap);
  r = call('next');
  step('order: two sections swapped (the words are the same) makes the approval stale', r.code === 0 && (r.json.needs || {}).kind === 'review_script' && r.json.at === 'order');
  const swapped = fs.readFileSync(narration, 'utf8').split(/\r?\n/).filter(l => /^\[\d+\]$/.test(l)).map(l => l.slice(1, -1));
  step('order: and the new narration is in the new order', swapped[0] === spokenHeads[0] && swapped[1] === spokenHeads[2] && swapped[2] === spokenHeads[1], swapped.slice(0, 4).join(' '));

  // 4. the audience, and asking again by name
  setCfg({ audience: 'Teachers of  physics\nwho watch on a phone' });
  r = call('reset', '--from=order');
  r = call('next');
  const text2 = fs.readFileSync(narration, 'utf8');
  step('order: with "audience" in project.json its one line is the first line of the narration, and no note says it is missing', /^Audience: Teachers of physics who watch on a phone$/.test(text2.split(/\r?\n/)[0])
    && (r.json.needs || {}).audience === 'Teachers of physics who watch on a phone' && !/audience/.test((r.json.needs || {}).note || ''));
  // the approval of the swapped order, then a reset from the order asks for it again by name
  approveOrder('pass');
  call('next');
  r = call('reset', '--from=order');
  r = call('next');
  step('order: reset --from=order asks for the review again by name', (r.json.needs || {}).kind === 'review_script');
  approveOrder('pass');
  r = call('reset', '--from=script');
  r = call('next');
  step('order: reset from an earlier stage does not ask again for the same words in the same order', r.code === 0 && (r.json.needs || {}).for === 'voice' && state().stages.order.state === 'done');

  // 5. a film that is already past the voice when the stage arrives
  const st = state();
  const voiceDone = { state: 'done', inputs: 'recorded-before-the-order-stage', note: 'all 20 takes are there', at: st.stages.voice.at };
  st.stages.voice = voiceDone;
  delete st.stages.order;
  fs.writeFileSync(path.join(W, 'state.json'), JSON.stringify(st, null, 1));
  fs.rmSync(path.join(W, 'order.ok.json'));
  r = call('status');
  step('order: a film past the voice shows the order as unreviewed in status', r.code === 0 && r.json.at === 'order' && /never reviewed/.test(r.json.why || ''), JSON.stringify(r.json).slice(0, 200));
  r = call('next');
  const nn = (r.json || {}).needs || {};
  step('order: next stops at the order and redoes nothing after it: the recorded voice is untouched, and the note says it is recorded', r.code === 0 && same(r.json.ran, []) && nn.kind === 'review_script'
    && /already recorded/.test(nn.note || '') && same(state().stages.voice, voiceDone));
  approveOrder('pass');
  r = call('next');
  step('order: once approved the stages that were done stay done (no voice stage ran again)', r.code === 0 && !r.json.ran.includes('voice') && same(r.json.ran, ['order']), JSON.stringify(r.json.ran));

  // 6. where it is off
  setCfg({ pipeline: { sources: 'given' } });
  r = call('run', '--until=order');
  step('order: off, with a plain reason, when the sources are given', r.code === 0 && state().stages.order.state === 'off' && /given/.test(state().stages.order.why || ''), (state().stages.order || {}).why);
  setCfg({});
  const call2 = (...a) => node('tools/pipeline.cjs', [...a, 'e01_pilot', '--lang=es', '--project=' + dir]);
  r = call2('run', '--until=order');
  const es = readJson(path.join(dir, 'out', 'e01_pilot', 'es', 'state.json'), { stages: {} }).stages;
  step('order: off, with a plain reason, for a language that is not the main one (the order is reviewed once, in the main language)', r.code === 0 && es.order && es.order.state === 'off' && /main language \(en\)/.test(es.order.why || ''), (es.order || {}).why);
  setCfg({ main_lang: 'es' });
  r = call('run', '--until=order');
  step('order: and it is the main language that is reviewed: with es as the main one, en is off', state().stages.order.state === 'off' && /main language \(es\)/.test(state().stages.order.why || ''));
  step('order: no dash in the stage\'s messages or in the task it hands to the reader', !/[\u2013\u2014]/.test(JSON.stringify(state().stages) + text + text2 + fs.readFileSync(path.join(ENGINE, 'agents', 'tasks', 'review_order.md'), 'utf8')));
};

// ================================================================ the whole way, on a project of another kind (asked for by name)
// A new project made from the engine's template, in a folder with a space and an accent in its name: Spanish only, no
// theme of its own, no path-traced plates. It goes the whole way to a delivered file, which the walk above cannot show
// (a window build delivers nothing). 291 small frames are captured, so it runs only when asked for: --only=template.
const optional = {};
optional.template = () => {
  if (!fs.existsSync(path.join(ENGINE, 'templates', 'project', 'project.json'))) {
    step('template: the engine has a project template', false, 'templates/project is not there');
    return;
  }
  const dir = unitDir('template');
  const proj = path.join(dir, 'Curso ñandú', 'mi proyecto');
  const locksDir = path.join(dir, 'locks');
  let r = node('tools/new.cjs', [proj, '--name=Curso de prueba', '--lang=es']);
  const ep = (r.json || {}).pilot;
  step('template: new.cjs makes the project, and its pilot comes in Spanish', r.code === 0 && !!ep && same(r.json.pilot_langs, ['es']), JSON.stringify(r.json).slice(0, 120));
  if (!ep) {
    return;
  }
  const projectFile = path.join(proj, 'project.json');
  const cfg = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
  cfg.pipeline = { trace: 'none' };                      // this film has no path-traced plates: nothing is exported or traced
  fs.writeFileSync(projectFile, JSON.stringify(cfg, null, 1));
  const W = path.join(proj, 'out', ep, 'es');
  const call = (verb, ...a) => node('tools/pipeline.cjs', [verb, ep, '--project=' + proj, ...a]);          // no --lang: the project's main one
  const next = (...a) => call('next', '--lock-dir=' + locksDir, '--wait=400', ...a);
  const state = () => readJson(path.join(W, 'state.json'), { stages: {} });

  r = next();
  step('template: next stops first at the order of the story (a model reads it before the voice)', r.code === 0 && r.json.lang === 'es' && r.json.at === 'order' && (r.json.needs || {}).kind === 'review_script');
  const orderPass = path.join(dir, 'order pass.md');
  fs.writeFileSync(orderPass, 'pass: nothing blocks (written by proof/driver.cjs: no reader looked; this proves the step, not the film)\n');
  call('approve', '--stage=order', '--by=proof/driver.cjs', '--report=' + orderPass);
  r = next();
  const needs = (r.json || {}).needs || {};
  step('template: next goes to the review, in the project\'s language, without being told it', r.code === 0 && r.json.lang === 'es' && same(r.json.ran, ['order', 'voice', 'clock', 'build', 'gate_draft', 'fingerprint'])
    && needs.kind === 'review_still', JSON.stringify(r.json && (r.json.ran || r.json.failed)).slice(0, 200));
  if (needs.kind !== 'review_still') {
    return;
  }
  const b = run(needs.brief.replace(/^node /, '"' + process.execPath + '" '), [], { shell: true });
  step('template: the brief command runs as printed, though every path in it has a space', b.code === 0 && b.json && b.json.kind === 'review_still' && fs.existsSync(b.json.brief), needs.brief.slice(0, 150));
  const pass = path.join(dir, 'review pass.md');
  fs.writeFileSync(pass, 'pass: nothing blocks (written by proof/driver.cjs: no reviewer looked; this proves the step, not the film)\n');
  r = call('approve', '--by=proof/driver.cjs', '--report=' + pass);
  step('template: the review is approved', r.code === 0);

  // a window of 4 seconds first: 120 frames, and everything after them
  r = next('--window=0,4');
  if (r.json && r.json.needs && r.json.needs.kind === 'review_still') {
    r = call('approve', '--by=proof/driver.cjs', '--report=' + pass);       // the window's own sheets
    r = next();
  }
  step('template: the window build runs to its end; nothing is exported or traced, nothing is delivered', r.code === 0 && r.json.done === true && ['capture', 'recapture', 'sound', 'encode', 'subtitles', 'patches', 'check', 'gate_full'].every(x => r.json.ran.includes(x))
    && ['export', 'trace', 'manifest', 'deliver'].every(x => state().stages[x].state === 'off') && state().stages.capture.out.captured === 120, JSON.stringify(r.json && (r.json.ran || r.json.failed)).slice(0, 200));

  // a capture that was stopped before it ended: its record of the end is not there and three frames were never drawn
  fs.unlinkSync(path.join(W, 'capture.json'));
  for (const k of [10, 50, 100]) {
    fs.unlinkSync(path.join(W, 'frames', 'f_' + String(k).padStart(5, '0') + '.jpg'));
  }
  const kept = fs.statSync(path.join(W, 'frames', 'f_00011.jpg')).mtimeMs;
  r = next();
  step('template: a capture that was stopped goes on: exactly the three frames that were missing are drawn, none is forced', r.code === 0 && state().stages.capture.out.captured === 3
    && fs.statSync(path.join(W, 'frames', 'f_00011.jpg')).mtimeMs === kept, state().stages.capture.note);

  // a capture queued behind a lock whose holder is dead: the driver clears nothing and says what a person can do
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  fs.mkdirSync(locksDir, { recursive: true });
  fs.writeFileSync(path.join(locksDir, 'capture.lock'), JSON.stringify({ id: 'deadbeef0009', owner: 'e77_x en (made up)', pid: Number(dead.stdout), host: os.hostname(), at: '2026-12-25T00:00:00.000Z' }));
  fs.unlinkSync(path.join(W, 'frames', 'f_00020.jpg'));
  r = call('next', '--lock-dir=' + locksDir, '--wait=3');
  const lk = ((r.json || {}).waiting || {}).lock || {};
  step('template: a capture that waits behind a dead holder\'s lock says so, with the command that releases it; the lock is not cleared', r.code === 3 && lk.alive === false && /release --name=capture --id=deadbeef0009/.test(lk.advice || '')
    && fs.existsSync(path.join(locksDir, 'capture.lock')), JSON.stringify(lk).slice(0, 140));
  node('tools/lock.cjs', ['release', '--name=capture', '--id=deadbeef0009', '--dir=' + locksDir]);

  // the whole film: the frames of the window are kept, the rest is drawn, and the film is delivered
  r = next('--window=off');
  for (let i = 0; i < 4 && r.code === 0 && r.json.needs && r.json.needs.kind === 'review_still'; i++) {
    call('approve', '--by=proof/driver.cjs', '--report=' + pass);
    r = next();
  }
  const frames = readJson(path.join(proj, 'episodes', ep, 'es', 'time.json'), {}).frames;
  const to = path.join(proj, 'out', 'deliver', 'es');
  const D = (readJson(path.join(proj, 'out', 'deliverables.json'), { films: {} }).films[ep + '/es'] || {}).files || {};
  const film = Object.keys(D).find(k => /\.mp4$/.test(k) && !/_chat/.test(k));
  step('template: with the window off only the frames outside it are drawn', r.code === 0 && state().stages.capture.out.captured === frames - 120 && state().stages.capture.out.frames === frames, state().stages.capture.note);
  step('template: the film is delivered: copied, read back past the cache, and recorded in the manifest', r.code === 0 && r.json.done === true && r.json.ran.includes('deliver') && !!film && fs.existsSync(path.join(to, film))
    && D[film].delivered && D[film].delivered.sha256 === sha256(path.join(to, film)) && !/CACHED/.test(D[film].delivered.read), state().stages.deliver && state().stages.deliver.note);
  // A rerun does nothing, unless the film really is stale: other builders change the engine's page while proofs run, and
  // a page that changed makes the film stale from the gate on (every frame is then drawn again, which is right). Only
  // that excuses a rerun that ran something: the page recorded by the build must differ.
  const pageDelivered = state().stages.build.out.page;
  r = next();
  let quiet = r.code === 0 && same(r.json.ran, []);
  if (!quiet && state().stages.build.out.page !== pageDelivered) {
    say('  note: the engine\'s page changed while the unit ran (other builders at work): the film was stale and was built again; asking once more');
    for (let i = 0; i < 4 && r.code === 0 && r.json.needs && r.json.needs.kind === 'review_still'; i++) {
      call('approve', '--by=proof/driver.cjs', '--report=' + pass);
      r = next();
    }
    r = next();
    quiet = r.code === 0 && same(r.json.ran, []);
  }
  step('template: a rerun does nothing', quiet, JSON.stringify(r.json && (r.json.ran || r.json.failed)).slice(0, 160));
  r = call('status');
  step('template: status says the film is delivered', r.code === 0 && r.json.at === 'done' && /delivered/.test(r.json.next || ''), r.out.trim().slice(0, 160));
  // the delivered film is taken away: the deliver stage is stale and puts it back; nothing is set aside
  const aside = () => fs.readdirSync(to).filter(x => /\.previous$/.test(x)).length;
  const asideBefore = aside();
  fs.unlinkSync(path.join(to, film));
  r = next();
  step('template: a delivered file that is no longer there is delivered again, and only that happens', r.code === 0 && same(r.json.ran, ['deliver']) && fs.existsSync(path.join(to, film))
    && aside() === asideBefore, fs.readdirSync(to).join(' '));
};

// ================================================================
async function main() {
  fs.mkdirSync(WORK, { recursive: true });
  fs.writeFileSync(path.join(WORK, 'driver.log'), 'proof/driver.cjs ' + new Date().toISOString() + '\n');
  const started = Date.now();
  if (!opt['skip-units']) {
    clear(UNITS);
    const only = typeof opt.only === 'string' ? opt.only.split(',') : Object.keys(unit);
    for (const name of only) {
      const fn = unit[name] || optional[name];
      if (!fn) {
        throw new Error('no such unit: ' + name + ' (units: ' + Object.keys(unit).join(', ') + '; by name only: ' + Object.keys(optional).join(', ') + ')');
      }
      say('\nUNIT ' + name);
      try {
        await fn();
      } catch (e) {
        step(name + ': the case ran', false, String(e && e.stack || e).slice(0, 400));
      }
    }
  }
  if (opt['farm-only']) {
    farmAndTiers();                                    // on the walk folder as the last run left it
  } else if (!opt['skip-walk'] && opt.only === undefined) {
    try {
      walk();
    } catch (e) {
      step('the walk ran to its end', false, String(e && e.stack || e).slice(0, 400));
    }
  }
  if (!results.length) {
    step('the proof ran at least one case', false, 'nothing was asked for: a proof that checks nothing is not a pass');
  }
  const failed = results.filter(r => !r.ok);
  say('\n' + (failed.length ? 'FAILED: ' + failed.length + ' of ' + results.length + ' cases' : 'all ' + results.length + ' cases pass') + ' in ' + Math.round((Date.now() - started) / 1000) + ' s');
  fs.writeFileSync(path.join(WORK, 'driver.result.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 1));
  process.stdout.write(JSON.stringify({ pass: !failed.length, cases: results.length, failed: failed.map(r => r.name), walk_stdout_chars: walkOut || undefined, seconds: Math.round((Date.now() - started) / 1000),
    detail: path.join(WORK, 'driver.result.json') }) + '\n');
  process.exitCode = failed.length ? 1 : 0;
}

main().catch(e => {
  say(String(e && e.stack || e));
  process.stdout.write(JSON.stringify({ pass: false, error: String(e && e.message || e) }) + '\n');
  process.exitCode = 1;
});
