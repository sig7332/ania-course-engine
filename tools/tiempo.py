"""Puts the voice on the film's clock. Joins the takes of an episode with their pauses and writes
    out/<ep>/<lang>/voz.wav            the whole read at -16 LUFS (one fixed gain: nothing rides or limits the voice)
    episodes/<ep>/<lang>/time.json     when every take and every word is spoken; the scenes and the sound take their times from it

    python tools/tiempo.py <ep> [lang] [--project=..] [--out=<folder for time.json>]

Pauses come from episodes/<ep>/plan.json: head (before the first word), gap (between takes of a section), gap_section, tail, and
<lang>.gaps {take id: seconds before it} where the picture needs room. The script's own «(8 seconds of silence)» is added on top.
Reading pass (opt-in, README «Reading pass»): <lang>.pauses {take id: seconds of breath AFTER that take}, each rounded to 0.1 s
(three frames); <lang>.breaths {take, section, flow} adds air after every take by rule (pauses override it). The picture is NOT re-timed for them: time.json keeps the film's clock (voice, captions, page type, sound) with
the breaths in, and lists them under "pauses" with "world_total", the clock the shots were built on; the page holds the world
still on a frame during each breath (lib/engine.js), so every traced plate keeps its frame. Without the list nothing changes.
Word onset (opt-in, plan.json "word_onset": true): in very short takes the voice service returns its word times late by the silence at the
head of the take (about 0.17 s, measured on six takes of five or six words; longer takes are right). A take whose first word is given
more than 0.1 s after its sound begins has all its words moved back by that much, so a cue lands on the word that is heard.
The captions keep the script's spelling: its words are aligned to the words the voice returned and take their times.
"""
import json, os, re, subprocess, sys, difflib, unicodedata, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import settings, subs
P = settings.project(); M = settings.machine(); FFMPEG, FFPROBE = M['ffmpeg'], M['ffprobe']; ep, lang = settings.pos[0], subs.language(settings, P)
B = P.ep(ep, lang); OUT = P.out(ep, lang); os.makedirs(OUT, exist_ok=True); TJ = os.path.abspath(settings.opt['out']) if settings.opt.get('out') else B; os.makedirs(TJ, exist_ok=True)
S = json.load(open(os.path.join(B, 'script.json'), encoding='utf-8')); IDX = json.load(open(os.path.join(B, 'takes.json'))); PLAN = json.load(open(P.ep(ep, 'plan.json'), encoding='utf-8')); PL = PLAN.get(lang, {})
HEAD, TAIL, GAP, GSEC, GAPS = PLAN.get('head', 1.0), PLAN.get('tail', 2.5), PLAN.get('gap', .4), PLAN.get('gap_section', 1.0), PL.get('gaps', {})
norm = lambda w: re.sub(r'[^a-z0-9]+', '', ''.join(c for c in unicodedata.normalize('NFD', w.lower()) if not unicodedata.combining(c)))
args = [FFMPEG, '-v', 'error', '-y']; fl = []; t = HEAD; lines = []; L = S['lines']
# Recap takes (README «Reading pass», owner 8 Dec: the voice reads every recap headline), opt-in by the script (guion.py «(recap)»):
# a take sNNr is not on the world's clock. It is spoken inside the breath after the take before it: <lang>.recap_air [before, after]
# seconds of air around it (default .4, .8); that breath grows to fit. Every other take keeps its time on the world's clock.
RC = [(l, max(j for j in range(k) if not L[j].get('recap'))) for k, l in enumerate(L) if l.get('recap')]
if RC: L = [l for l in L if not l.get('recap')]
PAUSES = PL.get('pauses', {}); ids = [l['id'] for l in L]; off = 0.0; pauses = []
# Air between takes (owner, 8 Dec; README «Reading pass»), opt-in: <lang>.breaths {"take": .5, "section": .8, "flow": true}: seconds after
# every take (except before the script's own silence), "section" where the next take begins another section; explicit pauses win.
BR = PL.get('breaths') or {}
if BR:
    auto = {}
    for i, l in enumerate(L[:-1]):
        if L[i + 1].get('silence_before'): continue
        v = BR.get('section', .8) if L[i + 1]['part'] != l['part'] else BR.get('take', .5)
        if v: auto[l['id']] = v
    auto.update(PAUSES); PAUSES = auto
