// The probe pass (ported from the series' tools/es_probe.cjs): a finer pass over the whole film that the series added for its
// Spanish films, after cold reviews found faults its first gate missed. Every `step` seconds (0.25) it takes every page text
// with one box per line, the in-world words and boxes near page text, and, once, what only the page knows:
//   missing    cue phrases the film asks for that the language's cue table does not give
//   thinks     the pauses to think, [from, to]
//   literal    `at:` and `out:` times in the episode's sources written as bare numbers over 5 seconds
//   accents    for each headline with an accent: the words asked for and the words that took it
// It also samples the frames where a take starts, one second after, and where it ends, when they fall between samples.
//
// It needs a private copy of the page's bundle with four small additions (data attributes on type elements, a log of literal
// times). The copy is built into <work>/<ep>/<lang>/checks/ and answered to the page in place of /page.bundle.js; nothing of
// the engine or the project is written. Used by the checks cues_resolved, think_clear, timing_literal, count_covered,
// summary_words, take_text, caption_over_world, accent_hits, shown_early and duplicate_text.
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('./common.cjs');
const { DEFAULT_PARAMS } = require('../_look.cjs');
const { prepare, cache, passKey, drawAgain, collectBoxes, worldOptions, WORLD_DEFAULTS } = require('./page.cjs');

const ENGINE = path.resolve(__dirname, '..', '..');

const PROBE = {
  step: 0.25,           // es_probe.cjs:32   seconds between samples (the series refuses a coarser step)
  from: 0,
  to: null,             // null: the film's length
  pr: 0.5,              // es_probe.cjs:60   the drawn frame's scale
  floor: 0.1,           // es_probe.cjs:66   a text counts from this opacity
  draw: 'all',          // es_probe.cjs:65   'all': every sample is drawn, as the series does; 'needed': only samples where an
                        //                   in-world label is near page text or readable; 'none': the type layer only
  literal_min: 5,       // es_probe.cjs:17   a bare number of 5 s or less is a small offset, not a moment of the film
  min_em: 6,            // es_probe.cjs:78   in-world letters under 6 px are not letters on screen
  min_side: 10,         // es_probe.cjs:81   a wordless label smaller than 10 px is not judged
  floor_world: DEFAULT_PARAMS.floor_world,   // es_probe.cjs:84   in-world words readable from em 44 px (the theme's type.floors.label),
  coc_px: 3,            // es_probe.cjs:89   with a blur circle under 3 px
  coc_share: 0.15,      //                   or 15 % of the em,
  lit: 0.22,            // es_probe.cjs:87   lit,
  infrac: 0.5,          // es_probe.cjs:88   half inside the frame
  seen: 0.6,            // es_probe.cjs:88   and with nothing solid in front
  samples: null,        // a file of a probe taken earlier ({step, samples, boundaries, missing, thinks, literal, accents})
  caption_kinds: ['key', 'item', 'headline', 'pin', 'mono', 'word', 'box', 'plate'],   // es_page_checks.cjs:6
  ...WORLD_DEFAULTS,
};

// What `draw` may be.
const DRAW = ['all', 'needed', 'none'];

// The params that make one probe differ from another.
const PROBE_KEY = [
  'step', 'from', 'to', 'pr', 'floor', 'draw', 'literal_min', 'min_em', 'min_side', 'floor_world', 'coc_px', 'coc_share',
  'lit', 'infrac', 'seen', 'caption_kinds', ...Object.keys(WORLD_DEFAULTS),
];

// es_page_checks.cjs:6  a caption is a page text that is not the pause's own label
function isCaption(i, p = PROBE) {
  return !i.think && p.caption_kinds.includes(i.kind);
}

