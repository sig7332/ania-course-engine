"""Synthesises a film's sound effects from its cue list.   python tools/sonido.py <sfx.json> <sfx.wav> [--theme=<sound.json>]
Normally called by tools/sonido.cjs, which asks the film's page for the cues (window.__sfx) and writes sfx.json.
The film's sound is made of cues the page gives; nothing is sampled and nothing is music. In the film's silent pauses there is
nothing at all, not even the room ("silent": [[from, to], ...] in the cue file).
Instruments (cue: [seconds, name, {gain 0..1, pan -1..1, f Hz, dur s, n repeats, every s}]):
  paper  one sheet set down or sliding        rush   a long dry rush of paper (dur)       rattle  many sheets, fast (dur)
  steel  a struck steel plate, ringing (f)    clang  two plates striking (f)              bolt    a bolt driven
  hiss   paper sliding on the rail (dur)      tick   a small hard tick                    click   a tiny brass click (f)
  thud   a soft weight landing                stamp  the stamp                            wire    the needle: a fine wire (f)
  hum    a rising hum (dur)                   grav   the graver on steel (dur)            crank   the calculator's crank and print
  tear   paper tape torn                      wheels trolley wheels (dur)                 glass   a glass door / a bead (f)
  tele   a teleprinter (dur)                  purr   cams turning (dur)                   lid     a card lid
These are the series' instrument set, written into the program; a film that needs another sound adds an instrument to inst().
The random generator is seeded (12), so the same cue file always gives the same file, sample for sample.
--theme=<file> is the film's theme's "sound" group as JSON (tools/sonido.cjs writes it from P.theme(ep).sound): the seed, the rate,
a cue's default gain, the jitter, the room, the tone, the silences, the end fade and the peak limit. What it does not give, and
everything without it, is the series' values, which are also those of themes/ania.json.
Prints one line of JSON on stdout: {"sounds": n, "seconds": s, "peak": p, "scaled": bool, "wav": path}; the human line goes to stderr."""
import json, sys, wave
import numpy as np
A = [a for a in sys.argv[1:] if not a.startswith('--')]          # other options are accepted and ignored
TS = {}
for a in sys.argv[1:]:
    if a.startswith('--theme='): TS = json.load(open(a[8:], encoding='utf-8-sig')) or {}
def ts(key, default, group=None):
    v = (TS.get(group) or {}).get(key) if group else TS.get(key)
    return default if v is None else v
if len(A) < 2: sys.exit('usage: sonido.py <sfx.json> <sfx.wav> [--theme=<sound.json>]')
SR = int(ts('sample_rate', 48000)); J = json.load(open(A[0], encoding='utf-8')); N = int(J['total'] * SR) + SR; L = np.zeros(N); R = np.zeros(N); rs = np.random.RandomState(int(ts('seed', 12)))
def env(n, a, d): t = np.arange(n) / SR; return np.minimum(t / max(a, 1e-4), 1) * np.exp(-t / d)
def noise(n, lo, hi):
    x = rs.randn(n); X = np.fft.rfft(x); f = np.fft.rfftfreq(n, 1 / SR); X *= 1 / (1 + (lo / np.maximum(f, 1)) ** 4) / (1 + (f / hi) ** 4); y = np.fft.irfft(X, n); return y / (np.abs(y).max() + 1e-9)
