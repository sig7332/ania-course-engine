"""Two glitch finders for a finished film.

  python tools/glitch.py frames <folder of f_00000.jpg ...> [--from=<frame>] [--to=<frame>] [--fps=30]
      Frames that do not belong: one to four frames far from the frames around them, while those agree with each other.
      A capture can come out with part of the scene missing for one frame (a texture or a shadow pass not ready after a seek).
      A frame that is an exact repeat of the one before is not a glitch here; a held picture is check.py's "held still" test.
  python tools/glitch.py sound <encoded film> <the mix it was made from> [--from=<s>] [--len=<s>] [--limit=0.12]
      Sound the encoder added: 10 ms blocks of the encoded file that are far from the mix. An AAC encoder can add a short burst
      that is in neither the voice nor the effects (the welcome film's Spanish master of 13 Dec 2026 had one at 2:24: 0.79 where the
      mix was 0.50, which showed as a true peak of -1.8 dBFS instead of -4.5). The series' own checks did not look for this.
      The fix at the encoder is --aac-coder=fast in tools/encode.py.
  --ffmpeg=<path> for the sound test (default: the machine's).

Prints one line of JSON on stdout, the human lines go to stderr; exit 1 if anything was found.
  frames: {"frames": n, "bad": [{"frame": i, "count": k, "differs": a, "around": o}]}
  sound:  {"blocks": n, "bursts": [[seconds, size]]}
Both are also importable: find(folder, lo, hi, fps) and bursts(encoded, source, ...)."""
import glob, json, os, subprocess, sys
import numpy as np
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def small(f):
    from PIL import Image
    im = Image.open(f); im.draft('L', (240, 135))
    return np.asarray(im.convert('L').resize((240, 135), Image.BILINEAR), np.uint8)   # bytes, not floats: a quarter of the memory (the series' episode 2.3 failed for lack of it, 25 Dec 2026)


def find(folder, lo=0, hi=None, fps=30):
    """Runs of 1 to 4 frames in [lo, hi) that differ from both neighbours while those two agree. Frame numbers are the file names'."""
    names = {int(os.path.basename(f)[2:7]): f for f in glob.glob(os.path.join(folder, 'f_*.jpg'))}
    if not names: sys.exit('no frames in ' + folder)
    hi = (max(names) + 1) if hi is None else hi
    gone = [n for n in range(lo, hi) if n not in names]
    if gone: sys.exit('frames missing in %s: %d of %d to %d (first %d)' % (folder, len(gone), lo, hi, gone[0]))      # a gap would make two unrelated frames look like neighbours
    fs = [names[n] for n in range(lo, hi)]; A = np.empty((len(fs), 135, 240), np.uint8)
    with ThreadPoolExecutor(12) as ex:
        for n, x in enumerate(ex.map(small, fs)): A[n] = x
    D = lambda i, j: float(np.abs(A[i].astype(np.float32) - A[j]).mean()); bad = []; i = 1
    while i < len(A) - 1:
        hit = 0
        for k in (1, 2, 3, 4):                           # a run of k frames between two frames that agree with each other
            if i + k >= len(A): break
            out = D(i - 1, i + k); a, b = D(i - 1, i), D(i + k - 1, i + k)
            # 1.2: a real cut moves the picture by more than this; 4 x: the outside frames must agree four times better than the run
            # differs, so a quick camera move (both sides moving) is not taken for a glitch; .15 keeps a perfect match from dividing by zero
            if min(a, b) > 1.2 and min(a, b) > 4 * (out + .15): hit = k; bad.append(dict(frame=lo + i, count=k, differs=round(a, 2), around=round(out, 2))); break
        i += hit or 1
    return len(fs), bad


def load(f, ffmpeg, a=0, n=None):
    c = [ffmpeg, '-v', 'error'] + (['-ss', '%.3f' % a] if a else []) + (['-t', '%.3f' % n] if n else []) + ['-i', f, '-vn', '-ac', '2', '-ar', '48000', '-f', 'f32le', '-']
    return np.frombuffer(subprocess.run(c, capture_output=True, check=True).stdout, dtype=np.float32).reshape(-1, 2)


def bursts(enc, src, ffmpeg='ffmpeg', limit=0.12, a=0, n=None, enc_a=None):
    """10 ms blocks where the encoded file is more than `limit` away from its source. a, n: a stretch of the source (seconds);
    enc_a: where that stretch starts in the encoded file (default the same time; 0 for a file that is only that stretch)."""
    x, y = load(enc, ffmpeg, a if enc_a is None else enc_a, n), load(src, ffmpeg, a, n); m = min(len(x), len(y)) // 480 * 480
    blk = np.abs(x[:m] - y[:m]).max(axis=1).reshape(-1, 480).max(axis=1)
    return m // 480, [(round(a + j * 0.01, 2), round(float(v), 3)) for j, v in enumerate(blk) if v > limit]


if __name__ == '__main__':
    A = [a for a in sys.argv[1:] if not a.startswith('--')]; K = dict((a[2:].split('=', 1) + [True])[:2] for a in sys.argv[1:] if a.startswith('--'))
    if len(A) < 2: sys.exit(__doc__)
    if A[0] == 'frames':
        fps = float(K.get('fps', 30)); n, bad = find(A[1], int(K.get('from', 0)), int(K['to']) if 'to' in K else None, fps)
        print('%d frames; %d runs of frames that do not belong' % (n, len(bad)), file=sys.stderr)
        for b in bad: print(' frame %d (%.2f s), %d frame(s): differs %.2f from the frame before, while the frames around it differ %.2f' % (b['frame'], b['frame'] / fps, b['count'], b['differs'], b['around']), file=sys.stderr)
        print(json.dumps(dict(frames=n, bad=bad))); sys.exit(1 if bad else 0)
    if A[0] == 'sound' and len(A) > 2:
        import settings; ff = K.get('ffmpeg') or settings.machine()['ffmpeg']
        n, b = bursts(A[1], A[2], ff, float(K.get('limit', .12)), float(K.get('from', 0)), float(K['len']) if 'len' in K else None)
        print('SOUND ADDED BY THE ENCODER (10 ms blocks more than %s away from the mix): %s' % (K.get('limit', .12), b if b else 'none'), file=sys.stderr)
        print(json.dumps(dict(blocks=n, bursts=b))); sys.exit(1 if b else 0)
    sys.exit(__doc__)
