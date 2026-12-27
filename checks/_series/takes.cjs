// The judging of the probe pass (ported from the series' tools/es_checks.cjs, tools/es_page_checks.cjs and
// tools/es_waivers.cjs). The series wrote these rules for its Spanish films; here the words of a language are params, with
// the series' Spanish values as defaults. Each function is one rule, used by the check of the same purpose:
//   unresolved()     cue phrases the cue table does not give and the episode does not declare wordless     cues_resolved
//   accents()        accent words asked for a headline that are not words of it                             accent_hits
//   early()          a spoken item on screen more than a second before its word is said                     shown_early
//   think()          anything but the question and the furniture on screen during a pause to think          think_clear
//   counts()         every count the voice says has its marker on screen, and the other way round          count_covered
//   duplicates()     the same words twice on screen for a second or more                                    duplicate_text
//   worldOverlaps()  a caption or the footer over in-world words or labels                                  caption_over_world
//   takeChecks()     a take's text late, a take's text left on screen, a summary not in the voice's words   take_text, summary_words
'use strict';
const fs = require('fs');
const C = require('./common.cjs');
const { isCaption, PROBE } = require('./probe.cjs');

const { norm, words, cross } = C;
const FRAME = [0, 0, C.STAGE.w, C.STAGE.h];
const timestamp = t => t.toFixed(3) + ' s';
const includes = (text, part) => part && (' ' + norm(text) + ' ').includes(' ' + norm(part) + ' ');
const contains = (text, phrase) => phrase && (' ' + text + ' ').includes(' ' + phrase + ' ');

// The words of the language a film counts in. The defaults are the series' Spanish tables (es_checks.cjs:7-11).
const TABLES = {
  numbers: 'cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte'.split(' '),
  ones: ['un', 'una'],                  // es_checks.cjs:10  words that also mean one
  ordinal_stems: '- primer segund tercer cuart quint sext septim octav noven decim undecim duodecim'.split(' '),
  ordinal_strip: '[oa]$',               // es_checks.cjs:16  the ending an ordinal loses before it is looked up
  nouns: 'tipo pregunta parte mito paso principio nivel etapa fase riesgo derecho regla prueba leccion puerta caso forma'.split(' '),
  plurals: { leccion: 'lecciones' },    // es_checks.cjs:11  plurals that are not the noun with an s
  of_word: 'de',                        // es_checks.cjs:20  «parte 3 de 7»
  skip_text: '\\bmodulo\\b.*\\bvideo\\b',   // es_checks.cjs:31  the module and video label is not a count
};

// es_checks.cjs:10-25.  What a text counts: {key, n} an ordinal or a noun with a number, {key, total} a number of things.
function refs(text, tb = TABLES) {
  const number = w => (/^\d+$/.test(w) ? +w : tb.ones.includes(w) ? 1 : tb.numbers.indexOf(w));
  const noun = w => tb.nouns.find(n => w === n || w === n + 's' || (tb.plurals[n] && w === tb.plurals[n]));
  const strip = new RegExp(tb.ordinal_strip);
  const w = words(text);
  const out = [];
  for (let i = 0; i < w.length; i++) {
    const key = noun(w[i]);
    if (!key) continue;
    const prev = w[i - 1] || '';
    const ordinal = tb.ordinal_stems.indexOf(prev.replace(strip, ''));
    const cardinal = number(prev);
    if (ordinal > 0) {
      out.push({ key, n: ordinal });
    } else if (cardinal > 1 && w[i].endsWith('s')) {
      out.push({ key, total: cardinal });
    } else if (!w[i].endsWith('s') && number(w[i + 1]) > 0) {
      const n = number(w[i + 1]);
      const total = w[i + 2] === tb.of_word ? number(w[i + 3]) : undefined;
      out.push({ key, n, total });
    }
  }
  return out;
}

