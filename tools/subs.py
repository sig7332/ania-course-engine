"""Subtitles, patches and the small settings the finishing tools share (encode.py, check.py, musica.py).

  python tools/subs.py <ep> [lang] [--project=..] [--out=<folder>] [--name=<file stem>]
      Writes the film's subtitle file, <stem>.srt, from its time.json: the script's own words, timed by the voice, never the
      voice transcribed. Prints {"srt": path, "cues": n, "words": n}. encode.py does the same step as part of an encode.

SUBTITLE RULES (RULES below; every value can be changed in the project's "finish": {"subtitles": {...}}):
  line 42      the longest a line may be; at most two lines a cue;     single 38  a cue up to this is one line (a single word may reach 42)
  chunk 64     a take's words are cut into pieces of at most this many characters, at . ? ! : and at , ; once past `comma` (40)
  merge 85     pieces of one take may be joined into one cue up to this many characters, keeping as many of the original cuts as possible
  join 72      a one-word opening cue joins the cue after it if both fit in this many characters (no_orphans only)
  min_ms 800   a cue stays on screen at least this long;  pre 80 ms before the first word, post 500 ms after the last
  no_orphans   plan.json "sub_no_orphans": true (per episode, opt-in): no cue of a single word; it takes the last words of the cue before
Every rule is a guard that checks the file it writes: unordered clock, a cue that is too short, too long or too many lines, a lost final
hold, and changed words each stop the build with a message, so a bad subtitle file is never written.

PATCHES (the project's "patches": {"<ep>": {"<lang>": [ ... ]}}, applied by encode.py on every build; seconds are the film's clock):
  {"mute": [from, to]}   the voice is silenced between these times (20 ms ramps); the subtitles are left as they are
  {"cut":  [from, to]}   the same, and the subtitle words spoken in that range are taken out (a cue left empty disappears)
  {"note": "why"}        any patch may carry a note
A change made only in a finished file, such as a phrase removed from one film after delivery, is undone by any rebuild unless it is
written here. The sound is changed in the voice track before the mix; the mix's gain is still measured on the unpatched mix, so the
rest of the film keeps exactly the level it had. The picture is not touched and the film keeps its length.

SETTINGS the finishing tools read (command line, then the project's "finish" block, then the value here):
  sfx_gain 0.55 | lufs -16 | true_peak -1.5 | limit 0.84 | mb_per_min 12.5 | mb (a size for the whole film) | chat_mib 29 | aac_kbps 192 |
  chat_aac_kbps 64 | chat_mono false (true: the sending copy's sound in one channel, clean at 96 kbit/s) | aac_coder (none; fast with aac_kbps 256 adds no bursts, and the project template asks for it) | burst_limit 0.12 (check.py lists 10 ms blocks of the encoded sound further than this from the mix) | burst_fail (none; further than this is a problem) | name "{nn}_{id}" | deliver "{work}/deliver/{lang}" | iso {"en":"eng","es":"spa"} | whisper_model large-v3 |
  whisper_prompt "" | whisper (the machine's whisper_device) | spelling {} (extra word spellings that count as the same word) |
  music {"bed": file, "level": -27, "tail": 2.0, ...} (musica.py)
On the command line an underscore is a dash and the value follows an equals sign: --sfx-gain=0.4 (never --sfx-gain 0.4).
"""
import json, os, re, sys

RULES = dict(line=42, single=38, chunk=64, comma=40, merge=85, join=72, min_ms=800, pre=80, post=500)


def rules(P=None):
    return {**RULES, **((((P.cfg.get('finish') or {}).get('subtitles')) or {}) if P else {})}


