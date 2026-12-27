// The series engine: one page per episode that can draw any moment of it. __seek(t) renders the frame at t seconds, exactly,
// every time. An episode is a declarative file (see episodes/e02_1.2/episode.js): its world, its shots with start times taken
// from the voice, and its course furniture. This file owns the renderer, the grade, the plate compositing and the export of
// the scene's state for the path tracer.
//
// Two renderers, one scene. Every solid thing in the world is a three.js mesh whose material names a library material
// (material.userData.cy). The page can draw it itself (raster, for looking and as the fallback), or show a frame path-traced by
// Blender Cycles from the very same meshes, matrices, lights and camera (cycles/export.cjs writes them, cycles/render.py renders
// them). Over a path-traced frame the page still draws its live layer: points of light, with the solid world as their
// occluder, and all type. Layers: 0 the solid set, 1 live (points, beams), 2 the plate, 3 glass and other things that must not
// occlude, 4 ghosts (solid things still arriving) and hidden things.
import * as THREE from 'three';
import { EffectComposer, Pass, EffectPass, ShaderPass, BloomEffect, NoiseEffect, VignetteEffect, DepthOfFieldEffect, ToneMappingEffect, ToneMappingMode, HueSaturationEffect, BrightnessContrastEffect, BlendFunction } from 'postprocessing';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { fetchJSON, ramp, whenTexturesLoaded } from './kit.js';
import { initType, updateType, line, at, tx, section, sectionStart, setTime, itemClock, ACCENT } from './type.js';
import { buildFurniture } from './furniture.js';

export const L_SET = 0, L_LIVE = 1, L_PLATE = 2, L_GLASS = 3, L_OFF = 4;
const Q = new URLSearchParams(location.search), PR = +(Q.get('pr') || 2), ONLY = Q.get('only'), LANG = Q.get('lang') || 'en', PLATES = Q.get('plates') !== '0'; window.__lang = LANG;
export const TEXREG = {};                 // id -> canvas: every texture that carries words or marks, for both renderers

class SetPass extends Pass {
  constructor() { super('SetPass'); this.needsSwap = false; this.plate = false; this.depthMat = new THREE.MeshBasicMaterial({ colorWrite: false }); }
  render(renderer, inputBuffer) { const sc = this.scene, cam = this.camera; renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer); renderer.setClearColor(0x000000, 1); renderer.clear(true, true, false);
    if (!this.plate) { cam.layers.set(L_SET); cam.layers.enable(L_LIVE); cam.layers.enable(L_GLASS); renderer.shadowMap.autoUpdate = true; renderer.render(sc, cam); return; }
    const ac = renderer.autoClear, bg = sc.background; renderer.autoClear = false; sc.background = null; renderer.shadowMap.autoUpdate = false;
    cam.layers.set(L_PLATE); renderer.render(sc, cam);
    sc.overrideMaterial = this.depthMat; cam.layers.set(L_SET); renderer.render(sc, cam); sc.overrideMaterial = null;
    cam.layers.set(L_LIVE); renderer.render(sc, cam); renderer.autoClear = ac; sc.background = bg; } }

