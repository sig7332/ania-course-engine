// Page text against the picture and the voice (ported from the series' tools/overtext.cjs). Four judgements on the samples of
// page.cjs labelsPass(), each used by its own check:
//   overWords()     a page text box crossing the screen box of in-world words that are lit, seen and big enough to show as
//                   letters, for `min_samples` samples running or more (a single sample is a note: a moving pin brushing past)
//   chapterEarly()  a chapter marker on screen while the last take before its part is still being said
//   largeText()     every large text (a headline, or any page text of `large` px or more) must be words of a take that is
//                   being said while it is on screen
//   counts()        where the voice counts («the sixth type», «myth one», «First:», «six types»), every marker and numbered
//                   label on screen during the take uses the voice's noun and number
'use strict';
const C = require('./common.cjs');
const { prepare, collectBoxes } = require('./page.cjs');

const OVER = {
  lit: 0.22,            // overtext.cjs:19  LIT: in-world words darker than this do not show
  min_em: 6,            // overtext.cjs:19  MIN_EM: in-world letters under 6 px are not letters on screen
  seen: 0.6,            // overtext.cjs:56  share of the words with nothing solid in front
  text_opacity: 0.3,    // overtext.cjs:58  a page text counts from this opacity
  skip_kinds: ['word', 'mark', 'guide'],            // overtext.cjs:58  words on paper, the mark and the guide label are not judged
  fragmented: ['headline', 'key', 'item'],          // overtext.cjs:20  wrapped type: judged by the boxes of its lines and words
  min_letters: 2,       // overtext.cjs:62  in-world runs of fewer letters or digits are not words
  min_samples: 2,       // overtext.cjs:103 samples running that make a crossing a finding
};

const pageKey = (kind, text, box) => JSON.stringify([kind, text, box]);
const roundBox = box => box.map(v => +v.toFixed(1));

// overtext.cjs:28-47  the boxes of each word or line of the wrapped texts on screen at a sample's moment
async function pageFragments(page, sample, p) {
  const shot = await page.evaluate(async t => {
    window.__gate.fast(true);
    await window.__seek(t, { raster: true });
    return window.__state.id;
  }, sample.t);
  const byText = new Map();
  if (shot !== sample.shot) return byText;
  // the saved sample already says which elements meet the opacity rule
  const items = await page.evaluate(collectBoxes, { floor: 0 });
  for (const { kind, text, glyphs } of items) {
    if (!p.fragmented.includes(kind)) continue;
    const boxes = glyphs.filter(b => b[2] - b[0] > 1 && b[3] - b[1] > 1);
    if (!boxes.length) continue;
    const bounds = [
      Math.min(...boxes.map(b => b[0])),
      Math.min(...boxes.map(b => b[1])),
      Math.max(...boxes.map(b => b[2])),
      Math.max(...boxes.map(b => b[3])),
    ];
    const key = pageKey(kind, text, roundBox(bounds));
    byText.set(key, [...(byText.get(key) || []), ...boxes.map(roundBox)]);
  }
  return byText;
}

// overtext.cjs:49-96.  Returns { bad, notes, outer }: crossings of min_samples or more, single ones, and whether some wrapped
// text could not be matched to the page and was judged by its outer box.
async function overWords(ctx, D, params) {
  const p = { ...OVER, ...params };
  const all = [];
  const canPage = !!ctx.page && p.resolve_wrapped !== false;
  let open = {};
  let page = null;
  let outer = false;
  for (const s of D.samples) {
    const now = {};
    let fragments;
    const lit = s.labels.filter(l => l.kind === 'text' && (l.seen ?? 1) >= p.seen && l.lum && l.lum.top >= p.lit
      && Math.min(...l.runs.map(r => r.em)) >= p.min_em);
    for (const x of s.texts) {
      if (x.op <= p.text_opacity || p.skip_kinds.includes(x.kind)) continue;
      for (const l of lit) {
        for (const r of l.runs) {
          const rect = [...r.rect];
          if (s.footerTop !== undefined) rect[3] = Math.min(rect[3], s.footerTop);
          if (r.s.replace(/[^A-Za-z0-9]/g, '').length < p.min_letters || !C.cross(x.b, rect)) continue;
          if (p.fragmented.includes(x.kind)) {
            if (canPage && !page) page = await prepare(ctx);
            if (page && !fragments) fragments = await pageFragments(page, s, p);
            const boxes = fragments ? fragments.get(pageKey(x.kind, x.text, x.b)) : undefined;
            if (boxes) {
              if (!boxes.some(b => C.cross(b, rect))) continue;
            } else {
              outer = true;
            }
          }
          const k = x.text.slice(0, 40) + ' | ' + l.id;
          if (now[k]) continue;
          if (open[k]) {
            open[k].to = s.t;
            open[k].n++;
            now[k] = open[k];
          } else {
            now[k] = { text: x.text, kind: x.kind, label: l.id, words: r.s, em: r.em, from: s.t, to: s.t, n: 1, shot: s.shot };
            all.push(now[k]);
          }
        }
      }
    }
    open = now;
  }
  if (page) await page.evaluate(() => window.__gate.fast(false));
  all.sort((a, b) => a.from - b.from);
  return { bad: all.filter(x => x.n >= p.min_samples), notes: all.filter(x => x.n < p.min_samples), outer };
}

