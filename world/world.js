// The world of the series and what both renderers need to know about it.
// Every solid thing is a mesh whose material carries userData.cy = { m: <library material>, ... }: the page draws it with a plain
// three.js material, Cycles with the material of that name in cycles/render.py. A prop is a group added with W.prop(name, group);
// W.reset() puts every node back where it was built and hides every prop, so a shot shows and moves only what it names and any
// frame is a pure function of time. State a shot may set on any node: visible, position/rotation/scale, userData.fade (0..1, a
// solid thing arriving: Cycles mixes it with nothing, the page shows it from one half), userData.emit (light of an emitter).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TEXREG, L_SET, L_LIVE, L_GLASS, L_OFF } from '../page/engine.js';
import { tex, rng } from '../page/kit.js';
import { THEME, LEGACY } from '../page/theme.js';

// ---------------------------------------------------------------- the theme's part in the trace (tier 2; themes/ania.json)
// materials: { <name>: { tint: [r, g, b] linear, rough: shift } }   lights: { <light id>: { rgb: [r, g, b] linear } }
// A tint or a colour that is not the default (1, 1, 1 and no shift) goes to the path tracer in the mesh's cy dict (keys "tint"
// and "rshift") and in the light's description (key "rgb"), and so into the hash of every frame that shows the mesh or is lit
// by the light: those frames are traced again. With the default theme no key is added, and every frame hash stays as it was.
const near1 = c => c.every(v => Math.abs(v - 1) < 1e-9);
function themed(name) { const t = (THEME.materials || {})[name] || {}, more = {};
  if (t.tint && !near1(t.tint)) more.tint = t.tint.map(Number); if (t.rough) more.rshift = +t.rough; return more; }
// the page's own material follows, so the raster view shows the same change
function tintPage(m, more) { if (more.tint) m.color.multiply(new THREE.Color(more.tint[0], more.tint[1], more.tint[2])); if (more.rshift) m.roughness = Math.min(1, Math.max(0, m.roughness + more.rshift)); return m; }

