// Shared by the lesson checks (RULES.md, rule 3): the judgements every check makes the same way, the reading of an episode's
// data, the settling of a check's params, and the writing of a check's report.
//
// These checks were ported from the gate of the course series the engine came from. Every threshold is a param; its default
// is the series' value, quoted with the series file and line it came from (paths are relative to the series' tools folder).
//
// A check module calls:
//   const p = settle(ctx, DEFAULTS)     the check's params: DEFAULTS, then what the film's theme gives (the footer band's
//                                       brightness and the type floors: checks/_look.cjs themed()), then the standard's
//                                       params, then params.by_lang[<lang>]
//   if (skipped(ctx, p)) ...            params.langs = ["es"] makes a check run for those languages only
//   const { T, SC } = film(ctx)         the episode's time.json and script.json for the language
//   return verdict(ctx, id, {...})      writes <work>/<ep>/<lang>/checks/<id>.json and .txt, returns {pass, count, detail, findings}
//
// What the checks do not trust (each of these throws, and the gate then reports that the check could not run: a tool
// error, never a pass, and not a verdict on the film: gate.cjs "errors"):
//   params     a name the check does not know, a value of another kind than its default (a text for a number), a step of 0
//              or less, a window (from, to) that holds no moment of the film
//   names      an episode or a language that is a path: a report goes to <work>/<ep>/<lang>/checks and nowhere else
//   files      a time.json, script.json, spoken list, waivers file or samples file that is not JSON (cut short by a crash),
//              or not of the shape it must have; samples that name another film or run past this film's end
// And what they do not take for an excuse: a waiver or a «none» without its reason in words waives nothing.
// A report is written whole or not at all (a temporary file, then a rename).
'use strict';
const fs = require('fs');
const path = require('path');
const { themed } = require('../_look.cjs');

// The stage every film is drawn on. The page lays its type out in these pixels whatever the size of the drawn frame.
const STAGE = { w: 1920, h: 1080 };

// Params every check understands.
const COMMON = {
  langs: null,          // null: every language; or a list of language codes the check runs for
  by_lang: {},          // { "<lang>": { param: value } } laid over the other params for that language
  waivers_file: 'gate.json',   // in the episode's folder: what is blank or dark on purpose, each with its reason (README «Waivers»)
  findings_max: 20,     // RULES.md: gate.json keeps up to 20 findings a check; the whole list is in the check's report file
};

// gatelib.cjs:125  the words that do not count when two texts are compared (the series uses this English list for every language)
const STOP_WORDS = 'the a an of to and or in on at by for is are it its this that with as be from what who which not no'.split(' ');

