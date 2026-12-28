// Open daylight: a sky, a sun, distance air, water, mountains and coloured materials, for a set that is outdoors.
//
//   import { daylight, water, ridge } from '@engine/world/outdoor.js';
//   const day = daylight(W);                          the theme's mood ("sky": { "mood": ... }), or daylight(W, { mood: 'morning' })
//   water(W, { size: [600, 600], y: 0 });             a sea or a pool; it moves on the shot's own time, so a hold stills it
//   ridge(W, { at: [0, -4, -420], length: 900, height: 90 });       mountains far away
//   box(4, 2, 4, 'stone', ...)                        new names for mat(): stone, rock, gold, copper, bronze, verdigris
//
// daylight() adds one prop, 'sky', always in view: the sky's colours, the sun (its light and shadows) and the air. The page
// draws a preview of it; cycles/render.py («outdoors») traces it. Both read the same description, the cy dict of the sky's
// mesh, so a change of mood is in the hash of every frame that shows the sky, and in no other. Colours here are sRGB, 0 to 1.
// A film with rooms and open air: daylight(W, { always: false }) and W.show('sky') in the shots outdoors. Two moods: two
// skies under two names (name: 'sky_morning'), one in view at a time. day.sky.userData.emit (0 to 1) dims the whole day.
// The look is the theme's: themes/daylight.json (tone "agx", saturation 1). In black and white a sky is only a grey card.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { tex, rng } from '../page/kit.js';
import { THEME } from '../page/theme.js';
import { LIBRARY, std, mat, mesh, group, gPlane, gSphere } from './world.js';

// ---- the moods. sun.dir: from the ground toward the sun (x right, y up, z toward the viewer). power: the sun's strength.
// air: how fast the distance fades, per metre (0.002: half gone at 350 m). glow: the light around the sun. shade: the tint of
// the sky's light in the shadows.
export const MOODS = {
  sunset: { horizon: [.93, .73, .57], zenith: [.05, .22, .52], curve: .42, glow: [1, .72, .42], shade: [.82, 1.0, 1.3], air: .0011, sun: { dir: [.76, .24, .5], rgb: [1, .75, .50], power: 7.5, angle: .9 } },
  morning: { horizon: [.80, .87, .93], zenith: [.04, .31, .74], curve: .4, glow: [1, .93, .8], shade: [.92, 1.0, 1.15], air: .0009, sun: { dir: [-.80, .46, .42], rgb: [1, .88, .72], power: 6.5, angle: .6 } },
};
const lin = c => c.map(v => +(v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4)).toFixed(5));

// ---- the materials on the page (the preview); their real surfaces are in cycles/render.py
const wall = () => tex('concrete_wall_003_diff.jpg', { srgb: true });
Object.assign(LIBRARY, {
  stone: () => std('stone', { color: new THREE.Color(.95, .80, .60), roughness: .86, map: wall() }),
  rock: () => std('rock', { color: new THREE.Color(.12, .125, .085), roughness: .95 }),
  gold: () => std('gold', { color: new THREE.Color(.9, .61, .23), metalness: 1, roughness: .27 }),
  copper: () => std('copper', { color: new THREE.Color(.86, .37, .2), metalness: 1, roughness: .24 }),
  bronze: () => std('bronze', { color: new THREE.Color(.26, .145, .083), metalness: 1, roughness: .4 }),
  verdigris: () => std('verdigris', { color: new THREE.Color(.1, .2, .17), metalness: .5, roughness: .5 }),
});

// a colour of the sky in a direction, as cycles/render.py computes it
function day(cy, x, y, z, out) {
  const s = cy.sun.dir, n = Math.hypot(...s), d = Math.max(0, (x * s[0] + y * s[1] + z * s[2]) / n), k = Math.pow(Math.max(y, 0), cy.curve), g = Math.pow(d, 8) * .16 + Math.pow(d, 160) * 1.2;
  for (let i = 0; i < 3; i++) out[i] = cy.horizon[i] + (cy.zenith[i] - cy.horizon[i]) * k + cy.glow[i] * g;
  return out;
}
const SKY_VERT = 'varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position = p.xyww; }';      // always behind everything, whatever the lens' far limit
const SKY_FRAG = `uniform vec3 hor, zen, glow, sun, srgb; uniform float curve, k, disc; varying vec3 vD;
  void main() { vec3 v = normalize(vD); float d = max(dot(v, sun), 0.); vec3 c = mix(hor, zen, pow(max(v.y, 0.), curve)) + glow * (pow(d, 8.) * .16 + pow(d, 160.) * 1.2) + srgb * 30. * smoothstep(disc, 1. - (1. - disc) * .65, d); gl_FragColor = vec4(c * k, 1.); }`;

