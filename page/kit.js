// The film's kit: loaders, materials, lights, the points-to-matter effect, and small maths. Everything is a pure function of
// time and of fixed seeds, so any frame can be rendered alone and comes out the same.
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';
import { pointsTint } from './theme.js';
// the colour of the points of light (theme: palette.points); white leaves the shader below as it always was
const TINT = pointsTint(), LIGHT = TINT ? `vec3(${TINT.map(v => v.toFixed(5)).join(', ')}) * uGain` : 'vec3(uGain)';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = x => { x = clamp(x); return x * x * (3 - 2 * x); };
export const smoother = x => { x = clamp(x); return x * x * x * (x * (x * 6 - 15) + 10); };
export const ramp = (t, a, b) => clamp((t - a) / (b - a));              // 0 before a, 1 after b
export const ease = (t, a, b) => smoother(ramp(t, a, b));
export const outCubic = x => 1 - Math.pow(1 - clamp(x), 3);
export const outExpo = x => { x = clamp(x); return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x); };
export function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
export const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const texLoader = new THREE.TextureLoader(), cache = {}, missingTex = new Set();
export function tex(name, { srgb = false, repeat = 1 } = {}) {
  const key = name + srgb; let t = cache[key];
  if (!t) { t = cache[key] = texLoader.load('/assets/tex/' + name, undefined, undefined, () => { missingTex.add(name); console.error('missing texture ' + name); }); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16; if (srgb) t.colorSpace = THREE.SRGBColorSpace; }
  if (repeat !== 1) { t = t.clone(); t.repeat.set(repeat, repeat); t.needsUpdate = true; }
  return t;
}
// A scanned Poly Haven surface as a physically based material. tone multiplies the scan's own albedo.
export function surface(id, { repeat = 1, tone = 0xffffff, rough = 1, metal = 0, normal = 1, ...rest } = {}) {
  return new THREE.MeshStandardMaterial({ map: tex(id + '_diff.jpg', { srgb: true, repeat }), normalMap: tex(id + '_nor.jpg', { repeat }), roughnessMap: tex(id + '_rough.jpg', { repeat }),
    aoMap: tex(id + '_ao.jpg', { repeat }), color: tone, roughness: rough, metalness: metal, normalScale: new THREE.Vector2(normal, normal), ...rest });
}
export const steel = (o = {}) => new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 1, roughness: .32, roughnessMap: tex('metal_plate_rough.jpg', { repeat: 3 }), ...o });
export const blackGlass = (o = {}) => new THREE.MeshPhysicalMaterial({ color: 0x050506, metalness: 0, roughness: .08, clearcoat: 1, clearcoatRoughness: .05, reflectivity: .6, ...o });
export const glow = (v = 4, o = {}) => new THREE.MeshBasicMaterial({ color: new THREE.Color(v, v, v), toneMapped: true, ...o });

const hdrs = {};
export function loadEnv(renderer, name) {
  if (!hdrs[name]) hdrs[name] = new Promise((res, rej) => new HDRLoader().load('/assets/hdri/' + name + '_2k.hdr', t => { const p = new THREE.PMREMGenerator(renderer); const e = p.fromEquirectangular(t).texture; t.dispose(); p.dispose(); res(e); }, undefined, rej));
  return hdrs[name];
}
export const fetchJSON = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
// Every texture asked for is there. A texture whose file is missing never comes: the page used to wait for it for ever (and
// the tool that opened it ten minutes, to fail without saying why); now it is an error that names the file.
export const whenTexturesLoaded = () => new Promise((res, rej) => { const tick = () => {
  if (missingTex.size) return rej(new Error('missing texture ' + [...missingTex].join(', ') + ' (looked for in the project\'s assets folder, under tex/)'));
  let busy = false; for (const k in cache) if (!cache[k].image) busy = true; busy ? setTimeout(tick, 60) : res(); }; tick(); });

// ---- points to matter. A cloud of points that gathers onto a surface; then the surface itself appears through a dither and
// the points go out. form: 0 scattered, 1 on the surface.
const P_VERT = `
uniform float uForm, uSize, uSpread, uPx; uniform vec3 uFrom; attribute vec3 aDir; attribute float aSeed; varying float vA; varying float vTw;
float eio(float x){ x = clamp(x, 0., 1.); return x*x*x*(x*(x*6.-15.)+10.); }
void main(){ float k = eio(uForm * 1.35 - aSeed * .35); vec3 p = mix(position + aDir * uSpread * (.35 + aSeed) + uFrom, position, k);
  vec4 mv = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * mv; vA = mix(.25, 1., k) * smoothstep(0., .12, uForm); vTw = aSeed;
  gl_PointSize = max(1.2 * uPx, uSize * uPx * mix(1.6, 1., k) * (.55 + aSeed * .9) / max(.001, -mv.z)); }`;
