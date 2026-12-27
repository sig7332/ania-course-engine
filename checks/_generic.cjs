// Shared by the generic checks (page_loads, text_used, type_floor, type_overlap). Not a check: the gate skips every file in
// checks/ whose name starts with an underscore.
//
// What it gives:
//   facts(ctx)                 the film's shots, holds, think pauses, length and frame rate, read from the page once
//   moments(facts, every)      the moments a film is looked at: every `every` seconds, plus each shot's start and middle
//   typeSamples(ctx, every)    seeks the page to every moment ONCE per gate run and keeps, for each, what the type layer shows:
//                              every displayed `#type > div` with its class, text, opacity, font size and the boxes of its words.
//                              Checks that ask for the same `every` share the one pass (it is kept in ctx.shared). It
//                              also keeps what the page said and used during the pass (messages, textUsed, missing), so
//                              that a check that runs later, after another check loaded the page again, still has them.
//   unseen(S)                  null, or one finding that says what the pass could not look at: a check that judges the
//                              sampled moments must not pass on moments nobody could draw
//   readFilm(ctx, name)        script.json, time.json ... of the film's language (or the episode's own, if the language has none)
//   listOf(value)              a parameter that is a list, as a list of texts: one text given alone counts as a list of one
//                              (left as a text, "smallprint" would also excuse the classes "small" and "print")
//   say(finding)               one finding as one line of at most 300 characters
//   cap(findings)              at most 20 findings
const fs = require('fs');
const path = require('path');

const MAX_FINDINGS = 20;

function say(text) {
  const line = String(text).replace(/\s+/g, ' ').trim();
  return line.length > 300 ? line.slice(0, 297) + '...' : line;
}

function cap(findings) {
  return findings.slice(0, MAX_FINDINGS).map(say);
}

function listOf(value) {
  if (value === undefined || value === null) {
    return [];
  }
  return [].concat(value).map(String);
}

// A time in seconds, the way findings print it.
function sec(t) {
  return Number(t).toFixed(2) + ' s';
}

function readFilm(ctx, name) {
  const inLang = path.join(ctx.P.ep(ctx.ep), ctx.lang, name);
  const inEpisode = path.join(ctx.P.ep(ctx.ep), name);
  const file = fs.existsSync(inLang) ? inLang : inEpisode;
  if (!fs.existsSync(file)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Is this episode (in this language) named by a per-film parameter? A parameter may be a plain list (it holds for every film)
// or an object keyed by "*", "<ep>" or "<ep>/<lang>": the lists of every key that fits are joined.
function forFilm(value, ep, lang) {
  if (value === undefined || value === null) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value !== 'object') {
    return [value];
  }
  const out = [];
  for (const key of ['*', ep, ep + '/' + lang]) {
    if (Array.isArray(value[key])) {
      out.push(...value[key]);
    }
  }
  return out;
}

async function facts(ctx) {
  if (ctx.shared.facts) {
    return ctx.shared.facts;
  }
  const page = await ctx.page();
  ctx.shared.facts = page.__facts || await page.evaluate(() => ({
    shots: window.__shots || [],
    holds: window.__holds || [],
    thinks: window.__thinks || [],
    total: window.__time.total,
    fps: window.__time.fps || 30,
  }));
  return ctx.shared.facts;
}

// The moments a film is sampled at, on the film's clock, each on a whole frame so that the page draws exactly that frame.
function moments(F, every) {
  const fps = F.fps || 30;
  const lastFrame = Math.max(0, Math.round(F.total * fps) - 1);
  const byFrame = new Map();
  const add = (t, why) => {
    const frame = Math.min(lastFrame, Math.max(0, Math.round(t * fps)));
    if (!byFrame.has(frame)) {
      byFrame.set(frame, why);
    }
  };
  const step = every > 0 ? every : 2;
  for (let k = 0; k * step < F.total; k++) {
    add(k * step, 'every');
  }
  for (const shot of F.shots) {
    const from = shot.t0f === undefined ? shot.t0 : shot.t0f;
    const to = shot.t1f === undefined ? shot.t1 : shot.t1f;
    add(Math.ceil(from * fps - 1e-6) / fps, 'start of ' + shot.id);
    add((from + to) / 2, 'middle of ' + shot.id);
  }
  return [...byFrame.keys()].sort((a, b) => a - b).map(frame => ({ t: frame / fps, why: byFrame.get(frame) }));
}

// Runs in the page. For every displayed child of the type layer: its class, its text, its opacity, the smallest font size its
// words are drawn at (with any scale transform applied) and the boxes of its words, each cut to the height of its font so that
// the empty room a font keeps above and below its letters does not count as part of the text.
function sampleTypeInPage() {
  const stage = document.getElementById('type');
  if (!stage) {
    return [];
  }
  const scaleOf = node => {
    let scale = 1;
    for (let a = node; a && a !== stage.parentElement; a = a.parentElement) {
      const tr = getComputedStyle(a).transform;
      if (tr && tr !== 'none') {
        const m = new DOMMatrix(tr);
        scale *= Math.hypot(m.c, m.d);
      }
    }
    return scale;
  };
  const innerOpacity = (node, top) => {
    let o = 1;
    for (let a = node; a && a !== top; a = a.parentElement) {
      o *= parseFloat(getComputedStyle(a).opacity);
    }
    return o;
  };
  const out = [];
  for (const el of stage.children) {
    if (el.tagName !== 'DIV') {
      continue;
    }
    const cs = getComputedStyle(el);
    const opacity = parseFloat(cs.opacity);
    if (cs.display === 'none' || cs.visibility === 'hidden' || !(opacity > 0)) {
      continue;
    }
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const rects = [];
    let font = Infinity;
    let shown = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue.trim()) {
        continue;
      }
      const parent = node.parentElement;
      const pcs = getComputedStyle(parent);
      if (pcs.display === 'none' || pcs.visibility === 'hidden') {
        continue;
      }
      const inner = innerOpacity(parent, el);
      if (!(inner > 0.02)) {
        continue;
      }
      const size = parseFloat(pcs.fontSize) * scaleOf(parent);
      font = Math.min(font, size);
      shown += node.nodeValue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (!(r.width > 0 && r.height > 0)) {
          continue;
        }
        const h = Math.min(r.height, size);
        const y = r.top + (r.height - h) / 2;
        rects.push([Math.round(r.left * 10) / 10, Math.round(y * 10) / 10, Math.round(r.right * 10) / 10, Math.round((y + h) * 10) / 10, Math.round(inner * 100) / 100]);
      }
    }
    if (!rects.length) {
      continue;
    }
    out.push({
      cls: el.className.trim().replace(/\s+/g, ' '),
      text: (el.dataset.t || shown).replace(/\s+/g, ' ').trim().slice(0, 70),
      opacity: Math.round(opacity * 1000) / 1000,
      font: Math.round(font * 10) / 10,
      rects,
    });
  }
  return out;
}

