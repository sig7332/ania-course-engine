"""The film's clock to the world's: which world frame (the frame numbers of a shot, and of its plates) is on screen at a film second.

A film whose voice has breaths (time.json "pauses") is longer than its world: the page holds the world on one frame for each
breath, or lets it run on slowed (page/engine.js: holds, toWorld). The plates are numbered on the WORLD's clock, so a film
second names a plate only through that map. This file is the same arithmetic as the page's, on whole frames:

    holds_from(time, shots)           the page's holds (window.__holds) from time.json and the shots' t0, t1, f0, f1
    to_world(holds, film_seconds)     world seconds (page: toWorld)
    world_frame(holds, film_seconds)  the world frame, a whole number (a frame inside a flowing breath: the nearest traced one)
    window_frames(holds, a, b)        (first, last) world frames shown from film second a up to b
    find(cy, ...)                     (holds, how it was found): --clock or time.json with the full exported timeline.
                                      An older partial export without a verifiable timeline needs --clock=<facts.json>.

It is read by cycles/render.py (--times), cycles/manifest.py (--window) and anything else that must say which plates a stretch of the
film needs. Nothing here writes. render.py loads it by its path, so it must not import anything of the engine."""
import json, math, os

PARTIAL = 'the export is partial'      # find() says this first when the export's shots cannot give the film's whole clock: render.py refuses on it


def jround(x):
    """JavaScript's Math.round: halves go up. Python's round() takes them to the even number, which moves a frame."""
    return int(math.floor(x + 0.5))


def _read(f):
    with open(f, encoding='utf-8-sig') as h: return json.load(h)


def world_lines(T):
    """time.json's lines on the world's clock: the recap takes out, every later time less the breaths before it (page: worldClock)."""
    L = [json.loads(json.dumps(l)) for l in T['lines'] if not l.get('recap')]; P = T.get('pauses') or []; off = 0.0; j = 0
    for l in L:
        if off:
            l['start'] = round(l['start'] - off, 3); l['end'] = round(l['end'] - off, 3)
        while j < len(P) and P[j]['after'] == l['id']:
            off = round(off + P[j]['dur'], 1); j += 1
    return L


def holds_from(T, shots):
    """The page's window.__holds, from the film's time.json and the built shots ([{t0, t1, f0, f1}] of the whole film, the shots
    that draw no plates too). [] when the film has no breaths."""
    P = T.get('pauses') or []
    if not P: return []
    L = world_lines(T); built = sorted(shots, key=lambda s: s['t0']); holds = []; cf = 0
    for p in P:
        ids = [l['id'] for l in L]
        if p['after'] not in ids or ids.index(p['after']) + 1 >= len(L): raise ValueError('time.json: a breath after %s, which is not a take with another after it' % p['after'])
        i = ids.index(p['after']); a = L[i]['end']; nx = L[i + 1]['start']
        e = next((x for x in built if a >= x['t0'] and a < x['t1']), None)
        if e is None:
            # a breath that falls in no given shot: the last shot is the answer only for a breath at the film's end; anywhere else the shots
            # given are not the whole film (a partial export), and the clock built from them would map a film second to the wrong plate
            if built and a >= built[-1]['t1'] - 1e-6: e = built[-1]
            else: raise ValueError('the breath after %s (film second %.3f) falls in no shot given: the shots are not the whole film, so its clock would be wrong' % (p['after'], a))
        end = e['t1'] <= nx + 1e-6
        h = e['f1'] if end else int(math.ceil(a * 30 - 1e-6)); Pf = jround(p['dur'] * 30)
        if not end and T.get('pause_flow'):
            Df = max(jround((nx - a) * 30) + Pf, int(math.ceil(2.5 * Pf))); Dw = Df - Pf; prev = holds[-1] if holds else None
            lo = max(e['f0'] + 1, ((prev['wa'] + prev['Dw']) if prev.get('flow') else prev['h']) + 1 if prev else 0); hi = e['f1'] - 1
            wa = jround((a + nx) / 2 * 30 - Dw / 2); wa = min(max(wa, lo), hi - Dw)
            if wa >= lo:
                holds.append(dict(flow=True, wa=wa, Dw=Dw, Df=Df, P=Pf, k=2 * Pf / Df, F0=wa + cf, id=e.get('id'), end=end, after=p['after'])); cf += Pf; continue
        holds.append(dict(h=h, P=Pf, F0=h + cf, id=e.get('id'), end=end, after=p['after'])); cf += Pf
    return holds


def _flow_w(H, x): return H['wa'] + H['Df'] * (x - H['k'] / 2 * (x - math.sin(2 * math.pi * x) / (2 * math.pi)))


def to_world(holds, t):
    """Film seconds to world seconds, as the page's toWorld: on whole frames exact frame arithmetic."""
    if not holds: return t
    F = t * 30; Fi = jround(F); ex = abs(F - Fi) < 1e-6; G = Fi if ex else F; c = 0
    for H in holds:
        if H.get('flow'):
            s = H['wa'] + c
            if G <= s: break
            if G < s + H['Df']: return _flow_w(H, (G - s) / H['Df']) / 30
            c += H['P']; continue
        if G <= H['h'] + c: break
        if G <= H['h'] + c + H['P']: return H['h'] / 30
        c += H['P']
    return (Fi - c) / 30 if ex else t - c / 30