const P_FRAG = `
uniform float uAlpha, uGain, uTime; varying float vA; varying float vTw;
void main(){ vec2 c = gl_PointCoord - .5; float d = dot(c, c); if (d > .25) discard; float a = smoothstep(.25, .02, d) * vA * uAlpha * (.8 + .2 * sin(uTime * 2.6 + vTw * 40.));
  gl_FragColor = vec4(${LIGHT} * a, a); }`;
export function pointsMaterial({ size = 6, spread = 4, gain = 1.6, from = [0, 0, 0] } = {}) {
  return new THREE.ShaderMaterial({ vertexShader: P_VERT, fragmentShader: P_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uForm: { value: 0 }, uSize: { value: size }, uSpread: { value: spread }, uAlpha: { value: 1 }, uGain: { value: gain }, uTime: { value: 0 }, uPx: { value: 1 }, uFrom: { value: new THREE.Vector3(...from) } } });
}
export function pointsFromPositions(pos, opt = {}, seed = 7) {
  const n = pos.length / 3, g = new THREE.BufferGeometry(), dir = new Float32Array(n * 3), sd = new Float32Array(n), r = rng(seed);
  for (let i = 0; i < n; i++) { const u = r() * 2 - 1, a = r() * 6.2832, s = Math.sqrt(1 - u * u); dir[i * 3] = s * Math.cos(a); dir[i * 3 + 1] = u; dir[i * 3 + 2] = s * Math.sin(a); sd[i] = r(); }
  g.setAttribute('position', new THREE.BufferAttribute(pos instanceof Float32Array ? pos : new Float32Array(pos), 3)); g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
  const p = new THREE.Points(g, pointsMaterial(opt)); p.frustumCulled = false; return p;
}
// Samples count points on the surfaces of an object's meshes (world space of the object's parent).
export function pointsOf(obj, count, opt = {}, seed = 11) {
  obj.updateMatrixWorld(true); const meshes = []; obj.traverse(o => { if (o.isMesh && !o.isInstancedMesh) meshes.push(o); });
  const areas = meshes.map(m => { m.geometry.computeBoundingSphere(); const s = m.getWorldScale(new THREE.Vector3()); return Math.pow(m.geometry.boundingSphere.radius * Math.max(s.x, s.y, s.z), 2); }), tot = areas.reduce((a, b) => a + b, 0) || 1;
  const pos = new Float32Array(count * 3), v = new THREE.Vector3(), r = rng(seed); let k = 0;
  meshes.forEach((m, mi) => { const n = mi === meshes.length - 1 ? count - k : Math.round(count * areas[mi] / tot), sm = new MeshSurfaceSampler(m).setRandomGenerator(r).build();
    for (let i = 0; i < n && k < count; i++, k++) { sm.sample(v); v.applyMatrix4(m.matrixWorld); pos[k * 3] = v.x; pos[k * 3 + 1] = v.y; pos[k * 3 + 2] = v.z; } });
  return pointsFromPositions(pos, opt, seed);
}
// k: 0 nothing, about .6 the points are on the surface, 1 the matter is there and the points are gone.
export function materialize(points, meshes, k, t = 0) {
  const u = points.material.uniforms; u.uForm.value = ramp(k, 0, .62); u.uAlpha.value = 1 - ramp(k, .72, 1); u.uTime.value = t; points.visible = k > 0 && k < 1;
  const o = ramp(k, .5, .98);
  for (const m of meshes) { m.visible = o > 0; const ms = Array.isArray(m.material) ? m.material : [m.material]; for (const mat of ms) { if (mat.userData.baseOpacity === undefined) mat.userData.baseOpacity = mat.opacity; mat.alphaHash = o < 1; mat.opacity = mat.userData.baseOpacity * (o < 1 ? o : 1); mat.needsUpdate = mat.userData.wasHash !== mat.alphaHash; mat.userData.wasHash = mat.alphaHash; } }
}
export function allMeshes(obj) { const a = []; obj.traverse(o => { if (o.isMesh) a.push(o); }); return a; }

