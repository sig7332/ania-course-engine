"""Check: the captured frames of a film are pictures. None is all black, none is all white, none cannot be read, and the same
picture is not repeated for longer than params.max_same frames where the film is not on a hold.

    python -I -X utf8 checks/frames_ok.py <ep> [--lang=<language>] --project=<project.json> [--ctx=<file the gate wrote>]

The language is --lang, else the project's main one (project.json "main_lang"), else en.

It reads <work>/<ep>/<lang>/frames/f_00000.jpg ... (what tools/captura.cjs writes) and the film's time.json. When there are no
frames yet it passes with the detail "no frames yet": the gate can run before a film is captured.

What counts
  black   the mean brightness of a frame (0 to 255) is under params.black_mean. Black is expected only in the first and last
          params.black_edge_s seconds of a film (it opens and closes on black) and inside params.black_ok.
  white   the mean brightness is over params.white_mean (a page that lost its picture draws white).
  same    two frames in a row whose small grey copies (160 x 90) differ by less than params.same_diff on average. A film with
          grain never repeats a picture, so a run of the same picture is a capture that stood still. Frames inside a hold do
          not count towards a run: the breaths of the voice (time.json "pauses"), the think pauses the page reports, the
          holds the film's own shots declare (page/devices.js: a shot that returns hold or holds; the world stands still
          there on purpose) and params.holds. A frozen stretch outside all of them is still a stuck capture.
          The think pauses and the declared holds come from the film's page, through the gate: the line
          "# gate: needs facts" below makes tools/gate.cjs open the page for this check and hand it the page's facts in
          the ctx file (facts.thinks, and facts.declared as [[from, to, shot], ...] in seconds of the film). Run by hand
          without --ctx, the check knows only the breaths and params.holds, and says so when it finds a run.
          When the gate tried to read the page and could not (the ctx file's facts_error) and a run is found, the check
          gives NO verdict: it cannot tell a hold from a stuck capture, so it ends with exit 1 and no result line, which
          the gate reports as a tool error and not as a fault of the film.
  broken  a frame that cannot be opened as a picture.

Params (standard.json, checks.frames_ok.params)
  dir            "frames"   the folder of frames under <work>/<ep>/<lang>
  max_same       45         the longest run of the same picture, in frames, outside a hold (1.5 s at 30 frames a second)
  same_diff      0.012      mean difference, in levels of 255, under which two frames are the same picture
  black_mean     0.8        a frame darker than this is black
  white_mean     245        a frame brighter than this is white
  black_edge_s   1.0        seconds at the start and at the end of the film where black is expected
  black_ok       []         more stretches where black is expected: [[from, to], ...] in seconds, or an object by film
                            ({"*": [...], "<ep>": [...], "<ep>/<lang>": [...]})
  holds          []         more stretches where the picture may stand still, written like black_ok
  step           1          look at every n-th frame (1: every frame)
It prints one line of JSON: {"pass", "count", "detail", "findings"} with at most 20 findings, each with its frames and time.
"""
# gate: needs facts
import glob
import json
import os
import re
import sys

ENGINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ENGINE, 'tools'))
import settings  # noqa: E402  (the engine's own: project, work folder, options)

import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

DEFAULTS = {
    'dir': 'frames',
    'max_same': 45,
    'same_diff': 0.012,
    'black_mean': 0.8,
    'white_mean': 245,
    'black_edge_s': 1.0,
    'black_ok': [],
    'holds': [],
    'step': 1,
}
MAX_FINDINGS = 20


def result(ok, count, detail, findings):
    lines = [re.sub(r'\s+', ' ', str(f)).strip()[:300] for f in findings[:MAX_FINDINGS]]
    print(json.dumps({'pass': bool(ok), 'count': int(count), 'detail': detail, 'findings': lines}, ensure_ascii=False))
    sys.exit(0)


def for_film(value, ep, lang):
    """A per-film parameter: a plain list holds for every film, an object gives lists by film."""
    if not value:
        return []
    if isinstance(value, list):
        return value
    out = []
    for key in ('*', ep, ep + '/' + lang):
        out.extend(value.get(key) or [])
    return out


def runs(numbers):
    """Consecutive frame numbers as (first, last) pairs."""
    out = []
    for n in numbers:
        if out and n == out[-1][1] + 1:
            out[-1][1] = n
        else:
            out.append([n, n])
    return out


