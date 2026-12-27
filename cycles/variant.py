"""A look in other colours WITHOUT a new trace: plates traced once with their passes are recombined for another theme.

    python cycles/variant.py <plates folder with passes> <out folder> --theme=<theme file or name>
                             [--base=<theme the plates were traced with>] [--cy=<export under the new theme>]
                             [--shots=a,b] [--frames=a:b] [--step=n] [--allow-marks] [--allow-unproven] [--force]
                             [--check=<plates truly traced with the new theme>] [--yardstick=<a second true trace>]
                             [--blender=<program>] [--plan]

The plates come from  blender -b -P cycles/render.py -- <cy> <plates> <shots> --passes : beside every f_<k>.exr a
f_<k>.passes.exr (one pass per light, the denoising guides, one coverage mask per material family; about 16 MB) and in every shot folder a
passes.json that says what the plates were traced with. <plates folder> is a film's plates folder (one folder per shot) or
one shot's folder. Start it as a job (tools/job.cjs): a frame takes about a second, three with a light to denoise.

What it does, per frame (lab/RECOMMENDATION.md sections 3 and 4):
    lights      picture + sum over the changed lights of (new colour / old colour - 1) x that light's pass. Cycles denoises
                only the combined picture, so each such pass is denoised first (OpenImageDenoise, albedo and normal guided).
                A colour may also be darker or brighter: that dims or lifts the light.
    materials   the picture times (new tint / old tint) inside the family's coverage mask.
It writes <out>/<shot>/f_<k>.exr, a plate like any other (same name, size, codec, half floats), then f_<k>.q (a stamp that
names the variant: theme, base, the ratios, the frame it was made from), then f_<k>.h last. With --cy the .h is the frame's
hash in that export, so cycles/manifest.py counts the frame as there and the page and the capture use it like a traced
plate. Without --cy the .h reads "variant:..." and no export will ever take the frame for a traced one: for looking only.
A frame already made for the same look is left alone (--force makes it again); a hold is copied.
--plan decides everything that is decided before Blender starts (the ratios, the frames, every refusal but the marks in
view, which only the pictures show) and prints it: {"ok": true, "plan": true, "frames", "missing", "lights", "materials"}.
Nothing is written and Blender is not started. tools/pipeline.cjs asks this before it offers a variant.

It REFUSES (exit 2, nothing written, the line says why) what it cannot do well:
    a theme that changes a roughness, tints glass or the polished floor (--allow-unproven lets the floor through), or gives a
    material or a light any key but tint, rough and rgb; a theme that leaves a light to the set's own colour when the plates'
    theme coloured it; plates that were not traced with --base; with --cy, an export whose geometry, textures, meshes or
    lights differ from what the plates were traced from, or a frame whose camera, lights or meshes moved; a tinted material
    with inked or cut marks in view (wrong in the lab's test, right in the proof's frames: look first), unless --allow-marks.
What it cannot see and does NOT refuse: the colour a tinted surface throws onto its neighbours, and a tinted surface seen
mirrored in glass or in a metal, keep the old colour (measured in proof/variant.cjs).

stdout: ONE line of JSON at the end. {"ok": true, "frames": made, "copied", "skipped", "missing", "lights", "materials",
"unmeasured", "checked", "unchecked", "worst": {"psnr_film", "frame"}, ...} or {"refused": "..."} (exit 2) or {"error": "..."} (exit 1).
A frame counts as there only with a whole picture (a .h beside a missing or cut short .exr is not a frame); "unchecked" is how many
frames were asked to be measured against --check and had no true plate to measure against; a --check or --yardstick folder that is not
there is an error. Details: <out>/variant.json (the plan and every frame's figures), <out>/variant.log (Blender's own words). Progress goes to
stderr as "@progress {...}" lines, which tools/job.cjs reads. Exit 0 ok, 1 failed, 2 refused.

Blender comes from --blender, machine.json or PATH (tools/settings.py). Written for Blender 5.2; the branch for Blender 4.2
to 4.5 (scene.node_tree, a Composite node) is untested. No system call differs between Windows, Linux and macOS here; the
Linux and macOS runs are untested.
"""
import json, os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__)); ENGINE = os.path.dirname(HERE)
sys.path[:0] = [HERE, os.path.join(ENGINE, 'tools')]          # python -I does not look beside the script
import numpy as np
import passes as PS
import plate_inputs

OPTIONS = ('theme', 'base', 'cy', 'shots', 'frames', 'step', 'allow-marks', 'allow-unproven', 'force', 'check', 'yardstick', 'blender', 'plan')
FLAGS = ('allow-marks', 'allow-unproven', 'force', 'plan')
MARKS_LIMIT = 2e-4          # share of the frame: ink or cuts inside a tinted material over this (about 400 pixels) count as marks in view
USAGE = 'usage: python cycles/variant.py <plates folder with passes> <out folder> --theme=<theme> [--base=<theme>] [--cy=<export>] [--shots=a,b] [--frames=a:b] [--step=n] [--allow-marks] [--allow-unproven] [--force] [--check=<folder>] [--yardstick=<folder>] [--plan]'


