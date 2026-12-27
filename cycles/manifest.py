"""Tells the page which path-traced frames it may show.
    python cycles/manifest.py <ep> [lang] [--project=..] [--complete] [--window=a,b] [--clock=<time.json>] [--request=<id>] [--out=<folder>] [--plates=<folder>]
For every shot in <work>/<ep>/<lang>/cy/shots it looks in the film's plates folder (<shot>/) and writes manifest.json there:
have[k] is 1 when frame k exists and was rendered from the shot as it is now (its .h equals the shot's hash). The page shows
those and draws the rest itself, so a film can be looked at, and delivered, while its plates are still being traced.
--out=<folder> writes each manifest.json into <folder>/<shot>/ instead, and leaves the plates folder untouched (for looking at
plates that belong to someone else, or sit on a disk that must not be written). --complete refuses a partial or changed export.
--plates=<folder> looks there instead of in the film's plates folder (the frames of a reduced size, <plates>/_tier_<tier>).
--window=a,b (film seconds, as the driver's --window) makes --complete mean "complete inside the window": only the plates the film's
seconds a up to b show must be there (the film's breaths are laid over the world's frames, cycles/clock.py; the film's time.json is
found as render.py --times finds it, or --clock=<file>). The manifests themselves still list every frame of every shot. The result
line then carries window {seconds, world_frames, have, frames}; "have" and "frames" stay the whole film's.
A plate is f_<k>.exr and nothing else: a frame's passes (f_<k>.passes.exr, written by render.py --passes) are counted on
their own and never as a plate.
The result line also says what the plates were traced with, from each frame's quality stamp (f_<k>.q, written by render.py,
the farm and variant.py): stamped, unstamped (a plate traced before stamps existed: its quality is not on record),
qualities [{tier, samples, noise, scale, frames}] and passes (plates that have their passes file). Only plates that count
(have) are looked at."""
import json, os, sys
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [here, os.path.join(os.path.dirname(here), 'tools')]      # python -I does not look beside the script
import settings
from pathlib import Path
from request import write, digest, plates_dir, cy_dir
import tiers, clock, plate_inputs
P = settings.project(); ep = settings.pos[0]; lang = settings.pos[1] if len(settings.pos) > 1 else 'en'; tot = got = 0; secs = fr = 0
CY = cy_dir(P, ep, lang); PL = Path(os.path.abspath(settings.opt['plates'])) if isinstance(settings.opt.get('plates'), str) else plates_dir(P, ep, lang); OUT = os.path.abspath(settings.opt['out']) if settings.opt.get('out') else None
strict = bool(settings.opt.get('complete'))
WIN = None; win_have = win_tot = 0
timeline = clock.timeline(CY)
if settings.opt.get('window'):
    try: wa_, wb_ = [float(x) for x in str(settings.opt['window']).split(',')]; assert wb_ > wa_ >= 0
    except Exception: raise SystemExit('--window=<from>,<to> in seconds, with from < to')
    _tj = P.ep(ep, lang, 'time.json'); _h, _how = clock.find(CY, ep, lang, clock=settings.opt.get('clock') if isinstance(settings.opt.get('clock'), str) else None, time_json=_tj if os.path.isfile(_tj) else None)
    if _h is None: raise SystemExit('--window: ' + _how)
    WIN = dict(seconds=[wa_, wb_], world_frames=list(clock.window_frames(_h, wa_, wb_, timeline)), clock=_how.split(' ')[0])
request_id = settings.opt.get('request') or ''
export = digest(CY) if strict else None
quals = {}; unstamped = with_passes = 0
required = {s['id']: s for s in timeline or [] if s.get('cycles', True)}
def coverage(a, b):
    if WIN: a = max(a, WIN['world_frames'][0]); b = min(b, WIN['world_frames'][1])
    return max(0, b - a + 1)
