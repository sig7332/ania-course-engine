"""Reads a script of the series (guiones_en/vNN_id.md or guiones_nuevos/vNN_id.md) and writes the episode's script.json:
the sections with their voice, on-screen text and sound notes, and the voice cut into takes (one to three sentences each).

    python tools/guion.py <ep> [lang (default: the project's main_lang)] [--project=..] [--out=<folder>]        -> <episodes>/<ep>/<lang>/script.json

Where a film's script is, and which voice reads each language, are the project's (project.json: scripts, voices).

The takes are what the voice reads, one HeyGen call each. A take never crosses a section; inside a section the sentences are
grouped up to about 42 words so the read keeps its phrasing. «(8 seconds of silence)» in the VOZ becomes a pause before the next
take. episodes/<ep>/plan.json may give, per language or for all: say (spellings the voice reads better), and gaps (seconds
before a take, by take id) that the picture needs; this file only cuts the text
(plan.json, <lang>.cuts: sentences that must begin a take, where the picture needs a beat between them).
"""
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import settings, subs
P = settings.project(); ep, lang = settings.pos[0], subs.language(settings, P)
num = re.match(r'e(\d+)_(.+)', ep); nn, vid = num.group(1), num.group(2)
src, srcname = P.script(ep, lang); VOICE = P.voice(lang)
md = open(src, encoding='utf-8').read()
title = re.match(r'# Video ([\w.]+)(?: \(([^)]*)\))? · (.+)', md).groups()
meta = dict(re.findall(r'^- ([^:\n]+): (.+)$', md, re.M))
sections = []
for m in re.finditer(r'^## (\d+)\. (.+?)\n(.*?)(?=^## |\Z)', md, re.M | re.S):
    n, head, body = int(m.group(1)), m.group(2).strip(), m.group(3)
    parts = [p.strip() for p in head.split('·')]; approx = next((p for p in parts if p.startswith('~')), ''); guide = next((p for p in parts[1:] if not p.startswith('~')), '')
    f = {k: (re.search(r'^\*\*%s\.\*\* (.*)$' % k, body, re.M) or [None, ''])[1].strip() for k in ('IMAGEN', 'VOZ', 'TEXTO', 'SONIDO')}
    sections.append(dict(n=n, title=parts[0], guide=guide, approx=approx, image=f['IMAGEN'], voz=f['VOZ'], texto=re.findall(r'«([^»]*)»', f['TEXTO']), sound=f['SONIDO']))
def sentences(t):
    out, cur = [], ''
    for tok in re.split(r'(?<=[.?!:])\s+', t.strip()):
        cur = (cur + ' ' + tok).strip()
        if re.search(r'[.?!]["”’»]?$', cur): out.append(cur); cur = ''          # a colon does not end a take
    if cur: out.append(cur)
    return out
PLAN = json.load(open(P.ep(ep, 'plan.json'), encoding='utf-8')) if os.path.exists(P.ep(ep, 'plan.json')) else {}
CUTS = (PLAN.get(lang) or {}).get('cuts', {})      # {"s06": ["It is a request", ...]}: a new take begins at each sentence that starts so
lines = []
for s in sections:
    k = 0; pause = 0.0; recap = False
    for piece in re.finditer(r'«((?:[^«»]|«[^«»]*»)*)»|\((\d+) seconds? of silence\)|\((\d+) segundos? de silencio\)|\((recap|recapitulaci[oó]n)\)', s['voz']):
        if piece.group(2) or piece.group(3): pause = float(piece.group(2) or piece.group(3)); continue
        if piece.group(4): recap = True; continue      # README «Reading pass»: «(recap)» before the section's last «...»: the voice reads its recap headline
        if recap:
            lines.append(dict(id='s%02dr' % s['n'], part='s%02d' % s['n'], text=' '.join(sentences(piece.group(1))), recap=True)); recap = False; continue
        cur = []
        def flush():
            global k, pause
            if not cur: return
            lines.append(dict(id='s%02d%s' % (s['n'], 'abcdefghijklmnopqrstuvwxyz'[k]), part='s%02d' % s['n'], text=' '.join(cur), **({'silence_before': pause} if pause else {}))); k += 1; pause = 0.0; cur.clear()
        for sen in sentences(piece.group(1)):
            if cur and (len(' '.join(cur + [sen]).split()) > 42 or any(sen.startswith(c) for c in CUTS.get('s%02d' % s['n'], []))): flush()
            cur.append(sen)
        flush()
out = dict(episode=ep, id=title[0], part=title[1], title=title[2].strip(), lang=lang, source=srcname, voice_id=VOICE['id'], speed=VOICE.get('speed', 1.0), meta=meta, sections=sections, lines=lines)
if VOICE.get('lang'): out['voice_lang'] = VOICE['lang']
d = os.path.abspath(settings.opt['out']) if settings.opt.get('out') else P.ep(ep, lang); os.makedirs(d, exist_ok=True)
json.dump(out, open(os.path.join(d, 'script.json'), 'w', encoding='utf-8', newline='\n'), ensure_ascii=False, indent=1)
print(ep, lang, len(sections), 'sections,', len(lines), 'takes,', sum(len(l['text'].split()) for l in lines), 'words')
for l in lines: print(' ', l['id'], len(l['text'].split()), l['text'][:70])