class Refused(Exception): pass
class Failed(Exception): pass


def say(*a): print(*a, file=sys.stderr, flush=True)


def whole(path, least):
    """A file that is there and large enough to be what it is: a plate (a picture of 1080p is megabytes; manifest.py takes 5000 bytes
    as the least), a passes file. A line (.h) beside a file that is missing or cut short does not make a frame."""
    try: return os.path.isfile(path) and os.path.getsize(path) > least
    except OSError: return False


# ================================================================== the plain side: read, plan, refuse, start Blender once
def command(argv):
    pos = [a for a in argv if not a.startswith('--')]; opt = {}
    for a in argv:
        if not a.startswith('--'): continue
        k, eq, v = a[2:].partition('=')
        if k not in OPTIONS: raise Failed('unknown option --%s. %s' % (k, USAGE))
        if k in FLAGS:
            if eq: raise Failed('--%s takes no value' % k)
            opt[k] = True
        else:
            if not eq or not v: raise Failed('--%s needs a value (--%s=...). %s' % (k, k, USAGE))
            opt[k] = v
    if len(pos) != 2: raise Failed('give the plates folder and the out folder. ' + USAGE)
    if not opt.get('theme'): raise Failed('no --theme: the look to make. ' + USAGE)
    return os.path.abspath(pos[0]), os.path.abspath(pos[1]), opt


def read_theme(name, start):
    """(resolved theme, its name, the file): the default theme, what the file extends, the file. As tools/settings.py lays it."""
    import settings
    def find(n, s):
        try: return settings._find_theme(n, s)
        except SystemExit as e: raise Failed(str(e))
    def plain(v):
        if isinstance(v, list): return [plain(x) for x in v]
        if isinstance(v, dict): return {k: plain(x) for k, x in v.items() if not k.startswith('_')}
        return v
    def lay(base, over):
        for k, v in over.items():
            if isinstance(v, dict) and isinstance(base.get(k), dict): lay(base[k], v)
            else: base[k] = plain(v)
        return base
    def one(file):
        try: v = json.load(open(file, encoding='utf-8-sig'))
        except Exception as e: raise Failed('theme %s cannot be read: %s' % (file, str(e).split('\n')[0]))
        if not isinstance(v, dict): raise Failed('theme %s must hold one JSON object' % file)
        return plain(v)
    default = os.path.join(settings.THEMES, settings.DEFAULT_THEME + '.json')
    def read(file, chain=()):
        if file in chain: raise Failed('theme %s extends itself' % file)
        own = one(file); ext = own.pop('extends', None)
        return lay(read(find(ext, os.path.dirname(file)), chain + (file,)) if ext else one(default), own)
    file = find(name, os.getcwd()); T = read(file); own = one(file)
    nm = own.get('name') or (os.path.basename(os.path.dirname(file)) if os.path.basename(file) == 'theme.json' else os.path.splitext(os.path.basename(file))[0])
    return T, nm, file, one(default)


def trace_tier(T, name, default):
    """({family: (tint, rough)}, {light id: rgb}) of a theme. A key a variant cannot follow is refused; a wrong value is an error."""
    mats = {}; lights = {}
    def rgb(v, what):
        if not (isinstance(v, list) and len(v) == 3 and all(isinstance(x, (int, float)) and not isinstance(x, bool) and x >= 0 for x in v)): raise Failed('theme %s: %s must be three numbers, 0 or more (linear r, g, b), not %s' % (name, what, json.dumps(v)))
        return [float(x) for x in v]
    for m, e in (T.get('materials') or {}).items():
        if m not in (default.get('materials') or {}): raise Failed('theme %s: unknown material "%s" (the materials are: %s)' % (name, m, ', '.join(sorted(default.get('materials') or {}))))
        if not isinstance(e, dict): raise Failed('theme %s: materials.%s must be { "tint": [r, g, b], "rough": shift }' % (name, m))
        for k in e:
            if k not in ('tint', 'rough'): raise Refused('theme %s: materials.%s.%s: after the trace only a material\'s tint can change; a texture, a shape or anything else needs a trace' % (name, m, k))
        r = e.get('rough', 0)
        if not isinstance(r, (int, float)) or isinstance(r, bool): raise Failed('theme %s: materials.%s.rough must be a number' % (name, m))
        mats[PS.THEME_TO_FAMILY.get(m, m)] = (rgb(e.get('tint', [1, 1, 1]), 'materials.%s.tint' % m), float(r))
    for i, e in (T.get('lights') or {}).items():
        if not isinstance(e, dict): raise Failed('theme %s: lights.%s must be { "rgb": [r, g, b] }' % (name, i))
        for k in e:
            if k != 'rgb': raise Refused('theme %s: lights.%s.%s: after the trace only a light\'s colour and strength can change; a light that moves, turns or changes size or shadow needs a trace' % (name, i, k))
        if 'rgb' in e: lights[i] = rgb(e['rgb'], 'lights.%s.rgb' % i)
    return mats, lights


