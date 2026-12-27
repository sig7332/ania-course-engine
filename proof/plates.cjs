// Proof 4: the engine's plate tools reproduce the series' result.   node proof/plates.cjs [--gpu] [--reuse] [--eps=e13_3.2:en,e02_1.2:es]
//   Step 1 (no GPU)  export two films through the engine into proof/work, compare with the series' own export (set of shots, each
//                    shot's frame range, EVERY frame hash, set.json, marked textures), and check that the engine's render.py
//                    is the series' text above the line that is hashed into every frame.
//   Step 2 (GPU)     trace three frames of one shot with the engine's render.py and compare each with the series' delivered plate.
//                    Held back while a blender.exe process exists: it prints the command instead ("ready, not run"). --gpu runs it.
//                    The tools that need only Blender's image library (exrcheck, exrcmp) run on the CPU either way.
//   Step 3           manifest.py and rehome.py (writing only under proof/work) against the series' own manifest.py and rehome.py,
//                    run unchanged with nothing allowed to be written.
//   Step 4           the path trace's one vocabulary, on made-up folders under proof/work/_plates (no GPU, no Blender but for
//                    exrcheck in step 2): render.py's quality stamp lives below the hashed line; manifest.py reads the
//                    stamps and the passes and never takes a passes file for a plate, and looks in another folder with
//                    --plates; rehome.py moves a frame's stamp, its passes and its entry in passes.json with it, and a frame
//                    that had none leaves none behind; exrcheck.py does not check or count passes files; request.py's digest
//                    covers the slots (.bin) and the textures while the series' marker digest stays the series'; Blender
//                    comes from machine.json and from nowhere else; export.cjs fails, with the file's name, when a library
//                    material in view lacks its scan.
// Exits 0 only when every step that ran agrees. The series is read, never written.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawnSync } = require('child_process');
const { ENGINE, machine, args } = require('../tools/lib.cjs'), H = __dirname, W = path.join(H, 'work', '_plates'), PJ = path.join(H, 'ania.project.json');
const C = JSON.parse(fs.readFileSync(PJ, 'utf8')), SER = path.resolve(H, C.root), M = machine(), { opt } = args();
const PY = ['-I', '-X', 'utf8'], MARK = '# ------------------------------------------------------------------ the shots';
const EPS = (opt.eps || 'e13_3.2:en,e02_1.2:es').split(',').map(x => x.split(':'));
const fails = [], say = (...a) => console.error(...a), sha = f => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
let nchecks = 0;
const need = (ok, what) => { nchecks++; if (!ok) { fails.push(what); say('  FAIL', what); } return ok; };
const run = (cmd, a, o = {}) => spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 28, ...o });
const blender = () => M.blender || 'blender';      // from machine.json (tools/doctor.cjs --write finds it); a bare name is found on PATH
// Windows: tasklist. Linux and macOS: pgrep (written, not run there).
const blenderRunning = () => process.platform === 'win32' ? /^blender\.exe\s/im.test(run('tasklist', ['/FI', 'IMAGENAME eq blender.exe', '/NH']).stdout || '') : run('pgrep', ['-x', 'blender']).status === 0;
const cyOf = (ep, lang, root) => path.join(root, ep, lang, 'cy');
const serCy = (ep, lang) => fs.realpathSync(path.join(SER, 'out', ep, lang, 'cy'));      // the link may point to a slow disk: read only what is needed
const serPlates = (ep, lang) => fs.realpathSync(path.join(SER, 'out', ep, lang, 'plates'));
fs.mkdirSync(W, { recursive: true });
const summary = { step1: {}, step2: null, step3: {} };

// ---- Step 1
const lib = f => fs.readFileSync(f).toString().split('\r\n').join('\n').split(MARK)[0];
// The whole file is no longer compared: since the themes, render.py holds lines of its own below the hashed line (a
// theme's tints). What every frame hash is made from is the text above that line, and that text is compared here.
need(lib(path.join(ENGINE, 'cycles', 'render.py')) === lib(path.join(SER, 'cycles', 'render.py')), 'render.py differs above the hashed line');
{ const whole = fs.readFileSync(path.join(ENGINE, 'cycles', 'render.py')).toString().split('\r\n').join('\n'), at = whole.indexOf(MARK), above = whole.slice(0, at), below = whole.slice(at);
  need(at > 0 && !/q_stamp|q_write|plain-folders|\.q'/.test(above) && /def q_stamp\(/.test(below) && /plain-folders/.test(below) && /q_write\(exr\[:-4\] \+ '\.q'/.test(below) && /q_copy\(twin\[:-4\] \+ '\.q'/.test(below),
    'render.py: the quality stamp (.q, for traced frames and for copied holds) and --plain-folders must be there, and below the hashed line');
  // the stamp is written before the .h on both paths: a frame without its .h is not a frame
  const order = l => l.indexOf('.q\'') > 0 && l.indexOf('.q\'') < l.indexOf('open(hf, \'w\')');
  need(below.split('\n').filter(l => l.includes('open(hf, \'w\').write(')).every(order), 'render.py: a frame\'s .q must be written before its .h');
  // before a frame's picture is replaced (a hold copied over it, or a new trace) its .h and its .q go: the new picture
  // never stands under the old frame's hash or quality, also when the job is killed between the picture and the stamp
  // (since the second integration q_clear is the first thing the hold path does, on a line of its own: it also takes the frame's old passes away and the twin's are copied after it)
  const lines = below.split('\n'), hi = lines.findIndex(l => l.includes('q_copy(twin[:-4] + \'.q\'')), hold = lines.slice(Math.max(0, hi - 4), hi + 1).join('\n'), set = lines.findIndex(l => l.includes('sc.render.filepath = exr')), shoot = lines.findIndex(l => l.includes('bpy.ops.render.render('));
  need(hi > 0 && hold.indexOf('q_clear(exr)') > 0 && hold.indexOf('q_clear(exr)') < hold.indexOf('os.replace(exr + \'.tmp\', exr)') && hold.indexOf('q_clear(exr)') < hold.indexOf('twin[:-4] + \'.passes.exr\'') && set > 0 && set < shoot && lines[set].includes('q_clear(exr)'),
    'render.py: q_clear(exr) must run before the picture of a frame is replaced and before the twin\'s passes are copied, on the hold path and on the trace path');
  // the stamp tools themselves, taken out of render.py's text and run without Blender. The Python here is started
  // WITHOUT -X utf8, as Blender's is: on Windows a text read is then in the system's code page, which has no letter for
  // the byte 0x81 (the second byte of a UTF-8 "A" with an accent), and everywhere a stray 0xFF is not UTF-8.
  const defs = (below.match(/^def q_(?:write|copy|clear)\(.*\n(?:[ \t]+.*\n)*/gm) || []).join(''), qd = path.join(W, 'stamp_tools'); fs.rmSync(qd, { recursive: true, force: true }); fs.mkdirSync(path.join(qd, 'f'), { recursive: true });
  fs.writeFileSync(path.join(qd, 'try.py'), ['import os, shutil, sys, json', defs, 'd = sys.argv[1]; src = os.path.join(d, "a.q"); dst = os.path.join(d, "b.q"); r = {}',
    'raw = b\'{"tier": "final", "samples": 64, "machine": "M\\xc3\\x81QUINA \\xff"}\'', 'open(src, "wb").write(raw)',
    'try: q_copy(src, dst); r["copy"] = open(dst, "rb").read() == raw and not os.path.exists(dst + ".tmp")', 'except Exception as e: r["copy"] = type(e).__name__',
    'os.remove(src)', 'try: q_copy(src, dst); r["gone"] = not os.path.exists(dst)', 'except Exception as e: r["gone"] = type(e).__name__',
    'exr = os.path.join(d, "f_00001.exr")', 'for e in (".exr", ".h", ".q", ".passes.exr"): open(exr[:-4] + e, "w").write("x")',
    'try: q_clear(exr); q_clear(exr); r["clear"] = sorted(os.listdir(d))', 'except Exception as e: r["clear"] = type(e).__name__', 'print(json.dumps(r))', ''].join('\n'));
  const qr = run(M.python, ['-I', path.join(qd, 'try.py'), path.join(qd, 'f')]); let qj = null; try { qj = JSON.parse((qr.stdout || '').trim().split('\n').pop()); } catch (e) { }
  const cache = below.slice(below.indexOf('def whole_exr('), below.indexOf('shots = sorted('));
  const damaged = run(M.python, [...PY, '-c', ['import os, sys', cache, 'b = sys.argv[1]', 'PASSES = False',
    'open(b + ".h", "w").write("old")', 'open(b + ".exr", "wb").close()', 'assert not current(b + ".exr", ("old", None))',
    'open(b + ".passes.exr", "wb").close()', 'assert not whole_exr(b + ".passes.exr", 20000)'].join('\n'), path.join(qd, 'empty')]);
  need(damaged.status === 0, 'a surviving stamp cannot make an empty plate or passes file current');
  const finish = below.slice(below.lastIndexOf('if failed: raise RuntimeError'));
  const outcome = (failed, stop) => run(M.python, [...PY, '-c', 'import sys\nfailed = ' + failed + '\nstop = ' + stop + '\n' + finish]).status;
  need(outcome('[("a", 0)]', 'False') === 1 && outcome('[]', 'True') === 3 && outcome('[]', 'False') === 0, 'failed frames, a budget stop and a finished trace have different outcomes');
  need(/def q_copy/.test(defs) && /def q_clear/.test(defs) && qj && qj.copy === true && qj.gone === true && JSON.stringify(qj.clear) === '["f_00001.exr"]',
    'render.py: a hold\'s stamp is copied byte for byte (whatever wrote it), a hold of an unstamped frame keeps no stale stamp, and q_clear takes a frame\'s .h, .q and passes (the passes of the picture it replaces: stale beside a new plate) and not the picture: ' + (JSON.stringify(qj) || (qr.stderr || '').slice(-300))); }
say('render.py: the series\' text above the hashed line (library text hash ' + crypto.createHash('sha1').update(lib(path.join(ENGINE, 'cycles', 'render.py'))).digest('hex').slice(0, 12) + ')');
const readShots = d => Object.fromEntries(fs.readdirSync(path.join(d, 'shots')).filter(f => f.endsWith('.json')).map(f => [f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(d, 'shots', f), 'utf8'))]));
for (const [ep, lang] of EPS) {
  const key = ep + ' ' + lang, mine = cyOf(ep, lang, path.join(H, 'work')), ref = serCy(ep, lang);
  if (!opt.reuse || !fs.existsSync(path.join(mine, 'set.json'))) {
    const r = run(process.execPath, [path.join(ENGINE, 'cycles', 'export.cjs'), ep, '--lang=' + lang, '--project=' + PJ], { cwd: ENGINE }); say(key + ' export:', (r.stderr || '').split('\n').filter(l => /^set:|exported in/.test(l)).join(' | '));
    if (!need(r.status === 0, key + ': the engine export failed: ' + (r.stderr || '').slice(-300))) continue; }
  const a = readShots(mine), b = readShots(ref), ids = Object.keys(a).sort(), idr = Object.keys(b).sort(); let frames = 0, hashes = 0, ranges = 0;
  need(JSON.stringify(ids) === JSON.stringify(idr), key + ': the set of shots differs');
  for (const id of ids) { const x = a[id], y = b[id]; if (!y) continue; frames += x.n;
    if (x.f0 === y.f0 && x.f1 === y.f1 && x.t0 === y.t0 && x.t1 === y.t1 && x.n === y.n && x.slots === y.slots) ranges++; else need(false, key + ' ' + id + ': frame range differs');
    const d = x.hash.filter((h, i) => h !== y.hash[i]).length + Math.abs(x.hash.length - y.hash.length); hashes += x.hash.length - d; if (d) need(false, key + ' ' + id + ': ' + d + ' frame hashes differ'); }
  const sa = JSON.parse(fs.readFileSync(path.join(mine, 'set.json'), 'utf8')), sb = JSON.parse(fs.readFileSync(path.join(ref, 'set.json'), 'utf8')), same = {};
  for (const k of new Set([...Object.keys(sa), ...Object.keys(sb)])) { same[k] = JSON.stringify(sa[k]) === JSON.stringify(sb[k]); need(same[k], key + ': set.json ' + k + ' differs'); }
  const tx = fs.readdirSync(path.join(ref, 'tex')); const txd = tx.filter(f => !fs.existsSync(path.join(mine, 'tex', f)) || sha(path.join(mine, 'tex', f)) !== sha(path.join(ref, 'tex', f)));
  need(txd.length === 0 && fs.readdirSync(path.join(mine, 'tex')).length === tx.length, key + ': marked textures differ: ' + txd.join(' '));
  summary.step1[key] = { shots: ids.length, ranges_equal: ranges, frames, hashes_equal: hashes, set_json: same, textures: tx.length, textures_equal: tx.length - txd.length };
  say(key + ': ' + ids.length + ' shots, ' + ranges + ' ranges equal, ' + hashes + ' of ' + frames + ' frame hashes equal, set.json parts ' + Object.entries(same).map(([k, v]) => k + (v ? '=' : '!=')).join(' ') + ', ' + (tx.length - txd.length) + ' of ' + tx.length + ' textures identical');
}

