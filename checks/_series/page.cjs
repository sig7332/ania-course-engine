// The lesson checks' eyes on the page (RULES.md, rule 3). Ported from the series' tools/gatelib.cjs (the probe), tools/labels.cjs
// (the pass over in-world labels), tools/page_boxes.cjs and tools/legible.cjs (the pass over page text).
//
//   const page = await prepare(ctx, { pr: 0.5 })      the gate's one open page, made ready for these checks
//   const D = await labelsPass(ctx, p)                every `step` seconds: the page texts and the in-world labels in frame
//   const B = await boxesPass(ctx, p)                 every `step` seconds: every page text with the boxes of its letters
//
// prepare() uses the page the gate hands over (ctx.page()). It loads it again once, because the words of in-world textures
// can only be known if every canvas text call is recorded BEFORE the film's world is built, and the gate's page is opened
// without that. It loads it again when a pass needs another frame scale (pr), the path-traced plates, or another bundle.
// A page with plates also serves a pass that wants the raster picture: the pass asks for it at each seek, which gives the
// same frame as a page without plates. After a pass the page is left drawing as before.
//
// A pass is kept for the run (in ctx.shared, the gate's object for that, or on the page), so checks that judge the same
// samples (labels_blank, inworld_legible, overtext) take them once. A pass can also judge samples taken earlier:
// params.samples = <file> (the series' own labels.json fits).
'use strict';
const C = require('./common.cjs');
const { DEFAULT_PARAMS, themed } = require('../_look.cjs');

