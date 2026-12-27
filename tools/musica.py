"""Puts a quiet music bed under a finished film and trims its silent ending. The picture and the subtitles are copied, never re-encoded:
the step is done on the finished file, with no new render.

    python tools/musica.py <ep> [lang] [--project=..] [--film=<film.mp4>] [--bed=<music file>] [--to=<out.mp4>] [options]
    python tools/musica.py --film=<film.mp4> --bed=<music file> --to=<out.mp4> [options]       (no project needed)

  <ep> <lang>   the film is the one tools/encode.py delivered; the result goes to <deliver>/music/<name>.mp4 unless --to is given
  --bed         the music file (any format ffmpeg reads); never kept in the engine. Or the project's finish.music.bed (a path from the project file)
  --level=-27   loudness of the bed (LUFS) where nobody speaks; under the voice it drops by itself (a sidechain)
  --tail=2.0    seconds kept after the last subtitle ends        --voice-end=<s>  where the voice ends, for a film with no subtitle track
  --xfade=6     seconds of cross-fade where the bed's loop joins   --dark=24   the picture level (0 to 255; black is 16) at which the trim may cut
  Each of these is also a key of the project's finish.music block.
Prints one line of JSON on stdout: {out, length, was, voice_end, cut, subtitles_identical, loudness, peak, was_loudness, was_peak, silence, was_silence, picture_identical}.

What it does, and why each guard is there:
  - The ending is cut `tail` seconds after the last subtitle ends, but never on a bright picture: the cut moves to the first dark moment (mean
    luma at or under `dark`; black is 16), or the whole ending is kept if the picture never gets dark. A cut on a lit frame looks like an error.
  - The bed is levelled before it is used (high-pass 60 Hz, dynamic normalisation, low-pass 9 kHz, without its first second and last four seconds,
    which are an intro and an ending), then repeated with a cross-fade until it covers the film, faded in over 1.5 s and out over up to 3 s.
  - It is laid under the film's own sound through a sidechain compressor keyed on the voice (threshold 0.02, ratio 3, attack 120 ms, release 1.4 s),
    so it rises in silences and drops under speech; the mix is limited to 0.84 as the film's own mix is.
  - Picture and subtitle tracks are copied (-c:v copy -c:s copy); the sound is encoded again (AAC 192 kbit/s). The result is checked: subtitles
    identical, the picture's frames byte-identical (an MD5 over every frame but the last two seconds), loudness, true peak and silence before and after."""
import json, os, re, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import settings, subs
pos, opt = settings.pos, settings.opt
M = settings.machine(); FFMPEG, FFPROBE = M['ffmpeg'], M['ffprobe']
P = None
if pos or not (opt.get('film') and opt.get('to')): P = settings.project()
get = subs.knobs(settings, P)
def mget(name, default):
    v = settings.opt.get(name.replace('_', '-'), settings.opt.get(name)); blk = ((P.cfg.get('finish') or {}).get('music') or {}) if P else {}
    if v is None: v = blk.get(name, default)
    if v is True: sys.exit('--%s needs a value: --%s=<value>' % (name, name))      # "--level -27" with a space would be read as the number 1
    return v if default is None else type(default)(v)
if P and pos:
    ep = pos[0]; lang = subs.language(settings, P); S = subs.deliver_dir(P, lang, settings, get); name = subs.film_name(P, ep, get)
    film = os.path.abspath(opt['film']) if opt.get('film') else os.path.join(S, name + '.mp4')
    to = os.path.abspath(opt['to']) if opt.get('to') else os.path.join(S, 'music', name + '.mp4')
else:
    if not (opt.get('film') and opt.get('to')): sys.exit('give <ep> [lang], or --film= and --to=')
    film = os.path.abspath(opt['film']); to = os.path.abspath(opt['to'])
bed = mget('bed', None)
if not bed: sys.exit('no music bed: give --bed=<file> or finish.music.bed in the project file')
bed = os.path.abspath(bed) if (opt.get('bed') or not P) else os.path.normpath(os.path.join(P.here, bed))
LEVEL, TAIL, XF, DARK = mget('level', -27.0), mget('tail', 2.0), mget('xfade', 6), mget('dark', 24.0); CODER = get('aac_coder', ''); LIMIT = get('limit', .84); AAC = get('aac_kbps', 192)
for f in (film, bed):
    if not os.path.exists(f): sys.exit('not found: ' + f)
os.makedirs(os.path.dirname(to), exist_ok=True)

