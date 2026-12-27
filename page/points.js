// Points of light, the film's second material: people, data, anything not yet solid. Always drawn live, over the path-traced
// frame, with the solid world as their occluder. Two kinds: a cloud that gathers onto a shape (kit.js, pointsFromPositions),
// and a flow that travels from one set of places to another. Both are pure functions of the numbers a shot gives them.
import * as THREE from 'three';
import { rng } from './kit.js';
import { L_LIVE } from './engine.js';
import { pointsTint } from './theme.js';
// The colour of the light (theme: palette.points). White in the default theme, and then the shaders are word for word the
// ones the delivered films were drawn with; another colour is written into them as a constant.
const TINT = pointsTint(), LIGHT = TINT ? `vec3(${TINT.map(v => v.toFixed(5)).join(', ')}) * uGain` : 'vec3(uGain)';
const PR = +(new URLSearchParams(location.search).get('pr') || 2);
export const live = o => { o.layers.set(L_LIVE); o.userData.live = true; o.frustumCulled = false; o.visible = false; (window.__live = window.__live || []).push(o); return o; };

// n points spread through boxes [[cx, cy, cz, sx, sy, sz], ...] (share by volume, or by the 7th number if given)
export function inBoxes(boxes, n, seed = 3) { const r = rng(seed), w = boxes.map(b => b[6] ?? Math.max(1e-9, b[3] * b[4] * b[5])), tot = w.reduce((a, b) => a + b, 0), out = new Float32Array(n * 3); let k = 0;
  boxes.forEach((b, bi) => { const m = bi === boxes.length - 1 ? n - k : Math.round(n * w[bi] / tot); for (let i = 0; i < m && k < n; i++, k++) { out[k * 3] = b[0] + (r() - .5) * b[3]; out[k * 3 + 1] = b[1] + (r() - .5) * b[4]; out[k * 3 + 2] = b[2] + (r() - .5) * b[5]; } }); return out; }
// a cloud that gathers. form(k, alpha, t): k 0 scattered .. 1 on the shape. size: a point's width in millimetres.
// order: [ax, ay, az, lo, hi] makes it gather along an axis (the stack hardens from the bottom up, the rail from left to right).
const PXK = PR * 1080 / (2 * Math.tan(15 * Math.PI / 180));      // pixels a metre covers at one metre, for a 30 degree lens
const C_VERT = `uniform float uForm, uSize, uSpread, uPx, uRise, uGone; uniform vec4 uOrd; uniform vec2 uY; uniform vec3 uFrom; attribute vec3 aDir; attribute float aSeed; varying float vA; varying float vTw;
float eio(float x){ x = clamp(x, 0., 1.); return x*x*x*(x*(x*6.-15.)+10.); }
void main(){ float kr = uForm * (1. + uRise) - mix(aSeed, clamp((dot(position, uOrd.xyz) - uY.x) / max(1e-4, uY.y - uY.x), 0., 1.) * .85 + aSeed * .15, uOrd.w) * uRise, k = eio(kr); vec3 p = mix(position + aDir * uSpread * (.35 + aSeed) + uFrom, position, k);
  vec4 mv = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * mv; vA = mix(.3, 1., k) * smoothstep(0., .1, uForm) * mix(1., 1. - smoothstep(1.1, 1.8, kr), uGone); vTw = aSeed;
  gl_PointSize = max(1.2 * ${PR.toFixed(1)}, uSize * uPx * mix(1.5, 1., k) * (.55 + aSeed * .9) / max(.001, -mv.z)); }`;
