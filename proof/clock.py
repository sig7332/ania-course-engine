"""Proof 2: the engine's script and clock tools are the series' tools.   python proof/clock.py [ep ...]
For every film and language: time.json is made again from the recorded takes and compared, as data, with the film's own.
script.json is made by the engine's guion.py and by the series' guion.py run as it is (proof/_series_tool.py sends its output
elsewhere), and the two are compared: the same script through both tools. How many of the films' own script.json differ from
that is reported apart: those files were edited after they were cut, which is the project's history, not the tool's.
Everything is written in proof/work; nothing in the project; no voice is recorded."""
import json, os, subprocess, sys
H = os.path.dirname(os.path.abspath(__file__)); E = os.path.dirname(H); PJ = os.path.join(H, 'ania.project.json'); C = json.load(open(PJ, encoding='utf-8'))
EPS = os.path.normpath(os.path.join(H, C['root'], 'episodes')); W = os.path.join(H, 'work', '_clock'); eps = sys.argv[1:] or sorted(d for d in os.listdir(EPS) if os.path.exists(os.path.join(EPS, d, 'episode.js')))
tally = {'script': [0, 0], 'time': [0, 0]}; bad = []; drift = []; SER = os.path.normpath(os.path.join(H, C['root'], 'tools'))
def diff(a, b, path=''):
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
    if num(a) and num(b): return None if a == b else path + ': %r != %r' % (a, b)      # 8 and 8.0 are the same number
    if type(a) != type(b): return path + ': ' + repr(a)[:60] + ' != ' + repr(b)[:60]
    if isinstance(a, dict):
        for k in sorted(set(a) | set(b)):
            if k not in a or k not in b: return path + '/' + k + ' only on one side'
            d = diff(a[k], b[k], path + '/' + k)
            if d: return d
    elif isinstance(a, list):
        if len(a) != len(b): return path + ': %d items != %d' % (len(a), len(b))
        for i, (x, y) in enumerate(zip(a, b)):
            d = diff(x, y, path + '/%d' % i)
            if d: return d
    elif a != b: return path + ': ' + repr(a)[:60] + ' != ' + repr(b)[:60]
# One silent take with word times: report its id and stop before mixing. The named language wins over the project default.
import wave
D = os.path.join(W, 'silent'); B = os.path.join(D, 'episodes', 'e01_test', 'en'); os.makedirs(os.path.join(B, 'takes'), exist_ok=True)
for file, data in [('project.json', {'main_lang': 'es'}), ('episodes/e01_test/plan.json', {'word_onset': True}),
                   ('episodes/e01_test/en/script.json', {'lines': [{'id': 's01a', 'text': 'One', 'part': 's01'}]}),
                   ('episodes/e01_test/en/takes.json', {'s01a': 'silent'}),
                   ('episodes/e01_test/en/takes/silent.words.json', [{'word': 'One', 'start': 0, 'end': .1}])]:
    with open(os.path.join(D, file), 'w') as f: json.dump(data, f)
with wave.open(os.path.join(B, 'takes', 'silent.mp3'), 'wb') as f:
    f.setparams((1, 2, 16000, 0, 'NONE', '')); f.writeframes(bytes(3200))
r = subprocess.run([sys.executable, os.path.join(E, 'tools', 'tiempo.py'), 'e01_test', '--lang=en', '--project=' + D], capture_output=True, text=True)
if r.returncode != 1 or 'take s01a: no audible onset' not in r.stdout: bad.append(('silent take', r.stdout, r.stderr[-150:]))
for ep in eps:
    for lang in ('en', 'es'):
        B = os.path.join(EPS, ep, lang); out = os.path.join(W, ep, lang)
        for kind, tool, need in (('script', 'guion.py', 'script.json'), ('time', 'tiempo.py', 'time.json')):
            ref = os.path.join(B, kind + '.json')
            if not os.path.exists(ref) or (kind == 'time' and not os.path.exists(os.path.join(B, 'takes.json'))): continue
            r = subprocess.run([sys.executable, '-X', 'utf8', os.path.join(E, 'tools', tool), ep, lang, '--project=' + PJ, '--out=' + out], capture_output=True, text=True, encoding='utf-8', errors='replace')
            tally[kind][1] += 1
            if r.returncode: bad.append((ep, lang, kind, 'FAILED ' + (r.stderr.strip().splitlines() or ['?'])[-1][:150])); continue
            new = json.load(open(os.path.join(out, kind + '.json'), encoding='utf-8')); own = json.load(open(ref, encoding='utf-8'))
            if kind == 'script':
                o2 = os.path.join(out, '_series'); r2 = subprocess.run([sys.executable, '-X', 'utf8', os.path.join(H, '_series_tool.py'), os.path.join(SER, tool), 'script.json', o2, ep, lang], capture_output=True, text=True, encoding='utf-8', errors='replace')
                if r2.returncode: bad.append((ep, lang, kind, 'the series tool failed: ' + (r2.stderr.strip().splitlines() or ['?'])[-1][:150])); continue
                if diff(own, new): drift.append(ep + ' ' + lang)
                own = json.load(open(os.path.join(o2, 'script.json'), encoding='utf-8'))
            d = diff(own, new)
            if d: bad.append((ep, lang, kind, d))
            else: tally[kind][0] += 1
    print(ep, 'done', flush=True)
for b in bad: print('DIFFERENT', *b)
print('script.json, engine tool equal to the series tool: %d of %d; time.json equal to the film\'s own: %d of %d' % (*tally['script'], *tally['time']))
print('films whose own script.json was edited after it was cut (differs from the script cut today): %d' % len(drift), ' '.join(drift))
sys.exit(1 if bad else 0)