def take_error(take, why):
    print(json.dumps(dict(error='take %s: %s' % (take, why)))); sys.exit(1)
def dur_(f, take):
    probe = subprocess.run([FFPROBE, '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], capture_output=True, text=True)
    try: return float(probe.stdout)
    except ValueError: take_error(take, 'cannot read audio duration')
RA = PL.get('recap_air', [.4, .8]); RCD = {}
for r, j in RC:
    RCD[r['id']] = dur_(os.path.join(B, 'takes', IDX[r['id']] + '.mp3'), r['id']); X = S['lines'][j]['id']; ids = [l['id'] for l in L]
    PAUSES[X] = max(PAUSES.get(X, 0), -(-round((RA[0] + RCD[r['id']] + RA[1]) * 1000) // 100) / 10)      # up to the next 0.1 s
for k_, v_ in PAUSES.items():
    assert k_ in ids[:-1], 'pause after %s: no such take, or the last take' % k_
    if abs(round(v_ * 10) / 10 - v_) > 1e-9: print('pause after %s: %.3f s rounded to %.1f s (whole frames)' % (k_, v_, round(v_ * 10) / 10))
def spoken(mp3, take):          # the words of a take, on the take's own clock
    W = json.load(open(mp3[:-4] + '.words.json', encoding='utf-8'))
    if not PLAN.get('word_onset') or not W: return W
    import array
    decoded = subprocess.run([FFMPEG, '-v', 'error', '-i', mp3, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], capture_output=True)
    if decoded.returncode: take_error(take, 'cannot decode audio')
    x = array.array('f', decoded.stdout)
    r = [(sum(v * v for v in x[i:i + 160]) / 160) ** .5 for i in range(0, len(x), 160)]; low = .02 * max(r, default=0) + .002
    onset = next((i for i, v in enumerate(r) if v > low), None)
    if onset is None:
        take_error(take, 'no audible onset' if r else 'empty decoded audio')
    late = W[0]['start'] - onset / 100
    if late <= .1: return W
    print('word onset: %s words %.3f s late, moved back' % (os.path.basename(mp3), late))
    return [dict(w, start=round(w['start'] - late, 3), end=round(w['end'] - late, 3)) for w in W]
nv = lambda v: round(round(v, 3) + off, 3) if off else v          # a time on the film's clock: the world's clock plus the breaths before it
for i, l in enumerate(L):
    mp3 = os.path.join(B, 'takes', IDX[l['id']] + '.mp3'); d = dur_(mp3, l['id'])
    if i: t += GAPS.get(l['id'], GSEC if l['part'] != L[i - 1]['part'] else GAP) + l.get('silence_before', 0)
    tw = [dict(w=w['word'], s=round(t + w['start'], 3), e=round(t + w['end'], 3)) for w in spoken(mp3, l['id'])]
    cw = l['text'].split(); a = [norm(w) for w in cw]; b = [norm(w['w']) for w in tw]; out = [None] * len(cw)
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag == 'equal':
            for k in range(i2 - i1): out[i1 + k] = (tw[j1 + k]['s'], tw[j1 + k]['e'])
        elif i2 > i1:                          # the script's words here share the time of the voice's words here
            s = tw[j1]['s'] if j2 > j1 else (tw[j1 - 1]['e'] if j1 else t); e = tw[j2 - 1]['e'] if j2 > j1 else s + .2
            for k in range(i2 - i1): out[i1 + k] = (round(s + (e - s) * k / (i2 - i1), 3), round(s + (e - s) * (k + 1) / (i2 - i1), 3))
    assert all(out), l['id']
    lines.append(dict(id=l['id'], part=l['part'], start=nv(round(t, 3)), end=nv(round(t + d, 3)), text=l['text'], **({'silence_before': l['silence_before']} if l.get('silence_before') else {}), words=[dict(w=w, s=nv(s), e=nv(e)) for w, (s, e) in zip(cw, out)]))
    args += ['-i', mp3]; fl.append('[%d:a]afade=t=in:d=0.006,afade=t=out:st=%.3f:d=0.02,adelay=%d:all=1[a%d]' % (i, d - .02, round((t + off) * 1000), i)); t += d
    if l['id'] in PAUSES: p_ = round(PAUSES[l['id']] * 10) / 10; pauses.append(dict(after=l['id'], at=lines[-1]['end'], dur=p_)); off = round(off + p_, 1)
def align(text, tw, t0):
    cw = text.split(); a = [norm(w) for w in cw]; b = [norm(w['w']) for w in tw]; out = [None] * len(cw)
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag == 'equal':
            for k in range(i2 - i1): out[i1 + k] = (tw[j1 + k]['s'], tw[j1 + k]['e'])
        elif i2 > i1:
            s = tw[j1]['s'] if j2 > j1 else (tw[j1 - 1]['e'] if j1 else t0); e = tw[j2 - 1]['e'] if j2 > j1 else s + .2
            for k in range(i2 - i1): out[i1 + k] = (round(s + (e - s) * k / (i2 - i1), 3), round(s + (e - s) * (k + 1) / (i2 - i1), 3))
    assert all(out), text
    return [dict(w=w, s=s, e=e) for w, (s, e) in zip(cw, out)]
for r, j in RC:
    X = S['lines'][j]['id']; xi = next(n for n, q in enumerate(lines) if q['id'] == X); st = round(lines[xi]['end'] + RA[0], 3); d = RCD[r['id']]; mp3 = os.path.join(B, 'takes', IDX[r['id']] + '.mp3')
    tw = [dict(w=w['word'], s=round(st + w['start'], 3), e=round(st + w['end'], 3)) for w in spoken(mp3, r['id'])]
    lines.insert(xi + 1, dict(id=r['id'], part=r['part'], start=st, end=round(st + d, 3), text=r['text'], recap=True, words=align(r['text'], tw, st)))
    for p_ in pauses:
        if p_['after'] == X: p_['recap'] = r['id']
    n_ = len(fl); args += ['-i', mp3]; fl.append('[%d:a]afade=t=in:d=0.006,afade=t=out:st=%.3f:d=0.02,adelay=%d:all=1[a%d]' % (n_, d - .02, round(st * 1000), n_))
total = round(t + TAIL, 3); total = round(round(total * 30) / 30, 4); world_total = total
if off: total = round(total + off, 4)
fc = ';'.join(fl) + ';' + ''.join('[a%d]' % i for i in range(len(fl))) + 'amix=inputs=%d:normalize=0,apad=whole_dur=%.3f' % (len(fl), total)
raw = os.path.join(tempfile.gettempdir(), 'film_voz_raw_%d.wav' % os.getpid()); fcf = os.path.join(tempfile.gettempdir(), 'film_fc_%d.txt' % os.getpid()); open(fcf, 'w').write(fc + '[o]')
subprocess.run(args + ['-/filter_complex', fcf, '-map', '[o]', '-ar', '48000', '-c:a', 'pcm_f32le', raw], check=True)
m = json.loads(re.search(r'\{[^{}]*"input_i"[^{}]*\}', subprocess.run([FFMPEG, '-hide_banner', '-i', raw, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], capture_output=True, text=True).stderr).group(0))
gain = min(-16 - float(m['input_i']), -1.5 - float(m['input_tp'])); print('voice %.1f LUFS, true peak %.1f dB, gain %+.2f dB' % (float(m['input_i']), float(m['input_tp']), gain))
subprocess.run([FFMPEG, '-v', 'error', '-y', '-i', raw, '-af', 'volume=%.3fdB' % gain, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s24le', os.path.join(OUT, 'voz.wav')], check=True); os.remove(raw)
json.dump(dict(episode=ep, lang=lang, head=HEAD, total=total, fps=30, frames=round(total * 30), voice_gain_db=round(gain, 3), **(dict(pauses=pauses, world_total=world_total, world_frames=round(world_total * 30), **({'pause_flow': True} if BR.get('flow') else {})) if pauses else {}), lines=lines), open(os.path.join(TJ, 'time.json'), 'w', encoding='utf-8', newline='\n'), ensure_ascii=False, indent=0)
print('total %d:%05.2f, %d frames' % (total // 60, total % 60, round(total * 30)) + (' (%d breaths, %.1f s, after %s; the world clock %d:%05.2f)' % (len(pauses), off, ' '.join(p['after'] for p in pauses), world_total // 60, world_total % 60) if pauses else ''))
prev = None
for l in lines:
    if l['part'] != prev: print(' %s %d:%05.2f' % (l['part'], l['start'] // 60, l['start'] % 60), end=''); prev = l['part']
print()