// overtext.cjs:133  crossings of one page text in one shot are one finding
function group(A) {
  const g = {};
  for (const x of A) {
    const k = x.kind + '|' + x.text + '|' + x.shot;
    const r = g[k] || (g[k] = { ...x, words: new Set(), em: x.em });
    r.from = Math.min(r.from, x.from);
    r.to = Math.max(r.to, x.to);
    r.words.add('«' + x.words + '» (' + x.label + ')');
    r.em = Math.max(r.em, x.em);
  }
  return Object.values(g).sort((a, b) => a.from - b.from);
}

const EARLY = {
  text_opacity: 0.3,    // overtext.cjs:106 a marker counts from this opacity
  slack: 0.05,          // overtext.cjs:108 seconds a marker may come before the last take ends
  kinds: ['chapcard', 'chapter'],   // overtext.cjs:106 the marker card and the label beside the progress line
};

// overtext.cjs:104-108.  A marker's part is the script section whose on-screen texts carry the marker's words.
function chapterEarly(D, T, SC, params) {
  const p = { ...EARLY, ...params };
  const L = T.lines;
  const secOf = txt => {
    const n = C.norm(txt);
    const s = SC.sections.find(q => (q.texto || []).some(x => C.norm(x) === n));
    return s ? s.n : null;
  };
  const first = {};
  for (const s of D.samples) {
    for (const x of s.texts) {
      if (!p.kinds.includes(x.kind) || x.op <= p.text_opacity) continue;
      const k = x.text;
      if (!(k in first) || s.t < first[k].t) first[k] = { t: s.t, kind: x.kind, shot: s.shot };
    }
  }
  const early = [];
  for (const [text, v] of Object.entries(first)) {
    const n = secOf(text);
    if (n === null) continue;
    const i = L.findIndex(l => l.part === 's' + String(n).padStart(2, '0'));
    if (i <= 0) continue;
    const pl = L[i - 1];
    if (v.t < pl.end - p.slack) early.push({ text, at: v.t, kind: v.kind, prev: pl.id, prevEnd: pl.end, part: n, shot: v.shot });
  }
  return { early, markers: Object.keys(first).length };
}

const LARGE = {
  large: 90,            // overtext.cjs:19  LARGE: page text of 90 px or more is large; a headline always is
  text_opacity: 0.5,    // overtext.cjs:19  OPA
  exempt_kinds: ['mark', 'guide', 'chapter', 'chapcard', 'big'],   // overtext.cjs:111 the film's fixed furniture
  said_share: 0.85,     // overtext.cjs:110 share of the headline's words the take says in order
  before: 0.2,          // overtext.cjs:112 the take may start this long after the text shows
  after: 0.3,           // overtext.cjs:112 and end this long before it goes
};

// overtext.cjs:110-113.  Everything while the title card's scrim is up is exempt.
function largeText(D, T, params) {
  const p = { ...LARGE, ...params };
  const L = T.lines;
  const said = (line, h) => {
    const A = C.words(line);
    const B = C.words(h);
    if (!B.length) return true;
    if ((' ' + A.join(' ') + ' ').includes(' ' + B.join(' ') + ' ')) return true;
    let j = 0;
    for (const w of A) if (j < B.length && w === B[j]) j++;
    return j / B.length >= p.said_share;
  };
  const big = {};
  for (const s of D.samples) {
    if (s.title) continue;
    for (const x of s.texts) {
      if (!(x.kind === 'headline' || x.size >= p.large) || p.exempt_kinds.includes(x.kind) || x.op <= p.text_opacity) continue;
      const B = big[x.text] || (big[x.text] = { text: x.text, from: s.t, to: s.t, spoken: null, shot: s.shot, size: x.size });
      B.to = s.t;
      if (!B.spoken) {
        const l = L.find(q => s.t >= q.start - p.before && s.t <= q.end + p.after && said(q.text, x.text));
        if (l) B.spoken = { take: l.id, t: s.t };
      }
    }
  }
  const all = Object.values(big).sort((a, b) => a.from - b.from);
  return { all, bad: all.filter(b => !b.spoken) };
}

const COUNT = {
  text_opacity: 0.5,    // overtext.cjs:19  OPA
  skip_kinds: ['guide', 'mark'],   // overtext.cjs:123
  // overtext.cjs:22  the numbers and ordinals the voice may say, by word (digits are read as they are)
  numbers: { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 },
  ordinals: { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 },
  // overtext.cjs:23  the nouns that are counted (singular; a plural is the noun with an s)
  nouns: ['type', 'myth', 'question', 'step', 'principle', 'level', 'part', 'risk', 'right', 'stage', 'phase', 'rule', 'test', 'lesson'],
  of_word: 'OF',        // overtext.cjs:121 «PART 4 OF 7»
  item_max: 20,         // overtext.cjs:124 a list number, not a year («1966 · ELIZA»)
};