def partials(f, dur, ratios, decs, amps): t = np.arange(int(dur * SR)) / SR; return sum(a * np.sin(2 * np.pi * f * r * t + i) * np.exp(-t / d) for i, (r, d, a) in enumerate(zip(ratios, decs, amps)))
def inst(name, o):
    f = o.get('f', 440); d = o.get('dur', 1.0)
    if name == 'paper': n = int(.22 * SR); return noise(n, 900, 7000) * env(n, .004, .05) * .5
    if name == 'rush': n = int(d * SR); t = np.arange(n) / n; return noise(n, 500, 5000) * np.sin(np.pi * np.minimum(t * 1.15, 1)) ** 1.5 * .5
    if name == 'rattle': n = int(d * SR); t = np.arange(n) / SR; return noise(n, 1200, 8000) * (.55 + .45 * np.sign(np.sin(2 * np.pi * 21 * t + 3 * np.sin(5 * t)))) * np.sin(np.pi * np.arange(n) / n) ** .6 * .35
    if name == 'steel': return partials(f, 2.4, [1, 2.76, 5.4, 8.93, 13.3], [1.1, .7, .4, .22, .12], [1, .5, .3, .18, .1]) * .5 + np.pad(noise(int(.03 * SR), 2000, 9000) * env(int(.03 * SR), .001, .006) * .5, (0, int(2.4 * SR) - int(.03 * SR)))
    if name == 'clang': return partials(f, 3.0, [1, 1.07, 2.76, 2.9, 5.4, 6.1, 8.93], [1.6, 1.4, .9, .8, .5, .4, .25], [1, .9, .6, .5, .4, .3, .2]) * .5 + np.pad(noise(int(.05 * SR), 1500, 10000) * env(int(.05 * SR), .001, .01), (0, int(3.0 * SR) - int(.05 * SR)))
    if name == 'bolt': n = int(.16 * SR); return (noise(n, 300, 3000) * env(n, .002, .03) + partials(f if 'f' in o else 620, .16, [1, 2.3], [.04, .03], [.6, .3])) * .6
    if name == 'hiss': n = int(d * SR); t = np.arange(n) / n; return noise(n, 2500, 9000) * np.sin(np.pi * t) ** .5 * .16
    if name == 'tick': n = int(.05 * SR); return noise(n, 2500, 9000) * env(n, .0005, .006) * .5
    if name == 'click': return partials(f if 'f' in o else 3200, .12, [1, 2.4], [.03, .015], [.5, .25])
    if name == 'thud': n = int(.5 * SR); return partials(70, .5, [1, 1.6], [.12, .07], [.9, .4]) + noise(n, 80, 600) * env(n, .003, .06) * .5
    if name == 'stamp': n = int(.4 * SR); return partials(95, .4, [1, 2.1], [.07, .04], [1, .4]) + noise(n, 300, 4000) * env(n, .001, .018) * .8
    if name == 'wire': return partials(f if 'f' in o else 2400, 1.8, [1, 2.01, 3.03], [.6, .35, .2], [.5, .25, .12]) * .35
    if name == 'hum': n = int(d * SR); t = np.arange(n) / n; return (noise(n, 90, 420) * .8 + noise(n, 900, 2600) * .25 * t) * np.sin(np.pi * np.minimum(t * 1.05, 1)) ** 1.2 * .5
    if name == 'grav': n = int(d * SR); t = np.arange(n) / SR; return noise(n, 3500, 11000) * (.5 + .5 * np.sin(2 * np.pi * 9 * t) ** 2) * np.sin(np.pi * np.arange(n) / n) ** .4 * .22
    if name == 'crank': n = int(.9 * SR); t = np.arange(n) / SR; return noise(n, 400, 5000) * (np.sin(2 * np.pi * 17 * t) > .2) * np.exp(-((t - .45) / .3) ** 2) * .4
    if name == 'tear': n = int(.25 * SR); return noise(n, 2500, 11000) * env(n, .01, .07) * .5
    if name == 'wheels': n = int(d * SR); t = np.arange(n) / SR; return noise(n, 60, 500) * (.7 + .3 * np.sin(2 * np.pi * 3.1 * t)) * np.sin(np.pi * np.arange(n) / n) ** .5 * .6
    if name == 'glass': return partials(f if 'f' in o else 1900, 1.2, [1, 2.32, 4.25], [.45, .25, .12], [.5, .25, .12]) * .35
    if name == 'tele': n = int(d * SR); t = np.arange(n) / SR; return noise(n, 1200, 6000) * (np.sin(2 * np.pi * 13 * t) > .1) * .3
    if name == 'purr': n = int(d * SR); t = np.arange(n) / SR; return (noise(n, 150, 1200) * .5 + .3 * np.sin(2 * np.pi * 43 * t) * np.sin(2 * np.pi * 5.2 * t) ** 2) * np.sin(np.pi * np.arange(n) / n) ** .4 * .4
    if name == 'lid': n = int(.3 * SR); return noise(n, 200, 2500) * env(n, .006, .05) * .5
    raise SystemExit('no instrument ' + name)