def world_frame(holds, t): return jround(to_world(holds, jround(t * 30) / 30) * 30)


def window_frames(holds, a, b, shots=None):
    """(first, last) world frame on screen from film second a up to, not including, b. The map never runs backwards."""
    fa = jround(a * 30); fb = max(fa, jround(b * 30) - 1)
    def edge(frame, last):
        w = to_world(holds, frame / 30) * 30; fl = math.floor(w + 1e-6)
        if holds and 1e-4 < w - fl < 1 - 1e-4:
            if shots is None or any(s['f0'] <= fl and fl + 1 <= s['f1'] for s in shots): return fl + int(last)
        return jround(w)
    return edge(fa, False), edge(fb, True)


def full_range(s):
    """Original coverage, including older --max exports whose times were left whole."""
    if 'full_f0' in s: return s['full_f0'], s['full_f1']
    if 't0' in s and 't1' in s: return math.ceil(s['t0'] * 30 - 1e-6), math.ceil(s['t1'] * 30 - 1e-6) - 1
    return s['f0'], s['f0'] + s['n'] - 1


def timeline(cy):
    path = os.path.join(cy, 'timeline.json')
    if os.path.isfile(path): return _read(path)
    return None


def _walk_up(cy, ep, lang, limit=8):
    d = os.path.abspath(cy)
    for _ in range(limit):
        d = os.path.dirname(d)
        if not d or d == os.path.dirname(d): return
        yield os.path.join(d, 'episodes', ep, lang, 'time.json')


def find(cy, ep=None, lang=None, clock=None, time_json=None):
    """(holds, source) for the export at cy, or (None, why) when nothing says what the film's breaths are.
    clock      a file: a time.json (its breaths are placed on the export's shots) or a facts.json (its holds as the page measured them)
    time_json  the film's own time.json when the caller knows it (a Project: P.ep(ep, lang, 'time.json'))
    Else the film's folder is looked at: <work>/<ep>/<lang>/facts.json beside the export, and time.json in the film's private
    tree or in an episodes folder above the work folder."""
    cy = os.path.abspath(cy); wd = os.path.dirname(cy)
    ep = ep or os.path.basename(os.path.dirname(wd)); lang = lang or os.path.basename(wd)
    facts = None; tj = None
    if clock:
        if not os.path.isfile(clock): return None, 'no clock file at %s' % clock
        d = _read(clock)
        if 'holds' in d and 'lines' not in d: return d['holds'], 'facts ' + clock
        tj = clock
    for c in ([time_json] if time_json else []) + [os.path.join(wd, 'tree', 'episodes', ep, lang, 'time.json')] + list(_walk_up(cy, ep, lang)):
        if not tj and c and os.path.isfile(c): tj = c
    ff = os.path.join(wd, 'facts.json')
    if os.path.isfile(ff):
        try: facts = _read(ff)
        except ValueError: facts = None
    if tj is None:
        if facts: return None, PARTIAL + ': cannot verify cached holds without time.json: give --clock=<time.json or facts.json>'
        return None, 'no time.json found for %s %s and no facts.json: give --clock=<time.json>' % (ep, lang)
    T = _read(tj); P = T.get('pauses') or []
    if not P: return [], 'time.json ' + tj + ' (no breaths)'
    # A cached pause name and duration say nothing about where it now falls, or whether it flows.
    # Prefer the full page timeline saved at export, including shots that draw no plates.
    shots = timeline(cy)
    if shots:
        try: return holds_from(T, shots), 'time.json ' + tj
        except ValueError as e: return None, PARTIAL + ': ' + str(e)
    shots = []; cut = []; folder = os.path.join(cy, 'shots')
    for f in (sorted(os.listdir(folder)) if os.path.isdir(folder) else []):
        if not f.endswith('.json'): continue
        S = _read(os.path.join(folder, f))
        if 't0' not in S or 't1' not in S: continue
        f0, f1 = full_range(S)
        shots.append(dict(id=S['id'], t0=S['t0'], t1=S['t1'], f0=f0, f1=f1))
        if S.get('partial') or (S['f0'], S['f1']) != (f0, f1): cut.append(S['id'])
    cached = (facts or {}).get('shots') or []
    if shots and cached and all(any(all(c.get(k) == v for k, v in s.items()) for c in cached) for s in shots):
        try: rebuilt = holds_from(T, cached)
        except (KeyError, ValueError): rebuilt = None
        if rebuilt is not None and rebuilt == facts.get('holds'): return rebuilt, 'facts ' + ff
    if not shots: return None, PARTIAL + ': no shot times: give --clock=<the film\'s facts.json>'
    if cut: return None, PARTIAL + ' (shot ' + ', '.join(cut) + ' holds only part of its frames): give --clock=<the film\'s facts.json>'
    try: return holds_from(T, shots), 'time.json ' + tj
    except ValueError as e: return None, PARTIAL + ': ' + str(e) + ' (and there is no facts.json beside it): give --clock=<the film\'s facts.json>, or export the whole film'
