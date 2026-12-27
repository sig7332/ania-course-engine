"""Re-homes traced plates after a shot's frame numbers moved, so only frames that are truly new are traced.
    python cycles/rehome.py <ep> [lang] [--project=..] [--dry] [--all-shots] [--from=<lang>] [--shots=a,b] [--out=<folder>]
--from=<lang> also looks in that language's plates (all its shots): a frame that shows the same thing in both is traced once.
Only a second language may take from the main language (project.json main_lang, default en), and only as  <ep> <lang> --from=<main>.
Run it after node cycles/export.cjs and before any render. For every shot in <work>/<ep>/<lang>/cy/shots it looks in the film's
plates folder (<shot>/): a frame k whose f_<k>.exr is missing or stamped (.h) with another hash takes a copy of any plate of
the same shot (with --all-shots: of any shot of the film) whose stamp equals the hash k needs now, the stamp written last. A plate
is a picture of exactly what its hash describes (cycles/export.cjs hashes everything visible), so a matching stamp is the same frame.
What belongs to a frame moves with it: its quality stamp (f_<k>.q: the copy is that picture, traced at that quality; a
plate without one leaves none behind) and, when the plate was traced with --passes, its passes (f_<k>.passes.exr) and its
entry in the shot's passes.json (the frame's hash and the signature of its slots), so cycles/variant.py can still recolour
it. The entry is written only when the two shots were traced from the same set under the same lights and tints; otherwise
the frame is re-homed as a plain plate and the result line counts it under passes_left.
No plate is deleted (a frame that is replaced by a re-homed one loses the stamp and the passes it had: they were not this
frame's). Prints, per shot and in all: frames already in place, re-homed, and still to trace. --dry only counts.
--shots=a,b limits the work to those shots. --out=<folder> sends the copies to <folder>/<shot>/ and leaves the plates folder
untouched (what is already in place is still read from it, so the counts are the same as without --out).
The result is one line of JSON on stdout: in_place, rehomed, to_trace, stamps (quality stamps that moved), passes (passes
files that moved), passes_left (frames whose passes could not follow)."""
import json, os, sys, shutil
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [here, os.path.join(os.path.dirname(here), 'tools')]      # python -I does not look beside the script
import settings, plate_inputs
from request import plates_dir, cy_dir, junction
P = settings.project(); A = settings.pos; ep = A[0]; lang = A[1] if len(A) > 1 else 'en'; opt = settings.opt
DRY = bool(opt.get('dry')); ALL = bool(opt.get('all-shots')); CY = str(cy_dir(P, ep, lang) / 'shots'); PL = str(plates_dir(P, ep, lang)); OUT = os.path.abspath(opt['out']) if opt.get('out') else None
MAIN = P.cfg.get('main_lang', 'en'); ONLY = opt['shots'].split(',') if isinstance(opt.get('shots'), str) else None
def log(*a): print(*a, file=sys.stderr)
def stamps(d):                      # hash -> a plate file in d carrying it
    out = {}
    if not os.path.isdir(d): return out
    for f in os.listdir(d):
        if f.endswith('.h'):
            e = os.path.join(d, f[:-2] + '.exr')
            if os.path.exists(e) and os.path.getsize(e) > 5000:
                h = open(os.path.join(d, f)).read().strip()
                out.setdefault((h, plate_inputs.recorded(e[:-4])), e); out.setdefault(h, e)
    return out
shots = sorted(f[:-5] for f in os.listdir(CY) if f.endswith('.json')); pool = {}
if ONLY: shots = [s for s in shots if s in ONLY]
if ALL:
    for s in shots: pool.update({h: e for h, e in stamps(os.path.join(PL, s)).items() if h not in pool})
FROM = opt.get('from') if isinstance(opt.get('from'), str) else None
# one language borrowing from another is only allowed one way and said out loud: a mistake here would give a film another film's pictures
if FROM and (FROM != MAIN or lang == MAIN or len(A) != 2):
    raise ValueError('Cross-language rehome requires an explicit second language and --from=%s' % MAIN)
if lang != MAIN and not DRY and not OUT:
    junction(P, ep, lang)
if FROM:
    P2 = str(plates_dir(P, ep, FROM))
    if not os.path.isdir(P2):                               # never traced in the main language, or archived somewhere else (project.json plates_archive)
        alt = P.cfg.get('plates_archive'); alt = os.path.join(os.path.normpath(os.path.join(P.here, alt)), ep, FROM + '_plates') if alt else None
        log('donor plates %s not found: %s' % (P2, 'using ' + alt if alt and os.path.isdir(alt) else 'nothing is re-homed from ' + FROM))
        P2 = alt if alt and os.path.isdir(alt) else None
    if P2:
        if os.path.realpath(P2) == os.path.realpath(PL): raise ValueError('Donor is destination')      # copying a folder onto itself would rewrite plates it is reading
        for s in sorted(os.listdir(P2)):
            for h, e in stamps(os.path.join(P2, s)).items(): pool.setdefault(h, e)
