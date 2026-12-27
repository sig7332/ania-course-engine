"""What cycles/variant.py shares between its two sides (the plain Python side that plans and refuses, and the side that runs
inside Blender and makes the pictures), and what it shares with the passes mode of cycles/render.py.

Nothing here is run on its own. It needs only the standard library and NumPy; the functions that read EXR files need
Blender's own image library (OpenImageIO) and are called only inside Blender.

    set_signature(cy)            what a look may not change in an export: geometry, marked textures, every mesh and its material
                                 (its tint left out), every light's description (its colour left out). cycles/render.py --passes
                                 writes the same signature into <shot>/passes.json (its lines are a copy of these: render.py
                                 travels alone to a rented machine and cannot import this file; proof/variant.cjs holds the two
                                 together).
    slots_signature(cy, shot, k) the camera, the lights that are on and the meshes in view in one frame, as render.py reads them.
    families(set_json)           {family: {tints, rshifts, marked}} of an export's set.json, as render.py records them.
    view(lin, mono), psnr(a, b)  the picture as the page shows a plate, and the error between two such pictures. From the render
                                 lab (lab/labio.py), so the figures can be laid beside the lab's.
    layers(path), read(...)      the passes of a multilayer EXR by name (inside Blender).
"""
import hashlib, json, os
import numpy as np

# ---------------------------------------------------------------- names: one place for what render.py writes and variant.py reads
RECORD = 'passes.json'                  # <shot>/passes.json, written by render.py --passes
PASSES_EXT = '.passes.exr'              # f_<k>.passes.exr beside f_<k>.exr
NO_MASK = ('emit', 'backdrop', 'haze', 'tint')
# A theme names materials as world.js mat() does; the path tracer's library (render.py MATS) calls one of them otherwise.
THEME_TO_FAMILY = {'ink': 'inkblack'}
# What the mask method was measured on (the lab's single frames and proof/variant.cjs): a metal and a matt paper.
PROVEN = ('brass', 'paper')
# The same kind of surface as a proven one (a metal, or a matt surface whose colour is its diffuse colour), not measured itself.
ALIKE = ('blued', 'brushed', 'black', 'card', 'manila', 'inkblack', 'string', 'concrete', 'wall')
# Refused: glass (its tint is what passes through, once per pane the light and the eye cross: a coverage mask cannot count
# that for the light); floor (polished: what it mirrors is not coloured by its base colour, the mask would colour it).
REFUSED = {'glass': 'its tint colours what passes through it, once for every pane crossed by the eye and by the light; a coverage mask cannot follow the light',
           'floor': 'it is polished: what it mirrors does not take its colour, and a mask would colour the reflections too (not measured; --allow-unproven lets it through)'}


def sha(*parts):
    h = hashlib.sha1()
    for x in parts: h.update(x if isinstance(x, bytes) else str(x).encode('utf-8'))
    return h.hexdigest()


def _strip(d, *keys): return {k: v for k, v in d.items() if k not in keys}


def set_signature(cy):
    """{geoms, tex, defs, lights}: four hashes of an export (the folder cycles/export.cjs writes). The tint of a material and the
    colour of a light are left out: they are what a look may change. A roughness shift is NOT left out: it needs a trace."""
    S = json.load(open(os.path.join(cy, 'set.json'), encoding='utf-8'))
    tex = sorted({d['mat']['tex'] for d in S['defs'] if d['mat'].get('tex')})
    return dict(geoms=sha(*[sha(g['id'], g['pos'], g['idx'], g.get('uv') or '', g.get('nor') or '') for g in S['geoms']]),
                tex=sha(*[t + ':' + sha(open(os.path.join(cy, 'tex', t + '.png'), 'rb').read()) for t in tex]),
                defs=sha(json.dumps([dict(name=d.get('name'), g=d['g'], n=d['n'], mat=_strip(d['mat'], 'tint')) for d in S['defs']], sort_keys=True)),
                lights=sha(json.dumps([_strip(l, 'rgb') for l in S['lights']], sort_keys=True)))


SET_PARTS = dict(geoms='the geometry of the set', tex='a marked texture (words or marks on a surface)', defs='a mesh or its material (other than its tint)',
                 lights='a light (other than its colour)')


def frame_signature(fr, lights):
    """The hash of one frame's slots, (slots, 20) float32: the camera, the lights that are on, the meshes in view. A hidden mesh
    is not traced and its slot may hold anything (two exports of one film differ there), so it is left out, as export.cjs
    leaves it out of the frame's hash. The same lines are in cycles/render.py (_slots_signature)."""
    vis = fr[1 + lights:, 16] > .002
    return sha(fr[0].tobytes(), *[fr[1 + i].tobytes() if fr[1 + i, 16] > 0 else b'off' for i in range(lights)], vis.tobytes(), fr[1 + lights:][vis].tobytes())


