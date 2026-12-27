"""Audits path-traced plates against a clean re-trace: is a frame on disk what a fresh Blender session makes of the same frame?
    python cycles/audit.py <ep> [lang] [--project=..] [--blender=path] [--per=1] [--shots=a,b] [--samples=64] [--hero=<shot>:96,<shot>:96] [--device=OPTIX|CPU]
For every shot that has stamped plates it takes --per frames (spread over the shot, the last one included), traces each ALONE
in a new Blender session (so nothing an earlier shot or frame did can be carried over) into <work>/<ep>/<lang>/audit/, and compares
it with the plate on disk in display space. Same machine and samples give the same noise, so a sound frame differs by almost
nothing (cloud against local: about 0.0003 mean, under 0.2 % of pixels over 0.1). A frame is SUSPECT when more than 1 % of its
pixels differ by more than 0.1 or the means differ by more than 3 %. A plate that carries a quality stamp (f_<k>.q) is traced
again at the samples and the noise threshold its stamp names. A plate without one (traced before stamps existed) takes the
samples of the film's queue marker (<episodes>/<ep>/READY_FOR_FARM, or <farm_queue>/<ep>.json when project.json names a
farm_queue folder) when it is JSON, else --samples, else the default tier of cycles/tiers.json.
Writes <work>/<ep>/<lang>/audit/audit.tsv; exits 1 if any frame is suspect. The re-trace uses the GPU unless --device=CPU.
Blender is found in machine.json ("blender"); the last line on stdout is a JSON summary."""
import json, os, subprocess, sys, tempfile
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [here, os.path.join(os.path.dirname(here), 'tools')]      # python -I does not look beside the script
import settings
import tiers, plate_inputs
from request import plates_dir, cy_dir, blender
P = settings.project(); a = settings.pos; o = settings.opt; ENGINE = settings.ENGINE
ep = a[0]; lang = a[1] if len(a) > 1 else 'en'; B = os.path.join(P.work, ep, lang); CY = str(cy_dir(P, ep, lang)); PL = str(plates_dir(P, ep, lang)); AU = os.path.join(B, 'audit'); os.makedirs(AU, exist_ok=True)
BL = blender(o); per = int(o.get('per', 1)); S0 = int(o.get('samples') or tiers.resolve(tiers.default())['samples']); hero = dict((h.split(':')[0], int(h.split(':')[1])) for h in o.get('hero', '').split(',') if ':' in h)
queues = [P.ep(ep, 'READY_FOR_FARM')]
if P.cfg.get('farm_queue'): queues.insert(0, os.path.join(P.here, P.cfg['farm_queue'], ep + '.json'))
for q in queues:
    try: J = json.load(open(q)); S0 = int(J.get('samples', S0)); hero = {**J.get('hero', {}), **hero}; PL = os.path.join(P.root, J['plates']) if J.get('plates') else PL
    except Exception: pass      # a marker that is not JSON (a plain note) says nothing about samples
CMP = '''import sys, numpy as np, OpenImageIO as oiio
a = sys.argv[sys.argv.index('--') + 1:]
def load(p): i = oiio.ImageInput.open(p); x = i.read_image('float'); i.close(); return np.asarray(x)[..., :3]
A, B = load(a[0]), load(a[1]); d = lambda x: np.clip(x * 1.5, 0, 1) ** (1 / 2.2); D = np.abs(d(A) - d(B))
print('AUDIT %.5f %.5f %.5f %.3f' % (A.mean(), B.mean(), D.mean(), 100 * (D.max(-1) > .1).mean()))
'''
rows = []; bad = 0
def stamp(sid, k, root=PL):
    """The frame's quality stamp (f_<k>.q) as render.py, the farm and variant.py write it, or None when it is not there or says nothing.
    Read as UTF-8 with or without a byte order mark (another tool's stamp may have one), and by the readers' own rule: three numbers."""
    try: q = json.load(open(os.path.join(root, sid, 'f_%05d.q' % k), encoding='utf-8-sig'))
    except (OSError, ValueError): return None
    return q if isinstance(q, dict) and tiers.numbers(q) is not None else None
