"""The farm: rented GPUs for the path trace, driven from a builder's own PC, one short command per step.

    python farm/farm.py request --ep=<film> --lang=en --ceiling=40 --providers=runpod,vast [--tier=final] [--shots=a,b]
                                [--frames=shot:0:99,other:10:20] [--machines=8] [--chunk=120] [--passes=on] [--id=<name>] [--project=<project.json>]   -> writes the request file
                                [--from=<work>/<ep>/<lang>/trace.request.json]   the film, language, quality and passes the driver asked for
    python farm/farm.py plan   <request.json | id>     what it would rent and for how long; spends nothing, rents nothing
    python farm/farm.py start  <request.json | id>     starts the request: books, a hard ceiling, the first rentals
    python farm/farm.py tick   <request id>            ONE pass: feed, collect, verify, install, delete what is done or stalled, update the books
    python farm/farm.py status <request id>            reads the books and the plates; talks to nobody
    python farm/farm.py stop   <request id> [--ack-absent=<pending label>]   deletes every machine; acknowledge only after checking the provider's page
    python farm/watch.py <request id> [--every=30]     a small scheduler loop for people without one (runs `tick` again and again)

Every command prints ONE line of JSON on stdout (detail goes to files, human text to stderr). Exit codes: 0 ok, 1 failed, 2 refused by a
rule (no ceiling, a value of the wrong kind, a preview into the film's plates, the ceiling too small to rent), 3 another tick is
running. `tick` is safe to run from any scheduler, by hand, or from another PC: all state is files under <work>/farm/<request id>/
and a request can be picked up by copying that folder. `stop` needs neither the export nor readable books.

The request (JSON; `request` writes one):
    ep, lang            the film and its language (the export is <work>/<ep>/<lang>/cy, made by cycles/export.cjs)
    ceiling             REQUIRED, US dollars: the most this request may ever cost. Checked before every rent and every tick
    providers           REQUIRED, e.g. ["runpod","vast"] or ["fake"]
    quality             {tier, samples, noise, scale}: a tier of cycles/tiers.json (the one table; the farm holds no tier of its own; default: the
                        table's default), the numbers override it and the name then becomes the table's name for those numbers, or "custom".
                        Samples, noise, resolution and the tier name go into the request and into every frame's stamp (<frame>.q)
    passes              true: trace with the passes a variant needs (cycles/render.py --passes). Every frame comes home with
                        f_<k>.passes.exr and the shot's passes.json, checked like the plate; a frame counts only with them
    shots, frames       which shots (default all) and, per shot, an inclusive range  {"g_seventh": [0, 3]}
    max_machines, chunk, test_frames, silent, idle, stall, grace, max_per_1000, tiers, blender, blender_sha256, blender_archive,
    allow_black, accept_unstamped, dest, measure_min, boot_wait, no_rent_passes, fake      (see README.md)

What a frame must pass to count (Verdict): in the transfer; sha256 here equals the sha256 the machine measured; rendered from the
shot's hash; traced at the request's samples, noise and size; an OpenEXR of the expected size, whole (every scanline block inside the
file); at least 5000 bytes; no non-finite pixel; not black (unless the request or the shot says so); not white; no jump against both
neighbours. A frame that fails is counted by reason (books and tick line) and traced again; three refusals leave it to the local PC
(a transfer that failed in all three attempts of one fetch is one refusal).
A frame in place is one whose .h equals the shot's hash AND whose .q holds the request's three numbers (cycles/tiers.py same(): the
name does not count, so a frame cycles/render.py traced here counts, and so does a variant's frame, tier "variant"). The stamp (.h)
is written last.
"""
import hashlib, json, math, os, re, shutil, struct, subprocess, sys, tarfile, time, traceback, uuid
from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
from threading import Event, Lock
HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.dirname(HERE)
sys.path[:0] = [HERE, os.path.join(ENGINE, 'tools'), os.path.join(ENGINE, 'cycles')]
import settings
import request as cyreq
import plate_inputs, tiers
import providers
from providers import Refused, Unknown, redact

PREFIX = 'film-farm'


def label_prefix(req):
    """Every machine of one request is named with this, so stopping one request never touches another's machines on the same account."""
    if req.get('rental_namespace'):
        return '%s-%s-' % (PREFIX, req['rental_namespace'])
    return '%s-%s-' % (PREFIX, hashlib.sha1(req['id'].encode()).hexdigest()[:8])
# No tier lives here: cycles/tiers.json is the one table, read through cycles/tiers.py (quality, same, stamp, dir_of).
DEFAULTS = dict(max_machines=8, chunk=120, test_frames=50, silent=600, idle=600, stall=420, grace=100, tiers=['secure', 'community'], measure_min=40, boot_wait=900,
                rent_per_tick=2, allow_black=[], accept_unstamped=False, device='auto', min_driver=575, min_free_gb=5, no_rent_passes=120, passes=False)
KNOWN = {'id', 'ep', 'lang', 'ceiling', 'providers', 'quality', 'shots', 'frames', 'max_per_1000', 'blender', 'blender_sha256', 'blender_archive', 'dest', 'export',
         'project', 'fake', 'max_secs', 'rental_namespace', *DEFAULTS}
TRIES = 3                      # refusals after which a frame is left to the local renderer
PASSES_EXT = '.passes.exr'     # beside f_<k>.exr, written by cycles/render.py --passes


class Refusal(Exception):
    """A rule said no (exit 2)."""


# ------------------------------------------------------------------ small things
def now():
    return time.time()


def iso(t=None):
    return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(t if t is not None else now()))


def write(path, text):
    """A file written whole or not at all. On Windows a file that any program holds open (a reader, a virus scanner, a backup) cannot
    be replaced: a tick that died on that lost its whole pass of book-keeping, so the replace is tried again for 20 seconds."""
    tmp = '%s.%d.tmp' % (path, os.getpid())
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    for i in range(80):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if i == 79:
                os.remove(tmp)
                raise
            time.sleep(0.25)


def say(*a):
    print(*a, file=sys.stderr, flush=True)


class Log:
    """farm.log and events.log, rate limited and deduplicated. 77 % of the series' farm.log was one repeating line (70,378 of 91,546)
    and 1,710 of its 1,714 notes were one sentence. A line is written at most BURST times in WINDOW seconds, counted with its numbers
    ignored, so "pod 17 lost" and "pod 18 lost" are the same line; the rest is counted and reported once as "suppressed N". The
    operator's events.log never repeats a text that is already in the books."""
    def __init__(self, rdir, window=60, burst=2):
        self.rdir, self.window, self.burst = rdir, window, burst
        self.seen = {}                 # key -> [window start, written, suppressed]
        self.written = 0
        self.suppressed = 0

    def _put(self, name, text):
        if not self.rdir:
            return
        with open(os.path.join(self.rdir, name), 'a', encoding='utf-8') as f:
            f.write(redact(text) + '\n')

    def flush_key(self, key, rec):
        if rec[2]:
            self._put('farm.log', '%s (the last line like this was suppressed %d more times: %s)' % (iso(), rec[2], key[:80]))
            self.suppressed += rec[2]

    def line(self, *a):
        text = ' '.join(str(x) for x in a)
        key = re.sub(r'\d+', '#', text)[:160]
        t = now()
        rec = self.seen.get(key)
        if rec is None or t - rec[0] > self.window:
            if rec:
                self.flush_key(key, rec)
            rec = self.seen[key] = [t, 0, 0]
        if rec[1] < self.burst:
            rec[1] += 1
            self.written += 1
            self._put('farm.log', iso() + ' ' + text)
        else:
            rec[2] += 1
        if len(self.seen) > 2000:
            self.seen.clear()

    def close(self):
        for key, rec in self.seen.items():
            self.flush_key(key, rec)
        self.seen.clear()

    def event(self, state, kind, *a):
        text = ' '.join(str(x) for x in a)
        if (kind + ' ' + text) in state['events_seen']:
            return
        state['events_seen'].append(kind + ' ' + text)
        del state['events_seen'][:-300]
        self._put('events.log', '%s %s %s' % (iso(), kind, text))
        self.line('EVENT', kind, text)


# ------------------------------------------------------------------ money (all of it is plain arithmetic: tested on its own)
def allowance(headroom, frames_left, abs_cap):
    """The most a frame may cost from here on, in dollars. The share of what is left over the frames still to trace in THIS request,
    never more than abs_cap. The series divided by (a fixed series total minus the frames done), so as the frames left shrank the
    share grew to the whole headroom, and the cap that was meant to stop a dear machine stopped nothing."""
    if not (headroom > 0) or frames_left <= 0:
        return 0.0
    share = headroom / frames_left
    return min(share, abs_cap) if abs_cap and abs_cap > 0 else share


def est_per_frame(offer, secs):
    """Dollars a frame on this offer: the price of the time it takes, plus the bandwidth the host charges (Vast)."""
    return offer['price'] * secs / 3600.0 + offer.get('extra_cost_per_frame', 0.0)


def pick_offer(offers, secs_of, cap, headroom, taken_kinds=(), measured_of=lambda k: False, banned=lambda o: False, maxsecs=4.5, setup_reserve=0.0):
    """The offer to rent next: the cheapest dollars a frame (price x seconds a frame, NOT the hourly price or the memory: the series
    measured a 16 times spread between GPU types) among those in stock that fit under the cap and the headroom.
    secs_of(offer) -> seconds a frame or None (a GPU the farm does not know). A kind whose speed is not measured yet gets one machine
    until it is, and may be up to 30 % over the cap (its number is a guess); a measured kind over the cap, or slower than maxsecs, is left."""
    rows = []
    for o in offers:
        if not o.get('stock', True) or banned(o) or not (0 < o['price'] < math.inf):
            continue
        s = secs_of(o)
        if s is None:
            continue
        rows.append((est_per_frame(o, s), s, o))
    for per, s, o in sorted(rows, key=lambda r: (r[0], r[2]['price'])):
        measured = measured_of(o)
        if o['price'] + setup_reserve >= headroom:
            continue
        if not measured and o['kind'] in taken_kinds:
            continue
        if measured and (per > cap or s > maxsecs):
            continue
        if not measured and per > 1.3 * cap:
            continue
        return o, per, s
    return None


# ------------------------------------------------------------------ OpenEXR, as far as the controller needs it (no decoder here)
LINES = {0: 1, 1: 1, 2: 1, 3: 16, 4: 32, 5: 16, 6: 32, 7: 32, 8: 32, 9: 256}      # scanlines in a block, by compression code


def exr_head(raw):
    """Width, height, compression and offset table of a single scanline image."""
    got = exr_parts(raw)
    if got and not struct.unpack_from('<I', raw, 4)[0] & 0x1000:
        parts, table = got
        return (*parts[0][:3], table)


def exr_whole(raw, head):
    return bool(head) and exr_whole_any(raw, head[:2])


def exr_parts(raw, origins=None):
    """([(width, height, compression, chunks or None), ...], where the offset tables start) of an OpenEXR file, single-part or
    multi-part (the passes file cycles/render.py --passes writes has one part per pass), or None when it is not one."""
    if raw[:4] != b'\x76\x2f\x31\x01' or len(raw) < 9:
        return None
    multi = bool(struct.unpack('<i', raw[4:8])[0] & 0x1000)
    i, parts = 8, []
    try:
        while True:
            w = h = comp = chunks = y0 = None
            while raw[i] != 0:
                j = raw.index(b'\0', i)
                name = raw[i:j]
                k = raw.index(b'\0', j + 1)
                size = struct.unpack('<i', raw[k + 1:k + 5])[0]
                if size < 0:
                    return None
                v = raw[k + 5:k + 5 + size]
                i = k + 5 + size
                if name == b'dataWindow':
                    x0, y0, x1, y1 = struct.unpack('<4i', v)
                    w, h = x1 - x0 + 1, y1 - y0 + 1
                elif name == b'compression':
                    comp = v[0]
                elif name == b'chunkCount':
                    chunks = struct.unpack('<i', v)[0]
            i += 1
            parts.append((w, h, comp, chunks))
            if origins is not None:
                origins.append(y0)
            if not multi:
                break
            if raw[i] == 0:                                    # an empty header ends the list
                i += 1
                break
    except (ValueError, IndexError, struct.error):
        return None
    return parts, i