const C_FRAG = `uniform float uAlpha, uGain, uTime; varying float vA; varying float vTw; void main(){ vec2 c = gl_PointCoord - .5; float d = dot(c, c); if (d > .25) discard; float a = smoothstep(.25, .02, d) * vA * uAlpha * (.8 + .2 * sin(uTime * 2.6 + vTw * 40.)); gl_FragColor = vec4(${LIGHT} * a, a); }`;
export function cloud(parent, pos, { size = 4, spread = .6, gain = 1.5, from = [0, 0, 0], seed = 7, stagger = .35, order = null, gone = 0 } = {}) { const n = pos.length / 3, g = new THREE.BufferGeometry(), dir = new Float32Array(n * 3), sd = new Float32Array(n), r = rng(seed);
  for (let i = 0; i < n; i++) { const u = r() * 2 - 1, a = r() * 6.2832, q = Math.sqrt(1 - u * u); dir[i * 3] = q * Math.cos(a); dir[i * 3 + 1] = u; dir[i * 3 + 2] = q * Math.sin(a); sd[i] = r(); }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
  const m = new THREE.ShaderMaterial({ vertexShader: C_VERT, fragmentShader: C_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uForm: { value: 0 }, uSize: { value: size * .001 }, uSpread: { value: spread }, uRise: { value: stagger }, uGone: { value: gone }, uOrd: { value: new THREE.Vector4(order ? order[0] : 0, order ? order[1] : 1, order ? order[2] : 0, order ? 1 : 0) }, uY: { value: new THREE.Vector2(order ? order[3] : 0, order ? order[4] : 1) }, uAlpha: { value: 1 }, uGain: { value: gain }, uTime: { value: 0 }, uPx: { value: PXK }, uFrom: { value: new THREE.Vector3(...from) } } });
  const p = live(new THREE.Points(g, m)); parent.add(p);
  return { p, m, form(k, alpha = 1, t = 0) { const u = m.uniforms; u.uForm.value = k; u.uAlpha.value = alpha; u.uTime.value = t; p.visible = alpha > .002 && k > 0; } }; }

const F_VERT = `uniform float uT, uStagger, uArc, uSize, uPx, uHold, uTime; attribute vec3 aFrom; attribute float aSeed; varying float vA;
float eio(float x){ x = clamp(x, 0., 1.); return x*x*x*(x*(x*6.-15.)+10.); }
void main(){ float k = clamp(uT * (1. + uStagger) - aSeed * uStagger, 0., 1.), e = eio(k); vec3 p = mix(aFrom, position, e); p.y += sin(e * 3.14159) * uArc * (.4 + fract(aSeed * 7.3));
  p.x += sin(aSeed * 40. + e * 5.) * uArc * .12 * sin(e * 3.14159); vec4 mv = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * mv;
  vA = smoothstep(0., .06, k) * mix(1. - smoothstep(.9, 1., k), 1., uHold) * (.75 + .25 * sin(uTime * 3. + aSeed * 50.));
  gl_PointSize = max(1.2 * ${PR.toFixed(1)}, uSize * uPx * (.6 + fract(aSeed * 3.7) * .8) / max(.001, -mv.z)); }`;
const F_FRAG = `uniform float uAlpha, uGain; varying float vA; void main(){ vec2 c = gl_PointCoord - .5; float d = dot(c, c); if (d > .25) discard; float a = smoothstep(.25, .02, d) * vA * uAlpha; gl_FragColor = vec4(${LIGHT} * a, a); }`;
// a flow: point i leaves from[i] and arrives at to[i]; t 0..1 moves them all, staggered. hold: they stay lit where they arrive.
export function flow(parent, from, to, { size = 5, gain = 1.6, stagger = 1.2, arc = .12, hold = 0, seed = 5 } = {}) { const n = to.length / 3, g = new THREE.BufferGeometry(), sd = new Float32Array(n), r = rng(seed); for (let i = 0; i < n; i++) sd[i] = r();
  g.setAttribute('position', new THREE.BufferAttribute(to, 3)); g.setAttribute('aFrom', new THREE.BufferAttribute(from, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
  const m = new THREE.ShaderMaterial({ vertexShader: F_VERT, fragmentShader: F_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT: { value: 0 }, uStagger: { value: stagger }, uArc: { value: arc }, uSize: { value: size * .001 }, uPx: { value: PXK }, uHold: { value: hold }, uTime: { value: 0 }, uAlpha: { value: 1 }, uGain: { value: gain } } });
  const p = live(new THREE.Points(g, m)); parent.add(p); return { p, n, t(k, alpha = 1, time = 0) { m.uniforms.uT.value = k; m.uniforms.uAlpha.value = alpha; m.uniforms.uTime.value = time; p.visible = alpha > .002 && k > 0 && (hold || k < 1); } }; }
// a thin frame of light (a rectangle of lines) lying in the plane of a parent group: frame(parent, w, h)
export function frame(parent, w, h, gain = 3) { const g = new THREE.BufferGeometry().setFromPoints([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(p => new THREE.Vector3(p[0], p[1], 0))); const o = live(new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: TINT ? new THREE.Color(gain * TINT[0], gain * TINT[1], gain * TINT[2]) : new THREE.Color(gain, gain, gain), transparent: true }))); parent.add(o); return o; }