// es_checks.cjs:27-70
// p.window = [a, b] (film seconds, gate.cjs --window): only the markers and references whose moment falls inside it are
// judged. A take is inside when it overlaps the window, a sample when its time does, and a marker of the script when a take
// inside says it (the script has no times of its own). Everything else is read for context and never reported.
function counts(T, samples, script, p = {}) {
  const win = Array.isArray(p.window) && p.window.length === 2 ? p.window : null;
  const inWin = (a, b) => !win || (b > win[0] && a < win[1]);
  if (win) samples = samples.filter(s => s.t >= win[0] && s.t <= win[1]);
  const tb = { ...TABLES, ...(p.tables || {}) };
  const opacity = p.text_opacity ?? 0.5;                    // es_checks.cjs:30
  const skipKinds = p.skip_kinds || ['guide', 'mark'];      // es_checks.cjs:30
  const skip = new RegExp(tb.skip_text);
  const bad = new Set();
  const checkedAll = [];
  const totals = new Map();
  // p.lead_numbers {section: noun}: in that section a take that opens with a bare number and a colon («Uno: ...», «Dos: ...»)
  // counts that noun, so its marker («PASO 1 DE 5») is matched. Off unless the standard names the section.
  const lead = l => {
    const noun = (p.lead_numbers || {})[l.part], m = noun && /^\s*([^\s:]+)\s*:/.exec(l.text), w = m && norm(m[1]);
    const n = !m ? -1 : /^\d+$/.test(w) ? +w : tb.ones.includes(w) ? 1 : tb.numbers.indexOf(w);
    return n > 0 ? [{ key: norm(noun), n, lead: true }] : [];
  };
  const lines = T.lines.map(l => ({ ...l, refs: [...refs(l.text, tb), ...lead(l)] }));
  const live = lines.filter(l => inWin(l.start, l.end));
  const said = r => live.some(l => l.refs.some(a => a.key === r.key && (r.n ? a.n === r.n : a.total === r.total)));
  const all = samples
    .flatMap(s => s.items
      .filter(i => i.op >= opacity && i.shown && !skipKinds.includes(i.kind) && !skip.test(norm(i.text)))
      .map(i => i.shown === true || i.kind !== 'headline' ? i.text : i.shown)
      .map(text => ({ t: s.t, text, refs: refs(text, tb) })))
    .filter(x => x.refs.length);
  const markers = new Set();
  const expectedCounts = new Set();
  let mineMarkers = 0;
  for (const x of all) {
    for (const r of x.refs) {
      if (r.n && r.total !== undefined) {
        markers.add(r.key);
        if (r.n > r.total || r.total < 1) bad.add('invalid marker ' + x.text);
      }
    }
  }
  for (const text of script.sections.flatMap(s => s.texto || [])) {
    if (!text || skip.test(norm(text))) continue;
    for (const r of refs(text, tb)) {
      const mine = !win || said(r);
      if (r.total && !r.n && mine) expectedCounts.add(r.key + ' ' + r.total);
      if (!r.n || r.total === undefined) continue;
      markers.add(r.key);
      if (mine) mineMarkers++;
      if (mine && !all.some(x => x.refs.some(a => a.key === r.key && a.n === r.n && a.total === r.total))) bad.add('missing ' + text);
    }
  }
  for (const l of lines) {
    const visible = all.filter(x => x.t >= l.start && x.t <= l.end).flatMap(x => x.refs);
    for (const r of l.refs) {
      const same = visible.filter(v => v.key === r.key && !!v.n === !!r.n);
      if (r.total && !r.n) totals.set(r.key, r.total);
      const total = r.total || totals.get(r.key);
      const need = r.n && (r.lead || markers.has(r.key) || r.total !== undefined);
      if (!same.length && !need && !(r.total && expectedCounts.has(r.key + ' ' + r.total))) continue;
      const ok = same.some(v => v.n === r.n && (!need || v.total !== undefined) && (v.total === undefined || (total !== undefined && v.total === total)));
      checkedAll.push({ take: l.id, ...r, expected: total, ok, inside: inWin(l.start, l.end) });
      if (!ok && inWin(l.start, l.end)) bad.add(l.id + ' missing or wrong ' + r.key + ' ' + (r.n || '') + ' ' + tb.of_word + ' ' + (total || '?'));
    }
  }
  for (const x of all) {
    for (const r of x.refs) {
      if (!r.n || r.total === undefined) continue;
      const own = lines.find(l => x.t >= l.start && x.t <= l.end && l.refs.some(a => a.key === r.key && a.n));
      if (own && !checkedAll.some(c => c.take === own.id && c.key === r.key && c.n === r.n && c.expected === r.total)) bad.add(own.id + ' wrong marker ' + x.text);
      if (!checkedAll.some(c => c.key === r.key && c.n === r.n && c.expected === r.total && c.ok)) bad.add('unmatched marker ' + x.text);
    }
  }
  const checked = checkedAll.filter(c => c.inside).map(({ inside, lead, ...c }) => c);
  if ((all.length || (win ? mineMarkers : markers.size) || expectedCounts.size) && !checked.length) bad.add('no count coverage');
  return { bad: [...bad], checked };
}

