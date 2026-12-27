"""One farm task on a machine: path-trace a frame range of one shot with the job's own render.py, then measure every frame.

    blender -b --python-exit-code 1 --log cycles --log-level info -P task.py -- <job>/cy <out dir> <shot> --frames=a:b --samples=64
            --noise=0.02 --scale=100 --device=OPTIX --farmtask=<task dir> [--tier=<name>] [--passes]

render.py is run unchanged (same process; it ignores --farmtask). --tier is the name render.py writes into each frame's stamp
(f_<k>.q, which it writes here as it does on a builder's PC); --passes makes it save f_<k>.passes.exr beside every frame and the
shot's passes.json. Afterwards this writes into <task dir>:
    stats.tsv   one line per frame: k, hash, sha256 of the .exr, bytes, width, height, mean, max, min, non-finite and, with --passes,
                the sha256 and the bytes of the frame's passes file
    files.txt   the .exr paths relative to <out dir>, for tar
    DONE        json: frames, rendered, seconds per frame, device, the quality it was traced at (tier, samples, noise, scale), passes,
                Blender's version, denoiser device (null when the log does not name one: the controller books that as unverified)
    FAIL        the traceback
It fails, loudly, when
  - the Cycles device is not the GPU asked for (it would have rendered on the CPU), or
  - the denoiser ran on the CPU: same picture, 5.6 s a frame instead of 0.13 s (lab/RECOMMENDATION.md). Cycles names it in its log
    ("Denoising on: <device> [") which the agent asks for with --log cycles. EVERY such line of this task's own log is read (a CPU
    on any frame fails the task, not only on the last), after Blender's own output is flushed to the log, or
  - with --passes, a frame has no passes file.
The controller checks the sha256 after the transfer, so what is measured here holds for the file it received.
"""
import sys, os, json, re, time, hashlib, traceback
argv = sys.argv[sys.argv.index('--') + 1:]
pos = [a for a in argv if not a.startswith('--')]
opt = dict((a[2:].split('=', 1) + [True])[:2] for a in argv if a.startswith('--'))
CY, OUT, SHOT, T = os.path.abspath(pos[0]), os.path.abspath(pos[1]), pos[2], opt['farmtask']
RENDER = os.path.join(os.path.dirname(CY), 'render.py')
t0 = time.time()


def stats(path):
    try:
        import OpenImageIO as oiio
        b = oiio.ImageBuf(path)
        s = b.spec()
        st = oiio.ImageBufAlgo.computePixelStats(b)
        n = min(3, s.nchannels)
        return s.width, s.height, sum(st.avg[:n]) / n, max(st.max[:n]), min(st.min[:n]), sum(st.nancount[:n]) + sum(st.infcount[:n])
    except ImportError:
        import bpy, numpy as np
        im = bpy.data.images.load(path)
        w, h = im.size
        a = np.empty(w * h * 4, np.float32)
        im.pixels.foreach_get(a)
        bpy.data.images.remove(im)
        a = a.reshape(-1, 4)[:, :3]
        return w, h, float(a.mean()), float(a.max()), float(a.min()), int((~np.isfinite(a)).sum())


def flush_log():
    """Blender writes Cycles' log through C's buffered output, which goes to this task's log file: what is still in the buffer is
    written out before the log is read. Windows (the C runtime Blender uses), Linux and macOS (the process's own C library)."""
    sys.stdout.flush(); sys.stderr.flush()
    try:
        import ctypes
        (ctypes.CDLL('ucrtbase') if os.name == 'nt' else ctypes.CDLL(None)).fflush(None)
    except Exception:
        pass


def denoise_devices():
    """Every device Cycles' own log says it denoised on, in the order met, each once. Empty when the log does not say."""
    flush_log()
    try:
        text = open(os.path.join(T, 'log'), encoding='utf-8', errors='replace').read()
    except OSError:
        return []
    return list(dict.fromkeys(re.findall(r'Denoising on: (.*?) \[', text)))