// ---- Step 2
const [ep2, lang2] = EPS[0], shot2 = 'g_seventh', cyMine = cyOf(ep2, lang2, path.join(H, 'work')), od = path.join(W, 'gpu', ep2, lang2);
const SH = fs.existsSync(path.join(cyMine, 'shots', shot2 + '.json')) ? JSON.parse(fs.readFileSync(path.join(cyMine, 'shots', shot2 + '.json'), 'utf8')) : null;
if (SH && fails.length === 0) {
  const pl = path.join(serPlates(ep2, lang2), shot2), ks = [Math.round(SH.n * .15), Math.round(SH.n * .5), Math.round(SH.n * .85)].filter(k => fs.existsSync(path.join(pl, 'f_%s.exr'.replace('%s', String(k).padStart(5, '0')))));
  // the samples the series traced this shot with: its queue marker, under whichever name it was left (a marker that is not JSON says nothing)
  const ready = (() => { for (const n of fs.readdirSync(path.join(SER, 'episodes', ep2)).filter(n => n.startsWith('READY_FOR_FARM'))) { try { return JSON.parse(fs.readFileSync(path.join(SER, 'episodes', ep2, n), 'utf8').replace(/^\uFEFF/, '')); } catch (e) { } } return {}; })(), samples = (ready.hero || {})[shot2] || ready.samples || 64, BL = blender();
  const cmd = [BL, '-b', '-P', path.join(ENGINE, 'cycles', 'render.py'), '--', cyMine, od, shot2, '--samples=' + samples];
  const frame = k => 'f_' + String(k).padStart(5, '0') + '.exr', pairs = [];
  if (opt.gpu && blenderRunning()) { need(false, 'step 2: a blender.exe process exists; not starting the GPU trace'); }
  else if (opt.gpu) {
    for (const k of ks) { const r = run(cmd[0], [...cmd.slice(1), '--frames=' + k + ':' + k], { cwd: ENGINE }); say('trace', shot2, k, (r.stdout || '').split('\n').filter(l => /^rendered|NOT MADE|devices/.test(l)).join(' | ').slice(0, 300)); pairs.push(path.join(pl, frame(k)), path.join(od, shot2, frame(k))); }
    const out = path.join(W, 'cmp_gpu.json'), r = run(BL, ['-b', '--factory-startup', '-P', path.join(ENGINE, 'cycles', 'exrcmp.py'), '--', out, ...pairs]); say((r.stdout || '').split('\n').filter(l => l.startsWith('CMP')).join('\n'));
    const res = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : []; need(res.length === ks.length, 'step 2: not every frame was compared');
    // the same picture to within path-tracing noise: the film's own bar (cloud against local, audit.py): mean within 3 %, and the picture within a few levels
    for (const x of res) need(Math.abs(x.dmean_pct) < 3 && x.mad < 3 && x.psnr > 30, 'step 2: ' + path.basename(x.a) + ' differs from the series\' plate: mad ' + x.mad.toFixed(3) + ' psnr ' + x.psnr.toFixed(1) + ' dmean ' + x.dmean_pct.toFixed(2) + '%');
    summary.step2 = { shot: shot2, frames: ks, samples, results: res.map(x => ({ frame: path.basename(x.a), mad: +x.mad.toFixed(3), psnr: +x.psnr.toFixed(1), dmean_pct: +x.dmean_pct.toFixed(2) })) };
  } else {
    summary.step2 = 'ready, not run' + (blenderRunning() ? ' (a blender.exe process exists)' : '');
    say('step 2 ready, not run. The GPU command, to run when no blender.exe is running:\n  node proof/plates.cjs --reuse --gpu\n  (it runs, for each of frames ' + ks.join(', ') + ':)\n  ' + cmd.map(x => /\s/.test(x) ? '"' + x + '"' : x).join(' ') + ' --frames=<k>:<k>');
  }
  // exrcheck and exrcmp on the CPU: three of the series' delivered plates, read, never written
  if (ks.length >= 2) { const d = path.join(W, 'exr_tools', shot2); fs.mkdirSync(d, { recursive: true }); for (const k of ks.slice(0, 2)) fs.copyFileSync(path.join(pl, frame(k)), path.join(d, frame(k)));
    // beside the two plates: a passes file (here a copy of a plate under the passes' name) and a file a tool was still writing. Neither is a plate.
    fs.copyFileSync(path.join(pl, frame(ks[0])), path.join(d, frame(ks[0]).replace(/\.exr$/, '.passes.exr'))); fs.writeFileSync(path.join(d, 'f_99999.tmp.exr'), 'not a picture');
    const bl = blender(), chk = run(bl, ['-b', '--factory-startup', '-P', path.join(ENGINE, 'cycles', 'exrcheck.py'), '--', path.join(W, 'exr_tools')]), line = (chk.stdout || '').split('\n').find(l => l.startsWith('JSON ')) || '';
    need(/"checked": 2, "bad": 0/.test(line), 'exrcheck.py (two plates, a passes file and a half written file: two are checked, none is bad): ' + (line || 'no answer ' + (chk.stderr || '').slice(-200)));
    const out = path.join(W, 'cmp_cpu.json'), f1 = path.join(d, frame(ks[0])), f2 = path.join(d, frame(ks[1])), cmp = run(bl, ['-b', '--factory-startup', '-P', path.join(ENGINE, 'cycles', 'exrcmp.py'), '--', out, f1, f1, f1, f2]), res = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : [];
    need(res.length === 2 && res[0].mad === 0 && res[0].psnr === 99 && res[1].mad > 0, 'exrcmp.py: a frame against itself is not identical, or two frames are');
    say('exrcheck: ' + line.slice(5) + '; exrcmp: frame against itself mad ' + (res[0] || {}).mad + ', two frames apart mad ' + ((res[1] || {}).mad || 0).toFixed(2)); }
}

