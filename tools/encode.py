"""Mixes a film's sound and encodes it from its captured frames.
    python tools/encode.py <ep> [lang] [--project=..] [--out=<folder>] [options]

  <deliver>/<name>.mp4        picture, voice + sound effects at -16 LUFS, and the subtitles as a soft track.
                              H.264 in two passes to a size: 12.5 MB for each minute of film (about 110 MB for 9 min)
  <deliver>/<name>_chat.mp4   a small copy for sending (1280x720, HEVC, two passes). Its size follows the film's length, 6.25 MB for
                              each minute, never over 29 MiB (messengers refuse more) and never over the film file beside it: a film
                              of five minutes or more gets the whole 29 MiB, as before; a short one gets a file in proportion
  <deliver>/<name>.srt        the script's own words, timed by the voice (nothing is burned into the picture: never the voice transcribed)
  <work>/<ep>/<lang>/mix.wav  the film's final sound (24-bit), kept: check.py compares the encoded file with it
  <work>/<ep>/<lang>/master.mp4   only with --master: constant quality 17 (about 100 MB a minute), to cut from
<deliver> is --out, else the project's finish.deliver, else <work>/deliver/<lang>. <name> is --name, else the film's number and id
("07_intro" for an episode called e07_intro). The frames go through grey unless plan.json says "colour": true (or says nothing and the theme has a sky), then to limited-range BT.709 H.264.
Reads <work>/<ep>/<lang>/voz.wav (tools/tiempo.py), sfx.wav (tools/sonido.cjs) and frames/ (tools/captura.cjs); the episode's
time.json and plan.json from the project. Prints one line of JSON on stdout (files, cues, the mix's loudness); the rest on stderr.

Options (all optional; each also a key of the project's "finish" block, see tools/subs.py):
  --from=<s> --len=<s>   encode only that stretch of the film (a preview or a proof): frames, sound and subtitles are cut to it, the
                         mix is still made and its level measured on the whole film, and the stretch's size follows its length
  --mix-only             make mix.wav and stop           --subs-only   write the subtitle file and stop        --no-chat   no sending copy
  --master               also the constant-quality master
  --voice=<wav> --sfx=<wav> --frames=<folder>   other inputs than the work folder's
  --sfx-gain=0.55   how loud the effects sit under the voice (a plain volume)
  --lufs=-16        the film's integrated loudness; --limit=0.84   the limiter's ceiling (linear, about -1.5 dBFS)
  --mb-per-min=12.5 or --mb=<whole film>     --aac-kbps=192     --aac-coder=fast (default: ffmpeg's own, twoloop)
                         The default stays ffmpeg's own, by measurement (26 Dec 2026: the 15.8 s of voice of explicador_ania's pilot
                         s06, voice only, from its 24-bit WAV, decoded again and aligned to the sample). At 192 kbit/s both keep the
                         loudness to 0.0 LU and the peak. Against the WAV the default is nearer in the spectrum where it matters: rms
                         2.17 dB against 4.25, log-spectral distance 4.67 against 5.53, the band above 10 kHz 0.16 dB low against 1.18
                         dB low; fast is nearer only in the mean (0.91 dB against 0.95) and on the waveform (SNR 50.7 dB against 42.1),
                         which a listener does not hear. At 64 kbit/s (the sending copy) fast loses the top: rms 32.6 dB against 22.7,
                         above 10 kHz 53 dB low against 28. Proof: proof/rules/encode_test.cjs, the case on the AAC coder.
  --chat-mib=29 --chat-mb-per-min=6.25       the sending copy: its ceiling, and its size for each minute of film. It aims at the least
                         of the ceiling, the size its length gives and the size of the film file; what set it is in the result line
                         ("chat": {"by": "chat_mib" | "length" | "master"}). Should it still come out larger than the film file (a
                         film of a second or two, where the container outweighs the picture), the film file itself is the copy
  --size-plan            print the sizes this run would aim at ({"seconds", "master": {...}, "chat": {...}}) and stop: nothing is
                         read but the film's clock and plan, nothing is written

PATCHES: a change made only in a finished film (a phrase taken out of the voice and the subtitles after delivery) is undone by any
rebuild. List it in the project instead, per episode and language, and every build applies it:
  "patches": {"<ep>": {"<lang>": [{"cut": [60.25, 61.5], "note": "why"}, {"mute": [12.0, 12.4]}]}}
cut = the voice goes quiet in that range and the subtitle words spoken there are removed; mute = the voice only. Seconds are the
film's clock. See tools/subs.py for the details. Nothing here changes the picture or the film's length."""
import json, os, re, shutil, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import settings, subs
pos, opt = settings.pos, settings.opt
if not pos: sys.exit(__doc__)
P = settings.project(); M = settings.machine(); FFMPEG, FFPROBE = M['ffmpeg'], M['ffprobe']; get = subs.knobs(settings, P)
ep = pos[0]; lang = subs.language(settings, P); O = P.out(ep, lang)
name = opt.get('name') or subs.film_name(P, ep, get)
T = json.load(open(P.ep(ep, lang, 'time.json'), encoding='utf-8')); PLAN = json.load(open(P.ep(ep, 'plan.json'), encoding='utf-8')); total = T['total']; fps = T.get('fps', 30)
SFX = get('sfx_gain', .55); LUFS = get('lufs', -16.0); TP = get('true_peak', -1.5); LIMIT = get('limit', .84); AAC = get('aac_kbps', 192); CHAT_AAC = get('chat_aac_kbps', 64); CODER = get('aac_coder', '')
ISO = {'en': 'eng', 'es': 'spa', **(get('iso', {}) or {})}
def run(a):
    try: subprocess.run(a, check=True)
    except subprocess.CalledProcessError: sys.exit('FAILED: ' + ' '.join(map(str, a))[:300])