export async function run(EP) {
  RectAreaLightUniformsLib.init();
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance', stencil: false, depth: false });
  renderer.setPixelRatio(PR); renderer.setSize(1920, 1080, false); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: PR >= 2 ? 4 : 8 });
  const blankCam = new THREE.PerspectiveCamera(), pass = new SetPass(); pass.scene = new THREE.Scene(); pass.camera = blankCam; composer.addPass(pass);
  const dof = new DepthOfFieldEffect(blankCam, { focusDistance: 10, focusRange: 10, bokehScale: 2, resolutionScale: .5 });
  const bloom = new BloomEffect({ intensity: 1, luminanceThreshold: 1, luminanceSmoothing: .25, mipmapBlur: true, radius: .8, levels: 8 });
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }), monoFx = new HueSaturationEffect({ saturation: -1 }), grade = new BrightnessContrastEffect({ brightness: 0, contrast: .06 });
  const grain = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY, premultiply: false }); grain.blendMode.opacity.value = .22;
  const vig = new VignetteEffect({ offset: .3, darkness: .62 });
  // exposure before the look: one number per shot, so a dark shot can be lifted without touching its lights
  const expo = new ShaderPass(new THREE.ShaderMaterial({ uniforms: { inputBuffer: { value: null }, uPx: { value: new THREE.Vector2(1 / (1920 * PR), 1 / (1080 * PR)) }, uE: { value: 1 } }, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 1., 1.); }',
    // a pixel that is not a number is spread by the bloom into black blocks (the welcome film's «clipping»): it takes its neighbours' mean
    fragmentShader: `uniform sampler2D inputBuffer; uniform vec2 uPx; uniform float uE; varying vec2 vUv;
      bool bad(vec3 c) { return any(isnan(c)) || any(isinf(c)) || !(c.r >= 0. && c.r < 60000.) || !(c.g >= 0. && c.g < 60000.) || !(c.b >= 0. && c.b < 60000.); }
      void main() { vec4 c = texture2D(inputBuffer, vUv);
        if (bad(c.rgb)) { vec3 s = vec3(0.); float n = 0.; for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { vec3 q = texture2D(inputBuffer, vUv + vec2(float(i), float(j)) * uPx).rgb; if (!bad(q)) { s += q; n += 1.; } } c.rgb = n > 0. ? s / n : vec3(0.); }
        gl_FragColor = vec4(c.rgb * uE, 1.); }` }), 'inputBuffer');
  const dofPass = new EffectPass(blankCam, dof), lookPass = new EffectPass(blankCam, bloom, tone, monoFx, grade, vig, grain);
  composer.addPass(expo); composer.addPass(dofPass); composer.addPass(lookPass);

  const base = '/ep/' + LANG + '/', TIMEF = await fetchJSON(base + 'time.json'), SCRIPT = await fetchJSON(base + 'script.json'); let CUES = null; if (LANG !== 'en') { try { CUES = await fetchJSON(base + 'cues.json'); } catch (e) { CUES = {}; } }
  // Reading pass (README): breaths in the voice (time.json "pauses", from plan.json <lang>.pauses via tools/tiempo.py). TIMEF is the
  // film's clock; TIME, the clock the world and its shots are built on, is the film's clock without the breaths, to the millisecond
  // it was before them, so every shot, frame number and plate hash stays as it was. Without breaths TIME is TIMEF.
  const TIME = TIMEF.pauses && TIMEF.pauses.length ? worldClock(TIMEF) : TIMEF;
  if (EP.read) document.getElementById('type').classList.add('read');
  if (EP.accent) { const ty = document.getElementById('type'); ty.classList.add('accent'); ty.style.setProperty('--acc', ACCENT); }      /* opt-in type accent: page.html #type.accent */      /* opt-in type floor (README «Reading pass»): page.html #type.read */
  initType(TIME, SCRIPT, LANG, CUES); window.__time = TIMEF; document.documentElement.lang = LANG;
  const api = { line, at, tx, section, sectionStart, TIME, SCRIPT, LANG }, ctx = { renderer, PR, ...api };
  const W = await EP.world(ctx); window.__world = W;
  // the plate: a path-traced frame drawn behind the live layer
  const plateMat = new THREE.ShaderMaterial({ uniforms: { tMap: { value: null } }, depthTest: false, depthWrite: false, toneMapped: false, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'uniform sampler2D tMap; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(tMap, vUv).rgb, 1.); }' });
  // a flowing breath (below) shows the world between two traced frames: the plate is then a mix of both (only then is this used)
  const plateMix = new THREE.ShaderMaterial({ uniforms: { tMap: { value: null }, tMap2: { value: null }, uMix: { value: 0 } }, depthTest: false, depthWrite: false, toneMapped: false, vertexShader: plateMat.vertexShader, fragmentShader: 'uniform sampler2D tMap, tMap2; uniform float uMix; varying vec2 vUv; void main() { gl_FragColor = vec4(mix(texture2D(tMap, vUv).rgb, texture2D(tMap2, vUv).rgb, uMix), 1.); }' });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), plateMat); quad.frustumCulled = false; quad.renderOrder = -100; quad.layers.set(L_PLATE); W.scene.add(quad);
  const exr = new EXRLoader().setDataType(THREE.HalfFloatType); let plateTex = null, plateKey = '', plate2 = null, plate2Key = '';
  // a shot starts a little before its first word and runs until the next begins; shots cut unless they ask for a fade
  const plan = []; for (const S of EP.shots) { const t0 = S.from === 'start' ? 0 : S.at ? S.at(api) : line(S.from).start - (S.lead ?? .25); plan.push({ S, t0 }); }
  plan.sort((a, b) => a.t0 - b.t0); plan.forEach((p, k) => { p.t1 = plan[k + 1] ? plan[k + 1].t0 : TIME.total; });
  const built = []; itemClock(1);
  for (const p of plan) { if (ONLY && !ONLY.split(',').includes(p.S.id)) continue; const b = await p.S.build({ ...ctx, W, t0: p.t0, t1: p.t1, dur: p.t1 - p.t0 }); b.id = p.S.id; b.cycles = p.S.cycles !== false;
    b.f0 = Math.ceil(p.t0 * 30 - 1e-6); b.f1 = Math.ceil(p.t1 * 30 - 1e-6) - 1; b.man = null;
    if (PLATES && b.cycles) { try { const r = await fetch(`/plates/${LANG}/${b.id}/manifest.json`); if (r.ok) b.man = await r.json(); } catch (e) { } }
    built.push({ b, t0: p.t0, t1: p.t1 }); document.title = 'built ' + b.id; }
  itemClock(0); setTime(TIMEF);
  // each breath holds the world on one frame h (world clock) for P frames: the last frame of the shot on screen when the take ends,
  // if that shot is cut before the next take begins (the breath falls at a cut: the camera has eased to rest there); otherwise the
  // frame where the take ends (a hold inside a moving shot: avoid, the camera stops dead)
  // With time.json "pause_flow" (plan.json <lang>.breaths.flow), a breath that does NOT fall at a cut is not a hold: the world runs on
  // at a slowed pace across a window centred on the silence (at least 2.5 times the breath, speed eased from 1 down and back to 1,
  // never under 0.2), the plate a mix of the two traced frames it falls between. No frame is new to the path tracer.
  const holds = []; if (TIME !== TIMEF) { let cf = 0; for (const p of TIMEF.pauses) { const L = TIME.lines, i = L.findIndex(l => l.id === p.after), a = L[i].end, nx = L[i + 1].start, e = built.find(x => a >= x.t0 && a < x.t1) || built[built.length - 1], end = e.t1 <= nx + 1e-6, h = end ? e.b.f1 : Math.ceil(a * 30 - 1e-6), P = Math.round(p.dur * 30);
    if (!end && TIMEF.pause_flow) { const Df = Math.max(Math.round((nx - a) * 30) + P, Math.ceil(2.5 * P)), Dw = Df - P, prev = holds[holds.length - 1], lo = Math.max(e.b.f0 + 1, prev ? (prev.flow ? prev.wa + prev.Dw : prev.h) + 1 : 0), hi = e.b.f1 - 1;
      let wa = Math.round((a + nx) / 2 * 30 - Dw / 2); wa = Math.min(Math.max(wa, lo), hi - Dw);
      if (wa >= lo) { holds.push({ flow: true, wa, Dw, Df, P, k: 2 * P / Df, F0: wa + cf, id: e.b.id, end, after: p.after }); cf += P; continue; } }
    holds.push({ h, P, F0: h + cf, id: e.b.id, end, after: p.after }); cf += P; } }
  window.__holds = holds;
  const flowW = (H, x) => H.wa + H.Df * (x - H.k / 2 * (x - Math.sin(2 * Math.PI * x) / (2 * Math.PI)));      // world frame at x (0..1) of a flowing breath
  // film time -> world time. On whole frames it is exact frame arithmetic, so a frame shows the very state it showed before the breaths
  const toWorld = t => { if (!holds.length) return t; const F = t * 30, Fi = Math.round(F), ex = Math.abs(F - Fi) < 1e-6, G = ex ? Fi : F; let c = 0;
    for (const H of holds) { if (H.flow) { const s = H.wa + c; if (G <= s) break; if (G < s + H.Df) return flowW(H, (G - s) / H.Df) / 30; c += H.P; continue; }
      if (G <= H.h + c) break; if (G <= H.h + c + H.P) return H.h / 30; c += H.P; } return ex ? (Fi - c) / 30 : t - c / 30; };
  const toFilm = tw => { const Wf = tw * 30; let c = 0; for (const H of holds) { if (H.flow) { if (Wf <= H.wa + 1e-9) break; if (Wf < H.wa + H.Dw) { let x0 = 0, x1 = 1; for (let n = 0; n < 40; n++) { const m = (x0 + x1) / 2; if (flowW(H, m) < Wf) x0 = m; else x1 = m; } return (H.wa + c + x0 * H.Df) / 30; } c += H.P; continue; }
      if (tw > H.h / 30 + 1e-9) c += H.P; } return tw + c / 30; };
  const apiF = { ...api, TIME: TIMEF };
  const F = buildFurniture(EP, apiF, plan);
  await whenTexturesLoaded(); await document.fonts.ready; renderer.compile(W.scene, built[0].b.camera);
  const veil = document.getElementById('veil'); let cur = null;
  async function seek(tf, opt = {}) {
    const t = opt.world ? tf : toWorld(tf); if (opt.world) tf = toFilm(t);      // t: the world's clock (shots, plates); tf: the film's (furniture)
    let e = built[0]; for (const x of built) if (t >= x.t0) e = x; const b = e.b, u = t - e.t0, dur = e.t1 - e.t0;
    if (cur !== b) { cur = b; pass.scene = b.scene || W.scene; pass.camera = b.camera; dof.camera = b.camera; composer.setMainCamera(b.camera); }
    // shot code reads the world's clock: at() and line() inside update() see the clock the shots were built on, not the film's with its breaths
    W.reset(); if (TIME !== TIMEF) setTime(TIME); try { b.update(t, u, dur); } finally { if (TIME !== TIMEF) setTime(TIMEF); } W.sync(b.camera);
    const p = b.post || {}, f = Math.round(t * 30), usePlate = !opt.raster && b.man && f >= b.f0 && f <= b.f1 && (!b.man.have || b.man.have[f - b.f0]);
    const fw = t * 30, fl = Math.floor(fw + 1e-6), mx = fw - fl, blend = usePlate && holds.length && mx > 1e-4 && mx < 1 - 1e-4 && fl >= b.f0 && fl + 1 <= b.f1 && (!b.man.have || (b.man.have[fl - b.f0] && b.man.have[fl + 1 - b.f0]));
    if (blend) { const ld = async g => { const tx = await exr.loadAsync(`/plates/${LANG}/${b.id}/f_${String(g - b.f0).padStart(5, '0')}.exr`); tx.colorSpace = THREE.LinearSRGBColorSpace; tx.minFilter = tx.magFilter = THREE.LinearFilter; tx.generateMipmaps = false; tx.needsUpdate = true; return tx; };
      const k1 = b.id + '/' + fl, k2 = b.id + '/' + (fl + 1); if (plateKey !== k1) { if (plate2Key === k1) { if (plateTex) plateTex.dispose(); plateTex = plate2; plate2 = null; plate2Key = ''; } else { const tx = await ld(fl); if (plateTex) plateTex.dispose(); plateTex = tx; } plateKey = k1; }
      if (plate2Key !== k2) { const tx = await ld(fl + 1); if (plate2) plate2.dispose(); plate2 = tx; plate2Key = k2; }
      plateMix.uniforms.tMap.value = plateTex; plateMix.uniforms.tMap2.value = plate2; plateMix.uniforms.uMix.value = mx; quad.material = plateMix; }
    else if (quad.material !== plateMat) quad.material = plateMat;
    if (usePlate && !blend) { const k = b.id + '/' + f; if (k !== plateKey) { const tex = await exr.loadAsync(`/plates/${LANG}/${b.id}/f_${String(f - b.f0).padStart(5, '0')}.exr`); tex.colorSpace = THREE.LinearSRGBColorSpace; tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.needsUpdate = true; if (plateTex) plateTex.dispose(); plateTex = tex; plateMat.uniforms.tMap.value = tex; plateKey = k; } }
    if (usePlate && !blend && plateTex) plateMat.uniforms.tMap.value = plateTex;
    pass.plate = !!usePlate; W.mode(usePlate ? 'plate' : 'raster');
    const cs = W.camState || {}; dof.cocMaterial.focusDistance = cs.focus ?? 10; dof.cocMaterial.focusRange = (cs.focus ?? 10) * (cs.fstop ? cs.fstop * .22 : 1e4); dof.bokehScale = cs.fstop ? Math.min(5, 9 / cs.fstop) : 0; dofPass.enabled = !usePlate && !!cs.fstop;
    expo.fullscreenMaterial.uniforms.uE.value = (p.exposure ?? 1) * (W.exposure ?? 1) * (usePlate ? (EP.plateGain ?? 1) : 1);
    bloom.intensity = p.bloom ?? 1; bloom.luminanceMaterial.threshold = p.threshold ?? 1; vig.darkness = p.vignette ?? .55; grain.blendMode.opacity.value = p.grain ?? .2;
    monoFx.saturation = -(1 - Math.min(1, Math.max(0, p.saturation ?? EP.saturation ?? 0)));      /* 0 = black and white (every episode unless it asks), up to 1 = the colours as rendered */
    grade.uniforms.get('contrast').value = p.contrast ?? .06; grade.uniforms.get('brightness').value = p.brightness ?? 0;
    const fi = b.fadeIn ? ramp(u, 0, b.fadeIn) : 1, fo = b.fadeOut ? 1 - ramp(u, dur - b.fadeOut, dur) : 1; veil.style.opacity = (1 - Math.min(fi, fo)).toFixed(3);
    if (holds.length) { const F0 = Math.round(tf * 30); let dr = 0; for (const H of holds) if (!H.flow && H.id === b.id && F0 > H.F0) dr = smoothstep01((F0 - H.F0) / (H.P + 12));      // a breath keeps the picture alive: the held frame drifts in by a hair (page layer: the plate is the same)
      canvas.style.transform = dr > 0 ? `scale(${(1 + .014 * dr).toFixed(5)})` : ''; }
    if (!opt.nodraw) { composer.render(1 / 30); updateType(tf, t); F.update(tf); }
    window.__state = { id: b.id, t: tf, tw: t, u, f, plate: !!usePlate }; return true; }
  function smoothstep01(x) { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); }
  // ---- for the path tracer: the set once, and the state of every slot at a frame (see cycles/export.cjs)
  const b64 = a => { const u8 = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); };
  window.__set = () => { const S = W.describe(); return { defs: S.defs, lights: S.lights, geoms: S.geoms.map(g => ({ id: g.id, pos: b64(g.pos), idx: b64(g.idx), uv: g.uv ? b64(g.uv) : null, nor: g.nor ? b64(g.nor) : null })), tex: Object.fromEntries(S.tex.map(id => [id, TEXREG[id].toDataURL('image/png')])) }; };
  window.__slots = async t => { await seek(t, { raster: true, nodraw: true, world: true }); return b64(W.slots(cur.camera)); };      // t on the world's clock: the path tracer's frames are the world's
  window.__shots = built.map(e => ({ id: e.b.id, t0: e.t0, t1: e.t1, f0: e.b.f0, f1: e.b.f1, cycles: e.b.cycles, plates: !!e.b.man, ...(holds.length ? { t0f: toFilm(e.t0), t1f: toFilm(e.t1) } : {}) }));
  // the sound follows the picture: cues are made on the world's clock (shot starts, words) and moved onto the film's
  window.__sfx = () => { setTime(TIME); let cues; try { cues = EP.sfx ? EP.sfx({ ...api, shot: id => { const e = built.find(x => x.b.id === id); return e ? e.t0 : null; } }) : []; } finally { setTime(TIMEF); }
    if (holds.length) cues = cues.map(c => [toFilm(c[0]), ...c.slice(1)]); return { cues, silent: F.think.map(th => [th.at, th.at + th.dur]), total: TIMEF.total }; };
  window.__thinks = F.think.map(th => [th.at, th.at + th.dur]);
  window.__seek = seek; window.__ready = true; document.title = 'ready';
  if (Q.get('t')) seek(+Q.get('t'));
  if (Q.get('play')) { const from = +Q.get('play'), t0 = performance.now(); const f = () => { const t = from + (performance.now() - t0) / 1000; if (t < TIME.total) seek(t).then(() => requestAnimationFrame(f)); }; f(); }
}
// the world's clock from the film's: every time after a breath, less the breaths before it, back to its own millisecond
function worldClock(T) { const W = JSON.parse(JSON.stringify(T)); W.lines = W.lines.filter(l => !l.recap); const L = W.lines, P = T.pauses;      /* recap takes live only on the film's clock (inside a breath) */ let off = 0, j = 0; const back = v => Math.round((v - off) * 1000) / 1000;
  for (let i = 0; i < L.length; i++) { if (off) { L[i].start = back(L[i].start); L[i].end = back(L[i].end); for (const w of L[i].words) { w.s = back(w.s); w.e = back(w.e); } }
    while (j < P.length && P[j].after === L[i].id) { off = Math.round((off + P[j].dur) * 10) / 10; j++; } }
  W.total = T.world_total; W.frames = T.world_frames; delete W.pauses; return W; }
export const boot = EP => run(EP).catch(e => { console.error(e); document.title = 'ERROR ' + e.message; window.__error = String(e.stack || e); });