// ---- Step 3
const MAN = 'import sys,types,runpy\nm=types.ModuleType("request");m.write=lambda p,t:None;m.digest=lambda c:None;sys.modules["request"]=m;sys.path.insert(0,sys.argv[1]);sys.argv=sys.argv[1:];runpy.run_path(sys.argv[0],run_name="__main__")\n';
const REH = 'import sys,os,shutil,runpy\ndef no(*a,**k): raise SystemExit("series tool tried to write: %r"%(a,))\nshutil.copyfile=no;os.replace=no;os.makedirs=no\nsys.argv=sys.argv[1:];runpy.run_path(sys.argv[0],run_name="__main__")\n';
const py = (code, a) => run(M.python, [...PY, '-c', code, ...a]);
const nums = s => (s.match(/-?\d+(?:\.\d+)?/g) || []).join(' ');
for (const [ep, lang] of opt['skip-series'] ? [] : EPS.slice(0, 1)) {
  const key = ep + ' ' + lang, outd = path.join(W, 'manifests', ep + '_' + lang), t0 = Date.now();
  const e = run(M.python, [...PY, path.join(ENGINE, 'cycles', 'manifest.py'), ep, lang, '--project=' + PJ, '--out=' + outd]), s = py(MAN, [path.join(SER, 'cycles', 'manifest.py'), ep, lang]);
  const el = (e.stderr || '').split('\n').filter(l => l.trim()), sl = (s.stdout || '').split('\n').filter(l => l.trim());
  if (need(e.status === 0 && s.status === 0, key + ': manifest run failed: ' + ((e.stderr || '') + (s.stderr || '')).slice(-300))) {
    const same = el.length === sl.length && el.every((l, i) => l === sl[i]); need(same, key + ': manifest lines differ from the series\' (' + el.length + ' against ' + sl.length + ')');
    const j = JSON.parse((e.stdout || '').trim().split('\n').pop()), nm = fs.readdirSync(outd).length;
    const on = fs.existsSync(path.join(serPlates(ep, lang), el[0].split(/\s+/)[0], 'manifest.json'));
    summary.step3[key] = { manifest: { have: j.have, frames: j.frames, shots_with_manifest_written_in_work: nm, lines_equal: same, total_line: el[el.length - 1] } }; say(key + ' manifest: ' + el[el.length - 1] + ' | series: ' + sl[sl.length - 1] + ' | ' + nm + ' manifest.json files written in work, none in the plates folder' + (on ? ' (the series\' own earlier ones are untouched)' : '')); }
  // rehome: counts only (dry) against the series' own, and then a real run of the second language borrowing from the main one, into work
  const cases = [[ep, 'en', []]]; const es = EPS.find(x => x[1] === 'es'); if (es) cases.push([es[0], 'es', ['--from=en']]);
  for (const [e2, l2, extra] of cases) {
    let r1, r2; const eng = [path.join(ENGINE, 'cycles', 'rehome.py'), e2, l2, '--project=' + PJ, '--dry', ...extra], ser = [path.join(SER, 'cycles', 'rehome.py'), e2, l2, '--dry', ...extra];
    const cyEs = cyOf(e2, l2, path.join(H, 'work'));
    if (l2 === 'es' && !fs.existsSync(path.join(cyEs, 'set.json'))) { say(e2 + ' es: no engine export of the second language in work; its rehome is not compared'); continue; }
    r1 = run(M.python, [...PY, ...eng]); r2 = py(REH, ser);
    const a = JSON.parse((r1.stdout || '{}').trim().split('\n').pop() || '{}'), line = (r2.stdout || '').trim().split('\n').pop(), m = line.match(/(\d+) frames in place, (\d+) re-homed.*?, (\d+) to trace/);
    const ok = need(r1.status === 0 && r2.status === 0 && m && +m[1] === a.in_place && +m[2] === a.rehomed && +m[3] === a.to_trace, e2 + ' ' + l2 + ': rehome counts differ: engine ' + JSON.stringify(a) + ' series ' + line + ' ' + (r1.stderr || '').slice(-200) + (r2.stderr || '').slice(-200));
    summary.step3[e2 + ' ' + l2 + ' rehome'] = { engine: a, series_line: line }; say(e2 + ' ' + l2 + ' rehome (dry): engine ' + a.in_place + ' in place, ' + a.rehomed + ' re-homed, ' + a.to_trace + ' to trace | series: ' + (ok ? 'the same' : line));
    if (ok && a.rehomed > 0 && l2 === 'es') {      // the real copy, into work, of the smallest shot that has something to move
      const per = {}; for (const l of (r1.stderr || '').split('\n')) { const q = l.match(/^(\S+)\s+(\d+) in place,\s+(\d+) re-homed/); if (q && +q[3] > 0) per[q[1]] = +q[3]; }
      const pick = Object.entries(per).sort((x, y) => x[1] - y[1])[0]; if (pick && pick[1] <= 40) { const od2 = path.join(W, 'rehomed', e2 + '_' + l2), r3 = run(M.python, [...PY, path.join(ENGINE, 'cycles', 'rehome.py'), e2, l2, '--project=' + PJ, '--from=en', '--shots=' + pick[0], '--out=' + od2]);
        const got = fs.existsSync(path.join(od2, pick[0])) ? fs.readdirSync(path.join(od2, pick[0])).filter(f => f.endsWith('.h')).length : 0; need(r3.status === 0 && got === pick[1], 'rehome copy into work: ' + got + ' frames of ' + pick[1] + ' ' + (r3.stderr || '').slice(-200));
        summary.step3[e2 + ' ' + l2 + ' rehome'].copied_into_work = { shot: pick[0], frames: got }; say('rehome copied ' + got + ' frames of shot ' + pick[0] + ' into work (series folders untouched)'); } }
  }
}

// ---- Step 3b: the copy path of rehome.py and the manifest of a partly traced shot, on a small made-up project (what the real plates, all in place, cannot show)
{ const D = path.join(W, 'synthetic'); fs.rmSync(D, { recursive: true, force: true }); const cy = path.join(D, 'work', 'f1', 'en', 'cy', 'shots'), pl = path.join(D, 'work', 'f1', 'en', 'plates', 's1'); fs.mkdirSync(cy, { recursive: true }); fs.mkdirSync(pl, { recursive: true }); fs.mkdirSync(path.join(D, 'episodes', 'f1'), { recursive: true });
  fs.writeFileSync(path.join(D, 'project.json'), '{"work":"work"}'); fs.writeFileSync(path.join(D, 'work', 'f1', 'en', 'cy', 'set.json'), '{}'); fs.writeFileSync(path.join(cy, 's1.json'), JSON.stringify({ id: 's1', f0: 0, f1: 3, n: 4, slots: 1, hash: ['h1', 'h2', 'h1', 'h3'] }));
  const put = (k, h, n) => { fs.writeFileSync(path.join(pl, 'f_0000' + k + '.exr'), Buffer.alloc(n, 1)); fs.writeFileSync(path.join(pl, 'f_0000' + k + '.h'), h); }; put(0, 'h1', 9000); put(1, 'old', 9000); put(3, 'h3', 100);      // 0 right; 1 stamped with another hash; 3 too small to be a picture
  const base = [...PY, path.join(ENGINE, 'cycles', 'rehome.py'), 'f1', 'en', '--project=' + D], dry = run(M.python, [...base, '--dry']), real = run(M.python, [...base, '--out=' + path.join(D, 'out')]), man = run(M.python, [...PY, path.join(ENGINE, 'cycles', 'manifest.py'), 'f1', 'en', '--project=' + D, '--out=' + path.join(D, 'mf')]);
  const jd = JSON.parse(dry.stdout.trim().split('\n').pop()), jr = JSON.parse(real.stdout.trim().split('\n').pop()), mf = JSON.parse(fs.readFileSync(path.join(D, 'mf', 's1', 'manifest.json'), 'utf8')), o = path.join(D, 'out', 's1');
  need(jd.in_place === 1 && jd.rehomed === 1 && jd.to_trace === 2, 'synthetic rehome counts (dry): ' + JSON.stringify(jd)); need(jr.rehomed === 1 && fs.existsSync(path.join(o, 'f_00002.exr')) && fs.readFileSync(path.join(o, 'f_00002.h'), 'utf8') === 'h1', 'synthetic rehome copy into --out');
  need(!fs.existsSync(path.join(pl, 'f_00002.exr')), 'rehome --out wrote into the plates folder'); need(JSON.stringify(mf.have) === '[1,0,0,0]', 'synthetic manifest have: ' + JSON.stringify(mf.have)); need(!fs.existsSync(path.join(pl, 'manifest.json')), 'manifest --out wrote into the plates folder');
  // Swap two frames in one shot and two across shots in the same run. Each sidecar identifies its donor.
  const baseOf = i => path.join(pl, '..', i < 3 ? 's1' : 's2', 'f_0000' + (i % 3));
  for (const [id, hash] of [['s1', ['b', 'a', 'd']], ['s2', ['c']]]) {
    fs.writeFileSync(path.join(cy, id + '.json'), JSON.stringify({ id, f0: 0, n: hash.length, hash }));
    const dir = path.join(pl, '..', id), frames = {}; fs.mkdirSync(dir, { recursive: true });
    hash.forEach((_, k) => {
      const i = id === 's1' ? k : 3, h = 'abcd'[i]; frames[k] = { hash: h, slots: h };
      for (const ext of ['.h', '.exr', '.q', '.passes.exr', '.inputs']) fs.writeFileSync(baseOf(i) + ext, h.repeat(ext.endsWith('exr') ? 21000 : 1));
    });
    fs.writeFileSync(path.join(dir, 'passes.json'), JSON.stringify({ shot: id, frames }));
  }
  const swap = run(M.python, [...base, '--all-shots']);
  need(swap.status === 0 && [...'badc'].every((h, i) => ['.h', '.exr', '.q', '.passes.exr', '.inputs'].every(ext => fs.readFileSync(baseOf(i) + ext, 'utf8')[0] === h)
    && JSON.parse(fs.readFileSync(path.join(path.dirname(baseOf(i)), 'passes.json'))).frames[i % 3].slots === h), 'rehome: swaps keep every donor and its sidecars together');
  const alias = path.join(D, 'alias'), linked = path.join(D, 'linked'), src = path.dirname(pl);
  fs.mkdirSync(linked); fs.symlinkSync(src, alias, 'junction'); fs.symlinkSync(pl, path.join(linked, 's2'), 'junction');
  const plan = dst => run(M.python, [...PY, path.join(ENGINE, 'cycles', 'variant.py'), src, dst, '--theme=ania', '--plan']);
  need(plan(alias).status === 2 && plan(linked).status === 2, 'variant refuses aliases of the plates root and of another source shot before processing passes');
  summary.synthetic = { rehome_dry: jd, rehomed_into_out: jr.rehomed, manifest_have: mf.have }; say('synthetic project: rehome dry ' + jd.in_place + ' in place, ' + jd.rehomed + ' re-homed, ' + jd.to_trace + ' to trace; copy went to --out only; manifest have ' + JSON.stringify(mf.have)); }