// gatelib.cjs:123  lower case, no accents, no apostrophes, everything else that is not a letter or a digit becomes one space
function norm(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2019']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// gatelib.cjs:124
function words(s) {
  return norm(s).split(' ').filter(Boolean);
}

// gatelib.cjs:126  the words that carry meaning: longer than two letters and no stop word, or a number
function content(s, stop = STOP_WORDS) {
  const set = stop instanceof Set ? stop : new Set(stop);
  return words(s).filter(w => (w.length > 2 && !set.has(w)) || /^\d+$/.test(w));
}

// gatelib.cjs:128  does b's text carry a's words? a is contained in b, or `share` (0.6) of a's content words are in b
function carries(b, a, o = {}) {
  const share = o.share ?? 0.6;
  const stop = o.stop ?? STOP_WORDS;
  const nb = ' ' + norm(b) + ' ';
  const na = norm(a);
  if (!na) return false;
  if (nb.includes(' ' + na + ' ')) return true;
  const A = content(a, stop);
  const B = new Set(content(b, stop));
  if (!A.length) return false;
  return A.filter(w => B.has(w)).length / A.length >= share;
}

// gatelib.cjs:120  two boxes [x0, y0, x1, y1] touch: closer than 6 px across and 4 px down (the reading pass's OVERLAP test)
function touch(a, c, mx = 6, my = 4) {
  return Math.min(a[2], c[2]) - Math.max(a[0], c[0]) > -mx && Math.min(a[3], c[3]) - Math.max(a[1], c[1]) > -my;
}

// gatelib.cjs:121  two boxes share some area
function cross(a, c) {
  return Math.min(a[2], c[2]) - Math.max(a[0], c[0]) > 0 && Math.min(a[3], c[3]) - Math.max(a[1], c[1]) > 0;
}

// gatelib.cjs:122  a box closer than `margin` (24 px) to an edge of the frame
function edge(b, margin = 24) {
  return b[0] < margin || b[1] < margin || b[2] > STAGE.w - margin || b[3] > STAGE.h - margin;
}

// gatelib.cjs:129  seconds as m:ss.s
function mm(t) {
  t = Math.round(t * 10) / 10;
  return Math.floor(t / 60) + ':' + (t % 60).toFixed(1).padStart(4, '0');
}

// gatelib.cjs:119  the same height when the whole frame is `width` px wide (400: the phone the films are watched on)
function phone(px, width = 400) {
  return +(px * width / STAGE.w).toFixed(1);
}

// The name of an episode or of a language is the name of a folder, never a path: what a check writes goes to
// <work>/<ep>/<lang>/checks, and with a name like "../episodes/e01" it would land inside the project.
function plainName(what, name) {
  if (typeof name !== 'string' || !name.trim() || name === '.' || name === '..' || /[\\/:]/.test(name)) {
    throw new Error('not the name of ' + what + ': ' + JSON.stringify(name === undefined ? null : name).slice(0, 80) + ' (a folder\'s name, not a path)');
  }
  return name;
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// What a param may be when its default is null and so does not say.
const NULLABLE = {
  to: v => typeof v === 'number' && Number.isFinite(v),
  samples: v => typeof v === 'string' && v.trim() !== '',
};

// One param against its default: the same kind of value, and a value a pass can run on. Returns null or what is wrong.
function paramFault(key, value, fallback) {
  if (key === 'langs') {
    return value === null || (Array.isArray(value) && value.every(x => typeof x === 'string')) ? null : 'must be null or a list of language codes';
  }
  if (fallback === null || fallback === undefined) {
    if (value === null || !NULLABLE[key] || NULLABLE[key](value)) return null;
    return key === 'to' ? 'must be null or a number of seconds' : 'must be null or the path of a file';
  }
  if (typeof fallback === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a number';
    if (key === 'step' && !(value > 0)) return 'must be over 0';
    if (key === 'from' && value < 0) return 'must be 0 or more';
    if (key === 'findings_max' && (!Number.isInteger(value) || value < 0)) return 'must be a whole number, 0 or more';
    return null;
  }
  if (typeof fallback === 'boolean') return typeof value === 'boolean' ? null : 'must be true or false';
  if (typeof fallback === 'string') return typeof value === 'string' ? null : 'must be a text';
  if (Array.isArray(fallback)) return Array.isArray(value) ? null : 'must be a list';
  return isObject(value) ? null : 'must be an object';
}

// The params a standard gives a check, read strictly. A name the check does not know (a typing mistake would otherwise leave
// the default in force without a word), a value of the wrong kind (a text where a number of seconds belongs makes every
// comparison false, and a check that compares nothing passes) or a step of 0 (a pass that never ends) is an error: the
// gate reports that the check could not run. A name that starts with an underscore is a comment.
function checkParams(given, known, where) {
  if (given === undefined || given === null) return {};
  if (!isObject(given)) throw new Error(where + ' must be an object of params, not ' + (Array.isArray(given) ? 'a list' : typeof given));
  const out = {};
  for (const [key, value] of Object.entries(given)) {
    if (key.startsWith('_')) continue;
    if (!Object.prototype.hasOwnProperty.call(known, key)) {
      throw new Error('unknown param «' + key + '» in ' + where + ' (known: ' + Object.keys(known).sort().join(', ') + ')');
    }
    out[key] = key === 'langs' && typeof value === 'string' ? [value] : value;
    const fault = paramFault(key, out[key], known[key]);
    if (fault) throw new Error('param «' + key + '» in ' + where + ' ' + fault + ', not ' + String(JSON.stringify(value)).slice(0, 60));
  }
  return out;
}

// The check's params: its defaults, the standard's params over them, then the language's own.
function settle(ctx, defaults) {
  plainName('an episode', ctx.ep);
  plainName('a language', ctx.lang);
  const known = { ...COMMON, ...defaults };
  const given = checkParams(ctx.params, known, 'the check\'s params');
  for (const [lang, own] of Object.entries(given.by_lang || {})) {
    checkParams(own, known, 'by_lang.' + lang);
  }
  const own = checkParams((given.by_lang || {})[ctx.lang], known, 'by_lang.' + ctx.lang);
  // the look is the film's: a threshold that is a colour or a type size of the theme is read from the theme, and the
  // standard's own params still win over it
  const p = { ...known, ...themed(ctx, known), ...given, ...own };
  if (p.to !== null && p.to !== undefined && 'from' in p && !(p.to > p.from)) {
    throw new Error('param «to» (' + p.to + ') must be over «from» (' + p.from + '): no moment of the film would be looked at');
  }
  return p;
}

// A check that the standard switched off for this language answers so, and passes.
function skipped(ctx, p) {
  return Array.isArray(p.langs) && !p.langs.includes(ctx.lang);
}

// It writes its report too, so that no report of an earlier run, when the check still ran, is left to be read as this one's.
function skip(ctx, id, p) {
  return verdict(ctx, id, { params: p, pass: true, count: 0, detail: 'not run for ' + ctx.lang + ' (params.langs: ' + p.langs.join(', ') + ')', findings: [] });
}

// A file of the episode: the language's own first, then the episode's (the same order as the gate's input hash). A param may
// name a file anywhere by its full path.
function episodeFile(ctx, name) {
  if (path.isAbsolute(name)) return fs.existsSync(name) ? name : null;
  const dir = ctx.P.ep(ctx.ep);
  for (const f of [path.join(dir, ctx.lang, name), path.join(dir, name)]) {
    if (fs.existsSync(f)) return f;
  }
  return null;
}

// A JSON file, with or without a byte order mark. A file that cannot be read as JSON (cut short by a crash, say) gets an
// error that names it.
function readJSON(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error('not JSON (' + String(e.message).split('\n')[0] + '): ' + file);
  }
}

function episodeJSON(ctx, name, fallback) {
  const f = episodeFile(ctx, name);
  if (!f) {
    if (fallback !== undefined) return fallback;
    throw new Error('no ' + name + ' for ' + ctx.ep + ' ' + ctx.lang + ' in ' + ctx.P.ep(ctx.ep));
  }
  return readJSON(f);
}

// The episode's spoken list (spoken.json): a list of entries, each an object. null when the episode has none.
function spokenList(ctx, name) {
  const file = episodeFile(ctx, name);
  if (!file) return null;
  const E = readJSON(file);
  if (!Array.isArray(E) || !E.every(isObject)) {
    throw new Error('the spoken list is not a list of entries [{ "take": ..., "show": ... }]: ' + file);
  }
  return E;
}

// The film's clock and its script. Every check that judges the voice needs both.
function film(ctx) {
  const T = episodeJSON(ctx, 'time.json');
  const SC = episodeJSON(ctx, 'script.json');
  if (!isObject(T) || !Array.isArray(T.lines) || !T.lines.length) throw new Error('time.json of ' + ctx.ep + ' ' + ctx.lang + ' has no takes');
  const takeOk = l => isObject(l) && typeof l.id === 'string' && typeof l.text === 'string' && Number.isFinite(l.start) && Number.isFinite(l.end);
  if (!T.lines.every(takeOk)) throw new Error('time.json of ' + ctx.ep + ' ' + ctx.lang + ' has a take without { id, text, start, end }');
  if (!(T.total > 0)) throw new Error('time.json of ' + ctx.ep + ' ' + ctx.lang + ' gives the film no length (total)');
  if (!isObject(SC) || !Array.isArray(SC.sections)) throw new Error('script.json of ' + ctx.ep + ' ' + ctx.lang + ' has no sections');
  return { T, SC };
}

// What the episode declares blank, dark or wordless on purpose: <episode>/<waivers_file>, {} when there is none.
function waivers(ctx, p) {
  const f = path.resolve(ctx.P.ep(ctx.ep), p.waivers_file || COMMON.waivers_file);
  if (!fs.existsSync(f)) return {};
  const W = readJSON(f);
  if (!isObject(W)) throw new Error('the waivers file is not an object of { "<kind>": ... }: ' + f);
  return W;
}

// A waiver counts only with its reason, in words.
function reason(v) {
  return typeof v === 'string' && v.trim() !== '';
}

// Where a check writes its details: <work>/<ep>/<lang>/checks/. Nowhere else: a name that would lead out of the work
// folder is refused before anything is written.
function reportDir(ctx) {
  plainName('an episode', ctx.ep);
  plainName('a language', ctx.lang);
  const d = ctx.P.out(ctx.ep, ctx.lang, 'checks');
  const rel = path.relative(path.resolve(ctx.P.work), path.resolve(d));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('a check may only write under the work folder, not in ' + d);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

// Writes a file whole or not at all: a reader never finds half a report, and a crash leaves the one before. It is written
// under another name and renamed. Windows refuses the rename while another program has the old file open (a reader, a
// second gate, a virus scanner), so it is tried again for up to about three seconds. If the file is still held then, it
// is written in place: a report must not make its check fail.
function writeWhole(file, text) {
  const tmp = file + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, text);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      Atomics.wait(pause, 0, 0, 20 + Math.floor(Math.random() * 100));
    }
  }
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(file, text);
}