// ---- lights
export function moon(scene, { dir = [-1, .5, .3], intensity = 2.2, size = 30, far = 120, map = 4096, bias = -0.0004 } = {}) {
  const l = new THREE.DirectionalLight(0xdfe8ff, intensity); l.position.set(...dir).normalize().multiplyScalar(far * .5); l.castShadow = true; l.shadow.mapSize.set(map, map);
  const c = l.shadow.camera; c.left = -size; c.right = size; c.top = size; c.bottom = -size; c.near = .5; c.far = far; l.shadow.bias = bias; l.shadow.normalBias = .02; scene.add(l); scene.add(l.target); return l;
}
export function softbox(scene, { pos = [4, 6, 4], look = [0, 0, 0], w = 6, h = 6, intensity = 8, color = 0xffffff } = {}) {
  const l = new THREE.RectAreaLight(color, intensity, w, h); l.position.set(...pos); l.lookAt(...look); scene.add(l); return l;
}
export function spot(scene, { pos = [0, 6, 0], look = [0, 0, 0], intensity = 60, angle = .5, penumbra = .7, shadow = true, map = 2048, distance = 0, decay = 2 } = {}) {
  const l = new THREE.SpotLight(0xffffff, intensity, distance, angle, penumbra, decay); l.position.set(...pos); l.target.position.set(...look); scene.add(l); scene.add(l.target);
  if (shadow) { l.castShadow = true; l.shadow.mapSize.set(map, map); l.shadow.bias = -0.0003; l.shadow.normalBias = .02; l.shadow.camera.near = .2; l.shadow.camera.far = 80; } return l;
}
// a camera pose blended along keys [{t, p:[x,y,z], l:[x,y,z], f}] with smooth easing between keys
export function camPath(cam, keys, t) {
  let i = 0; while (i < keys.length - 2 && t > keys[i + 1].t) i++; const a = keys[i], b = keys[Math.min(i + 1, keys.length - 1)], k = a === b ? 0 : (b.ease || smoother)(ramp(t, a.t, b.t));
  cam.position.set(lerp(a.p[0], b.p[0], k), lerp(a.p[1], b.p[1], k), lerp(a.p[2], b.p[2], k)); cam.lookAt(lerp(a.l[0], b.l[0], k), lerp(a.l[1], b.l[1], k), lerp(a.l[2], b.l[2], k));
  const f = lerp(a.f || 35, b.f || 35, k); if (Math.abs(cam.fov - f) > 1e-4) { cam.fov = f; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
}
export function makeScene(bg = 0x000000) { const s = new THREE.Scene(); s.background = new THREE.Color(bg); return s; }
export function makeCam(fov = 35, near = .05, far = 400) { return new THREE.PerspectiveCamera(fov, 1920 / 1080, near, far); }
// flat shape from a ring of [x,y] pairs, extruded to depth, lying in the XZ plane (y up)
export function slab(ring, depth, { bevel = 0, holes = [] } = {}) {
  const sh = new THREE.Shape(ring.map(p => new THREE.Vector2(p[0], -p[1]))); for (const h of holes) sh.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0], -p[1]))));
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 4 }); g.rotateX(-Math.PI / 2); return g;
}
export { THREE };

// ---- added for the series
// a value along keys [[t, v], ...] (numbers or arrays of numbers), eased between keys; before the first key it is the first value
export function key(t, ks, e = smoother) { let i = 0; while (i < ks.length - 2 && t > ks[i + 1][0]) i++; const a = ks[i], b = ks[Math.min(i + 1, ks.length - 1)], k = a === b ? 0 : (b[2] || e)(ramp(t, a[0], b[0]));
  return Array.isArray(a[1]) ? a[1].map((v, j) => lerp(v, b[1][j], k)) : lerp(a[1], b[1], k); }
export const pulse = (t, a, b, fi = .3, fo = .3) => Math.min(ramp(t, a, a + fi), 1 - ramp(t, b - fo, b));     // 1 between a and b
export const inOut = x => smoother(x), outBack = x => { x = clamp(x); const c = 1.4; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
export const bounce = x => { x = clamp(x); return 1 - Math.abs(Math.cos(x * Math.PI * 2.5)) * Math.pow(1 - x, 2.2); };     // lands and settles