// ---------------------------------------------------------------------------------------------------------------------------
// In the page, before the film runs (gatelib.cjs:26-33): every fillText and strokeText on any canvas is recorded on that
// canvas: the words, their em size and their box in the canvas's pixels. So the checks know the words each in-world texture
// carries and how tall they are, without reading pixels.
function recordCanvasText() {
  const proto = CanvasRenderingContext2D.prototype;
  for (const fn of ['fillText', 'strokeText']) {
    const original = proto[fn];
    proto[fn] = function (text, x, y, ...rest) {
      try {
        const s = String(text);
        if (s.trim() && this.canvas) {
          const m = this.measureText(s);
          const T = this.getTransform();
          const size = parseFloat((this.font.match(/([\d.]+)px/) || [0, 0])[1]);
          const X0 = x - m.actualBoundingBoxLeft;
          const X1 = x + m.actualBoundingBoxRight;
          const Y0 = y - m.actualBoundingBoxAscent;
          const Y1 = y + m.actualBoundingBoxDescent;
          const tp = (a, b) => [T.a * a + T.c * b + T.e, T.b * a + T.d * b + T.f];
          const c = [tp(X0, Y0), tp(X1, Y0), tp(X0, Y1), tp(X1, Y1)];
          const list = this.canvas.__txt = this.canvas.__txt || [];
          list.push({
            s,
            em: size * Math.hypot(T.c, T.d),
            x0: Math.min(...c.map(q => q[0])),
            x1: Math.max(...c.map(q => q[0])),
            y0: Math.min(...c.map(q => q[1])),
            y1: Math.max(...c.map(q => q[1])),
          });
        }
      } catch (e) {
        // a text that cannot be measured is drawn all the same
      }
      return original.call(this, text, x, y, ...rest);
    };
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// In the page, once the film is ready (gatelib.cjs:42-114). window.__gate.texts(): the page texts on screen now.
// window.__gate.world(o): the in-world labels in frame now: every mesh whose texture carries words or marks, and every small
// flat piece of a label material with no texture, projected through the shot's camera. o.depth also tests each against the
// depth of the solid set (one extra render); o.nolum skips the reading of the drawn frame.
function installProbe() {
  if (window.__gate) return;
  const W = window.__world;
  const cv = document.getElementById('c');
  let CAM = null;
  let FAST = false;
  const RR = W.ctx.renderer;
  const R0 = RR.render;
  // fast(true): a seek moves the world and the type but draws nothing (for what needs only the DOM or the geometry)
  RR.render = function (...a) {
    if (FAST) return;
    return R0.apply(this, a);
  };
  const sync0 = W.sync.bind(W);
  W.sync = c => {
    CAM = c;
    return sync0(c);
  };
  const V = W.scene.position.constructor;
  const M4 = W.scene.matrixWorld.constructor;
  const g2 = document.createElement('canvas').getContext('2d', { willReadFrequently: true });

  // The luminance of the drawn frame in a stage rectangle: the mean of its brightest quarter, the mean, and the spread
  // (90th less 10th percentile).
  function lum(x, y, w, h) {
    if (w < 2 || h < 2) return null;
    const s = cv.width / 1920;
    g2.canvas.width = 64;
    g2.canvas.height = 24;
    g2.clearRect(0, 0, 64, 24);
    g2.drawImage(cv, Math.max(0, x * s), Math.max(0, y * s), w * s, h * s, 0, 0, 64, 24);
    const d = g2.getImageData(0, 0, 64, 24).data;
    const L = [];
    for (let i = 0; i < d.length; i += 4) L.push((.2126 * d[i] + .7152 * d[i + 1] + .0722 * d[i + 2]) / 255);
    L.sort((a, b) => b - a);
    const q = L.length >> 2;
    let top = 0;
    let mean = 0;
    for (let i = 0; i < L.length; i++) {
      mean += L[i];
      if (i < q) top += L[i];
    }
    return {
      top: +(top / q).toFixed(3),
      mean: +(mean / L.length).toFixed(3),
      spread: +(L[Math.floor(L.length * .1)] - L[Math.floor(L.length * .9)]).toFixed(3),
    };
  }

  // The opacity of a type element with its parents' (0 when one of them is not displayed).
  function opa(el) {
    let o = 1;
    for (let e = el; e && e.id !== 'type'; e = e.parentElement) {
      if (e.style.display === 'none' || e.style.visibility === 'hidden') return 0;
      if (e.style.opacity !== '') o *= +e.style.opacity;
    }
    return o;
  }

  // Every page text on screen, measured as the reading pass measures it: the letters, not the soft backing's padding.
  function texts() {
    const out = [];
    let title = false;
    for (const el of document.querySelectorAll('#type > div')) {
      const cl = el.className;
      const op = opa(el);
      if (/\bscrim\b/.test(cl) && op > .05) title = true;
      if (op <= .05) continue;
      let kind = null;
      let rs = [];
      let full = (el.dataset.t || '').trim();
      let shown = '';
      let done = true;
      if (/\bheadline\b/.test(cl)) {
        kind = 'headline';
        rs = [...el.querySelectorAll('.w')].map(x => x.getBoundingClientRect());
        shown = el.textContent.trim();
        done = [...el.querySelectorAll('.wi')].every(w => w.style.opacity === '' || +w.style.opacity > .5);
      } else if (/\bpin\b/.test(cl)) {
        kind = /\bword\b/.test(cl) ? 'word' : 'pin';
        rs = [el.lastChild.getBoundingClientRect()];
        shown = el.lastChild.textContent.trim();
      } else if (/\bmono\b/.test(cl)) {
        if (/\bchapter\b/.test(cl)) kind = /\bguide\b/.test(cl) ? 'chapter' : 'chapcard';
        else if (/\bguide\b/.test(cl)) kind = 'guide';
        else if (/\bbig\b/.test(cl)) kind = 'big';
        else kind = 'mono';
        rs = [el.firstChild.getBoundingClientRect()];
        shown = el.firstChild.textContent.trim();
      } else if (/keyline/.test(cl)) {
        kind = /\bitem\b/.test(cl) ? 'item' : 'key';
        rs = [el.firstChild.getBoundingClientRect()];
        shown = el.textContent.trim();
      } else if (/\bmark\b/.test(cl)) {
        kind = 'mark';
        rs = [el.lastChild.getBoundingClientRect()];
        shown = el.lastChild.textContent.trim();
      }
      // a text the page hides by style sheet is not on screen (gatelib.cjs:58 asks this of the Spanish page only, the one
      // page of the series that hides type this way; asked of every page it gives the same result there)
      if (!kind || getComputedStyle(el).visibility === 'hidden') continue;
      if (!full) full = shown;
      if (kind !== 'headline') done = shown.length >= full.length;
      const target = kind === 'headline' ? el : el.lastChild.nodeType === 1 ? el.lastChild : el;
      const sty = getComputedStyle(target);
      const flat = kind === 'headline' || kind === 'key' || kind === 'item';
      const px = flat ? 0 : parseFloat(sty.paddingLeft) || 0;
      const py = flat ? 0 : parseFloat(sty.paddingTop) || 0;
      rs = rs
        .map(q => ({ left: q.left + px, right: q.right - px, top: q.top + py, bottom: q.bottom - py, width: q.width - 2 * px, height: q.height - 2 * py }))
        .filter(q => q.width > 1 && q.height > 1);
      if (!rs.length || !full) continue;
      const b = [
        Math.min(...rs.map(q => q.left)),
        Math.min(...rs.map(q => q.top)),
        Math.max(...rs.map(q => q.right)),
        Math.max(...rs.map(q => q.bottom)),
      ].map(v => +v.toFixed(1));
      out.push({ kind, text: full, shown, done, op: +op.toFixed(2), b, size: parseFloat(sty.fontSize) });
    }
    const footer = document.querySelector('#type > .footer-band:not([hidden])');
    return { title, items: out, ...(footer ? { footerTop: footer.getBoundingClientRect().top } : {}) };
  }

  // ---- in-world labels
  const GC = new Map();
  // a material that writes each fragment's distance from the camera into the colour, for the depth test
  const DM = (() => {
    const q = W.scene.children.find(o => o.material && o.material.isShaderMaterial);
    if (!q) return null;
    return new q.material.constructor({
      side: 2,
      vertexShader: 'varying float vZ; void main() { vec4 p = vec4(position, 1.);\n#ifdef USE_INSTANCING\n p = instanceMatrix * p;\n#endif\n vec4 mv = modelViewMatrix * p; vZ = -mv.z; gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying float vZ; void main() { float d = clamp(floor(vZ * 1000.), 0., 16777215.); float r = floor(d / 65536.); float g = floor((d - r * 65536.) / 256.); float b = d - r * 65536. - g * 256.; gl_FragColor = vec4(r / 255., g / 255., b / 255., 1.); }',
    });
  })();

  // a geometry's triangles with their texture coordinates, and its size
  function geo(g) {
    let G = GC.get(g.uuid);
    if (G) return G;
    const P = g.attributes.position;
    const U = g.attributes.uv;
    const I = g.index;
    if (!g.boundingBox) g.computeBoundingBox();
    const n = I ? I.count : P.count;
    const tris = [];
    for (let k = 0; k < n; k += 3) {
      const ix = [0, 1, 2].map(j => (I ? I.getX(k + j) : k + j));
      tris.push({
        p: ix.map(i => [P.getX(i), P.getY(i), P.getZ(i)]),
        uv: U ? ix.map(i => [U.getX(i), U.getY(i)]) : null,
      });
    }
    const bb = g.boundingBox;
    G = {
      tris,
      size: [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z],
      min: [bb.min.x, bb.min.y, bb.min.z],
      max: [bb.max.x, bb.max.y, bb.max.z],
    };
    GC.set(g.uuid, G);
    return G;
  }

  const v = new V();
  const camPos = new V();

  // a local point of a mesh on the stage, with its distance from the camera
  function proj(M, p) {
    v.set(p[0], p[1], p[2]).applyMatrix4(M);
    const w = v.clone();
    v.applyMatrix4(CAM.matrixWorldInverse);
    const depth = -v.z;
    w.project(CAM);
    return { x: (w.x * .5 + .5) * 1920, y: (-w.y * .5 + .5) * 1080, depth, wp: [v.x, v.y, v.z] };
  }

  function world3(M, p) {
    v.set(p[0], p[1], p[2]).applyMatrix4(M);
    return v.clone();
  }

  // The triangle of a mesh instance that carries texture point (u, vv), facing the camera, largest on screen. Returns a
  // function from a texture point to the local point on that triangle.
  function carrier(G, M, u, vv, two) {
    let best = null;
    for (const T of G.tris) {
      if (!T.uv) return null;
      const [a, b, c] = T.uv;
      const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(d) < 1e-12) continue;
      const l1 = ((b[1] - c[1]) * (u - c[0]) + (c[0] - b[0]) * (vv - c[1])) / d;
      const l2 = ((c[1] - a[1]) * (u - c[0]) + (a[0] - c[0]) * (vv - c[1])) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-4 || l2 < -1e-4 || l3 < -1e-4) continue;
      const A = world3(M, T.p[0]);
      const B = world3(M, T.p[1]);
      const Cc = world3(M, T.p[2]);
      const nrm = B.clone().sub(A).cross(Cc.clone().sub(A));
      const facing = nrm.dot(camPos.clone().sub(A));
      if (facing <= 0 && !two) continue;
      const sa = proj(M, T.p[0]);
      const sb = proj(M, T.p[1]);
      const sc = proj(M, T.p[2]);
      const area = Math.abs((sb.x - sa.x) * (sc.y - sa.y) - (sc.x - sa.x) * (sb.y - sa.y));
      if (!best || area > best.area) best = { T, d, area };
    }
    if (!best) return null;
    const { T, d } = best;
    const [a, b, c] = T.uv;
    return (uu, vq) => {
      const l1 = ((b[1] - c[1]) * (uu - c[0]) + (c[0] - b[0]) * (vq - c[1])) / d;
      const l2 = ((c[1] - a[1]) * (uu - c[0]) + (a[0] - c[0]) * (vq - c[1])) / d;
      const l3 = 1 - l1 - l2;
      return [0, 1, 2].map(j => l1 * T.p[0][j] + l2 * T.p[1][j] + l3 * T.p[2][j]);
    };
  }

  function box2(pts) {
    const xs = pts.map(p => p.x);
    const ys = pts.map(p => p.y);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(x => +x.toFixed(1));
  }

  // The blur circle, in pixels of the stage, of a point at `depth` for the shot's focus and f-stop as they go to the path
  // tracer (a camera 24 mm tall, fitted to the frame's height).
  function coc(depth) {
    const cs = W.camState || {};
    if (!cs.fstop || !(cs.focus > 0)) return 0;
    const f = .012 / Math.tan(CAM.fov * Math.PI / 360);
    const A = f / cs.fstop;
    const s = cs.focus;
    return A * f * Math.abs(depth - s) / (depth * Math.max(1e-4, s - f)) / .024 * 1080;
  }

  function world(o = {}) {
    if (!CAM) return { labels: [] };
    // gatelib.cjs:66 the materials a label is made of; gatelib.cjs:87 at most 40 places of one repeated mesh;
    // gatelib.cjs:90 a plain piece counts as a label when it is flat (3 mm, 15 % of its width) and small (12 cm)
    const SURF = new Set(o.surfaces || ['paper', 'manila', 'card']);
    const instMax = o.instances_max ?? 40;
    const flatMax = o.flat_max ?? .003;
    const flatShare = o.flat_share ?? .15;
    const sideMax = o.side_max ?? .12;
    // gatelib.cjs:106 a point is seen when nothing solid is nearer than its own depth less 8 mm or 1 %
    const slack = o.depth_slack ?? .008;
    const slackShare = o.depth_slack_share ?? .01;
    CAM.updateMatrixWorld();
    camPos.setFromMatrixPosition(CAM.matrixWorld);
    const out = [];
    for (const m of W.meshes) {
      if (!m._ev || m._ef < .5 || (m.layers.mask & 16) || m.userData.live) continue;
      const cy = m.material.userData.cy || {};
      const cvs = m.material.map && m.material.map.image;
      const mn = m.userData.many;
      let kind = null;
      if (cy.tex) kind = cvs && cvs.__txt && cvs.__txt.length ? 'text' : 'marks';
      else if (SURF.has(cy.m) && !mn) kind = 'plain';
      if (!kind) continue;
      const G = geo(m.geometry);
      const two = m.material.side === 2;
      let insts = mn ? [...Array(mn.n).keys()].filter(i => mn.f[i] >= .5) : [-1];
      if (insts.length > instMax) insts = insts.slice(-instMax);
      for (const i of insts) {
        const M = i < 0 ? m.matrixWorld : new M4().multiplyMatrices(m.matrixWorld, mn.M[i]);
        const sc = new V().setFromMatrixScale(M);
        const dims = G.size.map((x, j) => x * [sc.x, sc.y, sc.z][j]);
        const sd = [...dims].sort((a, b) => a - b);
        let nm = m.name;
        for (let q = m.parent; q && !nm; q = q.parent) nm = q.name;
        const plainId = (nm || 'mesh') + '/' + cy.m + ' ' + sd.slice(1).map(x => Math.round(x * 1000)).join('x');
        const rec = {
          id: (cy.tex || plainId) + (mn ? '#' + i : ''),
          kind,
          mat: cy.m,
          mode: cy.mode || null,
          size_m: sd.map(x => +x.toFixed(4)),
        };
        if (kind === 'plain') {
          // flat paper at label scale: a tag, a card, a label in its holder
          if (!(sd[0] <= flatMax && sd[0] <= flatShare * sd[1] && sd[2] <= sideMax)) continue;
          const ax = dims.indexOf(sd[0]);
          const c = [];
          for (const a of [0, 1]) {
            for (const b of [0, 1]) {
              const p = [0, 0, 0];
              const o2 = [0, 1, 2].filter(j => j !== ax);
              p[ax] = G.max[ax];
              p[o2[0]] = a ? G.max[o2[0]] : G.min[o2[0]];
              p[o2[1]] = b ? G.max[o2[1]] : G.min[o2[1]];
              c.push(p);
            }
          }
          const S = c.map(p => proj(M, p));
          rec.rect = box2(S);
          rec.depth = +S[0].depth.toFixed(3);
          rec.pts = [[(S[0].x + S[3].x) / 2, (S[0].y + S[3].y) / 2, (S[0].depth + S[3].depth) / 2]];
        } else {
          const Wc = cvs ? cvs.width : 1;
          const Hc = cvs ? cvs.height : 1;
          const runs = kind === 'text'
            ? cvs.__txt.filter((r, k, A) => A.findIndex(q => q.s === r.s && q.x0 === r.x0 && q.y0 === r.y0) === k)
            : [{ s: '', em: 0, x0: Wc * .1, x1: Wc * .9, y0: Hc * .1, y1: Hc * .9 }];
          const R = [];
          for (const r of runs) {
            const cu = (r.x0 + r.x1) / 2 / Wc;
            const cvv = 1 - (r.y0 + r.y1) / 2 / Hc;
            const F = carrier(G, M, cu, cvv, two);
            if (!F) continue;
            const pc = proj(M, F(cu, cvv));
            const half = r.em / 2 / Hc;
            const pa = proj(M, F(cu, cvv + half));
            const pb = proj(M, F(cu, cvv - half));
            const corners = [[r.x0, r.y0], [r.x1, r.y0], [r.x0, r.y1], [r.x1, r.y1]].map(([x, y]) => proj(M, F(x / Wc, 1 - y / Hc)));
            R.push({
              s: r.s,
              em: +Math.hypot(pa.x - pb.x, pa.y - pb.y).toFixed(1),
              at: [+pc.x.toFixed(1), +pc.y.toFixed(1)],
              depth: +pc.depth.toFixed(3),
              coc: +coc(pc.depth).toFixed(1),
              rect: box2(corners),
            });
          }
          if (!R.length) continue;
          rec.runs = R;
          rec.rect = [
            Math.min(...R.map(q => q.rect[0])),
            Math.min(...R.map(q => q.rect[1])),
            Math.max(...R.map(q => q.rect[2])),
            Math.max(...R.map(q => q.rect[3])),
          ];
          rec.depth = Math.min(...R.map(q => q.depth));
          rec.pts = R.map(q => [q.at[0], q.at[1], q.depth]);
        }
        const [x0, y0, x1, y1] = rec.rect;
        if (rec.depth <= 0 || x1 < 0 || y1 < 0 || x0 > 1920 || y0 > 1080 || x1 - x0 < 3 || y1 - y0 < 2) continue;
        const cx0 = Math.max(0, x0);
        const cy0 = Math.max(0, y0);
        const cx1 = Math.min(1920, x1);
        const cy1 = Math.min(1080, y1);
        rec.infrac = +(((cx1 - cx0) * (cy1 - cy0)) / ((x1 - x0) * (y1 - y0))).toFixed(2);
        const ix = (cx1 - cx0) * .2;
        const iy = (cy1 - cy0) * .2;
        if (!o.nolum) rec.lum = lum(cx0 + ix, cy0 + iy, cx1 - cx0 - 2 * ix, cy1 - cy0 - 2 * iy);
        out.push(rec);
      }
    }
    if (o.depth && DM && out.length) {
      const r = W.ctx.renderer;
      const bg = W.scene.background;
      const om = W.scene.overrideMaterial;
      const mask = CAM.layers.mask;
      const au = r.shadowMap.autoUpdate;
      const sh = r.shadowMap.enabled;
      W.scene.background = null;
      W.scene.overrideMaterial = DM;
      CAM.layers.set(0);
      r.shadowMap.autoUpdate = false;
      r.shadowMap.enabled = false;
      r.setRenderTarget(null);
      r.setClearColor(0x000000, 1);
      r.clear(true, true, false);
      R0.call(r, W.scene, CAM);
      W.scene.background = bg;
      W.scene.overrideMaterial = om;
      CAM.layers.mask = mask;
      r.shadowMap.autoUpdate = au;
      r.shadowMap.enabled = sh;
      const s = cv.width / 1920;
      g2.canvas.width = 1;
      g2.canvas.height = 1;
      // one pixel read per point, not the whole frame
      for (const rec of out) {
        let vis = 0;
        let n = 0;
        for (const [x, y, dp] of rec.pts) {
          const X = Math.round(x * s);
          const Y = Math.round(y * s);
          if (X < 0 || Y < 0 || X >= cv.width || Y >= cv.height) continue;
          n++;
          g2.clearRect(0, 0, 1, 1);
          g2.drawImage(cv, X, Y, 1, 1, 0, 0, 1, 1);
          const D = g2.getImageData(0, 0, 1, 1).data;
          const d = (D[0] * 65536 + D[1] * 256 + D[2]) / 1000;
          if (d === 0 || d >= dp - Math.max(slack, dp * slackShare)) vis++;
        }
        rec.seen = n ? +(vis / n).toFixed(2) : 0;
      }
    }
    for (const rec of out) delete rec.pts;
    // one texture on several meshes (a tablet's face in two halves that part): one label, its runs gathered in the texture's order
    const by = new Map();
    for (const r of out) {
      const q = by.get(r.id);
      if (!q) {
        by.set(r.id, r);
        continue;
      }
      if (r.runs) q.runs = [...(q.runs || []), ...r.runs.filter(x => !(q.runs || []).some(y => y.s === x.s))];
      q.rect = [Math.min(q.rect[0], r.rect[0]), Math.min(q.rect[1], r.rect[1]), Math.max(q.rect[2], r.rect[2]), Math.max(q.rect[3], r.rect[3])];
      q.seen = Math.max(q.seen ?? 0, r.seen ?? 0);
      q.infrac = Math.max(q.infrac, r.infrac);
      q.depth = Math.min(q.depth, r.depth);
      if (r.lum && (!q.lum || r.lum.top > q.lum.top)) q.lum = r.lum;
    }
    const labels = [...by.values()];
    for (const r of labels) {
      if (!r.runs) continue;
      const owner = W.meshes.find(m => (m.material.userData.cy || {}).tex === r.id.split('#')[0]) || {};
      const tx = owner.material;
      const order = (tx && tx.map && tx.map.image && tx.map.image.__txt) || [];
      r.runs.sort((a, b) => order.findIndex(q => q.s === a.s) - order.findIndex(q => q.s === b.s));
    }
    const cs = W.camState || {};
    return { cam: { fov: +CAM.fov.toFixed(2), focus: cs.focus ?? null, fstop: cs.fstop ?? null }, labels };
  }

  window.__gate = { texts, world, lum, fast: on => { FAST = !!on; } };
}