def slots_signature(cy, shot, k):
    """frame_signature of frame k of a shot of an export, read as render.py reads it."""
    SH = json.load(open(os.path.join(cy, 'shots', shot + '.json'), encoding='utf-8')); n, ns = SH['n'], SH['slots']
    nl = len(json.load(open(os.path.join(cy, 'set.json'), encoding='utf-8'))['lights'])
    data = np.memmap(os.path.join(cy, 'shots', shot + '.bin'), np.float32, 'r').reshape(n, ns, 20)
    return frame_signature(np.asarray(data[k], np.float32), nl)


def families(S):
    """{family: {tints: [[r, g, b]], rshifts: [..], marked: n}} of a set.json: the tint and the roughness shift each material
    family was exported with (one of each, unless the film's own code gave some meshes another), and how many of its meshes
    carry marks."""
    out = {}
    for d in S['defs']:
        m = d['mat']
        if m.get('m') in NO_MASK: continue
        e = out.setdefault(m['m'], dict(tints=[], rshifts=[], marked=0)); t = [float(x) for x in m.get('tint', [1, 1, 1])[:3]]; r = float(m.get('rshift', 0))
        if t not in e['tints']: e['tints'].append(t)
        if r not in e['rshifts']: e['rshifts'].append(r)
        if m.get('tex'): e['marked'] += 1
    return out


# ---------------------------------------------------------------- the picture as the page shows a plate (from lab/labio.py)
_AIN = np.array([[0.59719, 0.35458, 0.04823], [0.07600, 0.90834, 0.01566], [0.02840, 0.13383, 0.83777]], np.float32)
_AOUT = np.array([[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]], np.float32)


def view(lin, mono=True, exposure=1.0):
    """Scene-linear (h, w, 3) to the 8 bit picture of the page (page/engine.js): exposure 1, three.js ACES filmic tone mapping,
    black and white as the mean of the channels when mono (the default theme, saturation 0), sRGB, contrast +0.06. Bloom, vignette
    and grain are left out: they are the same for every picture compared and the grain hides noise, so errors measured on this
    are a little stricter than what a viewer sees."""
    c = np.nan_to_num(np.asarray(lin, np.float32), nan=0.0, posinf=6e4, neginf=0.0).clip(0, 6e4) * (exposure / 0.6); c = c @ _AIN.T
    c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081); c = (c @ _AOUT.T).clip(0, 1)
    if mono: c = np.repeat(c.mean(-1, keepdims=True), 3, -1)
    c = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055); c = ((c - 0.5) / (1 - 0.06) + 0.5).clip(0, 1)
    return (c * 255 + 0.5).astype(np.uint8)


def psnr(a, b, mask=None):
    """PSNR in dB between two 8 bit pictures, over the whole frame or over the pixels where mask is true. None for an empty mask."""
    d = a.astype(np.float64) - b.astype(np.float64)
    if mask is not None:
        if not mask.any(): return None
        d = d[mask]
    m = float((d * d).mean()); return 99.0 if m == 0 else round(float(10 * np.log10(255 * 255 / m)), 2)


# ---------------------------------------------------------------- multilayer EXR, read with Blender's OpenImageIO
def layers(path):
    """{layer name: (part index, first channel, number of channels)} of an EXR, single part or one part per pass (Blender 5).
    'ViewLayer.Combined_lamp.R' is channel R of layer 'Combined_lamp'; a plain plate has the one layer ''."""
    import OpenImageIO as oiio
    inp = oiio.ImageInput.open(path)
    if not inp: raise IOError('cannot open ' + path + ': ' + oiio.geterror())
    out = {}; i = 0
    while inp.seek_subimage(i, 0):
        sp = inp.spec(); runs = []
        for c, ch in enumerate(sp.channelnames):
            p = ch.split('.'); name = '.'.join(p[1:-1]) if len(p) >= 3 else p[0] if len(p) == 2 else ''      # <view layer>.<pass>.<channel>, <pass>.<channel>, <channel>
            if runs and runs[-1][0] == name: runs[-1][2] += 1
            else: runs.append([name, c, 1])
        for name, c, n in runs: out.setdefault(name, (i, c, n))
        out.setdefault('\0size', (sp.width, sp.height)); i += 1
    inp.close(); return out


def read(path, index, name, channels=3):
    """Layer `name` of the file as float32 (h, w, channels), top row first. index is what layers(path) gave."""
    import OpenImageIO as oiio
    if name not in index: raise KeyError('no pass "%s" in %s (it has: %s)' % (name, path, ', '.join(sorted(k for k in index if not k.startswith('\0')))))
    part, c0, n = index[name]; inp = oiio.ImageInput.open(path); inp.seek_subimage(part, 0); sp = inp.spec()
    a = np.asarray(inp.read_image(part, 0, c0, c0 + min(n, channels), oiio.FLOAT), np.float32).reshape(sp.height, sp.width, -1); inp.close()
    return a if a.shape[-1] == channels else np.repeat(a[..., :1], channels, -1) if channels > 1 and a.shape[-1] == 1 else a