n_c = 0
for c in J['cues']:
    t, name, o = c[0], c[1], (c[2] if len(c) > 2 else {})
    for k in range(int(o.get('n', 1))):
        tt = t + k * o.get('every', .1) * (1 + ts('jitter', .12) * (rs.rand() - .5) * (o.get('n', 1) > 3)); i0 = int(tt * SR)
        if i0 < 0 or i0 >= N - 10: continue                # a cue before the start or at the very end has no room to sound: skipped, not an error
        y = inst(name, o) * o.get('gain', ts('gain', .5)) * (o.get('fall', 1) ** k); y = y[:N - i0]; p = o.get('pan', 0); L[i0:i0 + len(y)] += y * min(1, 1 - p); R[i0:i0 + len(y)] += y * min(1, 1 + p); n_c += 1
# the room: a short dark reverb on everything, and a very low room tone
ir_n = int(ts('seconds', 1.1, 'room') * SR); ir = rs.randn(ir_n) * np.exp(-np.arange(ir_n) / (ts('decay', .22, 'room') * SR)); ir[0] = 0; ir /= np.sqrt((ir ** 2).sum())
M = N + ir_n                                               # enough for a linear convolution whose first N samples are kept; 2 * N was twice the memory
IRF = np.fft.rfft(ir, M)                                   # once, not once per call
def conv(x): return np.fft.irfft(np.fft.rfft(x, M) * IRF, M)[:N]
WET = ts('wet', .22, 'room'); L = L + WET * conv(L); R = R + WET * conv(R)
tone = noise(N, ts('low', 40, 'tone'), ts('high', 300, 'tone')) * ts('level', .006, 'tone'); L += tone; R += np.roll(tone, int(ts('shift', 977, 'tone')))
g = np.ones(N)
for a, b in J.get('silent', []):                           # real silence in the pause: everything out, the room too
    i0, i1 = int((a - ts('before', .35, 'silence')) * SR), int((b + ts('after', .1, 'silence')) * SR); g[max(0, i0):i1] = 0; f = int(ts('ramp', .35, 'silence') * SR); g[max(0, i0 - f):max(0, i0)] *= np.linspace(1, 0, f)[-min(f, max(0, i0)):] if i0 > 0 else 1; g[i1:i1 + f] = np.linspace(0, 1, f)[:max(0, min(f, N - i1))]
# Guard: the sound fades over the last 1.5 s and is cut dead at the film's end, so the file never carries sound past the picture.
fo = int(ts('end_fade', 1.5) * SR); end = int(J['total'] * SR); g[end - fo:end] *= np.linspace(1, 0, fo); g[end:] = 0
# Guard: the effects are mixed under the voice later, but a pile-up of cues must never clip in this file itself: above 0.89 the whole
# file is scaled down together, so the balance between the cues is kept.
L *= g; R *= g; pk = max(np.abs(L).max(), np.abs(R).max())
PEAK = ts('peak', .89)
if pk > PEAK: L *= PEAK / pk; R *= PEAK / pk
w = wave.open(A[1], 'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((np.stack([L[:end], R[:end]], 1) * 32767).astype('<i2').tobytes()); w.close()
print('sfx: %d sounds, %.1f s, peak %.2f%s' % (n_c, J['total'], pk, ' (scaled to %s)' % PEAK if pk > PEAK else ''), file=sys.stderr)
print(json.dumps(dict(sounds=n_c, seconds=J['total'], peak=round(float(pk), 4), scaled=bool(pk > PEAK), wav=A[1])))
