"""Extra inputs for each frame, beside the original export and plate stamps. Older films have neither file."""
import json, os


def expected(cy, shot):
    try:
        with open(os.path.join(cy, 'inputs', shot['id'] + '.json')) as f: values = json.load(f)
    except FileNotFoundError: return [None] * shot['n']
    if len(values) != shot['n']: raise ValueError('wrong number of input records for ' + shot['id'])
    return values


def recorded(base):
    try:
        with open(base + '.inputs') as f: return f.read().strip()
    except FileNotFoundError: return None


def matches(base, want):
    if want is None: return True
    got = recorded(base)
    return got is None or got == want
