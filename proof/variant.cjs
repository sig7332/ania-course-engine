// Proof of the variant: a look in other colours made from traced plates WITHOUT a new trace (cycles/variant.py, cycles/passes.py,
// the --passes mode of cycles/render.py).
//
//   node proof/variant.cjs                 both parts (about 6 minutes, of which 4 are Blender on the GPU). One run at a time: a
//                                          second one answers {"running": true} and exits 3. Start it as a job:
//                                          node tools/job.cjs start --name=variant --project=proof/ania.project.json -- node proof/variant.cjs
//   node proof/variant.cjs --only=rules    part 1 alone: no GPU (Blender on the CPU, frames of 192 x 108), about a minute
//   node proof/variant.cjs --only=gpu      part 2 alone. It waits up to --wait=900 seconds for other Blender processes to end
//                                          (one Blender at a time on the GPU), then exits 3
//   --device=OPTIX|CUDA|HIP|METAL|CPU      the path tracer's device in part 2 (default OPTIX; METAL and HIP untested)
//
// The film is the series' e02_1.2 in English, read where it is and never written to. Its shot a_trolley is a slow camera move
// over the office with the brass scale inside its glass case, inked paper signs and the desk lamp in view. Everything is
// written under proof/work/variant.
//
//   1 RULES   The scene is exported twice through the engine (cycles/export.cjs): under the default theme and under the look
//             "copper" (brass toward copper, paper toward kraft, the lamp warmer). Then, on the CPU at a tenth of the size:
//             render.py --passes writes the plate, its stamp, the passes file with every pass a variant needs and the record,
//             and the record's signature of the set is the one cycles/passes.py computes; the plate traced WITH passes is
//             pixel for pixel the plate traced without, and render.py without --passes gives pixel for pixel the frame of
//             render.py as it was before the passes mode (proof/work/variant/before/render.py, kept from before the change;
//             skipped and said so when that copy is gone); a hold is copied with its passes. variant.py: wrong command lines
//             and broken themes are errors (exit 1); it refuses (exit 2, nothing written) a roughness change, a tinted glass,
//             a tinted floor, a material or light key it cannot follow, plates of another base theme, an out folder that is
//             the plates folder, marks in view without --allow-marks, and with --cy an export whose geometry, texture, mesh,
//             light or frame slots differ (a moved light), while a difference in a HIDDEN mesh slot is let through; a theme
//             of the page tier alone changes nothing and says so; a good run writes a plate of the plates' own format with
//             its .q and .h (the export's hash with --cy, "variant:..." without), a second run makes nothing again, --force does.
//             THE CHAIN (added with the one vocabulary of the path trace): export.cjs --tex-from gives a second export, in a
//             fresh folder, the first one's textures; render.py writes every frame's quality stamp (.q: tier, samples, noise,
//             scale) before its .h, a copied hold takes the stamp of the frame it copies and none when that frame has none,
//             --tier names the tier and --plain-folders keeps the shot's plain folder at a reduced size; variant.py --plan
//             says what a variant would do without Blender and without writing. THE DRIVER (tools/pipeline.cjs, its trace
//             stage on these plates, Blender started only for the variant itself): after a theme change in the trace tier
//             over plates that have their passes it offers the variant instead of a trace (needs: variant); --variant=go
//             moves the traced plates aside once and starts variant.py as a job, whose frames are then the film's plates;
//             what the variant could not make is traced after it and the variant is not offered twice; where variant.py
//             refuses (a changed geometry; marks in view, found while it runs) the driver refuses with its reason and
//             gives --variant=trace, which traces; a plates folder that is a link is never moved; a theme that goes back
//             puts the traced plates back.
//   2 GPU     Six frames spread over the camera move (10, 38, 66, 94, 122, 150), at the course's settings (64 samples): traced
//             with --passes and without (what the passes cost, and that the plate stays the plate), traced TRULY under the
//             look (the themes' tier 2), traced truly a second time with another seed (how far two true renders are apart),
//             and made as a variant. Per frame: PSNR of the film picture and of the colour picture, variant against true
//             render, over the whole frame and inside each mask, beside the untinted plate against the true render (the size
//             of the change) and the two true renders against each other. Also where brass is seen through the glass, the
//             glass where nothing tinted is right behind it (mirror images) and the marks; and the variant against the SECOND
//             true render, beside the two true renders against each other (the fair yardstick: neither shares its noise).
//             cycles/manifest.py counts the variant frames as the look's plates.
//             Sheets for the eye are written to proof/work/variant/gpu/sheet_66_*.png. The thresholds below are guards under the measured figures, not goals.
//
// Exit 0 only if every case passes; one line of JSON on stdout; the figures in proof/work/variant/result.json.
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const { ENGINE, machine, args } = require('../tools/lib.cjs');
const H = __dirname, W = path.join(H, 'work', 'variant'), PJ = path.join(H, 'ania.project.json'), M = machine(), { opt } = args();
const EP = 'e02_1.2', LANG = 'en', SHOT = 'a_trolley', HOLD = 'h_ride', FRAMES = [10, 38, 66, 94, 122, 150];
const RENDER = path.join(ENGINE, 'cycles', 'render.py'), VARIANT = path.join(ENGINE, 'cycles', 'variant.py'), PYO = ['-I', '-X', 'utf8'];
const say = (...a) => console.error(...a), cases = [], figures = {};
const check = (name, ok, detail = '') => { cases.push({ name, ok: !!ok, detail }); say((ok ? '  ok    ' : '  FAIL  ') + name + (detail ? '  |  ' + detail : '')); return !!ok; };
const run = (cmd, a, o = {}) => spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 28, ...o });
const j = f => JSON.parse(fs.readFileSync(f, 'utf8')), w = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 1)); return f; };
const clear = d => fs.rmSync(d, { recursive: true, force: true });
// other Blender processes: one at a time on the GPU. Linux and macOS branch untested.
const blenderRunning = () => process.platform === 'win32' ? /^blender\.exe\s/im.test(run('tasklist', ['/FI', 'IMAGENAME eq blender.exe', '/NH']).stdout || '') : run('pgrep', ['-x', 'blender']).status === 0 || run('pgrep', ['-x', 'Blender']).status === 0;
const sleep = s => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000);
const blender = (a, o) => run(M.blender, a, o);
// the last line of stdout as JSON, and the exit code
const variant = (...a) => { const r = run(M.python, [...PYO, VARIANT, ...a], { cwd: ENGINE }); let line = null; try { line = JSON.parse((r.stdout || '').trim().split('\n').pop()); } catch (e) { } return { code: r.status, line, lines: (r.stdout || '').trim().split('\n').filter(Boolean).length, err: r.stderr || '' }; };
const framesOf = d => fs.existsSync(d) ? fs.readdirSync(d).filter(f => /^f_\d+\.exr$/.test(f)) : [];

