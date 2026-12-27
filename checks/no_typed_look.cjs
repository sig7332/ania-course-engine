// Check: the film's look comes from its theme, not from what is typed into its own code (RULES.md, rule 3).
//
// A film gets every colour, font and type size from its theme (themes/, tools/lib.cjs P.theme(ep), page/theme.js: THEME,
// accentLinear(), the CSS variables). A film that puts a style sheet of its own into the page, writes CSS with !important
// or types a colour keeps that look whatever the theme says: a change of theme leaves it behind, and the fingerprint and
// the type checks, which read the theme, do not see it. This check reads the film's sources and fails on:
//   style sheet   a style sheet put into the page: document.createElement('style') (createElementNS too), a <style> tag in
//                 a text, a constructed sheet (new CSSStyleSheet, adoptedStyleSheets, insertRule), a linked one
//                 (rel="stylesheet" in a text, or the text 'stylesheet' given in code: link.rel = 'stylesheet',
//                 setAttribute('rel', 'stylesheet')), an imported .css file
//   !important    CSS with !important (in a text, or as the third argument of style.setProperty): it wins over the theme
//   colour        a colour typed as a hex (#rgb, #rrggbb, with or without alpha, in a text; 0xrrggbb in code) or as an rgb
//                 triple (rgb(), rgba(), hsl(), hsla() with numbers in a text; Color(r, g, b), setRGB(r, g, b),
//                 setHSL(h, s, l) with three numbers in code), or as a name given to three.js (Color('red'),
//                 setStyle('red'), setColorName('red')). A finding names the theme's key when the colour is one of
//                 the palette's (the accent, say), so the fix is an import and not a search.
// The sources are episode.js and every file it imports by a relative path, directly or through another: the project's
// own files, and a file it keeps outside its root too (a look typed there is still typed). Not the engine's own files
// ('@engine/...', or a relative path into the engine) and not a library (node_modules). Comments are not read. A '#' in a selector ('#type', the argument
// of querySelector) or after an address is not a colour.
// What it cannot tell: a number sign before three, four, six or eight letters and figures that could be a hex ("Sala
// #204", the selector '#fade' kept in a variable) reads as a colour: excuse it with params.except. And a colour named in
// CSS (style.color = 'red') is not seen: only hex, rgb(), hsl() and what is given to three.js are.
//
// Only for a project without "legacy" in its project.json: a legacy project's films (the delivered course) were approved
// with the look typed in their own code, and are not judged (the check passes and says so).
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --only=no_typed_look --project=<project.json>
//
// Params (standard.json, checks.no_typed_look.params)
//   except    []    what is excused, each a text: a source file (its path from the project's root with forward slashes,
//                   "episodes/e01_demo/props.js", or its name alone), a typed value as the finding prints it ("#0b0b0b",
//                   "0x202020", "rgb(12, 12, 12)", "!important", "style sheet"), or "<file>: <value>" for that value in
//                   that file only. A plain list holds for every film; an object gives lists by film:
//                   { "*": [...], "<ep>": [...], "<ep>/<lang>": [...] }. Say why in the standard's own notes.
//   neutral   ["0xffffff", "0x000000"]   values typed in code that are no look at all: white and black as three.js takes
//                   them for "no tint" and "no light" (the theme tints a white light and a material by its own entry).
//                   Color(1, 1, 1), Color('white'), Color(0, 0, 0) and Color('black') count as the same two.
'use strict';
const fs = require('fs');
const path = require('path');
const { cap, say, listOf, forFilm } = require('./_generic.cjs');
const { look, hexOf } = require('./_look.cjs');

const DEFAULTS = { except: [], neutral: ['0xffffff', '0x000000'] };
const ENGINE = path.resolve(__dirname, '..');
// The engine's own code, which a film may import and which is not the film's: its look is the theme's by construction.
const ENGINE_CODE = ['page', 'world', 'tools', 'checks', 'cycles', 'farm', 'lab', 'agents', 'themes'];
const SOURCE = /\.(js|mjs|cjs|jsx|ts|css)$/i;