// ---------------------------------------------------------------------------------------------------------------------------
// In the page (page_boxes.cjs:4-92): every page text with its parts: the boxes of its letters ('text'), of its soft backing
// ('backing'), of a pin's leader, a mark's dot and a key line's rule. The order of the elements is stable across seeks, so an
// item's id is the same thing at every moment. With o.brightness it also reads the drawn frame behind the letters.
function collectBoxes(o) {
  const floor = o.floor;
  const brightness = !!o.brightness;
  const lineBoxes = !!o.lineBoxes;
  // page_boxes.cjs:55 a guide label whose bottom is at 960 px or lower sits in the footer
  const footerFrom = o.footer_from ?? 960;
  // page_boxes.cjs:88 the ground under a footer label on its band; a backing darkens by 85 % of its strength; type over a
  // reading scrim counts at 40 %
  // (the band's brightness is the theme's palette.band: boxesPass() gives it, this function runs in the page and holds no colour)
  const footerLum = o.footer_lum;
  if (brightness && typeof footerLum !== 'number') throw new Error('collectBoxes: with brightness it needs footer_lum, the brightness of the theme\'s footer band');
  const backingGain = o.backing_gain ?? .85;
  const softGain = o.soft_gain ?? .4;
  const nodes = [...document.querySelectorAll('#type > div')];
  const items = [];
  const plates = [];
  const box = r => [r.left, r.top, r.right, r.bottom];
  const visible = e => {
    const s = getComputedStyle(e);
    return s.display === 'none' || s.visibility === 'hidden' ? 0 : Number(s.opacity);
  };
  const guides = nodes.filter(e => e.matches('.guide:not(.chapter)'));
  const backs = nodes.filter(e => e.matches('.guideplate'));
  for (const [id, el] of nodes.entries()) {
    const has = c => el.classList.contains(c);
    const op = visible(el);
    if (op < floor || has('scrim')) continue;
    if (has('hlplate') || has('guideplate')) {
      const k = Number(getComputedStyle(el).getPropertyValue('--k') || 1);
      if (k > 0) {
        plates.push({
          owner: has('hlplate') ? id + 1 : nodes.indexOf(guides[backs.indexOf(el)]),
          b: box(el.getBoundingClientRect()),
          k: k * op,
        });
      }
      continue;
    }
    let kind = null;
    if (has('headline')) kind = 'headline';
    else if (has('pin')) kind = has('word') ? 'word' : 'pin';
    else if (has('item')) kind = 'item';
    else if (has('keyline')) kind = 'key';
    else if (has('mark')) kind = 'mark';
    else if (has('chapter')) kind = 'chapter';
    else if (has('guide')) kind = 'guide';
    else if (has('mono')) kind = 'mono';
    else if (el.textContent.trim()) kind = 'box';
    if (!kind) continue;
    const head = kind === 'headline';
    const target = head ? el : (el.querySelector('span') || el);
    const style = getComputedStyle(target);
    const text = (el.dataset.t || el.textContent).trim();
    const range = lineBoxes && (kind === 'key' || kind === 'item') && document.createRange();
    if (range) range.selectNodeContents(target);
    const parts = [];
    const glyphs = [];
    const shown = [];
    const add = (type, b) => {
      if (b[2] > b[0] && b[3] > b[1]) parts.push({ type, b });
    };
    for (const n of head ? el.querySelectorAll('.w') : [target]) {
      const inner = n.querySelector('.wi') || n;
      if (inner !== el && op * visible(inner) < floor) continue;
      if (n.textContent.trim()) shown.push(n.textContent.trim());
      const px = head || range ? 0 : parseFloat(style.paddingLeft) || 0;
      const py = head || range ? 0 : parseFloat(style.paddingTop) || 0;
      for (const r of range ? range.getClientRects() : n.getClientRects()) {
        if ((px || py) && style.backgroundImage !== 'none') add('backing', box(r));
        if (!n.textContent.trim()) continue;
        const b = [r.left + px, r.top + py, r.right - px, r.bottom - py];
        if (b[2] > b[0] && b[3] > b[1]) {
          add('text', b);
          glyphs.push(b);
        }
      }
    }
    if (has('pin') || has('mark')) {
      const i = el.querySelector('i');
      if (i && visible(i)) add(has('pin') ? 'leader' : 'dot', box(i.getBoundingClientRect()));
    }
    if (has('keyline')) {
      const before = getComputedStyle(el, '::before');
      const r = el.getBoundingClientRect();
      const top = r.top + parseFloat(before.top);
      if (before.content !== 'none') add('rule', [r.left, top, r.left + parseFloat(before.width), top + parseFloat(before.height)]);
    }
    if (text) {
      items.push({
        id, kind, text, shown: shown.join(' '), parts, glyphs, op,
        size: parseFloat(style.fontSize),
        list: el.dataset.list,
        think: el.dataset.think === '1',
        big: has('big'),
        footer: has('guide') && target.getBoundingClientRect().bottom >= footerFrom,
      });
    }
  }
  const footer = document.querySelector('#type > .footer-band:not([hidden])');
  for (const el of document.querySelectorAll('#type > .caption-bands > div:not([hidden])')) {
    const owner = nodes.indexOf(el.captionOwner);
    const op = visible(el);
    if (op < floor || owner < 0) continue;
    const color = getComputedStyle(el).backgroundColor;
    const alpha = color.startsWith('rgba(') ? Number(color.split(',').at(-1).slice(0, -1)) : 1;
    plates.push({ owner, b: box(el.getBoundingClientRect()), k: alpha * op });
  }
  for (const p of plates) {
    let owner = items.find(i => i.id === p.owner);
    if (!owner && nodes[p.owner]) {
      owner = { id: p.owner, kind: 'plate', text: nodes[p.owner].dataset.t || 'plate', shown: '', parts: [], glyphs: [], list: nodes[p.owner].dataset.list };
      items.push(owner);
    }
    if (owner) owner.parts.push({ type: 'backing', b: p.b });
  }
  if (brightness) {
    const c = document.getElementById('c');
    const scale = c.width / 1920;
    const g = window.__lg ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    g.canvas.width = 64;
    g.canvas.height = 24;
    for (const a of items) {
      let raw = 0;
      let k = 0;
      for (const [x, y, r, b] of a.glyphs) {
        g.clearRect(0, 0, 64, 24);
        g.drawImage(c, x * scale, (y + .15 * (b - y)) * scale, (r - x) * scale, .7 * (b - y) * scale, 0, 0, 64, 24);
        const data = g.getImageData(0, 0, 64, 24).data;
        const pixels = [];
        for (let i = 0; i < data.length; i += 4) pixels.push((.2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]) / 255);
        const top = pixels.sort((p, q) => q - p).slice(0, 384);
        raw = Math.max(raw, top.reduce((s, p) => s + p, 0) / 384);
        for (const p of plates) if (p.owner === a.id) k = Math.max(k, p.k);
      }
      const soft = nodes[a.id].closest('#type.read') && ['pin', 'mono', 'chapter'].includes(a.kind);
      Object.assign(a, { raw, plate: k, lum: footer && a.footer ? footerLum : raw * (1 - backingGain * k) * (soft ? softGain : 1) });
    }
  }
  return items.filter(i => i.parts.length);
}