// overtext.cjs:115-131
function counts(D, T, params) {
  const p = { ...COUNT, ...params };
  const NUM = p.numbers;
  const ORD = p.ordinals;
  const NOUNS = p.nouns;
  const sing = w => {
    w = w.toLowerCase();
    if (NOUNS.includes(w)) return w;
    return NOUNS.includes(w.replace(/s$/, '')) ? w.replace(/s$/, '') : null;
  };
  // what the voice counts in a take: {n, noun} for an ordinal or a noun with a number, {count, noun} for a number of things
  const refsOf = text => {
    const R = [];
    const toks = text.replace(/[“”"«»]/g, ' ').split(/(\s+)/).filter(w => w.trim());
    const w = toks.map(x => x.toLowerCase().replace(/[^a-z0-9]/g, ''));
    for (let i = 0; i < w.length; i++) {
      const o = ORD[w[i]];
      const c = NUM[w[i]] ?? (/^\d+$/.test(w[i]) ? +w[i] : undefined);
      if (o) {
        const nn = [w[i + 1], w[i + 2]].map(x => x && sing(x)).find(Boolean);
        if (nn) {
          R.push({ n: o, noun: nn, said: toks.slice(i, i + (w[i + 1] && sing(w[i + 1]) ? 2 : 3)).join(' ').replace(/[,.:;]$/, '') });
        } else if ((i === 0 || /[.!?:]$/.test(toks[i - 1])) && /[:,]$/.test(toks[i])) {
          R.push({ n: o, noun: null, said: toks[i] });
        }
      }
      const nn = w[i + 1] && sing(w[i + 1]);
      if (c !== undefined && nn) {
        if (w[i + 1].endsWith('s') && c > 1) R.push({ count: c, noun: nn, said: toks.slice(i, i + 2).join(' ') });
      }
      const sn = sing(w[i]);
      if (sn && !w[i].endsWith('s') && w[i + 1] && (NUM[w[i + 1]] || /^\d+$/.test(w[i + 1]))) {
        R.push({ n: NUM[w[i + 1]] || +w[i + 1], noun: sn, said: toks.slice(i, i + 2).join(' ') });
      }
    }
    return R;
  };
  const MK = new RegExp('\\b(' + NOUNS.map(n => n.toUpperCase()).join('|') + ')S?\\s+(\\d+)(?:\\s+' + p.of_word + '\\s+(\\d+))?', 'i');
  const IT = /^\s*(\d+)\s*·/;
  const all = [];
  for (const l of T.lines) {
    const R = refsOf(l.text);
    if (!R.length) continue;
    const shown = new Map();
    for (const s of D.samples) {
      if (s.t < l.start || s.t > l.end || s.title) continue;
      for (const x of s.texts) {
        if (x.op <= p.text_opacity || p.skip_kinds.includes(x.kind)) continue;
        const m = x.text.match(MK);
        const it = x.text.match(IT);
        if (m) shown.set(x.text, { kind: 'marker', noun: m[1].toLowerCase(), n: +m[2], of: m[3] ? +m[3] : null, text: x.text });
        else if (it && +it[1] <= p.item_max) shown.set(x.text, { kind: 'item', n: +it[1], text: x.text });
      }
    }
    const ords = R.filter(r => r.n);
    const bad = [];
    const quote = list => list.map(r => '«' + r.said + '»').join(', ');
    for (const s of shown.values()) {
      if (s.kind !== 'marker') continue;
      const same = R.filter(r => r.noun === s.noun);
      if (!same.length) {
        bad.push(`«${s.text}» while the voice says ${quote(R)}`);
        continue;
      }
      const o = same.filter(r => r.n);
      if (o.length && !o.some(r => r.n === s.n)) bad.push(`«${s.text}» while the voice says ${quote(o)}`);
      const c = same.filter(r => r.count);
      if (c.length && s.of !== null && !c.some(r => r.count === s.of)) bad.push(`«${s.text}» while the voice counts ${quote(c)}`);
    }
    const items = [...shown.values()].filter(s => s.kind === 'item');
    if (ords.length && items.length && !items.some(s => ords.some(r => r.n === s.n))) {
      bad.push(`numbered labels ${items.map(s => '«' + s.text + '»').join(', ')} while the voice says ${quote(ords)}`);
    }
    all.push({ take: l.id, refs: R.map(r => r.said), shown: [...shown.keys()], bad });
  }
  return { all, bad: all.filter(c => c.bad.length) };
}

module.exports = { OVER, EARLY, LARGE, COUNT, overWords, group, chapterEarly, largeText, counts };
