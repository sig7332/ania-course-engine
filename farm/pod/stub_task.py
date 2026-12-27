"""A stand-in for task.py for the fake provider's tests: the same command line, the same files in the same places, no Blender.

    python stub_task.py <cy> <out> <shot> --frames=a:b --samples=N --noise=X --scale=P --device=D --farmtask=<task dir> [--tier=NAME] [--passes]

It writes small but real OpenEXR files (uncompressed half float, scale 10 gives 192x108), the quality stamp render.py writes
(f_<k>.q: tier, samples, noise, scale, device, "provider": "local", blender, at) and a .h stamp per frame, and prints the same
progress lines as render.py. With --passes it also writes f_<k>.passes.exr beside each frame and the shot's passes.json, in the
shape of render.py's (set, lights, families, frames {k: {hash, slots}}), and a frame it already has counts only with its passes.
Faults come from <root>/faults.json (written by the fake provider from its test settings):
    die_after N     the machine dies (is marked deleted, the process ends) after N frames
    stall_after N   the task hangs after N frames
    black [k..]     those frames come out black         truncate [k..]   those frames are cut short   (each only the FIRST time it is
                    traced on that machine, so a re-trace on the same machine comes out right)
    wrong_hash [k]  those frames carry another hash     cpu_denoise      the task fails like a CPU denoise
    value_shift x   every picture is brighter by x (a host whose frames differ from this PC's)
    wrong_samples   the task reports other samples than it was asked for (and stamps them)
    lose [k..]      those frames are traced and measured but never listed for the transfer (every time: a transfer that never works)
    no_denoise_line the task's report names no denoise device (a Blender whose log does not say)
    passes_cut [k]  the passes file of those frames is cut short (the first time)
    stamp_other [k] the stamp (f_<k>.q) of those frames names other samples than the task reports (the first time): what a
                    render.py that did not trace at what it was asked would leave beside the frame
    passes_sha [k]  the sha256 the task measured of those frames' passes file is not the file's (the first time)
    passes_no_line [k]  the shot's passes.json does not hold those frames (the first time)
Not used on a real machine."""
import array, hashlib, json, os, struct, sys, time, traceback

argv = sys.argv[1:]
pos = [a for a in argv if not a.startswith('--')]
opt = dict((a[2:].split('=', 1) + [True])[:2] for a in argv if a.startswith('--'))
CY, OUT, SHOT, T = os.path.abspath(pos[0]), os.path.abspath(pos[1]), pos[2], opt['farmtask']
ROOT = os.path.dirname(os.path.dirname(T))                       # <root>/t/<id>
FAULTS = {}
try:
    FAULTS = json.load(open(os.path.join(ROOT, 'faults.json')))
except (OSError, ValueError):
    pass


def first_time(kind, k):
    """True the first time this machine is asked for fault `kind` on frame k."""
    d = os.path.join(ROOT, 'fault_done')
    os.makedirs(d, exist_ok=True)
    f = os.path.join(d, '%s_%d' % (kind, k))
    if os.path.exists(f):
        return False
    open(f, 'w').close()
    return True


def attr(name, typ, value):
    return name.encode() + b'\0' + typ.encode() + b'\0' + struct.pack('<i', len(value)) + value