// ---------------------------------------------------------------------------------------------------------------------------
// The gate's one page, made ready. want.pr: the scale of the drawn frame a pass needs (labels 0.5, the reading pass 1);
// want.plates: the pass draws over the path-traced plates; want.bundle: a file to answer /page.bundle.js with instead of
// the gate's own (the probe pass's instrumented copy).
const READY_MS = 600000;

async function prepare(ctx, want = {}) {
  const page = typeof ctx.page === 'function' ? await ctx.page() : ctx.page;
  if (!page) throw new Error('the gate gave no page: ctx.page() must return the open page of ' + ctx.ep);
  const st = page.__series || (page.__series = { init: false, query: null, bundle: null, handler: null, cache: new Map() });
  if (ctx.shared && typeof ctx.shared === 'object') st.cache = ctx.shared.series_passes || (ctx.shared.series_passes = st.cache);
  const url = new URL(page.url());
  const cur = st.query || {
    lang: url.searchParams.get('lang') || 'en',
    pr: +(url.searchParams.get('pr') || 2),
    plates: url.searchParams.get('plates') !== '0',
  };
  let reload = false;
  if (!st.init) {
    await page.addInitScript(recordCanvasText);
    st.init = true;
    reload = true;
  }
  const bundle = want.bundle || null;
  if (bundle !== st.bundle) {
    // only this module's own answer is taken away: the gate may answer the bundle's address itself
    if (st.handler) await page.unroute('**/page.bundle.js', st.handler);
    st.handler = bundle ? route => route.fulfill({ path: bundle, contentType: 'text/javascript' }) : null;
    if (st.handler) await page.route('**/page.bundle.js', st.handler);
    st.bundle = bundle;
    reload = true;
  }
  if (cur.lang !== ctx.lang) reload = true;
  if (want.plates === true && !cur.plates) reload = true;
  if (want.pr !== undefined && want.pr !== cur.pr) reload = true;
  // a pass that reads only the type layer and the geometry takes the page at whatever scale and with whatever plates it has
  const q = { lang: ctx.lang, pr: want.pr ?? cur.pr, plates: want.plates === true || cur.plates };
  if (reload) {
    await page.goto(url.origin + '/?lang=' + encodeURIComponent(q.lang) + '&pr=' + q.pr + (q.plates ? '' : '&plates=0'));
    await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: READY_MS });
    const err = await page.evaluate(() => window.__error);
    if (err) throw new Error('page: ' + err);
    // The page waits only for the fonts in use at its first frame. A weight first used later is fetched when its first text
    // shows, and that text is measured in a stand-in font for a moment. Every declared face is loaded here, so a text
    // measures the same at its first sample as at its last.
    await page.evaluate(async () => {
      await Promise.all([...document.fonts].map(f => f.load().catch(() => null)));
      await document.fonts.ready;
    });
    st.query = q;
  }
  await page.evaluate(installProbe);
  return page;
}

