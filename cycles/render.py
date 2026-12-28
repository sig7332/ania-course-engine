"""Path-traces shots of an episode in Blender Cycles from files alone. Runs on any machine with Blender 4.2 or later (Windows or
Linux, GPU or CPU): nothing here knows about the episode, the page or this PC.

    blender -b -P cycles/render.py -- <cy dir> <out dir> <shots: a,b,c | all> [--frames=a:b] [--samples=64] [--step=1]
                                       [--scale=100] [--device=OPTIX|CUDA|HIP|METAL|CPU] [--noise=0.02] [--mblur] [--budget=minutes]
                                       [--times=12.5,40.2]

<cy dir> is written by cycles/export.cjs from the episode's page and is self-contained:
    set.json            every mesh of the world (geometry, library material, instance count), the lights, the textures' names
    tex/<id>.png        textures that carry words or marks (black on white: white is the bare surface)
    assets/             pictures the materials use (concrete scans, the valley behind the window)
    shots/<id>.json     frame range and, per frame, a hash of everything visible in it
    shots/<id>.bin      per frame, 20 float32 per slot: world matrix, then a, b, c, d (camera, lights, meshes; see cast/world.js)
Output: <out dir>/<shot>/f_<k>.exr (k counts from the shot's first frame), scene-linear half floats, and f_<k>.h with the hash
the frame was rendered from. A frame whose .h equals the hash in shots/<id>.json is skipped, so a stopped job continues, a changed
shot renders only the frames that changed, and several machines can share a shot by frame range. times.json records the seconds.
three.js (x, y up, z) becomes Blender (x, -z, y up); vertices stay in three's space and every matrix is turned on the way in.
"""
import bpy, json, math, os, sys, time, base64
import numpy as np
from mathutils import Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
pos = [a for a in argv if not a.startswith('--')]; opt = dict((a[2:].split('=') + [True])[:2] for a in argv if a.startswith('--'))
CY, OUT, WANT = os.path.abspath(pos[0]), os.path.abspath(pos[1]), pos[2] if len(pos) > 2 else "all"
SAMPLES = int(opt.get('samples', 64)); STEP = int(opt.get('step', 1)); SCALE = int(opt.get('scale', 100)); DEVICE = opt.get('device', 'OPTIX'); NOISE = float(opt.get('noise', 0.02)); BUDGET = float(opt.get('budget', 0)) * 60
T00 = time.time(); SET = json.load(open(os.path.join(CY, 'set.json')))
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene
C4 = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]], np.float64)

# ------------------------------------------------------------------ node helpers
def new_mat(name): m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear(); return m, nt
def N(nt, kind, **kw):
    n = nt.nodes.new(kind)
    for k, v in kw.items(): setattr(n, k, v)
    return n
def S(sock, v, nt=None):
    if isinstance(v, (int, float)): sock.default_value = v
    elif isinstance(v, tuple): sock.default_value = v if len(v) == len(sock.default_value) else tuple(v) + (1,)
    else: nt.links.new(v, sock)
def Mth(nt, op, a, b=None, c=None, clamp=False):
    n = nt.nodes.new('ShaderNodeMath'); n.operation = op; n.use_clamp = clamp
    for i, x in enumerate((a, b, c)):
        if x is not None: S(n.inputs[i], x, nt)
    return n.outputs[0]
def mixc(nt, f, a, b, kind='MIX'):
    n = nt.nodes.new('ShaderNodeMix'); n.data_type = 'RGBA'; n.blend_type = kind; S(n.inputs[0], f, nt); S(n.inputs[6], a, nt); S(n.inputs[7], b, nt); return n.outputs[2]
def ramp(nt, x, a, b):                                    # x mapped from [a, b] to [0, 1], clamped
    n = nt.nodes.new('ShaderNodeMapRange'); S(n.inputs[0], x, nt); n.inputs[1].default_value = a; n.inputs[2].default_value = b; return n.outputs[0]
def ocoord(nt, scale=(1, 1, 1), rot=(0, 0, 0)):
    tc = N(nt, 'ShaderNodeTexCoord'); mp = N(nt, 'ShaderNodeMapping'); mp.inputs['Scale'].default_value = scale; mp.inputs['Rotation'].default_value = rot; nt.links.new(tc.outputs['Object'], mp.inputs[0]); return mp.outputs[0]
def noise(nt, vec, scale, detail=2.0, rough=.5):
    n = N(nt, 'ShaderNodeTexNoise'); n.inputs['Scale'].default_value = scale; n.inputs['Detail'].default_value = detail; n.inputs['Roughness'].default_value = rough; nt.links.new(vec, n.inputs['Vector']); return n.outputs[0]
IMG = {}
def image(path, cs='sRGB'):
    if path not in IMG: IMG[path] = bpy.data.images.load(path); IMG[path].colorspace_settings.name = cs
    return IMG[path]
def boxtex(nt, f, vec, cs='sRGB'):
    n = N(nt, 'ShaderNodeTexImage'); n.image = image(os.path.join(CY, 'assets', f), cs); n.projection = 'BOX'; n.projection_blend = .25; nt.links.new(vec, n.inputs[0]); return n.outputs[0]
def bump(nt, height, strength, dist=.001):
    b = N(nt, 'ShaderNodeBump'); b.inputs['Strength'].default_value = strength; b.inputs['Distance'].default_value = dist; nt.links.new(height, b.inputs['Height']); return b.outputs[0]
def tone(nt):                                             # each object's own grey (sheets of paper differ)
    return N(nt, 'ShaderNodeObjectInfo').outputs['Color']
def attr(nt, name):
    a = N(nt, 'ShaderNodeAttribute'); a.attribute_type = 'OBJECT'; a.attribute_name = name; return a.outputs['Fac']
def principled(nt, base, rough, metal=0.0, normal=None, **kw):
    p = N(nt, 'ShaderNodeBsdfPrincipled'); S(p.inputs['Base Color'], base, nt); S(p.inputs['Roughness'], rough, nt); S(p.inputs['Metallic'], metal, nt)
    if normal is not None: nt.links.new(normal, p.inputs['Normal'])
    for k, v in kw.items(): S(p.inputs[k], v, nt)
    return p

# ------------------------------------------------------------------ the material library. Each returns (shader output, node tree
# hooks). `mark` is the texture of a marked face: 1 bare surface, 0 ink or cut.
def m_concrete(nt, cy, mark):
    v = ocoord(nt, (.9, .9, .9)); d = boxtex(nt, 'concrete_floor_worn_001_diff.jpg', v); h = boxtex(nt, 'concrete_floor_worn_001_disp.jpg', v, 'Non-Color'); r = boxtex(nt, 'concrete_floor_worn_001_rough.jpg', v, 'Non-Color')
    hsv = N(nt, 'ShaderNodeHueSaturation'); hsv.inputs['Saturation'].default_value = 0; hsv.inputs['Value'].default_value = 1.55; nt.links.new(d, hsv.inputs['Color'])
    pits = ramp(nt, noise(nt, ocoord(nt, (1, 1, 1)), 55, 3, .7), .62, .7); col = mixc(nt, pits, hsv.outputs[0], (.03, .03, .03, 1))
    return principled(nt, col, Mth(nt, 'ADD', Mth(nt, 'MULTIPLY', r, .35), .5), normal=bump(nt, Mth(nt, 'SUBTRACT', h, Mth(nt, 'MULTIPLY', pits, .6)), .5, .003))
def m_floor(nt, cy, mark):
    v = ocoord(nt, (.35, .35, .35)); d = boxtex(nt, 'concrete_floor_worn_001_diff.jpg', v); h = boxtex(nt, 'concrete_floor_worn_001_disp.jpg', v, 'Non-Color'); r = boxtex(nt, 'concrete_floor_worn_001_rough.jpg', v, 'Non-Color')
    hsv = N(nt, 'ShaderNodeHueSaturation'); hsv.inputs['Saturation'].default_value = 0; hsv.inputs['Value'].default_value = .5; nt.links.new(d, hsv.inputs['Color'])
    return principled(nt, hsv.outputs[0], Mth(nt, 'ADD', Mth(nt, 'MULTIPLY', r, .45), .12), normal=bump(nt, h, .25, .002))
