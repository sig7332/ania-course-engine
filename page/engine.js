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
//
// Any history. A frame must be the same picture whatever the page drew before it: capture workers start where their range
// starts, and single frames are drawn again later (tools/recapture.cjs). In a new project every part of seek() is a
// function of the time alone, the browser's own memory of earlier draws included (type.js repaint, the last step of a
// draw). A legacy film keeps what it was approved with: the grain's clock below, and the type layer's kept paintings.
// proof/pure.cjs proves it on a film: the same frames in several orders, byte for byte.
//
// A settled card. One pixel of the canvas is read back just before a frame is drawn and just after (settle, in seek): the
// read does not return until the graphics card has done everything the page asked of it. Without it the same frame, drawn
// by the same commands, came out in more than one way at random, a dozen pixels over the whole picture one level apart,
// when the browser was busy with a picture of the page (a screenshot) while the card drew. Measured on the template film
// over plates with three other browsers drawing (26 Dec 2026, RTX 2080 Ti): 9 draws of 100 came out the other way with
// the reads around the whole seek, none of 200 with the read right before the draw, after the plate has loaded. It is
// in every film, the series' too: it draws nothing and changes no value. tools/lib.cjs seekTo reads once more around
// the seek, for pages bundled from an older copy of this file.
// What it is (found later that day): the browser's default graphics backend on Windows, ANGLE on Direct3D 11, runs the
// grade's shader in two forms that round differently, one or the other from draw to draw. The buffers the grade reads
// are the same to the bit in both, and a pass that only copies comes out one way. The read makes the second form
// rarer, it does not end it: over plates, after a run of jumps between the two shots, it came in one draw of two. So
// the frames of a new project are drawn by a browser on another backend, where a frame comes out one way
// (tools/lib.cjs chrome({ steady: true }) tells what was measured). A legacy film keeps the default backend, and with
// it this second form now and then: its delivered frames were drawn so.
//
// The look. The grade's values are the theme's (theme.js, themes/ania.json "grade"): saturation, contrast, brightness, exposure,
// bloom, vignette, grain, and an optional split tint whose effect joins the chain only when the theme gives one. A shot's own
// post { } and an episode's EP.saturation and EP.plateGain still win. Two things differ by kind of project (theme.js LEGACY):
//   the grain   a legacy film keeps the grain it was approved with (its clock runs on with every frame the page draws, so it
//               depends on what was drawn before); in a new project it is a pure function of the film's frame number and
//               of the pixel's place, made with whole numbers (FrameGrain), the same to the bit on every draw
//   the fonts   every font of the theme is loaded before window.__ready, in every project; a new project also loads them
//               before its world is built, so that words drawn into textures meet the right font
import * as THREE from 'three';
import { EffectComposer, Pass, EffectPass, ShaderPass, Effect, BloomEffect, NoiseEffect, VignetteEffect, DepthOfFieldEffect, ToneMappingEffect, ToneMappingMode, HueSaturationEffect, BrightnessContrastEffect, BlendFunction } from 'postprocessing';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { fetchJSON, ramp, whenTexturesLoaded } from './kit.js';
import { initType, updateType, repaint, line, at, tx, section, sectionStart, setTime, itemClock, ACCENT } from './type.js';
import { buildFurniture } from './furniture.js';
import { THEME, LEGACY, fontsLoaded, hexRgb } from './theme.js';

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

// The split tint (theme: grade.split = { shadows, highlights, strength }): the dark end of the picture leans toward one colour
// and the light end toward another, each pixel keeping its brightness, so what was readable stays readable. It works on the
// finished picture (after the tone map, the saturation and the contrast), and a black and white film takes it as a toned print.
class SplitTint extends Effect {
  constructor({ shadows, highlights, strength }) {
    const unit = hex => { const c = hexRgb(hex).map(v => v / 255), l = .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; return new THREE.Vector3(c[0], c[1], c[2]).divideScalar(Math.max(l, 1e-4)); };      // the colour at brightness 1
    super('SplitTint', `uniform vec3 uShadows; uniform vec3 uHighlights; uniform float uStrength;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) { const vec3 Y = vec3(.2126, .7152, .0722); vec3 c = inputColor.rgb; float l = clamp(dot(c, Y), 0., 1.);
        vec3 t = c * mix(vec3(1.), uShadows, uStrength * (1. - l) * (1. - l)) * mix(vec3(1.), uHighlights, uStrength * l * l); float lt = dot(t, Y);
        outputColor = vec4(lt > 1e-5 ? min(t * (dot(c, Y) / lt), vec3(1.)) : c, inputColor.a); }`,
      { uniforms: new Map([['uShadows', new THREE.Uniform(unit(shadows))], ['uHighlights', new THREE.Uniform(unit(highlights))], ['uStrength', new THREE.Uniform(strength)]]) });
    this.inputColorSpace = THREE.SRGBColorSpace; } }

