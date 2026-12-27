"""How far each of ffmpeg's AAC coders is from the sound it was given, for proof/rules/encode_test.cjs (and by hand).

    python proof/rules/aac_coder.py <ffmpeg> <audio file> [--from=s] [--len=s]

The sound (voice only: a take or a stretch of voz.wav) is made a 48 kHz 24-bit stereo WAV, as the tool's mix is, encoded at 192 kbit/s and 64 kbit/s (the film file's and
the sending copy's) with ffmpeg's default coder, with "twoloop" named and with "fast", decoded again and aligned to the sample.
Per file: the loudness against the WAV's (LU), the spectrum (STFT, 2048 points, bins that carry sound in the WAV: the mean and
the rms of the difference in dB, the log-spectral distance, the mean difference above 10 kHz) and the waveform's signal to noise.
stdout: one line of JSON {"source": {...}, "runs": [{"kbps", "coder", "bytes", "dLU", "spec_abs_db", "spec_rms_db", "lsd", "hf_db", "snr_db"}]}.
Writes only in a folder of its own under the system's temporary folder, which it removes."""
import json, os, re, shutil, subprocess, sys, tempfile
import numpy as np

FF = sys.argv[1]; SRC = sys.argv[2]; opt = {a[2:].split('=', 1)[0]: a[2:].split('=', 1)[1] for a in sys.argv[3:] if a.startswith('--') and '=' in a}
D = tempfile.mkdtemp(prefix='aac_coder_')


def run(a): subprocess.run([FF, '-v', 'error', '-y'] + a, check=True)


def pcm(f): return np.frombuffer(subprocess.run([FF, '-v', 'error', '-i', f, '-f', 'f32le', '-ac', '1', '-ar', '48000', '-'], capture_output=True, check=True).stdout, np.float32)


def lufs(f):
    r = subprocess.run([FF, '-hide_banner', '-nostats', '-i', f, '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True).stderr
    return float(re.findall(r'I:\s+(-?[\d.]+) LUFS', r)[-1])


def stft(x, n=2048, h=512):
    w = np.hanning(n); return np.array([np.abs(np.fft.rfft(x[i:i + n] * w)) for i in range(0, len(x) - n, h)])


try:
    ref = os.path.join(D, 'ref.wav'); run((['-ss', opt['from']] if opt.get('from') else []) + (['-t', opt['len']] if opt.get('len') else []) + ['-i', SRC, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s24le', ref])
    r = pcm(ref); R = stft(r); freqs = np.fft.rfftfreq(2048, 1 / 48000); L0 = lufs(ref); runs = []; hi = freqs > 10000
    for kbps in (192, 64):
        for coder in ('default', 'twoloop', 'fast'):
            f = os.path.join(D, 'o_%s_%d.m4a' % (coder, kbps)); run(['-i', ref, '-c:a', 'aac', '-b:a', '%dk' % kbps, '-ar', '48000'] + ([] if coder == 'default' else ['-aac_coder', coder]) + [f])
            d = pcm(f); n = min(len(d), len(r), 1 << 20); c = np.fft.irfft(np.fft.rfft(d[:n], 2 * n) * np.conj(np.fft.rfft(r[:n], 2 * n))); lag = int(np.argmax(c)); lag = lag if lag < n else lag - 2 * n
            d = d[lag:] if lag >= 0 else np.concatenate([np.zeros(-lag, np.float32), d]); m = min(len(d), len(r)); d = d[:m]; rr = r[:m]; D2 = stft(d); k = min(len(D2), len(R)); eps = 1e-6
            dif = 20 * np.log10((D2[:k] + eps) / (R[:k] + eps)); mask = R[:k] > 1e-3
            runs.append(dict(kbps=kbps, coder=coder, bytes=os.path.getsize(f), dLU=round(lufs(f) - L0, 3), spec_abs_db=round(float(np.abs(dif)[mask].mean()), 3), spec_rms_db=round(float(np.sqrt((dif[mask] ** 2).mean())), 3),
                             lsd=round(float(np.sqrt(((10 * np.log10((D2[:k] ** 2 + 1e-10) / (R[:k] ** 2 + 1e-10))) ** 2).mean())), 3), hf_db=round(float(dif[:, hi][mask[:, hi]].mean()), 3) if mask[:, hi].any() else None,
                             snr_db=round(float(10 * np.log10((rr ** 2).sum() / (((d - rr) ** 2).sum() + 1e-12))), 2), lag=lag))
    print(json.dumps(dict(source=dict(file=os.path.basename(SRC), seconds=round(len(r) / 48000, 2), lufs=round(L0, 2)), runs=runs)))
finally:
    shutil.rmtree(D, ignore_errors=True)