// es_probe.cjs:9-26.  Find the numeric `at:` and `out:` fields in an episode source and wrap each bare number over
// `literal_min` so the page logs it when that very expression is used.
function instrument(src, file, min = PROBE.literal_min) {
  const mask = src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, s => s.replace(/[^\n]/g, ' '));
  const edits = [];
  for (const m of mask.matchAll(/\b(at|out)\s*:\s*/g)) {
    const start = m.index + m[0].length;
    const value = mask.slice(start).split(/[,;}\]]/, 1)[0];
    for (const t of value.matchAll(/(?:^|[?:])\s*\(*\s*(\d+(?:\.\d+)?)(?=\s*\)*\s*(?:$|:))/g)) {
      if (+t[1] <= min) continue;
      const pos = start + t.index + t[0].lastIndexOf(t[1]);
      const detail = file + ':' + src.slice(0, pos).split('\n').length + ' ' + m[1] + ' ' + t[1];
      edits.push([pos, t[1], detail]);
    }
  }
  for (const [pos, num, label] of edits.reverse()) {
    src = src.slice(0, pos) + '((window.__literal ||= new Set()).add(' + JSON.stringify(label) + '),' + num + ')' + src.slice(pos + num.length);
  }
  return src;
}

function patch(s, from, to, file) {
  if (!s.includes(from)) throw new Error('the probe cannot be added to ' + file + ': it no longer has «' + from + '»');
  return s.replaceAll(from, to);
}