// For every character of a JavaScript source: 0 code, 1 inside a text (a string or a template), 2 inside a comment,
// 3 inside a regular expression. A template's ${ ... } is code again. A regular expression is told from a division by
// what stands before its first slash (an operator, an opening bracket, a keyword such as return: not a name, a number or
// a closing bracket) and must close on its own line. Without that a quote, a backtick or two slashes inside one
// (/`/g, /https?:\/\//) would open a text or a comment that swallows the code after it, and what is typed there.
const BEFORE_REGEX = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const WORD_BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'in', 'of', 'void', 'delete', 'throw', 'new', 'else', 'do', 'instanceof', 'yield', 'await']);
function regions(src) {
  const kind = new Uint8Array(src.length);
  const stack = [];           // open templates: the brace depth at which each ${ was opened
  let depth = 0;
  let i = 0;
  let last = -1;              // the last character of code that is not white space, before i
  const n = src.length;
  // Where the regular expression that starts at `at` ends (the index past its closing slash), or -1 when what starts
  // there is a division.
  const regexEnd = at => {
    if (last >= 0) {
      const p = src[last];
      if (/[A-Za-z0-9_$]/.test(p)) {
        let a = last;
        while (a > 0 && /[A-Za-z0-9_$]/.test(src[a - 1])) {
          a--;
        }
        if (!WORD_BEFORE_REGEX.has(src.slice(a, last + 1))) {
          return -1;
        }
      } else if (!BEFORE_REGEX.has(p) || ((p === '+' || p === '-') && src[last - 1] === p)) {
        return -1;          // after a closing bracket, a text, or x++ and x--: a division
      }
    }
    let inClass = false;
    for (let j = at + 1; j < n && src[j] !== '\n'; j++) {
      const c = src[j];
      if (c === '\\') {
        j++;
      } else if (c === '[') {
        inClass = true;
      } else if (c === ']') {
        inClass = false;
      } else if (c === '/' && !inClass) {
        return j + 1;
      }
    }
    return -1;
  };
  const template = () => {
    // i is just past the opening backtick, or past the } that closed a ${
    while (i < n) {
      const c = src[i];
      if (c === '\\') {
        kind[i] = 1;
        if (i + 1 < n) {
          kind[i + 1] = 1;
        }
        i += 2;
        continue;
      }
      if (c === '`') {
        i++;
        return;
      }
      if (c === '$' && src[i + 1] === '{') {
        stack.push(depth);
        depth++;
        i += 2;
        return;
      }
      kind[i] = 1;
      i++;
    }
  };
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') {
        kind[i++] = 2;
      }
      continue;
    }
    if (c === '/' && d === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? n : end + 2;
      while (i < stop) {
        kind[i++] = 2;
      }
      continue;
    }
    if (c === '/') {
      const end = regexEnd(i);
      if (end > 0) {
        while (i < end) {
          kind[i++] = 3;
        }
        last = i - 1;
        continue;
      }
    }
    if (c === '"' || c === '\'') {
      last = i;
      i++;
      while (i < n && src[i] !== c && src[i] !== '\n') {
        if (src[i] === '\\' && i + 1 < n) {
          kind[i++] = 1;
        }
        kind[i++] = 1;
      }
      i++;
      continue;
    }
    if (c === '`') {
      last = i;
      i++;
      template();
      continue;
    }
    if (c === '{') {
      depth++;
    } else if (c === '}') {
      depth--;
      if (stack.length && stack[stack.length - 1] === depth) {
        stack.pop();
        last = i;
        i++;
        template();
        continue;
      }
    }
    if (!/\s/.test(c)) {
      last = i;
    }
    i++;
  }
  return kind;
}

// A style sheet file: all of it is text, less its comments.
function cssRegions(src) {
  const kind = new Uint8Array(src.length).fill(1);
  for (let i = src.indexOf('/*'); i >= 0; i = src.indexOf('/*', i)) {
    const end = src.indexOf('*/', i + 2);
    const stop = end < 0 ? src.length : end + 2;
    kind.fill(2, i, stop);
    i = stop;
  }
  return kind;
}