def stamp(ms):
    seconds, ms = divmod(ms, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return '%02d:%02d:%02d,%03d' % (hours, minutes, seconds, ms)


def wrap(words, R=RULES):
    text = ' '.join(words)
    if len(text) <= R['single'] or (len(words) == 1 and len(text) <= R['line']):
        return text
    splits = [(' '.join(words[:i]), ' '.join(words[i:])) for i in range(1, len(words))]
    fits = [(a, b) for a, b in splits if max(len(a), len(b)) <= R['line']]
    if not fits:
        return text if len(text) <= R['line'] else None
    return '\n'.join(min(fits, key=lambda ab: abs(len(ab[0]) - len(ab[1]))))     # the most even two lines


def merge(group, R=RULES):
    # Keep as many original cuts as possible. Prefer a short reading time
    # for a tie. A short cue at either edge can only join its own take.
    best = {len(group): (0, 0, [])}
    for i in reversed(range(len(group))):
        words = []
        start = group[i]['start']
        for j in range(i, len(group)):
            words.extend(w['w'] for w in group[j]['words'])
            if len(' '.join(words)) > R['merge']:
                break
            duration = group[j]['end'] - start
            if duration < R['min_ms'] or j + 1 not in best:
                continue
            text = wrap(words, R)
            if not text:
                continue
            cuts, cost, tail = best[j + 1]
            candidate = (cuts - 1, cost + duration ** 2, [(start, group[j]['end'], text)] + tail)
            if i not in best or candidate[:2] < best[i][:2]:
                best[i] = candidate
    if 0 not in best:
        raise ValueError('No legal subtitle merge in take ' + group[0]['take'])
    return best[0][2]


def subtitles(chunks, R=RULES):
    if not chunks:
        raise ValueError('No subtitles')
    groups = []
    previous = None
    for c in chunks:
        c['start'] = max(0, round(c['s'] * 1000) - R['pre'])
        c['end'] = round(c['e'] * 1000) + R['post']
        if previous:
            if previous['start'] > c['start']:
                raise ValueError('Unordered subtitle clock')
            previous['end'] = min(previous['end'], c['start'])
        if not previous or c['take'] != previous['take']:
            groups.append([])
        groups[-1].append(c)
        previous = c
    cues = [cue for group in groups for cue in merge(group, R)]
    last = 0
    blocks = []
    for i, (start, end, text) in enumerate(cues, 1):
        lines = text.splitlines()
        if start < last or end - start < R['min_ms'] or not 1 <= len(lines) <= 2 or max(map(len, lines)) > R['line']:
            raise ValueError('Invalid subtitle %d' % i)
        blocks.append('%d\n%s --> %s\n%s\n\n' % (i, stamp(start), stamp(end), text))
        last = end
    if last != round(chunks[-1]['e'] * 1000) + R['post']:
        raise ValueError('Lost final hold')
    if ' '.join(c[2] for c in cues).split() != ' '.join(w['w'] for c in chunks for w in c['words']).split():
        raise ValueError('Subtitle words changed')
    return ''.join(blocks), len(cues)


def chunks_of(T, no_orphans=False, R=RULES):
    """A film's words cut into the pieces subtitles() lays out: two short lines at most, cut at punctuation."""
    chunks = []
    for L in T['lines']:
        if not L['words']: continue                               # a take whose every word was cut by a patch has nothing to show
        cur = []

        def flush():
            if cur: chunks.append(dict(take=L['id'], words=list(cur), s=cur[0]['s'], e=cur[-1]['e'])); cur.clear()
        for w in L['words']:
            ln = sum(len(c['w']) + 1 for c in cur)
            if cur and ln + len(w['w']) > R['chunk']: flush()
            cur.append(w)
            if re.search(r'[.?!:]["”]?$', w['w']) or (re.search(r'[,;]["”]?$', w['w']) and ln + len(w['w']) > R['comma']): flush()
        flush()
        # plan.json "sub_no_orphans" (opt-in): no cue of a single word; it takes the last words of the cue before it in the same take
        if no_orphans:
            first = next(i for i, c in enumerate(chunks) if c['words'][0] is L['words'][0])
            for i in range(len(chunks) - 1, first, -1):
                c, p = chunks[i], chunks[i - 1]
                if len(c['words']) == 1 and len(p['words']) > 2:
                    n = 2 if len(p['words']) > 3 else 1
                    c['words'] = p['words'][-n:] + c['words']; p['words'] = p['words'][:-n]; c['s'] = c['words'][0]['s']; p['e'] = p['words'][-1]['e']
            if len(chunks) > first + 1 and len(chunks[first]['words']) == 1 and len(' '.join(w['w'] for w in chunks[first]['words'] + chunks[first + 1]['words'])) <= R['join']:      # a one-word opening such as «Accuracy:» joins its question
                n_ = chunks.pop(first + 1); chunks[first]['words'] += n_['words']; chunks[first]['e'] = n_['e']
    return chunks


# ---- patches -------------------------------------------------------------------------------------------------------------

def patches_of(P, ep, lang):
    """The patches the project lists for this film, checked: each is a mute or a cut with from < to."""
    out = []
    for p in (((P.cfg.get('patches') or {}).get(ep) or {}).get(lang) or []):
        k = 'cut' if 'cut' in p else 'mute' if 'mute' in p else None
        if not k or len(p[k]) != 2 or not p[k][0] < p[k][1]: sys.exit('patch of %s %s must be {"mute": [from, to]} or {"cut": [from, to]} with from < to: %s' % (ep, lang, json.dumps(p)))
        out.append(dict(kind=k, a=float(p[k][0]), b=float(p[k][1]), note=p.get('note', '')))
    return out


def patch_lines(T, patches):
    """A copy of the film's time file whose lines have lost the words a {"cut"} patch removes (a word goes when its middle is in the range)."""
    cuts = [(p['a'], p['b']) for p in patches if p['kind'] == 'cut']
    if not cuts: return T
    lines = []
    for l in T['lines']:
        ws = [w for w in l['words'] if not any(a <= (w['s'] + w['e']) / 2 <= b for a, b in cuts)]
        lines.append({**l, 'words': ws, 'text': ' '.join(w['w'] for w in ws) if len(ws) != len(l['words']) else l['text']})
    return {**T, 'lines': lines}


def voice_filter(patches):
    """ffmpeg filter silencing each patched range of the voice with 20 ms ramps: gain 1 outside, 0 inside, a straight line between."""
    return ','.join("volume='1-clip(min((t-%.3f)/0.02,(%.3f-t)/0.02),0,1)':eval=frame" % (p['a'] - .02, p['b'] + .02) for p in patches)


# ---- the .srt as text ----------------------------------------------------------------------------------------------------

def parse_srt(text):
    out = []
    for b in text.replace('\r\n', '\n').strip().split('\n\n'):
        ln = b.split('\n'); m = re.match(r'(\d+):(\d+):(\d+),(\d+) --> (\d+):(\d+):(\d+),(\d+)', ln[1]) if len(ln) > 2 else None
        if m: g = list(map(int, m.groups())); out.append((((g[0] * 60 + g[1]) * 60 + g[2]) * 1000 + g[3], ((g[4] * 60 + g[5]) * 60 + g[6]) * 1000 + g[7], '\n'.join(ln[2:])))
    return out


def cut_srt(text, a, b):
    """The cues that show anywhere between a and b seconds, moved so a is 0 and clipped to the stretch. Gives (srt text, the cues' own texts)."""
    A, B = round(a * 1000), round(b * 1000); keep = [(max(s, A) - A, min(e, B) - A, t) for s, e, t in parse_srt(text) if e > A and s < B]
    return ''.join('%d\n%s --> %s\n%s\n\n' % (i, stamp(s), stamp(e), t) for i, (s, e, t) in enumerate(keep, 1)), [t for _, _, t in keep]


# ---- settings shared by the finishing tools ---------------------------------------------------------------------------------

def language(settings, P):
    """Named or positional language, else the project's main one."""
    values = [v.strip() for v in settings.pos[1:]]
    if 'lang' in settings.opt:
        v = settings.opt['lang']
        values.insert(0, v.strip() if isinstance(v, str) else '')
    if len(settings.pos) > 2 or '' in values or len(set(values)) > 1 or sum(a.split('=', 1)[0] == '--lang' for a in sys.argv[1:]) > 1:
        print(json.dumps(dict(error='give one language as --lang=<language> or after the episode'))); sys.exit(1)
    return values[0] if values else settings.main_lang(P)


def knobs(settings, P):
    """get(name, default): the command line (--name or --name-with-dashes), then the project's "finish" block, then the default."""
    block = (P.cfg.get('finish') or {}) if P else {}

    def get(name, default=None):
        v = settings.opt.get(name.replace('_', '-'), settings.opt.get(name))
        if v is None: v = block.get(name, default)
        # Guard: "--lufs -16" (a space, no =) arrives as a bare flag and a stray word; taken as a number it would be 1. Stop instead.
        if v is True and default is not None and not isinstance(default, bool): sys.exit('--%s needs a value: --%s=<value>' % (name.replace('_', '-'), name.replace('_', '-')))
        if v is None or default is None or isinstance(v, (dict, list)): return v
        if isinstance(default, bool): return v is True or str(v).lower() in ('1', 'true', 'yes')
        return type(default)(v)
    return get


def film_name(P, ep, get):
    """The file stem of a film, "{nn}_{id}" of an episode called e<nn>_<id>; an episode of any other shape is its own name."""
    m = re.match(r'e(\d+)_(.+)', ep)
    return get('name', '{nn}_{id}').replace('{nn}', m.group(1)).replace('{id}', m.group(2)) if m else ep


def deliver_dir(P, lang, settings, get):
    """Where finished files go: --out, else the project's finish.deliver, else <work>/deliver/<lang>. Made if missing."""
    if settings.opt.get('out'): d = os.path.abspath(settings.opt['out'])
    else:
        t = get('deliver', None)
        d = os.path.normpath(os.path.join(P.here, t.replace('{work}', P.work).replace('{root}', P.root).replace('{lang}', lang))) if t else os.path.join(P.work, 'deliver', lang)
    os.makedirs(d, exist_ok=True); return d


if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import settings
    P = settings.project(); get = knobs(settings, P); ep = settings.pos[0] if settings.pos else sys.exit('usage: subs.py <ep> [lang]'); lang = language(settings, P)
    T = json.load(open(P.ep(ep, lang, 'time.json'), encoding='utf-8')); plan = json.load(open(P.ep(ep, 'plan.json'), encoding='utf-8'))
    T = patch_lines(T, patches_of(P, ep, lang)); body, n = subtitles(chunks_of(T, bool(plan.get('sub_no_orphans')), rules(P)), rules(P))
    srt = os.path.join(deliver_dir(P, lang, settings, get), (settings.opt.get('name') or film_name(P, ep, get)) + '.srt')
    with open(srt, 'w', encoding='utf-8', newline='\n') as f: f.write(body)
    print(json.dumps(dict(srt=srt, cues=n, words=sum(len(c['words']) for c in chunks_of(T, bool(plan.get('sub_no_orphans')), rules(P))))))