def near(a, b, tol=1e-6): return all(abs(x - y) <= tol for x, y in zip(a, b))


def shot_folders(plates, want):
    if os.path.isfile(os.path.join(plates, PS.RECORD)): found = [(os.path.basename(plates), plates)]
    else: found = [(d, os.path.join(plates, d)) for d in sorted(os.listdir(plates)) if os.path.isfile(os.path.join(plates, d, PS.RECORD))] if os.path.isdir(plates) else []
    if not found: raise Failed('no passes in %s (no %s in it or in its shot folders): trace the plates with  blender -b -P cycles/render.py -- <cy> <plates> <shots> --passes' % (plates, PS.RECORD))
    if want:
        names = {n for n, _ in found} | {json.load(open(os.path.join(d, PS.RECORD)))['shot'] for _, d in found}; gone = [w for w in want if w not in names]
        if gone: raise Failed('no shot %s with passes in %s (there are: %s)' % (', '.join(gone), plates, ' '.join(n for n, _ in found)))
        found = [(n, d) for n, d in found if n in want or json.load(open(os.path.join(d, PS.RECORD)))['shot'] in want]
    return found


def holds_plates(d):
    return os.path.isdir(d) and any(n == PS.RECORD or n.startswith('f_') for n in os.listdir(d))


def same_folder(a, b):
    if os.path.normcase(os.path.realpath(a)) == os.path.normcase(os.path.realpath(b)): return True
    return os.path.isdir(a) and os.path.isdir(b) and os.path.samefile(a, b)