try:
    ns = {'__name__': '__main__', '__file__': RENDER}
    exec(compile(open(RENDER).read(), RENDER, 'exec'), ns)
    want = opt.get('device', 'OPTIX')
    used = [d.name for d in ns['prefs'].devices if d.use and d.type == want]
    if want != 'CPU' and (ns['cy_'].device != 'GPU' or ns['prefs'].compute_device_type != want or not used):
        raise RuntimeError('no %s device: this would have rendered on the CPU' % want)
    dns = denoise_devices()
    dn = dns[-1] if dns else None
    on_cpu = [d for d in dns if re.search(r'\bCPU\b', d, re.I)]
    if want != 'CPU' and on_cpu:
        raise RuntimeError('the denoiser ran on the CPU (%s): a frame would take 5.6 s instead of 0.13 s. Fix the machine (driver, Blender build) and try again' % on_cpu[0])
    passes = bool(opt.get('passes'))
    SH = json.load(open(os.path.join(CY, 'shots', SHOT + '.json')))
    a, b = (opt['frames'].split(':') + [''])[:2]
    k0 = int(a) if a else 0
    k1 = min(int(b) if b else SH['n'] - 1, SH['n'] - 1)
    scale = int(opt.get('scale', 100))
    sub = SHOT if scale == 100 else '%s_%d' % (SHOT, scale)       # render.py's own name for a reduced size
    rows, files = [], []
    for k in range(k0, k1 + 1):
        rel = '%s/f_%05d.exr' % (sub, k)
        p = os.path.join(OUT, rel)
        h = open(p[:-4] + '.h').read().strip()
        if h != SH['hash'][k]:
            raise RuntimeError('frame %d has another hash' % k)
        raw = open(p, 'rb').read()
        w, hh, mean, mx, mn, bad = stats(p)
        more = ()
        if passes:                                              # the frame's passes: there, and measured like the frame
            pp = p[:-4] + '.passes.exr'
            if not os.path.isfile(pp):
                raise RuntimeError('frame %d has no passes file' % k)
            hp = hashlib.sha256()
            with open(pp, 'rb') as f:
                for blk in iter(lambda: f.read(1 << 22), b''):
                    hp.update(blk)
            more = (hp.hexdigest(), os.path.getsize(pp))
        rows.append('\t'.join(str(x) for x in (k, h, hashlib.sha256(raw).hexdigest(), len(raw), w, hh, '%.6g' % mean, '%.6g' % mx, '%.6g' % mn, bad) + more))
        files.append(rel)
    open(os.path.join(T, 'stats.tsv'), 'w').write('\n'.join(rows) + '\n')
    open(os.path.join(T, 'files.txt'), 'w').write('\n'.join(files) + '\n')
    times = ns.get('times') or []
    report = dict(shot=SHOT, k0=k0, k1=k1, frames=len(rows), rendered=ns['done'], skipped=ns['skipped'], seconds=round(sum(times), 1),
                   mean=round(sum(times) / max(1, len(times)), 3), wall=round(time.time() - t0, 1), device=want, gpu=used,
                   samples=ns['SAMPLES'], noise=ns['NOISE'], scale=ns['SCALE'], tier=ns.get('TIER'), passes=passes, blender=ns['bpy'].app.version_string,
                   denoise_device=dn, denoise_devices=dns)
    # whole or not there: the agent's poll may read at any moment, and half a report read as "DONE" ended the machine on an error
    with open(os.path.join(T, 'DONE.tmp'), 'w') as f:
        json.dump(report, f)
    os.replace(os.path.join(T, 'DONE.tmp'), os.path.join(T, 'DONE'))
except BaseException:
    with open(os.path.join(T, 'FAIL.tmp'), 'w') as f:
        f.write(traceback.format_exc())
    os.replace(os.path.join(T, 'FAIL.tmp'), os.path.join(T, 'FAIL'))
    traceback.print_exc()
    sys.exit(1)