# Guard: a time file of another film or language (a folder copied and not renamed) would give a film with the wrong words under it.
if T['episode'] != ep or T['lang'] != lang: sys.exit('Wrong episode or language: %s has the time file of %s %s' % (ep, T['episode'], T['lang']))
if lang not in ISO: sys.exit('no three-letter language code for %r: give finish.iso {"%s": "..."} in the project file' % (lang, lang))
patches = subs.patches_of(P, ep, lang); R = subs.rules(P)
# the stretch to encode: the whole film unless --from/--len
w0 = float(opt.get('from', 0)); wl = float(opt['len']) if opt.get('len') else total - w0; WIN = bool(opt.get('from') or opt.get('len')); f0 = round(w0 * fps); nfr = round(wl * fps)
if w0 < 0 or w0 + wl > total + .01: sys.exit('the stretch %.2f + %.2f s is outside the film (%.2f s)' % (w0, wl, total))
# ---- sizes. The film file: MB for each minute (default 12.5); the video gets what is left after 200 kbit/s for the sound and the container.
dur = wl if WIN else total
def master_size():
    mb = float(get('mb', 0.0) or 0) or get('mb_per_min', 12.5) * dur / 60; return mb, int(mb * 8000 / dur - 200)
def chat_size(master_bytes):
    """What the sending copy aims at: {mib, by, video_kbps}. The least of three sizes: the ceiling a messenger takes (chat_mib), the
    size the film's length gives (chat_mb_per_min for each minute) and the film file itself (a copy larger than what it copies helps
    nobody). A fixed 29 MiB gave a film of nine seconds a 29.4 MB copy beside a 1.9 MB film file. The audio bitrate plus 8 kbit/s is kept for sound
    and the container. Where the ceiling is the least (every film of 4.9 minutes or more at the defaults) the bitrate is the one the
    series was delivered with, to the kilobit."""
    cap = get('chat_mib', 29.0); limits = {'chat_mib': cap * 1048576, 'length': get('chat_mb_per_min', 6.25) * 1e6 * dur / 60, 'master': float(master_bytes)}
    by = min(limits, key=limits.get)
    kbps = int(limits[by] * 8 / 1000 / dur - (CHAT_AAC + 8))
    if by != 'chat_mib': kbps = max(60, kbps)
    return dict(mib=round(limits[by] / 1048576, 3), by=by, video_kbps=kbps)
if opt.get('size-plan'):
    mb, vk = master_size(); print(json.dumps(dict(ep=ep, lang=lang, name=name, seconds=round(dur, 3), master=dict(mb=round(mb, 3), video_kbps=vk), chat=None if opt.get('no-chat') else chat_size(mb * 1e6)))); sys.exit(0)