// ---- Step 3c: request.py against the series' own request.py, both with every write forbidden. The engine is pointed at the
// series' own export (--work=<series>/out), so the marker, the job name and the export's digest must come out the same, a
// finished film must verify in both, and a wrong run id or a marker's folder given as the film must be refused by both.
{ const es = EPS.find(x => x[1] !== (C.main_lang || 'en')) || EPS[0], [ep, lang] = es, key = ep + ' ' + lang + ' request';
  const GUARD = ['import sys,os,json,pathlib,subprocess', 'def no(*a,**k): raise SystemExit("tried to write: %r"%(a,))', 'def mk(self,*a,**k):', '    if not self.is_dir(): no(self)', 'pathlib.Path.mkdir=mk;pathlib.Path.write_text=no;pathlib.Path.replace=no;subprocess.run=no',
    'def t(f):', '    try: return f() or "ok"', '    except SystemExit: raise', '    except Exception as e: return type(e).__name__+": "+str(e)', ''].join('\n');
  const ANSWER = (P, root, eps, digest = 'digest') => 'print(json.dumps(dict(marker=m.relative_to(' + eps + ').as_posix(),job=(cy.relative_to(' + root + ') if cy.is_relative_to(' + root + ') else cy).as_posix(),digest=r.' + digest + '(cy),' +
    'verify=t(lambda:r.request(' + P + 'ep,lang,"verify",run)),wrong_run=t(lambda:r.request(' + P + 'ep,lang,"verify","not-the-run")),marker_as_film=t(lambda:r.paths(' + P + 'm.name,lang) and "accepted"),no_lang=t(lambda:r.paths(' + P + 'ep,"") and "accepted"))))\n';
  const RUNID = 'run=json.loads((m/"READY_FOR_FARM").read_text(encoding="utf-8-sig")).get("request","")\n';
  const SERIES = GUARD + 'cyc,ep,lang=sys.argv[1:4];sys.path.insert(0,cyc);import request as r\nm,cy=r.paths(ep,lang)\n' + RUNID + ANSWER('', 'r.ROOT', 'r.ROOT/"episodes"');
  const ENG = GUARD + 'cyc,ep,lang=sys.argv[1:4];sys.argv=sys.argv[:1]+sys.argv[4:];sys.path.insert(0,cyc);import request as r,settings\nP=settings.project();m,cy=r.paths(P,ep,lang)\n' + RUNID + ANSWER('P,', 'P.root', 'P.episodes', 'marker_digest');      // the series' queue markers carry the series' digest: the engine keeps it for them
  const a = py(ENG, [path.join(ENGINE, 'cycles'), ep, lang, '--project=' + PJ, '--work=' + path.join(SER, 'out')]), b = py(SERIES, [path.join(SER, 'cycles'), ep, lang]);
  const last = r => { try { return JSON.parse((r.stdout || '').trim().split('\n').pop()); } catch (e) { return null; } }, ja = last(a), jb = last(b);
  if (need(ja && jb, key + ': no answer: ' + ((a.stderr || '') + (a.stdout || '')).slice(-300) + ' | ' + ((b.stderr || '') + (b.stdout || '')).slice(-300))) {
    for (const k of Object.keys(jb)) need(ja[k] === jb[k], key + ': ' + k + ' is ' + JSON.stringify(ja[k]) + ' against the series\' ' + JSON.stringify(jb[k]));
    need(/^(ValueError|RuntimeError)/.test(ja.wrong_run) && /^ValueError/.test(ja.marker_as_film) && /^ValueError/.test(ja.no_lang), key + ': a wrong run id, a marker given as the film or a missing language is not refused: ' + JSON.stringify(ja));
    summary.step3[key] = ja; say(key + ': marker ' + ja.marker + ', job ' + ja.job + ', digest ' + ja.digest.slice(0, 12) + ', verify ' + ja.verify + ', wrong run "' + ja.wrong_run + '", marker as film "' + ja.marker_as_film + '" | series: ' + (JSON.stringify(ja) === JSON.stringify(jb) ? 'the same' : JSON.stringify(jb))); } }