// ---------------------------------------------------------------- materials (page side). cy names: see MATS in cycles/render.py
const M = {};
// Opt in (theme grade.preview_materials: "tracer"): the page's colours and roughness for the library materials follow the path tracer's
// averages (cycles/render.py), so a raster preview of a new film is not much darker than its trace. "page" (the default) keeps the
// series' values, which its delivered frames were made with.
const TRACER = !LEGACY && ((THEME.grade || {}).preview_materials === 'tracer');
// wall: the page's 0x4a4a4a is 0.07 linear, the tracer's wall about 0.3 (0x949494). blued: the page's 0x1d2128 is about 0.015, the tracer's mean (0.045, 0.05, 0.062) is 0x3b3f46. The other materials are left as they are.
const TR = { wall: { color: 0x949494, roughness: .85 }, blued: { color: 0x3b3f46, roughness: .34 } };
export const std = (cy, o) => { const m = new THREE.MeshStandardMaterial(o); m.userData.cy = typeof cy === 'string' ? { m: cy } : cy; return m; };
export const LIBRARY = {};               // more materials for mat(), by name: world/outdoor.js adds its own when a film imports it
export function mat(name) {
  if (M[name]) return M[name];
  const more = themed(name);
  const m = ({
    concrete: () => std('concrete', { color: 0x8c8c8c, roughness: .82, map: tex('concrete_floor_worn_001_diff.jpg', { srgb: true }) }),
    floor: () => std('floor', { color: 0x2c2c2c, roughness: .5, roughnessMap: tex('concrete_floor_worn_001_rough.jpg', { repeat: 6 }) }),
    wall: () => std('wall', { color: 0x4a4a4a, roughness: .9 }),
    blued: () => std('blued', { color: 0x1d2128, metalness: 1, roughness: .34 }),
    brushed: () => std('brushed', { color: 0xb9bcc0, metalness: 1, roughness: .38 }),
    black: () => std('black', { color: 0x0b0b0c, metalness: .9, roughness: .45 }),
    brass: () => std('brass', { color: 0xc9a25a, metalness: 1, roughness: .3 }),
    paper: () => std('paper', { color: 0xdedbd2, roughness: .92 }),
    card: () => std('card', { color: 0x77736a, roughness: .95 }),
    manila: () => std('manila', { color: 0xb8a886, roughness: .95 }),
    ink: () => std('inkblack', { color: 0x050505, roughness: .6 }),
    string: () => std('string', { color: 0x8f8876, roughness: 1 }),
    glass: () => { const g = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: .04, metalness: 0, transmission: 0, transparent: true, opacity: .1, envMapIntensity: 2, depthWrite: false, side: THREE.DoubleSide }); g.userData.cy = { m: 'glass' }; return g; },
  })[name] || LIBRARY[name]; if (!m) throw new Error('no material ' + name);
  const made = m(); if (TRACER && TR[name]) { made.color.set(TR[name].color); made.roughness = TR[name].roughness; }
  Object.assign(made.userData.cy, more); return (M[name] = tintPage(made, more));
}
// an emitter: its own material so its light can be set; v is its radiance at emit 1
export function emitter(v = 4, cyName = 'emit', more = {}) { const c = more.rgb || [1, 1, 1], m = new THREE.MeshBasicMaterial({ color: new THREE.Color(v * c[0], v * c[1], v * c[2]) }); m.userData.cy = { m: cyName, v, ...more }; m.userData.v = v; return m; }
// a plain coloured surface (an accent where the meaning depends on colour; see README «Colour»). rgb linear 0..1
export function tinted(rgb, rough = .5, metal = 0) { const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(rgb[0], rgb[1], rgb[2]), roughness: rough, metalness: metal }); m.userData.cy = { m: 'tint', rgb, rough, metal }; return m; }
// a texture that carries words or marks. draw(ctx, w, h, fg, bg) paints it twice: black on white for Cycles (white is the bare
// surface, black the ink or the cut) and in the page's own tones. mode: 'ink' on a paper-like base, 'engrave' cut into metal.
export function marked(id, w, h, base, mode, draw) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; let c = cv.getContext('2d', LEGACY ? undefined : { willReadFrequently: true }); c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); draw(c, w, h, '#000', '#fff'); TEXREG[id] = cv;
  const pv = document.createElement('canvas'); pv.width = w; pv.height = h; c = pv.getContext('2d', LEGACY ? undefined : { willReadFrequently: true }); const eng = mode === 'engrave', bg = eng ? '#262a31' : '#fff', fg = eng ? '#e9edf2' : '#0a0a0a'; c.fillStyle = bg; c.fillRect(0, 0, w, h); draw(c, w, h, fg, bg);
  const t = new THREE.CanvasTexture(pv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; const b = mat(base);
  const m = new THREE.MeshStandardMaterial({ map: t, color: eng ? 0xffffff : b.color, metalness: b.metalness, roughness: b.roughness }); m.userData.cy = { m: base, tex: id, mode, ...themed(base) }; return m;      /* a marked face takes its base material's tint */
}
// lines of text on a canvas, wrapped to width; returns the y after the last line
export function write(c, text, { x, y, w, size, font = '"Roboto Mono"', weight = 500, lh = 1.3, align = 'left', color, track = 0 }) {
  c.font = `${weight} ${size}px ${font}`; c.textBaseline = 'top'; c.textAlign = align; if (color) c.fillStyle = color; try { c.letterSpacing = track + 'px'; } catch (e) { }
  for (const para of text.split('\n')) { let ln = ''; for (const wd of para.split(' ')) { const t = ln ? ln + ' ' + wd : wd; if (ln && c.measureText(t).width > w) { c.fillText(ln, align === 'center' ? x + w / 2 : x, y); y += size * lh; ln = wd; } else ln = t; } c.fillText(ln, align === 'center' ? x + w / 2 : x, y); y += size * lh; } return y; }

// ---------------------------------------------------------------- shapes (geometries are shared, so the path tracer loads each once)
const G = {};
const geo = (k, f) => G[k] || (G[k] = f());
export const gBox = (w, h, d, r = 0) => geo(`b${w},${h},${d},${r}`, () => r > 0 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2)) : new THREE.BoxGeometry(w, h, d));
export const gCyl = (r, h, seg = 32, r2 = r, open = false) => geo(`c${r},${h},${seg},${r2},${open}`, () => new THREE.CylinderGeometry(r2, r, h, seg, 1, open));
export const gPlane = (w, h) => geo(`p${w},${h}`, () => new THREE.PlaneGeometry(w, h));
export const gSphere = (r, seg = 20) => geo(`s${r},${seg}`, () => new THREE.SphereGeometry(r, seg, Math.max(8, seg >> 1)));
export const gLathe = (k, pts, seg = 48) => geo('l' + k, () => new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), seg));
export function mesh(g, m, pos, rot, parent) { const o = new THREE.Mesh(g, typeof m === 'string' ? mat(m) : m); if (pos) o.position.set(pos[0], pos[1], pos[2]); if (rot) o.rotation.set(rot[0], rot[1], rot[2]); o.castShadow = o.receiveShadow = true; if (o.material.userData.cy && o.material.userData.cy.m === 'glass') { o.castShadow = false; o.userData.layer = L_GLASS; } if (parent) parent.add(o); return o; }
export const box = (w, h, d, m, pos, rot, parent, r = .0015) => mesh(gBox(w, h, d, r), m, pos, rot, parent);
export const cyl = (r, h, m, pos, rot, parent, seg = 32, r2 = r) => mesh(gCyl(r, h, seg, r2), m, pos, rot, parent);
export const group = (parent, pos, rot) => { const g = new THREE.Group(); if (pos) g.position.set(pos[0], pos[1], pos[2]); if (rot) g.rotation.set(rot[0], rot[1], rot[2]); if (parent) parent.add(g); return g; };
// a flat face that carries a marked texture, lying on top of something (facing up) or standing (facing +z)
export const face = (w, h, m, pos, parent, up = true) => { const o = mesh(gPlane(w, h), m, pos, up ? [-Math.PI / 2, 0, 0] : null, parent); o.castShadow = false; return o; };