export function daylight(W, { mood, name = 'sky', always = true, span = 60, ...own } = {}) {
  const id = mood || (THEME.sky && THEME.sky.mood) || 'sunset', M = MOODS[id];
  if (!M) throw new Error('daylight: no mood ' + id + ' (they are ' + Object.keys(MOODS).join(', ') + ')');
  const o = { ...M, ...own, sun: { ...M.sun, ...own.sun } }, n = Math.hypot(...o.sun.dir);
  if (!(n > 0) || o.sun.dir[1] <= 0) throw new Error('daylight: sun.dir is [x, y, z] from the ground toward the sun, y above 0');
  const cy = { m: 'sky', mood: id, horizon: lin(o.horizon), zenith: lin(o.zenith), curve: o.curve, glow: lin(o.glow), shade: o.shade, air: o.air, sun: { dir: o.sun.dir.map(v => +(v / n).toFixed(5)), rgb: o.sun.rgb, power: o.sun.power, angle: o.sun.angle } };
  const v3 = a => new THREE.Vector3(...a), m = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, toneMapped: false, fog: false,
    uniforms: { hor: { value: v3(cy.horizon) }, zen: { value: v3(cy.zenith) }, glow: { value: v3(cy.glow) }, sun: { value: v3(cy.sun.dir) }, srgb: { value: v3(cy.sun.rgb) }, curve: { value: cy.curve }, k: { value: 1 }, disc: { value: Math.cos(cy.sun.angle * .62 * Math.PI / 180) } } });
  m.userData.cy = cy;
  const prop = group(), dome = mesh(gSphere(1, 32), m, null, null, prop); dome.name = name; dome.frustumCulled = false; dome.castShadow = dome.receiveShadow = false; dome.renderOrder = -10; dome.userData.layer = 3;      // drawn, but no occluder: the page's points of light are never behind it
  // the sun on the page. It is not one of the set's lights (W.light): the path tracer makes it from the sky's description
  const sun = new THREE.DirectionalLight(new THREE.Color(...cy.sun.rgb), cy.sun.power), c = sun.shadow.camera; sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -.0004; sun.shadow.normalBias = .04;
  c.left = c.bottom = -span; c.right = c.top = span; c.near = 1; c.far = span * 8; sun.position.set(...cy.sun.dir).multiplyScalar(span * 4); prop.add(sun, sun.target);
  // what metals and water mirror on the page: the sky, painted once
  const w = 256, h = 128, px = new Float32Array(w * h * 4), out = [0, 0, 0];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const la = ((j + .5) / h - .5) * Math.PI, lo = ((i + .5) / w - .5) * 2 * Math.PI, q = (j * w + i) * 4; day(cy, Math.cos(la) * Math.cos(lo), Math.sin(la), Math.cos(la) * Math.sin(lo), out); for (let e = 0; e < 3; e++) px[q + e] = Math.min(out[e], 8) * (la < 0 ? .5 : 1); px[q + 3] = 1; }
  const map = new THREE.DataTexture(px, w, h, THREE.RGBAFormat, THREE.FloatType); map.mapping = THREE.EquirectangularReflectionMapping; map.colorSpace = THREE.LinearSRGBColorSpace; map.magFilter = map.minFilter = THREE.LinearFilter; map.needsUpdate = true;
  const env = W.ctx && W.ctx.renderer ? new THREE.PMREMGenerator(W.ctx.renderer).fromEquirectangular(map).texture : map;
  W.prop(name, prop, always);
  const S = { sky: dome, sun, cy, env, prop, fog: new THREE.FogExp2(new THREE.Color(...cy.horizon).multiplyScalar(.92), cy.air * .75) };
  if (!W.skies) { W.skies = []; W.waters = W.waters || []; W.onSync.push(cam => follow(W, cam)); }
  W.skies.push(S); return S;
}