// ---- small tools that run inside Blender (its own image library reads every EXR): pixel comparison, file facts, the sheet
const TOOLS = `import sys, json, os
import numpy as np
import OpenImageIO as oiio
sys.path.insert(0, ${JSON.stringify(path.join(ENGINE, 'cycles'))})
import passes as PS
a = sys.argv[sys.argv.index('--') + 1:]; cmd = a[0]; out = a[1]
def rd(p): return PS.read(p, PS.layers(p), '', 3)
def facts(p):
    b = oiio.ImageBuf(p); s = b.spec(); return dict(size=[s.width, s.height], channels=list(s.channelnames), format=str(s.format), compression=str(s.getattribute('compression')))
if cmd == 'same':            # pairs of files: are they the same picture, pixel for pixel
    R = []
    for i in range(2, len(a) - 1, 2):
        A, B = rd(a[i]), rd(a[i + 1]); d = np.abs(A - B); R.append(dict(a=a[i], b=a[i + 1], max_abs=float(d.max()), differing=int((d > 0).any(-1).sum()), psnr_film=PS.psnr(PS.view(A), PS.view(B)), psnr_colour=PS.psnr(PS.view(A, False), PS.view(B, False)), fa=facts(a[i]), fb=facts(a[i + 1])))
    json.dump(R, open(out, 'w'), indent=1)
if cmd == 'layers':          # the passes of a multilayer file
    L = PS.layers(a[2]); json.dump(dict(layers=sorted(k for k in L if not k.startswith(chr(0))), size=list(L[chr(0) + 'size'])), open(out, 'w'))
if cmd == 'sheet':           # true render | variant | untinted | difference x8, the whole frame at half size and a crop at full size
    T, V, B = rd(a[2]), rd(a[3]), rd(a[4]); x0, y0, x1, y1 = [int(v) for v in a[5].split(',')]; mono = a[6] == 'film'
    pv = lambda x: PS.view(x, mono); d8 = np.clip(np.abs(pv(V).astype(np.int16) - pv(T).astype(np.int16)) * 8, 0, 255).astype(np.uint8)
    row1 = np.concatenate([pv(T)[::2, ::2], pv(V)[::2, ::2], pv(B)[::2, ::2], d8[::2, ::2]], 1); c = lambda x: x[y0:y1, x0:x1]
    row2 = np.concatenate([c(pv(T)), c(pv(V)), c(pv(B)), c(d8)], 1); wd = max(row1.shape[1], row2.shape[1])
    pad = lambda r: np.concatenate([r, np.zeros((r.shape[0], wd - r.shape[1], 3), np.uint8)], 1)
    S = np.ascontiguousarray(np.concatenate([pad(row1), pad(row2)], 0)); buf = oiio.ImageBuf(oiio.ImageSpec(S.shape[1], S.shape[0], 3, oiio.UINT8)); buf.set_pixels(oiio.ROI(0, S.shape[1], 0, S.shape[0]), S); buf.write(out)
`;
const tool = (...a) => { const r = blender(['-b', '--factory-startup', '--python-exit-code', '1', '-P', path.join(W, '_tools.py'), '--', ...a]); if (r.status !== 0) say((r.stdout || '').split('\n').slice(-12).join('\n')); return r.status === 0; };
// a second true render must not be the first again: the same trace with another seed (set when the render starts)
const SEED = `import bpy
from bpy.app.handlers import persistent
@persistent
def _seed(*a): bpy.context.scene.cycles.seed = 7
bpy.app.handlers.render_init.append(_seed)
`;
const LOOK = { name: 'copper', extends: 'ania', materials: { brass: { tint: [1.08, 0.84, 1.42] }, paper: { tint: [1.0, 0.785, 0.526] } }, lights: { lamp: { rgb: [1.0, 0.55, 0.25] } } };
const cyOf = d => path.join(W, d, EP, LANG, 'cy');

function exports_() {
  // the base export first; its marked textures are put into the look's folder before that export, so a texture that comes out
  // within antialiasing of the first is kept (export.cjs) and the two exports differ only in what the look changes
  const T = w(path.join(W, 'themes', 'copper.json'), LOOK);
  const ex = (dir, ...more) => { const r = run(process.execPath, [path.join(ENGINE, 'cycles', 'export.cjs'), EP, '--lang=' + LANG, '--shots=' + SHOT + ',' + HOLD, '--project=' + PJ, '--out=' + path.join(W, dir), ...more], { cwd: ENGINE }); let l = null; try { l = JSON.parse(r.stdout.trim().split('\n').pop()); } catch (e) { } return { code: r.status, l }; };
  const a = ex('base');
  if (!check('1 export: the scene under the default theme', a.code === 0 && a.l && a.l.tinted_meshes === 0 && a.l.coloured_lights === 0, a.l ? a.l.frames + ' frames of ' + a.l.shots + ' shots' : 'export failed')) return null;
  fs.mkdirSync(path.join(cyOf('look'), 'tex'), { recursive: true }); for (const f of fs.readdirSync(path.join(cyOf('base'), 'tex'))) fs.copyFileSync(path.join(cyOf('base'), 'tex', f), path.join(cyOf('look'), 'tex', f));
  const b = ex('look', '--theme=' + T);
  if (!check('1 export: the scene under the look (tier 2)', b.code === 0 && b.l && b.l.tinted_meshes > 0 && b.l.coloured_lights === 1, b.l ? b.l.tinted_meshes + ' tinted meshes, ' + b.l.coloured_lights + ' coloured light' : 'export failed')) return null;
  // --tex-from: the same second export into a FRESH folder, given the first export's folder instead of a copy of its textures
  clear(path.join(W, 'look2')); const c = ex('look2', '--theme=' + T, '--tex-from=' + cyOf('base')), texA = fs.readdirSync(path.join(cyOf('base'), 'tex'));
  const texSame = fs.existsSync(path.join(cyOf('look2'), 'tex')) && texA.every(f => fs.existsSync(path.join(cyOf('look2'), 'tex', f)) && fs.readFileSync(path.join(cyOf('look2'), 'tex', f)).equals(fs.readFileSync(path.join(cyOf('base'), 'tex', f))));
  check('1 export --tex-from: a second export into a fresh folder takes the first export\'s textures, byte for byte, and comes out as the export made beside a copy of them', c.code === 0 && c.l && c.l.textures === texA.length && c.l.textures_from === texA.length && c.l.textures_new === 0 && texSame
    && JSON.stringify(j(path.join(cyOf('look2'), 'shots', SHOT + '.json')).hash) === JSON.stringify(j(path.join(cyOf('look'), 'shots', SHOT + '.json')).hash), c.l ? c.l.textures_from + ' of ' + c.l.textures + ' textures from the first export, ' + c.l.textures_new + ' new' : 'export failed');
  const cx = run(process.execPath, [path.join(ENGINE, 'cycles', 'export.cjs'), EP, '--lang=' + LANG, '--shots=' + SHOT, '--project=' + PJ, '--out=' + path.join(W, 'look3'), '--tex-from=' + path.join(W, 'nothing')], { cwd: ENGINE });
  check('1 export --tex-from: a folder that holds no export is an error before anything is opened', cx.status === 1 && /--tex-from: no export at/.test(cx.stdout || '') && !fs.existsSync(path.join(W, 'look3')), (cx.stdout || '').trim().slice(0, 120));
  const ha = j(path.join(cyOf('base'), 'shots', SHOT + '.json')).hash, hb = j(path.join(cyOf('look'), 'shots', SHOT + '.json')).hash;
  check('1 export: every frame of the shot has another hash under the look', ha.every((h, i) => h !== hb[i]), ha.length + ' frames');
  return { theme: T, base: cyOf('base'), look: cyOf('look'), hashLook: hb, hashBase: ha };
}