def exr_whole_any(raw, size=None):
    """True when the file is an OpenEXR, single-part or multi-part, of scanline parts, every part of `size` (width, height) when it is
    given, and every chunk its offset tables promise is inside the file. No decoder: a file cut short fails here."""
    origins = []
    got = exr_parts(raw, origins)
    if not got or not got[0]:
        return False
    parts, at = got
    multi = len(parts) > 1 or bool(struct.unpack('<i', raw[4:8])[0] & 0x1000)
    head = 12 if multi else 8
    end = at
    for w, h, comp, chunks in parts:
        if not w or w < 0 or not h or h < 0 or comp not in LINES or (size and (w, h) != tuple(size)):
            return False
        n = -(-h // LINES[comp])
        if chunks is not None and chunks != n:
            return False
        end += 8 * n
    if end > len(raw):
        return False
    spans = []
    for part, (_, h, comp, _) in enumerate(parts):
        for y in range(0, h, LINES[comp]):
            off = struct.unpack_from('<Q', raw, at)[0]
            at += 8
            if off < end or off + head > len(raw):
                return False
            if multi and struct.unpack_from('<i', raw, off)[0] != part:
                return False
            line, length = struct.unpack_from('<ii', raw, off + head - 8)
            if line != origins[part] + y or length <= 0 or off + head + length > len(raw):
                return False
            spans.append((off, off + head + length))
    # The file may store blocks in another order, but none can share bytes.
    for start, stop in sorted(spans):
        if start < end:
            return False
        end = stop
    return True


# ------------------------------------------------------------------ the request, the job, the books
def canon(v):
    return json.dumps(v, sort_keys=True, separators=(',', ':'))


def local_blender_version():
    """The Blender version this PC has (what tools/doctor.cjs reports as the local Blender): `blender --version`."""
    try:
        out = subprocess.run([cyreq.blender(), '--version'], capture_output=True, text=True, timeout=60).stdout
        m = re.search(r'Blender (\d+\.\d+(?:\.\d+)?)', out)
        return m.group(1) if m else None
    except Exception:
        return None


def is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def is_name(v):
    """A film, a language, a shot: one folder name, not a path."""
    return isinstance(v, str) and bool(v.strip()) and not re.search(r'[\\/:*?"<>|]', v) and v not in ('.', '..')


def check_shape(r):
    """Every value of a request has the kind the farm computes with. A wrong one is refused here, by name, and not met later as a
    Python error in the middle of a tick (chunk 0 divided by zero; max_machines 0 never rented and never ended; a negative price cap
    was no cap at all)."""
    def need(ok, text):
        if not ok:
            raise Refusal(text)
    need(is_name(r.get('ep')) and is_name(r.get('lang')), 'the request needs ep and lang: the film and its language, each one folder name')
    for k in ('max_machines', 'chunk', 'test_frames', 'rent_per_tick', 'measure_min', 'no_rent_passes'):
        need(is_int(r[k]) and r[k] >= 1, '%s must be a whole number, 1 or more (it is %r)' % (k, r[k]))
    for k in ('silent', 'idle', 'stall', 'grace', 'boot_wait'):
        need(is_int(r[k]) and r[k] >= 1, '%s must be a whole number of seconds, 1 or more (it is %r)' % (k, r[k]))
    for k in ('max_per_1000', 'max_secs'):
        need(r.get(k) is None or (is_num(r[k]) and r[k] > 0), '%s must be a number above 0, or left out (it is %r)' % (k, r.get(k)))
    need(is_num(r['min_free_gb']) and r['min_free_gb'] >= 0, 'min_free_gb must be a number, 0 or more (it is %r)' % (r['min_free_gb'],))
    need(is_int(r['min_driver']) and r['min_driver'] >= 0, 'min_driver must be a whole number (it is %r)' % (r['min_driver'],))
    need(isinstance(r['accept_unstamped'], bool), 'accept_unstamped must be true or false')
    need(isinstance(r['passes'], bool), 'passes must be true or false (it is %r)' % (r['passes'],))
    need(isinstance(r['device'], str) and r['device'].upper() in ('AUTO', 'OPTIX', 'CUDA'), 'device must be auto, OPTIX or CUDA (the farm never traces on the CPU)')
    for k in ('allow_black', 'tiers'):
        need(isinstance(r[k], list) and all(isinstance(x, str) for x in r[k]), '%s must be a list of names (it is %r)' % (k, r[k]))
    need(r['tiers'] and set(r['tiers']) <= {'secure', 'community'}, 'tiers must be a list of secure and community (it is %r)' % (r['tiers'],))
    sh = r.get('shots')
    need(sh is None or (isinstance(sh, list) and sh and all(is_name(x) for x in sh) and len(set(sh)) == len(sh)), 'shots must be a list of shot names, each once, or left out for all (it is %r)' % (sh,))
    fr = r.get('frames')
    need(fr is None or isinstance(fr, dict), 'frames must be an object: {"<shot>": [first, last]}')
    for s, v in (fr or {}).items():
        need(isinstance(v, (list, tuple)) and len(v) == 2 and all(is_int(x) for x in v), 'frames of shot %s must be [first, last], two whole numbers (it is %r)' % (s, v))
    need(r.get('quality') is None or isinstance(r['quality'], dict), 'quality must be an object: {"tier": ..., "samples": ..., "noise": ..., "scale": ...}')
    for k in ('blender', 'blender_sha256', 'blender_archive', 'dest', 'export', 'id'):
        need(r.get(k) is None or isinstance(r[k], str), '%s must be text (it is %r)' % (k, r.get(k)))
    need(not r.get('blender') or re.fullmatch(r'\d+\.\d+(\.\d+)?', r['blender']), 'blender must be a version like 5.2.4 (it is %r)' % (r.get('blender'),))
    need(not r.get('blender_sha256') or re.fullmatch(r'[0-9a-fA-F]{64}', r['blender_sha256']), 'blender_sha256 must be the 64 hex characters of a sha256')
    need(r.get('fake') is None or isinstance(r['fake'], dict), 'fake must be an object')


def normalise(raw, P):
    """Checks a request and fills in what it leaves out. Raises Refusal for what the rules do not allow."""
    if not isinstance(raw, dict):
        raise Refusal('a request is a JSON object: {"ep": ..., "lang": ..., "ceiling": ..., "providers": [...]}')
    unknown = sorted(str(k) for k in set(raw) - KNOWN)
    if unknown:
        raise Refusal('the request has keys the farm does not know: %s (typo? a key that is ignored in silence would be a surprise)' % ', '.join(unknown))
    r = dict(DEFAULTS, **raw)
    mx = settings.machine().get('farm_max_ceiling')
    # the PC's own limit on any request's ceiling: a number of dollars, 0 (or left out) for none. Anything else (text, a negative
    # number, true) is a limit somebody meant and mistyped: it is refused by name, never read as "no limit" and never a Python error
    if mx is not None and mx != '' and not (is_num(mx) and mx >= 0):
        raise Refusal('machine.json farm_max_ceiling must be a number of US dollars, or 0 for no limit (it is %r): no request is taken until it is one' % (mx,))
    c = r.get('ceiling')
    if isinstance(c, bool) or not isinstance(c, (int, float)) or not 0 < c < math.inf:
        raise Refusal('the request needs a ceiling: the most it may ever cost, in US dollars (a number above 0). There is no default')
    if mx and c > mx:
        raise Refusal('ceiling %s is above machine.json farm_max_ceiling %s' % (c, mx))
    if not r.get('providers') or not isinstance(r['providers'], list):
        raise Refusal('the request must name its providers, e.g. ["runpod","vast"] (the farm does not choose where money goes)')
    for p in r['providers']:
        if p not in ('runpod', 'vast', 'fake'):
            raise Refusal('no such provider: %r' % (p,))
    check_shape(r)
    q = dict(r.get('quality') or {})
    stray = sorted(str(k) for k in set(q) - {'tier', 'samples', 'noise', 'scale', 'denoiser'})
    if stray:
        raise Refusal('quality has keys the farm does not know: %s (it is tier, samples, noise, scale)' % ', '.join(stray))
    if q.get('tier') is not None and not isinstance(q['tier'], str):
        raise Refusal('the tier is a name of cycles/tiers.json (it is %r; tiers: %s)' % (q['tier'], ', '.join(tiers.names())))
    try:
        # the one table (cycles/tiers.json): a name means its own numbers; numbers that differ take the table's name for them, or "custom"
        q = tiers.stamp(tiers.quality(q.get('tier'), q))
    except (KeyError, ValueError) as e:
        raise Refusal('quality: %s' % (str(e) if isinstance(e, tiers.TierError) else str(e).strip('"\'')))
    tier = q['tier']
    r['quality'] = q
    plates = cyreq.plates_dir(P, r['ep'], r['lang'])
    if r.get('dest'):
        dest = os.path.normpath(os.path.join(P.work, r['dest']))
    else:
        dest = tiers.dir_of(plates, q)
    if q['scale'] != 100 and os.path.normcase(os.path.abspath(dest)) == os.path.normcase(os.path.abspath(str(plates))):
        raise Refusal('a frame traced at %d %% size must not go into the film\'s plates folder (the page would show it as a full frame): leave dest out or name another folder' % q['scale'])
    try:
        r['dest'] = os.path.relpath(dest, P.work).replace('\\', '/')
    except ValueError:                                       # another drive
        r['dest'] = dest
    if not r.get('blender'):
        r['blender'] = local_blender_version() or None
    if not r['blender']:
        raise Refusal('no Blender version: the request names none and this PC has no Blender (machine.json "blender")')
    if not r.get('blender_sha256') and r['providers'] == ['fake']:
        r['blender_sha256'] = '0' * 64
    r['id'] = r.get('id') or '%s_%s_%s_%s' % (re.sub(r'[^\w.-]', '_', r['ep']), re.sub(r'[^\w.-]', '_', r['lang']), tier, hashlib.sha1(canon(dict(ep=r['ep'], lang=r['lang'], q=q, shots=r.get('shots'), frames=r.get('frames'), **({'passes': True} if r['passes'] else {}))).encode()).hexdigest()[:8])
    if not re.fullmatch(r'[\w.-]+', r['id']) or r['id'] in ('.', '..'):
        raise Refusal('request id %r has characters a folder name should not (letters, digits, _ . and -)' % r['id'])
    return r


class Job:
    """The export of the request: its shots, their hashes, the frames wanted, and which of them are in place."""
    def __init__(self, P, req):
        self.P, self.req = P, req
        self.cy = str(cyreq.cy_dir(P, req['ep'], req['lang']))
        self.dest = req['dest'] if os.path.isabs(req['dest']) else os.path.normpath(os.path.join(P.work, req['dest']))
        self.q = req['quality']
        self.passes = bool(req.get('passes'))
        self.film_plates = os.path.normcase(os.path.abspath(self.dest)) == os.path.normcase(os.path.abspath(str(cyreq.plates_dir(P, req['ep'], req['lang']))))
        self.whole_film = not req.get('shots') and not req.get('frames')
        self._pj = {}
        self.shots, self.want, self.inputs = {}, {}, {}
        sd = os.path.join(self.cy, 'shots')
        if not os.path.isdir(sd):
            raise Refusal('no export at %s: run cycles/export.cjs first' % self.cy)
        names = req.get('shots') or sorted(f[:-5] for f in os.listdir(sd) if f.endswith('.json'))
        # a range for a shot that is not traced would be ignored, and the whole of every other shot traced in its place: a typing
        # mistake in a shot's name must not rent machines for the rest of the film
        stray = sorted(set(req.get('frames') or {}) - set(names))
        if stray:
            raise Refusal('frames names %s, which %s: the frames of every other shot would be traced whole' % (
                ', '.join(stray), 'is not among the request\'s shots' if req.get('shots') else 'the export does not have'))
        for s in names:
            f = os.path.join(sd, s + '.json')
            if not os.path.isfile(f):
                raise Refusal('the export has no shot %r' % s)
            S = json.load(open(f, encoding='utf-8'))
            self.shots[s] = S['hash']
            if not S['hash']:
                raise Refusal('shot %s of the export has no frames' % s)
            a, b = (req.get('frames') or {}).get(s, [0, len(S['hash']) - 1])
            if not (0 <= a <= b < len(S['hash'])):
                raise Refusal('frames %s of shot %s are outside 0..%d' % ([a, b], s, len(S['hash']) - 1))
            self.want[s] = list(range(a, b + 1))
            try:
                self.inputs[s] = plate_inputs.expected(self.cy, dict(id=s, n=len(S['hash'])))      # the scans and light shapes each frame reads; None for an export made before they were recorded
            except ValueError as e:
                raise Refusal('the export is not whole: %s. Export the shot again' % e)
        self.n = sum(len(v) for v in self.want.values())
        if not self.n:
            raise Refusal('the export at %s has no shots: there is nothing to trace (an empty film must not count as done)' % self.cy)
        self.export = cyreq.digest(self.cy)
        if req.get('export') and req['export'] != self.export:
            raise Refusal('the export changed since the request started (digest %s, then %s): export again and make a new request' % (req['export'][:12], self.export[:12]))
        render = os.path.join(ENGINE, 'cycles', 'render.py')
        h = hashlib.sha1()
        for s in sorted(self.shots):
            h.update(s.encode())
            h.update(''.join(self.shots[s][k] for k in self.want[s]).encode())
            if any(self.inputs[s]):
                h.update(canon([self.inputs[s][k] for k in self.want[s]]).encode())      # a scan or a light's shape that changed is another pack
        h.update(canon(self.q).encode())
        if self.passes:
            h.update(b'passes')                                  # a machine never takes a frame traced without its passes for one with them
        h.update(hashlib.sha1(open(os.path.join(self.cy, 'set.json'), 'rb').read()).digest())
        h.update(open(render, 'rb').read())
        self.key = '%s_%s_%s' % (req['ep'], req['lang'], h.hexdigest()[:10])       # quality is in the key: a pod never reuses a frame traced at other settings
        self.have = {}

    def valid(self, shot, k):
        e = os.path.join(self.dest, shot, 'f_%05d.exr' % k)
        try:
            if os.path.getsize(e) <= 5000 or open(e[:-4] + '.h').read().strip() != self.shots[shot][k]:
                return False
            if not plate_inputs.matches(e[:-4], self.inputs[shot][k]):
                return False                                    # traced from another scan or another shape of light
        except OSError:
            return False
        try:
            q = json.load(open(e[:-4] + '.q', encoding='utf-8-sig'))
        except (OSError, ValueError):
            q = None
        if tiers.numbers(q) is None:                                # no stamp, or one that holds no three numbers (words for numbers): it says nothing
            return bool(self.req['accept_unstamped']) and not self.passes      # a frame without a quality stamp was traced at unknown settings
        if not tiers.same(q, self.q):
            return False
        if isinstance(q, dict) and q.get('tier') == 'variant' and isinstance(q.get('variant'), dict):
            return True                                             # a look made from traced plates (cycles/variant.py): in place for its look; its passes stay with the plates it was made from
        if self.passes:                                             # with passes a frame is there only with its passes file and its line in the shot's passes.json
            try:
                if os.path.getsize(e[:-4] + PASSES_EXT) <= 5000:
                    return False
            except OSError:
                return False
            return ((self.passes_json(shot).get('frames') or {}).get(str(k)) or {}).get('hash') == self.shots[shot][k]
        return True

    def passes_json(self, shot):
        """<dest>/<shot>/passes.json (what render.py --passes writes beside the plates), read once a scan."""
        if shot not in self._pj:
            try:
                j = json.load(open(os.path.join(self.dest, shot, 'passes.json'), encoding='utf-8-sig'))
                self._pj[shot] = j if isinstance(j, dict) and isinstance(j.get('frames'), dict) else {}
            except (OSError, ValueError):
                self._pj[shot] = {}
        return self._pj[shot]

    def scan(self):
        self.have = {}
        self._pj = {}
        for s, ks in self.want.items():
            d = os.path.join(self.dest, s)
            names = set(os.listdir(d)) if os.path.isdir(d) else set()
            self.have[s] = {k for k in ks if 'f_%05d.h' % k in names and 'f_%05d.exr' % k in names and self.valid(s, k)}
        return self.have

    def in_place(self):
        return sum(len(v) for v in self.have.values())

    def pack(self, path, log):
        """cy/ (only the wanted shots) and render.py, as tar.xz. Made once per key, whole or not at all. Every file is named:
        what else lies in the export's folder (digest.cache.json, which cycles/request.py keeps there) does not travel."""
        if os.path.exists(path):
            return
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + '.part%d' % os.getpid()
        with tarfile.open(tmp, 'w:xz', preset=1) as tf:
            for n in ('set.json', 'tex', 'assets'):
                p = os.path.join(self.cy, n)
                if os.path.exists(p):
                    tf.add(p, 'cy/' + n)
            for s in self.shots:
                for ext in ('.json', '.bin'):
                    tf.add(os.path.join(self.cy, 'shots', s + ext), 'cy/shots/' + s + ext)
                p = os.path.join(self.cy, 'inputs', s + '.json')
                if os.path.isfile(p):
                    tf.add(p, 'cy/inputs/' + s + '.json')
            tf.add(os.path.join(ENGINE, 'cycles', 'render.py'), 'render.py')
        os.replace(tmp, path)
        log('packed', self.key, '%.1f MB' % (os.path.getsize(path) / 1e6))


def new_state(req, job, cap):
    return dict(version=1, id=req['id'], created=now(), phase='running', ceiling=req['ceiling'], cap_per_frame=cap, export=job.export, key=job.key, quality=req['quality'],
                machines={}, pending={}, tries={}, left={}, seen={}, refused={}, events_seen=[], notes=[], rented=0, ticks=0, frames_cloud=0, banned={}, first=None, alerts=[],
                total_frames=job.n, passes=job.passes, unverified={}, no_rent=0)


def tasks_of(m):
    """The ranges a machine holds: the one it works on and, while that one travels home, the next one."""
    return [t for t in (m.get('task'), m.get('next')) if t]


# ------------------------------------------------------------------ the run: one request, one tick
class Run:
    def __init__(self, P, rdir, req, state=None):
        self.P, self.rdir, self.req = P, rdir, req
        self.state = state
        self.log_ = Log(rdir)
        self.job = None
        self._prov = {}
        self.alerts = []
        self.compare = compare_frames
        self.sleep = time.sleep
        self.log_lock, self.archive_lock, self.pack_lock = Lock(), Lock(), Lock()

    # -- plumbing
    def log(self, *a):
        with self.log_lock:
            self.log_.line(*a)

    def event(self, kind, *a):
        with self.log_lock:
            self.log_.event(self.state, kind, *a)

    def prov(self, name):
        if name not in self._prov:
            self._prov[name] = providers.get(name, dict(rdir=self.rdir, request=self.req, log=self.log, fast=self.req.get('fake', {}).get('fast', False) if name == 'fake' else False,
                                                        retry_wait=self.req.get('fake', {}).get('retry_wait', 6)))
        return self._prov[name]

    def save(self):
        """The books. The ones they replace are kept as state.prev.json when they can be read, so books cut short by a power cut or a
        copy in progress cost one pass of memory, not the request (read_state)."""
        p = os.path.join(self.rdir, 'state.json')
        try:
            old = open(p, encoding='utf-8').read()
            json.loads(old)
            write(os.path.join(self.rdir, 'state.prev.json'), old)
        except (OSError, ValueError):
            pass
        write(p, json.dumps(self.state, indent=1))

    def speeds_file(self):
        return os.path.join(self.P.work, 'farm', 'speeds.json')

    def speeds(self):
        try:
            return json.load(open(self.speeds_file(), encoding='utf-8'))
        except (OSError, ValueError):
            return {}

    # -- money
    def hours(self, m):
        return max(0.0, ((m.get('end') or now()) - m['start'])) / 3600.0

    def cost(self, m):
        return m['price'] * self.hours(m) + m.get('frames', 0) * 0.0006 * m.get('bw_up', 0) + (0.45 * m.get('bw_down', 0) if m.get('up') else 0)

    def spent(self):
        st = self.state
        est = {}
        for m in st['machines'].values():
            est[m['provider']] = est.get(m['provider'], 0) + self.cost(m)
        total = 0.0
        for name, estimate in est.items():
            charged = None
            try:
                charged = self.prov(name).billed([m for m in st['machines'].values() if m['provider'] == name])
            except Exception as e:                       # said, not swallowed: a reader that always failed went unseen (the estimate stands)
                self.log('the charges of', name, 'could not be read:', repr(e)[:160])
            total += max(estimate, charged or 0)         # the provider's own figure wins when it is higher
        return total

    def maxsecs(self):
        q = self.state['quality']
        return self.req.get('max_secs') or 4.5 * (providers.FIXED + providers.VAR * (q['samples'] / 64.0) * (q['scale'] / 100.0) ** 2) / 2.0

    def reserve(self):
        """What the machines still to come may cost: setup and deletion time and the range in hand for each live machine, an hour for
        each rental whose answer is not in yet."""
        r = 0.0
        for m in self.state['machines'].values():
            if not m.get('end'):
                if not 0 < m['price'] < math.inf:
                    return math.inf
                r += m['price'] * (1800 + self.req['chunk'] * self.maxsecs()) / 3600.0
        for p in self.state['pending'].values():
            r += p['price'] * (1 + max(0, now() - p['start']) / 3600.0)
        return r

    def headroom(self):
        return self.state['ceiling'] - self.spent() - self.reserve()

    def frames_left(self):
        return sum(len(self.missing(s)) for s in self.job.want) + self.flying()

    # -- frames
    def flying(self):
        return sum(t['k1'] - t['k0'] + 1 for m in self.state['machines'].values() if not m.get('end') for t in tasks_of(m))

    def busy(self, shot):
        b = set()
        for m in self.state['machines'].values():
            for t in tasks_of(m):
                if not m.get('end') and t['shot'] == shot:
                    b.update(range(t['k0'], t['k1'] + 1))
        return b

    def missing(self, shot):
        busy = self.busy(shot)
        left = self.state['left']
        return [k for k in self.job.want[shot] if k not in self.job.have[shot] and k not in busy and '%s:%d' % (shot, k) not in left]

    def claim(self, limit):
        """The last run of missing frames of the first shot that has any (the cloud takes a shot from its end, so it meets a local
        renderer working from the start in the middle), up to limit frames."""
        if limit < 1:
            return None
        tries = self.state['tries']
        for s in sorted(self.job.want, reverse=True):
            m = self.missing(s)
            if not m:
                continue
            b = a = m[-1]
            i = len(m) - 2
            while i >= 0 and m[i] == a - 1 and b - a + 1 < limit and tries.get('%s:%d' % (s, a - 1), 0) == tries.get('%s:%d' % (s, b), 0):
                a -= 1
                i -= 1
            return dict(shot=s, k0=a, k1=b)
        return None

    # -- one tick
    def live(self):
        return [m for m in self.state['machines'].values() if not m.get('end')]


def compare_frames(a, b):
    """PSNR in dB between two EXR files (one frame traced here and the same frame traced on a new host), by Blender's image library
    (cycles/exrcmp.py). Flat uncompressed files, as the test machines write, are compared directly."""
    pa, pb = flat_exr(a), flat_exr(b)
    if pa is not None and pb is not None:
        mse = sum((x - y) ** 2 for x, y in zip(pa, pb)) / max(1, len(pa))
        return 99.0 if mse == 0 else 10 * math.log10(1.0 / mse)
    out = a + '.' + uuid.uuid4().hex + '.cmp.json'
    try:
        subprocess.run([cyreq.blender(), '-b', '--factory-startup', '--python-exit-code', '1', '-P', os.path.join(ENGINE, 'cycles', 'exrcmp.py'), '--', out, a, b],
                       capture_output=True, timeout=300, check=True)
        with open(out, encoding='utf-8') as f:
            row, = json.load(f)
        if row['a'] != a or row['b'] != b or not is_num(row['psnr']):
            raise RuntimeError('invalid reference comparison')
        return row['psnr']
    finally:
        if os.path.exists(out):
            os.remove(out)


def flat_exr(path):
    import array
    raw = open(path, 'rb').read()
    h = exr_head(raw)
    if not h or h[2] != 0:
        return None
    w, hh, _, table = h
    vals = array.array('f')
    for y in range(hh):
        off = struct.unpack('<q', raw[table + 8 * y:table + 8 * y + 8])[0]
        size = struct.unpack('<i', raw[off + 4:off + 8])[0]
        vals.extend(struct.unpack('<%de' % (size // 2), raw[off + 8:off + 8 + size]))
    return vals


# ------------------------------------------------------------------ machines
def blender_sha(R):
    """sha256 of Blender's Linux archive: from the request, else the cached copy of blender.org's published checksum, else read it
    from blender.org once (the only network use of the controller besides the providers' own programs)."""
    req = R.req
    if req.get('blender_sha256'):
        return req['blender_sha256'].lower()
    cache = os.path.join(R.P.work, 'farm', 'blender', 'blender-%s.sha256' % req['blender'])
    if os.path.exists(cache):
        return open(cache).read().strip()
    import urllib.request
    major = '.'.join(req['blender'].split('.')[:2])
    url = 'https://download.blender.org/release/Blender%s/blender-%s.sha256' % (major, req['blender'])
    text = urllib.request.urlopen(url, timeout=60).read().decode()
    for line in text.splitlines():
        if line.strip().endswith('linux-x64.tar.xz'):
            sha = line.split()[0].lower()
            os.makedirs(os.path.dirname(cache), exist_ok=True)
            write(cache, sha)
            return sha
    raise RuntimeError('blender.org\'s checksum list has no linux-x64 archive for %s' % req['blender'])


def blender_archive(R):
    """The verified Blender archive on this PC, for a machine that cannot reach blender.org (seen: a community host, curl error 403;
    15 setups failed that way in the series, and 41 Vast instances because the function that did this had been deleted in a
    refactor and never restored). The request's blender_archive, else a copy kept under <work>/farm/blender/, else downloaded once.
    Always checked against the sha256 first."""
    req = R.req
    want = blender_sha(R)
    path = req.get('blender_archive') or os.path.join(R.P.work, 'farm', 'blender', 'blender-%s-linux-x64.tar.xz' % req['blender'])
    if not os.path.exists(path):
        import urllib.request
        major = '.'.join(req['blender'].split('.')[:2])
        url = 'https://download.blender.org/release/Blender%s/blender-%s-linux-x64.tar.xz' % (major, req['blender'])
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with urllib.request.urlopen(url, timeout=120) as r, open(path + '.part', 'wb') as f:
            shutil.copyfileobj(r, f)
        os.replace(path + '.part', path)
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    if h.hexdigest() != want:
        raise RuntimeError('the Blender archive %s does not match the checksum (%s...): it is not sent' % (os.path.basename(path), want[:12]))
    return path


def put_file(prov, m, local, name):
    prov.send(m, local, name)


def bootstrap(prov, m, local_or_bytes, name):
    """The first files of a machine, before agent.py is there to receive them."""
    data = local_or_bytes if isinstance(local_or_bytes, bytes) else open(local_or_bytes, 'rb').read().replace(b'\r\n', b'\n')
    if hasattr(prov, 'put_bytes'):
        prov.put_bytes(m, name, data)
        return
    r = prov.pod_root(m)
    prov.run_ok(m, ['sh', '-c', 'mkdir -p %s && cat > %s/%s' % (r, r, name)], data=data, timeout=180, tries=4)


def check_watchdog(R, m, verb='status'):
    prov, req = R.prov(m['provider']), R.req
    poll = max(1, min(20, req['silent'] // 10))
    script = prov.pod_root(m).rstrip('/') + '/watchdog.py'
    if verb == 'status' and not m.get('watchdog_status'):
        # The old loop writes the same pid and alive files.
        # Give it the new reader without stopping a working loop, even for an instant.
        bootstrap(prov, m, os.path.join(providers.POD, 'watchdog.py'), 'watchdog.py')
    answer = prov.run_ok(m, [prov.pod_python(m), script, verb, req['silent'], req['idle'], poll], timeout=90, tries=2)
    if 'FARM_WATCHDOG running %d %d' % (req['silent'], req['idle']) not in answer.splitlines():
        raise RuntimeError('the watchdog is not running: ' + answer.strip()[-200:])
    m['watchdog'] = True
    m['watchdog_status'] = True


def start_watchdog(R, m):
    prov = R.prov(m['provider'])
    req = R.req
    if not prov.prepare(m):
        raise RuntimeError('the machine could not be given a base system (curl, python3)')
    for local, name in prov.pod_files(m):
        bootstrap(prov, m, local, name)
    bootstrap(prov, m, json.dumps(prov.self_delete_conf(m)).encode(), 'self_delete.json')
    py, root = prov.pod_python(m), prov.pod_root(m).rstrip('/')
    # the dead-man switch first, and proved running before the machine gets any work
    chk = prov.run_ok(m, [py, root + '/watchdog.py', 'check'], timeout=60, tries=3)
    if 'FARM_WATCHDOG ok' not in chk:
        raise RuntimeError('this machine cannot delete itself when the controller goes silent: ' + chk.strip()[-200:])
    check_watchdog(R, m, 'start')
    R.log('machine', m['id'], 'watchdog running (silent %d s, idle %d s)' % (req['silent'], req['idle']))


def boot_machine(R, m, cancel):
    """Wait only in this machine's worker. Never defer a rental without a watchdog to the next tick."""
    prov = R.prov(m['provider'])
    deadline = m['start'] + R.req['boot_wait']
    misses = 0
    while not cancel.is_set() and not os.path.exists(os.path.join(R.rdir, 'STOP')):
        try:
            s = prov.status(m['id'])
            if s['state'] == 'gone':
                raise RuntimeError('machine gone during boot')
            if s.get('price'):
                m['price'] = s['price']
            if s['state'] == 'running':
                m['host'], m['port'] = s.get('host'), s.get('port')
                if prov.reachable(m):
                    if not m.get('watchdog'):
                        start_watchdog(R, m)
                    else:
                        check_watchdog(R, m)
                    break
            misses = 0
        except (ConnectionError, subprocess.TimeoutExpired) as e:
            misses += 1
            R.log('machine', m['id'], 'not reachable during boot:', str(e)[:120])
            if misses >= 4:
                raise RuntimeError('lost connection during boot') from e
        remaining = deadline - now()
        if remaining <= 0:
            raise RuntimeError('not reachable after %d s' % R.req['boot_wait'])
        cancel.wait(min(remaining, 0.1 if R.req.get('fake', {}).get('fast') else 5))
    else:
        raise RuntimeError('stop asked during boot')
    setup_machine(R, m)
    if not prov.trusted:
        check_watchdog(R, m)
        refcheck(R, m)


def setup_machine(R, m):
    prov, req = R.prov(m['provider']), R.req
    py, root = prov.pod_python(m), prov.pod_root(m).rstrip('/')
    setup = [py, root + '/setup.py', '--version', req['blender'], '--sha256', blender_sha(R), '--device', req['device'], '--min-driver', req['min_driver']]
    def run_setup():
        rc, out, err = prov.run(m, setup, timeout=1500)
        if prov.retry_rc is not None and rc == prov.retry_rc:  # the connection broke: setup is safe to run again (the series tried twice)
            R.log('machine', m['id'], 'setup lost its connection: once more')
            rc, out, err = prov.run(m, setup, timeout=1500)
        return rc, out, err
    rc, out, err = run_setup()
    if rc == 3 and 'FARM_NEED_BLENDER' in out:               # this host cannot reach blender.org: it gets the same verified file from this PC
        R.event('NOTE', 'machine %s cannot reach blender.org: it is sent the verified archive from this PC' % m['id'])
        with R.archive_lock:
            archive = blender_archive(R)
        prov.send(m, archive, 'blender.tar.xz')
        rc, out, err = run_setup()
    if rc != 0 or 'FARM_SETUP_OK' not in out:
        raise RuntimeError('setup failed (%d): %s' % (rc, redact(out + err)[-400:]))
    dev = [l.split()[1] for l in out.splitlines() if l.startswith('FARM_DEVICE ')]
    if not dev:
        raise RuntimeError('setup named no device: ' + out[-200:])
    m['device'] = dev[0]
    for l in out.splitlines():
        if l.startswith('FARM_NOTE'):
            R.event('NOTE', 'machine %s: %s' % (m['id'], l[len('FARM_NOTE '):]))
        if l.startswith('FARM_GPU'):
            m['gpu_line'] = l[9:]
    m['up'] = True
    # a task the books do not know (a pass that started one and died before it wrote the books) must not trace beside the next one
    prov.agent(m, 'reset', timeout=60, tries=2)
    R.log('machine', m['id'], 'ready on', m['device'], m.get('gpu_line', ''))


def ensure_job(R, m):
    prov, job = R.prov(m['provider']), R.job
    if prov.agent(m, 'ensure', job.key, timeout=60).strip() == 'HAVE':
        return
    path = os.path.join(R.rdir, 'pack', job.key + '.tar.xz')
    with R.pack_lock:
        job.pack(path, R.log)
    keep = job.key
    prov.agent(m, 'gc', '--keep', keep, timeout=300)
    try:
        prov.agent(m, 'unpack', job.key, stdin_path=path, timeout=1800, tries=2)
    except RuntimeError as e:
        if 'corrupt' in str(e) or 'Unexpected EOF' in str(e) or 'EOFError' in str(e):
            R.log('the pack of', job.key, 'is damaged: packing again')
            with R.pack_lock:
                os.remove(path)
                job.pack(path, R.log)
            prov.agent(m, 'unpack', job.key, stdin_path=path, timeout=1800, tries=2)
        else:
            raise


def start_task(R, m, t, slot='task'):
    """Gives a machine a range. The intent goes into the books BEFORE the machine is told: a pass that was killed between the two used
    to leave a running task the books did not know, and the next pass started the same range a second time beside it. A pass that
    finds an intent asks the machine first (resume_task). slot 'next': the range a machine gets while its last one travels home."""
    t['intent'] = now()
    m[slot] = t
    if slot == 'task':
        m['state'] = 'working'
        m['idle_since'] = None
    R.save()
    launch(R, m, t)


def launch(R, m, t):
    prov = R.prov(m['provider'])
    ensure_job(R, m)
    q = R.state['quality']
    # --tier: the name cycles/render.py writes into the stamp it makes on the machine; --passes: what a variant needs, beside every frame
    prov.agent(m, 'start', '--key', R.job.key, '--shot', t['shot'], '--k0', t['k0'], '--k1', t['k1'], '--tid', t['id'], '--samples', q['samples'], '--noise', q['noise'],
               '--scale', q['scale'], '--device', m['device'], '--tier', q['tier'], *(['--passes'] if R.job.passes else []), timeout=120, tries=2)
    t.pop('intent', None)
    t['t0'] = now()
    t['count'], t['count_at'] = 0, now()


def resume_task(R, m, t):
    """A task the books hold only as an intent: the pass that wrote it ended before it could say whether the machine was told. The
    machine says which: a task it does not know is started now, under the same id; one it knows is taken up, never started again
    (agent.py start does not start an id that is running either)."""
    out = R.prov(m['provider']).agent(m, 'poll', t['id'], timeout=60, tries=3).strip()
    if out.startswith('NONE'):
        R.log('machine', m['id'], 'never got', t['id'], '(the pass that chose it ended first): it is started now')
        launch(R, m, t)
        return
    R.event('NOTE', 'task %s on %s was started by a pass that ended before it wrote the books: it is taken up, not started a second time' % (t['id'], m['id']))
    t['t0'] = t.pop('intent', None) or now()
    t['count'], t['count_at'] = 0, now()


def room(R):
    """The series' free-disk guard (227 BLOCK events, once 3 hours dead on it): under min_free_gb free where the frames go or where the
    books are, no new range is claimed (what is in flight still comes home). Says so once."""
    low = []
    for label, d in (('the plates', R.job.dest), ('the books', R.rdir)):
        while d and not os.path.isdir(d) and os.path.dirname(d) != d:
            d = os.path.dirname(d)
        try:
            if shutil.disk_usage(d).free < R.req['min_free_gb'] * 1e9:
                low.append(label)
        except OSError:
            pass
    if low:
        R.event('BLOCK', 'disk short for %s (under %s GB free): no new range is claimed until there is room; nothing is deleted' % (' and '.join(low), R.req['min_free_gb']))
    return not low


def new_task(R, m, n_frames):
    if not room(R):
        return None
    t = R.claim(n_frames)
    if not t:
        return None
    t['id'] = '%s-%05d-%d' % (t['shot'], t['k0'], int(now()) % 100000)
    return t


def limit_for(R, m):
    tested = m.get('tested')
    secs, measured = rate(R, m)
    lim = R.req['chunk'] if (tested or measured) else R.req['test_frames']
    cap = int(max(0, R.headroom()) / (max(R.maxsecs(), secs) * m['price'] / 3600.0 + 0.0006 * m.get('bw_up', 0))) if m['price'] > 0 else lim
    return max(0, min(lim, cap))


def rate(R, m):
    """(seconds a frame, measured?) for the kind of this machine at this quality."""
    sp = R.speeds().get(speed_key(m['provider'], m['kind'], R.state['quality']))
    if sp and sp['frames'] >= R.req['measure_min']:
        return sp['seconds'] / sp['frames'], True
    return providers.prior_secs(m['gpu'], R.state['quality']) or 3.0, False


def speed_key(provider, kind, q):
    return '%s|%s|%d|%d' % (provider, providers.norm(kind), q['samples'], q['scale'])


def verdict(R, shot, rows, done, pj=None):
    """Marks each row ok (r['why'] None) or with the reason it does not count. pj: the machine's passes.json of the shot."""
    q = R.state['quality']
    W, H = 1920 * q['scale'] // 100, 1080 * q['scale'] // 100
    settings_ok = done is not None and done.get('samples') == q['samples'] and done.get('scale') == q['scale'] and abs(float(done.get('noise', -1)) - q['noise']) < 1e-9
    allow_black = shot in R.req['allow_black'] or json.load(open(os.path.join(R.job.cy, 'shots', shot + '.json'))).get('black_ok')
    for k in sorted(rows):
        r = rows[k]
        why = None
        if r.get('missing'):
            why = 'not in the transfer'
        elif r['sha_local'] != r['sha']:
            why = 'sha256 differs after the transfer'
        elif r['hash'] != R.job.shots[shot][k]:
            why = 'rendered from another export'
        elif tiers.numbers(r.get('q')) is None:
            why = 'missing or unreadable quality stamp'
        elif not settings_ok or not tiers.same(r['q'], q):
            why = 'traced at other settings than the request'
        elif r['head'] is None or r['head'][:2] != (W, H) or (r['w'], r['h']) != (W, H):
            why = 'not a %dx%d OpenEXR' % (W, H)
        elif r['bytes'] < 5000:
            why = 'too small'
        elif not r['whole']:
            why = 'truncated file'
        elif r['bad']:
            why = 'non-finite pixels'
        elif r['max'] < 1e-4 and not allow_black:
            why = 'black'
        elif r['mean'] > 4 or r['min'] > 1:
            why = 'white'
        else:
            a, b = rows.get(k - 1), rows.get(k + 1)
            if a and b and not a.get('missing') and not b.get('missing'):
                nb = (a['mean'] + b['mean']) / 2
                if abs(a['mean'] - b['mean']) < .2 * max(nb, .002) and abs(r['mean'] - nb) > .5 * max(nb, .004):
                    why = 'jump against both neighbours'
        if why in ('black', 'white', 'jump against both neighbours', 'non-finite pixels'):          # a second render that measures the same says the picture is like that
            key = '%s:%d' % (shot, k)
            first = R.state['seen'].get(key)
            if first is not None and abs(first - r['mean']) <= .03 * max(first, 1e-6) and why != 'non-finite pixels':
                why = None
                r['confirmed'] = True
            else:
                R.state['seen'][key] = r['mean']
        if why is None and getattr(R.job, 'passes', False):          # the passes are checked like the plate: there, the same bytes, whole, and on record
            if r.get('p_missing', True):
                why = 'passes not in the transfer'
            elif not r.get('p_sha') or r.get('p_sha_local') != r['p_sha']:
                why = 'passes sha256 differs after the transfer'
            elif r.get('p_bytes', 0) < 5000:
                why = 'passes file too small'
            elif not r.get('p_whole'):
                why = 'passes file truncated or not a %dx%d OpenEXR' % (W, H)
            elif not isinstance(pj, dict) or ((pj.get('frames') or {}).get(str(k)) or {}).get('hash') != R.job.shots[shot][k]:
                why = 'passes.json does not hold the frame'
        r['why'] = why


def stamp_of(R, m, row=None):
    """What the farm writes as f_<k>.q. The stamp cycles/render.py wrote on the machine (tier, samples, noise, scale, device, Blender,
    time; the same shape as a local trace's, read by the same readers) with the request's own quality, completed with what only the
    controller knows: what was rented (gpu), what the machine reported of itself (machine: name, driver, memory), the provider and
    the request."""
    base = row.get('q') if row and isinstance(row.get('q'), dict) else {}
    more = dict(device=m.get('device') or base.get('device'), gpu=m.get('gpu'), machine=m.get('gpu_line'), provider=m.get('provider'), blender=base.get('blender') or R.req['blender'],
                request=R.req['id'], at=iso())
    if base.get('at'):
        more['traced_at'] = base['at']
    if getattr(R.job, 'passes', False):
        more['passes'] = True
    return tiers.stamp(R.state['quality'], **more)


def install(R, m, shot, k, src, row=None, finish=True):
    """Puts a verified frame in place: its passes (when the request traces with them), the picture, then its quality stamp, then
    (last) the stamp the page and the planners read. finish=False leaves that last stamp to the caller ('staged'): with passes it
    is written only after the shot's passes.json holds the frame."""
    job = R.job
    if job.valid(shot, k):
        return 'kept'                                         # somebody got there first, at the same quality: that frame stays
    d = os.path.join(job.dest, shot)
    os.makedirs(d, exist_ok=True)
    e = os.path.join(d, 'f_%05d.exr' % k)
    pex = e[:-4] + PASSES_EXT
    try:
        if os.path.exists(e[:-4] + '.h'):
            os.remove(e[:-4] + '.h')                           # the old frame stops counting before it is replaced
        if os.path.exists(e[:-4] + '.inputs'):
            os.remove(e[:-4] + '.inputs')                      # and its record of scans and lights goes with it
        if getattr(job, 'passes', False):
            shutil.copyfile(src[:-4] + PASSES_EXT, pex + '.tmp')
            os.replace(pex + '.tmp', pex)
        elif os.path.exists(pex):
            os.remove(pex)                                     # the passes of the picture that is replaced are not this picture's
        shutil.copyfile(src, e + '.tmp')
        os.replace(e + '.tmp', e)
        write(e[:-4] + '.q', json.dumps(stamp_of(R, m, row)))
        if job.inputs[shot][k] is not None:
            write(e[:-4] + '.inputs', job.inputs[shot][k])
        if not finish:
            return 'staged'
        write(e[:-4] + '.h', job.shots[shot][k])               # the stamp is written last: a crash before this leaves a frame that is traced again
        return 'new'
    except OSError:
        return 'busy'


def merge_passes(R, shot, pj, ks):
    """<dest>/<shot>/passes.json: what the plates were traced with (render.py's own record) and, per frame, its hash and the signature
    of its slots. The machine's record, with the lines of the frames just verified laid over the lines already here. The rule of
    render.py itself: lines traced from another set or under other lights or tints are dropped (their frames then count as
    missing for a request with passes, and are traced again)."""
    job = R.job
    f = os.path.join(job.dest, shot, 'passes.json')
    try:
        old = json.load(open(f, encoding='utf-8-sig'))
        old = old if isinstance(old, dict) else {}
    except (OSError, ValueError):
        old = {}
    same = bool(old) and all(old.get(x) == pj.get(x) for x in ('set', 'lights', 'families'))
    frames = dict(old.get('frames') or {}) if same else {}
    if old.get('frames') and not same:
        R.event('NOTE', 'the passes already in %s were traced from another set or under other lights: their record is replaced, and those frames are traced again when asked with passes' % os.path.join(job.dest, shot))
    for k in ks:
        frames[str(k)] = pj['frames'][str(k)]
    new = dict({k: v for k, v in pj.items() if k != 'frames'}, frames=frames)
    write(f, json.dumps(new, indent=1))
    job._pj[shot] = new


def fetch(R, m, t):
    """Brings a finished task home, checks every frame, installs the good ones. Returns (good, refused)."""
    prov, job = R.prov(m['provider']), R.job
    tid, shot = t['id'], t['shot']
    stage = os.path.join(R.rdir, 'stage', tid)
    shutil.rmtree(stage, ignore_errors=True)
    os.makedirs(stage)
    rows = {}
    q = R.state['quality']
    size = (1920 * q['scale'] // 100, 1080 * q['scale'] // 100)
    for line in prov.agent(m, 'stats', tid, timeout=120).splitlines():
        c = line.split('\t')
        if len(c) >= 10:
            rows[int(c[0])] = dict(hash=c[1], sha=c[2], bytes=int(c[3]), w=int(c[4]), h=int(c[5]), mean=float(c[6]), max=float(c[7]), min=float(c[8]), bad=int(c[9]), missing=True)
            if len(c) >= 12 and c[10]:                             # with passes: the sha256 and the size of the frame's passes file, as the machine measured them
                rows[int(c[0])].update(p_sha=c[10], p_bytes=int(c[11] or 0), p_missing=True)
    pj = None
    for attempt in range(3):                                       # three attempts a fetch; what is still missing then is one refusal of the frame
        p = prov.popen(m, prov.agent_argv(m, 'tar', tid, '--key', job.key, *(['--passes'] if job.passes else [])))
        try:
            with tarfile.open(fileobj=p.stdout, mode='r|') as tf:
                for mem in tf:
                    if not mem.isfile():
                        continue
                    base = os.path.basename(mem.name)
                    raw = tf.extractfile(mem).read()
                    if base == 'passes.json':
                        try:
                            pj = json.loads(raw.decode('utf-8-sig'))
                        except ValueError:
                            pj = None
                        continue
                    mt = re.fullmatch(r'f_(\d{5})(\.exr|\.q|\.passes\.exr)', base)
                    if not mt or int(mt.group(1)) not in rows:
                        continue
                    k, ext = int(mt.group(1)), mt.group(2)
                    if ext == '.exr':
                        open(os.path.join(stage, 'f_%05d.exr' % k), 'wb').write(raw)
                        head = exr_head(raw)
                        rows[k].update(missing=False, sha_local=hashlib.sha256(raw).hexdigest(), head=head, whole=bool(head) and exr_whole(raw, head))
                    elif ext == '.q':                              # the stamp render.py wrote on the machine: checked in verdict(), completed in install()
                        try:
                            rows[k]['q'] = json.loads(raw.decode('utf-8-sig'))
                        except ValueError:
                            rows[k]['q'] = {}
                    else:
                        open(os.path.join(stage, 'f_%05d%s' % (k, PASSES_EXT)), 'wb').write(raw)
                        rows[k].update(p_missing=False, p_sha_local=hashlib.sha256(raw).hexdigest(), p_whole=exr_whole_any(raw, size))
        except Exception as e:
            R.log(m['id'], 'transfer broke:', repr(e)[:120])
        p.stdout.close()
        p.wait()
        if not any(r['missing'] or tiers.numbers(r.get('q')) is None or (job.passes and r.get('p_missing', True)) for r in rows.values()):
            break
        R.sleep(0 if R.req.get('fake') else 5)
    for k in range(t['k0'], t['k1'] + 1):
        rows.setdefault(k, dict(missing=True))
    verdict(R, shot, rows, t.get('done'), pj)
    good = bad = 0
    st = R.state
    staged = []
    for k, r in rows.items():
        if r['why'] is None:
            how = install(R, m, shot, k, os.path.join(stage, 'f_%05d.exr' % k), r, finish=not job.passes)
            good += 1
            if how in ('new', 'kept'):
                job.have[shot].add(k)
            if how == 'new':
                st['frames_cloud'] += 1
            elif how == 'staged':
                staged.append(k)
        else:
            bad += 1
            st['refused'][r['why']] = st['refused'].get(r['why'], 0) + 1
            key = '%s:%d' % (shot, k)
            # every refusal counts, a transfer's too: it was tried three times in this fetch, and a frame whose transfer never works
            # would otherwise be traced and fetched for ever
            n = st['tries'][key] = st['tries'].get(key, 0) + 1
            with open(os.path.join(R.rdir, 'suspects.tsv'), 'a') as f:
                f.write('%s\t%s\t%s\t%d\t%s\t%s\ttry %d\t%s\n' % (iso(), R.req['ep'], shot, k, r['why'], r.get('mean'), n, m['id']))
            if n >= TRIES:
                st['left'][key] = r['why']
    if staged:                                                     # with passes: the shot's passes.json first, then each frame's stamp; a frame counts only with its line there
        try:
            merge_passes(R, shot, pj, staged)
            for k in staged:
                write(os.path.join(job.dest, shot, 'f_%05d.h' % k), job.shots[shot][k])
                job.have[shot].add(k)
                st['frames_cloud'] += 1
        except OSError as e:
            R.log(m['id'], 'the passes of', shot, 'could not be put on record (%s): %d frames stay without their stamp and are traced again' % (repr(e)[:100], len(staged)))
    shutil.rmtree(stage, ignore_errors=True)
    try:
        prov.agent(m, 'clean', tid, '--key', job.key, timeout=60, tries=1)
    except Exception:
        pass
    return good, bad


def close_machine(R, m, why, delete=True):
    """Deletes a machine and, only when the provider confirms it is gone, ends its record. Its range goes back to the queue."""
    ok = True
    if delete and not m.get('end'):
        try:
            ok = R.prov(m['provider']).delete(m['id'])
        except Exception as e:
            R.log('delete of', m['id'], 'raised', repr(e)[:120])
            ok = False
    if ok and not m.get('end'):
        m['end'] = now()
        m['why'] = why
    m['task'] = m['next'] = None                               # whatever it held is queued again: busy comes from tasks only
    R.log('machine', m['id'], 'deleted' if ok else 'NOT deleted', why)
    if not ok:
        # it was to go for a reason (stalled, slow, dear, an error): it must not come back as "ready" and be given work. Every later
        # pass tries the delete again (step: state closing)
        m['state'] = 'closing'
        m['why'] = why
        R.event('BLOCK', 'machine %s could not be confirmed deleted: it keeps its money reserve until a later tick or `stop` confirms it' % m['id'])
    return ok


def after_task(R, m, t, done):
    """A task is done: the next range is started first (the GPU never waits for a transfer), then this one comes home."""
    st = R.state
    t['done'] = done
    n = t['k1'] - t['k0'] + 1
    nxt = m.get('next')
    try:
        if nxt:                                                # a pass that ended while this range travelled home had chosen the next one: that one, not another
            if nxt.get('intent'):
                resume_task(R, m, nxt)
        elif st['phase'] == 'running':
            nxt = new_task(R, m, limit_for(R, m))
            if nxt:
                start_task(R, m, nxt, slot='next')
    except Exception as e:
        R.log('machine', m['id'], 'could not start the next range:', repr(e)[:160])
        if nxt:
            try:
                R.prov(m['provider']).agent(m, 'kill', nxt['id'], timeout=30, tries=1)      # the answer may be what was lost: nothing is left running under an id the books drop
            except Exception:
                pass
        nxt = m['next'] = None
    good, bad = fetch(R, m, t)
    m['task'], m['next'] = nxt, None
    wall = float(done.get('wall') or (now() - (t.get('t0') or now())))
    m['frames'] = m.get('frames', 0) + good
    m['tested'] = True
    st['bad_streak'] = 0
    m['denoise_device'] = done.get('denoise_device')
    if not m['denoise_device'] and done.get('rendered', 0) > 0:
        # The CPU denoise check reads a line of Cycles' log ("Denoising on: <device> ["). A Blender that does not write it (another
        # build, another log level) would pass unseen: its frames are in place, and the books say that this one check did not run.
        # Counted for every such task (state.json "unverified", the status line, DONE.json), said once.
        u = st.setdefault('unverified', {}).setdefault('denoise_device', dict(tasks=0, frames=0, machines=[], first=iso()))
        if not u['tasks']:
            R.event('NOTE', 'UNVERIFIED: the Cycles log of a task on %s did not name the device it denoised on, so the check for a CPU denoise could not run for its frames. Said once; the books count every such task (unverified)' % m['id'])
            st['alerts'].append('unverified: the denoise device of some frames is not known (a CPU denoise would not have been seen)')
        u['tasks'] += 1
        u['frames'] += int(done.get('rendered', 0))
        if m['id'] not in u['machines'] and len(u['machines']) < 20:
            u['machines'].append(m['id'])
    if done.get('rendered', 0) >= n * .9 and good:
        sp = R.speeds()
        key = speed_key(m['provider'], m['kind'], st['quality'])
        e = sp.setdefault(key, dict(frames=0, seconds=0.0))
        e['frames'] += good
        e['seconds'] += wall
        e['price'] = m['price']
        os.makedirs(os.path.dirname(R.speeds_file()), exist_ok=True)
        write(R.speeds_file(), json.dumps(sp, indent=1))
        if not st['first'] and e['frames'] >= R.req['measure_min']:
            st['first'] = iso()
            R.event('FIRST_BATCH', m['kind'], '%.2f s a frame, US$%.3f per 1,000 frames' % (e['seconds'] / e['frames'], m['price'] * e['seconds'] / e['frames'] / 3.6))
    R.log(m['id'], t['id'], '%d:%d' % (t['k0'], t['k1']), '%d ok, %d refused, render %.2f s a frame, wall %.2f' % (good, bad, float(done.get('mean') or 0), wall / max(1, n)))
    # a host that is too slow for what the request can afford goes (measured: on the first range at least measure_min frames)
    secs, measured = rate(R, m)
    if done.get('rendered', 0) >= min(R.req['measure_min'], n) and wall / max(1, done['rendered']) > R.maxsecs() and not m.get('trusted_slow'):
        R.log('machine', m['id'], 'is too slow (%.1f s a frame, limit %.1f): it goes' % (wall / done['rendered'], R.maxsecs()))
        m['ban'] = 'slow'
        m['stop'] = True
    # ... or too dear: once its kind is measured, a machine whose frames cost more than the request allows does not get another range
    # (the cap would otherwise only stop the NEXT rental, and one dear machine could work through the whole request)
    cap = allowance(R.headroom() + m['price'] * (1800 + R.req['chunk'] * R.maxsecs()) / 3600.0, max(1, R.frames_left()), st['cap_per_frame'])
    per = est_per_frame(dict(price=m['price'], extra_cost_per_frame=0.0006 * max(m.get('bw_up', 0), m.get('bw_down', 0))), secs)
    if measured and per > cap and not m.get('stop'):
        R.event('NOTE', 'machine %s (%s) costs US$%.3f per 1,000 frames, measured; the request allows US$%.3f: it goes' % (m['id'], m['kind'], per * 1000, cap * 1000))
        m['ban'] = 'dear'
        m['stop'] = True


def host_key(m):
    """What a host is banned by: the provider's own id of the physical machine, which is what its offers carry (choose() looks an
    offer's "machine" up in the bans). The address a rented machine answers on names no offer, so a ban by it never held."""
    return m.get('machine') or m.get('host') or m['id']


def step(R, m):
    """One machine, one step. Raises on trouble; the caller counts the failure."""
    st = R.state
    prov = R.prov(m['provider'])
    if m['state'] != 'booting' and prov.status(m['id'])['state'] == 'gone':
        R.event('LOST', 'machine %s is gone (%s): its range goes back to the queue' % (m['id'], m.get('why') or 'it vanished'))
        m['end'] = now()
        m['why'] = 'gone'
        m['task'] = None
        return
    if m['state'] == 'closing':
        close_machine(R, m, m.get('why') or 'closing')
        return
    check_watchdog(R, m)
    if m['state'] == 'booting':
        m['state'] = 'ready'
        m['idle_since'] = now()
    if m['state'] == 'ready':
        if st['phase'] != 'running':
            return
        t = new_task(R, m, limit_for(R, m))
        if t:
            start_task(R, m, t)
            R.log('machine', m['id'], 'starts', t['id'], '%d:%d' % (t['k0'], t['k1']))
        else:
            m['idle_since'] = m.get('idle_since') or now()
        return
    if m['state'] == 'working':
        if not m.get('task') and m.get('next'):                 # the range it was on is gone from the books; the one chosen after it is its range now
            m['task'], m['next'] = m['next'], None
        t = m['task']
        if not t:
            m['state'] = 'ready'
            return
        if t.get('intent'):                                    # the pass that chose this range ended before it wrote that the machine was told
            resume_task(R, m, t)
        out = prov.agent(m, 'poll', t['id'], timeout=60, tries=3).strip()
        word, _, rest = out.partition(' ')
        if word == 'DONE':
            try:
                done = json.loads(rest)
            except ValueError:
                done = None
            if not isinstance(done, dict):
                # an answer cut short on its way here (the report itself is whole on the machine: agent.py says DONE only with one that
                # reads): asked again at the next pass. It used to be a Python error that deleted the machine and lost its range
                t['bad_done'] = t.get('bad_done', 0) + 1
                R.log('machine', m['id'], 'said DONE for', t['id'], 'with a report that cannot be read (%d characters): asked again at the next pass' % len(rest))
                if t['bad_done'] >= 3:
                    raise RuntimeError('the report of task %s could not be read three times' % t['id'])
                return
            after_task(R, m, t, done)
            if m.get('stop'):
                if m.get('task'):                               # the range it was given before it was judged goes back to the queue
                    try:
                        prov.agent(m, 'kill', m['task']['id'], timeout=30, tries=1)
                    except Exception:
                        pass
                close_machine(R, m, {'slow': 'slow host', 'dear': 'too dear'}.get(m.get('ban'), 'done'))
            elif not m.get('task'):
                m['state'] = 'ready'
                m['idle_since'] = now()
            return
        if word in ('FAIL', 'DEAD', 'NONE'):                    # NONE: the machine does not know the task (its folder was wiped)
            try:
                prov.agent(m, 'kill', t['id'], timeout=30, tries=1)
            except Exception:
                pass
            m['task'] = None
            if 'denoiser ran on the CPU' in rest:
                R.event('BLOCK', 'machine %s: the denoiser ran on the CPU (a frame would take 5.6 s instead of 0.13 s). The task failed; the machine is deleted and not used again' % m['id'])
                st['alerts'].append('denoiser on the CPU on ' + m['id'])
                st['banned'][host_key(m)] = 'denoiser on the CPU'
                close_machine(R, m, 'denoiser on the CPU')
                return
            m['fails'] = m.get('fails', 0) + 1
            R.log('machine', m['id'], 'task failed:', rest[-300:])
            if m['fails'] >= 2:
                raise RuntimeError('two tasks failed in a row: ' + rest[-200:])
            if not m.get('next'):
                m['state'] = 'ready'
            return
        n = int(rest) if rest.isdigit() else 0
        if n != t.get('count'):
            t['count'], t['count_at'] = n, now()
        elif now() - t['count_at'] > R.req['stall']:
            try:
                prov.agent(m, 'kill', t['id'], timeout=30, tries=1)
            except Exception:
                pass
            R.event('STALL', 'task %s on %s made no frame in %d s: the machine is deleted and the range goes back to the queue' % (t['id'], m['id'], R.req['stall']))
            m['task'] = None
            close_machine(R, m, 'stalled')
        return


def refcheck(R, m):
    """A host that is not the controller's own proves itself: one frame this PC already holds (verified, same quality) is traced there
    and compared here. Under 55 dB the machine goes (a secure Runpod 4090 against a 2080 Ti measured 72 dB). Nothing to compare with
    yet: no check, and the books say so."""
    job, prov = R.job, R.prov(m['provider'])
    pick = None
    for s in sorted(job.want):
        if job.have[s]:
            pick = (s, min(job.have[s]))
            break
    if not pick:
        R.log('machine', m['id'], 'reference frame: nothing to compare with yet')
        return None
    s, k = pick
    ensure_job(R, m)
    q = R.state['quality']
    tid = 'ref-%s-%d' % (s, k)
    prov.agent(m, 'start', '--key', job.key, '--outkey', 'ref', '--shot', s, '--k0', k, '--k1', k, '--tid', tid, '--samples', q['samples'], '--noise', q['noise'], '--scale', q['scale'], '--device', m['device'])
    t0 = now()
    while True:
        out = prov.agent(m, 'poll', tid, timeout=60).strip()
        if out.startswith('DONE'):
            break
        if out.startswith(('FAIL', 'DEAD')) or now() - t0 > 600:
            raise RuntimeError('reference frame failed: ' + out[-200:])
        R.sleep(2)
    done = json.loads(out[5:])
    sub = s if q['scale'] == 100 else '%s_%d' % (s, q['scale'])
    p = prov.popen(m, prov.agent_argv(m, 'tar', tid, '--key', 'ref'))
    d = os.path.join(R.rdir, 'ref')
    os.makedirs(d, exist_ok=True)
    mine = os.path.join(d, m['id'] + '.exr')
    with tarfile.open(fileobj=p.stdout, mode='r|') as tf:
        for mem in tf:
            if mem.isfile():
                open(mine, 'wb').write(tf.extractfile(mem).read())
    p.stdout.close()
    p.wait()
    prov.agent(m, 'clean', tid, '--key', 'ref', tries=1)
    if not os.path.exists(mine):
        raise RuntimeError('reference frame did not come back')
    psnr = R.compare(os.path.join(job.dest, s, 'f_%05d.exr' % k), mine)
    os.remove(mine)
    R.log('machine', m['id'], 'reference frame against this PC: %.1f dB' % psnr)
    if not is_num(psnr) or psnr < 55:
        m['reference_failure'] = 'reference frame %.1f dB' % psnr
        raise RuntimeError('host fails the reference frame (%.1f dB, 55 wanted)' % psnr)
    return psnr


def kind_busy(R):
    return {m['kind'] for m in R.live()}


def choose(R):
    """The next machine to rent, or None, with the reason when there is none."""
    st = R.state
    offers = []
    for name in R.req['providers']:
        try:
            offers += R.prov(name).offers()
        except Exception as e:
            R.log('offers of', name, 'failed:', repr(e)[:160])
    sp = R.speeds()

    def secs_of(o):
        e = sp.get(speed_key(o['provider'], o['kind'], st['quality']))
        if e and e['frames'] >= R.req['measure_min']:
            return e['seconds'] / e['frames']
        return providers.prior_secs(o['gpu'], st['quality'])

    def measured_of(o):
        e = sp.get(speed_key(o['provider'], o['kind'], st['quality']))
        return bool(e and e['frames'] >= R.req['measure_min'])

    def banned(o):
        return o.get('machine') in st['banned'] or st['banned'].get(o['kind'] + '#nostock', 0) > now() - 150
    head = R.headroom()
    cap = allowance(head, R.frames_left(), st['cap_per_frame'])
    got = pick_offer(offers, secs_of, cap, head, taken_kinds=kind_busy(R), measured_of=measured_of, banned=banned, maxsecs=R.maxsecs(), setup_reserve=0.45 * 0.0)
    # in_stock: offers a provider would rent right now (in stock, not just refused for stock). When there are some and none is
    # taken, it is the request's own rules that say no (the cap, the ceiling, a banned host), and they say so at every pass
    in_stock = sum(1 for o in offers if o.get('stock', True) and not st['banned'].get(o['kind'] + '#nostock', 0) > now() - 150)
    return got, cap, head, len(offers), in_stock


def rent_one(R, offer, per, secs, submit, create=None):
    """The whole of one rental under the money rules: admitted against the ceiling and the reserve, written to the books BEFORE the
    call (a crash then still leaves a record to reconcile), and the answer, even a lost one, accounted for."""
    st = R.state
    prov = R.prov(offer['provider'])
    label = label_prefix(R.req) + uuid.uuid4().hex[:10]
    if st['ceiling'] <= R.spent() or R.headroom() <= offer['price']:
        return None, 'the ceiling leaves no room for a machine at US$%.3f an hour' % offer['price']
    spec = dict(request=R.req['id'])
    st['pending'][label] = dict(provider=offer['provider'], kind=offer['kind'], price=offer['price'], start=now(), id=None)
    try:
        R.save()
    except (Exception, KeyboardInterrupt):
        del st['pending'][label]
        raise
    try:
        info = create(prov, offer, label, spec) if create else prov.rent(offer, label, spec)
        if not info or not info.get('id'):
            raise Unknown('no machine id in the answer')
    except Refused as e:
        st['pending'].pop(label, None)
        st['banned'][offer['kind'] + '#nostock'] = now()
        R.log('rent refused:', str(e)[:200])
        R.save()
        return None, 'refused: %s' % str(e)[:120]
    except (Exception, KeyboardInterrupt) as e:
        st['pending'][label]['lost'] = redact(str(e))[:200]
        R.event('BLOCK', 'unconfirmed rental %s: the provider may be billing for this machine' % label)
        R.save()
        return None, 'unconfirmed rental'
    mid = info['id']
    m = dict(id=mid, provider=offer['provider'], kind=offer['kind'], gpu=offer['gpu'], price=offer['price'], dc=info.get('dc', ''), label=label,
             start=st['pending'][label]['start'], end=None, state='booting', frames=0, task=None, fails=0, bw_up=info.get('bw_up', offer.get('bw_up', 0)), bw_down=info.get('bw_down', offer.get('bw_down', 0)),
             iid=info.get('iid'), machine=info.get('machine') or offer.get('machine'))
    st['machines'][mid] = m
    st['pending'].pop(label)
    st['rented'] += 1
    try:
        m['price'] = float(info.get('price') or offer['price'])
        R.log('renting', offer['kind'], mid, 'US$%.3f/h' % m['price'], 'about US$%.3f per 1,000 frames' % (per * 1000))
        R.save()
        if not 0 < m['price'] < math.inf:
            raise RuntimeError('no usable price')
        submit(m)
    except (Exception, KeyboardInterrupt) as e:
        why = 'could not protect rental %s: %s' % (mid, redact(str(e))[:160])
        st['bad_streak'] = st.get('bad_streak', 0) + 1
        if not close_machine(R, m, why):
            why += '. NOT confirmed deleted, billing may continue'
        R.save()
        return None, why
    return m, None


def advance(R, m, errors, boot=None):
    """Only the controller assigns ranges, collects frames and writes the books."""
    st = R.state
    try:
        if boot:
            boot.result()
        step(R, m)
        m['fails_conn'] = 0
    except (ConnectionError, subprocess.TimeoutExpired) as e:
        m['fails_conn'] = m.get('fails_conn', 0) + 1
        R.log('machine', m['id'], 'not reachable:', str(e)[:120])
        if m['fails_conn'] >= 4 or (boot and not m.get('watchdog')):
            close_machine(R, m, 'lost: ' + str(e)[:80])
    except Exception as e:
        R.log('machine', m['id'], 'ends on an error:', repr(e)[:400])
        errors.append('%s: %s' % (m['id'], str(e)[:150]))
        m['fails'] = m.get('fails', 0) + 1
        if not m.get('frames'):
            st['bad_streak'] = st.get('bad_streak', 0) + 1
        close_machine(R, m, 'error: ' + ' | '.join(l for l in str(e).splitlines() if l.strip())[-300:])


def rent_batch(R, count, errors, recovering=()):
    """Book one at a time against the reserve. Boot independently, feed in order of readiness,
    and keep passing over the fleet until every new machine is protected or deleted."""
    st = R.state
    rented, why, for_good = 0, None, False
    cancel = Event()
    waiting = {}
    interval = min(30, R.req['silent'] / 3, R.req['idle'] / 3)
    due = now() + interval

    def submit(m):
        copy = dict(m)
        waiting[pool.submit(boot_machine, R, copy, cancel)] = (m, copy)

    def create(prov, offer, label, spec):
        # Only one create in flight. A slow reply must not suspend the other machines' heartbeats.
        answer = pool.submit(prov.rent, offer, label, spec)
        while not answer.done():
            service(max(0, due - now()), answer)
        return answer.result()

    def service(timeout, creating=None):
        nonlocal due
        done, _ = wait([*waiting, creating] if creating else waiting, timeout=timeout, return_when=FIRST_COMPLETED)
        if creating in done:
            return
        spent = R.spent()
        if os.path.exists(os.path.join(R.rdir, 'STOP')):
            raise RuntimeError('stop asked during boot')
        if not math.isfinite(spent) or spent >= 0.975 * st['ceiling']:
            raise RuntimeError('ceiling reached during boot')
        for result in done:
            m, copy = waiting.pop(result)
            m.update(copy)
            if 'reference_failure' in m:
                st['banned'][host_key(m)] = m.pop('reference_failure')
            advance(R, m, errors, result)
            R.save()
            if not m.get('end') and m['state'] == 'closing':
                raise RuntimeError('could not confirm deletion of ' + m['id'])
        if (waiting or creating) and now() >= due:
            for m in R.live():
                if m['state'] in ('ready', 'working'):
                    advance(R, m, errors)
            R.save()
            due = now() + interval

    try:
        with ThreadPoolExecutor(max_workers=count + len(recovering)) as pool:
            try:
                for m in recovering:
                    submit(m)
                for _ in range(count):
                    if os.path.exists(os.path.join(R.rdir, 'STOP')):
                        raise RuntimeError('stop asked during boot')
                    if waiting:
                        service(0)
                    if st.get('bad_streak', 0) >= 4:
                        why = '4 machines in a row failed before making a frame: nothing more is rented until you look (events.log), then run `stop` or fix and start again'
                        R.event('BLOCK', why)
                        for_good = True
                        break
                    got, cap, head, n_offers, in_stock = choose(R)
                    if not got:
                        why = 'no offer fits: %d offers, cap US$%.4f a frame, headroom US$%.2f' % (n_offers, cap, head)
                        R.log('no machine to rent:', why)
                        for_good = in_stock > 0
                        break
                    m, why = rent_one(R, *got, submit, create)
                    if not m:
                        if st['pending'] or any(x['state'] == 'closing' and not x.get('watchdog') for x in R.live()):
                            raise RuntimeError(why)
                        for_good = why.startswith('the ceiling leaves no room')
                        break
                    rented += 1
                while waiting:
                    service(max(0, due - now()))
            finally:
                cancel.set()
    except (Exception, KeyboardInterrupt) as e:
        return rented, why, False, stop_unconfirmed(R, redact(str(e)) or 'boot interrupted')
    return rented, why, for_good, None


def still_listed(R, m):
    """A machine the books closed (it was seen gone, exited or stopped) that the provider still lists is still billed, at least for its
    disk: it is deleted for good. Returns True when it is gone or was never closed."""
    if not m.get('end'):
        return True
    try:
        ok = R.prov(m['provider']).delete(m['id'])
    except Exception as e:
        R.log('delete of', m['id'], 'raised', repr(e)[:120])
        ok = False
    R.event('NOTE' if ok else 'BLOCK', 'machine %s was closed in the books (%s) but the provider still listed it: %s' % (
        m['id'], m.get('why') or 'no reason kept', 'it is deleted now' if ok else 'its delete could NOT be confirmed'))
    return ok


def listed(R, name, uncertain):
    """Old requests shared a prefix. Only their exact recorded labels prove ownership."""
    try:
        rows = R.prov(name).list_ours(label_prefix(R.req))
    except Exception:
        return None
    if rows is None or R.req.get('rental_namespace'):
        return rows
    labels = {k for k, p in R.state['pending'].items() if p['provider'] == name}
    labels.update(m['label'] for m in R.state['machines'].values() if m['provider'] == name and m.get('label'))
    for row in rows:
        if row.get('label') not in labels:
            uncertain.append('%s: possible rental %s with a shared legacy prefix, check ownership' % (name, row['id']))
    return [r for r in rows if r.get('label') and r['label'] in labels]


def reconcile(R):
    """Pending rentals and machines nobody remembers. A provider list that cannot be trusted blocks renting (returns False)."""
    st = R.state
    ok = True
    for name in R.req['providers']:
        uncertain = []
        lst = listed(R, name, uncertain)
        for warning in uncertain:
            ok = False
            R.event('BLOCK', warning)
            if warning not in st['alerts']:
                st['alerts'].append(warning)
        if lst is None:
            ok = False
            R.log('the list of', name, 'cannot be read: nothing is rented this tick')
            continue
        known = set(st['machines'])
        for row in lst:
            label = row.get('label')
            if row['id'] in known:
                if not still_listed(R, st['machines'][row['id']]):
                    ok = False
                continue
            p = st['pending'].pop(label, None)
            R.event('NOTE', 'machine %s of this request was not in the books%s: it is deleted' % (row['id'], ' (a rental whose answer was lost)' if p else ''))
            m = dict(id=row['id'], provider=name, kind=(p or {}).get('kind', '?'), gpu=(p or {}).get('kind', '?'), price=float(row.get('price') or (p or {}).get('price') or 0.0001),
                     dc='', label=label, start=(p or {}).get('start', now()), end=None, state='closing', frames=0, task=None, fails=0, iid=row.get('iid'))
            st['machines'][row['id']] = m
            close_machine(R, m, 'orphan')
    if st['pending']:
        ok = False
    return ok


def stop_all(R, why, ack_absent=None):
    """Deletes every machine of this request, then asks each provider's own list whether any is left. Returns (deleted, left)."""
    st = R.state
    deleted, left = [], []
    for m in list(st['machines'].values()):
        if m.get('end'):
            continue
        if close_machine(R, m, why):
            deleted.append(m['id'])
        else:
            left.append(m['id'])
    for name in R.req['providers']:
        lst = listed(R, name, left)
        if lst is None:
            left.append('%s: the provider\'s list could not be read, so nothing is confirmed' % name)
            continue
        for row in lst:
            p = st['pending'].pop(row.get('label'), None) or {}
            m = st['machines'].setdefault(row['id'], dict(id=row['id'], provider=name, kind='?', gpu='?', price=float(row.get('price') or p.get('price') or 0.0001), dc='', label=row.get('label'), start=p.get('start', now()), end=None,
                                                          state='closing', frames=0, task=None, fails=0))
            if not m.get('end'):
                (deleted if close_machine(R, m, 'orphan at stop') else left).append(row['id'])
            elif row['id'] not in deleted:                       # closed in the books, still listed by the provider: still billed
                (deleted if still_listed(R, m) else left).append(row['id'])
        if ack_absent and st['pending'].get(ack_absent, {}).get('provider') == name:
            R.event('NOTE', 'operator checked the %s page and acknowledged pending rental %s absent' % (name, ack_absent))
            del st['pending'][ack_absent]
    left = [x for x in left if x not in deleted]                 # a delete that worked at the second try is deleted, not both
    # A create can still be in flight when the list first comes back empty.
    left.extend(st['pending'])
    st['cleanup_left'] = sorted(set(left))
    return sorted(set(deleted)), st['cleanup_left']


def write_manifests(R):
    """The page shows a plate only when its shot's manifest.json says it is there (cycles/manifest.py). The farm writes them itself
    when a request ends with its frames in the film's plates folder, so plates that came from the farm can be shown without another
    step: with --complete (which refuses a partial or changed export) when the request traced the whole film and left nothing,
    without it for some shots or frames of a film. tools/pipeline.cjs runs manifest.py --complete again at its own manifest stage;
    it finds them current. Frames of a reduced size are for looking: the page never shows them, and no manifest is written."""
    job, st, P = R.job, R.state, R.P
    if not job.film_plates:
        return dict(ran=False, why='the frames are not in the film\'s plates folder: the page does not show them')
    complete = st['phase'] == 'done' and job.whole_film
    # The project as this run was given it (tools/settings.py Project: --project, else FILM_PROJECT, else the current folder), a file
    # or a folder. Not "<folder>/project.json": a project file of another name (proof/ania.project.json) was then looked for as a
    # folder, manifest.py found no project there (or another film's project.json beside it) and no manifest was written.
    proj = os.path.abspath(settings.opt.get('project') if isinstance(settings.opt.get('project'), str) else (os.environ.get('FILM_PROJECT') or os.getcwd()))
    cmd = [sys.executable, '-I', '-X', 'utf8', os.path.join(ENGINE, 'cycles', 'manifest.py'), R.req['ep'], R.req['lang'], '--project=' + proj, '--request=' + R.req['id']]
    if isinstance(settings.opt.get('work'), str):
        cmd.append('--work=' + settings.opt['work'])
    if complete:
        cmd.append('--complete')
    out = dict(ran=True, complete=complete, ok=False)
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=1800, stdin=subprocess.DEVNULL)
        try:
            line = json.loads((r.stdout.strip().splitlines() or ['{}'])[-1])
        except ValueError:
            line = {}
        out.update(ok=r.returncode == 0, have=line.get('have'), frames=line.get('frames'))
        if r.returncode != 0:
            out['error'] = redact((r.stderr.strip().splitlines() or ['exit %d' % r.returncode])[-1])[:200]
    except Exception as e:
        out['error'] = redact(repr(e))[:200]
    if not out['ok']:
        R.event('BLOCK', 'the plates are in place but their manifests could not be written (cycles/manifest.py%s: %s): the page will not show them until that runs' % (' --complete' if complete else '', out.get('error')))
        st['alerts'].append('manifests not written: %s' % out.get('error'))
    return out


def tick(R):
    st = R.state
    st['ticks'] += 1
    out = dict(request=R.req['id'])
    deleted, left = [], []
    if os.path.exists(os.path.join(R.rdir, 'STOP')) and st['phase'] == 'running':
        st['phase'] = 'stopped'
        deleted, left = stop_all(R, 'STOP asked')
        R.event('STOP', 'asked by the STOP file; deleted %s' % deleted)
    if st['phase'] != 'running':
        if R.live() or st['pending'] or st.get('cleanup_left'):
            d2, l2 = stop_all(R, 'request ' + st['phase'])
            deleted, left = deleted + d2, l2
        R.job.scan()
        out.update(deleted=deleted, left=left)
        return out
    # the ceiling, before anything is rented or fed: at 97.5 % nothing more is rented and everything is deleted
    spent = R.spent()
    if spent >= 0.975 * st['ceiling'] or not math.isfinite(spent):
        st['phase'] = 'budget_stop'
        deleted, left = stop_all(R, 'ceiling')
        R.event('BLOCK', 'spend US$%.2f reached 97.5 %% of the ceiling US$%.2f: no more rentals, deleted %s, unconfirmed %s' % (spent, st['ceiling'], deleted, left))
        write(os.path.join(R.rdir, 'BUDGET_STOP'), str(st['ceiling']))
        R.job.scan()
        out.update(deleted=deleted, left=left, message='the ceiling was reached: nothing more is rented')
        return out
    R.job.scan()
    reliable = reconcile(R)
    if st['pending']:
        return stop_unconfirmed(R, 'unconfirmed rental')
    step_errors = []
    booting = [m for m in R.live() if m['state'] == 'booting']
    if booting:
        _, _, _, failed = rent_batch(R, 0, step_errors, booting)
        if failed:
            return failed
    for m in R.live():
        if m not in booting:
            advance(R, m, step_errors)
    R.job.scan()
    # machines with nothing to do
    todo = sum(len(R.missing(s)) for s in R.job.want)
    flying = R.flying()
    for m in R.live():
        if m['state'] == 'ready' and not todo and not flying:
            close_machine(R, m, 'done')
        elif m['state'] == 'ready' and m.get('idle_since') and now() - m['idle_since'] > R.req['grace']:
            close_machine(R, m, 'no work for %d s' % R.req['grace'])
    # rent
    rented, why_not, for_good = 0, None, False               # for_good: a reason no later pass changes by itself (the cap, the ceiling, a streak of failures)
    n_live = len(R.live())
    want = min(R.req['max_machines'], math.ceil(todo / (2.0 * R.req['chunk']))) if todo else 0
    # Disk short (room): no range is claimed, so a machine rented now would be set up, sit idle for `grace` seconds, be deleted, and
    # the next pass would rent another: money for nothing, pass after pass. Nothing is rented until there is room. It is not
    # counted towards giving up: room is made by the builder, and the frames in flight still come home.
    short = bool(todo) and n_live < want and not room(R)
    if reliable and not short and n_live < want:
        rented, why_not, for_good, failed = rent_batch(R, min(want - n_live, R.req['rent_per_tick']), step_errors)
        if failed:
            return failed
    if short:
        why_not = 'disk short (under %s GB free for the plates or the books): nothing is rented until there is room' % R.req['min_free_gb']
    if not reliable and todo:
        why_not = 'a provider list could not be read or a rental is unconfirmed: nothing is rented'
    st['unrentable'] = why_not
    # A request that cannot rent under its own rules does not tick for ever: with frames to trace, no machine, none on its way and a
    # reason that stands (no offer under the cap, no room under the ceiling, four failures in a row), the passes are counted, and
    # after no_rent_passes of them in a row the request ends as blocked. A machine that rents, or a pass that could not ask, starts
    # the count again.
    stuck = bool(todo) and for_good and not rented and not R.live() and not R.flying() and not st['pending']
    st['no_rent'] = st.get('no_rent', 0) + 1 if stuck else 0
    limit = R.req.get('no_rent_passes', DEFAULTS['no_rent_passes'])
    if stuck and st['no_rent'] >= limit:
        st['phase'] = 'blocked'
        st['blocked'] = 'nothing could be rented in %d passes in a row (%s): the request is ended, %d of %d frames in place. Start a new request for what is left, under another "id" (a higher max_per_1000 or ceiling, other providers)' % (
            st['no_rent'], why_not, R.job.in_place(), R.job.n)
        R.event('BLOCK', st['blocked'])
        write(os.path.join(R.rdir, 'BLOCKED.json'), json.dumps(dict(request=R.req['id'], at=iso(), why=st['blocked'], passes=st['no_rent'], frames=R.job.n, in_place=R.job.in_place(),
                                                                    left=dict(st['left']), spent=round(R.spent(), 4), quality=st['quality'], refused=st['refused']), indent=1))
        out.update(rented=rented, errors=step_errors, blocked=st['blocked'])
        return out
    # finished?
    if not todo and not flying and not R.live() and not st['pending']:
        job_left = {k: v for k, v in st['left'].items()}
        st['phase'] = 'done' if not job_left else 'done_with_left'
        st['manifest'] = write_manifests(R)
        write(os.path.join(R.rdir, 'DONE.json'), json.dumps(dict(request=R.req['id'], at=iso(), frames=R.job.n, in_place=R.job.in_place(), left=job_left, spent=round(R.spent(), 4),
                                                                 quality=st['quality'], passes=R.job.passes, refused=st['refused'], unverified=st.get('unverified') or {},
                                                                 manifest=st['manifest']), indent=1))
        R.event('DONE', '%d frames in place, %d left to the local renderer, US$%.2f spent' % (R.job.in_place(), len(job_left), R.spent()))
    out.update(rented=rented, errors=step_errors)
    if why_not:
        out['blocked'] = why_not
    return out


def stop_unconfirmed(R, why):
    labels = sorted(R.state['pending'])
    R.state['phase'] = 'blocked'
    R.state['blocked'] = why
    try:
        R.save()
    finally:
        deleted, left = stop_all(R, why)
    action = ('Billing may continue. Run farm.py stop %s and check the provider' % R.req['id'] if left else 'Cleanup confirmed. Start again with a new request id')
    return dict(error=why, unconfirmed=labels, deleted=deleted, left=left, message=action)


def summary(R, extra=None):
    st = R.state
    j = R.job
    frames = dict(total=j.n, in_place=j.in_place(), to_trace=sum(len(R.missing(s)) for s in j.want)) if j else dict(total=st.get('total_frames'), in_place=None, to_trace=None)
    o = dict(request=st['id'], phase=st['phase'], ticks=st['ticks'],
             frames=dict(frames, in_flight=R.flying(), left_to_local=len(st['left']), traced_in_cloud=st['frames_cloud']),
             machines=dict(live=len(R.live()), rented_total=st['rented'], states={x: sum(1 for m in R.live() if m['state'] == x) for x in ('booting', 'ready', 'working', 'closing')}),
             spent=round(R.spent(), 4), ceiling=st['ceiling'], reserve=round(R.reserve(), 4), cap_per_1000_frames=round(st['cap_per_frame'] * 1000, 4), quality=st['quality'],
             refused=st['refused'], alerts=st['alerts'][-5:])
    if st.get('passes') or (j and j.passes):
        o['passes'] = True
    if st.get('unverified'):
        o['unverified'] = st['unverified']                     # checks that could not run (the denoise device a task's log did not name)
    if st.get('manifest'):
        o['manifest'] = st['manifest']
    if st.get('blocked'):
        o['blocked'] = st['blocked']
    if st['pending']:
        o['pending'] = sorted(st['pending'])
        o['message'] = 'Unconfirmed rental. Billing may continue. Run farm.py stop %s and check the provider for these labels' % st['id']
    if st.get('cleanup_left'):
        o['left'] = st['cleanup_left']
    if getattr(R, 'problem', None):
        o['problem'] = R.problem
    o.update(extra or {})
    return o


# ------------------------------------------------------------------ the commands
def lock(rdir):
    """One tick at a time per request. Returns the open file (keep it) or None when another process holds it."""
    f = open(os.path.join(rdir, 'LOCK'), 'a+')
    try:
        if os.name == 'nt':
            import msvcrt
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        f.close()
        return None
    return f


def read_request(f):
    try:
        return json.load(open(f, encoding='utf-8-sig'))
    except ValueError as e:
        raise Refusal('the request file %s is not JSON (%s)' % (f, e))


def find_request(P, ref, started=False):
    """(path, request) for a request file, the id of a started request, or the id of a file the `request` command wrote.
    started=True is for tick, status and stop: a request file leads to the started request of the same id."""
    farm_dir = os.path.join(P.work, 'farm')
    if ref and os.path.isfile(ref):
        path, raw = os.path.abspath(ref), read_request(ref)
        if started and not os.path.isfile(os.path.join(os.path.dirname(path), 'state.json')):
            rid = raw.get('id') if isinstance(raw, dict) and raw.get('id') else normalise(raw, P)['id']
            f = os.path.join(farm_dir, str(rid), 'request.json')
            if os.path.isfile(f):
                return f, read_request(f)
            raise Refusal('request %s was never started (no books under %s): run start first' % (rid, os.path.join(farm_dir, str(rid))))
        return path, raw
    for f in (os.path.join(farm_dir, str(ref), 'request.json'),) + (() if started else (os.path.join(farm_dir, 'requests', str(ref) + '.json'),)):
        if os.path.isfile(f):
            return f, read_request(f)
    raise Refusal('no request %r (a request file, the id of a started request under %s, or the id the `request` command gave)' % (ref, farm_dir))


class Broken(Exception):
    """The books of a request cannot be read."""


def read_state(rdir):
    """(the books, a note). state.json, or when it cannot be read (cut short by a power cut, a full disk, a copy in progress) the books
    of the pass before it. A machine those do not know is found by its label at the next pass and deleted."""
    errs = []
    for name in ('state.json', 'state.prev.json'):
        try:
            st = json.load(open(os.path.join(rdir, name), encoding='utf-8'))
            if not isinstance(st, dict) or not isinstance(st.get('machines'), dict) or 'phase' not in st:
                raise ValueError('it is not the books of a request')
            note = None if name == 'state.json' else 'state.json could not be read (%s): the books of the pass before it are used; a machine they do not know is found by its label and deleted' % errs[0]
            return st, note
        except (OSError, ValueError) as e:
            errs.append(str(e)[:120])
    raise Broken('the books of this request cannot be read (state.json: %s; state.prev.json: %s). Run `farm.py stop <request>`: it deletes every machine that carries the request\'s label, with or without books' % tuple(errs))


def blank_state(req):
    """Books for a request whose own are lost: enough to stop it."""
    return dict(version=1, id=req['id'], created=now(), phase='stopped', ceiling=req.get('ceiling', 0), cap_per_frame=0.0, export=req.get('export'), key=None, quality=req.get('quality') or {},
                machines={}, pending={}, tries={}, left={}, seen={}, refused={}, events_seen=[], notes=[], rented=0, ticks=0, frames_cloud=0, banned={}, first=None, alerts=[], total_frames=None,
                unverified={}, no_rent=0)


def offers_for(R):
    rows = []
    for name in R.req['providers']:
        try:
            rows += R.prov(name).offers()
        except Exception as e:
            R.log('offers of', name, 'failed:', repr(e)[:160])
    return rows


def plan_numbers(R, job):
    q = R.req['quality']
    sp = R.speeds()
    cands = []
    for o in offers_for(R):
        secs = sp.get(speed_key(o['provider'], o['kind'], q))
        secs = secs['seconds'] / secs['frames'] if secs and secs['frames'] >= R.req['measure_min'] else providers.prior_secs(o['gpu'], q)
        if secs is None or not o.get('stock', True):
            continue
        cands.append(dict(kind=o['kind'], provider=o['provider'], price_per_hour=o['price'], secs_per_frame=round(secs, 3), usd_per_1000_frames=round(est_per_frame(o, secs) * 1000, 4),
                          measured=False))
    cands.sort(key=lambda c: c['usd_per_1000_frames'])
    return cands


def cmd_plan(P, ref, start=False):
    path, raw = find_request(P, ref)
    req = normalise(raw, P)
    rdir = os.path.join(P.work, 'farm', req['id'])
    job = Job(P, req)
    R = Run(P, rdir, req)
    R.log_ = Log(None)                                       # a plan writes nothing
    R.job = job
    job.scan()
    to_trace = job.n - job.in_place()
    cands = plan_numbers(R, job)
    out = dict(request=req['id'], ep=req['ep'], lang=req['lang'], quality=req['quality'], passes=job.passes, dest=job.dest, blender=req['blender'], ceiling=req['ceiling'],
               frames=dict(total=job.n, in_place=job.in_place(), to_trace=to_trace), shots=len(job.want), offers=cands[:6])
    if not cands:
        out['blocked'] = 'no offer from %s fits (no stock, or no GPU the farm knows)' % ', '.join(req['providers'])
    else:
        best = cands[0]
        cap = req.get('max_per_1000') / 1000.0 if req.get('max_per_1000') else 3 * best['usd_per_1000_frames'] / 1000.0
        chunk = req['chunk']
        machines = max(1, min(req['max_machines'], math.ceil(to_trace / (2.0 * chunk)))) if to_trace else 0
        gpu_seconds = to_trace * best['secs_per_frame']
        wall = gpu_seconds / max(1, machines) + 120
        cost = to_trace * best['usd_per_1000_frames'] / 1000.0
        out.update(machines=machines, expected=dict(machine_hours=round(gpu_seconds / 3600, 3), wall_minutes=round(wall / 60, 1), cost=round(cost, 3), best_kind=best['kind'],
                                                    note='an estimate from a table of relative GPU speeds, until a machine has been measured; setup and deletion add about a minute a machine'),
                   cap_per_1000_frames=round(cap * 1000, 4), fits_ceiling=cost * 1.25 + machines * best['price_per_hour'] * 0.5 < req['ceiling'])
        if not out['fits_ceiling']:
            out['blocked'] = 'the estimated cost US$%.2f plus reserves does not fit under the ceiling US$%.2f' % (cost, req['ceiling'])
    out['cap_per_frame'] = (out.get('cap_per_1000_frames') or 0) / 1000.0
    return out, req, job


def cmd_start(P, ref):
    out, req, job = cmd_plan(P, ref, start=True)
    rdir = os.path.join(P.work, 'farm', req['id'])
    os.makedirs(rdir, exist_ok=True)
    f = lock(rdir)
    if not f:
        return dict(request=req['id'], busy=True, message='another start or tick of this request is running'), 3
    with f:
        return start_locked(P, rdir, out, req, job)


def start_locked(P, rdir, out, req, job):
    st_path = os.path.join(rdir, 'state.json')
    if os.path.exists(st_path):
        old = json.load(open(st_path, encoding='utf-8'))
        # an ended request keeps its id: the id is made of the film, the quality, the shots and the frames, so the same request with a
        # higher ceiling or cap (what a blocked request's own message advises) has the same one, and must be given another
        more = '' if old.get('phase') == 'running' else '. It has ended: to trace what is left, start a request under another id ("id" in the request file, or `request --id=<name>`; the id is made of the film, the quality and the frames, not of the ceiling or the cap)'
        raise Refusal('request %s is already started (phase %s): use tick, status or stop%s' % (req['id'], old.get('phase'), more))
    if not out.get('cap_per_frame') and out['frames']['to_trace']:
        raise Refusal(out.get('blocked') or 'nothing can be rented for this request')
    req['export'] = job.export
    req['rental_namespace'] = uuid.uuid4().hex
    write(os.path.join(rdir, 'request.json'), json.dumps(req, indent=1))
    state = new_state(req, job, out['cap_per_frame'])
    R = Run(P, rdir, req, state)
    R.job = job
    job.scan()
    if out['frames']['to_trace'] == 0:
        state['phase'] = 'done'
        state['manifest'] = write_manifests(R)
        R.save()
        R.log_.close()
        out['message'] = 'every frame is already in place at this quality: nothing to rent'
        return dict(out, started=True, rented=0), 0
    blender_sha(R)                                           # the checksum is known before the first machine is rented
    # the hard ceiling is checked against the cheapest machine BEFORE the first rent
    if req['ceiling'] <= out['offers'][0]['price_per_hour'] * 1.0:
        raise Refusal('the ceiling US$%s leaves no room to rent: the cheapest machine, US$%.3f an hour, needs an hour of it in reserve' % (req['ceiling'], out['offers'][0]['price_per_hour']))
    R.save()
    todo = sum(len(R.missing(s)) for s in job.want)
    want = min(req['max_machines'], math.ceil(todo / (2.0 * req['chunk'])))
    errors = []
    rented, why, _, extra = rent_batch(R, want, errors)
    if extra:
        extra['deleted'] = sorted(m['id'] for m in state['machines'].values() if m.get('end'))
        R.save()
        R.log_.close()
        return summary(R, extra), 1
    R.event('START', 'request %s started: %d frames to trace, ceiling US$%s, %d machines rented' % (req['id'], todo, req['ceiling'], rented))
    R.save()
    R.log_.close()
    res = summary(R, dict(started=True, rented=rented))
    if errors:
        res['errors'] = errors
    if why:
        res['blocked'] = why
        if not rented:
            raise Refusal('nothing was rented: %s' % why)
    return res, 0


def load_run(P, ref, need_job=True, rescue=False):
    """The run of a started request. need_job=False (status, stop) goes on without the export when it changed or is gone: stopping
    must never depend on it. rescue=True (stop) goes on without readable books: the machines are found by their label."""
    path, req = find_request(P, ref, started=True)
    rdir = os.path.dirname(path)
    if not any(os.path.exists(os.path.join(rdir, n)) for n in ('state.json', 'state.prev.json')):
        raise Refusal('request %s was never started (state.json is missing): run start first' % req.get('id'))
    problem = None
    try:
        state, problem = read_state(rdir)
    except Broken as e:
        if not rescue:
            raise
        state, problem = blank_state(req), str(e)
        for n in ('state.json', 'state.prev.json'):              # what is left of them is kept for whoever wants to look
            if os.path.exists(os.path.join(rdir, n)):
                shutil.copyfile(os.path.join(rdir, n), os.path.join(rdir, n + '.unreadable'))
    for k, v in (('unverified', {}), ('no_rent', 0)):           # books of a request started before these existed
        state.setdefault(k, v)
    R = Run(P, rdir, req, state)
    R.problem = problem
    try:
        R.job = Job(P, req)
    except Exception as e:
        if need_job:
            raise
        R.job = None
        R.problem = '; '.join(x for x in (problem, 'the frames cannot be counted: %s' % e) if x)
    if problem and problem.startswith('state.json could not be read'):
        R.event('NOTE', problem)
    return R


def cmd_tick(P, ref):
    path, req = find_request(P, ref, started=True)
    f = lock(os.path.dirname(path))
    if not f:
        return dict(request=req['id'], busy=True, message='another tick of this request is running'), 3
    with f:
        R = load_run(P, path, need_job=False)
        if R.job is None:
            # Any failure to read the started export invalidates the work, including missing shots and shorter ranges.
            if R.state['phase'] == 'running':
                R.state['phase'] = 'blocked'
            deleted, left = stop_all(R, 'the export changed')
            R.event('BLOCK', R.problem)
            R.save()
            R.log_.close()
            why = R.problem + ('. NOT confirmed deleted: %s' % left if left else '. Every machine of the request was deleted (%s)' % deleted)
            return summary(R, dict(refused=why, deleted=deleted, left=left)), 2
        try:
            extra = tick(R)
            R.save()
            R.log_.close()
            return summary(R, extra), 0
        except Exception:
            R.log('tick failed', traceback.format_exc()[-800:])
            R.save()
            R.log_.close()
            raise


def cmd_status(P, ref):
    R = load_run(P, ref, need_job=False)
    if R.job:
        R.job.scan()
    return summary(R), 0


def cmd_stop(P, ref, ack_absent=None):
    """Deletes every machine of the request. It needs neither the export nor readable books: what it cannot learn from the books it
    learns from each provider's own list, by the request's label."""
    path, req = find_request(P, ref, started=True)
    f = lock(os.path.dirname(path))
    if not f:
        return dict(request=req['id'], busy=True, message='a tick is running: create the file STOP in the request folder and it stops at its next pass'), 3
    with f:
        R = load_run(P, path, need_job=False, rescue=True)
        if R.state['phase'] == 'running':
            R.state['phase'] = 'stopped'
        unknown = ack_absent is not None and ack_absent not in R.state['pending']
        deleted, left = stop_all(R, 'stop', ack_absent)
        R.event('STOP', 'stop: deleted %s%s' % (deleted, ('; NOT deleted: %s' % left) if left else ''))
        R.save()
        R.log_.close()
        if R.job:
            R.job.scan()
        res = summary(R, dict(deleted=deleted, left=left, message=('every machine of this request is deleted' if not left else 'SOME MACHINES ARE NOT CONFIRMED DELETED: ' + '; '.join(left))))
        if unknown:
            res['error'] = '--ack-absent needs an exact pending rental label'
            return res, 1
        return res, (0 if not left else 1)


def cmd_request(P, o):
    """Writes a request file from options. --from=<file> takes the film, the language, the quality and the passes from the request
    the driver writes when a film needs the farm (tools/pipeline.cjs: <work>/<ep>/<lang>/trace.request.json: ep, lang, tier, samples,
    noise, scale, passes), so the farm traces at exactly what the driver recorded, under the driver's own name for it (both read
    cycles/tiers.json); options given beside it win. The driver's "export" is NOT taken: it is the driver's own short hash of the
    set and the shots' json, not cycles/request.py digest(), which the farm computes itself at start. The two are never compared."""
    def number(k, kind):
        try:
            return kind(o[k])
        except ValueError:
            raise Refusal('--%s=%s is not a number' % (k, o[k]))
    src = {}
    if o.get('from'):
        src = read_request(o['from']) if os.path.isfile(o['from']) else None
        if not isinstance(src, dict) or not src.get('ep'):
            raise Refusal('--from=%s is not a trace request (a JSON object with ep, lang and the tier)' % o['from'])
    if not o.get('ep') and not src.get('ep'):
        raise Refusal('a request needs the film: --ep=<film> (and --lang, --ceiling, --providers)')
    req = dict(ep=o.get('ep') or src['ep'], lang=o.get('lang') or src.get('lang') or 'en')
    if 'ceiling' in o:
        req['ceiling'] = number('ceiling', float)
    if o.get('providers'):
        req['providers'] = o['providers'].split(',')
    req['quality'] = {k: src[k] for k in ('tier', 'samples', 'noise', 'scale') if k in src}
    req['quality'].update({k: (number(k, float) if k == 'noise' else number(k, int) if k != 'tier' else o[k]) for k in ('tier', 'samples', 'noise', 'scale') if k in o})
    if 'tier' in o and 'tier' in src and o['tier'] != src['tier']:                # another tier: its own numbers, not the driver's
        req['quality'] = {k: v for k, v in req['quality'].items() if k == 'tier' or k in o}
    if 'passes' in o:
        if o['passes'] not in ('on', 'off', 'true', 'false'):
            raise Refusal('--passes=on traces with the passes a variant needs, --passes=off without them (it is %s)' % o['passes'])
        if o['passes'] in ('on', 'true'):
            req['passes'] = True
    elif src.get('passes') is True:
        req['passes'] = True
    if o.get('shots'):
        req['shots'] = o['shots'].split(',')
    if o.get('frames'):
        try:
            req['frames'] = {s: [int(a), int(b)] for s, a, b in (x.split(':') for x in o['frames'].split(','))}
        except ValueError:
            raise Refusal('--frames is shot:first:last, with commas between shots (it is %s)' % o['frames'])
    for k, nm in (('machines', 'max_machines'), ('chunk', 'chunk')):
        if k in o:
            req[nm] = number(k, int)
    if 'id' in o:                                            # the request's own name (its folder under <work>/farm): needed for a second request for the same frames
        if not re.fullmatch(r'[\w.-]+', o['id']) or o['id'] in ('.', '..'):
            raise Refusal('--id=%s: a request id is letters, digits, _ . and - (it names a folder)' % o['id'])
        req['id'] = o['id']
    if not (is_name(req['ep']) and is_name(req['lang'])):      # they name the request's file: one folder name each, never a path
        raise Refusal('the request needs ep and lang: the film and its language, each one folder name')
    ready = 'ceiling' in o and bool(o.get('providers'))
    n = normalise(req, P) if ready else req
    d = os.path.join(P.work, 'farm', 'requests')
    os.makedirs(d, exist_ok=True)
    name = n.get('id') or '%s_%s' % (re.sub(r'[^\w.-]', '_', req['ep']), re.sub(r'[^\w.-]', '_', req['lang']))
    f = os.path.join(d, name + '.json')
    write(f, json.dumps(req, indent=1))
    return dict(request_file=f, id=name, note='ready: plan it, then start it' if ready else 'a request needs a ceiling and providers before it can be planned'), 0


COMMANDS = {'plan': 1, 'start': 1, 'tick': 1, 'status': 1, 'stop': 1, 'request': 0}
OPTIONS = {'project', 'work', 'ep', 'lang', 'ceiling', 'providers', 'tier', 'samples', 'noise', 'scale', 'shots', 'frames', 'machines', 'chunk', 'from', 'passes', 'id'}


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    pos = [a for a in argv if not a.startswith('--')]
    allowed = OPTIONS if pos[:1] == ['request'] else {'project', 'work'}      # an option another command would ignore is an error, not silence
    if pos[:1] == ['stop']:
        allowed.add('ack-absent')
    bad = [a for a in argv if a.startswith('--') and (a[2:].split('=')[0] not in allowed or '=' not in a)]
    if not pos or pos[0] not in COMMANDS or bad or len(pos) != COMMANDS[pos[0]] + 1:
        print(json.dumps(dict(error='usage: farm.py request|plan|start|tick|status|stop <request> [--project=<project.json>]; unknown or incomplete: %s' % (bad or pos))))
        return 1
    opt = {a[2:].split('=', 1)[0]: a[2:].split('=', 1)[1] for a in argv if a.startswith('--')}
    sys.argv = [sys.argv[0]] + [a for a in argv if a.startswith('--project=') or a.startswith('--work=')]
    settings.opt.clear()
    settings.opt.update({k: v for k, v in opt.items() if k in ('project', 'work')})
    try:
        P = settings.project()
        cmd = pos[0]
        if cmd == 'request':
            res, code = cmd_request(P, opt)
        elif cmd == 'plan':
            res, req, job = cmd_plan(P, pos[1])
            code = 0
            res.pop('cap_per_frame', None)
        elif cmd == 'stop':
            res, code = cmd_stop(P, pos[1], opt.get('ack-absent'))
        else:
            res, code = {'start': cmd_start, 'tick': cmd_tick, 'status': cmd_status}[cmd](P, pos[1])
        print(json.dumps(res))
        return code
    except Refusal as e:
        print(json.dumps(dict(refused=str(e))))
        return 2
    except SystemExit as e:
        if isinstance(e.code, int) or e.code is None:
            raise
        print(json.dumps(dict(error=redact(str(e.code)))))
        return 1
    except Exception as e:
        say(traceback.format_exc())
        print(json.dumps(dict(error=redact(str(e) or type(e).__name__)[:600])))
        return 1


if __name__ == '__main__':
    sys.exit(main())