def main():
    if not settings.pos:
        sys.exit('usage: frames_ok.py <ep> [--lang=<language>] --project=<project.json> [--ctx=<file>]')
    ep = settings.pos[0]
    ctx = {}
    if settings.opt.get('ctx'):
        with open(settings.opt['ctx'], encoding='utf-8') as f:
            ctx = json.load(f)
    p = dict(DEFAULTS)
    p.update(ctx.get('params') or {})
    P = settings.project()
    # the language: --lang, else the project's main one, else en (as tools/gate.cjs and tools/pipeline.cjs take it)
    lang = settings.opt.get('lang')
    if not isinstance(lang, str) or not lang:
        main = P.cfg.get('main_lang')
        lang = main.strip() if isinstance(main, str) and main.strip() else 'en'
    if not os.path.isdir(P.ep(ep, lang)):
        result(False, 1, 'no such film: ' + ep + ' ' + lang, ['there is no folder ' + P.ep(ep, lang)])

    folder = P.out(ep, lang, p['dir'])
    files = {}
    for path in glob.glob(os.path.join(glob.escape(folder), 'f_*.*')):
        m = re.match(r'f_(\d+)\.(jpg|jpeg|png)$', os.path.basename(path), re.I)
        if m:
            files[int(m.group(1))] = path
    if not files:
        result(True, 0, 'no frames yet', [])

    time_file = P.ep(ep, lang, 'time.json')
    if not os.path.exists(time_file):
        result(False, 1, 'no time.json for ' + ep + ' ' + lang, ['time.json is missing: the frames cannot be placed in the film'])
    with open(time_file, encoding='utf-8') as f:
        T = json.load(f)
    fps = T.get('fps') or 30
    total = T['total']

    def at(frame):
        return '%.2f s' % (frame / fps)

    def span(a, b):
        if a == b:
            return 'frame %d (%s)' % (a, at(a))
        return 'frames %d to %d (%s to %s)' % (a, b, at(a), at(b))

    # where black is expected, and where the picture may stand still, as stretches of seconds
    black_ok = [[0, p['black_edge_s']], [total - p['black_edge_s'], total + 1]]
    black_ok += for_film(p['black_ok'], ep, lang)
    facts = ctx.get('facts') if isinstance(ctx.get('facts'), dict) else None
    holds = [[q['at'], q['at'] + q['dur']] for q in T.get('pauses') or []]
    holds += [list(th) for th in ((facts or {}).get('thinks') or [])]
    # the holds the film's shots declare: [from, to, shot] on the film's clock (the gate reads them from the page)
    declared = [[d[0], d[1]] for d in ((facts or {}).get('declared') or []) if isinstance(d, list) and len(d) >= 2]
    holds += declared
    holds += for_film(p['holds'], ep, lang)
    holds += black_ok

    def inside(frame, stretches):
        t = frame / fps
        return any(a - 1e-6 <= t <= b + 1e-6 for a, b in stretches)

    step = max(1, int(p['step']))
    numbers = sorted(files)[::step]
    black, white, broken, same = [], [], [], []
    before = None
    before_n = None
    for n in numbers:
        try:
            with Image.open(files[n]) as im:
                im.draft('L', (320, 180))
                small = np.asarray(im.convert('L').resize((160, 90)), dtype=np.float32)
        except Exception as e:  # a truncated or damaged file
            # the reason without the file's path, which the finding already gives as a frame number
            broken.append((n, (type(e).__name__ + ': ' + re.sub(r"'[^']*'", 'the file', str(e)))[:100]))
            before = None
            before_n = None
            continue
        mean = float(small.mean())
        if mean < p['black_mean'] and not inside(n, black_ok):
            black.append(n)
        if mean > p['white_mean']:
            white.append(n)
        if before is not None and n == before_n + step and float(np.abs(small - before).mean()) < p['same_diff']:
            same.append(n)
        before = small
        before_n = n

    # one finding for each broken file, each stretch of black, each stretch of white and each run that is too long
    index = {n: i for i, n in enumerate(numbers)}
    black_runs = runs([index[n] for n in black])
    white_runs = runs([index[n] for n in white])
    long_runs = []
    for a, b in runs([index[n] for n in same]):
        # the frame before the first repeat is the picture the run repeats
        frames = [numbers[i] for i in range(a - 1, b + 1)]
        outside = [n for n in frames if not inside(n, holds)]
        if len(outside) * step > p['max_same']:
            long_runs.append((frames[0], frames[-1], len(outside) * step))

    # The gate could not read the page for this check: the think pauses and the holds the film's shots declare are not
    # known, so a run of one picture may be a hold. No verdict: the gate reports a check that could not run.
    if long_runs and facts is None and ctx.get('facts_error'):
        sys.exit('frames_ok gives no verdict: %d %s of one picture over %d frames, and the page was not read (%s), so think pauses and '
                 'the holds the film\'s shots declare are not known: a hold cannot be told from a stuck capture' % (
                     len(long_runs), 'run' if len(long_runs) == 1 else 'runs', p['max_same'], re.sub(r'\s+', ' ', str(ctx['facts_error']))[:160]))

    findings = []
    for n, why in broken:
        findings.append('%s: cannot be read as a picture (%s)' % (span(n, n), why))
    for a, b in black_runs:
        findings.append('%s: black' % span(numbers[a], numbers[b]))
    for a, b in white_runs:
        findings.append('%s: white' % span(numbers[a], numbers[b]))
    for first, last, length in long_runs:
        findings.append('%s: the same picture for %d frames outside a hold (the most allowed is %d)' % (span(first, last), length, p['max_same']))

    detail = '%d frames read (%d to %d): %d broken, %d black, %d white, %d runs of one picture over %d frames' % (
        len(numbers), numbers[0], numbers[-1], len(broken), len(black_runs), len(white_runs), len(long_runs), p['max_same'])
    if declared:
        detail += '; %d declared %s of the film\'s shots counted as still on purpose' % (len(declared), 'hold' if len(declared) == 1 else 'holds')
    if long_runs and facts is None:
        detail += '; the page was not read (run without the gate\'s ctx), so think pauses and the holds the shots declare are not known here'
    result(not findings, len(findings), detail, findings)


main()