// es_checks.cjs:71-99.  When the voice says the words of a spoken entry: its `word`, its show string, its item, the number of
// a numbered row, an authored cue of the take, or the first long word the show strings share with the take.
function wordTime(l, e, cues = {}, tb = TABLES) {
  const tokens = l.words.flatMap(w => words(w.w).map(word => ({ word, t: w.s })));
  function match(phrase) {
    const want = words(phrase);
    if (!want.length) return undefined;
    let nth = e.nth || 0;
    for (let i = 0; i < tokens.length; i++) {
      if (want.every((w, j) => tokens[i + j]?.word === w) && nth-- === 0) return tokens[i].t;
    }
    return undefined;
  }
  const shows = [].concat(e.show);
  // a numbered row can be cued by its number said several words before its name
  const numbers = shows.flatMap(s => {
    const m = /^\s*(\d+)\s*·/.exec(s);
    return m ? [m[1], tb.numbers[+m[1]]] : [];
  });
  for (const phrase of [e.word, ...shows, e.item, ...numbers].filter(Boolean)) {
    const t = match(phrase);
    if (t !== undefined) return t;
  }
  // for a paraphrase, prefer its authored phrase cue to a stray shared word
  const item = norm(e.item || '') + ' ';
  const keys = Object.keys(cues).filter(k => words(k).length >= 2 && item.startsWith(norm(k) + ' '));
  for (const k of keys.sort((a, b) => b.length - a.length)) {
    if (typeof cues[k] !== 'string') continue;
    const t = match(cues[k]);
    if (t !== undefined) return t;
  }
  const targets = new Set(words(shows.join(' ')).filter(w => w.length >= 4));
  return tokens.find(w => targets.has(w.word))?.t ?? l.start;
}

// es_checks.cjs:100  what is always allowed on screen
function furniture(i, p = {}) {
  return i.think || (p.furniture_kinds || ['mark', 'chapter', 'chapcard', 'guide']).includes(i.kind);
}

// es_checks.cjs:101-123
function early(T, spoken, data, cues, p = {}) {
  const lead = p.lead ?? 1;     // es_checks.cjs:116  seconds a text may show before its word
  const tail = p.tail ?? 0.6;   // es_checks.cjs:110
  const tb = { ...TABLES, ...(p.tables || {}) };
  const bad = [];
  for (const e of spoken.filter(x => x.show)) {
    const l = T.lines.find(x => x.id === e.take);
    if (!l) throw new Error('unknown spoken take ' + e.take);
    const at = wordTime(l, e, cues[l.id], tb);
    const alternatives = [].concat(e.show);
    const starts = new Map();
    // follow a visible entry back across the take's start; do not join two separate appearances of identical words
    let done = false;
    for (const s of data.samples) {
      if (done || s.t > l.end + tail) break;
      for (const i of e.world ? s.items.concat(s.world || []) : s.items) {
        if (furniture(i, p) || !alternatives.some(a => includes(i.shown, a))) continue;
        const last = starts.get(i.id);
        const first = last && s.t - last.t <= data.step * 1.5 ? last.first : s.t;
        starts.set(i.id, { first, t: s.t });
        if (s.t >= l.start && first < at - lead - 1e-6) {
          bad.push([e.take, i.text, 'visible', first, 'word', at].join(' '));
          done = true;
          break;
        }
      }
    }
  }
  return bad;
}