// ================================================================== part 1: the rules, on the CPU
function rules(X) {
  const D = path.join(W, 'tiny'); clear(D); const tiny = ['--samples=4', '--scale=10', '--device=CPU'], K = 10, f = 'f_000' + K;
  const trace = (script, cy, out, shot, frames, ...more) => blender(['-b', '-P', script, '--', cy, out, shot, '--frames=' + frames, ...tiny, ...more]);
  // ---- render.py --passes
  let r = trace(RENDER, X.base, path.join(D, 'plates'), SHOT, K + ':' + K, '--passes'); const sd = path.join(D, 'plates', SHOT + '_10');
  const have = n => fs.existsSync(path.join(sd, n));
  if (!check('1 passes: the plate, its stamp, the passes file and the record are written', r.status === 0 && have(f + '.exr') && have(f + '.h') && have(f + '.passes.exr') && have('passes.json'), r.status === 0 ? '' : (r.stdout || '').split('\n').slice(-6).join(' / '))) return;
  const q0 = fs.existsSync(path.join(sd, f + '.q')) ? j(path.join(sd, f + '.q')) : {};
  check('1 stamp: render.py writes the frame\'s quality stamp (tier, samples, noise, scale; the farm\'s format) before its .h', q0.tier === 'custom' && q0.samples === 4 && q0.noise === 0.02 && q0.scale === 10 && q0.device === 'CPU' && q0.provider === 'local'
    && q0.passes === true && typeof q0.blender === 'string' && fs.statSync(path.join(sd, f + '.q')).mtimeMs <= fs.statSync(path.join(sd, f + '.h')).mtimeMs, JSON.stringify(q0).slice(0, 200));
  const R = j(path.join(sd, 'passes.json')); tool('layers', path.join(D, 'layers.json'), path.join(sd, f + '.passes.exr')); const L = fs.existsSync(path.join(D, 'layers.json')) ? j(path.join(D, 'layers.json')).layers : [];
  const want = [R.albedo, R.normal, R.marks, R.emitters.layer, ...R.lights.map(l => l.layer), ...Object.values(R.families).map(x => x.layer)], gone = want.filter(x => !L.includes(x));
  check('1 passes: the file holds every pass the record names', L.length && !gone.length, gone.length ? 'missing ' + gone.join(' ') : R.lights.length + ' lights, the emitters, ' + Object.keys(R.families).length + ' material masks, marks, albedo and normal');
  check('1 passes: the record knows the lights, their colours, the tints and the marked families', R.lights.map(l => l.id).join() === 'lamp,key,window,tone,sheen' && R.lights.every(l => l.rgb.join() === '1,1,1') && R.families.brass.tints.length === 1 && R.families.brass.marked > 0 && R.families.paper.marked > 0 && R.frames[K] && R.frames[K].hash === X.hashBase[K], 'frame ' + K + ' hash ' + (R.frames[K] || {}).hash);
  const sig = run(M.python, [...PYO, '-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); import passes; print(json.dumps([passes.set_signature(sys.argv[2]), passes.slots_signature(sys.argv[2], sys.argv[3], int(sys.argv[4])), passes.slots_signature(sys.argv[5], sys.argv[3], int(sys.argv[4]))]))', path.join(ENGINE, 'cycles'), X.base, SHOT, String(K), X.look]);
  let S = null; try { S = JSON.parse(sig.stdout); } catch (e) { }
  check('1 passes: render.py and passes.py compute one signature of the set and of the frame', S && JSON.stringify(S[0]) === JSON.stringify(R.set) && S[1] === R.frames[K].slots && S[2] === S[1], S ? 'the look\'s export has the same frame signature' : (sig.stderr || '').slice(-200));
  // ---- the plate is the plate: with passes, without, and with render.py as it was before
  trace(RENDER, X.base, path.join(D, 'plain'), SHOT, K + ':' + K);
  const before = path.join(W, 'before', 'render.py'), pairs = [path.join(sd, f + '.exr'), path.join(D, 'plain', SHOT + '_10', f + '.exr')];
  if (fs.existsSync(before)) { trace(before, X.base, path.join(D, 'before'), SHOT, K + ':' + K); pairs.push(path.join(D, 'plain', SHOT + '_10', f + '.exr'), path.join(D, 'before', SHOT + '_10', f + '.exr')); }
  tool('same', path.join(D, 'same.json'), ...pairs); const same = fs.existsSync(path.join(D, 'same.json')) ? j(path.join(D, 'same.json')) : [];
  check('1 passes: the plate traced with passes is pixel for pixel the plate traced without (CPU)', same[0] && same[0].max_abs === 0, same[0] ? 'largest difference ' + same[0].max_abs : 'not compared');
  if (fs.existsSync(before)) check('1 before and after: render.py without --passes gives pixel for pixel the frame of render.py before the change (CPU)', same[1] && same[1].max_abs === 0, same[1] ? 'largest difference ' + same[1].max_abs : 'not compared');
  else { say('  skip  1 before and after: no copy of render.py from before the change in ' + before); figures.before_after = 'skipped: no copy of the old render.py'; }
  check('1 passes: a frame without its passes is not there', (() => { fs.rmSync(path.join(sd, f + '.passes.exr')); const q = trace(RENDER, X.base, path.join(D, 'plates'), SHOT, K + ':' + K, '--passes'); return /rendered 1,/.test(q.stdout || '') && have(f + '.passes.exr'); })(), 'traced again when the passes file was gone');
  // ---- a hold: two frames of one picture, the second copied with its passes
  const hh = j(path.join(X.base, 'shots', HOLD + '.json')).hash; let h0 = -1; for (let i = 0; i < hh.length - 1 && h0 < 0; i++) if (hh[i] === hh[i + 1]) h0 = i;
  r = trace(RENDER, X.base, path.join(D, 'plates'), HOLD, h0 + ':' + (h0 + 1), '--passes'); const hd = path.join(D, 'plates', HOLD + '_10'), hf = k => path.join(hd, 'f_' + String(k).padStart(5, '0'));
  check('1 passes: a hold is copied with its passes', h0 >= 0 && /rendered 1, copied from an identical frame 1/.test(r.stdout || '') && fs.existsSync(hf(h0 + 1) + '.passes.exr') && Object.keys(j(path.join(hd, 'passes.json')).frames).length === 2, 'frames ' + h0 + ' and ' + (h0 + 1) + ' of ' + HOLD);

  const txt = p => fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  check('1 stamp: a hold that is copied takes the stamp of the frame it is a copy of', !!txt(hf(h0) + '.q') && txt(hf(h0 + 1) + '.q') === txt(hf(h0) + '.q') && JSON.parse(txt(hf(h0) + '.q')).samples === 4);
  // the same hold again, its first frame as a plate traced before stamps existed (no .q), the second to be copied anew over a stale stamp
  fs.rmSync(hf(h0) + '.q'); fs.rmSync(hf(h0 + 1) + '.h');
  r = trace(RENDER, X.base, path.join(D, 'plates'), HOLD, h0 + ':' + (h0 + 1), '--passes');
  check('1 stamp: a hold copied from a frame that has no stamp has none either (a stale one is removed): its quality is not invented', /rendered 0, copied from an identical frame 1, already there 1/.test(r.stdout || '') && fs.existsSync(hf(h0 + 1) + '.h') && !fs.existsSync(hf(h0 + 1) + '.q'),
    (r.stdout || '').split('\n').filter(l => /^rendered/.test(l)).join(' '));
  // ---- second integration, item 2: the passes of a picture that is replaced go with it (they were traced at the earlier picture's tier)
  { const sdir = path.join(D, 'stale'), st = path.join(sdir, SHOT + '_10'); trace(RENDER, X.base, sdir, SHOT, K + ':' + K, '--passes');
    const had = fs.existsSync(path.join(st, f + '.passes.exr')) && fs.existsSync(path.join(st, f + '.q')) && j(path.join(st, f + '.q')).passes === true;
    fs.writeFileSync(path.join(st, f + '.h'), 'old: the shot has changed'); const rr = trace(RENDER, X.base, sdir, SHOT, K + ':' + K, '--tier=A');
    check('2 stale passes: a frame traced again without --passes (here at another tier) leaves no passes file of the picture it replaced, and its stamp does not say passes', had && /rendered 1,/.test(rr.stdout || '') && fs.existsSync(path.join(st, f + '.exr')) && !fs.existsSync(path.join(st, f + '.passes.exr')) && j(path.join(st, f + '.q')).passes === undefined && j(path.join(st, f + '.q')).tier === 'A', 'passes before: ' + had + '; after: ' + fs.existsSync(path.join(st, f + '.passes.exr')));
    const hp = trace(RENDER, X.base, sdir, HOLD, h0 + ':' + (h0 + 1), '--passes'), hs = path.join(sdir, HOLD + '_10'), hq = k => path.join(hs, 'f_' + String(k).padStart(5, '0'));
    fs.writeFileSync(hq(h0 + 1) + '.passes.exr', 'x'.repeat(30000)); fs.rmSync(hq(h0 + 1) + '.h'); const hr = trace(RENDER, X.base, sdir, HOLD, h0 + ':' + (h0 + 1));
    check('2 stale passes: a hold copied over a frame takes that frame\'s old passes away (no --passes: none are copied), and the picture is the twin\'s', /rendered 0, copied from an identical frame 1/.test(hr.stdout || '') && !fs.existsSync(hq(h0 + 1) + '.passes.exr') && fs.readFileSync(hq(h0) + '.exr').equals(fs.readFileSync(hq(h0 + 1) + '.exr')), (hr.stdout || '').split('\n').filter(l => /^rendered/.test(l)).join(' ')); }
  // ---- second integration, item 1: --times is the film's seconds, through the film's breaths, to the world's frame numbers
  { const sh = j(path.join(X.base, 'shots', SHOT + '.json')), wf = sh.f0 + K, hold = sh.f0 + 2, ck = w(path.join(D, 'clock', 'facts.json'), { holds: [{ h: hold, P: 30, F0: hold, id: SHOT, end: false, after: 'x' }] }), out = path.join(D, 'times');
    // film frame hold + 30 + 5 is world frame hold + 5; film frame hold + 10 is inside the breath, which holds world frame hold
    const t1 = ((wf + 30) / 30).toFixed(4), t2 = ((hold + 10) / 30).toFixed(4);
    const r1 = blender(['-b', '-P', RENDER, '--', X.base, out, SHOT, '--times=' + t1 + ',' + t2, '--clock=' + ck, ...tiny]), sd2 = path.join(out, SHOT + '_10'), fk = k => path.join(sd2, 'f_' + String(k).padStart(5, '0') + '.exr');
    check('1 --times: film seconds go through the film\'s breaths (--clock): the second after a breath of 30 frames is the world frame 30 earlier, a second inside the breath is the held frame, and those plates, no others, are traced', r1.status === 0 && fs.existsSync(fk(K)) && fs.existsSync(fk(2)) && fs.readdirSync(sd2).filter(n => /\.exr$/.test(n)).length === 2 && /--times: film clock from facts/.test(r1.stdout || '') && new RegExp('world frame ' + wf + '\\b').test(r1.stdout || ''), (r1.stdout || '').split('\n').filter(l => /--times|rendered/.test(l)).join(' | ').slice(0, 300));
    const none = blender(['-b', '-P', RENDER, '--', X.base, path.join(D, 'times_none'), SHOT, '--times=' + t1, ...tiny]), nd = path.join(D, 'times_none', SHOT + '_10');
    check('1 --times: without any clock it says so, and takes the film\'s seconds as the world\'s (right for a film without breaths; the old behaviour)', none.status === 0 && /--times: no time\.json found/.test(none.stdout || '') && fs.existsSync(path.join(nd, 'f_' + String(Math.round(+t1 * 30) - sh.f0).padStart(5, '0') + '.exr')), (none.stdout || '').split('\n').filter(l => /--times/.test(l)).join(' | ').slice(0, 300));
    const off = blender(['-b', '-P', RENDER, '--', X.base, path.join(D, 'times_off'), SHOT, '--times=0', '--clock=' + ck, ...tiny]);
    check('1 --times: a second no shot of the export holds traces nothing and says so', off.status === 0 && /no shot of the export holds world frame/.test(off.stdout || '') && /rendered 0,/.test(off.stdout || ''), (off.stdout || '').split('\n').filter(l => /--times|rendered/.test(l)).join(' | ').slice(0, 300)); }
  r = trace(RENDER, X.base, path.join(D, 'tier', '_tier_A'), SHOT, K + ':' + K, '--tier=A', '--plain-folders'); const td = path.join(D, 'tier', '_tier_A'), tq = fs.existsSync(path.join(td, SHOT, f + '.q')) ? j(path.join(td, SHOT, f + '.q')) : {};
  check('1 stamp: --tier names the tier in the stamp, and --plain-folders keeps the shot\'s plain folder at a reduced size (the farm\'s place for such frames)', fs.existsSync(path.join(td, SHOT, f + '.exr')) && !fs.existsSync(path.join(td, SHOT + '_10'))
    && tq.tier === 'A' && tq.scale === 10 && tq.passes === undefined, JSON.stringify(tq).slice(0, 160));
  // ---- variant.py: wrong command lines and broken themes (exit 1, one line)
  const TH = (name, v) => w(path.join(W, 'themes', name + '.json'), { name, extends: 'ania', ...v }), P = path.join(D, 'plates'), O = n => path.join(D, 'v_' + n);
  const err = (name, a, re) => { const v = variant(...a); check('1 error: ' + name, v.code === 1 && v.line && v.line.error && re.test(v.line.error) && v.lines === 1, v.line ? String(v.line.error || JSON.stringify(v.line)).slice(0, 110) : 'no line; ' + v.err.slice(-200)); };
  err('no theme given', [P, O('e1')], /no --theme/);
  err('an option it does not know', [P, O('e2'), '--theme=' + X.theme, '--alow-marks'], /unknown option --alow-marks/);
  err('an option without its value', [P, O('e3'), '--theme'], /needs a value/);
  err('a theme that is not there', [P, O('e4'), '--theme=' + path.join(W, 'themes', 'nothing.json')], /no theme/);
  err('plates without passes', [path.join(D, 'plain'), O('e5'), '--theme=' + X.theme], /no passes/);
  err('a tint that is not three numbers', [P, O('e6'), '--theme=' + TH('badtint', { materials: { brass: { tint: '#ff0000' } } })], /three numbers/);
  err('a material the library does not have', [P, O('e7'), '--theme=' + TH('badname', { materials: { gold: { tint: [1, .8, .2] } } })], /unknown material "gold"/);
  err('an export that is not there', [P, O('e8'), '--theme=' + X.theme, '--cy=' + path.join(D, 'nothing')], /no export/);
  // ---- refusals (exit 2, one line that says why, nothing written)
  const refuse = (name, a, re, out) => { const v = variant(...a); const wrote = out && framesOf(path.join(out, SHOT + '_10')).length; check('1 refused: ' + name, v.code === 2 && v.line && v.line.refused && re.test(v.line.refused) && v.lines === 1 && !wrote, v.line ? String(v.line.refused || JSON.stringify(v.line)).slice(0, 130) : 'no line; ' + v.err.slice(-200)); };
  const one = ['--shots=' + SHOT + '_10'];
  refuse('a theme that changes a roughness', [P, O('r1'), ...one, '--allow-marks', '--theme=' + TH('rough', { materials: { brass: { tint: [1.08, .84, 1.42], rough: 0.1 } } })], /roughness of brass/, O('r1'));
  refuse('a tinted glass', [P, O('r2'), ...one, '--allow-marks', '--theme=' + TH('glass', { materials: { glass: { tint: [.8, 1, .9] } } })], /tints glass/, O('r2'));
  refuse('a tinted floor', [P, O('r3'), ...one, '--allow-marks', '--theme=' + TH('floor', { materials: { floor: { tint: [.9, .8, .7] } } })], /tints floor/, O('r3'));
  refuse('a light key that is not its colour (a light that moves)', [P, O('r4'), ...one, '--theme=' + TH('moved', { lights: { lamp: { rgb: [1, .6, .3], at: [0, 2, 0] } } })], /lights\.lamp\.at/, O('r4'));
  refuse('a material key that is not its tint (a texture)', [P, O('r5'), ...one, '--theme=' + TH('retex', { materials: { paper: { tint: [1, .8, .5], tex: 'kraft.png' } } })], /materials\.paper\.tex/, O('r5'));
  refuse('plates of another base theme than the one named', [P, O('r6'), ...one, '--allow-marks', '--theme=' + X.theme, '--base=' + TH('otherbase', { materials: { brass: { tint: [.9, .9, .9] } } })], /were not traced with the theme otherbase/, O('r6'));
  refuse('the out folder is the plates folder', [P, P, ...one, '--theme=' + X.theme], /must not share a folder/);
  refuse('marks in view inside a tinted material', [P, O('r7'), ...one, '--theme=' + X.theme], /inked or cut marks.*--allow-marks/, O('r7'));
  refuse('a theme that uncolours a light the plates\' theme coloured', [P, O('r8'), ...one, '--theme=' + TH('plain', {}), '--base=' + TH('whitelamp', { lights: { lamp: { rgb: [1, 1, 1] } } })], /leaves light lamp to the set's own colour/, O('r8'));
  // with --cy: an export that differs in more than tints and light colours. One doctored copy at a time.
  const bad = path.join(D, 'cy_bad'), fresh = () => { clear(bad); fs.mkdirSync(path.join(bad, 'shots'), { recursive: true }); fs.cpSync(path.join(X.look, 'tex'), path.join(bad, 'tex'), { recursive: true }); for (const e of ['.json', '.bin']) fs.copyFileSync(path.join(X.look, 'shots', SHOT + e), path.join(bad, 'shots', SHOT + e)); };
  const SJ = j(path.join(X.look, 'set.json')), setWith = fn => { const s = JSON.parse(JSON.stringify(SJ)); fn(s); fs.writeFileSync(path.join(bad, 'set.json'), JSON.stringify(s)); };
  const nL = SJ.lights.length, slotsWith = fn => { const b = fs.readFileSync(path.join(X.look, 'shots', SHOT + '.bin')), n = j(path.join(X.look, 'shots', SHOT + '.json')).slots; fn(new Float32Array(b.buffer, b.byteOffset + K * n * 80, n * 20)); fs.writeFileSync(path.join(bad, 'shots', SHOT + '.bin'), b); };
  const cyCase = (name, re, doctor) => { fresh(); setWith(() => { }); doctor(); refuse('with --cy, ' + name, [P, O('c'), ...one, '--allow-marks', '--theme=' + X.theme, '--cy=' + bad], re, O('c')); };
  cyCase('a light that moved in the frame', /camera, a light or a mesh is not where/, () => slotsWith(A => { A[20 + 12] += 0.25; }));
  cyCase('a mesh in view that moved', /camera, a light or a mesh is not where/, () => slotsWith(A => { for (let k = 0; ; k++) { const o = (1 + nL + k) * 20; if (A[o + 16] > .5) { A[o + 13] += 0.05; break; } } }));
  cyCase('a changed geometry', /geometry of the set/, () => setWith(s => { const g = s.geoms[0]; g.pos = (g.pos[0] === 'A' ? 'B' : 'A') + g.pos.slice(1); }));
  cyCase('a changed marked texture', /a marked texture/, () => { const t = fs.readdirSync(path.join(bad, 'tex')).filter(x => SJ.defs.some(d => d.mat.tex + '.png' === x))[0]; fs.appendFileSync(path.join(bad, 'tex', t), Buffer.from([0])); });
  cyCase('a mesh that took another material', /a mesh or its material/, () => setWith(s => { s.defs.find(d => d.mat.m === 'brushed').mat.m = 'black'; }));
  cyCase('a light of another size', /a light \(other than its colour\)/, () => setWith(s => { s.lights[0].radius = 0.2; }));
  cyCase('a roughness shift in the export', /a mesh or its material|roughness/, () => setWith(s => { for (const d of s.defs) if (d.mat.m === 'brass') d.mat.rshift = 0.1; }));
  cyCase('an export of another look than the theme named', /was not made with the theme copper/, () => setWith(s => { for (const d of s.defs) if (d.mat.m === 'brass') d.mat.tint = [1.2, .7, .7]; }));
  // a HIDDEN mesh slot may hold anything (two exports of one film differ there): not a reason to refuse
  fresh(); setWith(() => { }); slotsWith(A => { for (let k = 0; ; k++) { const o = (1 + nL + k) * 20; if (A[o + 16] <= .002) { A[o + 12] += 3; A[o + 5] = 0.5; break; } } });
  let v = variant(P, O('hidden'), ...one, '--allow-marks', '--theme=' + X.theme, '--cy=' + bad);
  check('1 let through: with --cy, a difference in a hidden mesh slot', v.code === 0 && v.line && v.line.frames === 1, v.line ? JSON.stringify(v.line).slice(0, 120) : v.err.slice(-200));
  clear(bad);
  // ---- what goes through
  v = variant(P, O('page'), ...one, '--theme=taller');
  check('1 a theme of the page tier alone changes nothing that is traced, and says so', v.code === 0 && v.line && v.line.unchanged === true && !fs.existsSync(O('page')), v.line ? v.line.note : v.err.slice(-200));
  v = variant(P, O('floor'), ...one, '--allow-unproven', '--theme=' + path.join(W, 'themes', 'floor.json'));
  check('1 --allow-unproven lets a tinted floor through and the line names it as unmeasured', v.code === 0 && v.line && v.line.frames === 1 && (v.line.unmeasured || []).includes('floor'), v.line ? JSON.stringify(v.line.unmeasured) : v.err.slice(-200));
  v = variant(P, O('good'), '--allow-marks', '--theme=' + X.theme, '--cy=' + X.look); const g = path.join(O('good'), SHOT + '_10', f), gq = fs.existsSync(g + '.q') ? j(g + '.q') : {};
  check('1 good: both shots made, one line, the hold copied', v.code === 0 && v.lines === 1 && v.line && v.line.frames === 2 && v.line.copied === 1 && v.line.for_the_page === true && v.line.marks_in_view.paper, v.line ? JSON.stringify(v.line).slice(0, 200) : v.err.slice(-300));
  check('1 good: the .h is the frame\'s hash in the look\'s export, written after the .q that names the variant', fs.existsSync(g + '.h') && fs.readFileSync(g + '.h', 'utf8') === X.hashLook[K] && gq.tier === 'variant' && gq.variant && gq.variant.theme === 'copper' && gq.variant.base === 'ania' && gq.variant.made_from === X.hashBase[K] && gq.variant.materials.brass.length === 3 && gq.variant.lights.lamp.length === 3, JSON.stringify(gq.variant || {}).slice(0, 150));
  tool('same', path.join(D, 'fmt.json'), g + '.exr', path.join(sd, f + '.exr')); const fm = fs.existsSync(path.join(D, 'fmt.json')) ? j(path.join(D, 'fmt.json'))[0] : null;
  check('1 good: the variant is a plate of the plates\' own format, and another picture', fm && JSON.stringify(fm.fa) === JSON.stringify(fm.fb) && fm.max_abs > 0.01, fm ? JSON.stringify(fm.fa) : 'not read');
  v = variant(P, O('good'), '--allow-marks', '--theme=' + X.theme, '--cy=' + X.look);
  check('1 good: a second run makes nothing again', v.code === 0 && v.line && v.line.frames === 0 && v.line.copied === 0 && v.line.skipped === 3, v.line ? 'skipped ' + v.line.skipped : '');
  v = variant(P, O('good'), '--allow-marks', '--force', '--shots=' + SHOT, '--frames=' + K + ':' + K, '--theme=' + X.theme, '--cy=' + X.look);
  check('1 good: --force makes it again; --shots and --frames choose', v.code === 0 && v.line && v.line.frames === 1 && v.line.shots === 1, v.line ? 'made ' + v.line.frames : '');
  v = variant(P, O('look'), ...one, '--allow-marks', '--theme=' + X.theme); const lh = path.join(O('look'), SHOT + '_10', f + '.h');
  check('1 without --cy the stamp is no export\'s hash', v.code === 0 && v.line && v.line.for_the_page === false && fs.existsSync(lh) && /^variant:/.test(fs.readFileSync(lh, 'utf8')), fs.existsSync(lh) ? fs.readFileSync(lh, 'utf8') : '');
  // ---- --plan: decided before Blender, nothing written
  v = variant(P, O('plan'), ...one, '--theme=' + X.theme, '--cy=' + X.look, '--plan');
  check('1 --plan: what a variant would do, without Blender and without writing', v.code === 0 && v.lines === 1 && v.line && v.line.plan === true && v.line.frames === 1 && v.line.missing > 0 && v.line.lights.lamp && v.line.materials.brass && v.line.marked.includes('paper')
    && !fs.existsSync(O('plan')), v.line ? JSON.stringify(v.line).slice(0, 200) : v.err.slice(-200));
  v = variant(P, O('plan'), ...one, '--plan', '--allow-marks', '--theme=' + path.join(W, 'themes', 'rough.json'));
  check('1 --plan: a look a variant cannot make is refused by the plan already', v.code === 2 && v.line && /roughness of brass/.test(v.line.refused || '') && !fs.existsSync(O('plan')));
  driver(X, D, K, f);
}

// ================================================================== the driver's trace stage on these plates
// tools/pipeline.cjs is given a film it did not build: the stage is called as the driver calls it, with the film's state
// kept in an object here, and a job it answers with is not started by the driver but run here when the case needs its
// frames. The plates are the tenth-size CPU plates of part 1 in plain shot folders; they carry the stamp of their own
// small quality, so the calls that see them say --mix (the rule of one quality is proved in proof/driver.cjs).
function driver(X, D, K, f) {
  const pipeline = require('../tools/pipeline.cjs'), project = require('../tools/lib.cjs').project;
  const DP = path.join(D, 'driver'), rel = p => path.relative(W, p).split(path.sep).join('/');
  const traced = name => { const d = path.join(DP, name); fs.mkdirSync(d, { recursive: true }); for (const sh of [SHOT, HOLD]) fs.cpSync(path.join(D, 'plates', sh + '_10'), path.join(d, sh), { recursive: true }); return d; };
  const pj = (name, work, plates, theme) => w(path.join(W, 'driver_' + name + '.project.json'), { ...j(PJ), _: 'Written by proof/variant.cjs for the driver\'s trace stage.', root: path.relative(W, path.resolve(H, j(PJ).root)).split(path.sep).join('/'),
    work, plates: rel(plates), standard: path.resolve(H, j(PJ).standard), scripts: undefined, ...(theme ? { theme } : {}) });
  const film = (file, S, o = {}) => { const Pp = project({ project: file }); S.stages = { ...(S.stages || {}), build: { out: { project: file, page: 'p', episodes: 'episodes' } } }; S.options = S.options || {};
    return { verb: 'next', P: Pp, ep: EP, lang: LANG, W: Pp.out(EP, LANG), opt: o.opt || {}, cfg: o.cfg || {}, M, ran: [], save() {}, log() {}, S }; };
  const start = c => { try { return { ...pipeline.stage.trace.start(c, null, 'in', null) }; } catch (e) { return e.refused ? { refused: e.message } : { error: String(e.stack || e) }; } };
  const cmdOf = r => ((r.job || {}).cmd || []), isTrace = r => cmdOf(r).some(x => /render\.py$/.test(x)), isVariant = r => cmdOf(r).some(x => /variant\.py$/.test(x));
  const marks = { args: { variant: ['--allow-marks'] } };      // the look tints inked paper: looked at in part 2, accepted here
  // ---- the film was traced under the default theme, with passes
  const plates = traced('plates'), pBase = pj('base', 'base', plates), pLook = pj('look', 'look', plates, rel(X.theme)), S = { trace: null };
  pipeline.noteTraced(film(pBase, S));
  check('3 driver: what the plates were traced under is on record, as a theme file', S.traced && S.traced.theme === 'ania' && fs.existsSync(S.traced.file) && j(S.traced.file).materials.brass.tint.join() === '1,1,1', S.traced ? S.traced.file : '');
  // ---- the theme changes in its trace tier: the variant is offered, nothing is moved, nothing is traced
  let r = start(film(pLook, S));
  check('3 driver: a theme changed in its trace tier over plates with passes: the stage offers the variant instead of a trace', (r.needs || {}).what === 'variant' && r.needs.frames === 3 && r.needs.missing > 0 && !!r.needs.lights.lamp && !!r.needs.materials.brass
    && !!r.needs.materials.paper && /--variant=go/.test(r.needs.then) && /--variant=trace/.test(r.needs.or) && !isTrace(r) && fs.existsSync(path.join(plates, SHOT, 'passes.json')) && !fs.existsSync(plates + '.traced'), JSON.stringify(r.needs || r).slice(0, 260));
  check('3 driver: the offer says what a variant can do and what is left to trace', /3 of \d+ frames can be recoloured/.test((r.needs || {}).why || '') && /have no passes and are traced after it/.test((r.needs || {}).why || ''), ((r.needs || {}).why || '').slice(0, 200));
  // ---- plates without passes: no offer, a trace
  const bare = path.join(DP, 'bare'); fs.cpSync(plates, bare, { recursive: true }); for (const sh of [SHOT, HOLD]) fs.rmSync(path.join(bare, sh, 'passes.json'));
  r = start(film(pj('bare', 'look', bare, rel(X.theme)), { trace: null, traced: S.traced }));
  check('3 driver: the same change over plates WITHOUT passes is a trace, as always', isTrace(r) && !r.needs, JSON.stringify(r.needs || r.refused || r.error || 'trace').slice(0, 120));
  // ---- where variant.py refuses, the driver refuses with its reason: an export whose geometry changed with the theme
  const badWork = path.join(W, 'driver_bad'), badCy = path.join(badWork, EP, LANG, 'cy'); clear(badWork); fs.cpSync(X.look, badCy, { recursive: true });
  const SJ = j(path.join(badCy, 'set.json')); SJ.geoms[0].pos = (SJ.geoms[0].pos[0] === 'A' ? 'B' : 'A') + SJ.geoms[0].pos.slice(1); fs.writeFileSync(path.join(badCy, 'set.json'), JSON.stringify(SJ));
  const pBad = pj('bad', 'driver_bad', plates, rel(X.theme)), S2 = { trace: null, traced: S.traced };
  r = start(film(pBad, S2));
  check('3 driver: where variant.py would refuse, the driver refuses with its reason and the way to trace', !!r.refused && /geometry of the set.*needs a trace/.test(r.refused) && /--variant=trace/.test(r.refused) && !!S2.variant_refused && !fs.existsSync(plates + '.traced'), (r.refused || r.error || JSON.stringify(r)).slice(0, 200));
  r = start(film(pBad, S2, { opt: { variant: 'go' } }));
  check('3 driver: --variant=go does not get past that refusal', !!r.refused && /geometry of the set/.test(r.refused) && !fs.existsSync(plates + '.traced'));
  r = start(film(pBad, S2, { opt: { variant: 'trace' } }));
  check('3 driver: --variant=trace traces the look instead', isTrace(r) && !r.refused && S2.variant_decided && S2.variant_decided.how === 'trace', JSON.stringify(r.refused || r.error || 'trace').slice(0, 120));
  r = start(film(pBad, S2));
  check('3 driver: and that choice holds for this look: a plain next goes on tracing, the variant is not offered again', isTrace(r) && !r.needs && !r.refused);
  // ---- a plates folder that is a link is never moved
  const real = traced('real'), link = path.join(DP, 'linked'); let linked = false;
  try { fs.symlinkSync(real, link, 'junction'); linked = true; } catch (e) { say('  skip  3 driver: a plates folder that is a link (no link could be made here: ' + String(e.message).slice(0, 80) + ')'); }
  if (linked) {
    try {
      r = start(film(pj('link', 'look', link, rel(X.theme)), { trace: null, traced: S.traced }, { opt: { variant: 'go' }, cfg: marks }));
      check('3 driver: a plates folder that is a link is not moved: refused, with the command to run by hand', !!r.refused && /is a link.*does not move plates through a link.*variant\.py/.test(r.refused) && fs.existsSync(path.join(real, SHOT, 'passes.json')) && fs.lstatSync(link).isSymbolicLink()
        && !fs.existsSync(link + '.traced'), (r.refused || r.error || JSON.stringify(r)).slice(0, 160));
    } finally { try { fs.rmdirSync(link); } catch (e) { try { fs.unlinkSync(link); } catch (e2) { } } }
  }
  // ---- the variant is made: the traced plates move aside once, variant.py is the job, its frames are the film's plates
  r = start(film(pLook, S, { opt: { variant: 'go' }, cfg: marks }));
  const aside = plates + '.traced', vcmd = cmdOf(r), at = vcmd.indexOf('--');
  check('3 driver: --variant=go moves the traced plates aside (a rename, on record) and answers with cycles/variant.py as a job under the trace lock', isVariant(r) && fs.existsSync(path.join(aside, SHOT, 'passes.json')) && S.variant && S.variant.base.dir === aside
    && S.variant.base.theme.theme === 'ania' && !S.variant.moving && vcmd.includes('--name=trace') && vcmd.includes(aside) && vcmd.includes(plates) && vcmd.includes('--allow-marks') && vcmd.includes('--cy=' + X.look) && !vcmd.includes('--plan')
    && fs.readdirSync(plates).length === 0, (r.refused || r.error || vcmd.slice(at + 1).map(x => path.basename(x)).join(' ')).slice(0, 220));
  if (isVariant(r)) {
    const out = run(vcmd[at + 1], vcmd.slice(at + 2), { cwd: ENGINE }); let line = null; try { line = JSON.parse((out.stdout || '').trim().split('\n').pop()); } catch (e) { }
    const g = path.join(plates, SHOT, f), gq = fs.existsSync(g + '.q') ? j(g + '.q') : {};
    check('3 driver: the job the driver named makes the look\'s plates in the film\'s plates folder (the hash of the look\'s export, the stamp of a variant)', out.status === 0 && line && line.ok && line.frames === 2 && line.copied === 1
      && fs.readFileSync(g + '.h', 'utf8') === X.hashLook[K] && gq.tier === 'variant' && gq.variant.base === 'ania', line ? JSON.stringify(line).slice(0, 160) : (out.stderr || '').slice(-300));
    const jd = path.join(DP, 'job'); fs.mkdirSync(jd, { recursive: true }); fs.writeFileSync(path.join(jd, 'log.txt'), out.stdout || '');
    let fin; try { fin = pipeline.stage.trace.finish(film(pLook, S, { opt: { mix: true }, cfg: marks }), { ...r.mark, inputs: 'in', job: { dir: jd } }); } catch (e) { fin = { error: String(e.stack || e) }; }
    check('3 driver: when the job ends, the look is on record and what the variant could not make (frames traced without passes) is traced, without --passes', isTrace(fin) && !cmdOf(fin).includes('--passes') && S.variant.now && S.variant.now.theme === 'copper'
      && cmdOf(fin).includes(plates), (fin.error || fin.note || 'trace').slice(0, 200));
    r = start(film(pLook, S, { opt: { mix: true }, cfg: { ...marks, passes: true } }));
    check('3 driver: asked again, the variant is not offered twice: the rest is traced, and beside a look\'s plates nothing is traced with passes', isTrace(r) && !r.needs && !cmdOf(r).includes('--passes'), JSON.stringify(r.needs || r.refused || r.error || 'trace').slice(0, 160));
    // a variant that refuses while it runs (marks in view: only the pictures show them)
    const S3 = { trace: null, stages: { trace: { state: 'running' } } }, jd3 = path.join(DP, 'job_marks'); fs.mkdirSync(jd3, { recursive: true });
    fs.writeFileSync(path.join(jd3, 'log.txt'), 'VARIANT REFUSED\n' + JSON.stringify({ refused: 'inked or cut marks are in view inside a tinted material: paper in 1 of 1 frames (a line made up by proof/variant.cjs in the shape of variant.py\'s own)' }) + '\n');
    const c3 = film(pLook, S3); let ex3 = null; try { pipeline.stage.trace.explain(c3, { kind: 'variant', key: 'k3', job: { dir: jd3 } }, { state: 'failed', last: '' }); } catch (e) { ex3 = e; }
    check('3 driver: a variant that refuses while it runs: the driver refuses with its reason, the stage is to do again, and the line gives the two ways on', ex3 && ex3.refused && /inked or cut marks/.test(ex3.message) && /--variant=trace/.test(ex3.message)
      && /--allow-marks/.test(ex3.message) && S3.stages.trace.state === 'todo' && S3.variant_refused.for === 'k3', ex3 ? ex3.message.slice(0, 200) : 'no refusal');
    // ---- the theme goes back to the one the plates were traced under: the traced plates are put back
    r = start(film(pBase, S, { opt: { mix: true } }));
    check('3 driver: the theme is the traced one again: the stage offers to put the traced plates back', (r.needs || {}).what === 'variant' && /put back/.test(r.needs.why) && fs.existsSync(aside), JSON.stringify(r.needs || r.refused || r.error).slice(0, 200));
    r = start(film(pBase, S, { opt: { variant: 'go', mix: true } }));
    const kept = fs.readdirSync(DP).filter(n => /^plates\.look_/.test(n));
    check('3 driver: --variant=go puts them back (the look\'s plates are kept beside), and the film is counted again from its traced plates', !S.variant && fs.existsSync(path.join(plates, SHOT, 'passes.json')) && !fs.existsSync(aside) && kept.length === 1
      && fs.existsSync(path.join(DP, kept[0], SHOT, f + '.q')) && isTrace(r) && /\d+ of \d+ plates to trace/.test(r.note || ''), (r.refused || r.error || r.note || '').slice(0, 200));
  }
}

// ================================================================== part 2: six frames on the GPU
function gpu(X) {
  const D = path.join(W, 'gpu'), device = opt.device || 'OPTIX', fr = '--frames=' + FRAMES[0] + ':' + FRAMES[FRAMES.length - 1], st = '--step=' + (FRAMES[1] - FRAMES[0]);
  const waitFor = +(opt.wait || 900); let waited = 0; while (blenderRunning() && waited < waitFor) { if (!waited) say('  another Blender is running: waiting for it (one at a time on the GPU)'); sleep(10); waited += 10; }
  if (blenderRunning()) { say('  another Blender is still running after ' + waited + ' s'); return 'busy'; }
  clear(D); w(path.join(W, '_seed.py'), SEED);
  const trace = (cy, out, pre, ...more) => { const t0 = Date.now(), r = blender(['-b', ...pre, '-P', RENDER, '--', cy, path.join(D, out), SHOT, fr, st, '--device=' + device, ...more]); const d = path.join(D, out, SHOT), n = framesOf(d).length;
    const dev = /Denoising on:?\s*([^\n]*)/i.exec(r.stdout || ''); return { ok: r.status === 0 && n === FRAMES.length, n, wall: (Date.now() - t0) / 1000, times: fs.existsSync(path.join(d, 'times.json')) ? j(path.join(d, 'times.json')).pop() : null, tail: (r.stdout || '').split('\n').slice(-5).join(' / '), gpu: !/no GPU device/.test(r.stdout || ''), dev: dev && dev[1] }; };
  const a = trace(X.base, 'base', [], '--passes'), p = trace(X.base, 'plain', []), t = trace(X.look, 'true', []), t2 = trace(X.look, 'true2', ['-P', path.join(W, '_seed.py')]);
  if (!check('2 trace: six frames with passes, without, truly under the look, and truly again with another seed', a.ok && p.ok && t.ok && t2.ok && a.gpu && t.gpu, [a, p, t, t2].map(x => x.ok ? x.times.mean.toFixed(2) + ' s a frame' : 'FAILED ' + x.tail).join(', ') + ' (' + device + ')')) return;
  const size = f => fs.statSync(f).size / 1e6, mean = l => l.reduce((s, x) => s + x, 0) / l.length, f5 = k => 'f_' + String(k).padStart(5, '0');
  // What the passes cost: the seconds render.py itself spends saving them (its own clock, in times.json), and the file. The whole
  // frame times of the four traces are written down too, but other programs share this GPU and they are not a fair comparison.
  figures.cost = { device, saving_the_passes_seconds_a_frame: a.times.passes_seconds, plate_mb: +mean(FRAMES.map(k => size(path.join(D, 'plain', SHOT, f5(k) + '.exr')))).toFixed(2), passes_mb: +mean(FRAMES.map(k => size(path.join(D, 'base', SHOT, f5(k) + '.passes.exr')))).toFixed(1),
    whole_frame_seconds_not_comparable: { with_passes: a.times.mean, without: p.times.mean, true_render: t.times.mean, second_true_render: t2.times.mean } };
  check('2 cost: saving the passes takes under 2.5 s a frame and the file is under 25 MB', figures.cost.saving_the_passes_seconds_a_frame < 2.5 && figures.cost.passes_mb < 25, JSON.stringify(figures.cost));
  // the plate with passes against the plate without: GPU traces are not bit for bit repeatable, so this is a distance
  tool('same', path.join(D, 'plates_same.json'), ...FRAMES.flatMap(k => [path.join(D, 'base', SHOT, f5(k) + '.exr'), path.join(D, 'plain', SHOT, f5(k) + '.exr')]));
  const ps = fs.existsSync(path.join(D, 'plates_same.json')) ? j(path.join(D, 'plates_same.json')).map(x => x.psnr_film) : []; figures.plate_with_passes_vs_without_psnr_film = ps;
  check('2 the plate traced with passes is the plate traced without, to within what two runs of one trace differ', ps.length === FRAMES.length && Math.min(...ps) >= 55, 'film PSNR ' + ps.join(', ') + ' dB (the lab: two runs of the same settings are 60 dB apart)');
  // ---- the variant, measured against the true renders
  const v = variant(path.join(D, 'base'), path.join(D, 'variant'), '--theme=' + X.theme, '--cy=' + X.look, '--allow-marks', '--check=' + path.join(D, 'true'), '--yardstick=' + path.join(D, 'true2'));
  if (!check('2 variant: six frames made and measured, one line', v.code === 0 && v.lines === 1 && v.line && v.line.frames === FRAMES.length && v.line.checked === FRAMES.length && v.line.worst, v.line ? JSON.stringify(v.line).slice(0, 400) : v.err.slice(-400))) return;
  const VJ = j(v.line.detail), C = VJ.result.checks, col = (c, key, reg, what) => (c[key][reg] || {})[what];
  const regs = [...new Set(C.flatMap(c => Object.keys(c.variant_vs_true)))], table = {};
  for (const reg of regs) table[reg] = C.map(c => ({ k: c.k, share: c.share[reg] === undefined ? 1 : c.share[reg], variant_film: col(c, 'variant_vs_true', reg, 'film'), variant_colour: col(c, 'variant_vs_true', reg, 'colour'), untinted_film: col(c, 'untinted_vs_true', reg, 'film'), untinted_colour: col(c, 'untinted_vs_true', reg, 'colour'), two_true_film: col(c, 'true_vs_second_true', reg, 'film'), two_true_colour: col(c, 'true_vs_second_true', reg, 'colour'), variant_second_film: col(c, 'variant_vs_second_true', reg, 'film'), variant_second_colour: col(c, 'variant_vs_second_true', reg, 'colour') }));
  const avg = (reg, key, digits = 2) => { const l = (table[reg] || []).map(x => x[key]).filter(x => typeof x === 'number'); return l.length ? +mean(l).toFixed(digits) : null; }, low = (reg, key) => { const l = (table[reg] || []).map(x => x[key]).filter(x => typeof x === 'number'); return l.length ? Math.min(...l) : null; };
  figures.seconds = { variant_whole_run: v.line.seconds, variant_a_frame: +(VJ.result.seconds / FRAMES.length).toFixed(2), of_which_denoise_a_frame: +(VJ.result.denoise_seconds / FRAMES.length).toFixed(2) };
  figures.mean = Object.fromEntries(regs.map(reg => [reg, { share_of_frame: avg(reg, 'share', 5), variant_vs_true: { film: avg(reg, 'variant_film'), colour: avg(reg, 'variant_colour') }, untinted_vs_true: { film: avg(reg, 'untinted_film'), colour: avg(reg, 'untinted_colour') }, two_true_renders: { film: avg(reg, 'two_true_film'), colour: avg(reg, 'two_true_colour') }, variant_vs_second_true: { film: avg(reg, 'variant_second_film'), colour: avg(reg, 'variant_second_colour') } }]));
  figures.per_frame = table; figures.marks_in_view = v.line.marks_in_view;
  figures.lab = { relight_per_pass_denoised_vs_true_64: 39.75, two_true_renders_other_seed: 37.6, brass_to_copper_in_mask_colour: 41.69, paper_to_kraft_in_mask_colour: 41.3, note: 'lab/RECOMMENDATION.md sections 3 and 4: single frames, one change each; brass at a close view (32 % of the frame), the lamp to orange together with the window dimmed' };
  say('\n  region                       share   variant vs true    untinted vs true   two true renders   variant vs 2nd true   (mean of 6 frames; film dB / colour dB)');
  for (const reg of regs) { const m = figures.mean[reg], c = x => (x.film === null ? '  -  ' : x.film.toFixed(2)) + ' / ' + (x.colour === null ? '  -  ' : x.colour.toFixed(2)); say('  ' + reg.padEnd(28) + (100 * m.share_of_frame).toFixed(2).padStart(6) + ' %  ' + c(m.variant_vs_true).padEnd(19) + c(m.untinted_vs_true).padEnd(19) + c(m.two_true_renders).padEnd(19) + c(m.variant_vs_second_true)); }
  say('  frame by frame, whole frame, film: ' + table.frame.map(x => x.k + ': ' + x.variant_film + ' (untinted ' + x.untinted_film + ', two true ' + x.two_true_film + ')').join('; ') + '\n');
  const twoApart = avg('frame', 'two_true_film');
  check('2 the second true render is another render (the seed took)', twoApart !== null && twoApart < 55, 'two true renders are ' + twoApart + ' dB apart (film, mean)');
  // guards: under the measured figures, so a change that makes the variant worse is seen
  check('2 whole frame, film picture: the variant is as close to the true render as a second true render is (within 1 dB), every frame', table.frame.every(x => x.variant_film >= x.two_true_film - 1), 'variant ' + avg('frame', 'variant_film') + ' dB, two true renders ' + twoApart + ' dB, untinted ' + avg('frame', 'untinted_film') + ' dB');
  check('2 whole frame, colour picture: far closer than the untinted plate, every frame', table.frame.every(x => x.variant_colour >= x.untinted_colour + 6), 'variant ' + avg('frame', 'variant_colour') + ' dB, untinted ' + avg('frame', 'untinted_colour') + ' dB, two true renders ' + avg('frame', 'two_true_colour') + ' dB');
  check('2 against a true render of another seed the variant is no further than a true render is (within 1 dB), every frame, film and colour', table.frame.every(x => x.variant_second_film >= x.two_true_film - 1 && x.variant_second_colour >= x.two_true_colour - 1), 'variant against the second true render ' + avg('frame', 'variant_second_film') + ' / ' + avg('frame', 'variant_second_colour') + ' dB, the two true renders ' + twoApart + ' / ' + avg('frame', 'two_true_colour') + ' dB');
  check('2 inside the paper mask, colour: at least 34 dB every frame', low('in_paper', 'variant_colour') >= 34, 'mean ' + avg('in_paper', 'variant_colour') + ' dB, lowest ' + low('in_paper', 'variant_colour') + ' (untinted ' + avg('in_paper', 'untinted_colour') + ', two true ' + avg('in_paper', 'two_true_colour') + '; the lab\'s single frame 41.3)');
  check('2 inside the brass mask, colour: far closer than the untinted plate', avg('in_brass', 'variant_colour') >= avg('in_brass', 'untinted_colour') + 4, 'mean ' + avg('in_brass', 'variant_colour') + ' dB, lowest ' + low('in_brass', 'variant_colour') + ' (untinted ' + avg('in_brass', 'untinted_colour') + ', two true ' + avg('in_brass', 'two_true_colour') + '; the lab\'s single frame, brass in the open, 41.69)');
  // ---- the page's side: cycles/manifest.py, which tells the page which plates it may show, counts the six variant frames as
  // there for the look's export, and none of the untinted plates. A project file in the work folder points it at them.
  const proj = (name, plates) => w(path.join(W, name + '.project.json'), { root: path.relative(W, path.resolve(H, j(PJ).root)).split(path.sep).join('/'), work: 'look', plates });
  const manifest = plates => { const r = run(M.python, [...PYO, path.join(ENGINE, 'cycles', 'manifest.py'), EP, LANG, '--project=' + proj('manifest', plates)], { cwd: ENGINE }); let l = null; try { l = JSON.parse(r.stdout.trim().split('\n').pop()); } catch (e) { } return l; };
  const mv = manifest('gpu/variant'), mb = manifest('gpu/base'), mf = path.join(D, 'variant', SHOT, 'manifest.json'), have = fs.existsSync(mf) ? j(mf).have : [];
  check('2 the page\'s side: manifest.py counts the variant frames as the look\'s plates, and the untinted plates not', mv && mv.have === FRAMES.length && FRAMES.every(k => have[k] === 1) && have.reduce((a, b) => a + b, 0) === FRAMES.length && mb && mb.have === 0, 'variant folder: ' + (mv ? mv.have : '?') + ' of ' + (mv ? mv.frames : '?') + ' frames there; untinted folder: ' + (mb ? mb.have : '?'));
  // ---- how long a variant takes when nothing is measured
  const vp = variant(path.join(D, 'base'), path.join(D, 'variant_again'), '--theme=' + X.theme, '--cy=' + X.look, '--allow-marks'), VP = vp.line && vp.line.detail ? j(vp.line.detail).result : null;
  check('2 the variant without --check: six frames, the same pictures', vp.code === 0 && vp.line.frames === FRAMES.length && tool('same', path.join(D, 'again.json'), path.join(D, 'variant', SHOT, f5(FRAMES[0]) + '.exr'), path.join(D, 'variant_again', SHOT, f5(FRAMES[0]) + '.exr')) && j(path.join(D, 'again.json'))[0].max_abs === 0, VP ? (VP.seconds / FRAMES.length).toFixed(2) + ' s a frame inside Blender, ' + vp.line.seconds + ' s the whole run' : '');
  if (VP) figures.seconds.without_check = { a_frame: +(VP.seconds / FRAMES.length).toFixed(2), of_which_denoise: +(VP.denoise_seconds / FRAMES.length).toFixed(2), whole_run_with_blender_start: vp.line.seconds };
  // what the variant cannot do: a tinted thing mirrored in the glass keeps its old colour there. Measured, not required.
  figures.mirrored_in_glass = { note: 'the glass where no tinted paper is right behind it: the variant is only as close to the true render as the untinted plate is', variant_colour: avg('glass_without_paper', 'variant_colour'), untinted_colour: avg('glass_without_paper', 'untinted_colour'), variant_vs_second_true_colour: avg('glass_without_paper', 'variant_second_colour'), two_true_renders_colour: avg('glass_without_paper', 'two_true_colour') };
  // ---- for the eye: the lamp and the shelves, and the glass case with the scale
  const k = FRAMES[2], shots = [];
  for (const [mode, crop, what] of [['colour', '500,180,1140,540', 'lamp'], ['colour', '1400,330,1720,610', 'case'], ['film', '1400,330,1720,610', 'case']]) { const o = path.join(D, 'sheet_' + k + '_' + what + '_' + mode + '.png'); if (tool('sheet', o, path.join(D, 'true', SHOT, f5(k) + '.exr'), path.join(D, 'variant', SHOT, f5(k) + '.exr'), path.join(D, 'base', SHOT, f5(k) + '.exr'), crop, mode)) shots.push(o); }
  check('2 sheets for the eye: true render, variant, untinted, difference x8', shots.length === 3, shots.join(' '));
  figures.sheets = shots;
}

// ================================================================== run
const lock = path.join(W, 'running.lock'); fs.mkdirSync(W, { recursive: true });
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
if (fs.existsSync(lock) && alive(+fs.readFileSync(lock, 'utf8'))) { console.log(JSON.stringify({ running: true })); process.exit(3); }
fs.writeFileSync(lock, String(process.pid)); let code = 1, busy = false; const t0 = Date.now();
try {
  for (const k of Object.keys(opt)) if (!['only', 'device', 'wait'].includes(k)) throw new Error('unknown option --' + k);
  const only = opt.only ? String(opt.only).split(',') : ['rules', 'gpu']; w(path.join(W, '_tools.py'), TOOLS);
  if (!fs.existsSync(M.blender) && !/^[\w.-]+$/.test(M.blender || '')) throw new Error('no Blender at ' + M.blender + ' (machine.json "blender")');
  const X = exports_();
  if (X && only.includes('rules')) rules(X);
  if (X && only.includes('gpu')) busy = gpu(X) === 'busy';
  const failed = cases.filter(c => !c.ok); w(path.join(W, 'result.json'), { at: new Date().toISOString(), cases, figures });
  const line = { ok: !failed.length && !busy && cases.length > 0, cases: cases.length, failed: failed.map(c => c.name), seconds: Math.round((Date.now() - t0) / 1000), result: path.join(W, 'result.json') };
  if (busy) line.waiting = 'another Blender process holds the GPU: part 2 not run';
  if (figures.mean) line.figures = { frame: figures.mean.frame, in_brass: figures.mean.in_brass, in_paper: figures.mean.in_paper, cost: figures.cost };
  say(failed.length ? 'VARIANT PROOF FAILED: ' + failed.length + ' of ' + cases.length : busy ? 'VARIANT PROOF: part 2 not run (GPU busy)' : 'VARIANT PROOF PASSED: ' + cases.length + ' cases');
  console.log(JSON.stringify(line)); code = failed.length ? 1 : busy ? 3 : line.ok ? 0 : 1;
} catch (e) { say('VARIANT PROOF FAILED', e.stack || e); console.log(JSON.stringify({ ok: false, error: String(e.message || e).slice(0, 600) })); code = 1; }
finally { fs.rmSync(lock, { force: true }); }
process.exit(code);
