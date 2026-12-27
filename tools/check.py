"""Checks a finished film.
    python tools/check.py <ep> [lang] [--project=..] [--file=<film.mp4>] [--srt=<film.srt>] [--out=<folder>] [options]
  -> <out>/<stem>_check.txt and <out>/<stem>_sheet.jpg (<out> is --out, else the delivery folder of tools/encode.py; the film itself is only read)
  stdout: one line of JSON {"ok": bool, "problems": [...], "notes": [...], "checks": file of lines}; the lines go to stderr. Exit 1 if there are problems.

What it looks at (a PROBLEM stops "ok"; a NOTE is reported and does not):
  the file          length against the film's, picture and colour tags (range, matrix, transfer, primaries: all four must be set, or a player guesses),
                    tracks and subtitle tracks
  the frames        how many were captured and how many are path-traced; white, black and held-still pictures (still is allowed only inside the
                    film's silent pauses and the holds its shots declare, read from <work>/<ep>/<lang>/facts.json); frames that do not belong (tools/glitch.py, every frame against its neighbours)
  the subtitles     the .srt against the script word for word; and, from the welcome film's check, the time file's words against the script
                    line by line (a time file out of step with the script is a problem even when the subtitles look right)
  the text          every on-screen text of the script used by the film (with --window: the texts of the sections the stretch touches)
  the sound         loudness and true peak; real silence in the pauses; and, from the welcome film's check, SOUND ADDED BY THE ENCODER: 10 ms
                    blocks of the file that are far from the mix it was made from (an AAC encoder can add a burst; see tools/glitch.py).
                    Listed as a note; a problem only past --burst-fail
  the voice         the final mix heard by Whisper take by take against the script (a note: spellings and homophones differ)
  the contact sheet one frame per shot
Options (command line, or the project's "finish" block):
  --window=<from>,<to>   check only that stretch of the film, in seconds (the heavy parts, Whisper and the frames, are what it saves)
  --cut                  the file is only that stretch (made with encode.py --from --len); without it the file is the whole film
  --frames=<folder>      the frames to read (default <work>/<ep>/<lang>/frames)
  --whisper=cpu|cuda     where Whisper runs (default: the machine's whisper_device; cuda falls back to cpu if it cannot start)
  --whisper-model=large-v3   --whisper-prompt="words the voice says that a model may not know"   --no-whisper
Targets: --lufs=-16 (a film passes within 0.5 LU), --true-peak-max=-1.0 dBFS. Sound the encoder added: --burst-limit=0.12 is the level at which
a block is listed (a note, as in the welcome film's check); --burst-fail=<level> makes blocks further than that a problem (not set: none is). Whisper's spellings: finish.spelling {"word": "same word"}."""
import difflib, glob, json, os, re, subprocess, sys, unicodedata
from fractions import Fraction
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import settings, subs, glitch
import numpy as np
from PIL import Image, ImageDraw
pos, opt = settings.pos, settings.opt
if not pos: sys.exit(__doc__)
P = settings.project(); M = settings.machine(); FFMPEG, FFPROBE = M['ffmpeg'], M['ffprobe']; get = subs.knobs(settings, P)
ep = pos[0]; lang = subs.language(settings, P); O = P.out(ep, lang); S = subs.deliver_dir(P, lang, settings, get)
name = opt.get('name') or subs.film_name(P, ep, get)
mp4 = os.path.abspath(opt['file']) if opt.get('file') else os.path.join(S, name + '.mp4'); stem = os.path.splitext(os.path.basename(mp4))[0]
srtf = os.path.abspath(opt['srt']) if opt.get('srt') else os.path.join(os.path.dirname(mp4), stem + '.srt')
FR = os.path.abspath(opt['frames']) if opt.get('frames') else os.path.join(O, 'frames')
out, problems, notes = [], [], []
def say(*a): s = ' '.join(str(x) for x in a); print(s, file=sys.stderr); out.append(s)
def bad(msg): problems.append(msg); say('PROBLEM:', msg)
def note(msg): notes.append(msg)
T = json.load(open(P.ep(ep, lang, 'time.json'), encoding='utf-8')); SC = json.load(open(P.ep(ep, lang, 'script.json'), encoding='utf-8')); SX = json.load(open(os.path.join(O, 'sfx.json'), encoding='utf-8'))
fps = T.get('fps', 30); patches = subs.patches_of(P, ep, lang); Tp = subs.patch_lines(T, patches)
# the stretch under check: the whole film, or --window=a,b; CUT says the file holds only that stretch
if opt.get('window'): w0, w1 = map(float, opt['window'].split(',')); WIN = True
else: w0, w1, WIN = 0.0, T['total'], False
CUT = bool(opt.get('cut')); lo, hi = round(w0 * fps), round(w1 * fps) if WIN else T['frames']; fstart = 0 if CUT else w0; flen = w1 - w0
def decode_args(): return ([] if CUT or not WIN else ['-ss', '%.3f' % w0]) + (['-t', '%.3f' % flen] if WIN else [])
pr = json.loads(subprocess.run([FFPROBE, '-v', 'error', '-show_format', '-show_streams', '-of', 'json', mp4], capture_output=True, text=True).stdout)
v = [s for s in pr['streams'] if s['codec_type'] == 'video'][0]; a = [s for s in pr['streams'] if s['codec_type'] == 'audio'][0]
dur = float(pr['format']['duration']); expect = flen if WIN else T['total']
say('FILE', os.path.basename(mp4), '%.1f MB' % (os.path.getsize(mp4) / 1e6), '| length %d:%05.2f' % (dur // 60, dur % 60), '| expected %.2f s' % expect + (' (stretch %.1f to %.1f s%s)' % (w0, w1, ', the file holds only this stretch' if CUT else ' of the whole film') if WIN else ''))
if (CUT or not WIN) and abs(dur - expect) > .1: bad('the film is %.2f s long, the script says %.2f s' % (dur, expect))
say('PICTURE', v['codec_name'], v['profile'], '%sx%s' % (v['width'], v['height']), v['r_frame_rate'], v['pix_fmt'], 'range', v.get('color_range'), 'matrix', v.get('color_space'), 'transfer', v.get('color_transfer'), 'primaries', v.get('color_primaries'), '| %.1f Mbit/s' % (float(pr['format']['bit_rate']) / 1e6))
# The audio can outlast the picture. Count decoded frames, even when the container lists the right length.
expected_frames = hi - lo if CUT else T['frames']
video = subprocess.run([FFPROBE, '-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'json', mp4], capture_output=True, text=True)
try: decoded = int(json.loads(video.stdout)['streams'][0]['nb_read_frames'])
except (ValueError, KeyError, TypeError, IndexError): decoded = None
if video.returncode or video.stderr.strip() or decoded != expected_frames:
    bad('video decode: expected %d frames, got %s' % (expected_frames, video.stderr.strip()[:200] or decoded or 'no count'))
try:
    if not (abs(float(Fraction(v['avg_frame_rate'])) - fps) <= .001 and abs(float(v['duration']) * fps - expected_frames) <= .5):
        bad('video stream is %s s at %s fps, expected %d frames at %g fps' % (v['duration'], v['avg_frame_rate'], expected_frames, fps))
except (KeyError, ValueError, TypeError, ZeroDivisionError): bad('cannot verify video duration or frame rate')
# Guard (from the welcome film): the colour tags. With any of the four missing a player decides the colours itself, and the same film looks different on two screens.
tags = (v.get('color_range'), v.get('color_space'), v.get('color_transfer'), v.get('color_primaries'))
if tags != ('tv', 'bt709', 'bt709', 'bt709'): bad('colour tags are %s, expected tv, bt709, bt709, bt709' % (tags,))
nsub = len([s for s in pr['streams'] if s['codec_type'] == 'subtitle']); say('SOUND', a['codec_name'], a['sample_rate'], 'Hz', a['channels'], 'ch', '| subtitle tracks:', nsub)
if nsub < 1: bad('no subtitle track in the file')
# ---- frames
names = {int(os.path.basename(f)[2:7]): f for f in glob.glob(os.path.join(FR, 'f_*.jpg'))}; how = json.load(open(os.path.join(FR, 'frames.json'))) if os.path.exists(os.path.join(FR, 'frames.json')) else {}
have = [n for n in range(lo, hi) if n in names]; npt = sum(1 for n in have if how.get(str(n)) == 'p')
# Guard: the capture writes frames.json last (how each frame was made). The series' check stopped without it: a capture that did not finish.
if not how: bad('no frames.json in %s: the capture did not finish, or these are not its frames' % FR)
ok_n = len(have) == hi - lo and (WIN or len(names) == T['frames'])
say('FRAMES captured', len(have) if WIN else len(names), 'expected', hi - lo, 'match:', ok_n, '| path-traced', npt, '(%.1f%%)' % (100 * npt / max(1, len(have))), '| drawn by the page', len(have) - npt)
if not ok_n: bad('frames: %d of the %d expected are in %s' % (len(have), hi - lo, FR))
think = SX.get('silent', []); white, black, frozen, prev, run = [], [], [], None, 0
for i in range(lo, hi, 3):
    if i not in names: continue
    im = np.asarray(Image.open(names[i]).convert('L').resize((160, 90)), dtype=np.float32); m = float(im.mean()); t = i / fps
    if m > 200: white.append(round(t, 1))                       # 200 of 255 on average: a white or flashed frame (the series' own level)
    if m < .8: black.append(round(t, 1))                        # a black frame; the first and last seconds may be black on purpose
    still = prev is not None and float(np.abs(im - prev).mean()) < .012 and not any(a_ - .3 <= t <= b_ + .5 for a_, b_ in think)       # a picture that does not change, outside the pauses (every sample is 0.1 s apart)
    if still: run += 1
    else:
        if run >= 15: frozen.append((round(t - run * .1, 1), round(t, 1)))
        run = 0
    prev = im
iv = []
for t in black:
    if iv and t - iv[-1][1] < .35: iv[-1][1] = t
    else: iv.append([t, t])
say('WHITE frames:', white or 'none'); say('BLACK stretches (expected only at the very start and end):', [(x, y) for x, y in iv] or 'none'); say('PICTURE HELD STILL for 1.5 s or more outside the pause', [(round(x, 1), round(y, 1)) for x, y in think], ':', frozen or 'none')
if white: bad('white frames at %s s' % white[:8])
# The series' gate did not count a still inside a declared breath of the voice (time.json "pauses": half a second before to 0.6 s
# after it), where the picture holds on purpose. A still that is black from end to end is the black stretch above, not a second finding.
br = [(p['at'] - .5, p['at'] + p['dur'] + .6) for p in (T.get('pauses') or [])]
# A hold the film's own shots declare (page/devices.js: a shot that returns hold or holds; the gate keeps them, on the film's clock, in
# <work>/<ep>/<lang>/facts.json "declared": [[from, to, shot], ...]) is a picture held still on purpose, as long as it is declared.
declared = []
try: facts = json.load(open(os.path.join(O, 'facts.json'), encoding='utf-8-sig'))
except (OSError, ValueError): facts = {}
try: declared = [(float(h[0]), float(h[1])) for h in (facts.get('declared') or [])]
except (OSError, ValueError, TypeError, IndexError): declared = []
say('DECLARED HOLDS (the film\'s shots say the picture stands still here):', [(round(x, 2), round(y, 2)) for x, y in declared] or 'none')
faulty = [s for s in frozen if not any(a_ <= s[0] and s[1] <= b_ for a_, b_ in br) and not any(x - .35 <= s[0] and s[1] <= y + .35 for x, y in iv) and not any(x - .35 <= s[0] and s[1] <= y + .35 for x, y in declared)]
if faulty: bad('the picture is held still at %s' % faulty[:5])
elif frozen: note('the picture is held still only inside declared breaths, declared holds or black stretches: %s' % frozen[:5])
if iv: note('black stretches %s (a black beat is allowed at the start and end of a film)' % [(x, y) for x, y in iv][:6])
gn, gb = glitch.find(FR, lo, hi, fps) if len(have) == hi - lo else (0, []); mixed = 0; notes_g = []
for g_ in gb:
    f, k = g_['frame'], g_['count']; inside = {how.get(str(x)) for x in range(f, f + k)}; around = {how.get(str(f - 1)), how.get(str(f + k))}
    ln = ' frame %d (%.2f s), %d frame(s): differs %.2f from the frame before, while the frames around it differ %.2f' % (f, f / fps, k, g_['differs'], g_['around'])
    if inside != around: mixed += 1; notes_g.append(ln.strip() + ' [a %s frame among %s ones: plates not complete, not a fault of the picture]' % ('path-traced' if inside == {'p'} else 'page-drawn', 'page-drawn' if inside == {'p'} else 'path-traced'))
    else: notes_g.append(ln.strip())
say('FRAMES THAT DO NOT BELONG (every frame against its neighbours; cuts are not counted):', '%d frames; %d runs of frames that do not belong' % (gn, len(gb)), '| of them', mixed, 'are only a traced frame beside a page-drawn one |', ' | '.join(notes_g) if notes_g else '')
# The series' gate failed a film on any such run, also where it is only a traced frame beside page-drawn ones: that film's plates are not complete.
if gb: bad('%d runs of frames that do not belong%s (see the check file)' % (len(gb), ', %d of them a traced frame beside page-drawn ones: plates not complete' % mixed if mixed else ''))
# ---- subtitles: the file against the script, word for word
srt = open(srtf, encoding='utf-8').read(); cues = subs.parse_srt(srt)
cap = lambda cs: ' '.join(' '.join(t.split('\n')).strip() for t in cs); ptext = {l['id']: l['text'] for l in Tp['lines']}; want = ' '.join(x for x in (ptext.get(l['id'], l['text']) for l in SC['lines']) if x)      # the script's words, less any a patch took out
if WIN: want_all = want; win_cues = subs.cut_srt(srt, w0, w1)[1]; got = cap(win_cues); same = got in want_all; say('SUBTITLE FILE, cues of the stretch, are a run of the script\'s words:', same, '| words', len(got.split()))
else: got = cap([t for _, _, t in cues]); same = got == want; say('SUBTITLE FILE equals the script word for word:', same, '| words', len(got.split()), 'of', len(want.split()))
if not same: bad('the subtitle file differs from the script')
if patches: say('PATCHES applied to this film:', [(p['kind'], p['a'], p['b']) for p in patches])
# Guard (from the welcome film): each take's words in the time file against the script's text for that take, so a time file that has drifted from the script cannot hide behind subtitles built from it.
byid = {l['id']: l['text'] for l in SC['lines']}; drift = [l['id'] for l in T['lines'] if l['id'] in byid and ' '.join(w['w'] for w in l['words']) != byid[l['id']]]
say('TIME FILE words equal the script, take by take:', not drift, drift or '')
if drift: bad('the time file differs from the script in takes %s' % drift[:8])
# ---- text on screen: the page records which texts it drew and which the plan deliberately left out
unused = set(facts.get('unused') or [])
used = set(SX.get('text_used', []))
if not WIN:
    allt = [(s['n'], i, x) for s in SC['sections'] for i, x in enumerate(s['texto']) if x and '%d:%d' % (s['n'], i) not in unused]; miss = [(n, x) for n, i, x in allt if '%d:%d' % (n, i) not in used]
    say('ON-SCREEN TEXT: the script gives', len(allt), 'texts; used by the film', len(allt) - len(miss), '| not used:', miss or 'none', '| (every text on screen comes from the script: the code types none)')
    if miss: bad('%d on-screen texts of the script are not used' % len(miss))
else:
    # a stretch: the texts of the sections the stretch touches (a section runs from its first take's start to its last take's end; a
    # section is the number in the take's part, "s06" is section 6). The page records which texts it drew over the whole film, so
    # what must be in that record is the stretch's share of the script's texts.
    span = {}
    for l_ in T['lines']:
        m_ = re.search(r'\d+', str(l_.get('part', '')))
        if m_: n_ = int(m_.group()); a0, b0 = span.get(n_, (l_['start'], l_['end'])); span[n_] = (min(a0, l_['start']), max(b0, l_['end']))
    touched = {n_ for n_, (a0, b0) in span.items() if a0 < w1 and b0 > w0}
    allt = [(s['n'], i, x) for s in SC['sections'] if s['n'] in touched for i, x in enumerate(s['texto']) if x and '%d:%d' % (s['n'], i) not in unused]; miss = [(n, x) for n, i, x in allt if '%d:%d' % (n, i) not in used]
    if not touched: say('ON-SCREEN TEXT: not checked, no take of the stretch names a section'); note('on-screen text not checked in this stretch: no take names its section')
    else:
        say('ON-SCREEN TEXT of the stretch (sections %s): the script gives' % sorted(touched), len(allt), 'texts; used by the film', len(allt) - len(miss), '| not used:', miss or 'none')
        if miss: bad('%d on-screen texts of the stretch\'s sections are not used' % len(miss))
# ---- sound
r = subprocess.run([FFMPEG, '-hide_banner', '-nostats'] + decode_args() + ['-i', mp4, '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True).stderr; I = re.findall(r'I:\s+(-?[\d.]+) LUFS', r); Pk = re.findall(r'Peak:\s+(-?[\d.]+) dBFS', r)
say('LOUDNESS integrated', I[-1] if I else '?', 'LUFS, true peak', Pk[-1] if Pk else '?', 'dBFS' + (' (of the stretch, not of the film)' if WIN else ''))
target = get('lufs', -16.0)
if I and not WIN and abs(float(I[-1]) - target) > .5: bad('loudness %s LUFS, target %g' % (I[-1], target))
if Pk and float(Pk[-1]) > get('true_peak_max', -1.0): bad('true peak %s dBFS is above %g' % (Pk[-1], get('true_peak_max', -1.0)))
pcm = np.frombuffer(subprocess.run([FFMPEG, '-v', 'error'] + decode_args() + ['-i', mp4, '-f', 'f32le', '-ac', '1', '-ar', '16000', '-'], capture_output=True, check=True).stdout, np.float32)
for a_, b_ in think:
    if WIN and not (a_ >= w0 and b_ <= w1): continue
    seg = pcm[int((a_ + .2 - w0) * 16000):int((b_ - .2 - w0) * 16000)]; sil = float(np.abs(seg).max()); say('SILENCE in the pause %.1f to %.1f s: peak %.5f (%s)' % (a_, b_, sil, 'silent' if sil < 2e-4 else 'NOT silent'))
    if sil >= 2e-4: bad('sound in the silent pause %.1f to %.1f s' % (a_, b_))
mixf = os.path.join(O, 'mix.wav')
if os.path.exists(mixf):
    BL = get('burst_limit', .12); nb, bu = glitch.bursts(mp4, mixf, FFMPEG, limit=BL, a=w0, n=flen if WIN else None, enc_a=0 if CUT else None); say('SOUND ADDED BY THE ENCODER (10 ms blocks more than %g away from the mix it was made from; %d blocks compared):' % (BL, nb), bu if bu else 'none')
    if not nb: bad('the encoded sound could not be compared with the mix (0 blocks)')
    # Listed for a person to listen to, as the welcome film's check listed it; by itself it does not stop "ok". At 192 kbit/s with ffmpeg's own
    # AAC coder ordinary coding noise passes 0.12 on sharp sounds: 22 of the series' 29 approved English films have such blocks (most under
    # 0.2, the worst 0.31), so a verdict at that level would fail films the series delivered. A project that wants it binding gives
    # burst_fail (the finish block, or --burst-fail=): a block further than that from the mix is a problem.
    BF = get('burst_fail', 0.0); far = [b for b in bu if BF and b[1] > BF]
    if far: bad('the encoder added sound at %s' % far[:6])
    elif bu: note('the encoded sound is more than %g from the mix at %s: listen there' % (BL, bu[:6]))
else: say('SOUND ADDED BY THE ENCODER: not checked, there is no mix.wav in', O); note('no mix.wav to compare the encoded sound with')
# ---- the voice, heard
if not opt.get('no-whisper'):
    try:
        import site
        for sp in site.getsitepackages():
            for d in ('nvidia/cublas/bin', 'nvidia/cudnn/bin'):
                p = os.path.join(sp, d)
                if os.path.isdir(p): os.add_dll_directory(p); os.environ['PATH'] = p + os.pathsep + os.environ['PATH']
        from faster_whisper import WhisperModel
        dev = get('whisper', M.get('whisper_device', 'cuda')); mdl = get('whisper_model', 'large-v3')
        used_dev = 'cuda'
        try:
            if dev != 'cuda': raise RuntimeError('cpu asked for')
            WM = WhisperModel(mdl, device='cuda', compute_type='float16')
        except Exception: used_dev = 'cpu'; WM = WhisperModel(mdl, device='cpu', compute_type='int8')
        # the digits and spellings Whisper writes differently from a script: counted as the same word
        NUM = {'zero': '0', 'one': '1', 'two': '2', 'three': '3', 'four': '4', 'five': '5', 'six': '6', 'seven': '7', 'eight': '8', 'nine': '9', 'ten': '10', 'twelve': '12', 'percent': '', 'per': '', 'cent': '', 'organization': 'organisation', 'digitized': 'digitised', 'color': 'colour', 'anonymize': 'anonymise', **(get('spelling', {}) or {})}
        def norm(s): s = ''.join(c for c in unicodedata.normalize('NFD', s.lower()) if not unicodedata.combining(c)); s = re.sub(r'(\d),(\d)', r'\1\2', s).replace('%', ' ').replace('co-operation', 'cooperation').replace('programme', 'program').replace('keyword', 'key word'); return [NUM.get(w, w) for w in re.sub(r'[^a-z0-9 ]+', ' ', s).split() if NUM.get(w, w) != '']
        wrong, heard = [], 0
        for l in Tp['lines']:
            if WIN and not (l['start'] >= w0 and l['end'] <= w1): continue
            if not l['words']: continue
            # line by line, each cut from the final mix where it is spoken: heard over a whole film, Whisper loops and invents text in the silences
            seg = pcm[max(0, int((l['start'] - .25 - w0) * 16000)):int((l['end'] + .3 - w0) * 16000)]; heard += 1
            segs, _ = WM.transcribe(seg, language=lang, beam_size=5, initial_prompt=get('whisper_prompt', '') or None)
            A, B = norm(l['text']), norm(' '.join(x.text.strip() for x in segs)); d = [(t, ' '.join(A[i1:i2]), ' '.join(B[j1:j2])) for t, i1, i2, j1, j2 in difflib.SequenceMatcher(None, A, B, autojunk=False).get_opcodes() if t != 'equal']
            if d: wrong.append((l['id'], d))
        say('HEARD by Whisper in the final mix, take by take (%d takes, on %s); takes with any difference from the script:' % (heard, used_dev), wrong or 'none')
        if wrong: note('Whisper heard a difference in takes %s' % [w[0] for w in wrong])
    except Exception as e: say('Whisper check not run:', repr(e)[:300]); note('Whisper check not run: ' + repr(e)[:120])
else: say('HEARD: not run (--no-whisper)')
# ---- contact sheet: one frame per shot
sh = sorted(({**s, 't0': s.get('t0f', s['t0']), 't1': s.get('t1f', s['t1'])} for s in SX.get('shots', [])), key=lambda s: s['t0']);      # t0f/t1f: on the film's clock when the film has breaths
# one frame per shot, 60 % of the way through it. Whole film: a shot whose frame lies past the last one shows the last frame (the series' clamp), so no
# shot is left off the sheet. A stretch: only the shots whose frame is inside it.
last = max(names) if names else -1
def pick(s): f = int((s['t0'] + (s['t1'] - s['t0']) * .6) * fps); return f if WIN else min(last, f)
sh = [s for s in sh if pick(s) in names and (not WIN or lo <= pick(s) < hi)]
if sh:
    cols = 8; w, h = 480, 270
    if WIN: cols = min(4, len(sh)); w, h = 640, 360      # a stretch has a few shots: a sheet of them is made to be judged, so each tile is larger (the whole film's tiles are 480 wide, never less)
    img = Image.new('RGB', (cols * w, ((len(sh) + cols - 1) // cols) * h), (0, 0, 0)); dr = ImageDraw.Draw(img)
    for i, s in enumerate(sh):
        f = pick(s); img.paste(Image.open(names[f]).convert('RGB').resize((w, h), Image.LANCZOS), ((i % cols) * w, (i // cols) * h)); dr.text(((i % cols) * w + 6, (i // cols) * h + h - 14), '%s  %d:%04.1f%s' % (s['id'], f / fps // 60, f / fps % 60, '' if how.get(str(f)) == 'p' else '  (page)'), fill=(255, 255, 255))
    os.makedirs(S, exist_ok=True); img.save(os.path.join(S, stem + '_sheet.jpg'), quality=88); say('CONTACT SHEET', stem + '_sheet.jpg', len(sh), 'shots')
say('VERDICT', 'ok' if not problems else '%d problem(s)' % len(problems), '| notes: %d' % len(notes))
cf = os.path.join(S, stem + '_check.txt'); open(cf, 'w', encoding='utf-8', newline='\n').write('\n'.join(out) + '\n')
print(json.dumps(dict(ok=not problems, problems=problems, notes=notes, checks=cf))); sys.exit(1 if problems else 0)