// What a pass keeps on the page object, so the next check does not sample the film again.
function cache(page) {
  return page.__series.cache;
}

// The options of the in-page label finder that are params (labels_blank and its neighbours share them).
const WORLD_DEFAULTS = {
  surfaces: ['paper', 'manila', 'card'],   // gatelib.cjs:66   materials a plain label is made of
  instances_max: 40,                       // gatelib.cjs:87   places of one repeated mesh that are measured
  flat_max: 0.003,                         // gatelib.cjs:90   a plain label is at most 3 mm thick,
  flat_share: 0.15,                        //                  at most 15 % as thick as it is wide,
  side_max: 0.12,                          //                  and at most 12 cm long
  depth_slack: 0.008,                      // gatelib.cjs:106  seen when nothing solid is nearer than its depth less 8 mm
  depth_slack_share: 0.01,                 //                  or less 1 % of its depth
};

function worldOptions(p) {
  const o = {};
  for (const k of Object.keys(WORLD_DEFAULTS)) o[k] = p[k] ?? WORLD_DEFAULTS[k];
  return o;
}

// The params of the pass over in-world labels.
const LABELS_PASS = {
  step: 0.5,            // labels.cjs:17    seconds between samples
  from: 0,              // labels.cjs:17    first sample
  to: null,             // labels.cjs:17    null: the film's length
  plates: true,         // gate.py:11       over the path-traced plates where they exist (false: the raster picture, a draft)
  pr: 0.5,              // labels.cjs:18    the drawn frame's scale: labels are measured on its pixels
  samples: null,        // a file of samples taken earlier ({step, samples}), judged instead of sampling the page
  talk_before: 4,       // labels.cjs:23    the voice talks about words when a take within 4 s before
  talk_after: 2,        // labels.cjs:23    to 2 s after the moment carries them
  echo_opacity: 0.5,    // labels.cjs:23    a page text echoes in-world words when it is over half opaque and typed in full
  cross_opacity: 0.3,   // labels.cjs:24    a page text over 0.3 opaque that crosses a label makes its frame worth drawing
  min_side: 10,         // labels.cjs:15    MIN_SIDE: a blank candidate smaller than 10 px on screen is not judged
  carry_share: 0.6,     // gatelib.cjs:128  share of content words that makes one text carry another
  stop_words: C.STOP_WORDS,   // gatelib.cjs:125
  ...WORLD_DEFAULTS,
};