// ---- Step 4: one vocabulary for the path trace, on made-up folders
{ const D = path.join(W, 'vocabulary'); fs.rmSync(D, { recursive: true, force: true }); const cyd = path.join(D, 'work', 'f1', 'en', 'cy'), pl = path.join(D, 'work', 'f1', 'en', 'plates', 's1');
  for (const d of [path.join(cyd, 'shots'), path.join(cyd, 'tex'), pl, path.join(D, 'episodes', 'f1')]) fs.mkdirSync(d, { recursive: true });
  const HASH = ['h1', 'h2', 'h1', 'h3', 'h4', 'h4'], last = r => { try { return JSON.parse((r.stdout || '').trim().split('\n').pop()); } catch (e) { return null; } };
  fs.writeFileSync(path.join(D, 'project.json'), '{"work":"work"}'); fs.writeFileSync(path.join(cyd, 'set.json'), '{}'); fs.writeFileSync(path.join(cyd, 'tex', 't1.png'), Buffer.alloc(300, 5));
  fs.writeFileSync(path.join(cyd, 'shots', 's1.json'), JSON.stringify({ id: 's1', f0: 0, f1: 5, n: 6, slots: 1, hash: HASH })); fs.writeFileSync(path.join(cyd, 'shots', 's1.bin'), Buffer.alloc(6 * 80, 3));
  const T = require('../cycles/tiers.cjs'), Q = t => JSON.stringify(T.stamp(T.resolve(t), { provider: 'local' })), f = (k, d = pl) => path.join(d, 'f_0000' + k);
  const put = (k, h, o = {}) => { fs.mkdirSync(o.dir || pl, { recursive: true }); const b = f(k, o.dir); fs.writeFileSync(b + '.exr', Buffer.alloc(o.size || 9000, 10 + k)); if (o.passes) fs.writeFileSync(b + '.passes.exr', Buffer.alloc(30000, 20 + k)); if (o.q) fs.writeFileSync(b + '.q', Q(o.q)); fs.writeFileSync(b + '.h', h); };
  const HEAD = { version: 1, set: { geoms: 'g', tex: 't', defs: 'd', lights: 'l' }, lights: [], families: {}, albedo: 'Denoising Albedo', normal: 'Denoising Normal', marks: 'marks', samples: 64, noise: 0.02, scale: 100 };
  put(0, 'h1', { q: 'final', passes: true });      // right: stamped, with passes and its entry in the record
  put(1, 'old', { q: 'hero', passes: true });      // stamped with another hash (and a stale stamp and passes): not there, nothing to take its place
  put(3, 'h3', { size: 100, passes: true });       // too small to be a picture, and its passes file (which is big) is not a plate
  put(4, 'h4');                                    // right, traced before stamps: no .q, no passes
  put(5, 'old5', { q: 'hero', passes: true });     // to be replaced by a copy of frame 4, which has neither stamp nor passes
  fs.writeFileSync(path.join(pl, 'passes.json'), JSON.stringify({ ...HEAD, shot: 's1', f0: 0, n: 6, frames: { 0: { hash: 'h1', slots: 'sig0' }, 5: { hash: 'old5', slots: 'sig5' } } }));
  const small = path.join(D, 'work', 'f1', 'en', 'plates', '_tier_B'); put(0, 'h1', { dir: path.join(small, 's1'), q: 'B' });
  const man = (...a) => last(run(M.python, [...PY, path.join(ENGINE, 'cycles', 'manifest.py'), 'f1', 'en', '--project=' + D, ...a]));
  const m1 = man('--out=' + path.join(D, 'mf')), have1 = JSON.parse(fs.readFileSync(path.join(D, 'mf', 's1', 'manifest.json'), 'utf8')).have;
  need(m1 && m1.have === 2 && m1.frames === 6 && JSON.stringify(have1) === '[1,0,0,0,1,0]', 'manifest: two plates count (four passes files, one of them beside a picture too small to be one, and a reduced-size folder are in the plates folder and are not plates): ' + JSON.stringify(m1));
  need(m1 && m1.stamped === 1 && m1.unstamped === 1 && m1.passes === 1 && JSON.stringify(m1.qualities) === JSON.stringify([{ tier: 'final', samples: 64, noise: 0.02, scale: 100, frames: 1 }]),
    'manifest: the result line says what the plates that count were traced with (one stamped final, one without a stamp, one with its passes): ' + JSON.stringify(m1));
  const m2 = man('--out=' + path.join(D, 'mf_small'), '--plates=' + small);
  need(m2 && m2.have === 1 && m2.qualities.length === 1 && m2.qualities[0].tier === 'B' && m2.qualities[0].scale === 50 && !fs.existsSync(path.join(small, 's1', 'manifest.json')), 'manifest --plates: the frames of a reduced size are counted in their own folder: ' + JSON.stringify(m2));
  // rehome: frame 2 takes a copy of frame 0 (the same hash) with its stamp, its passes and its entry in the record;
  // frame 5 takes a copy of frame 4, which has no stamp and no passes, and keeps none of its own stale ones
  const rh = last(run(M.python, [...PY, path.join(ENGINE, 'cycles', 'rehome.py'), 'f1', 'en', '--project=' + D])), rec = JSON.parse(fs.readFileSync(path.join(pl, 'passes.json'), 'utf8')), same = (a, b) => fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));
  need(rh && rh.in_place === 2 && rh.rehomed === 2 && rh.to_trace === 2 && rh.stamps === 1 && rh.passes === 1 && rh.passes_left === 0, 'rehome counts: ' + JSON.stringify(rh));
  need(same(f(2) + '.exr', f(0) + '.exr') && fs.readFileSync(f(2) + '.h', 'utf8') === 'h1' && same(f(2) + '.q', f(0) + '.q') && same(f(2) + '.passes.exr', f(0) + '.passes.exr'), 'rehome: a frame\'s quality stamp and its passes move with it');
  need(JSON.stringify(rec.frames['2']) === JSON.stringify({ hash: 'h1', slots: 'sig0' }) && JSON.stringify(rec.frames['0']) === JSON.stringify({ hash: 'h1', slots: 'sig0' }) && rec.shot === 's1' && rec.n === 6 && JSON.stringify(rec.set) === JSON.stringify(HEAD.set),
    'rehome: the frame\'s entry in passes.json moves with it (so a variant can still recolour it): ' + JSON.stringify(rec.frames));
  need(same(f(5) + '.exr', f(4) + '.exr') && fs.readFileSync(f(5) + '.h', 'utf8') === 'h4' && !fs.existsSync(f(5) + '.q') && !fs.existsSync(f(5) + '.passes.exr') && rec.frames['5'] === undefined,
    'rehome: a frame replaced by a copy of an unstamped plate keeps no stale stamp, passes or record entry');
  need(fs.readFileSync(f(1) + '.h', 'utf8') === 'old' && fs.existsSync(f(1) + '.q') && fs.existsSync(f(1) + '.passes.exr'), 'rehome: a frame it has no plate for is left as it was');
  const m3 = man('--out=' + path.join(D, 'mf2'));
  need(m3 && m3.have === 4 && m3.stamped === 2 && m3.unstamped === 2 && m3.passes === 2, 'manifest after the rehome: ' + JSON.stringify(m3));
  // a stamp is three numbers (the readers' rule, cycles/tiers.py numbers()): one that begins with a byte order mark is
  // read; one that holds words for its numbers, one cut short and one that is not an object say nothing
  const q0 = fs.readFileSync(f(0) + '.q'), q2 = fs.readFileSync(f(2) + '.q');
  fs.writeFileSync(f(0) + '.q', Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), q0])); fs.writeFileSync(f(2) + '.q', JSON.stringify({ tier: 'hero', samples: '256', noise: '0.02', scale: '100' }));
  fs.writeFileSync(f(4) + '.q', '{"tier": "hero", "samples": 2'); fs.writeFileSync(f(5) + '.q', '[256, 0.02, 100]');
  const m4 = man('--out=' + path.join(D, 'mf3'));
  need(m4 && m4.have === 4 && m4.stamped === 1 && m4.unstamped === 3 && JSON.stringify(m4.qualities) === JSON.stringify([{ tier: 'final', samples: 64, noise: 0.02, scale: 100, frames: 1 }]),
    'manifest: a stamp with a byte order mark is read; words for numbers, a stamp cut short and a list are no stamps (no plate is counted as hero): ' + JSON.stringify(m4));
  fs.writeFileSync(f(0) + '.q', q0); fs.writeFileSync(f(2) + '.q', q2); fs.rmSync(f(4) + '.q'); fs.rmSync(f(5) + '.q');
  // request.py: the digest is the export's identity, the marker digest is the series'
  const RQ = 'import sys, json\nsys.path.insert(0, sys.argv[1]); sys.argv = sys.argv[:1]\nimport request as r\n';
  const dg = () => last(run(M.python, [...PY, '-c', RQ + 'cy = ' + JSON.stringify(cyd) + '\ndef t(f):\n    try: return f()\n    except Exception as e: return type(e).__name__ + ": " + str(e)\nprint(json.dumps(dict(d=t(lambda: r.digest(cy)), m=t(lambda: r.marker_digest(cy)))))', path.join(ENGINE, 'cycles')]));
  const d0 = dg(), bin = path.join(cyd, 'shots', 's1.bin'), tex = path.join(cyd, 'tex', 't1.png'), keep = fs.readFileSync(bin);
  const b2 = Buffer.from(keep); b2[100] ^= 1; fs.writeFileSync(bin, b2); const d1 = dg(); fs.writeFileSync(bin, keep); const d2 = dg();
  fs.appendFileSync(tex, Buffer.from([0])); const d3 = dg(); fs.rmSync(bin); const d4 = dg(); fs.writeFileSync(bin, keep);
  need(d0 && /^[0-9a-f]{64}$/.test(d0.d) && d1 && d1.d !== d0.d && d1.m === d0.m, 'request.digest: one bit changed in a shot\'s slots (.bin) changes the digest (the series\' marker digest, which never read the slots, stays): ' + JSON.stringify([d0, d1]));
  need(d2 && d2.d === d0.d && d3 && d3.d !== d0.d && d3.m === d0.m, 'request.digest: the same export gives the same digest, and a changed texture another');
  need(d4 && /^[0-9a-f]{64}$/.test(d4.d) && d4.d !== d3.d && d4.d !== d0.d && d4.m === d0.m, 'request.digest: an export that lacks a shot\'s slots is another export (and still has a digest: a pack of some shots keeps the other shots\' hashes only): ' + JSON.stringify(d4));
  // the digest again, worked out here from its recipe ('export 2', what is said of a shot without slots, then each file's
  // name and sha256: set.json, the shots, their slots, tex, assets), with names in upper and lower case. The order is the
  // names' own (Z before s), on every system: sorted paths fold the case on Windows only, and one export had two digests
  { const extra = [['shots', 'Z.json', JSON.stringify({ id: 'Z', f0: 0, f1: 0, n: 1, slots: 1, hash: ['z'] })], ['tex', 'Zeta.png', 'zeta'], ['tex', 'beta.png', 'beta'], ['assets', 'Alpha.jpg', 'alpha'], ['assets', 'alpha2.jpg', 'alpha2']];
    for (const [d, n, text] of extra) { fs.mkdirSync(path.join(cyd, d), { recursive: true }); fs.writeFileSync(path.join(cyd, d, n), text); }
    const names = d => fs.readdirSync(path.join(cyd, d)).filter(n => fs.statSync(path.join(cyd, d, n)).isFile()).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)), h = crypto.createHash('sha256'); h.update('export 2\0');
    const shots = names('shots').filter(n => n.endsWith('.json')), files = [['set.json', path.join(cyd, 'set.json')], ...shots.map(n => ['shots/' + n, path.join(cyd, 'shots', n)])];
    for (const n of shots) { const bn = n.slice(0, -5) + '.bin'; if (fs.existsSync(path.join(cyd, 'shots', bn))) files.push(['shots/' + bn, path.join(cyd, 'shots', bn)]); else h.update('shots/' + bn + ' is not there\0'); }
    for (const d of ['tex', 'assets']) for (const n of names(d)) files.push([d + '/' + n, path.join(cyd, d, n)]);
    for (const [name, file] of files) { h.update(name); h.update('\0'); h.update(crypto.createHash('sha256').update(fs.readFileSync(file)).digest()); }
    const want = h.digest('hex'), got = dg(), order = files.map(x => x[0]).join(' ');
    need(got && got.d === want && /shots\/Z\.json shots\/s1\.json/.test(order) && /tex\/Zeta\.png tex\/beta\.png/.test(order), 'request.digest: the digest is its recipe, with the files in the order of their names as written (the same on Windows, Linux and macOS): ' + JSON.stringify([got, want, order]));
    for (const [d, n] of extra) fs.rmSync(path.join(cyd, d, n)); }
  // the digest's memory (<cy>/digest.cache.json): big files only, by folder, name, size and time; never a file younger
  // than three seconds; and what the memory holds is used only when it is a hash
  { const big = path.join(cyd, 'tex', 'big.png'), twin = path.join(cyd, 'assets', 'big.png'), cfile = path.join(cyd, 'digest.cache.json'), T0 = Math.floor(Date.now() / 1000) - 60;
    const mem = () => { try { return JSON.parse(fs.readFileSync(cfile, 'utf8')); } catch (e) { return null; } }, B1 = Buffer.alloc(5 << 20, 7), B2 = Buffer.alloc(5 << 20, 8), B3 = Buffer.from(B1); B3[1000] ^= 1;
    fs.mkdirSync(path.dirname(twin), { recursive: true }); fs.writeFileSync(big, B1); fs.writeFileSync(twin, B2); fs.utimesSync(big, T0, T0); fs.utimesSync(twin, T0, T0); fs.rmSync(cfile, { force: true });
    const c1 = dg(), m1c = mem() || {}, c2 = dg(), k1 = Object.keys(m1c).sort();
    need(c1 && c2 && /^[0-9a-f]{64}$/.test(c1.d) && c2.d === c1.d && k1.length === 2 && /^assets\/big\.png\|5242880\|\d+$/.test(k1[0]) && /^tex\/big\.png\|5242880\|\d+$/.test(k1[1]) && k1.every(k => /^[0-9a-f]{64}$/.test(m1c[k])) && m1c[k1[0]] !== m1c[k1[1]],
      'request.digest: two big files of one name, one size and one time in two folders are remembered apart, and the digest from memory is the digest: ' + JSON.stringify([c1, c2, k1]));
    fs.writeFileSync(cfile, JSON.stringify({ [k1[0]]: 123, [k1[1]]: 'zz' })); const c3 = dg(); fs.writeFileSync(cfile, '[1, 2'); const c3b = dg();
    need(c3 && c3.d === c1.d && c3b && c3b.d === c1.d && Object.keys(mem() || {}).length === 2, 'request.digest: a memory that holds something else than a hash, or cannot be read, is passed over and written again: ' + JSON.stringify([c3, c3b]));
    fs.writeFileSync(big, B3); fs.utimesSync(big, T0 + 7, T0 + 7); const c4 = dg();
    need(c4 && /^[0-9a-f]{64}$/.test(c4.d) && c4.d !== c1.d, 'request.digest: one bit changed in a big file, at the same size and with another time, changes the digest');
    // a young file (its time is set one second ahead, so that a slow run cannot let it settle): hashed, not remembered;
    // so a second write at the same size that the disk's clock gives the SAME time is still seen
    const T1 = Math.floor(Date.now() / 1000) + 1; fs.writeFileSync(big, B1); fs.utimesSync(big, T1, T1); const c5 = dg(), m5 = Object.keys(mem() || {});
    fs.writeFileSync(big, B3); fs.utimesSync(big, T1, T1); const c6 = dg();
    need(c5 && c5.d === c1.d && !m5.some(k => k.startsWith('tex/big.png|')) && m5.some(k => k.startsWith('assets/big.png|')) && c6 && c6.d === c4.d,
      'request.digest: a file changed less than three seconds ago is not remembered, so a second write at the same size and the same time is seen: ' + JSON.stringify([c5, c6, m5]));
    // a memory that cannot be written (here a FOLDER has its name; the same for a file another program holds, or an
    // export that may not be written to): nothing is remembered, nothing fails, and no half-written file stays behind
    fs.rmSync(cfile, { force: true }); fs.mkdirSync(cfile); const c7 = dg(), left = fs.readdirSync(cyd).filter(n => /\.tmp$/.test(n)); fs.rmdirSync(cfile);
    need(c7 && c7.d === c6.d && left.length === 0, 'request.digest: a memory that cannot be written costs nothing but the memory (the digest is the digest, no .tmp file is left in the export): ' + JSON.stringify([c7, left]));
    fs.rmSync(big); fs.rmSync(twin); }
  // Blender: --blender, then machine.json, and nowhere else
  const nowhere = path.join(D, 'no', 'such', 'blender');
  const bq = last(run(M.python, [...PY, '-c', RQ + 'def t(f):\n    try: return f()\n    except Exception as e: return type(e).__name__ + ": " + str(e)\nprint(json.dumps(dict(named=t(lambda: r.blender(dict(blender=' + JSON.stringify(nowhere) + '))), machine=t(lambda: r.blender()))))', path.join(ENGINE, 'cycles')]));
  const reqSrc = fs.readFileSync(path.join(ENGINE, 'cycles', 'request.py'), 'utf8');
  need(bq && /^RuntimeError: Blender not found .*machine\.json/.test(bq.named) && !/expanduser|\.raea|~\//.test(reqSrc), 'request.blender: a Blender that is not where it was named is an error that says machine.json; no path under a user\'s folder is tried: ' + JSON.stringify(bq));
  need(bq && (bq.machine === M.blender || (!M.blender && bq.machine === 'blender') || /^RuntimeError/.test(bq.machine)), 'request.blender: without --blender the program is machine.json\'s: ' + JSON.stringify(bq));
  summary.step4 = { manifest: m1, manifest_small: m2 && { have: m2.have, tier: m2.qualities[0] && m2.qualities[0].tier }, rehome: rh, digest_follows_slots_and_textures: !!(d1 && d0 && d1.d !== d0.d && d3.d !== d0.d), blender: bq };
  say('vocabulary: manifest ' + (m1 && m1.have) + ' plates (' + (m1 && m1.stamped) + ' stamped, ' + (m1 && m1.unstamped) + ' not, ' + (m1 && m1.passes) + ' with passes); rehome moved ' + (rh && rh.stamps) + ' stamp and ' + (rh && rh.passes) + ' passes file; the digest follows the slots and the textures; Blender from machine.json only'); }
