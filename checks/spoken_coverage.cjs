// Lesson check: every item the episode's spoken list names is on screen while the voice says it (RULES.md, rule 3).
// Ported from the series' tools/spoken.cjs; the two gate rules it feeds are one check here:
//   «spoken coverage complete» and «every take has an entry or a "none" with a reason» (tools/gate.py:31-33).
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=en --only=spoken_coverage --project=<project.json>
//
// The spoken list is <episode>/<lang>/spoken.json, written from the narration take by take:
//   { "take": "s03a", "item": "the six types: rules", "show": "1 · RULES" }     the words that carry the lesson and the exact
//        on-screen string (or a list of acceptable strings). Optional "by": seconds after the take's start by which it must be
//        on screen (default: the take's end). Optional "world": true also accepts in-world words that are readable (over the
//        floor, in focus, lit, seen) instead of page text.
//   { "take": "s01a", "none": "connective: the cold open's image" }             a take with no item, and why.
// Every take needs at least one entry, and every entry says something: a «show» string (or a list of them) or a «none»
// with its reason in words. An entry that has neither, an empty reason or an empty string is a finding: it would otherwise
// excuse its take without anybody having said why. Through each take, from its start to `tail` seconds after its end, the type layer is
// read every `step` seconds and each «show» is looked for: an element whose text contains it, over `opacity`, typed in full,
// inside the frame, at the type floor (headlines and words on paper excepted) and touching no other text. It must be so by
// «by», and for `min_vis` seconds in all (or until the take ends). No frame is drawn unless a take accepts in-world words.
'use strict';
const C = require('./_series/common.cjs');
const { DEFAULT_PARAMS } = require('./_look.cjs');
const { prepare, drawAgain, WORLD_DEFAULTS, worldOptions } = require('./_series/page.cjs');

const DEFAULTS = {
  spoken_file: 'spoken.json',   // spoken.cjs:16   in the episode's language folder
  step: 0.25,           // spoken.cjs:15    seconds between samples through a take
  min_vis: 1.0,         // spoken.cjs:14    MIN_VIS: seconds a string must be readable in all
  tail: 0.6,            // spoken.cjs:14    TAIL: seconds after the take's end that still count
  opacity: 0.5,         // spoken.cjs:14    OPA: fainter than this is «faint»
  seen_opacity: 0.3,    // spoken.cjs:27    a text under this opacity is not on screen at all
  plates: false,        // spoken.cjs:22    the raster picture unless asked (only matters for in-world words)
  pr: 1,                // gatelib.cjs:36   the drawn frame's scale (only when a take accepts in-world words)
  floor_page: DEFAULT_PARAMS.floor_page,     // gatelib.cjs:117  FLOOR.page: the theme's type.floors.label less half a pixel (43.5 in the default theme)
  floor_exempt: ['headline', 'word'],   // spoken.cjs:30  kinds with no type floor
  edge_margin: 24,      // gatelib.cjs:122
  touch_x: 6,           // gatelib.cjs:120  two text boxes closer than 6 px across
  touch_y: 4,           // gatelib.cjs:120  and 4 px down touch
  floor_world: DEFAULT_PARAMS.floor_world,   // gatelib.cjs:117  FLOOR.world: the theme's type.floors.label (44 in the default theme)
  coc_px: 3,            // spoken.cjs:33
  coc_share: 0.15,      // spoken.cjs:33
  seen: 0.6,            // spoken.cjs:33
  lit: 0.22,            // spoken.cjs:33
  ...WORLD_DEFAULTS,
};