// labels.cjs:23  the helpers that decide whether the voice is talking about some in-world words and whether the page echoes them
function talkers(T, p) {
  const L = T.lines;
  const opt = { share: p.carry_share, stop: p.stop_words };
  const bare = x => x.replace(/^\s*\d+\s*·\s*/, '');
  const around = t => L.filter(l => l.end >= t - p.talk_before && l.start <= t + p.talk_after);
  // the voice talks about it: its words (a list number aside) are in a take around this moment
  const talk = (t, x) => around(t).some(l => C.carries(l.text, bare(x), opt));
  const echo = (texts, x) => texts.some(y => y.op > p.echo_opacity && y.done
    && (C.carries(y.text, x, opt) || (C.content(y.text, p.stop_words).length >= 2 && C.carries(x, y.text, opt))));
  return { talk, echo, around };
}

function passKey(name, p, keys) {
  return name + ' ' + JSON.stringify(keys.map(k => p[k]));
}

// The params that make one labels pass differ from another: where it samples, and what decides which frames it draws.
const LABELS_KEY = [
  'step', 'from', 'to', 'plates', 'pr',
  'talk_before', 'talk_after', 'echo_opacity', 'cross_opacity', 'min_side', 'carry_share', 'stop_words',
  ...Object.keys(WORLD_DEFAULTS),
];

