"""Decodes every plate of a plates folder in full and names the ones that cannot be read (after a power cut or a full disk).

    blender -b --factory-startup -P cycles/exrcheck.py -- <plates dir> [--fix] [--since=minutes]

A plate is f_<k>.exr. A frame's passes (f_<k>.passes.exr, a multilayer file of another shape, written by render.py
--passes) and files a tool was still writing (*.tmp.exr) are not plates and are not checked or counted.
A frame is bad when its .exr does not open, is not 1920x1080, does not decode to the last pixel or has non-finite pixels.
With --fix the .h of a bad frame is removed, so the farm and render.py both see the frame as missing and trace it again
(the .exr stays until it is overwritten). --since limits the check to files changed in the last N minutes before the newest.
"""
import sys, os, time, re
PLATE = re.compile(r'f_\d+\.exr')      # a plate, and only a plate: not f_<k>.passes.exr, not a .tmp.exr
import numpy as np
import OpenImageIO as oiio
argv = sys.argv[sys.argv.index('--') + 1:]; root = argv[0]; fix = '--fix' in argv; since = next((float(a.split('=')[1]) for a in argv if a.startswith('--since=')), None)
files = []
for d in sorted(os.listdir(root)):
    p = os.path.join(root, d)
    if os.path.isdir(p) and not d.startswith('_'): files += [os.path.join(p, f) for f in sorted(os.listdir(p)) if PLATE.fullmatch(f)]
if since and files: newest = max(os.path.getmtime(f) for f in files); files = [f for f in files if os.path.getmtime(f) > newest - since * 60]
bad = 0; t0 = time.time()      # the size every plate has: 1920x1080, as cycles/render.py traces it
for f in files:
    why = None
    try:
        if os.path.getsize(f) < 5000: why = 'too small'
        else:
            b = oiio.ImageBuf(f); s = b.spec()
            if b.has_error or (s.width, s.height) != (1920, 1080): why = 'does not open as 1920x1080: ' + b.geterror()[:80]
            else:
                a = np.asarray(b.get_pixels(oiio.FLOAT))
                if b.has_error: why = 'does not decode: ' + b.geterror()[:80]
                elif not np.isfinite(a).all(): why = 'non-finite pixels'
                elif float(a.max()) <= 0 and os.path.getsize(f) < 20000: why = 'empty picture'
    except Exception as e: why = repr(e)[:100]
    if why:
        bad += 1; print('BAD', f, why, flush=True)
        if fix and os.path.exists(f[:-4] + '.h'): os.remove(f[:-4] + '.h')
print('CHECKED %d plates in %.0f s, %d bad%s' % (len(files), time.time() - t0, bad, ' (their .h removed)' if fix and bad else ''), flush=True)
print('JSON ' + __import__('json').dumps(dict(checked=len(files), bad=bad, fixed=bool(fix and bad))), flush=True)