RECORD = 'passes.json'; PASSES = '.passes.exr'; records = {}
def record_of(d):                   # a shot folder's passes.json, read once (None when it has none or it cannot be read)
    if d not in records:
        try: records[d] = json.load(open(os.path.join(d, RECORD), encoding='utf-8'))
        except (OSError, ValueError): records[d] = None
    return records[d]
def head(R): return {k: v for k, v in R.items() if k not in ('frames', 'shot', 'f0', 'n')}      # what the plates were traced with: the set, the lights, the tints, the settings
def donor(index, h, want):
    if want is None: return index.get(h)
    return index.get((h, want)) or index.get((h, None))
pending = []
T = [0, 0, 0]; QS = PS = LEFT = 0
for s in shots:
    SH = json.load(open(os.path.join(CY, s + '.json'))); d = os.path.join(PL, s); dd = os.path.join(OUT, s) if OUT else d; mine = stamps(d); have = moved = need = 0; todo = []
    inputs = plate_inputs.expected(os.path.dirname(CY), SH); entries = {}; R0 = None
    for k, h in enumerate(SH['hash']):
        e = os.path.join(d, 'f_%05d.exr' % k); hf = e[:-4] + '.h'; ed = os.path.join(dd, 'f_%05d.exr' % k)
        if os.path.exists(e) and os.path.getsize(e) > 5000 and os.path.exists(hf) and open(hf).read().strip() == h and plate_inputs.matches(e[:-4], inputs[k]): have += 1; continue
        src = donor(mine, h, inputs[k]) or donor(pool, h, inputs[k])
        if not src: need += 1; continue
        moved += 1
        if DRY: continue
        os.makedirs(dd, exist_ok=True); sb = src[:-4]; b = ed[:-4]
        parts = ['.exr'] + [x for x in (PASSES, '.q', '.inputs') if os.path.isfile(sb + x)]
        for x in parts: shutil.copyfile(sb + x, b + x + '.tmp')
        shutil.copyfile(sb + '.h', b + '.h.tmp')
        if open(b + '.h.tmp').read().strip() != h or not plate_inputs.matches(sb, inputs[k]) or os.path.getsize(ed + '.tmp') != os.path.getsize(src):
            raise ValueError('donor changed while staging ' + src)
        todo.append((b, parts, k))
        if PASSES in parts:
            R = record_of(os.path.dirname(src)); fr = ((R or {}).get('frames') or {}).get(str(int(os.path.basename(sb)[2:])))
            if R and fr and fr.get('hash') == h and (R0 is None or head(R0) == head(R)): R0 = R0 or R; entries[str(k)] = dict(hash=h, slots=fr['slots'])
            else: LEFT += 1
    T[0] += have; T[1] += moved; T[2] += need
    if moved or need: log('%-12s %5d in place, %5d re-homed, %5d to trace' % (s, have, moved, need))
    if not todo: continue
    mineR = record_of(dd) or (record_of(d) if OUT else None)
    if entries and mineR and head(mineR) != head(R0):
        LEFT += len(entries); entries.clear(); log('%s: passes of another set, lights or tints not entered in %s' % (s, RECORD))
    pj = None
    if mineR or entries:
        frames = dict((mineR or {}).get('frames') or {})
        for _, _, k in todo: frames.pop(str(k), None)
        frames.update(entries)
        frames = {k: v for k, v in frames.items() if int(k) < SH['n'] and v.get('hash') == SH['hash'][int(k)]}
        pj = os.path.join(dd, RECORD)
        with open(pj + '.tmp', 'w') as f: json.dump(dict(head(mineR or R0), shot=SH['id'], f0=SH['f0'], n=SH['n'], frames=frames), f, indent=1)
    pending.append((todo, pj))
# All donors, including those in later shots, have been read. Publish hashes only after the shot's record.
for todo, pj in pending:
    for b, parts, k in todo:
        if os.path.exists(b + '.h'): os.remove(b + '.h')
        for x in ('.exr', PASSES, '.q', '.inputs'):
            if x in parts: os.replace(b + x + '.tmp', b + x)
            elif os.path.exists(b + x): os.remove(b + x)
        PS += PASSES in parts; QS += '.q' in parts
    if pj: os.replace(pj + '.tmp', pj)
    for b, parts, k in todo: os.replace(b + '.h.tmp', b + '.h')
log('%s %s: %d frames in place, %d re-homed%s, %d to trace' % (ep, lang, T[0], T[1], ' (dry run: none copied)' if DRY else '', T[2]))
print(json.dumps(dict(episode=ep, lang=lang, in_place=T[0], rehomed=T[1], to_trace=T[2], dry=DRY, stamps=QS, passes=PS, passes_left=LEFT)))