// After a pass, also one that stopped on an error, the page draws again: the next check finds it as it was.
async function drawAgain(page) {
  await page.evaluate(() => {
    if (window.__gate) window.__gate.fast(false);
  }).catch(() => null);
}

// Every `step` seconds: the page texts and the in-world labels in frame (labels.cjs:16-29). Each moment is first taken without
// drawing (the world, the type and the labels' geometry). A frame is drawn, measured and depth-tested only if some label there
// can be judged: a blank candidate big enough to see, words the voice is talking about and no page text carries, or words a
// page text box crosses. o.draw === false takes the type and the geometry only (enough for the checks that judge page text).
async function labelsPass(ctx, params, o = {}) {
  const p = { ...LABELS_PASS, ...params };
  const { T } = C.film(ctx);
  if (p.samples) {
    const D = C.readJSON(p.samples);
    const fits = D && Array.isArray(D.samples) && D.step > 0
      && D.samples.every(s => s && typeof s.t === 'number' && Array.isArray(s.texts) && Array.isArray(s.labels));
    if (!fits) throw new Error('not a samples file ({ step, samples: [{ t, texts, labels }] }): ' + p.samples);
    C.ownSamples(ctx, D, p.samples, T);
    return { step: D.step, plates: D.plates !== false, samples: D.samples, drawn: null, from_file: p.samples };
  }
  const draw = o.draw !== false;
  const step = +p.step;
  const { from, to, window } = C.stretch(p, T);
  const page = await prepare(ctx, draw ? { pr: p.pr, plates: !!p.plates } : {});
  // a kept pass serves another check only if every param that decides what is sampled and which frames are drawn is the same
  const key = passKey('labels', { ...p, from, to }, LABELS_KEY);
  const kept = cache(page).get(key);
  if (kept && (kept.draw || !draw)) return kept.data;
  const { talk, echo } = talkers(T, p);
  const wopt = worldOptions(p);
  const need = (t, labels, texts) => labels.some(l => {
    if (l.kind !== 'text') return Math.min(l.rect[2] - l.rect[0], l.rect[3] - l.rect[1]) >= p.min_side;
    const x = l.runs.map(r => r.s).join(' ');
    return (talk(t, x) && !echo(texts, x)) || texts.some(y => y.op > p.cross_opacity && C.cross(y.b, l.rect));
  });
  const S = [];
  let drawn = 0;
  try {
    for (let t = from; t < to; t += step) {
      const tt = Math.round(t * 30) / 30;
      const r0 = await page.evaluate(async ([x, w]) => {
        const g = window.__gate;
        g.fast(true);
        await window.__seek(x, { raster: true });
        const ty = g.texts();
        return { id: window.__state.id, ty, w: g.world({ ...w, nolum: true }) };
      }, [tt, wopt]);
      let w = r0.w;
      let plate = false;
      if (draw && w.labels.length && need(tt, w.labels, r0.ty.items)) {
        drawn++;
        const r1 = await page.evaluate(async ([x, w, raster]) => {
          const g = window.__gate;
          g.fast(false);
          await window.__seek(x, raster ? { raster: true } : undefined);
          return { plate: window.__state.plate, w: g.world({ ...w, depth: true }) };
        }, [tt, wopt, !p.plates]);
        w = r1.w;
        plate = r1.plate;
      }
      const s = { t: tt, shot: r0.id, plate, title: r0.ty.title, texts: r0.ty.items, cam: w.cam, labels: w.labels };
      if (r0.ty.footerTop !== undefined) s.footerTop = r0.ty.footerTop;
      S.push(s);
    }
  } finally {
    await drawAgain(page);
  }
  const data = { step, plates: !!p.plates, samples: S, drawn: draw ? drawn : null, window };
  cache(page).set(key, { draw, data });
  return data;
}