// es_probe.cjs:39-55.  The page's bundle, built again with the probe's additions. It resolves imports as tools/lib.cjs
// bundle() does (the engine's own libraries, '@engine/', the project's legacy paths); lib.cjs has no way to add a plugin.
async function probeBundle(ctx, p) {
  const esbuild = require('esbuild');
  const P = ctx.P;
  // one copy for each value of literal_min: the number is built into the copy
  const outfile = path.join(C.reportDir(ctx), p.literal_min === PROBE.literal_min ? 'probe.bundle.js' : 'probe.bundle.min' + p.literal_min + '.js');
  // built once for a gate run, however many checks ask for the probe
  const built = ctx.shared && typeof ctx.shared === 'object' ? (ctx.shared.series_probe_bundles || (ctx.shared.series_probe_bundles = {})) : {};
  if (built[outfile]) return outfile;
  const epdir = path.resolve(P.ep(ctx.ep)) + path.sep;
  const typeFile = path.join(ENGINE, 'page', 'type.js');
  const furnitureFile = path.join(ENGINE, 'page', 'furniture.js');
  const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const OWN = /^(three|postprocessing|tone)(\/|$)/;
  const plugin = {
    name: 'probe',
    setup(b) {
      b.onResolve({ filter: /^@engine\// }, a => ({ path: path.join(ENGINE, a.path.slice(8)) }));
      b.onResolve({ filter: OWN }, async a => {
        if (a.pluginData && a.pluginData.own) return undefined;
        return b.resolve(a.path, { resolveDir: ENGINE, kind: a.kind, pluginData: { own: 1 } });
      });
      b.onResolve({ filter: /^\.\.?\// }, a => {
        const t = path.resolve(a.resolveDir, a.path);
        for (const [from, to] of P.legacy || []) {
          if (t === from) return { path: to };
          if (t.startsWith(from + path.sep)) return { path: path.join(to, t.slice(from.length + 1)) };
        }
        return undefined;
      });
      b.onLoad({ filter: /\.js$/ }, a => {
        const file = path.resolve(a.path);
        const inEpisode = (file + path.sep).toLowerCase().startsWith(epdir.toLowerCase());
        if (!inEpisode && !same(file, typeFile) && !same(file, furnitureFile)) return undefined;
        let src = fs.readFileSync(file, 'utf8');
        if (inEpisode) {
          src = instrument(src, path.basename(file), p.literal_min);
        } else if (same(file, typeFile)) {
          src = patch(src, 'if (o.accent) {', 'if (o.accent) { d.dataset.accent=JSON.stringify(o.accent);', 'page/type.js');
        } else {
          src = patch(src, 'g.el = make().el;', 'g.el = make().el; if (o.items) g.el.dataset.list=F.lists.findIndex(l=>l.items===o.items);', 'page/furniture.js');
          src = patch(src, 'mono(th.label,', 'const thinkLabel=mono(th.label,', 'page/furniture.js');
          src = patch(src, "box('', { cls: 'track', x: X,", "thinkLabel.el.dataset.think='1'; box('', { cls: 'track', x: X,", 'page/furniture.js');
        }
        return { contents: src, loader: 'js' };
      });
    },
  };
  await esbuild.build({
    entryPoints: [path.join(P.ep(ctx.ep), 'episode.js')],
    bundle: true, format: 'iife', outfile, logLevel: 'warning', absWorkingDir: P.root, plugins: [plugin],
  });
  built[outfile] = true;
  return outfile;
}

// In the page (es_probe.cjs:69-97): the in-world words that are readable now, and the boxes of in-world labels that lie near
// page text or across the footer band's top. o.stage 'near' answers only whether anything is near (no frame needed).
function probeWorld([boxes, o]) {
  const gate = window.__gate;
  const footerTop = document.querySelector('#type > .footer-band:not([hidden])')?.getBoundingClientRect().top;
  const canvas = document.getElementById('c').getBoundingClientRect();
  const screen = ([l, t, r, b]) => [
    canvas.left + l * canvas.width / 1920,
    canvas.top + t * canvas.height / 1080,
    canvas.left + r * canvas.width / 1920,
    canvas.top + b * canvas.height / 1080,
  ];
  const crosses = (a, b) => Math.min(a[2], b[2]) > Math.max(a[0], b[0]) && Math.min(a[3], b[3]) > Math.max(a[1], b[1]);
  const near = rect => boxes.some(box => crosses(box, rect)) || (rect[1] < footerTop && rect[3] > footerTop);
  const candidates = label => {
    if (label.kind === 'text') {
      return label.runs.filter(r => r.em >= o.min_em).map(r => ({ text: r.s, b: screen(r.rect) })).filter(r => near(r.b));
    }
    const b = screen(label.rect);
    return Math.min(b[2] - b[0], b[3] - b[1]) >= o.min_side && near(b) ? [{ text: label.kind, b }] : [];
  };
  const projected = gate.world({ ...o.world, nolum: true }).labels;
  const any = projected.some(b => candidates(b).length || b.runs?.some(r => r.em >= o.floor_world));
  if (o.stage === 'near') return { any };
  if (!any) return { footerTop, world: [], worldBoxes: [] };
  const labels = gate.world({ ...o.world, depth: true }).labels;
  const world = labels
    .filter(b => b.kind === 'text' && b.lum?.top >= o.lit && b.infrac >= o.infrac && (b.seen ?? 1) >= o.seen)
    .flatMap(b => {
      const runs = b.runs.filter(r => r.em >= o.floor_world && r.coc <= Math.max(o.coc_px, o.coc_share * r.em)
        && screen(r.rect)[3] <= (footerTop ?? Infinity));
      const texts = runs.map(r => r.s);
      if (runs.length === b.runs.length && runs.length > 1) texts.push(texts.join(' '));
      return texts.map(shown => ({ id: 'world/' + b.id + '/' + shown, text: shown, shown }));
    });
  const worldBoxes = labels
    .filter(b => (b.seen ?? 1) >= o.seen)
    .flatMap(b => candidates(b).map(r => ({ ...r, id: b.id, kind: b.kind })));
  return { footerTop, world, worldBoxes };
}

// es_probe.cjs:31-120
async function probePass(ctx, params) {
  const p = { ...PROBE, ...params };
  const { T } = C.film(ctx);
  if (p.samples) {
    const D = C.readJSON(p.samples);
    const fits = D && Array.isArray(D.samples) && D.step > 0
      && D.samples.every(s => s && typeof s.t === 'number' && Array.isArray(s.items));
    if (!fits) throw new Error('not a probe file ({ step, samples: [{ t, shot, items }] }): ' + p.samples);
    C.ownSamples(ctx, D, p.samples, T);
    return { boundaries: [], missing: [], thinks: [], literal: [], accents: [], ...D, from_file: p.samples };
  }
  if (!(T.total > 0)) throw new Error('empty film: ' + ctx.ep + ' ' + ctx.lang);
  if (!DRAW.includes(p.draw)) throw new Error('param «draw» must be one of ' + DRAW.join(', ') + ', not ' + JSON.stringify(p.draw));
  if (!(typeof p.literal_min === 'number' && p.literal_min >= 0)) throw new Error('param «literal_min» must be a number of seconds, 0 or more');
  const step = +p.step;
  const { from, to, window } = C.stretch(p, T);
  const bundle = await probeBundle(ctx, p);
  const page = await prepare(ctx, { pr: p.pr, bundle });
  // a kept probe serves another check only if every param that decides what it takes is the same
  const key = passKey('probe', { ...p, from, to }, PROBE_KEY);
  const kept = cache(page).get(key);
  if (kept) return kept;
  // the sound cues ask for their moments too: only after them is the list of missing cue phrases whole
  await page.evaluate(() => { window.__sfx(); });
  const copt = { floor: p.floor, lineBoxes: true };
  const wopt = {
    world: worldOptions(p), min_em: p.min_em, min_side: p.min_side, floor_world: p.floor_world,
    coc_px: p.coc_px, coc_share: p.coc_share, lit: p.lit, infrac: p.infrac, seen: p.seen,
  };
  const seekAt = (t, fast) => page.evaluate(async ([x, f]) => {
    window.__gate.fast(f);
    await window.__seek(x, { raster: true });
    return window.__state.id;
  }, [t, fast]);
  const partBoxes = items => items
    .filter(i => i.footer || isCaption(i, p))
    .flatMap(i => i.parts.filter(q => q.type === 'text' || q.type === 'backing').map(q => q.b));
  const samples = [];
  const boundaries = [];
  let drawn = 0;
  let meta;
  try {
    await take();
  } finally {
    await drawAgain(page);
  }
  if (!samples.some(s => s.items.length)) throw new Error('the probe found no page text at all in ' + ctx.ep + ' ' + ctx.lang);
  const data = { ep: ctx.ep, lang: ctx.lang, step, draw: p.draw, drawn, samples, boundaries, ...meta, window };
  cache(page).set(key, data);
  return data;

  // the samples, the take boundaries and what only the page knows
  async function take() {
    const first = Math.ceil(from / step - 1e-9);
    for (let i = first; i * step < to; i++) {
      const t = Math.round(i * step * 30) / 30;
      let shot = await seekAt(t, p.draw !== 'all');
      let items = await page.evaluate(collectBoxes, copt);
      let geometry = { world: [], worldBoxes: [] };
      if (p.draw === 'all') {
        drawn++;
        geometry = await page.evaluate(probeWorld, [partBoxes(items), wopt]);
      } else if (p.draw === 'needed') {
        const pre = await page.evaluate(probeWorld, [partBoxes(items), { ...wopt, stage: 'near' }]);
        if (pre.any) {
          drawn++;
          shot = await seekAt(t, false);
          items = await page.evaluate(collectBoxes, copt);
          geometry = await page.evaluate(probeWorld, [partBoxes(items), wopt]);
        } else {
          geometry = await page.evaluate(() => {
            const top = document.querySelector('#type > .footer-band:not([hidden])')?.getBoundingClientRect().top;
            return { footerTop: top, world: [], worldBoxes: [] };
          });
        }
      } else {
        geometry = await page.evaluate(() => {
          const top = document.querySelector('#type > .footer-band:not([hidden])')?.getBoundingClientRect().top;
          return { footerTop: top };
        });
      }
      samples.push({ t, shot, items, ...geometry });
    }
    // take deadlines and releases need their own frame when they fall between samples
    const sampled = new Set(samples.map(s => Math.round(s.t * 30)));
    const frames = T.lines.flatMap(l => [Math.ceil(l.start * 30 - 1e-6), Math.floor((l.start + 1) * 30 + 1e-6), Math.ceil(l.end * 30 - 1e-6)]);
    for (const f of [...new Set(frames)].sort((a, b) => a - b)) {
      if (sampled.has(f) || f / 30 >= T.total || f / 30 < from || f / 30 >= to) continue;
      const t = f / 30;
      const shot = await seekAt(t, p.draw !== 'all');
      boundaries.push({ t, shot, items: await page.evaluate(collectBoxes, copt) });
    }
    meta = await page.evaluate(() => ({
      missing: window.__missing(),
      thinks: window.__thinks,
      literal: [...(window.__literal || [])],
      accents: [...document.querySelectorAll('#type .headline[data-accent]')].map(el => ({
        text: el.dataset.t,
        tokens: [].concat(JSON.parse(el.dataset.accent)),
        hits: [...el.querySelectorAll('.w.acc')].map(w => w.textContent),
      })),
    }));
  }
}

module.exports = { PROBE, isCaption, instrument, probeBundle, probeWorld, probePass };