def quality(sid, k):                 # what the plate was traced with: its own stamp first (samples, noise AND scale: a plate traced at 50 % is compared with a trace at 50 %), else the marker's samples
    q = stamp(sid, k)
    if q is None: return ['--samples=%d' % hero.get(sid, S0)]
    smp, noise, scale = tiers.numbers(q)
    return ['--samples=%d' % smp, '--noise=%s' % noise] + (['--scale=%d' % scale, '--plain-folders'] if scale != 100 else [])      # --plain-folders: the retrace lands in <audit>/<shot>, whatever its size
variants = 0
for f in sorted(os.listdir(os.path.join(CY, 'shots'))):
    if not f.endswith('.json'): continue
    SH = json.load(open(os.path.join(CY, 'shots', f))); sid = SH['id']
    if o.get('shots') and sid not in o['shots'].split(','): continue
    inputs = plate_inputs.expected(CY, SH)
    def there(k):      # the frame is there only with its picture: a .h without a whole .exr is a line without its file
        e = os.path.join(PL, sid, 'f_%05d' % k)
        return os.path.exists(e + '.h') and open(e + '.h').read().strip() == SH['hash'][k] and os.path.exists(e + '.exr') and os.path.getsize(e + '.exr') > 5000 and plate_inputs.matches(e, inputs[k])
    have = [k for k in range(SH['n']) if there(k)]
    isv = [k for k in have if (stamp(sid, k) or {}).get('tier') == 'variant']; variants += len(isv); have = [k for k in have if k not in isv]      # a variant (cycles/variant.py) is recoloured from other plates, not traced: it is not what a clean trace makes
    if not have: continue
    pick = sorted({have[min(len(have) - 1, round((i + 1) * len(have) / per) - 1)] for i in range(per)})
    for k in pick:
        with tempfile.TemporaryDirectory(dir=AU) as ref:
            cmd = [BL, '-b', '--python-exit-code', '1', '-P']
            r = subprocess.run(cmd + [os.path.join(ENGINE, 'cycles', 'render.py'), '--', CY, ref, sid, '--frames=%d:%d' % (k, k)] + quality(sid, k) + (['--device=' + o['device']] if o.get('device') else []), capture_output=True, text=True)
            b = os.path.join(ref, sid, 'f_%05d' % k); e2 = b + '.exr'
            want = tiers.numbers(stamp(sid, k)) or (int(hero.get(sid, S0)), .02, 100)
            if (r.returncode or not os.path.isfile(e2) or os.path.getsize(e2) <= 5000 or not os.path.isfile(b + '.h') or open(b + '.h').read().strip() != SH['hash'][k]
                    or tiers.numbers(stamp(sid, k, ref)) != want or plate_inputs.recorded(b) != inputs[k]):
                rows.append((sid, k, 'NOT TRACED', '', '', '')); bad += 1; print(sid, k, 'could not be traced again:', (r.stdout + r.stderr)[-300:], file=sys.stderr); continue
            script = os.path.join(ref, 'compare.py')
            with open(script, 'w') as stream: stream.write(CMP)
            c = subprocess.run(cmd + [script, '--', os.path.join(PL, sid, 'f_%05d.exr' % k), e2], capture_output=True, text=True)
            m = [l for l in c.stdout.split('\n') if l.startswith('AUDIT')] if not c.returncode else []
        if not m: rows.append((sid, k, 'NOT COMPARED', '', '', '')); bad += 1; continue
        ma, mb, dm, pc = map(float, m[0].split()[1:]); sus = pc > 1.0 or abs(ma - mb) > .03 * max(ma, mb, 1e-6); bad += sus
        rows.append((sid, k, 'SUSPECT' if sus else 'ok', '%.5f' % ma, '%.5f' % mb, '%.5f' % dm, '%.3f' % pc)); print('%-10s frame %5d  %-7s plate mean %.4f, alone %.4f, mean difference %.5f, pixels over 0.1: %.3f %%' % (sid, k, 'SUSPECT' if sus else 'ok', ma, mb, dm, pc), file=sys.stderr, flush=True)
open(os.path.join(AU, 'audit.tsv'), 'w').write('shot\tframe\tverdict\tplate_mean\talone_mean\tmean_diff\tpct_over_0.1\n' + '\n'.join('\t'.join(str(x) for x in r) for r in rows) + '\n')
print('audited %d frames of %s: %d suspect%s' % (len(rows), ep, bad, ', %d variant frames left out' % variants if variants else ''), file=sys.stderr); print(json.dumps(dict(episode=ep, lang=lang, audited=len(rows), suspect=int(bad), variants_skipped=variants))); sys.exit(1 if bad else 0)