// es_checks.cjs:124-150.  labels: the samples of the labels pass, used only for a probe that carries no in-world words.
function duplicates(data, labels, p = {}) {
  const opacity = p.text_opacity ?? 0.5;
  const dur = p.min_dur ?? 1;                // es_checks.cjs:143
  const notes = new Set();
  let prev = new Map();
  for (const s of data.samples) {
    const now = new Map();
    const seen = new Set();
    const lb = labels ? labels.samples[Math.round(s.t / labels.step)] : null;
    const world = new Set((s.world || []).map(i => norm(i.shown)));
    if (!s.world && lb && Math.abs(lb.t - s.t) <= labels.step * 0.55) {
      for (const b of lb.labels) {
        if (b.kind !== 'text' || b.seen < (p.seen ?? PROBE.seen) || !(b.lum?.top >= (p.lit ?? PROBE.lit))) continue;
        const runs = b.runs.filter(r => r.em >= (p.floor_world ?? PROBE.floor_world) && r.coc <= Math.max(p.coc_px ?? PROBE.coc_px, (p.coc_share ?? PROBE.coc_share) * r.em));
        for (const r of runs) world.add(norm(r.s));
        if (runs.length === b.runs.length) world.add(norm(runs.map(r => r.s).join(' ')));
      }
    }
    for (const i of s.items) {
      const n = norm(i.shown);
      if (!n || i.op < opacity) continue;
      for (const source of [seen.has(n) && 'page', world.has(n) && 'world'].filter(Boolean)) {
        const key = source + ' ' + n;
        const first = prev.get(key) ?? s.t;
        now.set(key, first);
        if (s.t - first + data.step >= dur - 1e-6) notes.add(first + ' ' + key);
      }
      seen.add(n);
    }
    prev = now;
  }
  return [...notes];
}

// The words that make a pause's question and its cases. The defaults are the series' Spanish ones (es_checks.cjs:151-174).
const THINK = {
  question_pattern: '^¿[^?]+\\?$',      // es_checks.cjs:151  a page text that is a whole question
  question_open: '¿',                   // es_checks.cjs:160  what opens the question in the narration
  spell: [['%', ' por ciento ']],       // es_checks.cjs:161  how the voice says what the screen abbreviates
  spell_after: [['\\b(\\d+) s\\b', '$1 segundos']],
  plural_strip: '[oa]s$',               // es_checks.cjs:167  a pin in the plural matches a case in the singular
  think_min: 7.99,                      // es_checks.cjs:182  an untyped silence this long is a pause to think
  question_gap: 8,                      // es_checks.cjs:184  a question followed by this much silence is one too
  question_lead: 0.2,                   // es_checks.cjs:185
};

function isQuestion(i, p) {
  return new RegExp(p.question_pattern).test(i.text.trim());
}

// es_checks.cjs:152-174.  During a question about several cases the pins can repeat details of the cases. Only pins already
// shown with the question, each grounded in its own case of the prompt, are kept. A new pin, an answer label or a key line
// remains subject to the pause rule.
function promptPins(T, samples, start, p) {
  const before = samples.findLast(s => s.t < start);
  const last = T.lines.findLast(l => l.end <= start);
  const pins = new Map();
  if (!last?.part || !before?.items.some(i => i.shown && isQuestion(i, p) && includes(last.text, i.text))) return pins;
  const prompt = T.lines.filter(l => l.part === last.part && l.end <= start).map(l => l.text).join(' ').split(p.question_open)[0];
  const canonical = s => {
    for (const [a, b] of p.spell) s = s.replaceAll(a, b);
    s = norm(s);
    for (const [a, b] of p.spell_after) s = s.replace(new RegExp(a, 'g'), b);
    return s;
  };
  const cases = prompt.split(/[.!?]/).map(canonical);
  const used = new Set();
  const strip = new RegExp(p.plural_strip);
  for (const i of before.items) {
    if (i.kind !== 'pin' || !i.shown) continue;
    const label = canonical(i.shown);
    const idx = cases.findIndex(c => includes(c, label) || (strip.test(label) && includes(c, label.slice(0, -1))));
    if (idx < 0 || used.has(idx)) continue;
    used.add(idx);
    pins.set(i.id, i.shown);
  }
  if (pins.size < 2) pins.clear();
  return pins;
}