// The files a film's page is made of that belong to the project: episode.js and what it imports, followed by hand.
// Returns { files: [absolute paths], sheets: [{ file, line, kind, value, how }] } (sheets: imports of a .css file).
function sources(P, ep) {
  const root = path.resolve(P.root);
  const inProject = file => {
    const rel = path.relative(root, file);
    const relEp = path.relative(path.resolve(P.episodes), file);
    const inside = r => r && !r.startsWith('..') && !path.isAbsolute(r);
    const engines = ENGINE_CODE.some(dir => inside(path.relative(path.join(ENGINE, dir), file)));
    if (/(^|[\\/])node_modules([\\/]|$)/.test(file)) {
      return false;
    }
    // the project's own files (a project may lie inside the engine: its template does), and any file that is not the
    // engine's: a film that keeps its colours in a file outside its root still typed them
    return inside(rel) || inside(relEp) || !engines;
  };
  const resolve = (from, spec) => {
    const base = path.resolve(path.dirname(from), spec);
    for (const tail of ['', '.js', '.mjs', '.cjs', '.ts', path.sep + 'index.js']) {
      const file = base + tail;
      try {
        if (fs.statSync(file).isFile()) {
          return file;
        }
      } catch (e) {
        // not this one
      }
    }
    return null;
  };
  const files = [];
  const sheets = [];
  const queue = [path.join(P.ep(ep), 'episode.js')];
  const seen = new Set();
  while (queue.length) {
    const file = queue.shift();
    const key = process.platform === 'win32' ? file.toLowerCase() : file;
    if (seen.has(key) || !fs.existsSync(file)) {
      continue;
    }
    seen.add(key);
    files.push(file);
    if (/\.css$/i.test(file)) {
      continue;
    }
    const src = fs.readFileSync(file, 'utf8');
    const kind = regions(src);
    const re = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])(\.{1,2}\/[^'"\n]+)\1/g;
    for (let m = re.exec(src); m; m = re.exec(src)) {
      if (kind[m.index] !== 0) {
        continue;         // an import written in a comment or inside a text
      }
      const found = resolve(file, m[2]);
      if (!found || !inProject(found) || !SOURCE.test(found)) {
        continue;
      }
      if (/\.css$/i.test(found)) {
        sheets.push({ file, line: src.slice(0, m.index).split('\n').length, kind: 'style sheet', value: 'style sheet', how: 'the style sheet ' + m[2] + ' is imported' });
      }
      queue.push(found);
    }
  }
  return { files, sheets };
}

const lineAt = (src, index) => src.slice(0, index).split('\n').length;

// The start of the text (string or template part) that holds position i, and the code just before its quote.
function textStart(src, kind, i) {
  let a = i;
  while (a > 0 && kind[a - 1] === 1) {
    a--;
  }
  return a;
}