// One pass over the film. Returns { moments: [{ t, why, shot, els }], errors: [{ t, error }], messages, textUsed, missing,
// seconds }. Every moment is drawn from the page's own raster picture ({ raster: true }): the type layer is the same over a
// path-traced plate, and no plate has to be loaded.
async function typeSamples(ctx, every) {
  const step = every > 0 ? every : 2;
  const key = 'typeSamples@' + step;
  if (ctx.shared[key]) {
    return ctx.shared[key];
  }
  const page = await ctx.page();
  const F = await facts(ctx);
  const started = Date.now();
  await page.evaluate('window.__gateSample = ' + sampleTypeInPage.toString());
  const out = { moments: [], errors: [], messages: [], textUsed: [], missing: [], seconds: 0 };
  const said = (page.__errs || []).length;
  let failedInARow = 0;
  for (const m of moments(F, step)) {
    try {
      const got = await page.evaluate(async t => {
        await window.__seek(t, { raster: true });
        return { shot: window.__state ? window.__state.id : null, els: window.__gateSample() };
      }, m.t);
      out.moments.push({ t: m.t, why: m.why, shot: got.shot, els: got.els });
      failedInARow = 0;
    } catch (e) {
      out.errors.push({ t: m.t, error: String(e && e.message || e).split('\n')[0].slice(0, 200) });
      failedInARow++;
      if (failedInARow >= 5) {
        out.errors.push({ t: m.t, error: 'five moments in a row could not be drawn: the pass stopped here' });
        break;
      }
    }
  }
  out.messages = (page.__errs || []).slice(said);
  try {
    const kept = await page.evaluate(() => ({
      used: window.__textUsed ? window.__textUsed() : [],
      missing: window.__missing ? window.__missing() : [],
    }));
    out.textUsed = kept.used;
    out.missing = kept.missing;
  } catch (e) {
    out.errors.push({ t: 0, error: 'the page could not say what it used: ' + String(e && e.message || e).split('\n')[0].slice(0, 160) });
  }
  out.seconds = (Date.now() - started) / 1000;
  ctx.shared[key] = out;
  return out;
}

// What the pass could not look at, as one finding, or null when every sampled moment was drawn. A film of which no moment
// was drawn (no shots, no length, a page that stopped answering) was not judged at all.
function unseen(S) {
  if (S.errors.length) {
    const n = S.errors.length;
    return n + (n === 1 ? ' sampled moment' : ' sampled moments') + ' could not be drawn and so not judged, the first at ' + sec(S.errors[0].t) + ': ' + S.errors[0].error;
  }
  if (!S.moments.length) {
    return 'no moment of the film was drawn (the page reports no shots or no length): nothing was judged';
  }
  return null;
}

// The elements of a sample that count as text for a check: not of an ignored class, and with words that are more opaque than
// `minOpacity`. Returns each with only those words' boxes and the box around them.
function visibleText(els, minOpacity, ignore) {
  const out = [];
  for (const el of els) {
    const classes = el.cls.split(' ');
    if (classes.some(c => ignore.includes(c))) {
      continue;
    }
    const rects = el.rects.filter(r => el.opacity * r[4] > minOpacity);
    if (!rects.length) {
      continue;
    }
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const r of rects) {
      box[0] = Math.min(box[0], r[0]);
      box[1] = Math.min(box[1], r[1]);
      box[2] = Math.max(box[2], r[2]);
      box[3] = Math.max(box[3], r[3]);
    }
    out.push({ cls: el.cls, classes, text: el.text, font: el.font, rects, box });
  }
  return out;
}

// Classes of the type layer that carry no words: plates, rules, scrims, the progress line, cues.
const DECORATIVE = ['rule', 'cue', 'scrim', 'track', 'tick', 'guideplate', 'hlplate', 'chaprule', 'footer-band', 'caption-bands'];

module.exports = { MAX_FINDINGS, DECORATIVE, say, cap, sec, listOf, readFilm, forFilm, facts, moments, typeSamples, unseen, visibleText, sampleTypeInPage };
