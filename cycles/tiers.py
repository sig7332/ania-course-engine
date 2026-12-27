"""The tier table (cycles/tiers.json) for Python. cycles/tiers.cjs is the same reader for JavaScript: keep the two alike.

    load()                  the file, checked (a table that cannot be read or is wrong raises ValueError with the file's name)
    table()                 {name: {samples, noise, scale, denoiser, kind, for}} of every tier, aliases left out
    names(), aliases()      the tiers' names; {alias: name}.  default() the default tier's name
    resolve(name)           {tier, samples, noise, scale, denoiser} of a name or an alias (tier is the table's own name);
                            TierError (a KeyError) on a name the table does not have, and the error lists the names
    quality(name, over)     resolve(name) with samples, noise or scale replaced by what `over` gives; when a number then
                            differs from the tier's, tier becomes the table's name for those three numbers, else "custom":
                            a name always means its own numbers. The name "custom" (what this reader itself calls numbers
                            the table has no name for, and what the driver writes into its request) is read back when
                            `over` gives all three numbers. A number that is not one (a string, a fraction of a sample)
                            or is out of the table's range (LIMITS) is a TierError: nothing is rounded or guessed
    name_of(q)              the table's name for three numbers, or "custom"
    numbers(q)              (samples, noise, scale) of a quality or of a stamp, or None when it does not hold three
                            numbers (samples and scale whole): such a stamp says nothing
    same(a, b)              two qualities are the same when samples, noise and scale are (the name does not count);
                            False when either side does not hold three numbers
    stamp(q, **more)        what a frame's f_<k>.q holds: {tier, samples, noise, scale, ...more}
    dir_of(plates, q)       where frames of that quality live: the plates folder at 100 %, <plates>/_tier_<tier> below

Only the standard library, so the farm's controller can import it (cycles/ is on its path) and python -I can run it:
    python cycles/tiers.py [name]     one line of JSON, the table or one tier
cycles/render.py does not import this file (it runs alone inside Blender, also on a rented machine): it is given the
numbers and the name on its command line and writes the stamp itself, in the same shape as stamp()."""
import json
import math
import os
import re

FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tiers.json')
CUSTOM = 'custom'            # the name of numbers the table has no name for: never a tier of the table
LIMITS = dict(samples=(1, 4096), scale=(5, 200))      # whole numbers, both ends included; noise is above 0 and under 1
_cache = None


class TierError(KeyError, ValueError):
    """A tier the table lacks, or a number that is not a quality's. A KeyError (what a caller of resolve() catches) and a
    ValueError; its text is the sentence itself, without the quotes a KeyError puts round its key."""
    def __str__(self):
        return str(self.args[0]) if self.args else ''