// ---- Step 4b: a library material in view without its scan: the export fails before any trace, with the file's name.
// The series' assets are copied into proof/work and ONE scan is left out; the series itself is only read.
{ const D = path.join(W, 'noscan'); fs.rmSync(D, { recursive: true, force: true }); fs.mkdirSync(D, { recursive: true });
  const GONE = 'concrete_floor_worn_001_disp.jpg', [ep, lang] = EPS[0];      // a scan only the path tracer reads (the page reads the floor's diff and rough, and fails by itself without them)
  fs.cpSync(path.join(SER, 'assets'), path.join(D, 'assets'), { recursive: true, filter: src => path.basename(src) !== GONE });
  const cfg = { ...C, _: 'Written by proof/plates.cjs: the series, with a copy of its assets that lacks one scan.', root: path.relative(D, SER).split(path.sep).join('/'), work: 'work', assets: 'assets', standard: path.resolve(H, C.standard), scripts: undefined, plates: undefined };
  fs.writeFileSync(path.join(D, 'project.json'), JSON.stringify(cfg, null, 1));
  const r = run(process.execPath, [path.join(ENGINE, 'cycles', 'export.cjs'), ep, '--lang=' + lang, '--project=' + path.join(D, 'project.json'), '--max=2'], { cwd: ENGINE });
  let line = null; try { line = JSON.parse((r.stdout || '').trim().split('\n').pop()); } catch (e) { }
  const err = (line && line.error) || '';
  need(r.status === 1 && new RegExp('the scan ' + GONE.replace(/\./g, '\\.') + ' is not in .*tex.*the material "(concrete|floor)" needs it .*in view in shot \\S+, frame \\d+').test(err), 'export: a material in view without its scan must fail with the file\'s name: exit ' + r.status + ' ' + (err || (r.stderr || '').slice(-300)));
  const shots = fs.existsSync(path.join(D, 'work', ep, lang, 'cy', 'shots')) ? fs.readdirSync(path.join(D, 'work', ep, lang, 'cy', 'shots')) : [];
  need(!shots.some(n => /\.tmp$/.test(n)) && shots.filter(n => n.endsWith('.json')).length < Object.keys(readShots(cyOf(ep, lang, path.join(H, 'work')))).length, 'export: the failed export must not leave a whole set of shots behind (' + shots.length + ' files)');
  summary.step4.scan = { left_out: GONE, exit: r.status, error: err.slice(0, 200) }; say('export without ' + GONE + ': exit ' + r.status + ', ' + err.slice(0, 170)); }