incomplete = narrowed = False
for f in sorted(os.listdir(CY / 'shots')):
    if not f.endswith('.json'): continue
    S = json.load(open(CY / 'shots' / f)); d = str(PL / S['id']); have = []
    inputs = plate_inputs.expected(CY, S)
    original = required.pop(S['id'], None)
    first, last = (original['f0'], original['f1']) if original else clock.full_range(S)
    end = S['f0'] + S['n'] - 1
    if timeline and (not original or (S.get('t0'), S.get('t1')) != (original['t0'], original['t1'])): incomplete = True
    if S.get('partial') or (first, last) != (S['f0'], end):
        narrowed = True
        if not WIN or not (original or 'full_f0' in S or 't0' in S and 't1' in S): incomplete = True
        elif coverage(first, last) != coverage(max(first, S['f0']), min(last, end)): incomplete = True
    try: sizes = {x.name: x.stat().st_size for x in os.scandir(d)}       # one directory read; on Windows the sizes come with it
    except OSError: sizes = {}
    for k in range(S['n']):
        n = 'f_%05d' % k; have.append(1 if sizes.get(n + '.exr', 0) > 5000 and n + '.h' in sizes and open(os.path.join(d, n + '.h')).read().strip() == S['hash'][k] else 0)      # a frame too small to be a picture, or with another hash, is not there
        if not have[-1]: continue
        if n + '.inputs' in sizes and not plate_inputs.matches(os.path.join(d, n), inputs[k]): have[-1] = 0; continue
        if sizes.get(n + '.passes.exr', 0) > 20000: with_passes += 1
        q = key = None
        if n + '.q' in sizes:
            try:
                q = json.load(open(os.path.join(d, n + '.q'), encoding='utf-8-sig')); key = tiers.numbers(q)      # the readers' own rule (cycles/tiers.py): three numbers, samples and scale whole
            except (OSError, ValueError): q = None      # a stamp that cannot be read says nothing: the frame's quality is not on record
            if key is None: q = None                 # nor does one that holds no three numbers (the driver's tiers.same would not take it either)
        if q is None: unstamped += 1
        else: e = quals.setdefault(key, dict(tier=str(q.get('tier') or 'custom'), samples=key[0], noise=key[1], scale=key[2], frames=0)); e['frames'] += 1
    tot += S['n']; got += sum(have)
    if WIN:
        ks_ = [k for k in range(S['n']) if WIN['world_frames'][0] <= S['f0'] + k <= WIN['world_frames'][1]]; win_tot += coverage(first, last); win_have += sum(have[k] for k in ks_)
    if os.path.isdir(d):
        dest = Path(OUT) / S['id'] if OUT else Path(d); dest.mkdir(parents=True, exist_ok=True)
        write(dest / 'manifest.json', json.dumps(dict(id=S['id'], f0=S['f0'], n=S['n'], have=have, episode=ep, lang=lang, request=request_id, export=export)))
        if os.path.exists(os.path.join(d, 'times.json')):
            for t in json.load(open(os.path.join(d, 'times.json'))): secs += t['seconds']; fr += t['frames']
    print('%-10s %5d of %5d' % (S['id'], sum(have), S['n']), file=sys.stderr)
print('plates: %d of %d frames (%.1f%%); traced so far %d frames in %.2f h, %.2f s a frame' % (got, tot, 100 * got / max(1, tot), fr, secs / 3600, secs / max(1, fr)), file=sys.stderr)
for s in required.values():
    missing = coverage(s['f0'], s['f1'])
    if missing: incomplete = True; win_tot += missing
if WIN:
    if narrowed and not timeline and not win_tot: incomplete = True
    WIN.update(have=win_have, frames=win_tot)
print(json.dumps(dict(episode=ep, lang=lang, **(dict(window=WIN) if WIN else {}), have=got, frames=tot, traced_frames=fr, traced_seconds=round(secs, 1), stamped=got - unstamped, unstamped=unstamped,
                      qualities=sorted(quals.values(), key=lambda e: -e['frames']), passes=with_passes)))
if strict and (not tot or incomplete or (win_have != win_tot if WIN else got != tot) or digest(CY) != export):
    raise SystemExit('Incomplete or changed export' + (' (inside the window: %d of %d plates)' % (win_have, win_tot) if WIN else ''))