// ---------------------------------------------------------------- many alike: sheets of paper, weights, beads. One mesh, n places.
export class Many {
  constructor(n, g, m, parent) { this.n = n; this.mesh = new THREE.InstancedMesh(g, typeof m === 'string' ? mat(m) : m, n); this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.mesh.userData.many = this;
    this.M = Array.from({ length: n }, () => new THREE.Matrix4()); this.f = new Float32Array(n); this.e = new Float32Array(n).fill(1); this.tone = new Float32Array(n).fill(1); this.used = 0; this.c = new THREE.Color();
    this.isEmit = !!this.mesh.material.userData.v; this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); for (let i = 0; i < n; i++) this.mesh.setColorAt(i, this.c.setScalar(1)); if (parent) parent.add(this.mesh); }
  clear() { this.f.fill(0); this.e.fill(1); }
  // put one: position, rotation (euler, radians), scale (number or [x, y, z]), fade
  put(i, p, r, s = 1, fade = 1) { _e.set(r ? r[0] : 0, r ? r[1] : 0, r ? r[2] : 0, 'YXZ'); _q.setFromEuler(_e); _v.set(p[0], p[1], p[2]); typeof s === 'number' ? _s.set(s, s, s) : _s.set(s[0], s[1], s[2]); this.M[i].compose(_v, _q, _s); this.f[i] = fade; }
  commit() { const m = this.mesh; for (let i = 0; i < this.n; i++) { if (this.f[i] >= .5) m.setMatrixAt(i, this.M[i]); else m.setMatrixAt(i, ZERO); if (this.isEmit || this.toneDirty) m.setColorAt(i, this.c.setScalar(this.isEmit ? this.e[i] : this.tone[i])); }
    m.instanceMatrix.needsUpdate = true; if (m.instanceColor && (this.isEmit || this.toneDirty)) { m.instanceColor.needsUpdate = true; this.toneDirty = false; } }
}
const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0), _m = new THREE.Matrix4();

