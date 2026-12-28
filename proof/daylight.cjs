// The proof of the daylight look (world/outdoor.js, the «outdoors» section of cycles/render.py, themes/daylight.json).
//
//   node proof/daylight.cjs [--nogpu]        about a minute; --nogpu leaves out the five small frames traced in Blender
//
//   1 THEME    the new keys are optional and checked: a wrong tone, mood, shade or material is refused, and the resolved look of a film on the
//              default theme or on taller holds none of them
//   2 SCOPE    a film with one shot indoors and one outdoors: another mood moves every frame outdoors and none indoors; the same export
//              twice gives the same hashes; a hold stands still, water included
//   3 TRACE    the sky lights the shot it is in and no other, whatever was traced before it; the two moods differ; --passes is refused
// It needs only what this repository holds, and writes only in proof/work/daylight.
'use strict';
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const { ENGINE, project, machine } = require('../tools/lib.cjs');
const W = path.join(ENGINE, 'proof', 'work', 'daylight'), PROJ = path.join(W, 'film'), GPU = !process.argv.includes('--nogpu'), results = [];
const say = t => process.stderr.write(t + '\n');
const check = (name, ok, more = '') => { results.push(!!ok); say((ok ? 'ok    ' : 'FAIL  ') + name + (more ? '  ' + more : '')); };
const node = (...a) => spawnSync(process.execPath, a, { cwd: ENGINE, encoding: 'utf8', maxBuffer: 1 << 28 });
const themeOf = own => { const f = path.join(W, 'try.json'); fs.writeFileSync(f, JSON.stringify({ name: 'try', ...own })); try { return project({ project: PROJ, theme: f }).theme(); } catch (e) { return String(e.message); } };
const refused = (own, word) => { const r = themeOf(own); return typeof r === 'string' && r.includes(word); };

fs.rmSync(W, { recursive: true, force: true }); fs.mkdirSync(W, { recursive: true });
let r = node('tools/new.cjs', PROJ, '--name=Daylight proof', '--theme=daylight');
check('0 a project is made with the theme daylight', r.status === 0, r.status ? r.stdout.slice(0, 200) : '');

// ---- 1
const day = project({ project: PROJ }).theme();
check('1 the theme daylight: AgX, colour, a mood', day.grade.tone === 'agx' && day.grade.saturation > 0 && day.sky && day.sky.mood === 'sunset');
for (const name of ['ania', 'taller']) { const T = project({ project: PROJ, theme: name }).theme(); check('1 the look of ' + name + ' holds no key of the daylight look', !('tone' in T.grade) && !('sky' in T) && !('scrim' in T.furniture.plate) && !('stone' in T.materials)); }
check('1 a tone it does not know is refused', refused({ grade: { tone: 'film' } }, 'grade.tone'));
check('1 a sky without a mood is refused', refused({ sky: {} }, 'sky is'));
check('1 a shade above 1 is refused', refused({ furniture: { plate: { scrim: 2 } } }, 'scrim'));
check('1 a material that is not in the library is refused, and stone may be tinted', refused({ materials: { marble: { tint: [1, 1, 1] } } }, 'marble') && typeof themeOf({ materials: { stone: { tint: [1, .9, .8] } } }) === 'object');

// ---- 2: the template's outdoor film, with the sky only in its second shot and a hold in it
const EP = path.join(PROJ, 'episodes', 'e01_demo', 'episode.js'), swap = (t, a, b) => { if (!t.includes(a)) throw new Error('the outdoor template changed: no ' + a); return t.replace(a, b); };
let src = fs.readFileSync(path.join(ENGINE, 'templates', 'daylight', 'episode.js'), 'utf8');
src = swap(src, 'daylight(W);', 'daylight(W, { always: false });'); src = swap(src, 'W.camState = close.move(v, dur);', "W.show('sky');\n      W.camState = close.move(v, dur);"); src = swap(src, 'camera: close.cam,', 'camera: close.cam,\n    hold: { from: 3.4, seconds: 1.0 },');
src = swap(src, '  W.seal();', "  const room = new THREE.PointLight(0xffffff, 6);\n  room.position.set(-3, 5, 6);\n  W.scene.add(room);\n  W.light('room', room, {});\n  W.seal();"); src = swap(src, 'import { World,', 'import { THREE, World,');      // one small lamp, on in both shots
fs.writeFileSync(EP, src);
const shotsOf = (dir, theme) => { const x = node('cycles/export.cjs', 'e01_demo', '--project=' + PROJ, '--out=' + path.join(W, dir), ...(theme ? ['--theme=' + theme] : [])); if (x.status) { say((x.stdout || x.stderr).slice(-500)); return null; }
  const cy = path.join(W, dir, 'e01_demo', 'es', 'cy'), get = id => JSON.parse(fs.readFileSync(path.join(cy, 'shots', id + '.json'), 'utf8')); return { cy, open: get('open'), bench: get('bench') }; };