// Words for a check's detail when what it judged is not the whole film as the page shows it now: a pass over a window of
// it (params from, to), or samples read from a file (params.samples). A pass of that kind must not read as a whole one.
function scope(...passes) {
  const notes = [];
  for (const D of passes) {
    if (!D) continue;
    if (D.from_file) notes.push('JUDGED FROM A SAMPLES FILE, not the page (' + path.basename(D.from_file).slice(0, 40) + ')');
    else if (D.window) notes.push('ONLY ' + D.window.from + ' to ' + D.window.to + ' s of the film\'s ' + D.window.total + ' s');
  }
  const unique = [...new Set(notes)];
  return unique.length ? '; ' + unique.join('; ') : '';
}

// The stretch of the film a pass covers: { from, to, window }. window is null when it is the whole film.
function stretch(p, T) {
  const from = +p.from || 0;
  const to = p.to === null || p.to === undefined ? T.total : Math.min(+p.to, T.total);
  if (!(+p.step > 0)) throw new Error('the step between samples must be a number over 0, not ' + JSON.stringify(p.step));
  if (!Number.isFinite(from) || !Number.isFinite(to) || !(to > from)) {
    throw new Error('no moment of the film to look at from ' + JSON.stringify(p.from) + ' to ' + JSON.stringify(p.to) + ' s (the film is ' + T.total + ' s long)');
  }
  const whole = from <= 0 && to >= T.total - 1e-6;
  return { from, to, window: whole ? null : { from: +from.toFixed(3), to: +to.toFixed(3), total: T.total } };
}