def plan(plates, out, opt):
    """Everything decided before Blender starts: the ratios, the frames, the stamps. Raises Refused or Failed."""
    single = os.path.isfile(os.path.join(plates, PS.RECORD))
    if same_folder(plates, out) or single and same_folder(os.path.dirname(plates), out):
        raise Refused('the out folder is the plates folder: plates of two looks must not share a folder')
    folders = shot_folders(plates, opt['shots'].split(',') if opt.get('shots') else None)
    sources = [plates] + ([] if single else [os.path.join(plates, n) for n in os.listdir(plates) if holds_plates(os.path.join(plates, n))])      # a look's own out folder may stand beside the shots
    for dest in [out] + [os.path.join(out, name) for name, _ in folders]:
        if any(same_folder(dest, src) for src in sources): raise Refused('the out folder %s points to source plates' % dest)
    T, tname, tfile, default = read_theme(opt['theme'], os.getcwd()); new_m, new_l = trace_tier(T, tname, default)
    B, bname, bfile, _ = read_theme(opt.get('base') or 'ania', os.getcwd()); base_m, base_l = trace_tier(B, bname, default)
    cy = os.path.abspath(opt['cy']) if opt.get('cy') else None
    if cy and not os.path.isfile(os.path.join(cy, 'set.json')): raise Failed('--cy: no export at %s (no set.json; it is the folder cycles/export.cjs writes)' % cy)
    cyS = json.load(open(os.path.join(cy, 'set.json'), encoding='utf-8')) if cy else None; cysig = PS.set_signature(cy) if cy else None; cyfam = PS.families(cyS) if cy else None
    for what in ('check', 'yardstick'):      # a folder to measure against that is not there would measure nothing and say ok
        if opt.get(what) and not os.path.isdir(opt[what]): raise Failed('--%s: no folder at %s' % (what, os.path.abspath(opt[what])))
    fa, _, fb = (opt.get('frames') or ':').partition(':')
    try: fa = int(fa) if fa else 0; fb = int(fb) if fb else None; step = int(opt.get('step', 1)); assert step >= 1 and fa >= 0
    except Exception: raise Failed('--frames=a:b and --step=n take frame numbers within the shot (0 is its first frame)')
    shots = []; lights = {}; fams = {}; unmeasured = set(); strangers = set(new_l); notes = []; total = missing = 0
    for name, d in folders:
        R = json.load(open(os.path.join(d, PS.RECORD), encoding='utf-8')); sid = R['shot']
        if R.get('version') != 1: raise Failed('%s: %s is of a version this tool does not know' % (name, PS.RECORD))
        # ---- the plates' own record against --base
        for f, e in R['families'].items():
            bt, br = base_m.get(f, ([1, 1, 1], 0.0))
            if len(e['tints']) == 1 and not near(e['tints'][0], bt): raise Refused('%s: the plates were not traced with the theme %s (%s was traced with tint %s, %s says %s): give the plates\' own theme with --base' % (name, bname, f, e['tints'][0], bname, bt))
        for l in R['lights']:
            if l['id'] in base_l and not near(l['rgb'], base_l[l['id']]): raise Refused('%s: the plates were not traced with the theme %s (light %s was traced with colour %s, %s says %s): give the plates\' own theme with --base' % (name, bname, l['id'], l['rgb'], bname, base_l[l['id']]))
        # ---- with --cy: nothing but tints and light colours may differ from what the plates were traced from
        if cy:
            for part, what in PS.SET_PARTS.items():
                if cysig[part] != R['set'][part]:
                    more = ' (if only its antialiasing differs: export the new look into a folder that already holds the first export\'s tex files, export.cjs then keeps them)' if part == 'tex' else ''
                    raise Refused('%s: the export %s changes %s against what the plates were traced from: that needs a trace%s' % (name, cy, what, more))
            if not os.path.isfile(os.path.join(cy, 'shots', sid + '.json')): raise Failed('--cy: the export %s has no shot %s' % (cy, sid))
            SH = json.load(open(os.path.join(cy, 'shots', sid + '.json'), encoding='utf-8'))
            inputs = plate_inputs.expected(cy, SH)
            if SH['n'] != R['n'] or SH['f0'] != R['f0']: raise Refused('%s: in the export %s the shot runs over other frames (%d from %d) than when the plates were traced (%d from %d)' % (name, cy, SH['n'], SH['f0'], R['n'], R['f0']))
            slots = np.memmap(os.path.join(cy, 'shots', sid + '.bin'), np.float32, 'r').reshape(SH['n'], SH['slots'], 20)
        # ---- materials: the ratio of the new tint to the one traced
        for f, e in sorted(R['families'].items()):
            if cy:
                c = cyfam.get(f)
                if c is None: continue
                nt, nr = (c['tints'][0] if len(c['tints']) == 1 else None), (c['rshifts'][0] if len(c['rshifts']) == 1 else None)
                if f in new_m and nt is not None and not near(nt, new_m[f][0]): raise Refused('%s: the export %s was not made with the theme %s (%s has tint %s there, the theme says %s)' % (name, cy, tname, f, nt, new_m[f][0]))
            else: nt, nr = new_m.get(f, ([1, 1, 1], 0.0))
            ot = e['tints'][0] if len(e['tints']) == 1 else None; orr = e['rshifts'][0] if len(e['rshifts']) == 1 else None
            if nr is None or orr is None or abs(nr - orr) > 1e-9: raise Refused('%s: the theme %s changes the roughness of %s (%s traced, %s wanted): how a surface scatters light cannot be changed after the trace' % (name, tname, f, orr, nr))
            if nt is None or ot is None:
                if nt != ot: raise Refused('%s: meshes of %s carry different tints in one set: a single mask cannot recolour them' % (name, f))
                continue
            if near(nt, ot): continue
            if f == 'glass' or (f in PS.REFUSED and not opt.get('allow-unproven')): raise Refused('%s: the theme %s tints %s: %s. Trace it' % (name, tname, f, PS.REFUSED[f]))
            if any(o <= 1e-9 and n > 1e-9 for o, n in zip(ot, nt)): raise Refused('%s: %s was traced with a tint that has a channel at 0 (%s): nothing is left in the plate to bring back' % (name, f, ot))
            ratio = [n / o if o > 1e-9 else 1.0 for o, n in zip(ot, nt)]
            if f in fams and not near(fams[f]['ratio'], ratio): raise Refused('%s: %s was traced with another tint than in the shots before it: make the variant shot by shot' % (name, f))
            fams[f] = dict(name=f, layer=e.get('layer', 'mask_' + f), ratio=ratio, old=ot, new=nt, marked=bool(e.get('marked')))
            if f not in PS.PROVEN: unmeasured.add(f)
        # ---- lights
        for l in R['lights']:
            strangers.discard(l['id'])
            if cy:
                c = next((x for x in cyS['lights'] if x['id'] == l['id']), None); nrgb = [float(x) for x in (c or {}).get('rgb', [1, 1, 1])[:3]]
            elif l['id'] in new_l: nrgb = new_l[l['id']]
            elif l['id'] in base_l: raise Refused('%s: the theme %s leaves light %s to the set\'s own colour, which the plates (traced with %s, which colours it) do not record: give --cy=<an export under %s>' % (name, tname, l['id'], bname, tname))
            else: nrgb = l['rgb']
            if near(nrgb, l['rgb']): continue
            if any(o <= 1e-9 and n > 1e-9 for o, n in zip(l['rgb'], nrgb)): raise Refused('%s: light %s was traced with a colour that has a channel at 0 (%s): nothing is left in its pass to bring back' % (name, l['id'], l['rgb']))
            mul = [n / o if o > 1e-9 else 1.0 for o, n in zip(l['rgb'], nrgb)]
            if l['id'] in lights and not near(lights[l['id']]['mul'], mul): raise Refused('%s: light %s was traced with another colour than in the shots before it: make the variant shot by shot' % (name, l['id']))
            lights[l['id']] = dict(id=l['id'], layer=l['layer'], mul=mul, old=l['rgb'], new=nrgb)
        # ---- frames
        last = R['n'] - 1 if fb is None else min(fb, R['n'] - 1); frames = []
        for k in range(fa, last + 1, step):
            total += 1; fr = R['frames'].get(str(k)); e = os.path.join(d, 'f_%05d' % k)
            ok = fr and whole(e + PS.PASSES_EXT, 20000) and whole(e + '.exr', 5000) and os.path.isfile(e + '.h') and open(e + '.h').read().strip() == fr['hash']
            if not ok: missing += 1; continue
            if cy:
                if not plate_inputs.matches(e, inputs[k]): raise Refused('%s frame %d: a picture or light changed: that needs a trace' % (name, k))
                if PS.frame_signature(np.asarray(slots[k], np.float32), len(cyS['lights'])) != fr['slots']: raise Refused('%s frame %d: in the export %s the camera, a light or a mesh is not where the plate was traced (a moved light or thing needs a trace)' % (name, k, cy))
                stamp = SH['hash'][k]
            else: stamp = None
            frames.append(dict(k=k, base_hash=fr['hash'], stamp=stamp, inputs=plate_inputs.recorded(e)))
        shots.append(dict(name=name, shot=sid, dir=d, out=os.path.join(out, name), check=os.path.join(os.path.abspath(opt['check']), name) if opt.get('check') else None,
                          yardstick=os.path.join(os.path.abspath(opt['yardstick']), name) if opt.get('yardstick') else None, frames=frames, record=dict(albedo=R['albedo'], normal=R['normal'], marks=R['marks'], glass='mask_glass' if 'glass' in R['families'] else None, codec=R.get('codec', 'DWAA'), samples=R.get('samples'), noise=R.get('noise'), scale=R.get('scale'), blender=R.get('blender'))))
    change = PS.sha(json.dumps([sorted((l['id'], l['mul']) for l in lights.values()), sorted((f['name'], f['ratio']) for f in fams.values())]))[:16]
    for s in shots:
        for f in s['frames']:
            if f['stamp'] is None: f['stamp'] = 'variant:%s:%s' % (f['base_hash'], change)
    return dict(out=out, theme=tname, theme_file=tfile, base=bname, cy=cy, lights=list(lights.values()), families=list(fams.values()), unmeasured=sorted(unmeasured), lights_not_in_set=sorted(strangers),
                allow_marks=bool(opt.get('allow-marks')), marks_limit=MARKS_LIMIT, force=bool(opt.get('force')), shots=shots, total=total, missing=missing, change=change)