// es_checks.cjs:180-198.  The pauses: the page's own, the long untyped silences of time.json, and a question followed by a
// long gap. Everything on screen in a pause but furniture, the question itself and the grounded pins is a finding.
function think(T, data, params = {}) {
  const p = { ...THINK, ...params };
  const pauses = [
    ...(data.thinks || []),
    ...(T.pauses || []).filter(q => q.think || q.kind === 'think' || q.dur >= p.think_min).map(q => [q.at, q.at + q.dur]),
  ];
  for (const [i, l] of T.lines.entries()) {
    if (T.lines[i + 1]?.start - l.end >= p.question_gap && /\?\s*$/.test(l.text) && !pauses.some(([a]) => Math.abs(a - l.end) < 1)) {
      pauses.push([l.end + p.question_lead, l.end + p.question_gap + p.question_lead]);
    }
  }
  const found = new Set();
  for (const [a, b] of pauses) {
    const pins = promptPins(T, data.samples, a, p);
    for (const s of data.samples) {
      if (!(s.t >= a && s.t < b)) continue;
      for (const [id, label] of pins) if (!s.items.some(i => i.id === id && i.shown === label)) pins.delete(id);
      for (const i of s.items) {
        if (!i.shown || furniture(i, p) || isQuestion(i, p)) continue;
        if (i.kind === 'pin' && pins.get(i.id) === i.shown) continue;
        found.add(a + ' ' + i.text);
      }
    }
  }
  return { bad: [...found], pauses };
}

// es_checks.cjs:176-179
function unresolved(data, W = {}) {
  const ok = W.nonverbal || {};
  return (data.missing || []).filter(c => typeof ok[c] !== 'string' || !ok[c].trim());
}

function accents(data) {
  const clean = w => norm(w).replaceAll(' ', '');
  return (data.accents || []).flatMap(a => a.tokens
    .filter(t => !clean(t) || !a.hits.some(w => clean(w) === clean(t)))
    .map(t => t + ' in ' + a.text));
}

// es_page_checks.cjs:7-8
function visibleCaptions(s, floor, p) {
  return s.items.filter(i => isCaption(i, p) && i.op >= floor && i.shown && i.parts.some(q => q.type === 'text' && cross(q.b, FRAME)));
}

// es_page_checks.cjs:10-40.  The footer band cutting in-world words, and a caption's or the footer's letters or backing
// across an in-world label, merged into stretches.
function worldOverlaps(samples, p = PROBE) {
  const runs = [];
  let active = new Map();
  for (const { t, shot, items, footerTop, worldBoxes = [] } of samples) {
    const current = new Map();
    const page = items.filter(i => i.footer || isCaption(i, p));
    const record = (key, text) => {
      if (current.has(key)) return;
      const r = active.get(key) || { from: t, to: t, shot, text };
      if (!active.has(key)) runs.push(r);
      r.to = t;
      current.set(key, r);
    };
    for (const label of worldBoxes) {
      const { b, text, id } = label;
      const visible = [Math.max(b[0], 0), Math.max(b[1], 0), Math.min(b[2], C.STAGE.w), Math.min(b[3], footerTop ?? C.STAGE.h)];
      if (!cross(visible, FRAME)) continue;
      if (label.kind === 'text' && b[1] < footerTop && b[3] > footerTop) {
        record(JSON.stringify([shot, id, text, 'edge']), `footer band cuts «${text}» (${id})`);
      }
      for (const item of page) {
        const part = item.parts.find(q => q.type === 'text' && cross(q.b, visible)) ?? item.parts.find(q => q.type === 'backing' && cross(q.b, visible));
        if (!part) continue;
        const role = item.footer ? 'footer' : 'caption';
        record(JSON.stringify([shot, id, text, item.id, part.type]), `${role} ${part.type} «${item.text}» crosses «${text}» (${id})`);
      }
    }
    active = current;
  }
  return runs.map(r => `${timestamp(r.from)} to ${timestamp(r.to)} ${r.shot} ${r.text}`);
}