def m_wall(nt, cy, mark):
    v = ocoord(nt, (.4, .4, .4)); d = boxtex(nt, 'concrete_wall_003_diff.jpg', v); h = boxtex(nt, 'concrete_wall_003_disp.jpg', v, 'Non-Color')
    hsv = N(nt, 'ShaderNodeHueSaturation'); hsv.inputs['Saturation'].default_value = 0; hsv.inputs['Value'].default_value = .55; nt.links.new(d, hsv.inputs['Color'])
    return principled(nt, hsv.outputs[0], .85, normal=bump(nt, h, .6, .004))
def m_blued(nt, cy, mark):
    v = ocoord(nt); n1 = noise(nt, v, 14, 3, .6); streak = noise(nt, ocoord(nt, (3, 220, 220)), 6, 2, .5)
    col = mixc(nt, n1, (.030, .034, .044, 1), (.058, .064, .080, 1)); rough = Mth(nt, 'ADD', .24, Mth(nt, 'ADD', Mth(nt, 'MULTIPLY', n1, .12), Mth(nt, 'MULTIPLY', streak, .08))); nor = bump(nt, streak, .04, .0002)
    if mark is not None:                                   # the cut shows bright bare steel
        cut = Mth(nt, 'SUBTRACT', 1.0, mark); col = mixc(nt, cut, col, (.62, .64, .66, 1)); rough = Mth(nt, 'ADD', Mth(nt, 'MULTIPLY', rough, mark), Mth(nt, 'MULTIPLY', cut, .34)); nor = bump(nt, mark, .9, .0006)
    return principled(nt, col, rough, 1.0, normal=nor)
def m_brushed(nt, cy, mark):
    streak = noise(nt, ocoord(nt, (2, 400, 400)), 8, 3, .6); n1 = noise(nt, ocoord(nt), 9, 2, .5)
    p = principled(nt, mixc(nt, n1, (.50, .51, .52, 1), (.66, .67, .68, 1)), Mth(nt, 'ADD', .26, Mth(nt, 'MULTIPLY', streak, .16)), 1.0, normal=bump(nt, streak, .06, .0002)); p.inputs['Anisotropic'].default_value = .55; return p
def m_black(nt, cy, mark):
    n1 = noise(nt, ocoord(nt), 30, 3, .6); return principled(nt, (.012, .012, .013, 1), Mth(nt, 'ADD', .34, Mth(nt, 'MULTIPLY', n1, .2)), .85, normal=bump(nt, n1, .05, .0003))
def m_brass(nt, cy, mark):
    n1 = noise(nt, ocoord(nt), 22, 3, .6); streak = noise(nt, ocoord(nt, (200, 3, 200)), 5, 2, .5)
    col = mixc(nt, n1, (.72, .50, .19, 1), (.86, .64, .28, 1)); rough = Mth(nt, 'ADD', .17, Mth(nt, 'ADD', Mth(nt, 'MULTIPLY', n1, .14), Mth(nt, 'MULTIPLY', streak, .06)))
    if mark is not None: cut = Mth(nt, 'SUBTRACT', 1.0, mark); col = mixc(nt, cut, col, (.05, .04, .03, 1)); rough = Mth(nt, 'ADD', rough, Mth(nt, 'MULTIPLY', cut, .3))
    return principled(nt, col, rough, 1.0, normal=bump(nt, mark, .7, .0004) if mark is not None else None)
def paperlike(base, rough=.9):
    def f(nt, cy, mark):
        fib = noise(nt, ocoord(nt, (1, 1, 1)), 900, 2, .6); col = mixc(nt, 1.0, base + (1,), tone(nt), 'MULTIPLY')
        if mark is not None: col = mixc(nt, 1.0, col, mark, 'MULTIPLY')
        return principled(nt, col, rough, 0.0, normal=bump(nt, fib, .08, .0001), **{'Specular IOR Level': .25})
    return f
def m_glass(nt, cy, mark):
    fr = N(nt, 'ShaderNodeFresnel'); fr.inputs['IOR'].default_value = 1.5; g = N(nt, 'ShaderNodeBsdfGlossy'); g.inputs['Roughness'].default_value = .015; t = N(nt, 'ShaderNodeBsdfTransparent'); t.inputs['Color'].default_value = (.93, .93, .93, 1)
    mx = N(nt, 'ShaderNodeMixShader'); nt.links.new(Mth(nt, 'MULTIPLY', fr.outputs[0], 1.0, clamp=True), mx.inputs[0]); nt.links.new(t.outputs[0], mx.inputs[1]); nt.links.new(g.outputs[0], mx.inputs[2]); return mx
def m_emit(nt, cy, mark):
    e = N(nt, 'ShaderNodeEmission'); nt.links.new(Mth(nt, 'MULTIPLY', attr(nt, 'emit'), float(cy.get('v', 1))), e.inputs['Strength']); return e
def m_backdrop(nt, cy, mark):
    t = N(nt, 'ShaderNodeTexImage'); t.image = image(os.path.join(CY, 'assets', cy['img'])); t.extension = 'EXTEND'; e = N(nt, 'ShaderNodeEmission'); nt.links.new(t.outputs[0], e.inputs['Color']); e.inputs['Strength'].default_value = float(cy.get('v', 1)); return e
MATS = dict(concrete=m_concrete, floor=m_floor, wall=m_wall, blued=m_blued, brushed=m_brushed, black=m_black, brass=m_brass, glass=m_glass, emit=m_emit, backdrop=m_backdrop,
            paper=paperlike((.80, .79, .76)), card=paperlike((.30, .29, .27)), manila=paperlike((.62, .53, .37)), inkblack=paperlike((.012, .012, .012), .55), string=paperlike((.45, .42, .35), 1.0))
CACHE = {}
def material(cy, fading):
    key = json.dumps(cy, sort_keys=True) + ('|f' if fading else '')
    if key in CACHE: return CACHE[key]
    m, nt = new_mat(key[:60]); mark = None
    if cy.get('tex'):
        t = N(nt, 'ShaderNodeTexImage'); t.image = image(os.path.join(CY, 'tex', cy['tex'] + '.png'), 'Non-Color'); t.extension = 'EXTEND'; mark = t.outputs[0]
    sh = MATS[cy['m']](nt, cy, mark); out = sh.outputs[0]
    if fading:                                             # a solid thing still arriving: mixed with nothing by the object's own «fade»
        tr = N(nt, 'ShaderNodeBsdfTransparent'); mx = N(nt, 'ShaderNodeMixShader'); nt.links.new(attr(nt, 'fade'), mx.inputs[0]); nt.links.new(tr.outputs[0], mx.inputs[1]); nt.links.new(out, mx.inputs[2]); out = mx.outputs[0]
    nt.links.new(out, N(nt, 'ShaderNodeOutputMaterial').inputs[0]); CACHE[key] = m; return m

# ------------------------------------------------------------------ the set
f32 = lambda s: np.frombuffer(base64.b64decode(s), np.float32); u32 = lambda s: np.frombuffer(base64.b64decode(s), np.uint32)
MESH = {}
for g in SET['geoms']:
    p = f32(g['pos']).reshape(-1, 3); idx = u32(g['idx']).astype(np.int32); me = bpy.data.meshes.new('g%d' % g['id']); nt_ = len(idx) // 3
    me.vertices.add(len(p)); me.vertices.foreach_set('co', p.ravel()); me.loops.add(len(idx)); me.loops.foreach_set('vertex_index', idx); me.polygons.add(nt_); me.polygons.foreach_set('loop_start', np.arange(nt_, dtype=np.int32) * 3); me.polygons.foreach_set('loop_total', np.full(nt_, 3, np.int32)); me.polygons.foreach_set('use_smooth', np.ones(nt_, bool))
    if g.get('uv'): uv = f32(g['uv']).reshape(-1, 2); l = me.uv_layers.new(name='UVMap'); l.data.foreach_set('uv', uv[idx].ravel())
    me.update(); me.validate()
    if g.get('nor'):
        try: me.normals_split_custom_set_from_vertices(f32(g['nor']).reshape(-1, 3).tolist())
        except Exception as e: print('normals', e)
    MESH[g['id']] = me
OBJ = []                                                   # one entry per mesh slot: (object, cy, is fading now)
for d in SET['defs']:
    for i in range(max(1, d['n'])):
        ob = bpy.data.objects.new('%s.%d' % (d['name'] or 'o', len(OBJ)), MESH[d['g']]); sc.collection.objects.link(ob)
        ob['fade'] = 1.0; ob['emit'] = 1.0; OBJ.append([ob, d['mat'], None])
        if d['mat']['m'] in ('emit', 'backdrop', 'glass'): ob.visible_shadow = False
        if d['mat']['m'] == 'backdrop': ob.visible_diffuse = False
        if d['mat'].get('cam') is False: ob.visible_camera = False      # a light source that is hidden behind a lip in the real thing