os.makedirs(O, exist_ok=True); S = subs.deliver_dir(P, lang, settings, get)      # the folders are made only here: --size-plan above writes nothing, not even a folder
voz = os.path.abspath(opt['voice']) if opt.get('voice') else os.path.join(O, 'voz.wav'); sfx = os.path.abspath(opt['sfx']) if opt.get('sfx') else os.path.join(O, 'sfx.wav')
mixf = os.path.join(O, 'mix.wav'); FRAMES = os.path.abspath(opt['frames']) if opt.get('frames') else os.path.join(O, 'frames')
chat_tmp = None
scratch = tempfile.TemporaryDirectory(dir=O, prefix='encode_')      # removed even when something fails; a failed encode leaves nothing behind
try:
    out = dict(ep=ep, lang=lang, name=name)
    # ---- subtitles: the script's own words, two short lines at most, cut at punctuation (tools/subs.py). Patched words are out.
    Tp = subs.patch_lines(T, patches); chunks = subs.chunks_of(Tp, bool(PLAN.get('sub_no_orphans')), R); body, cue_count = subs.subtitles(chunks, R)
    srt = os.path.join(S, name + '.srt')
    with open(srt, 'w', encoding='utf-8', newline='\n') as file: file.write(body)
    out.update(srt=srt, cues=cue_count)
    if opt.get('subs-only'): print(json.dumps(out)); sys.exit(0)
    # ---- the mix: voice + effects, one fixed gain to the target loudness, a limiter as a safety net
    raw = os.path.join(scratch.name, 'mix_raw.wav')
    def mix_raw(dst, voice_patches):
        # the voice is first (input 0, which sets the length); `amix normalize=0` adds the two as they are, with no automatic level change
        pf = subs.voice_filter(voice_patches); head = '[0:a]%s[v];' % pf if pf else ''
        run([FFMPEG, '-v', 'error', '-y', '-i', voz, '-i', sfx, '-filter_complex', head + '[1:a]volume=%.3f[fx];%s[fx]amix=inputs=2:normalize=0[o]' % (SFX, '[v]' if pf else '[0:a]'), '-map', '[o]', '-t', '%.3f' % total, '-ar', '48000', '-c:a', 'pcm_f32le', dst])
    mix_raw(raw, [])
    m = json.loads(re.search(r'\{[^{}]*"input_i"[^{}]*\}', subprocess.run([FFMPEG, '-hide_banner', '-i', raw, '-af', 'loudnorm=I=%g:TP=%g:LRA=11:print_format=json' % (LUFS, TP), '-f', 'null', '-'], capture_output=True, text=True, check=True).stderr).group(0))
    gain = LUFS - float(m['input_i']); print('mix %.1f LUFS, true peak %.1f dB, gain %+.2f dB' % (float(m['input_i']), float(m['input_tp']), gain), file=sys.stderr)
    # Guard: the gain is measured on the mix WITHOUT patches, then applied to the patched one, so a patch changes only its own range and
    # the rest of the film keeps the exact level it was delivered at.
    if patches:
        raw2 = os.path.join(scratch.name, 'mix_patched.wav'); mix_raw(raw2, patches); raw = raw2
    # limiter: attack 2 ms, release 40 ms, ceiling LIMIT; a safety net only, the gain already puts the true peak near -4 dBFS
    run([FFMPEG, '-v', 'error', '-y', '-i', raw, '-af', 'volume=%.3fdB,alimiter=limit=%g:level=0:attack=2:release=40' % (gain, LIMIT), '-ar', '48000', '-c:a', 'pcm_s24le', mixf])
    out.update(mix=mixf, lufs=round(float(m['input_i']), 2), true_peak=round(float(m['input_tp']), 2), gain_db=round(gain, 3), patches=len(patches))
    if opt.get('mix-only'): print(json.dumps(out)); sys.exit(0)
    # ---- picture and file
    mp4 = os.path.join(S, name + '.mp4')
    FR = ['-framerate', '%g' % fps] + (['-start_number', str(f0)] if WIN else []) + ['-i', os.path.join(FRAMES, 'f_%05d.jpg')]; LIM = (['-frames:v', str(nfr)] if WIN else [])      # frame numbers are the film's, so a stretch starts at its own number
    SND = (['-ss', '%.3f' % w0, '-t', '%.3f' % wl] if WIN else []) + ['-i', mixf]
    if WIN: stext, _ = subs.cut_srt(body, w0, w0 + wl); srt_in = os.path.join(scratch.name, 'stretch.srt'); open(srt_in, 'w', encoding='utf-8', newline='\n').write(stext)
    else: srt_in = srt
    # plan.json "colour": true keeps the picture's colour; otherwise it goes through grey and is exactly neutral
    # a look with a sky (themes/daylight.json) is a look in colour: such a film keeps it unless its plan says "colour": false
    COLOUR = bool(PLAN.get('colour', bool(P.theme(ep).get('sky'))))
    # the frames have colour and the plan does not ask to keep it: say so, or a colour film leaves here in black and white unnoticed
    if 'colour' not in PLAN and not COLOUR:
        some = range(f0, f0 + nfr)
        some = some[len(some) // 10::max(1, len(some) // 6)][:6]; sat = 0
        for number in some:
            g = 'f_%05d.jpg' % number
            probe = subprocess.run([FFMPEG, '-hide_banner', '-i', os.path.join(FRAMES, g), '-vf', 'scale=480:-1,signalstats,metadata=print', '-f', 'null', '-'], capture_output=True, text=True)
            m_ = re.search(r'SATMAX=([\d.]+)', probe.stderr)
            if probe.returncode or not m_: print('WARNING: could not measure colour in ' + g, file=sys.stderr)
            else: sat = max(sat, float(m_.group(1)))
        if sat > 12: print('WARNING: the frames have colour, and the film is encoded in grey: plan.json does not say "colour". Write "colour": true to keep it, or false for a grey film', file=sys.stderr)
    # range: the jpg frames are full range, video is limited (tv) range with the BT.709 matrix, and the tags say so, so every player decodes the same colours
    VF = ('scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p' if COLOUR else 'format=gray,scale=in_range=full:out_range=tv,format=yuv420p'); TAGS = ['-x264-params', 'colorprim=bt709:transfer=bt709:colormatrix=bt709', '-color_range', 'tv']
    SUB = ['-c:s', 'mov_text', '-metadata:s:s:0', 'language=' + ISO[lang]]
    AUD = lambda k: ['-c:a', 'aac'] + (['-aac_coder', CODER] if CODER else []) + ['-b:a', '%dk' % k, '-ar', '48000']
    # size: MB for each minute (default 12.5), as master_size() above gives it
    mb, vk = master_size(); log = os.path.join(scratch.name, 'x264pass')
    # slower preset (best quality for the size); two passes so the size is hit and spent where the picture needs it; maxrate 3x and bufsize 6x of the
    # target let hard scenes burst without a player's buffer running dry; High profile level 4.2 plays on every phone and TV; a keyframe every
    # 90 frames (3 s) so seeking is quick; 3 B-frames, the usual compromise; aq-mode 3 gives dark flat areas (this series' look) more bits so they do not band
    common = ['-vf', VF, '-c:v', 'libx264', '-preset', 'slower', '-b:v', '%dk' % vk, '-maxrate', '%dk' % (vk * 3), '-bufsize', '%dk' % (vk * 6), '-profile:v', 'high', '-level', '4.2', '-g', '90', '-bf', '3', '-aq-mode', '3', '-passlogfile', log] + TAGS
    print('@progress {"done":1,"total":4}', flush=True)
    run([FFMPEG, '-v', 'error', '-y'] + FR + LIM + common + ['-pass', '1', '-an', '-f', 'null', os.devnull])
    print('@progress {"done":2,"total":4}', flush=True)
    # faststart puts the index first so a film plays while it downloads; mov_text is the subtitle track every player can switch on
    run([FFMPEG, '-v', 'error', '-y'] + FR + SND + ['-i', srt_in, '-map', '0:v', '-map', '1:a', '-map', '2:s'] + common + ['-pass', '2'] + AUD(AAC) + SUB + ['-movflags', '+faststart', '-t', '%.3f' % dur, mp4])
    outs = [mp4]
    if not opt.get('no-chat'):
        # the sending copy: its size follows the film's length, under chat_mib MiB (messengers refuse more) and never over the film file
        # just written (chat_size above); HEVC at 720p, two passes, 64 kbit/s sound; hvc1 tag so Apple players open it
        chat = os.path.join(S, name + '_chat.mp4'); CS = chat_size(os.path.getsize(mp4)); ck = CS['video_kbps']; log2 = os.path.join(scratch.name, 'x265pass')
        if ck <= 0: sys.exit('the messaging size ceiling leaves no room for video')
        chat_tmp = tempfile.TemporaryDirectory(dir=S, prefix='chat_')
        candidate = os.path.join(chat_tmp.name, os.path.basename(chat))
        c2 = ['-vf', ('' if COLOUR else 'format=gray,') + 'scale=1280:720:flags=lanczos:in_range=full:out_range=tv' + (':out_color_matrix=bt709' if COLOUR else '') + ',format=yuv420p', '-c:v', 'libx265', '-preset', 'slow', '-b:v', '%dk' % ck, '-tag:v', 'hvc1', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
        st = log2.replace('\\', '/').replace(':', '\\:')
        print('@progress {"done":3,"total":4}', flush=True)
        run([FFMPEG, '-v', 'error', '-y'] + FR + LIM + c2 + ['-x265-params', 'pass=1:stats=%s:log-level=error' % st, '-an', '-f', 'null', os.devnull])
        ceiling = get('chat_mib', 29.0) * 1048576
        for attempt in range(3):
            run([FFMPEG, '-v', 'error', '-y'] + FR + SND + ['-i', srt_in, '-map', '0:v', '-map', '1:a', '-map', '2:s'] + c2 + ['-x265-params', 'pass=2:stats=%s:log-level=error' % st] + AUD(CHAT_AAC) + (['-ac', '1'] if get('chat_mono', False) else []) + SUB + ['-movflags', '+faststart', '-t', '%.3f' % dur, candidate])
            made = os.path.getsize(candidate)
            if made <= ceiling or made > os.path.getsize(mp4) or attempt == 2: break
            # the encoder went a little over its target: the second pass again, lower by what it overshot and one per cent
            ck = int(ck - (made - ceiling) * 8 / 1000 / dur - ck * .01)
            if ck <= 0: break
            CS['video_kbps'] = ck; c2[c2.index('-b:v') + 1] = '%dk' % ck
        # Guard: on a film of a second or two the container outweighs the picture and the copy can still come out larger than the film
        # file. Then the film file, which fits the ceiling, is the copy: the small file is never the larger of the two.
        CS['copy_of_master'] = os.path.getsize(candidate) > os.path.getsize(mp4)
        if CS['copy_of_master']: shutil.copyfile(mp4, candidate)
        if os.path.getsize(candidate) > min(os.path.getsize(mp4), get('chat_mib', 29.0) * 1048576):
            sys.exit('the messaging copy exceeds its size ceiling')
        os.replace(candidate, chat); outs.append(chat)
        CS['bytes'] = os.path.getsize(chat); out['chat'] = CS
    if opt.get('master'):
        ms = os.path.join(O, 'master.mp4'); outs.append(ms)      # constant quality 17, a keyframe every 2 s: the file to cut and re-encode from
        run([FFMPEG, '-v', 'error', '-y'] + FR + LIM + SND + ['-vf', VF, '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-profile:v', 'high', '-g', '60'] + TAGS + ['-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-t', '%.3f' % dur, ms])
    out['files'] = []
    for f in outs:
        d = subprocess.run([FFPROBE, '-v', 'error', '-show_entries', 'format=duration,bit_rate', '-of', 'csv=p=0', f], capture_output=True, text=True, check=True).stdout.strip(); sz = os.path.getsize(f)
        print(os.path.basename(f), '%.1f MB (%.1f MiB)' % (sz / 1e6, sz / 1048576), d, '| subtitles', cue_count, file=sys.stderr); out['files'].append(dict(file=f, bytes=sz, ffprobe=d))
    out.update(mp4=mp4, stretch=[w0, w0 + wl] if WIN else None)
    print(json.dumps(out))
finally:
    if chat_tmp: chat_tmp.cleanup()
    scratch.cleanup()