// The words of a summary. The defaults are the series' Spanish ones (es_page_checks.cjs:45, 55, 68).
const SUMMARY = {
  lead_in: 'en resumen',                // es_page_checks.cjs:45  what the voice says before a summary and the screen leaves out
  joiners: ['y', 'e'],                  // es_page_checks.cjs:55  a joining word the screen may leave out between two phrases
  section_titles: '\\b(summary|recap|resumen)\\b',   // es_page_checks.cjs:68  the sections whose takes are summaries
  header_max: 8,                        // es_waivers.cjs:30      a header of this many words before a colon may be absent
};

// es_page_checks.cjs:44-63.  Do the captions on screen during the take, read one after another, give the voice's words?
function summaryCoverage(line, during, p) {
  const lead = new RegExp('^' + p.lead_in + '(?: |$)');
  const voice = words(line.text).join(' ').replace(lead, '').split(' ').filter(Boolean);
  let covered = 0;
  const shown = new Set();
  for (const s of during) {
    const captions = [...new Set(s.captions.map(i => norm(i.shown)))].filter(Boolean).map(t => t.split(' '));
    for (const phrase of captions) shown.add(phrase.join(' '));
    // more than one caption can be visible on the same frame
    let before;
    do {
      before = covered;
      const next = covered + Number(p.joiners.includes(voice[covered]));
      for (const phrase of captions) {
        for (let i = 0; i <= next && i + phrase.length <= voice.length; i++) {
          if (i + phrase.length > covered && phrase.every((w, j) => voice[i + j] === w)) covered = i + phrase.length;
        }
      }
    } while (covered > before && covered < voice.length);
    if (covered === voice.length) break;
  }
  return { ok: covered === voice.length, missing: voice.slice(covered).join(' '), shown: [...shown] };
}

// es_page_checks.cjs:65-105
function takeChecks(T, script, spoken, data, params = {}) {
  const p = { ...PROBE, ...SUMMARY, ...params };
  const inBy = p.in_by ?? 1;            // es_page_checks.cjs:86  seconds after a take's start by which its text shows
  const floorIn = p.in_opacity ?? 0.5;  // es_page_checks.cjs:67
  const floorOut = p.out_opacity ?? 0.1;   // es_page_checks.cjs:91
  const samples = [...data.samples, ...(data.boundaries || [])]
    .sort((a, b) => a.t - b.t)
    .map(s => ({ ...s, captions: visibleCaptions(s, floorIn, p) }));
  const titles = new RegExp(p.section_titles);
  const sections = new Set(script.sections.filter(s => titles.test(norm(s.title))).map(s => 's' + String(s.n).padStart(2, '0')));
  const entries = new Map();
  for (const e of spoken) {
    if (!e.show) continue;
    if (!entries.has(e.take)) entries.set(e.take, []);
    entries.get(e.take).push(...[].concat(e.show).map(norm));
  }
  const TAKE_IN = [];
  const TAKE_OUT = [];
  const SUMMARY_WORDS = [];
  for (const l of T.lines) {
    const during = samples.filter(s => s.t >= l.start - 1e-6 && s.t < l.end - 1e-6);
    const voice = norm(l.text);
    const expected = entries.get(l.id) || [];
    const matches = i => {
      const shown = norm(i.shown);
      return contains(shown, voice) || (words(shown).length >= 3 && contains(voice, shown)) || expected.some(phrase => contains(shown, phrase));
    };
    const first = during.find(s => s.captions.some(matches));
    if (!first || first.t > l.start + inBy + 1e-6) {
      const when = first ? `first at ${timestamp(first.t)} (${first.shot})` : 'no matching page text during take';
      TAKE_IN.push(`${timestamp(l.start)} ${l.id} ${when}`);
    }
    const before = samples.findLast(s => s.t < l.start - 1e-6);
    const inherited = new Set(before ? visibleCaptions(before, floorOut, p).map(i => i.id) : []);
    const owned = new Set(during.flatMap(s => visibleCaptions(s, floorOut, p).filter(i => matches(i) || !inherited.has(i.id)).map(i => i.id)));
    const atEnd = samples.find(s => s.t >= l.end - 1e-6);
    const lingering = atEnd && visibleCaptions(atEnd, floorOut, p).filter(i => owned.has(i.id));
    if (lingering?.length) {
      TAKE_OUT.push(`${timestamp(l.end)} ${l.id} still visible at ${timestamp(atEnd.t)} (${atEnd.shot}) ` + lingering.map(i => `«${i.shown}»`).join(' | '));
    }
    if (!l.recap && !sections.has(l.part)) continue;
    const summary = summaryCoverage(l, during, p);
    if (!summary.ok) {
      SUMMARY_WORDS.push(`${timestamp(l.start)} to ${timestamp(l.end)} ${l.id} voice «${l.text}» | missing from «${summary.missing}» | screen ${summary.shown.map(s => `«${s}»`).join(' | ') || '(empty)'}`);
    }
  }
  return { TAKE_IN, TAKE_OUT, SUMMARY_WORDS };
}