# one material slot per object, linked to the object so objects that share a mesh can differ (solid, or arriving)
for ob, cy, _ in OBJ:
    if not ob.data.materials: ob.data.materials.append(None)
    ob.material_slots[0].link = 'OBJECT'
LIGHTS = []
for l in SET['lights']:
    kind = {'spot': 'SPOT', 'area': 'AREA', 'point': 'POINT'}[l['type']]; ld = bpy.data.lights.new(l['id'], kind); ob = bpy.data.objects.new(l['id'], ld); sc.collection.objects.link(ob)
    if kind == 'AREA': ld.shape = 'RECTANGLE'; ld.size = l['w']; ld.size_y = l['h']
    ob.visible_camera = False
    if l.get('glossy'): ob.visible_diffuse = False
    LIGHTS.append((ob, ld, l))
camd = bpy.data.cameras.new('cam'); cam = bpy.data.objects.new('cam', camd); sc.collection.objects.link(cam); sc.camera = cam; camd.sensor_fit = 'VERTICAL'; camd.sensor_height = 24; camd.clip_start = .02; camd.clip_end = 200
wd = bpy.data.worlds.new('w'); sc.world = wd; wd.use_nodes = True; wd.node_tree.nodes['Background'].inputs[0].default_value = (0, 0, 0, 1)