def write_exr(path, w, h, value, truncate=False):
    """Uncompressed scanline OpenEXR, three half channels, every pixel `value` (a flat picture: enough to measure and to check)."""
    ch = b''.join(n.encode() + b'\0' + struct.pack('<iiii', 1, 0, 1, 1) for n in ('B', 'G', 'R')) + b'\0'
    head = b'\x76\x2f\x31\x01' + struct.pack('<i', 2)
    head += attr('channels', 'chlist', ch) + attr('compression', 'compression', b'\0') + attr('dataWindow', 'box2i', struct.pack('<4i', 0, 0, w - 1, h - 1))
    head += attr('displayWindow', 'box2i', struct.pack('<4i', 0, 0, w - 1, h - 1)) + attr('lineOrder', 'lineOrder', b'\0')
    head += attr('pixelAspectRatio', 'float', struct.pack('<f', 1)) + attr('screenWindowCenter', 'v2f', struct.pack('<ff', 0, 0)) + attr('screenWindowWidth', 'float', struct.pack('<f', 1)) + b'\0'
    half = struct.unpack('<H', struct.pack('<e', value))[0]
    row = array.array('H', [half]) * (w * 3)
    rowb = row.tobytes()
    base = len(head) + 8 * h
    offs = b''.join(struct.pack('<q', base + y * (8 + len(rowb))) for y in range(h))
    body = b''.join(struct.pack('<ii', y, len(rowb)) + rowb for y in range(h))
    data = head + offs + body
    if truncate:
        data = data[:len(data) // 3]
    with open(path, 'wb') as f:
        f.write(data)


def flat_value(path):
    """The value of the (flat) picture on disk: what a real task measures by decoding."""
    raw = open(path, 'rb').read()
    # the first scanline block starts after the offset table: read its first half value
    w = 0
    pos = 8
    while raw[pos] != 0:
        j = raw.index(b'\0', pos)
        k = raw.index(b'\0', j + 1)
        size = struct.unpack('<i', raw[k + 1:k + 5])[0]
        if raw[pos:j] == b'dataWindow':
            x0, y0, x1, y1 = struct.unpack('<4i', raw[k + 5:k + 5 + size])
            hh = y1 - y0 + 1
        pos = k + 5 + size
    first = struct.unpack('<q', raw[pos + 1:pos + 9])[0]
    if first + 10 > len(raw):
        return 0.0
    return struct.unpack('<e', raw[first + 8:first + 10])[0]


try:
    SH = json.load(open(os.path.join(CY, 'shots', SHOT + '.json')))
    a, b = opt['frames'].split(':')
    k0, k1 = int(a), min(int(b), SH['n'] - 1)
    scale = int(opt.get('scale', 100))
    sub = SHOT if scale == 100 else '%s_%d' % (SHOT, scale)
    w, h = 1920 * scale // 100, 1080 * scale // 100
    os.makedirs(os.path.join(OUT, sub), exist_ok=True)
    PASSES = bool(opt.get('passes'))
    samples = int(opt.get('samples', 64)) + (7 if FAULTS.get('wrong_samples') else 0)
    stamp_q = json.dumps(dict(tier=opt['tier'] if isinstance(opt.get('tier'), str) else 'custom', samples=samples, noise=float(opt.get('noise', 0.02)), scale=scale,
                              device=opt.get('device', 'OPTIX'), provider='local', blender='stub', at=time.strftime('%Y-%m-%dT%H:%M:%S'), **(dict(passes=True) if PASSES else {})))
    PINFO = dict(version=1, blender='stub', samples=samples, noise=float(opt.get('noise', 0.02)), scale=scale, set='stub set', lights=[dict(id='key', color=[1, 1, 1])], families=['paper'])
    if FAULTS.get('cpu_denoise'):
        raise RuntimeError('the denoiser ran on the CPU (Intel Core CPU): a frame would take 5.6 s instead of 0.13 s')
    rows, files, made = [], [], 0
    t0 = time.time()
    for k in range(k0, k1 + 1):
        p = os.path.join(OUT, sub, 'f_%05d.exr' % k)
        hs = SH['hash'][k]
        if os.path.exists(p) and os.path.exists(p[:-4] + '.h') and open(p[:-4] + '.h').read().strip() == hs and (not PASSES or os.path.exists(p[:-4] + '.passes.exr')):
            pass                                                # render.py skips a frame it already has (with --passes: only with its passes), and so does this
        else:
            if FAULTS.get('stall_after') is not None and made >= FAULTS['stall_after']:
                time.sleep(3600)
            blk = k in FAULTS.get('black', []) and first_time('black', k)
            cut = k in FAULTS.get('truncate', []) and first_time('truncate', k)
            value = 0.0 if blk else 0.25 + 0.001 * k + FAULTS.get('value_shift', 0)
            for x in ('.h', '.q'):                              # as render.py: the old stamps go before the picture is replaced
                if os.path.exists(p[:-4] + x):
                    os.remove(p[:-4] + x)
            write_exr(p, w, h, value, truncate=cut)
            if PASSES:
                write_exr(p[:-4] + '.passes.exr', w, h, value / 2, truncate=k in FAULTS.get('passes_cut', []) and first_time('passes_cut', k))
            stamp = 'wrong' + hs if k in FAULTS.get('wrong_hash', []) and first_time('hash', k) else hs
            other = k in FAULTS.get('stamp_other', []) and first_time('stamp_other', k)
            open(p[:-4] + '.q', 'w').write(json.dumps(dict(json.loads(stamp_q), samples=samples + 7)) if other else stamp_q)
            open(p[:-4] + '.h', 'w').write(stamp)
            made += 1
            print('%s %d/%d in 0.1 s (0 min so far)' % (SHOT, k, SH['n']), flush=True)
            time.sleep(float(os.environ.get('FARM_STUB_SECONDS', '0.2')))
            if FAULTS.get('die_after') is not None and made >= FAULTS['die_after']:
                open(os.path.join(os.path.dirname(ROOT), 'DELETED'), 'w').write('died\n')       # the machine is gone, with its disk
                os._exit(9)
        raw = open(p, 'rb').read()
        v = flat_value(p)
        more = ()
        if PASSES:
            praw = open(p[:-4] + '.passes.exr', 'rb').read()
            more = (hashlib.sha256(praw + (b'x' if k in FAULTS.get('passes_sha', []) and first_time('passes_sha', k) else b'')).hexdigest(), len(praw))
        rows.append('\t'.join(str(x) for x in (k, open(p[:-4] + '.h').read().strip(), hashlib.sha256(raw).hexdigest(), len(raw), w, h, '%.6g' % v, '%.6g' % v, '%.6g' % v, 0) + more))
        if k not in FAULTS.get('lose', []):
            files.append('%s/f_%05d.exr' % (sub, k))
    if PASSES:                                                   # as render.py's note_passes: the lines of the frames that are there with their passes, laid over the old ones
        pjf = os.path.join(OUT, sub, 'passes.json')
        try:
            frames = json.load(open(pjf)).get('frames', {})
        except (OSError, ValueError):
            frames = {}
        for k in range(k0, k1 + 1):
            p = os.path.join(OUT, sub, 'f_%05d' % k)
            if os.path.exists(p + '.passes.exr') and os.path.exists(p + '.h') and open(p + '.h').read().strip() == SH['hash'][k]:
                if k in FAULTS.get('passes_no_line', []) and first_time('passes_no_line', k):
                    frames.pop(str(k), None)
                    continue
                frames[str(k)] = dict(hash=SH['hash'][k], slots='stub %d' % k)
        json.dump(dict(PINFO, shot=SH['id'], f0=SH['f0'], n=SH['n'], frames=frames), open(pjf + '.tmp', 'w'), indent=1)
        os.replace(pjf + '.tmp', pjf)
    open(os.path.join(T, 'stats.tsv'), 'w').write('\n'.join(rows) + '\n')
    open(os.path.join(T, 'files.txt'), 'w').write('\n'.join(files) + '\n')
    report = dict(shot=SHOT, k0=k0, k1=k1, frames=len(rows), rendered=made, skipped=len(rows) - made, seconds=round(time.time() - t0, 1), mean=0.1,
                   wall=round(time.time() - t0, 1), device=opt.get('device', 'OPTIX'), gpu=['stub'], samples=samples, noise=float(opt.get('noise', 0.02)), scale=scale,
                   tier=opt.get('tier') if isinstance(opt.get('tier'), str) else None, passes=PASSES, blender='stub',
                   denoise_device=None if FAULTS.get('no_denoise_line') else 'stub GPU')
    # whole or not there: the agent's poll may read at any moment, and half a report read as "DONE" ended the machine on an error
    with open(os.path.join(T, 'DONE.tmp'), 'w') as f:
        json.dump(report, f)
    os.replace(os.path.join(T, 'DONE.tmp'), os.path.join(T, 'DONE'))
except BaseException:
    with open(os.path.join(T, 'FAIL.tmp'), 'w') as f:
        f.write(traceback.format_exc())
    os.replace(os.path.join(T, 'FAIL.tmp'), os.path.join(T, 'FAIL'))
    sys.exit(1)