// ---- Step 5 (second integration): the film's clock for plates, and the audit's reading of the quality stamps. Made-up folders, no Blender.
//   a film whose voice has a breath is longer than its world; a film second names a plate only through the page's own map (cycles/clock.py)
//   cycles/manifest.py --window=a,b --complete means complete inside the window; cycles/audit.py traces again at the stamp's three numbers
{ const D = path.join(W, 'clock'); fs.rmSync(D, { recursive: true, force: true }); const last = r => { try { return JSON.parse((r.stdout || '').trim().split('\n').pop()); } catch (e) { return null; } };
  const cyd = path.join(D, 'work', 'f1', 'en', 'cy'), ep = path.join(D, 'episodes', 'f1', 'en'); for (const d of [path.join(cyd, 'shots'), ep]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(D, 'project.json'), '{"work":"work"}'); fs.writeFileSync(path.join(cyd, 'set.json'), '{}');
  // the world: s1 is 0 to 2 s (frames 0 to 59), s2 is 2 to 5 s (frames 60 to 149); the voice breathes 1 s after take A, which ends at 1.0 s
  const hashes = (n, t) => Array.from({ length: n }, (_, i) => t + i);
  fs.writeFileSync(path.join(cyd, 'shots', 's1.json'), JSON.stringify({ id: 's1', t0: 0, t1: 2, f0: 0, f1: 59, n: 60, slots: 1, hash: hashes(60, 'a') })); fs.writeFileSync(path.join(cyd, 'shots', 's1.bin'), Buffer.alloc(60 * 80, 1));
  fs.writeFileSync(path.join(cyd, 'shots', 's2.json'), JSON.stringify({ id: 's2', t0: 2, t1: 5, f0: 60, f1: 149, n: 90, slots: 1, hash: hashes(90, 'b') })); fs.writeFileSync(path.join(cyd, 'shots', 's2.bin'), Buffer.alloc(90 * 80, 2));
  const line = (id, part, start, end) => ({ id, part, start, end, text: id, words: [{ w: id, s: start, e: end }] });
  const TJ = { episode: 'f1', lang: 'en', head: 0, total: 6, fps: 30, frames: 180, pauses: [{ after: 'A', at: 1, dur: 1 }], world_total: 5, world_frames: 150, lines: [line('A', 's01', 0, 1), line('B', 's01', 2.5, 3.5), line('C', 's02', 4, 5)] };
  fs.writeFileSync(path.join(ep, 'time.json'), JSON.stringify(TJ));
  const put = (sid, k, h) => { const d = path.join(D, 'work', 'f1', 'en', 'plates', sid), b = path.join(d, 'f_' + String(k).padStart(5, '0')); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(b + '.exr', Buffer.alloc(9000, 7)); fs.writeFileSync(b + '.h', h); };
  for (let k = 0; k < 60; k++) put('s1', k, 'a' + k);
  for (let k = 0; k < 40; k++) put('s2', k, 'b' + k);      // s2 is traced to its frame 39 (world frame 99) and no further
  const CK = path.join(ENGINE, 'cycles'), py = code => last(run(M.python, [...PY, '-c', 'import sys, json\nsys.path.insert(0, ' + JSON.stringify(CK) + ')\nimport clock\n' + code]));
  const f = py('h, how = clock.find(' + JSON.stringify(cyd) + ', time_json=' + JSON.stringify(path.join(ep, 'time.json')) + ')\nprint(json.dumps(dict(holds=h, how=how.split(" ")[0], at=[clock.world_frame(h, x) for x in (0.5, 1.0, 1.5, 2.0, 2.5, 6.0)], win=[clock.window_frames(h, 0, 1), clock.window_frames(h, 2, 3), clock.window_frames(h, 4, 5)])))');
  need(f && f.how === 'time.json' && f.holds.length === 1 && f.holds[0].h === 30 && f.holds[0].P === 30 && f.holds[0].end === false, 'clock.find: a film with one breath of a second after take A has one hold: world frame 30 for 30 frames, placed on the shots of the export: ' + JSON.stringify(f));
  need(f && JSON.stringify(f.at) === '[15,30,30,30,45,150]', 'clock: film 0.5 s is world frame 15, 1.0 to 2.0 s (the breath) the held frame 30, 2.5 s (take B, 1 s late) frame 45, the film\'s end the world\'s last: ' + JSON.stringify(f && f.at));
  need(f && JSON.stringify(f.win) === '[[0,29],[30,59],[90,119]]', 'clock.window_frames: film 0 to 1 s shows world frames 0 to 29, 2 to 3 s frames 30 to 59 (the held one first), 4 to 5 s frames 90 to 119: ' + JSON.stringify(f && f.win));
  const flow = py('print(json.dumps(clock.window_frames([dict(flow=True, wa=52, Df=38, P=15, k=30/38)], 62/30, 63/30)))');
  need(JSON.stringify(flow) === '[60,61]', 'a one-frame window inside a flowing breath needs both plates');
  // a partial export (--shots, --max) cannot give the film's clock: it is refused, not built from the shots that happen to be there (156.03 s gave world frame 4485, the page says 3993)
  { const part = path.join(D, 'partial', 'work', 'f1', 'en', 'cy'); fs.rmSync(path.join(D, 'partial'), { recursive: true, force: true }); fs.mkdirSync(path.join(part, 'shots'), { recursive: true });
    const only = path.join(part, 'only_s2'); fs.mkdirSync(path.join(only, 'shots'), { recursive: true }); fs.copyFileSync(path.join(cyd, 'shots', 's2.json'), path.join(only, 'shots', 's2.json'));
    const cut = path.join(part, 'cut_s1'); fs.mkdirSync(path.join(cut, 'shots'), { recursive: true }); fs.copyFileSync(path.join(cyd, 'shots', 's2.json'), path.join(cut, 'shots', 's2.json'));
    fs.writeFileSync(path.join(cut, 'shots', 's1.json'), JSON.stringify({ id: 's1', t0: 0, t1: 2, f0: 0, f1: 9, n: 10, slots: 1, hash: hashes(10, 'a') }));
    const tj = path.join(ep, 'time.json'), pf = (dir, extra = '') => py('h, how = clock.find(' + JSON.stringify(dir) + ', time_json=' + JSON.stringify(tj) + extra + ')\nprint(json.dumps(dict(h=h, how=how)))');
    const a = pf(only), b = pf(cut), c = pf(cyd);
    need(a && a.h === null && /^the export is partial/.test(a.how) && /--clock/.test(a.how), 'clock.find: an export of s2 alone (the breath is in s1) is refused as partial and names --clock: ' + JSON.stringify(a));
    need(b && b.h === null && /^the export is partial \(shot s1 holds only part/.test(b.how), 'clock.find: an export cut short by --max (s1 has 10 frames of its 60) is refused as partial: ' + JSON.stringify(b));
    need(c && c.h && c.h.length === 1 && c.h[0].h === 30, 'clock.find: the whole export still gives its one hold: ' + JSON.stringify(c));
    // a facts.json of the whole film beside a partial export is the film's clock: the same world frames as the whole export
    fs.writeFileSync(path.join(part, 'facts.json'), JSON.stringify({ shots: [{ id: 's1', t0: 0, t1: 2, f0: 0, f1: 59 }, { id: 's2', t0: 2, t1: 5, f0: 60, f1: 149 }], holds: [{ h: 30, P: 30, F0: 30, id: 's1', end: false, after: 'A' }] }));
    const d = pf(only); need(d && d.h && d.h.length === 1 && d.h[0].h === 30 && /^facts /.test(d.how), 'clock.find: the film\'s facts.json beside a partial export gives the whole clock: ' + JSON.stringify(d));
    const changed = path.join(part, 'changed.json');
    fs.writeFileSync(changed, JSON.stringify({ ...TJ, lines: [line('A', 's01', 0, 1.2), ...TJ.lines.slice(1)] }));
    const moved = pf(only, ', clock=' + JSON.stringify(changed));
    need(moved && (!moved.h || moved.h[0].h === 36), 'an old cached hold cannot override the current clock');
    const rs2 = fs.readFileSync(path.join(ENGINE, 'cycles', 'render.py'), 'utf8'); need(/_how\.startswith\(_ck\.PARTIAL\)[^\n]*\n?[^\n]*sys\.exit\(1\)/.test(rs2) || /--times refused/.test(rs2), 'render.py --times: refuses (exit 1) when the clock is partial'); }
  const man = (...a) => run(M.python, [...PY, path.join(ENGINE, 'cycles', 'manifest.py'), 'f1', 'en', '--project=' + D, '--out=' + path.join(D, 'mf'), ...a]), w1 = man('--window=0,1', '--complete'), w2 = man('--window=2,3', '--complete'), w3 = man('--window=4,5', '--complete'), w0 = man('--complete'), wn = man();
  need(w1.status === 0 && last(w1).window.have === 30 && last(w1).window.frames === 30 && JSON.stringify(last(w1).window.world_frames) === '[0,29]', 'manifest --window=0,1 --complete: complete inside the window (30 of 30), exit 0: ' + w1.status + ' ' + (w1.stdout || '').slice(-200));
  need(w2.status === 0 && last(w2).window.have === 30, 'manifest --window=2,3 --complete: the window that begins in the breath is the held frame and the 29 after it, all there: ' + w2.status);
  need(w3.status === 1 && /inside the window: 10 of 30/.test(w3.stderr || '') && last(w3).window.have === 10 && last(w3).window.frames === 30, 'manifest --window=4,5 --complete: only the first 10 plates of that stretch are traced (s2 stops at its frame 39): exit 1 and it says 10 of 30: ' + w3.status + ' ' + (w3.stderr || '').slice(-120));
  need(w0.status === 1 && /Incomplete or changed export$/.test((w0.stderr || '').trim()) && last(wn) && last(wn).have === 100 && last(wn).frames === 150 && !('window' in last(wn)), 'manifest without --window: as before (whole film, 100 of 150, no window in the line, --complete exits 1): ' + w0.status);
  fs.renameSync(path.join(ep, 'time.json'), path.join(ep, 'time.off')); const wx = man('--window=0,1', '--complete'); fs.renameSync(path.join(ep, 'time.off'), path.join(ep, 'time.json'));
  need(wx.status !== 0 && /--window: no time\.json found/.test(wx.stderr || ''), 'manifest --window without any clock says so and does not guess: ' + (wx.stderr || '').trim().split('\n').pop());
  const wb = man('--window=3,1'); need(wb.status !== 0 && /from < to/.test(wb.stderr || ''), 'manifest --window=3,1 is refused: ' + (wb.stderr || '').trim().split('\n').pop());
  const s2 = path.join(cyd, 'shots', 's2.json'), original = JSON.parse(fs.readFileSync(s2));
  fs.writeFileSync(path.join(cyd, 'timeline.json'), JSON.stringify([JSON.parse(fs.readFileSync(path.join(cyd, 'shots', 's1.json'))), original].map(s => ({ ...s, cycles: true }))));
  fs.writeFileSync(s2, JSON.stringify({ ...original, partial: true, n: 1, f1: 60, hash: ['b0'] }));
  need(man('--complete').status === 1 && man('--complete', '--window=3,3.03').status === 0 && man('--complete', '--window=3,3.1').status === 1,
    'a shortened shot can only satisfy a window it covers');
  fs.writeFileSync(s2, JSON.stringify(original));
  fs.mkdirSync(path.join(cyd, 'inputs')); fs.writeFileSync(path.join(cyd, 'inputs', 's2.json'), JSON.stringify(Array(90).fill('current')));
  fs.writeFileSync(path.join(cyd, '..', 'plates', 's2', 'f_00000.inputs'), 'old');
  need(last(man()).have === 99, 'a stale picture or light record invalidates just its plate, old plates without records still count');
  // the page's own holds, flowing breaths included: the film of explicador_ania (73 breaths, 17,701 film frames, 15,163 world frames), where it is
  const X = path.resolve(ENGINE, '..', 'explicador_ania'), XW = path.join(X, 'work', 'piloto_s06', 'e01_metodo', 'es');
  if (fs.existsSync(path.join(XW, 'facts.json')) && fs.existsSync(path.join(X, 'episodes', 'e01_metodo', 'es', 'time.json'))) {
    const g = py('T = json.load(open(' + JSON.stringify(path.join(X, 'episodes', 'e01_metodo', 'es', 'time.json')) + ', encoding="utf-8")); F = json.load(open(' + JSON.stringify(path.join(XW, 'facts.json')) + ', encoding="utf-8"))\nh = clock.holds_from(T, F["shots"])\nbad = [i for i, (a, b) in enumerate(zip(h, F["holds"])) if any(a.get(k) != b[k] and not (isinstance(b[k], float) and abs(a[k] - b[k]) < 1e-9) for k in b)]\nprint(json.dumps(dict(n=len(h), m=len(F["holds"]), bad=bad, flows=sum(1 for x in h if x.get("flow")), end=clock.world_frame(h, T["total"] - 1 / 30), world=T["world_frames"], win=clock.window_frames(h, 156, 171.8))))');
    need(g && g.n === 73 && g.m === 73 && g.bad.length === 0 && g.flows > 0, 'clock.holds_from: the 73 holds the page measured for explicador_ania (flowing breaths among them: ' + (g && g.flows) + ') are the very ones computed from time.json and the shots: ' + JSON.stringify(g));
    need(g && g.end === g.world - 1 && JSON.stringify(g.win) === '[3991,4398]', 'clock: the last film frame is the last world frame (' + (g && g.end) + ' of ' + (g && g.world) + '), and the pilot\'s stretch 156 to 171.8 s is world frames 3991 to 4398 (the plates of its two shots): ' + JSON.stringify(g && g.win));
  } else say('step 5: explicador_ania is not beside the engine: the 73 holds are not compared');
  // render.py --times goes through the clock (it traced nothing when it did not); the frames themselves are traced in proof/variant.cjs
  const rsrc = fs.readFileSync(path.join(ENGINE, 'cycles', 'render.py'), 'utf8').split('\r\n').join('\n'), rbelow = rsrc.slice(rsrc.indexOf(MARK));
  need(/TIMES_WORLD/.test(rbelow) && /_ck\.world_frame\(_holds, float\(x\)\)/.test(rbelow) && /ks = \[wf - SH\['f0'\] for wf in TIMES_WORLD/.test(rbelow) && !/round\(float\(x\) \* 30\) - SH/.test(rsrc) && /--clock/.test(rbelow), 'render.py --times: the film seconds go through cycles/clock.py to world frames (below the hashed line, --clock names the file), no longer straight to frame numbers');
  // audit.py: the stamp's three numbers (samples, noise, scale), a stamp with a byte order mark, a variant left out, a line without its picture
  const A = path.join(W, 'audit'); fs.rmSync(A, { recursive: true, force: true }); const acy = path.join(A, 'work', 'f1', 'en', 'cy'), apl = path.join(A, 'work', 'f1', 'en', 'plates', 's1');
  for (const d of [path.join(acy, 'shots'), apl, path.join(A, 'episodes', 'f1')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(A, 'project.json'), '{"work":"work"}'); fs.writeFileSync(path.join(acy, 'set.json'), '{}'); fs.writeFileSync(path.join(acy, 'shots', 's1.json'), JSON.stringify({ id: 's1', f0: 0, f1: 3, n: 4, slots: 1, hash: ['x0', 'x1', 'x2', 'x3'] })); fs.writeFileSync(path.join(acy, 'shots', 's1.bin'), Buffer.alloc(4 * 80, 1));
  const ap = (k, h, q, exr = true) => { const b = path.join(apl, 'f_0000' + k); if (exr) fs.writeFileSync(b + '.exr', Buffer.alloc(9000, 5)); fs.writeFileSync(b + '.h', h); if (q) fs.writeFileSync(b + '.q', q); };
  ap(0, 'x0', '\ufeff' + JSON.stringify({ tier: 'custom', samples: 16, noise: 0.05, scale: 50 }));      // a stamp another tool wrote with a byte order mark, traced at half size
  ap(1, 'x1', JSON.stringify({ tier: 'variant', samples: 64, noise: 0.02, scale: 100, variant: { theme: 'copper' } }));      // recoloured from other plates: not a trace
  ap(2, 'x2', JSON.stringify({ tier: 'final', samples: 64, noise: 0.02, scale: 100 }), false);      // its line is there and its picture is not
  const log = path.join(A, 'blender.log'), fake = path.join(A, process.platform === 'win32' ? 'blender.cmd' : 'blender.sh');
  fs.writeFileSync(fake, process.platform === 'win32' ? '@echo %* >> "' + log + '"\r\n@exit /b 0\r\n' : '#!/bin/sh\necho "$@" >> "' + log + '"\nexit 0\n'); if (process.platform !== 'win32') fs.chmodSync(fake, 0o755);
  const stale = path.join(acy, '..', 'audit', 's1'); fs.mkdirSync(stale, { recursive: true }); fs.copyFileSync(path.join(apl, 'f_00000.exr'), path.join(stale, 'f_00000.exr'));
  const au = run(M.python, [...PY, path.join(ENGINE, 'cycles', 'audit.py'), 'f1', 'en', '--project=' + A, '--blender=' + fake, '--per=4'], { cwd: ENGINE }), al = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\r?\n/) : [], aj = last(au);
  need(au.status === 1 && aj && aj.suspect === 1 && al.length === 1 && /--python-exit-code 1/.test(al[0]), 'audit refuses an old reference when the new one was never made');
  need(al.length === 1 && /--frames=0:0/.test(al[0]) && /--samples=16\b/.test(al[0]) && /--noise=0\.05\b/.test(al[0]) && /--scale=50\b/.test(al[0]) && /--plain-folders/.test(al[0]), 'audit: a plate\'s stamp (written with a byte order mark, at half size) is read: the retrace asks for its samples, noise and scale, in the audit folder\'s plain shot folder: ' + JSON.stringify(al) + ' ' + (au.stderr || '').slice(-200));
  need(aj && aj.variants_skipped === 1 && al.length === 1, 'audit: a variant frame (not a trace) and a frame whose .h has no picture are not audited: ' + JSON.stringify(aj));
}
const ok = fails.length === 0;
console.log(JSON.stringify({ ok, checks: nchecks, ...summary, fails }));
say(ok ? 'PLATES PROOF OK' + (summary.step2 === 'ready, not run' || (typeof summary.step2 === 'string') ? ' (step 2 GPU trace: ready, not run)' : '') : 'PLATES PROOF FAILED: ' + fails.length + ' problems');
process.exit(ok ? 0 : 1);