// The params of the pass over page text.
const BOXES_PASS = {
  step: 0.5,            // legible.cjs:11   seconds between samples
  from: 0,              // legible.cjs:13
  to: null,             // legible.cjs:13   null: the film's length
  plates: true,         // legible.cjs:12   over the plates where they exist
  pr: 1,                // legible.cjs:12   the drawn frame's scale (only read when bright is on)
  floor: 0.300001,      // legible.cjs:15   a text counts from this opacity
  line_boxes: false,    // es_probe.cjs:66  true: a key or list line gives one box per line of text
  bright: true,         // legible.cjs:15   read the ground behind the letters on the drawn frame (off: nothing is drawn)
  samples: null,        // a file of samples taken earlier ({step, samples: [{t, id, items}]})
  footer_from: 960,     // page_boxes.cjs:55
  footer_lum: DEFAULT_PARAMS.footer_lum,   // page_boxes.cjs:88  the brightness of the footer band, the theme's palette.band (0.086 for #161616, the default theme)
  backing_gain: 0.85,   // page_boxes.cjs:88
  soft_gain: 0.4,       // page_boxes.cjs:88
};

// Every `step` seconds: every page text with the boxes of its letters (legible.cjs:14-17). With bright the frame is drawn
// (over its plates) and the ground behind the letters is read; without it nothing is drawn.
async function boxesPass(ctx, params) {
  // a caller that settled its params has the film's footer band already; one that gives a few params by hand gets it here
  const p = { ...BOXES_PASS, ...themed(ctx, BOXES_PASS), ...params };
  const { T } = C.film(ctx);
  if (p.samples) {
    const D = C.readJSON(p.samples);
    const fits = D && Array.isArray(D.samples) && D.step > 0
      && D.samples.every(s => s && typeof s.t === 'number' && Array.isArray(s.items));
    if (!fits) throw new Error('not a samples file ({ step, samples: [{ t, id, items }] }): ' + p.samples);
    C.ownSamples(ctx, D, p.samples, T);
    return { step: D.step, plates: D.plates !== false, bright: !!p.bright, samples: D.samples.map(s => ({ t: s.t, id: s.id ?? s.shot, items: s.items })), from_file: p.samples };
  }
  const step = +p.step;
  const { from, to, window } = C.stretch(p, T);
  const page = await prepare(ctx, p.bright ? { pr: p.pr, plates: !!p.plates } : {});
  const key = passKey('boxes', { ...p, from, to }, ['step', 'from', 'to', 'floor', 'line_boxes', 'footer_from', 'footer_lum', 'backing_gain', 'soft_gain']);
  const kept = cache(page).get(key);
  if (kept && (kept.bright || !p.bright) && (!p.bright || (kept.plates === !!p.plates && kept.pr === p.pr))) return kept.data;
  const opt = {
    floor: p.floor, brightness: !!p.bright, lineBoxes: !!p.line_boxes,
    footer_from: p.footer_from, footer_lum: p.footer_lum, backing_gain: p.backing_gain, soft_gain: p.soft_gain,
  };
  const S = [];
  try {
    for (let t = from; t < to; t += step) {
      const tt = Math.round(t * 30) / 30;
      const id = await page.evaluate(async ([x, fast, raster]) => {
        window.__gate.fast(fast);
        await window.__seek(x, raster ? { raster: true } : undefined);
        return window.__state.id;
      }, [tt, !p.bright, !p.bright || !p.plates]);
      const items = await page.evaluate(collectBoxes, opt);
      S.push({ t: tt, id, items });
    }
  } finally {
    await drawAgain(page);
  }
  const data = { step, plates: !!p.plates, bright: !!p.bright, samples: S, window };
  cache(page).set(key, { bright: !!p.bright, plates: !!p.plates, pr: p.pr, data });
  return data;
}

module.exports = {
  recordCanvasText, installProbe, collectBoxes, prepare, cache, passKey, drawAgain,
  WORLD_DEFAULTS, worldOptions, LABELS_PASS, BOXES_PASS, talkers, labelsPass, boxesPass,
};