// What one source types of the look: [{ line, kind: 'style sheet' | '!important' | 'colour', value, how }].
function typed(src, isCss, neutral) {
  const kind = isCss ? cssRegions(src) : regions(src);
  const out = [];
  const add = (index, what, value, how) => out.push({ line: lineAt(src, index), kind: what, value, how });
  const each = (re, where, fn) => {
    for (let m = re.exec(src); m; m = re.exec(src)) {
      if (kind[m.index] === where || (where === 'any' && kind[m.index] !== 2)) {
        fn(m);
      }
    }
  };
  const neutralHex = neutral.map(v => hexOf(v)).filter(Boolean);

  if (!isCss) {
    // ---- a style sheet put into the page
    each(/createElement(?:NS)?\s*\(\s*(?:[^,()\n]*,\s*)?(['"`])style\1\s*[,)]/g, 0, m => add(m.index, 'style sheet', 'style sheet', 'a style element is made (' + m[0].replace(/\s+/g, '').replace(/,$/, ')') + ')'));
    each(/<style\b/gi, 1, m => add(m.index, 'style sheet', 'style sheet', 'a <style> tag is written into the page'));
    each(/\bnew\s+CSSStyleSheet\b|\badoptedStyleSheets\b|\.insertRule\s*\(/g, 0, m => add(m.index, 'style sheet', 'style sheet', 'a style sheet is built in code (' + m[0].replace(/\s+/g, ' ').replace(/\($/, '').trim() + ')'));
    each(/\brel\s*=\s*\\?['"]?stylesheet\b/gi, 1, m => add(m.index, 'style sheet', 'style sheet', 'a style sheet is linked (rel="stylesheet")'));
    // the same in code: the text 'stylesheet' on its own (link.rel = 'stylesheet', setAttribute('rel', 'stylesheet'))
    each(/(['"`])stylesheet\1/gi, 0, m => add(m.index, 'style sheet', 'style sheet', 'a style sheet is linked (\'stylesheet\')'));
    each(/setProperty\s*\([^;\n]*,\s*(['"`])important\1\s*\)/g, 0, m => add(m.index, '!important', '!important', 'style.setProperty(..., \'important\')'));
  }
  // ---- CSS with !important
  each(/!\s*important\b/gi, 1, m => add(m.index, '!important', '!important', 'CSS with !important'));

  // ---- colours in a text: hex, and rgb() or hsl() with numbers
  each(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g, 1, m => {
    const start = textStart(src, kind, m.index);
    const before = src.slice(start, m.index);
    const after = src.slice(m.index + m[0].length, m.index + m[0].length + 12);
    // an address ("page.html#abc"), or an id in a selector ("#add .x", "div#bad", "#fade{")
    if (/[^\s:,(=>'"`;{]$/.test(before)) {
      return;
    }
    if (/^\s*[{.>\[+~#]/.test(after) || /^:[a-z-]/.test(after)) {
      return;
    }
    // the whole text is the argument of a call that takes a selector or an id
    if (!isCss && /(?:querySelector(?:All)?|closest|matches|getElementById|\$\$?)\s*\(\s*$/.test(src.slice(Math.max(0, start - 40), start - 1))) {
      return;
    }
    add(m.index, 'colour', m[0].toLowerCase(), null);
  });
  each(/\b(?:rgba?|hsla?)\(\s*-?\.?\d[^()]*\)/gi, 1, m => add(m.index, 'colour', m[0].replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').toLowerCase(), null));

  if (!isCss) {
    // ---- colours in code: 0xrrggbb, and three numbers given to Color(), setRGB() or setHSL()
    each(/\b0x[0-9a-fA-F]{6}\b/g, 0, m => {
      if (!neutralHex.includes(hexOf(m[0]))) {
        add(m.index, 'colour', m[0].toLowerCase(), null);
      }
    });
    each(/\b(Color|setRGB|setHSL)\s*\(\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*\)/g, 0, m => {
      const v = m.slice(2, 5).map(Number);
      const flat = m[1] !== 'setHSL' && v[0] === v[1] && v[1] === v[2] && (v[0] === 0 || v[0] === 1);
      if (flat && neutralHex.includes(v[0] === 1 ? '#ffffff' : '#000000')) {
        return;
      }
      add(m.index, 'colour', m[1] + '(' + v.join(', ') + ')', null);
    });
    // a colour given to three.js by its name: Color('red'), setStyle('red'), setColorName('red')
    each(/\b(Color|setStyle|setColorName)\s*\(\s*(['"`])([A-Za-z]+)\2\s*[,)]/g, 0, m => {
      const name = m[3].toLowerCase();
      if ((name === 'white' && neutralHex.includes('#ffffff')) || (name === 'black' && neutralHex.includes('#000000'))) {
        return;
      }
      add(m.index, 'colour', m[1] + '(\'' + name + '\')', null);
    });
  }
  return out.sort((a, b) => a.line - b.line);
}

// One spelling for comparing what a finding prints with what params.except names.
const plain = s => String(s).trim().toLowerCase().replace(/\\/g, '/').replace(/\s+/g, ' ');
const tight = s => plain(s).replace(/\s+/g, '');

function excused(f, list) {
  const file = plain(f.file);
  const name = file.split('/').pop();
  const value = tight(f.value);
  return list.some(raw => {
    const e = plain(raw);
    if (e === file || e === name || tight(e) === value) {
      return true;
    }
    const cut = e.indexOf(':');
    if (cut > 0) {
      const head = e.slice(0, cut).trim();
      const tail = tight(e.slice(cut + 1));
      return (head === file || head === name) && tail === value;
    }
    return false;
  });
}

module.exports = {
  id: 'no_typed_look',
  about: 'the film\'s sources put no style sheet of their own into the page, write no CSS with !important and type no colour: the look is the theme\'s',
  DEFAULTS,
  regions,
  typed,
  sources,
  async run(ctx) {
    const unknown = Object.keys(ctx.params || {}).filter(k => !(k in DEFAULTS) && !k.startsWith('_'));
    if (unknown.length) {
      throw new Error('unknown param «' + unknown[0] + '» (no_typed_look takes: ' + Object.keys(DEFAULTS).join(', ') + ')');
    }
    const p = { ...DEFAULTS, ...ctx.params };
    if (ctx.P.legacy && ctx.P.legacy.length) {
      return { pass: true, count: 0, detail: 'a legacy project (project.json "legacy"): its films keep the look they were approved with, typed in their own code; not judged', findings: [] };
    }
    const except = forFilm(p.except, ctx.ep, ctx.lang).map(String);
    const neutral = listOf(p.neutral);
    const L = look(ctx);
    const keysOf = hex => Object.entries(L.palette).filter(([, v]) => hexOf(v) === hex).map(([k]) => 'palette.' + k);
    const { files, sheets } = sources(ctx.P, ctx.ep);
    const rel = file => path.relative(ctx.P.root, file).split(path.sep).join('/');
    if (!files.length) {
      const why = 'no source file was read: ' + ctx.ep + ' has no episode.js in ' + ctx.P.ep(ctx.ep);
      return { pass: false, count: 1, detail: say(why), findings: [say(why)] };
    }

    const all = sheets.map(s => ({ ...s, file: rel(s.file) }));
    for (const file of files) {
      const isCss = /\.css$/i.test(file);
      for (const t of typed(fs.readFileSync(file, 'utf8'), isCss, neutral)) {
        all.push({ ...t, file: rel(file) });
      }
    }
    const kept = all.filter(f => !excused(f, except));
    const findings = kept.map(f => {
      const at = f.file + ':' + f.line + ': ';
      if (f.kind === 'style sheet') {
        return at + f.how + ': a film\'s own style sheet wins over its theme. Set the look in the theme (themes/, the project\'s theme.json) and let page/theme.js write it';
      }
      if (f.kind === '!important') {
        return at + f.how + ': it overrides the type and colours of the theme whatever the theme says. Take it out, or change the theme';
      }
      const hex = hexOf(f.value);
      const keys = hex ? keysOf(hex) : [];
      const fix = keys.length
        ? 'it is the theme\'s ' + keys.slice(0, 3).join(' and ') + ': import { THEME } from \'@engine/page/theme.js\' and use THEME.' + keys[0]
          + (keys.includes('palette.accent') ? ' (accentLinear() for a light or an emitter)' : '')
        : 'it is no colour of the theme "' + L.name + '": give it a key in the project\'s theme and import it from \'@engine/page/theme.js\'';
      return at + 'the colour ' + f.value + ' is typed; ' + fix;
    });
    const count = kind => kept.filter(f => f.kind === kind).length;
    const detail = files.length + ' source ' + (files.length === 1 ? 'file' : 'files') + ' read (' + files.map(rel).slice(0, 6).join(', ') + (files.length > 6 ? ', ...' : '') + '): '
      + count('style sheet') + ' style sheets, ' + count('!important') + ' with !important, ' + count('colour') + ' typed colours'
      + (all.length - kept.length ? '; ' + (all.length - kept.length) + ' excused by params.except' : '');
    return { pass: kept.length === 0, count: kept.length, detail: say(detail), findings: cap(findings) };
  },
};