// The type layer, read through every take that has a string to look for. takes: [{ l: the take, es: its entries with a
// «show» }]. Returns one result for each entry: { take, e, ok, first, seen, why, status }.
async function readTakes(page, takes, p, wopt) {
  const res = [];
  for (const { l, es } of takes) {
    const want = es.some(e => e.world);
    if (!es.length) continue;
    const R = es.map(e => ({ e, ok: 0, first: null, seen: 0, why: {} }));
    for (let t = l.start; t <= l.end + p.tail; t += p.step) {
      const tt = Math.round(t * 30) / 30;
      // page text needs no drawn frame: only takes that accept in-world words draw
      const s = await page.evaluate(async ([x, w, raster, wo]) => {
        const g = window.__gate;
        g.fast(!w);
        await window.__seek(x, raster ? { raster: true } : undefined);
        return { ty: g.texts(), w: w ? g.world({ ...wo, depth: true }) : null };
      }, [tt, want, !p.plates, wopt]);
      const its = s.ty.items.filter(x => x.op > p.seen_opacity);
      for (const r of R) {
        let best = null;
        for (const show of [].concat(r.e.show)) {
          const n = ' ' + C.norm(show) + ' ';
          for (const x of its) {
            if (!(' ' + C.norm(x.text) + ' ').includes(n)) continue;
            const bad = [];
            if (x.op <= p.opacity) bad.push('faint');
            if (!x.done) bad.push('typing');
            if (C.edge(x.b, p.edge_margin)) bad.push('EDGE');
            if (x.size < p.floor_page && !p.floor_exempt.includes(x.kind)) bad.push('SMALL ' + x.size);
            const near = its.filter(y => y !== x && C.touch(x.b, y.b, p.touch_x, p.touch_y));
            if (near.length) bad.push('OVERLAP ' + near.map(y => y.text.slice(0, 24)).join(', '));
            if (!best || bad.length < best.bad.length) best = { bad, kind: x.kind };
          }
          if (r.e.world && s.w) {
            for (const lb of s.w.labels.filter(q => q.kind === 'text')) {
              const txt = lb.runs.map(q => q.s).join(' ');
              if (!(' ' + C.norm(txt) + ' ').includes(n)) continue;
              const em = Math.min(...lb.runs.map(q => q.em));
              const cc = Math.max(...lb.runs.map(q => q.coc));
              const bad = [];
              if (em < p.floor_world) bad.push('in-world ' + em + ' px');
              if (cc > Math.max(p.coc_px, p.coc_share * em)) bad.push('in-world blur ' + cc + ' px');
              if ((lb.seen ?? 1) < p.seen) bad.push('hidden');
              if (!lb.lum || lb.lum.top < p.lit) bad.push('dark');
              if (!best || bad.length < best.bad.length) best = { bad, kind: 'world' };
            }
          }
        }
        if (!best) continue;
        r.seen += p.step;
        if (!best.bad.length) {
          r.ok += p.step;
          if (r.first === null) r.first = tt - l.start;
          r.kind = best.kind;
        } else {
          for (const b of best.bad) r.why[b] = (r.why[b] || 0) + p.step;
        }
      }
    }
    for (const r of R) {
      const by = r.e.by ?? (l.end - l.start);
      const need = Math.min(p.min_vis, Math.max(p.step, l.end - l.start - (r.first ?? 0)));
      if (r.ok >= need - 1e-6 && r.first <= by + 1e-6) r.status = 'ON SCREEN';
      else if (r.ok > 0 && r.first > by + 1e-6) r.status = 'LATE';
      else if (r.ok > 0) r.status = 'TOO BRIEF';
      else if (r.seen > 0) r.status = 'UNREADABLE';
      else r.status = 'MISSING';
      res.push({ take: l.id, ...r });
    }
  }
  return res;
}