def run(c):
    r = subprocess.run(c, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if r.returncode: sys.exit('FAILED: %s\n%s' % (' '.join(map(str, c))[:300], r.stderr[-1500:]))
    return r.stdout + r.stderr
def secs(p): return float(run([FFPROBE, '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p]).strip())
def loud(p):
    t = run([FFMPEG, '-hide_banner', '-nostats', '-i', p, '-vn', '-sn', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'])
    return float(re.findall(r'I:\s*(-?[\d.]+) LUFS', t)[-1]), float(re.findall(r'Peak:\s*(-?[\d.]+) dBFS', t)[-1])
def silence(p):
    t = run([FFMPEG, '-hide_banner', '-nostats', '-i', p, '-vn', '-sn', '-af', 'silencedetect=-50dB:d=0.5', '-f', 'null', '-'])
    return sum(float(x) for x in re.findall(r'silence_duration: ([\d.]+)', t))
def md5(p, end): return re.findall(r'MD5=(\w+)', run([FFMPEG, '-v', 'error', '-i', p, '-map', '0:v', '-frames:v', str(end), '-f', 'md5', '-']))[0]
_n, _d = run([FFPROBE, '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate', '-of', 'csv=p=0', film]).strip().strip(',').split('/'); fps = float(_n) / float(_d)      # "30/1"

# where the voice ends: the end of the last subtitle (the subtitles are the script's words timed by the voice)
srt = None
try: srt = run([FFMPEG, '-v', 'error', '-i', film, '-map', '0:s:0', '-f', 'srt', '-'])
except SystemExit: srt = None
if srt and re.findall(r'--> (\d+):(\d+):(\d+),(\d+)', srt):
    h, m, s, ms = map(int, re.findall(r'--> (\d+):(\d+):(\d+),(\d+)', srt)[-1]); voice_end = h * 3600 + m * 60 + s + ms / 1000
elif opt.get('voice-end'): voice_end = float(opt['voice-end'])
else: sys.exit('the film has no subtitle track to say where the voice ends: give --voice-end=<seconds>')
full = secs(film); total = min(full, voice_end + TAIL)
# never cut on a bright picture: move the end to the first dark moment (mean luma 24 or less; black is 16), or keep the whole ending
lum = run([FFMPEG, '-v', 'error', '-ss', '%.3f' % total, '-i', film, '-an', '-sn', '-vf', 'fps=10,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'])
lum = [float(x) for x in re.findall(r'YAVG=([\d.]+)', lum)]
dark = next((i for i, y in enumerate(lum) if y <= DARK), None)
total = full if dark is None else min(full, total + dark / 10)

with tempfile.TemporaryDirectory() as T:
    flat, loop, mix = (os.path.join(T, n) for n in ('flat.wav', 'loop.wav', 'mix.wav'))
    # one even level from start to end, without its silent edges
    n = secs(bed)
    if n <= 5: sys.exit('the music bed must be longer than the five seconds trimmed from it')
    run([FFMPEG, '-v', 'error', '-y', '-ss', '1', '-t', '%.2f' % (n - 5), '-i', bed, '-af', 'highpass=f=60,dynaudnorm=f=500:g=31:p=0.5:m=6,lowpass=f=9000', '-ar', '48000', '-c:a', 'pcm_s24le', flat])
    reps, piece = 1, secs(flat)
    if piece < total + 1 and piece <= XF:
        sys.exit('cannot loop %.3f s of music with a %d s cross-fade: use a longer bed or a shorter --xfade' % (piece, XF))
    gain = LEVEL - loud(flat)[0]
    while reps * (piece - XF) + XF < total + 1: reps += 1       # enough repeats, each joined to the next by a cross-fade, to cover the film with a second to spare
    chain, last = '', '[0:a]'
    for i in range(1, reps):
        chain += '%s[%d:a]acrossfade=d=%d:c1=qsin:c2=qsin[x%d];' % (last, i, XF, i)
        last = '[x%d]' % i
    run([FFMPEG, '-v', 'error', '-y'] + sum(([ '-i', flat] for _ in range(reps)), []) + ['-filter_complex', chain + '%svolume=%.2fdB,afade=t=in:d=1.5,atrim=0:%.3f,afade=t=out:st=%.3f:d=%.2f[o]' % (last, gain, total, max(voice_end, total - 3), min(3, total - voice_end)), '-map', '[o]', '-c:a', 'pcm_s24le', loop])
    run([FFMPEG, '-v', 'error', '-y', '-i', film, '-i', loop, '-filter_complex',
         '[0:a]atrim=0:%.3f,asplit=2[v][k];[1:a][k]sidechaincompress=threshold=0.02:ratio=3:attack=120:release=1400:knee=6[b];[v][b]amix=inputs=2:normalize=0,alimiter=limit=%g:level=0[o]' % (total, LIMIT),
         '-map', '[o]', '-ar', '48000', '-c:a', 'pcm_s24le', mix])
    run([FFMPEG, '-v', 'error', '-y', '-i', film, '-i', mix, '-map', '0:v', '-map', '1:a'] + (['-map', '0:s'] if srt is not None else []) + ['-map_metadata', '0', '-c:v', 'copy'] + (['-c:s', 'copy'] if srt is not None else []) + ['-c:a', 'aac'] + (['-aac_coder', CODER] if CODER else []) + ['-b:a', '%dk' % AAC, '-movflags', '+faststart', '-t', '%.3f' % total, to])

frames = int(total * fps) - 60
same_subs = (run([FFMPEG, '-v', 'error', '-i', to, '-map', '0:s:0', '-f', 'srt', '-']) == srt) if srt is not None else None
pic = md5(to, frames) == md5(film, frames); (I1, P1), (I0, P0) = loud(to), loud(film); s1, s0 = silence(to), silence(film)
print('%s' % os.path.basename(to), file=sys.stderr)
print('  length      %.1f s, was %.1f (voice ends %.1f)' % (secs(to), full, voice_end), file=sys.stderr)
print('  cut         %s' % ('no trim: ending never gets dark' if dark is None else 'picture level %.0f at the cut' % lum[dark]), file=sys.stderr)
print('  subtitles   %s' % ('no track' if same_subs is None else 'identical' if same_subs else 'DIFFER'), file=sys.stderr)
print('  loudness    %.1f LUFS, peak %.1f dBFS; was %.1f, %.1f' % (I1, P1, I0, P0), file=sys.stderr)
print('  silence     %.1f s below -50 dB, was %.1f s' % (s1, s0), file=sys.stderr)
print('  picture     %s' % ('identical to the approved film' if pic else 'DIFFERS'), file=sys.stderr)
print(json.dumps(dict(out=to, length=round(secs(to), 2), was=round(full, 2), voice_end=round(voice_end, 2), cut=None if dark is None else round(lum[dark]), subtitles_identical=same_subs, loudness=I1, peak=P1, was_loudness=I0, was_peak=P0, silence=round(s1, 1), was_silence=round(s0, 1), picture_identical=pic)))
sys.exit(0 if pic and same_subs is not False else 1)