// after a shot's update: the first sky in view gives the page its light, its reflections and its air; the water gets its clock
function follow(W, cam) {
  let on = null; for (const S of W.skies) if (!on && S.sky._ev && S.sky._ef > .5) on = S;
  if (!W.indoors) W.indoors = { env: W.scene.environment, k: W.scene.environmentIntensity };
  for (const S of W.skies) { const k = S === on ? (S.sky.userData.emit ?? 1) : 0; S.sun.visible = k > 0; S.sun.intensity = S.cy.sun.power * k; S.sky.material.uniforms.k.value = k; if (S !== on) S.sky.layers.set(4); }
  W.scene.environment = on ? on.env : W.indoors.env; W.scene.environmentIntensity = on ? (on.sky.userData.emit ?? 1) : W.indoors.k; W.scene.fog = on ? on.fog : null;
  if (on && cam && cam.far < 6000) { cam.far = 6000; cam.near = Math.max(cam.near, .1); cam.updateProjectionMatrix(); }      // a mountain is farther than a room's wall
}

// ---- water: a flat sheet that mirrors the sky. ripple: 0 (glass) to 1 (a breeze)
let ripples = null;
function rippleMap() {
  if (ripples) return ripples;
  const n = 256, h = new Float32Array(n * n), r = rng(7), waves = Array.from({ length: 26 }, () => [Math.round((r() - .5) * 14), Math.round(3 + r() * 22) * (r() < .5 ? -1 : 1), r() * 6.283, r()]);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let v = 0; for (const [a, b, p, k] of waves) v += k * Math.sin((a * i + b * j) / n * 6.28319 + p) / Math.hypot(a, b); h[j * n + i] = v; }
  const px = new Uint8Array(n * n * 4), at = (i, j) => h[((j + n) % n) * n + (i + n) % n];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = new THREE.Vector3((at(i - 1, j) - at(i + 1, j)) * 2.2, (at(i, j - 1) - at(i, j + 1)) * 2.2, 1).normalize(), q = (j * n + i) * 4; px[q] = (v.x * .5 + .5) * 255; px[q + 1] = (v.y * .5 + .5) * 255; px[q + 2] = (v.z * .5 + .5) * 255; px[q + 3] = 255; }
  ripples = new THREE.DataTexture(px, n, n); ripples.wrapS = ripples.wrapT = THREE.RepeatWrapping; ripples.magFilter = THREE.LinearFilter; ripples.minFilter = THREE.LinearMipmapLinearFilter; ripples.generateMipmaps = true; ripples.anisotropy = 16; ripples.needsUpdate = true; return ripples;
}
export function water(W, { size = [600, 600], y = 0, at = [0, 0], ripple = .5, name = 'water', always = true } = {}) {
  const nm = rippleMap().clone(); nm.repeat.set(size[0] / 14, size[1] / 14); nm.needsUpdate = true;
  const m = std({ m: 'water', ripple }, { color: new THREE.Color(.006, .03, .034), roughness: .09, metalness: 0, normalMap: nm }); m.normalScale.setScalar(ripple * .5);
  const g = group(null, [at[0], y, at[1]]), o = mesh(gPlane(size[0], size[1]), m, null, [-Math.PI / 2, 0, 0], g); o.castShadow = false; o.name = name; W.prop(name, g, always);
  W.onSync.push(() => { const t = W.flowTime || 0; o.userData.flow = t; nm.offset.set(t * .012, t * .03); }); return o;
}

// ---- mountains: a long strip of ground whose height is noise, made once from its seed
export function ridge(W, { at = [0, 0, -400], length = 900, depth = 260, height = 80, seed = 3, turn = 0, steps = [220, 48], name = 'ridge' + seed, material = 'rock', always = true } = {}) {
  const r = rng(seed), waves = Array.from({ length: 34 }, (_, i) => { const f = 1.6 * Math.pow(1.17, i), a = r() * 6.283; return [Math.cos(a) * f, Math.sin(a) * f, r() * 6.283, 1 / Math.pow(f, 1.05)]; });
  const g = new THREE.PlaneGeometry(length, depth, steps[0], steps[1]); g.rotateX(-Math.PI / 2); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), u = x / length * 2, v = z / depth * 2; let h = 0, sum = 0; for (const [a, b, c, k] of waves) { h += k * (1 - Math.abs(Math.sin(a * x / length * 3 + b * z / length * 3 + c)) * 1.6); sum += k; }
    const edge = Math.max(0, 1 - v * v) * Math.max(0, 1 - Math.pow(Math.abs(u), 4)); p.setY(i, Math.max(0, (.42 + h / sum * 1.5)) * edge * height); }
  const q = mergeVertices(g); q.computeVertexNormals(); const G = group(null, at, [0, turn, 0]), o = mesh(q, mat(material), null, null, G); o.castShadow = false; o.name = name; W.prop(name, G, always); return o;
}