fs.writeFileSync(path.join(W, 'morning.json'), JSON.stringify({ name: 'morning', extends: 'daylight', sky: { mood: 'morning' } }));
const A = shotsOf('a'), A2 = shotsOf('a2'), B = shotsOf('b', path.join(W, 'morning.json'));
check('2 the film exports in both moods', A && A2 && B);
if (A && A2 && B) {
  const same = (x, y) => x.hash.filter((h, i) => h === y.hash[i]).length;
  check('2 the same export twice gives the same hashes', same(A.open, A2.open) === A.open.n && same(A.bench, A2.bench) === A.bench.n);
  check('2 another mood moves no frame indoors', same(A.open, B.open) === A.open.n, same(A.open, B.open) + ' of ' + A.open.n + ' as they were');
  check('2 and every frame outdoors', same(A.bench, B.bench) === 0, (A.bench.n - same(A.bench, B.bench)) + ' of ' + A.bench.n + ' moved');
  const h = A.bench.hash.slice(104, 130); check('2 in a hold the water stands still', new Set(h).size === 1, h.length + ' frames, ' + new Set(h).size + ' picture');
  check('2 out of it the water moves', new Set(A.bench.hash.slice(0, 80)).size === 80);
}

// ---- 3
if (GPU && A && B) {
  const M = machine ? machine() : {}, bl = M.blender || 'blender', trace = (cy, out, shot, k, ...more) => spawnSync(bl, ['-b', '--python-exit-code', '1', '-P', path.join(ENGINE, 'cycles', 'render.py'), '--', cy, path.join(W, out), shot, '--samples=4', '--scale=10', '--frames=' + k + ':' + k, ...more], { encoding: 'utf8', maxBuffer: 1 << 28 });
  // one run traces a frame outdoors, then one indoors: the day must not stay on
  const both = spawnSync(bl, ['-b', '--python-exit-code', '1', '-P', path.join(ENGINE, 'cycles', 'render.py'), '--', A.cy, path.join(W, 'p1'), 'all', '--samples=4', '--scale=10', '--frames=40:40'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const alone = trace(A.cy, 'p2', 'open', 40), other = trace(B.cy, 'p3', 'bench', 40), pass = trace(A.cy, 'p4', 'bench', 40, '--passes');
  check('3 the frames are traced', both.status === 0 && alone.status === 0 && other.status === 0, [both, alone, other].map(x => x.status).join(' '));
  check('3 --passes is refused with a sky, in words', pass.status !== 0 && /REFUSED: --passes with a sky/.test(pass.stdout + pass.stderr));
  const exr = (p, s) => path.join(W, p, s + '_10', 'f_00040.exr').replace(/\\/g, '/'), py = path.join(W, 'mean.py');
  fs.writeFileSync(py, 'import bpy, sys, json\nimport numpy as np\nout = []\nfor f in sys.argv[sys.argv.index("--") + 1:]:\n    im = bpy.data.images.load(f); a = np.array(im.pixels[:]).reshape(-1, 4)[:, :3]; out.append([float(x) for x in a.mean(0)])\nprint("MEAN " + json.dumps(out))\n');
  const m = spawnSync(bl, ['-b', '--python-exit-code', '1', '-P', py, '--', exr('p1', 'bench'), exr('p1', 'open'), exr('p2', 'open'), exr('p3', 'bench')], { encoding: 'utf8' }), line = (m.stdout || '').split('\n').find(l => l.startsWith('MEAN ')), v = line ? JSON.parse(line.slice(5)) : null, sum = x => x[0] + x[1] + x[2];
  check('3 the traced frames can be read', v, line || (m.stdout + m.stderr).slice(-300));
  if (v) {
    check('3 outdoors is lit by the day', sum(v[0]) > .3, sum(v[0]).toFixed(3));
    check('3 indoors is not: the same small light traced alone or in one run with the day', sum(v[1]) < .25 * sum(v[0]) && Math.abs(sum(v[1]) - sum(v[2])) < .02 * sum(v[2]), sum(v[1]).toFixed(4) + ' ' + sum(v[2]).toFixed(4));
    check('3 the morning is bluer than the sunset', v[3][2] / v[3][0] > 1.15 * v[0][2] / v[0][0], (v[0][2] / v[0][0]).toFixed(2) + ' then ' + (v[3][2] / v[3][0]).toFixed(2));
  }
}
const bad = results.filter(x => !x).length;
console.log(JSON.stringify({ proof: 'daylight', ok: !bad, checks: results.length, failed: bad, gpu: GPU })); process.exit(bad ? 1 : 0);