def _real(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _whole(v):
    return _real(v) and float(v).is_integer()


def _in_range(k, v):
    if k == 'noise':
        return _real(v) and 0 < v < 1
    return _whole(v) and LIMITS[k][0] <= v <= LIMITS[k][1]


RANGE = 'samples (a whole number, %d to %d), noise (above 0, under 1) and scale (a whole number, %d to %d, per cent)' % (LIMITS['samples'] + LIMITS['scale'])


def load():
    global _cache
    if _cache is not None:
        return _cache
    try:
        with open(FILE, encoding='utf-8-sig') as f:
            J = json.load(f)
    except (OSError, ValueError) as e:
        raise ValueError('the tier table cannot be read (%s): %s' % (FILE, str(e).split('\n')[0]))

    def bad(why):
        raise ValueError('the tier table %s: %s' % (FILE, why))
    if not isinstance(J, dict) or not isinstance(J.get('tiers'), dict) or not J['tiers']:
        bad('no "tiers"')
    if not isinstance(J.get('aliases') or {}, dict):
        bad('"aliases" must be an object')
    for name, t in J['tiers'].items():
        if not re.fullmatch(r'[\w.-]+', name, re.ASCII) or name == CUSTOM:
            bad('a tier\'s name is letters, digits, _ . and -, and not "%s" (%r)' % (CUSTOM, name))
        if not isinstance(t, dict) or not all(_in_range(k, t.get(k)) for k in ('samples', 'noise', 'scale')):
            bad('tier %s needs %s' % (name, RANGE))
    for alias, name in (J.get('aliases') or {}).items():
        if alias in J['tiers'] or alias == CUSTOM or not isinstance(name, str) or name not in J['tiers']:
            bad('alias %s must name a tier and must not be one' % alias)
    if J.get('default') not in J['tiers']:
        bad('"default" must name a tier')
    _cache = J
    return J


def _pick(name, t):
    return dict(tier=name, samples=int(t['samples']), noise=float(t['noise']), scale=int(t['scale']), denoiser=t.get('denoiser') or 'oidn')


def default():
    return load()['default']


def names():
    return list(load()['tiers'])


def aliases():
    return dict(load().get('aliases') or {})


def has(name):
    J = load()
    return isinstance(name, str) and (name in J['tiers'] or name in (J.get('aliases') or {}))


def resolve(name):
    J = load()
    real = (name if name in J['tiers'] else (J.get('aliases') or {}).get(name)) if isinstance(name, str) else None
    if not real:
        raise TierError('no such tier: %s (tiers: %s)' % (name, ', '.join(names())))
    return _pick(real, J['tiers'][real])


def numbers(q):
    """(samples, noise, scale) of a quality or a stamp; None when it does not hold three numbers (samples and scale whole)."""
    if not isinstance(q, dict) or not (_whole(q.get('samples')) and _real(q.get('noise')) and _whole(q.get('scale'))):
        return None
    return int(q['samples']), float(q['noise']), int(q['scale'])


def same(a, b):
    x, y = numbers(a), numbers(b)
    return x is not None and y is not None and x[0] == y[0] and abs(x[1] - y[1]) < 1e-9 and x[2] == y[2]


def name_of(q):
    J = load()
    return next((n for n, t in J['tiers'].items() if same(t, q)), 'custom')


def quality(name=None, over=None):
    given = {k: (over or {}).get(k) for k in ('samples', 'noise', 'scale')}
    for k, v in given.items():
        if v is not None and not _in_range(k, v):
            raise TierError('a quality is %s: %s is %r' % (RANGE, k, v))
    if name == CUSTOM:                          # numbers without a name: all three, and they are called what the table calls them
        if any(v is None for v in given.values()):
            raise TierError('no such tier: %s without samples, noise and scale (tiers: %s)' % (CUSTOM, ', '.join(names())))
        q = dict(tier=CUSTOM, samples=int(given['samples']), noise=float(given['noise']), scale=int(given['scale']), denoiser='oidn')
        q['tier'] = name_of(q)
        return q
    q = resolve(default() if name is None or name == '' else name)
    changed = False
    for k, kind in (('samples', int), ('noise', float), ('scale', int)):
        v = given[k]
        if v is not None and kind(v) != q[k]:
            q[k] = kind(v)
            changed = True
    if changed:
        q['tier'] = name_of(q)
    return q


def stamp(q, **more):
    return dict(tier=q['tier'], samples=int(q['samples']), noise=float(q['noise']), scale=int(q['scale']), **more)


def dir_of(plates, q):
    return str(plates) if int(q['scale']) == 100 else os.path.join(str(plates), '_tier_' + q['tier'])


def table():
    return {n: dict(samples=int(t['samples']), noise=float(t['noise']), scale=int(t['scale']), denoiser=t.get('denoiser') or 'oidn', kind=t.get('kind') or 'film', **{'for': t.get('for') or ''})
            for n, t in load()['tiers'].items()}


if __name__ == '__main__':
    import sys
    try:
        print(json.dumps(resolve(sys.argv[1]) if len(sys.argv) > 1 else dict(default=default(), tiers=table(), aliases=aliases())))
    except (KeyError, ValueError) as e:
        print(json.dumps(dict(error=str(e) if isinstance(e, TierError) else str(e).strip('"\''))))
        sys.exit(1)