def main():
    t0 = time.time(); out = None
    try:
        plates, out, opt = command(sys.argv[1:]); J = plan(plates, out, opt); todo = sum(len(s['frames']) for s in J['shots'])
        head = dict(variant=J['theme'], base=J['base'], shots=len(J['shots']), lights={l['id']: [round(x, 4) for x in l['mul']] for l in J['lights']}, materials={f['name']: [round(x, 4) for x in f['ratio']] for f in J['families']})
        if opt.get('plan'):
            print(json.dumps(dict(ok=True, plan=True, unchanged=not J['lights'] and not J['families'], frames=todo, missing=J['missing'], total=J['total'], unmeasured=J['unmeasured'], lights_not_in_set=J['lights_not_in_set'], marked=sorted(f['name'] for f in J['families'] if f['marked']), **head))); return 0
        if not J['lights'] and not J['families']:
            print(json.dumps(dict(ok=True, unchanged=True, frames=0, note='the theme %s changes nothing that is traced against %s: the plates are its plates as they are' % (J['theme'], J['base']), **head))); return 0
        if not todo: raise Failed('no frame with passes in %s for the frames asked (%d frames, none traced with --passes)' % (plates, J['total']))
        import settings, subprocess
        try: blender = settings.blender({'blender': opt.get('blender')})
        except RuntimeError as e: raise Failed(str(e))
        os.makedirs(out, exist_ok=True); job = os.path.join(out, 'variant.job.json'); res = os.path.join(out, 'variant.result.json'); log = os.path.join(out, 'variant.log')
        json.dump(J, open(job, 'w'), indent=1)
        if os.path.exists(res): os.remove(res)
        p = subprocess.Popen([blender, '-b', '--factory-startup', '--python-exit-code', '1', '-P', os.path.abspath(__file__), '--', '--worker=' + job], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace')
        last = 0
        with open(log, 'w', encoding='utf-8') as lf:
            for line in p.stdout:
                lf.write(line)
                if line.startswith('@progress') and time.time() - last > 5: say(line.strip()); last = time.time()
        p.wait()
        if not os.path.exists(res): raise Failed('Blender ended (exit %s) without a result: see %s' % (p.returncode, log))
        W = json.load(open(res))
        if W.get('refused'): raise Refused(W['refused'])
        if W.get('error'): raise Failed(W['error'] + ' (see %s)' % log)
        detail = os.path.join(out, 'variant.json'); json.dump(dict(plan=J, result=W), open(detail, 'w'), indent=1)
        line = dict(ok=not W['failed'], frames=W['made'], copied=W['copied'], skipped=W['skipped'], missing=J['missing'], failed=len(W['failed']), **head, unmeasured=J['unmeasured'], lights_not_in_set=J['lights_not_in_set'],
                    marks_allowed=J['allow_marks'], marks_in_view=W.get('marks_in_view', {}), for_the_page=bool(J['cy']), checked=len(W['checks']), unchecked=len(W.get('unchecked', [])), seconds=round(time.time() - t0, 1), detail=detail)
        if W['checks']:
            w = min(W['checks'], key=lambda c: c['variant_vs_true']['frame']['film']); line['worst'] = dict(psnr_film=w['variant_vs_true']['frame']['film'], psnr_colour=w['variant_vs_true']['frame']['colour'], frame='%s/f_%05d' % (w['shot'], w['k']))
            line['mean_psnr_film'] = round(float(np.mean([c['variant_vs_true']['frame']['film'] for c in W['checks']])), 2)
        if W['failed']: line['error'] = '%d frames not made, the first: %s' % (len(W['failed']), W['failed'][0])
        print(json.dumps(line)); return 0 if not W['failed'] else 1
    except Refused as e:
        say('VARIANT REFUSED', e); print(json.dumps(dict(refused=str(e)))); return 2
    except Failed as e:
        say('VARIANT FAILED', e); print(json.dumps(dict(error=str(e)[:1200]))); return 1


# ================================================================== the Blender side: the pictures
def worker(job_file):
    import bpy, shutil
    J = json.load(open(job_file)); out = J['out']; res = os.path.join(out, 'variant.result.json'); t0 = time.time(); tmp = os.path.join(out, '_variant_tmp'); os.makedirs(tmp, exist_ok=True)
    def done(r): json.dump(r, open(res + '.tmp', 'w'), indent=1); os.replace(res + '.tmp', res); shutil.rmtree(tmp, ignore_errors=True)
    try:
        sc = bpy.context.scene; ims = sc.render.image_settings; sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'; sc.render.resolution_percentage = 100
        def fmt(depth, codec):
            try: ims.media_type = 'IMAGE'
            except Exception: pass
            ims.file_format = 'OPEN_EXR'; ims.color_mode = 'RGB'; ims.color_depth = depth; ims.exr_codec = codec
        # ---- the compositor: one Denoise node, fed with one pass at a time and the frame's own albedo and normal guides
        if hasattr(sc, 'compositing_node_group'):               # Blender 5
            tree = bpy.data.node_groups.new('variant', 'CompositorNodeTree'); sc.compositing_node_group = tree
            tree.interface.new_socket(name='Image', in_out='OUTPUT', socket_type='NodeSocketColor'); go = tree.nodes.new('NodeGroupOutput')
        else:                                                   # Blender 4.2 to 4.5 (untested)
            sc.use_nodes = True; tree = sc.node_tree; tree.nodes.clear(); go = tree.nodes.new('CompositorNodeComposite')
        dn = tree.nodes.new('CompositorNodeDenoise'); tree.links.new(dn.outputs[0], go.inputs[0]); feed = {}
        if 'HDR' in dn.inputs: dn.inputs['HDR'].default_value = True
        elif hasattr(dn, 'use_hdr'): dn.use_hdr = True
        try: dn.inputs['Quality'].default_value = 'High'          # as the plates' own denoise (render.py leaves Cycles at its default, high)
        except Exception: pass
        print('denoise node:', {i.name: (i.default_value if i.type in ('MENU', 'BOOLEAN') else '') for i in dn.inputs}, flush=True)
        def give(socket, a, data=False):
            """A picture (h, w, 3), top row first, as the image that feeds one input of the Denoise node."""
            h, w = a.shape[:2]; e = feed.get(socket)
            if e is None or tuple(e[0].size) != (w, h):
                if e: bpy.data.images.remove(e[0])
                im = bpy.data.images.new('variant ' + socket, w, h, alpha=True, float_buffer=True, is_data=data)
                if e is None: nd = tree.nodes.new('CompositorNodeImage'); tree.links.new(nd.outputs[0], dn.inputs[socket])
                else: nd = e[1]
                nd.image = im; e = feed[socket] = (im, nd)
            px = np.ones((h, w, 4), np.float32); px[..., :3] = a[::-1]; e[0].pixels.foreach_set(px.ravel()); e[0].update()
        def denoised(a):
            """One pass, float32 (h, w, 3), denoised with the guides given before."""
            h, w = a.shape[:2]; give('Image', a); sc.render.resolution_x, sc.render.resolution_y = w, h; fmt('32', 'ZIP'); f = os.path.join(tmp, 'dn.exr'); sc.render.filepath = f
            if os.path.exists(f): os.remove(f)
            bpy.ops.render.render(write_still=True); d = PS.read(f, PS.layers(f), '', 3)
            if d.shape[:2] != (h, w) or not np.isfinite(d).all(): raise IOError('a denoised pass is not a whole picture')
            return d
        outimg = {}
        def write_plate(a, path, codec):
            """Scene-linear float32 (h, w, 3), top row first, as a plate: EXR, RGB, half floats, the plates' codec."""
            h, w = a.shape[:2]
            if outimg.get('size') != (w, h):
                if outimg.get('img'): bpy.data.images.remove(outimg['img'])
                outimg['img'] = bpy.data.images.new('variant plate', w, h, alpha=True, float_buffer=True); outimg['size'] = (w, h)
            px = np.ones((h, w, 4), np.float32); px[..., :3] = a[::-1]; outimg['img'].pixels.foreach_set(px.ravel()); fmt('16', codec)
            t = path[:-4] + '.tmp.exr'; outimg['img'].save_render(t, scene=sc); back = PS.read(t, PS.layers(t), '', 3)
            if back.shape != a.shape or not np.isfinite(back).all() or float(np.abs(back - a).mean()) > 0.02 * max(1e-3, float(np.abs(a).mean())): raise IOError('the plate written to %s does not read back as the picture made' % path)
            os.replace(t, path)
        fams = J['families']; lights = J['lights']; total = sum(len(s['frames']) for s in J['shots'])
        # ---- marks in view inside a tinted material: looked for in every frame before any picture is made
        marks = {}
        if fams and any(f['marked'] for f in fams):
            n = 0
            for s in J['shots']:
                for fr in s['frames']:
                    p = os.path.join(s['dir'], 'f_%05d' % fr['k'] + PS.PASSES_EXT); idx = PS.layers(p); mk = PS.read(p, idx, s['record']['marks'], 1)[..., 0]
                    for f in fams:
                        if not f['marked']: continue
                        share = float((np.clip(PS.read(p, idx, f['layer'], 1)[..., 0], 0, 1) * np.clip(mk, 0, 1)).mean())
                        if share > J['marks_limit']:
                            e = marks.setdefault(f['name'], dict(frames=0, most=0.0, at='')); e['frames'] += 1
                            if share > e['most']: e['most'] = round(share, 6); e['at'] = '%s/f_%05d' % (s['name'], fr['k'])
                    n += 1
                    if n % 50 == 0: print('@progress ' + json.dumps(dict(done=0, total=total, looking=n)), flush=True)
            if marks and not J['allow_marks']:
                why = '; '.join('%s in %d of %d frames (most in %s: %.2f %% of the frame)' % (f, e['frames'], total, e['at'], 100 * e['most']) for f, e in sorted(marks.items()))
                return done(dict(refused='inked or cut marks are in view inside a tinted material: %s. In the render lab\'s test a mark kept its old relation to the recoloured surface around it; with a theme\'s tint (which a trace applies to the mark too) the marks measured as well as the surface in proof/variant.cjs, on inked paper and one engraved plate. Look at a frame, then trace these or accept it with --allow-marks' % why))
        # ---- the frames
        made = copied = skipped = 0; failed = []; checks = []; unchecked = []; dn_s = 0.0; n = 0
        for s in J['shots']:
            os.makedirs(s['out'], exist_ok=True); rec = s['record']; seen = {}
            for fr in s['frames']:
                n += 1; k = fr['k']; b = os.path.join(s['dir'], 'f_%05d' % k); o = os.path.join(s['out'], 'f_%05d' % k); p = b + PS.PASSES_EXT
                try:
                    identity = (fr['base_hash'], fr['inputs'])
                    there = whole(o + '.exr', 5000) and os.path.isfile(o + '.q') and os.path.isfile(o + '.h') and open(o + '.h').read().strip() == fr['stamp'] and plate_inputs.matches(o, fr['inputs'])
                    if there and not J['force']: skipped += 1; seen.setdefault(identity, o)
                    else:
                        q = dict(tier='variant', variant=dict(theme=J['theme'], base=J['base'], made_from=fr['base_hash'], lights={l['id']: l['mul'] for l in lights}, materials={f['name']: f['ratio'] for f in fams}, marks_allowed=J['allow_marks'], change=J['change'], tool='cycles/variant.py 1'),
                                 samples=rec['samples'], noise=rec['noise'], scale=rec['scale'], blender=bpy.app.version_string, traced_with=rec['blender'], at=time.strftime('%Y-%m-%dT%H:%M:%S'))
                        for e in ('.h', '.q', '.inputs'):       # the stamp goes first: a frame half made is not a frame
                            if os.path.exists(o + e): os.remove(o + e)
                        twin = seen.get(identity)
                        if twin and whole(twin + '.exr', 5000): shutil.copyfile(twin + '.exr', o + '.tmp.exr'); os.replace(o + '.tmp.exr', o + '.exr'); copied += 1      # a hold: the same picture
                        elif fr['stamp'] == fr['base_hash'] and whole(b + '.exr', 5000): shutil.copyfile(b + '.exr', o + '.tmp.exr'); os.replace(o + '.tmp.exr', o + '.exr'); copied += 1; q['variant']['same_as_traced'] = True      # the export says nothing in this frame changed
                        else:
                            idx = PS.layers(p); X = PS.read(b + '.exr', PS.layers(b + '.exr'), '', 3).astype(np.float32)      # the plate: Cycles' own denoised picture
                            if lights: give('Albedo', PS.read(p, idx, rec['albedo'], 3)); give('Normal', PS.read(p, idx, rec['normal'], 3), True)
                            for l in lights:
                                t = time.time(); X += denoised(PS.read(p, idx, l['layer'], 3)) * (np.array(l['mul'], np.float32) - 1); dn_s += time.time() - t
                            if fams:
                                F = np.ones_like(X)
                                for f in fams: F += np.clip(PS.read(p, idx, f['layer'], 1), 0, 1) * (np.array(f['ratio'], np.float32) - 1)
                                X *= F
                            write_plate(np.clip(np.nan_to_num(X, nan=0.0, posinf=6e4, neginf=0.0), 0, 6e4), o + '.exr', rec['codec']); made += 1
                        if fr['inputs'] is not None: open(o + '.inputs', 'w').write(fr['inputs'])
                        open(o + '.q', 'w').write(json.dumps(q)); open(o + '.h', 'w').write(fr['stamp']); seen[identity] = o
                    # ---- measured against a true trace of the same frame, when one is given
                    true = os.path.join(s['check'], 'f_%05d.exr' % k) if s['check'] else None
                    if true and not whole(true, 5000): unchecked.append('%s/f_%05d' % (s['name'], k))      # asked to be measured and nothing to measure against: said in the line, not passed over
                    if true and whole(true, 5000):
                        idx = PS.layers(p); V = PS.read(o + '.exr', PS.layers(o + '.exr'), '', 3); T = PS.read(true, PS.layers(true), '', 3); B = PS.read(b + '.exr', PS.layers(b + '.exr'), '', 3)
                        if T.shape != V.shape: raise IOError('%s is not the size of the variant' % true)
                        Y = None; y = os.path.join(s['yardstick'], 'f_%05d.exr' % k) if s['yardstick'] else None
                        if y and os.path.isfile(y): Y = PS.read(y, PS.layers(y), '', 3)
                        reg = {'frame': None}; glass = PS.read(p, idx, rec['glass'], 1)[..., 0] > .5 if rec['glass'] else None; mk = PS.read(p, idx, rec['marks'], 1)[..., 0]
                        for f in fams:
                            m = PS.read(p, idx, f['layer'], 1)[..., 0]; reg['in_' + f['name']] = m > .5
                            if glass is not None: reg[f['name'] + '_through_glass'] = (m > .5) & glass; reg['glass_without_' + f['name']] = glass & (m < .05)
                            if f['marked']: reg['marks_in_' + f['name']] = (m > .5) & (mk > .25)
                        pic = {nm: (PS.view(a, True), PS.view(a, False)) for nm, a in (('V', V), ('T', T), ('B', B)) + ((('Y', Y),) if Y is not None else ())}
                        def cmp(a, c): return {r: dict(film=PS.psnr(pic[a][0], pic[c][0], m), colour=PS.psnr(pic[a][1], pic[c][1], m)) for r, m in reg.items() if m is None or m.any()}
                        c = dict(shot=s['name'], k=k, share={r: round(float(m.mean()), 5) for r, m in reg.items() if m is not None}, variant_vs_true=cmp('V', 'T'), untinted_vs_true=cmp('B', 'T'))
                        if Y is not None: c['true_vs_second_true'] = cmp('T', 'Y'); c['variant_vs_second_true'] = cmp('V', 'Y')
                        checks.append(c)
                except Exception as e:
                    failed.append('%s/f_%05d: %s' % (s['name'], k, str(e)[:300])); print('FAILED', failed[-1], flush=True)
                print('@progress ' + json.dumps(dict(done=n, total=total)), flush=True)
        done(dict(made=made, copied=copied, skipped=skipped, failed=failed, checks=checks, unchecked=unchecked, marks_in_view=marks, seconds=round(time.time() - t0, 1), denoise_seconds=round(dn_s, 1)))
    except Exception as e:
        import traceback; traceback.print_exc(); done(dict(error='%s: %s' % (type(e).__name__, str(e)[:600])))


if __name__ == '__main__':
    wk = next((a for a in sys.argv if a.startswith('--worker=')), None)
    if wk and '--' in sys.argv and sys.argv.index(wk) > sys.argv.index('--'): worker(wk.split('=', 1)[1])
    else: sys.exit(main())