// Samples read from a file (params.samples) must be this film's: a file that names another episode or language, or that
// holds moments past the film's end, is refused.
function ownSamples(ctx, D, file, T) {
  if ((D.ep !== undefined && D.ep !== ctx.ep) || (D.lang !== undefined && D.lang !== ctx.lang)) {
    throw new Error('the samples in ' + file + ' are those of ' + D.ep + ' ' + D.lang + ', not of ' + ctx.ep + ' ' + ctx.lang);
  }
  const last = Math.max(0, ...D.samples.map(s => +s.t));
  if (!(last <= T.total + D.step)) {
    throw new Error('the samples in ' + file + ' run to ' + last + ' s, but ' + ctx.ep + ' ' + ctx.lang + ' is ' + T.total + ' s long: they are not this film\'s');
  }
}

// The result of a check, in the gate's shape. The full findings and the lines a person reads go to the report files.
function verdict(ctx, id, r) {
  const p = r.params || COMMON;
  const all = r.findings || [];
  const out = {
    pass: !!r.pass,
    count: r.count ?? all.length,
    detail: String(r.detail || ''),
    findings: all.slice(0, p.findings_max ?? COMMON.findings_max),
  };
  if (ctx.P && ctx.P.out) {
    const d = reportDir(ctx);
    const data = { id, ep: ctx.ep, lang: ctx.lang, at: new Date().toISOString(), ...out, findings: all, listed: r.listed || [], data: r.data ?? null };
    writeWhole(path.join(d, id + '.json'), JSON.stringify(data, null, 1));
    const lines = [id + ' ' + ctx.ep + ' ' + ctx.lang + ': ' + (out.pass ? 'PASS' : 'FAIL') + ', ' + out.detail, ...(r.lines || all)];
    writeWhole(path.join(d, id + '.txt'), lines.join('\n') + '\n');
  }
  return out;
}

module.exports = {
  STAGE, COMMON, STOP_WORDS, norm, words, content, carries, touch, cross, edge, mm, phone,
  plainName, isObject, checkParams, settle, skipped, skip, episodeFile, episodeJSON, readJSON, spokenList, film, waivers, reason,
  reportDir, writeWhole, scope, stretch, ownSamples, verdict,
};