async function run(ctx) {
  const p = C.settle(ctx, DEFAULTS);
  if (C.skipped(ctx, p)) return C.skip(ctx, 'spoken_coverage', p);
  const { T, SC } = C.film(ctx);
  const lines = T.lines;
  const E = C.spokenList(ctx, p.spoken_file);
  if (!E) {
    return C.verdict(ctx, 'spoken_coverage', {
      params: p, pass: false, count: lines.length,
      detail: 'no ' + p.spoken_file + ' for ' + ctx.lang + ': every take needs entries or a «none» with a reason',
      findings: lines.map(l => l.id + ' has no entry: ' + l.text),
    });
  }
  const texto = SC.sections.flatMap(s => s.texto || []).map(C.norm);
  // an entry that does not say what the spoken list asks of it
  const malformed = [];
  const faulty = new Set();
  const fault = e => {
    if (typeof e.take !== 'string' || !e.take.trim()) return 'names no take';
    if (e.show !== undefined) {
      const shows = [].concat(e.show);
      if (!shows.length || !shows.every(s => typeof s === 'string' && s.trim())) return '«show» is not an on-screen string or a list of them';
      if (e.by !== undefined && !Number.isFinite(e.by)) return '«by» is not a number of seconds';
      return null;
    }
    if (e.none !== undefined) return C.reason(e.none) ? null : '«none» has no reason in words';
    return 'has neither a «show» string nor a «none» with a reason';
  };
  const byTake = Object.create(null);
  for (const [i, e] of E.entries()) {
    const why = fault(e);
    if (why) malformed.push(`entry ${i + 1}${typeof e.take === 'string' ? ' (' + e.take + ')' : ''} ${why}: ${JSON.stringify(e).slice(0, 120)}`);
    if (typeof e.take !== 'string') continue;
    if (why) faulty.add(e);
    (byTake[e.take] || (byTake[e.take] = [])).push(e);
  }
  const shown = e => !faulty.has(e) && e.show !== undefined;
  const unknown = Object.keys(byTake).filter(k => !lines.find(l => l.id === k));
  const notext = [];
  for (const e of E.filter(shown)) {
    for (const s of [].concat(e.show)) {
      if (!texto.some(x => (' ' + x + ' ').includes(' ' + C.norm(s) + ' '))) notext.push(`${e.take} «${s}»`);
    }
  }
  const toRead = lines.some(l => (byTake[l.id] || []).some(shown));
  const anyWorld = E.some(e => shown(e) && e.world);
  // the page is opened only if some take has a string to look for
  const page = toRead ? await prepare(ctx, anyWorld ? { pr: p.pr, plates: !!p.plates } : {}) : null;
  const wopt = worldOptions(p);
  let res = [];
  try {
    if (page) res = await readTakes(page, lines.map(l => ({ l, es: (byTake[l.id] || []).filter(shown) })), p, wopt);
  } finally {
    if (page) await drawAgain(page);
  }
  const noEntry = lines.filter(l => !byTake[l.id]);
  const none = lines.filter(l => byTake[l.id] && byTake[l.id].every(e => !faulty.has(e) && e.show === undefined));
  const ok = res.filter(r => r.status === 'ON SCREEN');
  const bad = res.filter(r => r.status !== 'ON SCREEN');
  const shows = r => [].concat(r.e.show).map(s => '«' + s + '»').join(' or ');
  const whys = r => Object.entries(r.why).map(([k, v]) => k + ' ' + v.toFixed(1) + ' s').join('; ');
  const findings = [
    ...bad.map(r => `${r.take} ${r.status}: ${r.e.item} -> ${shows(r)}${Object.keys(r.why).length ? ' [' + whys(r) + ']' : ''}`),
    ...noEntry.map(l => `${l.id} has no entry (add the items it says, or a «none» with a reason): ${l.text}`),
    ...unknown.map(k => `entries for a take that does not exist: ${k}`),
    ...malformed,
  ];
  const listed = [
    ...notext.map(x => 'show string that is no on-screen text of the script (typo?): ' + x),
    ...none.map(l => `${l.id} declared «none» [${byTake[l.id].map(e => e.none).join('; ')}]: ${l.text}`),
  ];
  const lines2 = [
    'take   status       first  on    item  ->  on-screen string',
    ...res.map(r => `${r.take.padEnd(6)} ${r.status.padEnd(12)} ${r.first === null ? '  -  ' : ('+' + r.first.toFixed(1)).padStart(5)}  ${r.ok.toFixed(1).padStart(4)}  ${r.e.item}  ->  ${shows(r)}${r.status !== 'ON SCREEN' && Object.keys(r.why).length ? '   [' + whys(r) + ']' : ''}`),
    ...listed,
  ];
  return C.verdict(ctx, 'spoken_coverage', {
    params: p,
    pass: !(bad.length || noEntry.length || unknown.length || malformed.length),
    count: bad.length + noEntry.length + unknown.length + malformed.length,
    detail: `SPOKEN ${ok.length} of ${res.length} on screen; TAKES without an entry: ${noEntry.length}; declared «none»: ${none.length}`
      + (unknown.length ? '; entries for takes that do not exist: ' + unknown.join(' ') : '')
      + (malformed.length ? '; entries that say nothing (no «show», no reason): ' + malformed.length : ''),
    findings, listed, lines: lines2,
    data: {
      takes: lines.length, entries: E.length, on_screen: ok.length, of: res.length, no_entry: noEntry.map(l => l.id),
      none: none.map(l => l.id), unknown, notext, malformed,
      results: res.map(r => ({ take: r.take, item: r.e.item, show: r.e.show, status: r.status, first: r.first, ok: r.ok, why: r.why })),
    },
  });
}

module.exports = {
  id: 'spoken_coverage',
  about: 'Every item the episode\'s spoken list names is on screen, readable, while the voice says it; every take has an entry.',
  DEFAULTS,
  run,
};
