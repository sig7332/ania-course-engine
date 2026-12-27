"""Measures OpenEXR plates against each other with Blender's own OpenImageIO (no GPU, safe beside a running render).

    blender -b --factory-startup -P cycles/exrcmp.py -- <out.json> A.exr B.exr [A2.exr B2.exr ...]

For each pair: the mean of each, and the difference as the film shows it (values clamped to 0..1, gamma 2.2): mean absolute
difference in 8-bit levels, the 99.9th percentile, PSNR in dB, and the difference of the two means in per cent.
Used for: a cloud frame against the local frame of the same number (same picture, other machine), and a local frame against
its cloud neighbour in time, to compare with the step between two local neighbours (the seam).
"""
import sys, json
import numpy as np
import OpenImageIO as oiio
argv = sys.argv[sys.argv.index('--') + 1:]; out = argv[0]; files = argv[1:]
def load(p):
    b = oiio.ImageBuf(p); a = np.asarray(b.get_pixels(oiio.FLOAT))[:, :, :3].astype(np.float64); return a
def disp(a): return np.clip(a, 0, 1) ** (1 / 2.2) * 255
res = []
for i in range(0, len(files) - 1, 2):
    A, B = load(files[i]), load(files[i + 1]); d = np.abs(disp(A) - disp(B)); mse = float((d ** 2).mean())
    res.append(dict(a=files[i], b=files[i + 1], mean_a=float(A.mean()), mean_b=float(B.mean()), mad=float(d.mean()), p999=float(np.percentile(d, 99.9)), max=float(d.max()),
                    psnr=float(10 * np.log10(255 ** 2 / mse)) if mse > 0 else 99.0, dmean_pct=float(100 * (B.mean() - A.mean()) / max(A.mean(), 1e-9))))
json.dump(res, open(out, 'w'), indent=1)
for r in res: print('CMP %s | %s | mad %.3f p99.9 %.1f psnr %.1f dB dmean %+.2f%%' % (r['a'][-28:], r['b'][-28:], r['mad'], r['p999'], r['psnr'], r['dmean_pct']))