// es_waivers.cjs:10-19
function coveredFrom(voice, phrases, from, p) {
  let n = from;
  let before;
  do {
    before = n;
    const next = n + Number(p.joiners.includes(voice[n]));
    for (const ph of phrases) {
      for (let i = 0; i <= next && i + ph.length <= voice.length; i++) {
        if (i + ph.length > n && ph.every((w, j) => voice[i + j] === w)) n = i + ph.length;
      }
    }
  } while (n > before && n < voice.length);
  return n === voice.length;
}

// es_waivers.cjs:21-31.  A summary line where only a short header before a colon is absent from the screen does not block.
function onlyHeaderMissing(entry, p) {
  const voice = / voice «(.*?)» \| missing from «/.exec(entry)?.[1];
  const screen = entry.split(' | screen ')[1];
  if (!voice || !screen) return false;
  const lead = new RegExp('^\\s*' + p.lead_in + '\\b[\\s:.,]*', 'i');
  const phrases = [...screen.matchAll(/«(.*?)»/g)].map(m => words(m[1].replace(lead, ''))).filter(x => x.length);
  const text = voice.replace(lead, '');
  if (coveredFrom(words(text), phrases, 0, p)) return true;
  const header = /^([^.:?!]*):\s*(.+)$/.exec(text);
  const skip = header ? words(header[1]).length : 0;
  return skip > 0 && skip <= p.header_max && coveredFrom(words(text), phrases, skip, p);
}

// es_waivers.cjs:33-41.  <take id> <reason>, one a line; an optional leading rule name; # starts a comment.
function takeWaivers(file) {
  const out = new Map();
  if (!file || !fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = /^\s*(?:SUMMARY_WORDS\s+)?(s\d+[a-z]*)\b[\s:|-]*(\S.*)$/.exec(line);
    if (m) out.set(m[1], m[2].trim());
  }
  return out;
}

// es_waivers.cjs:44-57.  Which summary findings block: all but the waived takes and the header-only ones.
function summaryGate(entries, given, params = {}) {
  const p = { ...SUMMARY, ...params };
  const blocking = [];
  const lines = entries.map(e => {
    const take = / (s\d+[a-z]*) voice «/.exec(e)?.[1];
    if (given.has(take)) return e + ' [waived: ' + given.get(take) + ']';
    if (onlyHeaderMissing(e, p)) return e + ' [not blocking: header only]';
    blocking.push(e);
    return e + ' [BLOCKS: show the voice\'s words, or waive the take with its reason]';
  });
  return { blocking, lines };
}

module.exports = {
  TABLES, THINK, SUMMARY, refs, counts, wordTime, early, duplicates, think, unresolved, accents,
  visibleCaptions, worldOverlaps, summaryCoverage, takeChecks, onlyHeaderMissing, takeWaivers, summaryGate,
};