# ------------------------------------------------------------------ render settings
sc.render.engine = 'CYCLES'; cy_ = sc.cycles; prefs = bpy.context.preferences.addons['cycles'].preferences
if DEVICE != 'CPU':
    try:
        prefs.compute_device_type = DEVICE; prefs.get_devices()
        for dv in prefs.devices: dv.use = dv.type != 'CPU'
        cy_.device = 'GPU'; print('devices', [(dv.name, dv.type, dv.use) for dv in prefs.devices], flush=True)
    except Exception as e: print('no GPU device', DEVICE, e, flush=True); cy_.device = 'CPU'
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 1920, 1080, SCALE
cy_.samples = SAMPLES; cy_.use_adaptive_sampling = True; cy_.adaptive_threshold = NOISE; cy_.adaptive_min_samples = max(8, SAMPLES // 6)
cy_.use_denoising = True; cy_.denoiser = 'OPENIMAGEDENOISE'; cy_.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
try: cy_.denoising_use_gpu = DEVICE != 'CPU'; cy_.denoising_prefilter = 'ACCURATE'
except Exception: pass
cy_.max_bounces = 8; cy_.diffuse_bounces = 3; cy_.glossy_bounces = 5; cy_.transmission_bounces = 6; cy_.transparent_max_bounces = 10; cy_.caustics_reflective = False; cy_.caustics_refractive = False
cy_.sample_clamp_indirect = 6.0; cy_.blur_glossy = .6; cy_.filter_width = 1.5; cy_.use_light_tree = True
sc.render.use_persistent_data = True; sc.render.use_motion_blur = bool(opt.get('mblur')); sc.render.film_transparent = False
sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.image_settings.color_mode = 'RGB'; sc.render.image_settings.color_depth = '16'; sc.render.image_settings.exr_codec = opt.get('codec', 'DWAA')
sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'
print('set: %d objects, %d lights, built in %.1f s' % (len(OBJ), len(LIGHTS), time.time() - T00), flush=True)

def M4(a): return Matrix((C4 @ a.reshape(4, 4).T).tolist())
def apply(fr):                                             # fr: (slots, 20)
    c = fr[0]; cam.matrix_world = M4(c[:16]); camd.angle_y = math.radians(float(c[16])); camd.dof.use_dof = bool(c[18] > 0); camd.dof.focus_distance = float(c[17]); camd.dof.aperture_fstop = float(c[18]) if c[18] > 0 else 8
    for k, (ob, ld, l) in enumerate(LIGHTS):
        s = fr[1 + k]; I = float(s[16]); ob.hide_render = I <= 0; ob.matrix_world = M4(s[:16])
        if ld.type == 'AREA': ld.energy = I * 4 * l['w'] * l['h']
        else: ld.energy = I * 4 * math.pi; ld.shadow_soft_size = abs(float(s[19])); ob.visible_glossy = bool(s[19] >= 0)
        if ld.type == 'SPOT': ld.spot_size = min(math.pi, 2 * float(s[17])); ld.spot_blend = float(s[18])
    base = 1 + len(LIGHTS)
    for k, e in enumerate(OBJ):
        ob, cyd, was = e; s = fr[base + k]; fade = float(s[16])
        if fade <= 0.002:
            if not ob.hide_render: ob.hide_render = True
            continue
        if ob.hide_render: ob.hide_render = False
        ob.matrix_world = M4(s[:16]); fading = fade < .998
        if was != fading: ob.material_slots[0].material = material(cyd, fading); e[2] = fading
        if abs(ob['fade'] - fade) > 1e-4: ob['fade'] = fade
        if abs(ob['emit'] - float(s[17])) > 1e-5: ob['emit'] = float(s[17])
        t = float(s[18])
        if abs(ob.color[0] - t) > 1e-4: ob.color = (t, t, t, 1)
        ob.update_tag()

# ------------------------------------------------------------------ the shots
# (A frame whose hash equals a frame already traced, a hold, is copied, not rendered: see the loop below. This note is here and
# not in the header because the header is part of the library hash.)
# Extensions to the material library live here, after the marker, because everything above it is hashed into every frame of every
# episode (cycles/export.cjs): add NEW names or NEW keys only, never change what an existing material does without its key.
# Colour (owner, 7 Dec: an accent where the meaning depends on it). cy key rgb: [r, g, b], linear, 0..1.
#   { m: 'emit', v, rgb }       an emitter of that colour (radiance v times rgb); without rgb it is white, as before
#   { m: 'tint', rgb, rough, metal }   a plain painted or enamelled surface of that colour (rough default .5, metal default 0)
_emit_white = MATS['emit']
def m_emit_rgb(nt, cy, mark):
    e = _emit_white(nt, cy, mark)
    if cy.get('rgb'): e.inputs['Color'].default_value = tuple(float(x) for x in cy['rgb'][:3]) + (1,)
    return e
def m_tint(nt, cy, mark):
    col = tuple(float(x) for x in cy.get('rgb', [.5, .5, .5])[:3]) + (1,); n1 = noise(nt, ocoord(nt), 30, 3, .6)
    if mark is not None: col = mixc(nt, 1.0, col, mark, 'MULTIPLY')
    return principled(nt, col, Mth(nt, 'ADD', float(cy.get('rough', .5)) - .05, Mth(nt, 'MULTIPLY', n1, .1)), float(cy.get('metal', 0)))
MATS['emit'] = m_emit_rgb; MATS['tint'] = m_tint
# Haze (7 Dec, episode 1.2): the air of the room, so a beam can be seen. A mesh (any closed shape, invisible on the page) whose
# volume scatters light; it has no surface. cy { m: 'haze', v: density per metre at emit 1, g: anisotropy }. The density follows
# the slot's emit (so a shot can thicken or thin the air). It casts no shadow. Opt-in: only a job that names 'haze' meets it.
_material_base = material
def material(cy, fading):
    if cy.get('m') != 'haze': return _material_base(cy, fading)
    key = json.dumps(cy, sort_keys=True)
    if key in CACHE: return CACHE[key]
    m, nt = new_mat('haze ' + key[:50]); pv = N(nt, 'ShaderNodeVolumePrincipled'); pv.inputs['Color'].default_value = (1, 1, 1, 1); pv.inputs['Anisotropy'].default_value = float(cy.get('g', .3))
    nt.links.new(Mth(nt, 'MULTIPLY', attr(nt, 'emit'), float(cy.get('v', .05))), pv.inputs['Density']); nt.links.new(pv.outputs[0], N(nt, 'ShaderNodeOutputMaterial').inputs['Volume'])
    try: m.cycles.homogeneous_volume = True
    except Exception: pass
    try: m.cycles.volume_sampling = 'MULTIPLE_IMPORTANCE'
    except Exception: pass
    CACHE[key] = m; return m
for _ob, _cy, _ in OBJ:
    if _cy.get('m') == 'haze': _ob.visible_shadow = False
    if _cy.get('gloss') is False: _ob.visible_glossy = False          # cy key gloss: false, a light source no mirror or polish shows (many small glows over a glossy floor are noise, not picture)
# ---- outdoors (27 Dec 2026): open daylight. Everything from this line to «end of outdoors» is one section: cycles/export.cjs
# puts its hash into every slot that carries one of its materials (names in SKYMATS and OUTDOOR), so a change here traces the
# outdoor frames again and no other. Made on the page by world/outdoor.js; only a film whose set has a sky meets any of it.
#   { m: 'sky', horizon, zenith, curve, glow, shade, air, sun: { dir, rgb, power, angle } }   colours linear; dir in three's axes
#       a mesh nobody sees: while its slot is in view its sky lights the scene, its sun is on and the distance fades into its
#       air; the slot's emit is the strength of the day (1 as written). Two skies in one set: the first one in view counts.
#   { m: 'water' }  clear water with ripples; the slot's last number is its clock, in seconds
#   stone, rock, gold, copper, bronze, verdigris: library materials like the others (a theme may tint them); surfaces in metres
def _var(nt, scale=1.0):                                   # the object's own place in the pattern, so equal blocks do not look equal
    tc = N(nt, 'ShaderNodeTexCoord'); r = N(nt, 'ShaderNodeObjectInfo').outputs['Random']; c = N(nt, 'ShaderNodeCombineXYZ'); S(c.inputs[0], Mth(nt, 'MULTIPLY', r, 37.0), nt); S(c.inputs[1], Mth(nt, 'MULTIPLY', r, 11.0), nt)
    a = N(nt, 'ShaderNodeVectorMath'); nt.links.new(tc.outputs['Object'], a.inputs[0]); nt.links.new(c.outputs[0], a.inputs[1]); m = N(nt, 'ShaderNodeVectorMath', operation='SCALE'); nt.links.new(a.outputs[0], m.inputs[0]); m.inputs['Scale'].default_value = scale; return m.outputs[0]
def _rng(nt, x, a, b, c, d):
    n = N(nt, 'ShaderNodeMapRange'); S(n.inputs[0], x, nt)
    for i, v in enumerate((a, b, c, d)): n.inputs[i + 1].default_value = v
    return n.outputs[0]
def _grey(nt, k):
    c = N(nt, 'ShaderNodeCombineColor')
    for i in range(3): nt.links.new(k, c.inputs[i])
    return c.outputs[0]
    b = N(nt, 'ShaderNodeBump'); b.inputs['Strength'].default_value = strength; b.inputs['Distance'].default_value = dist; nt.links.new(height, b.inputs['Height']); bv = N(nt, 'ShaderNodeBevel'); bv.samples = 4; bv.inputs['Radius'].default_value = radius; nt.links.new(bv.outputs[0], b.inputs['Normal']); return b.outputs[0]
def m_stone(nt, cy, mark):                                 # warm limestone: the scanned wall, tinted, uneven and stained
    v = _var(nt, .42); d = boxtex(nt, 'concrete_wall_003_diff.jpg', v); h = boxtex(nt, 'concrete_wall_003_disp.jpg', v, 'Non-Color'); w = _var(nt); bw = N(nt, 'ShaderNodeRGBToBW'); nt.links.new(d, bw.inputs[0])
    k = Mth(nt, 'MULTIPLY', _rng(nt, bw.outputs[0], .12, .62, .62, 1.18), _rng(nt, noise(nt, w, .9, 5, .55), .3, .7, .80, 1.10)); col = mixc(nt, 1.0, (.62, .52, .38, 1), _grey(nt, k), 'MULTIPLY')
    col = mixc(nt, Mth(nt, 'MULTIPLY', ramp(nt, noise(nt, w, 2.6, 6, .7), .58, .74), .35), col, (.16, .11, .072, 1)); hh = Mth(nt, 'ADD', h, Mth(nt, 'MULTIPLY', noise(nt, w, 38, 4, .7), .35))
    if mark is not None: col = mixc(nt, Mth(nt, 'SUBTRACT', 1.0, mark), col, (.05, .038, .026, 1)); hh = Mth(nt, 'ADD', hh, Mth(nt, 'MULTIPLY', mark, .6))
    return principled(nt, col, .86, normal=bump(nt, hh, .6, .02))      # no Bevel node here: a box's own rounded edge does its work, and the traced picture differs by 0.3 % on average
def m_rock(nt, cy, mark):                                  # a hillside or a mountain, seen from afar
    n = noise(nt, _var(nt), float(cy.get('grain', .05)), 9, .62); return principled(nt, mixc(nt, ramp(nt, n, .3, .7), (.050, .066, .036, 1), (.21, .185, .135, 1)), .95, normal=bump(nt, n, 1.0, float(cy.get('relief', 6.0))))
def _metal(base, low, dark):
    def f(nt, cy, mark):
        n = noise(nt, _var(nt), 6, 6, .62); col = mixc(nt, Mth(nt, 'MULTIPLY', ramp(nt, n, .50, .74), dark), base + (1,), tuple(x * .42 for x in base) + (1,)); r = Mth(nt, 'ADD', low, Mth(nt, 'MULTIPLY', n, .22))
        if mark is not None: cut = Mth(nt, 'SUBTRACT', 1.0, mark); col = mixc(nt, cut, col, tuple(x * .08 for x in base) + (1,)); r = Mth(nt, 'ADD', r, Mth(nt, 'MULTIPLY', cut, .3))
        return principled(nt, col, r, 1.0, normal=bump(nt, mark, .7, .002) if mark is not None else None)
    return f
m_gold = _metal((.98, .68, .26), .16, .35); m_copper = _metal((.93, .40, .22), .13, .20); m_bronze = _metal((.30, .165, .095), .28, .40)
def m_verdigris(nt, cy, mark):                             # old copper: green over dark metal
    w = _var(nt); n = noise(nt, w, 6, 6, .62); f = noise(nt, w, 45, 3, .55); g = ramp(nt, n, .36, .56); return principled(nt, mixc(nt, g, (.20, .105, .055, 1), mixc(nt, f, (.045, .23, .205, 1), (.10, .34, .29, 1))), _rng(nt, g, 0, 1, .32, .62), Mth(nt, 'SUBTRACT', 1.0, Mth(nt, 'MULTIPLY', g, .85)), normal=bump(nt, f, .25, .006))
def m_water(nt, cy, mark):
    P = N(nt, 'ShaderNodeNewGeometry').outputs['Position']; t = attr(nt, 'flow'); hs = []
    for sx, sy, sp, a in ((.12, .45, .35, 2.6), (.5, 1.9, .55, 1.0), (1.6, 5.0, -.8, .34), (5.0, 11.0, 1.3, .09)):
        c = N(nt, 'ShaderNodeCombineXYZ'); S(c.inputs[1], Mth(nt, 'MULTIPLY', t, sp), nt); S(c.inputs[2], Mth(nt, 'MULTIPLY', t, .35), nt); mp = N(nt, 'ShaderNodeMapping'); mp.inputs['Scale'].default_value = (sx, sy, 1); nt.links.new(P, mp.inputs[0]); nt.links.new(c.outputs[0], mp.inputs['Location'])
        hs.append(Mth(nt, 'MULTIPLY', noise(nt, mp.outputs[0], 1.0, 2, .55), a))
    return principled(nt, (.006, .030, .034, 1), .035, normal=bump(nt, Mth(nt, 'ADD', Mth(nt, 'ADD', hs[0], hs[1]), Mth(nt, 'ADD', hs[2], hs[3])), min(1.0, 2 * float(cy.get('ripple', .5))), .16), IOR=1.333)
OUTDOOR = dict(stone=m_stone, rock=m_rock, gold=m_gold, copper=m_copper, bronze=m_bronze, verdigris=m_verdigris, water=m_water)
SKYMATS = ('sky',)
MATS.update(OUTDOOR)
SKIES = [(1 + len(LIGHTS) + i, ob, cy) for i, (ob, cy, _) in enumerate(OBJ) if cy.get('m') == 'sky']
if SKIES:
    if opt.get('passes'): raise SystemExit('REFUSED: --passes with a sky in the set: the light of a sky and its sun has no pass of its own, so a variant could not be made from it. Trace the other look instead')
    from mathutils import Vector
    camd.clip_end = 20000
    def _day(nt, vec, cy, flat=False):                     # the colour of the sky in a direction (Blender's axes, vec from the eye outward); flat: at the horizon, for the air
        z = N(nt, 'ShaderNodeSeparateXYZ'); nt.links.new(vec, z.inputs[0]); dt = N(nt, 'ShaderNodeVectorMath', operation='DOT_PRODUCT'); nt.links.new(vec, dt.inputs[0]); x, y, u = cy['sun']['dir']; dt.inputs[1].default_value = Vector((x, -u, y)).normalized(); d = Mth(nt, 'MAXIMUM', dt.outputs['Value'], 0.0)
        hor, zen, glow = (tuple(float(q) for q in cy[k]) for k in ('horizon', 'zenith', 'glow')); col = hor + (1,) if flat else mixc(nt, Mth(nt, 'POWER', Mth(nt, 'MAXIMUM', z.outputs[2], 0.0), float(cy.get('curve', .4))), hor + (1,), zen + (1,))
        g = Mth(nt, 'MULTIPLY', Mth(nt, 'POWER', d, 8.0), .16)
        if not flat: g = Mth(nt, 'ADD', g, Mth(nt, 'MULTIPLY', Mth(nt, 'POWER', d, 160.0), 1.2))
        return mixc(nt, 1.0, col, mixc(nt, g, (0, 0, 0, 1), glow + (1,)), 'ADD'), d
    WORLDS = {}; SUNS = {}; NIGHT = sc.world
    for _i, _ob, _cy in SKIES:
        w = bpy.data.worlds.new('sky%d' % _i); w.use_nodes = True; nt = w.node_tree; nt.nodes.clear(); vec = N(nt, 'ShaderNodeTexCoord').outputs['Generated']; col, d = _day(nt, vec, _cy); lp = N(nt, 'ShaderNodeLightPath'); s = _cy['sun']
        col = mixc(nt, lp.outputs['Is Diffuse Ray'], col, mixc(nt, 1.0, col, tuple(float(q) for q in _cy.get('shade', (1, 1, 1))) + (1,), 'MULTIPLY'))      # shadows a little cooler than the sky one sees
        disc = Mth(nt, 'MULTIPLY', ramp(nt, d, math.cos(math.radians(float(s['angle']) * .62)), math.cos(math.radians(float(s['angle']) * .5))), Mth(nt, 'MULTIPLY', lp.outputs['Is Camera Ray'], 30.0)); col = mixc(nt, 1.0, col, mixc(nt, 1.0, tuple(float(q) for q in s['rgb']) + (1,), _grey(nt, disc), 'MULTIPLY'), 'ADD')
        bg = N(nt, 'ShaderNodeBackground'); nt.links.new(col, bg.inputs[0]); nt.links.new(bg.outputs[0], N(nt, 'ShaderNodeOutputWorld').inputs[0]); WORLDS[_i] = (w, bg)
        ld = bpy.data.lights.new('sun%d' % _i, 'SUN'); ld.color = tuple(float(q) for q in s['rgb']); ld.angle = math.radians(float(s['angle'])); lo = bpy.data.objects.new('sun%d' % _i, ld); x, y, u = s['dir']; lo.rotation_euler = Vector((x, -u, y)).normalized().to_track_quat('Z', 'Y').to_euler(); lo.hide_render = True; sc.collection.objects.link(lo); SUNS[_i] = (lo, ld, float(s['power']))
    # the air: one group in every surface, whose colour is the first sky's horizon and whose density follows the sky in view
    AIR = bpy.data.node_groups.new('air', 'ShaderNodeTree'); AIR.interface.new_socket('Surface', in_out='INPUT', socket_type='NodeSocketShader'); AIR.interface.new_socket('Surface', in_out='OUTPUT', socket_type='NodeSocketShader')
    _gi = N(AIR, 'NodeGroupInput'); _go = N(AIR, 'NodeGroupOutput'); _inc = N(AIR, 'ShaderNodeVectorMath', operation='SCALE'); AIR.links.new(N(AIR, 'ShaderNodeNewGeometry').outputs['Incoming'], _inc.inputs[0]); _inc.inputs['Scale'].default_value = -1; _picks = {}; _sum = None
    for _i, _ob, _cy in SKIES:
        k = N(AIR, 'ShaderNodeValue'); k.outputs[0].default_value = 0; _picks[_i] = k; c = mixc(AIR, 1.0, _day(AIR, _inc.outputs[0], _cy, True)[0], _grey(AIR, k.outputs[0]), 'MULTIPLY'); _sum = c if _sum is None else mixc(AIR, 1.0, _sum, c, 'ADD')
    _dens = N(AIR, 'ShaderNodeValue'); _dens.outputs[0].default_value = 0; _e = N(AIR, 'ShaderNodeEmission'); AIR.links.new(_sum, _e.inputs[0]); _mx = N(AIR, 'ShaderNodeMixShader')
    _q = Mth(AIR, 'SUBTRACT', 1.0, Mth(AIR, 'EXPONENT', Mth(AIR, 'MULTIPLY', N(AIR, 'ShaderNodeCameraData').outputs['View Distance'], Mth(AIR, 'MULTIPLY', _dens.outputs[0], -1.0)))); S(_mx.inputs[0], Mth(AIR, 'MULTIPLY', _q, N(AIR, 'ShaderNodeLightPath').outputs['Is Camera Ray']), AIR)
    AIR.links.new(_gi.outputs[0], _mx.inputs[1]); AIR.links.new(_e.outputs[0], _mx.inputs[2]); AIR.links.new(_mx.outputs[0], _go.inputs[0])
    _material_dry = material
    def material(cy, fading):
        if cy.get('m') == 'sky': cy = {'m': 'inkblack'}     # never in the picture; any material does
        m = _material_dry(cy, fading)
        if m.get('air') or cy.get('m') == 'haze': return m
        m['air'] = 1; nt = m.node_tree; end = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL').inputs[0]
        if fading: end = end.links[0].from_node.inputs[2]                                    # what is arriving is mixed with nothing after its own air
        src = end.links[0].from_socket; g = N(nt, 'ShaderNodeGroup'); g.node_tree = AIR; nt.links.new(src, g.inputs[0]); nt.links.new(g.outputs[0], end); return m
    WATER = [(1 + len(LIGHTS) + i, ob) for i, (ob, cy, _) in enumerate(OBJ) if cy.get('m') == 'water']
    for _k, _ob in WATER: _ob['flow'] = 0.0
    _apply_indoors = apply
    def _put(sock, v):
        if abs(sock.default_value - v) > 1e-7: sock.default_value = v
    def apply(fr):
        _apply_indoors(fr); on = None
        for i, ob, cy in SKIES:
            if on is None and fr[i][16] > .5: on = i
            ob.hide_render = True
        for i, ob, cy in SKIES:
            lo, ld, power = SUNS[i]; k = float(fr[i][17]) if i == on else 0.0; hide = i != on or power * k <= 0
            if lo.hide_render != hide: lo.hide_render = hide
            if abs(ld.energy - power * k) > 1e-6: ld.energy = power * k
            _put(_picks[i].outputs[0], .92 * k)
            if i == on: _put(WORLDS[i][1].inputs[1], k); _put(_dens.outputs[0], float(cy.get('air', 0)))
        if on is None: _put(_dens.outputs[0], 0.0)
        want = WORLDS[on][0] if on is not None else NIGHT
        if sc.world != want: sc.world = want
        for i, ob in WATER:
            f = float(fr[i][19])
            if fr[i][16] > .002 and abs(ob['flow'] - f) > 1e-6: ob['flow'] = f; ob.update_tag()
# ---- end of outdoors
# The theme (themes/, tier 2). Two NEW keys, sent only by a film whose theme sets them (world/world.js), so every other frame of
# every film keeps its hash and its picture:
#   cy key tint: [r, g, b], linear     the base colour of a library material is multiplied by it before the shader (a metal's
#                                      colour is its base colour, so brass tinted toward red is copper); glass: its transparency
#   cy key rshift: number              added to the material's roughness (kept between 0 and 1)
#   a light's key rgb: [r, g, b], linear   the light's colour; without it the light is white, as before
# Emitters and painted surfaces carry their own colour (rgb, above) and are left alone.
def _theme_tint(nt, sh, cy):
    tint = tuple(float(x) for x in cy['tint'][:3]) + (1,) if cy.get('tint') else None; shift = float(cy.get('rshift', 0))
    if sh.type == 'BSDF_PRINCIPLED':
        if tint:
            base = sh.inputs['Base Color']
            if base.is_linked: src = base.links[0].from_socket; nt.links.remove(base.links[0]); nt.links.new(mixc(nt, 1.0, src, tint, 'MULTIPLY'), base)
            else: base.default_value = tuple(a * b for a, b in zip(base.default_value, tint))
        if shift:
            r = sh.inputs['Roughness']
            if r.is_linked: src = r.links[0].from_socket; nt.links.remove(r.links[0]); nt.links.new(Mth(nt, 'ADD', src, shift, clamp=True), r)
            else: r.default_value = min(1.0, max(0.0, r.default_value + shift))
    elif tint:                                                 # glass: a mix of what passes through and what is mirrored
        for inp in sh.inputs:
            if inp.is_linked and inp.links[0].from_node.type == 'BSDF_TRANSPARENT':
                c = inp.links[0].from_node.inputs['Color']; c.default_value = tuple(a * b for a, b in zip(c.default_value, tint))
    return sh
def _themed(fn):
    def f(nt, cy, mark):
        sh = fn(nt, cy, mark)
        return _theme_tint(nt, sh, cy) if cy.get('tint') or cy.get('rshift') else sh
    return f
for _name in list(MATS):
    if _name not in ('emit', 'backdrop', 'tint'): MATS[_name] = _themed(MATS[_name])
for _ob, _ld, _l in LIGHTS:
    if _l.get('rgb'): _ld.color = tuple(float(x) for x in _l['rgb'][:3])
# Passes (opt-in, --passes): what a look in other colours needs, so cycles/variant.py can recolour a light or a material later
# WITHOUT a new trace. Beside every plate f_<k>.exr (which is traced, checked and stamped as always) the frame's passes are saved
# as f_<k>.passes.exr, a multilayer EXR of about 16 MB at 1080p: one pass per light (light groups: Combined_<group>), one for all
# emitting meshes, the denoising guides (Denoising Albedo, Denoising Normal: Cycles denoises only the combined picture, so each
# light's pass is denoised later with these), one coverage mask per material family (a shader output mask_<family>: 1 where
# the surface is that material, the share still there for a thing that is arriving, filtered like the picture) and `marks`
# (the ink or the cut of a marked face). <shot>/passes.json says what the plates were traced with: the lights and their
# colours, each family's tint, and a signature of the set and of every traced frame's slots, so a variant can refuse a look that
# moves a light or changes geometry or a texture. A frame counts as there only with its passes; a hold copies both files.
# Without --passes nothing here runs. Blender 5: the multilayer format can only be chosen after media_type is set.
PASSES = bool(opt.get('passes')); PASS_INFO = None
if PASSES:
    import hashlib, re
    _vl = bpy.context.view_layer; _sha = lambda *b: hashlib.sha1(b''.join(x if isinstance(x, bytes) else str(x).encode('utf-8') for x in b)).hexdigest()
    _safe = lambda s: re.sub(r'[^A-Za-z0-9_]', '_', str(s)); _groups = {}; _used = set()
    for _ob, _ld, _l in LIGHTS:                                # one light group per light of the set
        _g = _safe(_l['id'])
        while _g in _used or not _g: _g += '_'
        _used.add(_g); _vl.lightgroups.add(name=_g); _ob.lightgroup = _g; _groups[_l['id']] = _g
    _eg = 'emitters'
    while _eg in _used: _eg += '_'
    _vl.lightgroups.add(name=_eg)                              # every emitting mesh (the glow of a lamp, the picture behind a window) is one group
    for _ob, _cy, _ in OBJ:
        if _cy.get('m') in ('emit', 'backdrop'): _ob.lightgroup = _eg
    _vl.cycles.denoising_store_passes = True
    NO_MASK = ('emit', 'backdrop', 'haze', 'tint')             # they carry their own colour, or have no surface: a theme leaves them alone
    FAMILIES = sorted({_cy['m'] for _ob, _cy, _ in OBJ if _cy.get('m') not in NO_MASK})
    for _n in ['mask_' + _f for _f in FAMILIES] + ['marks']: _a = _vl.aovs.add(); _a.name = _n; _a.type = 'VALUE'
    def _aov(nt, name, value):
        a = N(nt, 'ShaderNodeOutputAOV')
        try: a.aov_name = name
        except Exception: a.name = name                        # Blender before 4.2 (untested)
        S(a.inputs['Value'], value, nt)
    _material_plain = material
    def material(cy, fading):                                  # the same material, with its mask outputs added once (they do not enter the picture)
        m = _material_plain(cy, fading)
        if m.get('passes') or cy.get('m') not in FAMILIES: return m
        m['passes'] = 1; nt = m.node_tree; _aov(nt, 'mask_' + cy['m'], attr(nt, 'fade') if fading else 1.0)
        if cy.get('tex'):
            img = IMG.get(os.path.join(CY, 'tex', cy['tex'] + '.png')); t = next((n for n in nt.nodes if n.type == 'TEX_IMAGE' and n.image == img), None)
            if t: _aov(nt, 'marks', Mth(nt, 'SUBTRACT', 1.0, t.outputs[0], clamp=True))
        return m
    def _strip(d, *keys): return {k: v for k, v in d.items() if k not in keys}
    def _set_signature():                                      # what a look may NOT change: the same four lines are in cycles/passes.py (set_signature), proof/variant.cjs holds them together
        tex = sorted({d['mat']['tex'] for d in SET['defs'] if d['mat'].get('tex')})
        return dict(geoms=_sha(*[_sha(g['id'], g['pos'], g['idx'], g.get('uv') or '', g.get('nor') or '') for g in SET['geoms']]),
                    tex=_sha(*[t + ':' + _sha(open(os.path.join(CY, 'tex', t + '.png'), 'rb').read()) for t in tex]),
                    defs=_sha(json.dumps([dict(name=d.get('name'), g=d['g'], n=d['n'], mat=_strip(d['mat'], 'tint')) for d in SET['defs']], sort_keys=True)),
                    lights=_sha(json.dumps([_strip(l, 'rgb') for l in SET['lights']], sort_keys=True)))
    def _slots_signature(fr):                                  # one frame's camera, the lights that are on and the meshes in view (what is hidden is not traced, and its slot may hold anything); also in cycles/passes.py
        nl = len(LIGHTS); vis = fr[1 + nl:, 16] > .002
        return _sha(fr[0].tobytes(), *[fr[1 + i].tobytes() if fr[1 + i, 16] > 0 else b'off' for i in range(nl)], vis.tobytes(), fr[1 + nl:][vis].tobytes())
    _fam = {}
    for _d in SET['defs']:
        _m = _d['mat']
        if _m.get('m') not in FAMILIES: continue
        _e = _fam.setdefault(_m['m'], dict(layer='mask_' + _m['m'], tints=[], rshifts=[], marked=0)); _t = [float(x) for x in _m.get('tint', [1, 1, 1])[:3]]; _r = float(_m.get('rshift', 0))
        if _t not in _e['tints']: _e['tints'].append(_t)
        if _r not in _e['rshifts']: _e['rshifts'].append(_r)
        if _m.get('tex'): _e['marked'] += 1
    PASS_INFO = dict(version=1, blender=bpy.app.version_string, samples=SAMPLES, noise=NOISE, scale=SCALE, device=DEVICE, codec=opt.get('codec', 'DWAA'), albedo='Denoising Albedo', normal='Denoising Normal', marks='marks',
                     lights=[dict(id=l['id'], type=l['type'], group=_groups[l['id']], layer='Combined_' + _groups[l['id']], rgb=[float(x) for x in l.get('rgb', [1, 1, 1])[:3]]) for l in SET['lights']],
                     emitters=dict(group=_eg, layer='Combined_' + _eg), families=_fam, set=_set_signature())
    def _compact(src, dst, oiio):
        """Blender's multilayer file holds more than a variant needs (51 MB a frame at 1080p). This keeps the light passes and
        the albedo guide (half floats, the plate's codec), the normal guide and the masks (half floats, ZIP: lossless), about
        16 MB, as one EXR with a part per pass and one part for all the masks."""
        inp = oiio.ImageInput.open(src); got = {}; i = 0
        while inp and inp.seek_subimage(i, 0):
            sp = inp.spec(); nm = str(sp.getattribute('name') or ''); got[nm.split('.', 1)[-1]] = (nm, list(sp.channelnames), np.asarray(inp.read_image(i, 0, 0, sp.nchannels, oiio.FLOAT), np.float32).reshape(sp.height, sp.width, sp.nchannels)); i += 1
        if inp: inp.close()
        codec = str(opt.get('codec', 'DWAA')).lower(); codec = codec if codec in ('dwaa', 'dwab', 'zip', 'zips', 'piz', 'pxr24', 'rle', 'none') else 'zip'
        colour = [PASS_INFO['albedo'], PASS_INFO['emitters']['layer']] + [l['layer'] for l in PASS_INFO['lights']]; masks = [f['layer'] for f in PASS_INFO['families'].values()] + [PASS_INFO['marks']]
        gone = [w for w in colour + masks + [PASS_INFO['normal']] if w not in got]
        if gone: print('passes missing in the render:', gone, flush=True); return False
        parts = [(got[c][0], got[c][1][:3], got[c][2][..., :3], codec) for c in colour] + [(got[PASS_INFO['normal']][0], got[PASS_INFO['normal']][1][:3], got[PASS_INFO['normal']][2][..., :3], 'zip')]
        view = got[masks[0]][0].split('.', 1)[0]; parts.append((view + '.masks', [got[m][1][0] for m in masks], np.concatenate([got[m][2][..., :1] for m in masks], -1), 'zip')); specs = []
        for nm, ch, a, comp in parts:
            sp = oiio.ImageSpec(a.shape[1], a.shape[0], a.shape[2], oiio.HALF); sp.channelnames = tuple(ch); sp.attribute('name', nm); sp.attribute('compression', comp); specs.append(sp)
        out = oiio.ImageOutput.create(dst)
        if not out or not out.open(dst, tuple(specs)): print('passes not written:', oiio.geterror(), flush=True); return False
        for k, (nm, ch, a, comp) in enumerate(parts):
            if k: out.open(dst, specs[k], 'AppendSubimage')
            out.write_image(np.ascontiguousarray(a.astype(np.float16)))
        out.close(); return os.path.getsize(dst) > 20000
    def save_passes(path):
        """The frame just traced, with the passes a variant needs, as a multilayer EXR. True if the file is there and whole."""
        ims = sc.render.image_settings; was = (getattr(ims, 'media_type', None), ims.file_format, ims.color_mode, ims.exr_codec); ok = False; t = path[:-4] + '.tmp.exr'; t2 = path[:-4] + '.tmp2.exr'
        try: import OpenImageIO as oiio                      # Blender's own image library
        except ImportError: oiio = None                       # without it Blender's whole multilayer file is kept (larger; variant.py reads both)
        try:
            try: ims.media_type = 'MULTI_LAYER_IMAGE'          # Blender 5: the list of formats depends on it
            except Exception: pass
            ims.file_format = 'OPEN_EXR_MULTILAYER'
            if oiio: ims.exr_codec = 'ZIP'                     # lossless on the way to the compact file, so a lossy codec is applied once
            bpy.data.images['Render Result'].save_render(t, scene=sc); ok = os.path.exists(t) and os.path.getsize(t) > 20000
            if ok and oiio:
                ok = _compact(t, t2, oiio); os.remove(t)
                if ok: os.replace(t2, t)
        except Exception as e: print('passes not saved:', e, flush=True); ok = False
        finally:
            try:
                if was[0]: ims.media_type = was[0]
            except Exception: pass
            ims.file_format = was[1]; ims.color_mode = was[2]; ims.exr_codec = was[3]
        if ok: os.replace(t, path)
        for x in (t, t2):
            if os.path.exists(x): os.remove(x)
        return ok
    def note_passes(od, SH, data, ks):
        """<shot>/passes.json: PASS_INFO and, for every frame that is there with its passes, the frame's hash and a signature of its slots."""
        pj = os.path.join(od, 'passes.json'); frames = {}
        try:
            old = json.load(open(pj))
            if old.get('set') == PASS_INFO['set'] and old.get('lights') == PASS_INFO['lights'] and old.get('families') == PASS_INFO['families']: frames = old.get('frames', {})
        except Exception: pass
        for k in ks:
            e = os.path.join(od, 'f_%05d.exr' % k)
            if os.path.exists(e[:-4] + '.passes.exr') and os.path.exists(e[:-4] + '.h') and open(e[:-4] + '.h').read().strip() == SH['hash'][k]: frames[str(k)] = dict(hash=SH['hash'][k], slots=_slots_signature(np.asarray(data[k], np.float32)))
        json.dump(dict(PASS_INFO, shot=SH['id'], f0=SH['f0'], n=SH['n'], frames=frames), open(pj + '.tmp', 'w'), indent=1); os.replace(pj + '.tmp', pj)
    PASS_SECONDS = []
    print('passes: %d light groups and the emitters, %d material masks, marks, denoising guides' % (len(LIGHTS), len(FAMILIES)), flush=True)
# The quality stamp (f_<k>.q, beside f_<k>.h): what the frame was traced with, in the farm's own format, so a frame traced
# here counts as in place for the farm at the same quality and the driver can tell two qualities apart. It holds the tier's
# name (--tier=<name>: a label from cycles/tiers.json, "custom" without it), samples, noise and scale, and beside them the
# device, "provider": "local", Blender's version and the time. Written BEFORE the .h, which stays the last file of a frame:
# a frame without its .h is not a frame. A hold that is copied takes the stamp of the frame it is a copy of (it is that
# picture); when that frame has none (traced before stamps existed), the copy has none either, and a stale one is removed.
# --plain-folders: at a reduced size the shot's folder keeps its plain name (<out>/<shot>, not <out>/<shot>_<size>), for a
# caller that gives a folder of that size's own (<plates>/_tier_<tier>, where the farm puts its reduced frames too).
TIER = str(opt['tier']) if isinstance(opt.get('tier'), str) and opt.get('tier') else 'custom'
def q_stamp(**more): return json.dumps(dict(tier=TIER, samples=SAMPLES, noise=NOISE, scale=SCALE, device=DEVICE, provider='local', blender=bpy.app.version_string, at=time.strftime('%Y-%m-%dT%H:%M:%S'), **more))
def q_write(qf, text):
    with open(qf + '.tmp', 'w') as f: f.write(text)
    os.replace(qf + '.tmp', qf)
def q_copy(src, qf):                                       # the bytes, not the text: a stamp that another tool wrote in UTF-8 is not read in this system's code page
    if os.path.exists(src): shutil.copyfile(src, qf + '.tmp'); os.replace(qf + '.tmp', qf)
    elif os.path.exists(qf): os.remove(qf)
def q_clear(exr):                                          # before a frame's picture is replaced: its .h goes first, then its stamp, then its passes, so the new picture never stands under the old frame's hash, quality or passes (the passes of the picture it replaces belong to that picture, and to the tier it was traced at)
    for x in (exr[:-4] + '.h', exr[:-4] + '.q', exr[:-4] + '.passes.exr', exr[:-4] + '.inputs'):
        if os.path.exists(x): os.remove(x)
def whole_exr(path, minimum):
    try:
        if os.path.getsize(path) <= minimum: return False
        with open(path, 'rb') as f:
            if f.read(4) != b'\x76\x2f\x31\x01': return False
        try: import OpenImageIO as oiio
        except ImportError: return True
        im = oiio.ImageInput.open(path)
        if not im: return False
        try:
            i = 0
            while im.seek_subimage(i, 0):
                spec = im.spec()
                if (spec.width, spec.height) != (1920 * SCALE // 100, 1080 * SCALE // 100): return False
                pixels = im.read_image(i, 0, 0, spec.nchannels, oiio.FLOAT)
                if pixels is None or not np.isfinite(pixels).all(): return False
                i += 1
            return i > 0
        finally: im.close()
    except Exception: return False
def current(exr, identity):
    h, want = identity; base = exr[:-4]
    try:
        with open(base + '.h') as f:
            if f.read().strip() != h: return False
        if want is not None and os.path.exists(base + '.inputs'):
            with open(base + '.inputs') as f:
                if f.read().strip() != want: return False
    except (OSError, ValueError): return False
    return whole_exr(exr, 5000) and (not PASSES or whole_exr(base + '.passes.exr', 20000))
shots = sorted(f[:-5] for f in os.listdir(os.path.join(CY, 'shots')) if f.endswith('.json')) if WANT == 'all' else WANT.split(',')
fa, fb = (opt['frames'].split(':') + [''])[:2] if opt.get('frames') else ('', '')
# --times=<film seconds>: the plates are numbered on the WORLD's clock, a film with breaths in its voice (time.json "pauses") is longer
# than its world, so a film second is mapped to its world frame with cycles/clock.py, the page's own arithmetic. The film's clock is
# found beside the export (its facts.json, its private tree) or given with --clock=<time.json or facts.json>. Without any it says
# so and takes the film's seconds as the world's, which is right only for a film without breaths.
TIMES_WORLD = []; TIMES_HIT = set()
if opt.get('times'):
    import importlib.util
    try: _cp = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'clock.py'); _sp = importlib.util.spec_from_file_location('film_clock', _cp); _ck = importlib.util.module_from_spec(_sp); _sp.loader.exec_module(_ck)
    except Exception as e: print('--times needs cycles/clock.py beside render.py:', e, flush=True); sys.exit(1)
    _holds, _how = _ck.find(CY, clock=opt.get('clock') if isinstance(opt.get('clock'), str) else None)
    if _holds is None and _how.startswith(_ck.PARTIAL): print('--times refused: %s' % _how, flush=True); sys.exit(1)      # the clock cannot be whole: a wrong plate is worse than none
    if _holds is None: print('--times: %s; the film seconds are taken as world seconds (right only for a film without breaths)' % _how, flush=True); _holds = []
    else: print('--times: film clock from %s (%d breaths)' % (_how, len(_holds)), flush=True)
    for x in opt['times'].split(','):
        _w = _ck.world_frame(_holds, float(x)); TIMES_WORLD.append(_w); print('--times %s s is world frame %d' % (x, _w), flush=True)
done = skipped = copied = 0; stop = False; seen = {}; failed = []; import shutil
for sid in shots:
    SH = json.load(open(os.path.join(CY, 'shots', sid + '.json'))); n = SH['n']; ns = SH['slots']; od = os.path.join(OUT, sid if SCALE == 100 or opt.get('plain-folders') else '%s_%d' % (sid, SCALE)); os.makedirs(od, exist_ok=True)
    assert ns == 1 + len(LIGHTS) + len(OBJ), 'shot %s was exported from another set (%d slots, set has %d)' % (sid, ns, 1 + len(LIGHTS) + len(OBJ))
    record = os.path.join(CY, 'inputs', sid + '.json')
    inputs = json.load(open(record)) if os.path.isfile(record) else [None] * n
    data = np.memmap(os.path.join(CY, 'shots', sid + '.bin'), np.float32, 'r').reshape(n, ns, 20); times = []
    k0 = int(fa) if fa else 0; k1 = int(fb) if fb else n - 1; ks = range(k0, min(k1, n - 1) + 1, STEP)
    if opt.get('times'): ks = [wf - SH['f0'] for wf in TIMES_WORLD if SH['f0'] <= wf <= SH['f1']]; TIMES_HIT.update(wf for wf in TIMES_WORLD if SH['f0'] <= wf <= SH['f1'])      # --times=12.5,40: single frames by the film's clock (through its breaths to the world's frame numbers), for looking
    for k in ks:
        exr = os.path.join(od, 'f_%05d.exr' % k); hf = exr[:-4] + '.h'
        pex = exr[:-4] + '.passes.exr'                      # with --passes a frame is there only with its passes
        identity = (SH['hash'][k], inputs[k])
        if current(exr, identity):
            # First local check of a legacy plate establishes its baseline without touching either approved stamp.
            if inputs[k] is not None and not os.path.exists(exr[:-4] + '.inputs'): q_write(exr[:-4] + '.inputs', inputs[k])
            skipped += 1; seen.setdefault(identity, exr); continue
        twin = seen.get(identity)
        if twin is None and SH['hash'].count(SH['hash'][k]) > 1:
            for j in (i for i, h in enumerate(SH['hash']) if h == SH['hash'][k] and i != k):
                e2 = os.path.join(od, 'f_%05d.exr' % j)
                if inputs[j] == inputs[k] and current(e2, identity): twin = e2; break
        if twin and os.path.exists(twin) and os.path.getsize(twin) > 20000:
            q_clear(exr)                                   # first: it also removes this frame's old passes, and the twin's are copied after it
            if PASSES: shutil.copyfile(twin[:-4] + '.passes.exr', pex + '.tmp'); os.replace(pex + '.tmp', pex)
            if inputs[k] is not None: q_write(exr[:-4] + '.inputs', inputs[k])
            else: q_copy(twin[:-4] + '.inputs', exr[:-4] + '.inputs')
            shutil.copyfile(twin, exr + '.tmp'); os.replace(exr + '.tmp', exr); q_copy(twin[:-4] + '.q', exr[:-4] + '.q'); open(hf, 'w').write(SH['hash'][k]); copied += 1; continue
        if BUDGET and time.time() - T00 > BUDGET: stop = True; break
        t0 = time.time(); apply(np.asarray(data[k], np.float64)); sc.frame_set(k); sc.render.filepath = exr; good = False; q_clear(exr)
        for attempt in range(3):                           # a frame is stamped only if the file on disk reads back as a whole picture (a machine short of memory can save a broken EXR and say nothing)
            bpy.ops.render.render(write_still=True)
            try:
                im = bpy.data.images.load(exr, check_existing=False); px = np.empty(im.size[0] * im.size[1] * im.channels, np.float32); im.pixels.foreach_get(px); sz = tuple(im.size); bpy.data.images.remove(im)
                whole = sz == (sc.render.resolution_x * SCALE // 100, sc.render.resolution_y * SCALE // 100) and bool(np.isfinite(px).all()) and os.path.getsize(exr) > 5000; lit = float(px[::7].max()) > 1e-5 and os.path.getsize(exr) > 20000; good = whole and (lit or attempt >= 1)   # a frame that is black twice running is a black frame of the film (a fade), not a broken file
            except Exception as e: print('read back failed:', e, flush=True)
            if good and PASSES:                               # the passes are saved from the same render; a frame without them is not stamped
                _t = time.time(); good = save_passes(pex); PASS_SECONDS.append(round(time.time() - _t, 2))
            if good: break
            print('%s %d: the saved frame is not a whole picture, tracing it again' % (sid, k), flush=True); time.sleep(5)
        if not good:
            if os.path.exists(exr): os.remove(exr)
            failed.append((sid, k)); print('%s %d NOT MADE' % (sid, k), flush=True); continue
        if inputs[k] is not None: q_write(exr[:-4] + '.inputs', inputs[k])
        q_write(exr[:-4] + '.q', q_stamp(**(dict(passes=True) if PASSES else {}))); open(hf, 'w').write(SH['hash'][k]); seen[identity] = exr; dt = time.time() - t0; times.append(round(dt, 2)); done += 1
        print('%s %d/%d in %.1f s (%.0f min so far)' % (sid, k, n, dt, (time.time() - T00) / 60), flush=True)
    if PASSES: note_passes(od, SH, data, ks)
    if times:
        tj = os.path.join(od, 'times.json'); old = json.load(open(tj)) if os.path.exists(tj) else []
        old.append(dict(at=time.strftime('%Y-%m-%d %H:%M'), frames=len(times), seconds=round(sum(times), 1), mean=round(sum(times) / len(times), 2), samples=SAMPLES, device=DEVICE, scale=SCALE, **(dict(passes_seconds=round(sum(PASS_SECONDS) / max(1, len(PASS_SECONDS)), 2)) if PASSES else {}))); json.dump(old, open(tj, 'w'), indent=1); PASSES and PASS_SECONDS.clear()
    if stop: break
if not stop and set(TIMES_WORLD) - TIMES_HIT: print('--times: no shot of the export holds world frame(s) %s' % sorted(set(TIMES_WORLD) - TIMES_HIT), flush=True)
print('rendered %d, copied from an identical frame %d, already there %d, %.1f min%s' % (done, copied, skipped, (time.time() - T00) / 60, ' (stopped at the budget)' if stop else ''), flush=True)
if failed: raise RuntimeError('frames not made: %s' % failed)
if stop: sys.exit(3)