// The grain of a new project: white noise made from the pixel's own whole-number place and the film's frame number, by
// whole-number arithmetic, so a frame has the same grain to the bit every time it is drawn. The library's noise (which a
// legacy film keeps) is the sine of the pixel's interpolated place times a clock: besides the clock, the last bit of that
// place is not the same on every draw on every graphics card, and the sine turns it into a level or more of difference
// (measured: about one draw in twenty off by one level in a third of the lit pixels, every second draw with glass in the set).
class FrameGrain extends Effect {
  constructor() {
    super('FrameGrain', `uniform float uFrame;
      uint grainHash(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v.x; }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) { float n = float(grainHash(uvec3(uvec2(gl_FragCoord.xy), uint(uFrame))) >> 8) / 16777216.; outputColor = vec4(vec3(n), inputColor.a); }`,
      { blendFunction: BlendFunction.OVERLAY, uniforms: new Map([['uFrame', new THREE.Uniform(0)]]) });
  }
}

export async function run(EP) {
  if (!Array.isArray(EP.shots) || !EP.shots.length) throw new Error('the episode gives no shots (EP.shots is ' + (Array.isArray(EP.shots) ? 'empty' : 'not a list') + '): a film needs one at least');
  RectAreaLightUniformsLib.init();
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance', stencil: false, depth: false });
  renderer.setPixelRatio(PR); renderer.setSize(1920, 1080, false); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: Number.isInteger(THEME.project && THEME.project.multisampling) ? THEME.project.multisampling : (PR >= 2 ? 4 : 8) });
  const blankCam = new THREE.PerspectiveCamera(), pass = new SetPass(); pass.scene = new THREE.Scene(); pass.camera = blankCam; composer.addPass(pass);
  const dof = new DepthOfFieldEffect(blankCam, { focusDistance: 10, focusRange: 10, bokehScale: 2, resolutionScale: .5 });
  const G = THEME.grade;      // the theme's grade: the values a frame has unless its shot says otherwise (set at every seek, below)
  const bloom = new BloomEffect({ intensity: G.bloom, luminanceThreshold: G.bloom_threshold, luminanceSmoothing: G.bloom_smoothing, mipmapBlur: true, radius: G.bloom_radius, levels: 8 });
  const tone = new ToneMappingEffect({ mode: G.tone === 'agx' ? ToneMappingMode.AGX : ToneMappingMode.ACES_FILMIC }), monoFx = new HueSaturationEffect({ saturation: G.saturation - 1 }), grade = new BrightnessContrastEffect({ brightness: G.brightness, contrast: G.contrast });
  const grain = LEGACY ? new NoiseEffect({ blendFunction: BlendFunction.OVERLAY, premultiply: false }) : new FrameGrain(); grain.blendMode.opacity.value = G.grain;      // a legacy film keeps the grain it was approved with
  const vig = new VignetteEffect({ offset: G.vignette_offset, darkness: G.vignette });
  const split = G.split && G.split.strength > 0 ? new SplitTint(G.split) : null;      // only a theme that asks for it adds this effect: without it the chain is the one every delivered film was graded with
  // exposure before the look: one number per shot, so a dark shot can be lifted without touching its lights
  const expo = new ShaderPass(new THREE.ShaderMaterial({ uniforms: { inputBuffer: { value: null }, uPx: { value: new THREE.Vector2(1 / (1920 * PR), 1 / (1080 * PR)) }, uE: { value: 1 } }, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 1., 1.); }',
    // a pixel that is not a number is spread by the bloom into black blocks (the welcome film's «clipping»): it takes its neighbours' mean
    fragmentShader: `uniform sampler2D inputBuffer; uniform vec2 uPx; uniform float uE; varying vec2 vUv;
      bool bad(vec3 c) { return any(isnan(c)) || any(isinf(c)) || !(c.r >= 0. && c.r < 60000.) || !(c.g >= 0. && c.g < 60000.) || !(c.b >= 0. && c.b < 60000.); }
      void main() { vec4 c = texture2D(inputBuffer, vUv);
        if (bad(c.rgb)) { vec3 s = vec3(0.); float n = 0.; for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { vec3 q = texture2D(inputBuffer, vUv + vec2(float(i), float(j)) * uPx).rgb; if (!bad(q)) { s += q; n += 1.; } } c.rgb = n > 0. ? s / n : vec3(0.); }
        gl_FragColor = vec4(c.rgb * uE, 1.); }` }), 'inputBuffer');
  const dofPass = new EffectPass(blankCam, dof), lookPass = new EffectPass(blankCam, ...[bloom, tone, monoFx, grade, split, vig, grain].filter(Boolean));
  composer.addPass(expo); composer.addPass(dofPass); composer.addPass(lookPass);
  // A legacy film's grain is drawn from the look pass's clock, which adds 1/30 s at every frame the page draws: the grain of a
  // frame depends on how many came before it (which worker drew it, where a capture was taken up again). That is kept, as
  // approved. In any other project the grain is FrameGrain, and seek() gives it the film's frame number.

  const base = '/ep/' + LANG + '/', TIMEF = await fetchJSON(base + 'time.json'), SCRIPT = await fetchJSON(base + 'script.json'); let CUES = null; if (LANG !== 'en') { try { CUES = await fetchJSON(base + 'cues.json'); } catch (e) { CUES = {}; } }
  // Reading pass (README): breaths in the voice (time.json "pauses", from plan.json <lang>.pauses via tools/tiempo.py). TIMEF is the
  // film's clock; TIME, the clock the world and its shots are built on, is the film's clock without the breaths, to the millisecond
  // it was before them, so every shot, frame number and plate hash stays as it was. Without breaths TIME is TIMEF.
  const TIME = TIMEF.pauses && TIMEF.pauses.length ? worldClock(TIMEF) : TIMEF;
  if (EP.read) document.getElementById('type').classList.add('read');
  if (EP.accent) { const ty = document.getElementById('type'); ty.classList.add('accent'); ty.style.setProperty('--acc', ACCENT); }      /* opt-in type accent: page.html #type.accent */      /* opt-in type floor (README «Reading pass»): page.html #type.read */
  initType(TIME, SCRIPT, LANG, CUES); window.__time = TIMEF; document.documentElement.lang = LANG;
  if (!LEGACY) await fontsLoaded();      // before the world: its textures draw words (a legacy film's world loads what it needs itself, as it always did)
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
  if (!built.length) throw new Error('no shot of the episode is called ' + ONLY + ' (only=' + ONLY + '); its shots are ' + plan.map(p => p.S.id).join(' '));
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
  const apiF = { ...api, TIME: TIMEF, toWorld, toFilm };      /* the film's clock to the world's and back, exactly as seek() maps them (the text plan reads shots through these) */
  const F = buildFurniture(EP, apiF, plan);
  await whenTexturesLoaded(); await fontsLoaded(); renderer.compile(W.scene, built[0].b.camera);      // every font of the theme and of the page is loaded before the page says it is ready: type is measured once
  const veil = document.getElementById('veil'), typeLayer = document.getElementById('type'); let cur = null;
  const gl = renderer.getContext(), onePixel = new Uint8Array(4);
  const settle = () => { const rt = renderer.getRenderTarget(); if (rt) renderer.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, onePixel); if (rt) renderer.setRenderTarget(rt); };      /* the head of this file: "A settled card" */
  async function seek(tf, opt = {}) {
    const t = opt.world ? tf : toWorld(tf); if (opt.world) tf = toFilm(t);      // t: the world's clock (shots, plates); tf: the film's (furniture)
    let e = built[0]; for (const x of built) if (t >= x.t0) e = x; const b = e.b, u = t - e.t0, dur = e.t1 - e.t0;
    if (cur !== b) { cur = b; pass.scene = b.scene || W.scene; pass.camera = b.camera; dof.camera = b.camera; composer.setMainCamera(b.camera); }
    // shot code reads the world's clock: at() and line() inside update() see the clock the shots were built on, not the film's with its breaths
    W.reset(); W.flowTime = t; if (TIME !== TIMEF) setTime(TIME); try { b.update(t, u, dur); } finally { if (TIME !== TIMEF) setTime(TIMEF); } W.sync(b.camera);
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
    expo.fullscreenMaterial.uniforms.uE.value = (p.exposure ?? 1) * (W.exposure ?? 1) * (usePlate ? (EP.plateGain ?? 1) : 1) * G.exposure;
    bloom.intensity = p.bloom ?? G.bloom; bloom.luminanceMaterial.threshold = p.threshold ?? G.bloom_threshold; vig.darkness = p.vignette ?? G.vignette; grain.blendMode.opacity.value = p.grain ?? G.grain;
    monoFx.saturation = -(1 - Math.min(G.tone === 'agx' ? 1.5 : 1, Math.max(0, p.saturation ?? EP.saturation ?? G.saturation)));      /* 0 = black and white (the default theme, unless an episode asks), up to 1 = the colours as rendered; AgX takes some colour out of what is bright, so with it a theme may put back up to 1.5 */
    grade.uniforms.get('contrast').value = p.contrast ?? G.contrast; grade.uniforms.get('brightness').value = p.brightness ?? G.brightness;
    if (!LEGACY) grain.uniforms.get('uFrame').value = Math.round(tf * 30);      /* the grain of a frame: a pure function of the film's frame number */
    const fi = b.fadeIn ? ramp(u, 0, b.fadeIn) : 1, fo = b.fadeOut ? 1 - ramp(u, dur - b.fadeOut, dur) : 1; veil.style.opacity = (1 - Math.min(fi, fo)).toFixed(3);
    if (holds.length) { const F0 = Math.round(tf * 30); let dr = 0; for (const H of holds) if (!H.flow && H.id === b.id && F0 > H.F0) dr = smoothstep01((F0 - H.F0) / (H.P + 12));      // a breath keeps the picture alive: the held frame drifts in by a hair (page layer: the plate is the same)
      canvas.style.transform = dr > 0 ? `scale(${(1 + .014 * dr).toFixed(5)})` : ''; }
    if (!opt.nodraw) { settle(); composer.render(1 / 30); settle(); updateType(tf, t); F.update(tf); if (!LEGACY) repaint(veil, typeLayer); }      /* the page layers are painted from nothing: no draw leaves a trace in the next (type.js) */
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
  window.__toFilm = toFilm;      /* the world's clock to the film's, the inverse of seek()'s mapping, breaths included */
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