// ---------------------------------------------------------------- the world
export class World {
  constructor(ctx) { this.ctx = ctx; this.scene = new THREE.Scene(); this.scene.background = new THREE.Color(0x000000); this.props = {}; this.lights = []; this.many = []; this.exposure = 1; this.camState = {}; this.home = null; this.onReset = []; this.onSync = []; }
  prop(name, g, always = false) { g.name = name; g.userData.prop = true; g.userData.always = always; this.props[name] = g; this.scene.add(g); return g; }
  // a light of the set. Its colour is the theme's for that id (lights: { <id>: { rgb } }), else its own (o.rgb), else white;
  // only a colour that is not white is written into its description, so a white light is sent as it always was
  light(id, l, o = {}) { const th = (THEME.lights || {})[id], rgb = th && th.rgb ? th.rgb.map(Number) : o.rgb; l.userData.light = { id, ...o }; delete l.userData.light.rgb;
    if (rgb && !near1(rgb)) { l.userData.light.rgb = rgb; l.color.setRGB(rgb[0], rgb[1], rgb[2]); } this.lights.push(l); return l; }
  live(o) { o.traverse(x => { x.userData.live = true; x.layers.set(L_LIVE); }); return o; }
  // call once when everything is built: remembers every node as built
  seal() { const H = this.home = []; this.scene.traverse(o => { H.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone(), o.visible, o.userData.emit ?? 1, o.isLight ? o.intensity : 0, o.isSpotLight ? o.angle : 0]); if (o.userData.many) this.many.push(o.userData.many); });
    this.meshes = []; this.scene.traverse(o => { if (o.isMesh && o.material.userData && o.material.userData.cy && !o.userData.live) this.meshes.push(o); }); }
  reset() { for (const [o, p, q, s, v, e, I, a] of this.home) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(s); o.visible = o.userData.prop ? o.userData.always : v; o.userData.fade = 1; o.userData.emit = e; if (o.isLight) { o.intensity = I; if (o.isSpotLight) o.angle = a; } }
    for (const m of this.many) m.clear(); for (const o of (window.__live || [])) o.visible = false; this.exposure = 1; this.camState = {}; for (const f of this.onReset) f(); }
  show(...names) { for (const n of names) { const p = this.props[n]; if (!p) throw new Error('no prop ' + n); p.visible = true; } }
  // after a shot's update: effective fade and visibility of every mesh, layers for the page
  sync(cam) { const walk = (o, vis, fade) => { vis = vis && o.visible; fade *= o.userData.fade ?? 1; o._ev = vis; o._ef = fade;
      if (o.isMesh && !o.userData.live && o.material.userData.cy) { o.layers.set(fade < .5 ? L_OFF : (o.userData.layer ?? L_SET)); if (o.material.userData.v !== undefined && !o.userData.many) { const k = o.material.userData.v * (o.userData.emit ?? 1), c = o.material.userData.cy.rgb; c ? o.material.color.setRGB(k * c[0], k * c[1], k * c[2]) : o.material.color.setScalar(k); } }
      for (const c of o.children) walk(c, vis, fade); };
    walk(this.scene, true, 1); for (const f of this.onSync) f(cam); for (const m of this.many) m.commit(); this.scene.updateMatrixWorld(true); }
  mode() { }
  describe() { const geoms = [], seen = new Map(), defs = [], texs = new Set();
    for (const o of this.meshes) { const g = o.geometry; if (!seen.has(g.uuid)) { seen.set(g.uuid, geoms.length); const pos = g.attributes.position.array, idx = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i); geoms.push({ id: geoms.length, pos: Float32Array.from(pos), idx, uv: g.attributes.uv ? Float32Array.from(g.attributes.uv.array) : null, nor: g.attributes.normal ? Float32Array.from(g.attributes.normal.array) : null }); }
      const cy = o.material.userData.cy; if (cy.tex) texs.add(cy.tex); let name = o.name || ''; for (let p = o.parent; p && !name; p = p.parent) name = p.name; defs.push({ name, g: seen.get(g.uuid), mat: cy, n: o.userData.many ? o.userData.many.n : 0 }); }
    return { defs, geoms, tex: [...texs], lights: this.lights.map(l => ({ type: l.isSpotLight ? 'spot' : l.isRectAreaLight ? 'area' : 'point', w: l.width, h: l.height, ...l.userData.light })) }; }
  // (a light's radius is sent negative when it must leave no highlight: its mirror image would sit in the picture)
  // 20 numbers a slot: a 4x4 world matrix, then a, b, c, d. camera: fov, focus distance, f-stop, 0. light: intensity, cone angle,
  // penumbra, radius. mesh: fade (0 hidden), emit, tone, flow (the clock of water; 0 for everything else). An InstancedMesh takes one slot per place.
  slots(cam) { let n = 1 + this.lights.length; for (const o of this.meshes) n += o.userData.many ? o.userData.many.n : 1; const A = new Float32Array(n * 20); let k = 0;
    const put = (m, a, b, c, d) => { m.toArray(A, k * 20); A[k * 20 + 16] = a; A[k * 20 + 17] = b; A[k * 20 + 18] = c; A[k * 20 + 19] = d; k++; };
    cam.updateMatrixWorld(); put(cam.matrixWorld, cam.fov, this.camState.focus ?? 10, this.camState.fstop ?? 0, 0);
    for (const l of this.lights) { if (l.isSpotLight) { _m.lookAt(l.getWorldPosition(_v), l.target.getWorldPosition(_s), THREE.Object3D.DEFAULT_UP); _m.setPosition(_v); put(_m, l._ev === false ? 0 : l.intensity, l.angle, l.penumbra, (l.userData.light.radius ?? .01) * (l.userData.light.id === 'key' && this.keyGloss === false ? -1 : 1)); } else put(l.matrixWorld, l._ev === false ? 0 : l.intensity, 0, 0, l.userData.light.radius ?? .01); }
    for (const o of this.meshes) { const mn = o.userData.many; if (mn) for (let i = 0; i < mn.n; i++) { _m.multiplyMatrices(o.matrixWorld, mn.M[i]); put(_m, o._ev ? o._ef * mn.f[i] : 0, mn.e[i], mn.tone[i], 0); }
      else put(o.matrixWorld, o._ev ? o._ef : 0, o.userData.emit ?? 1, o.userData.tone ?? 1, o.userData.flow ?? 0); }
    return A; }
}
export { THREE, rng };
