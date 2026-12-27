// Check: no em dash and no en dash in any text of the script.
//
// The engine's rule for every text a film shows or speaks. It reads every string of script.json: the takes the voice reads,
// the on-screen texts of each section, the titles and the notes. A finding names the take or the section it is in. What
// the viewer hears and sees comes first in the list: the takes, then the sections, then everything else.
//
// Params (standard.json, checks.no_dashes.params)
//   chars    ["\u2014", "\u2013"]   the characters that are not allowed (em dash, en dash)
//   skip     []                     top-level keys of script.json that are not read (for example "meta", if a project keeps
//                                   working notes there that no viewer sees)
const { cap, say, listOf, readFilm } = require('./_generic.cjs');

const DEFAULTS = { chars: ['\u2014', '\u2013'], skip: [] };
const NAMES = { '\u2014': 'em dash', '\u2013': 'en dash' };

// Where a string of script.json is, in words a reader can find it by.
function where(trail, script) {
  if (trail[0] === 'lines' && script.lines[trail[1]]) {
    return 'take ' + script.lines[trail[1]].id + (trail[2] && trail[2] !== 'text' ? ', ' + trail[2] : '');
  }
  if (trail[0] === 'sections' && script.sections[trail[1]]) {
    const rest = trail.slice(2).join(' ');
    return 'section ' + script.sections[trail[1]].n + (rest ? ', ' + rest : '');
  }
  return trail.join('.');
}

module.exports = {
  id: 'no_dashes',
  about: 'no em dash or en dash in any text of script.json',
  async run(ctx) {
    const p = { ...DEFAULTS, ...ctx.params };
    p.skip = listOf(p.skip);
    p.chars = (typeof p.chars === 'string' ? [...p.chars] : listOf(p.chars)).filter(ch => ch !== '');
    const script = readFilm(ctx, 'script.json');
    if (!script) {
      return { pass: false, count: 1, detail: 'no script.json for ' + ctx.ep + ' ' + ctx.lang, findings: ['script.json is missing'] };
    }
    const found = [];
    let strings = 0;
    const walk = (value, trail) => {
      if (typeof value === 'string') {
        strings++;
        for (const ch of p.chars) {
          const i = value.indexOf(ch);
          if (i >= 0) {
            const around = value.slice(Math.max(0, i - 30), i + 31);
            const rank = trail[0] === 'lines' ? 0 : trail[0] === 'sections' ? 1 : 2;
            found.push({ rank, text: where(trail, script) + ': ' + (NAMES[ch] || 'the character U+' + ch.codePointAt(0).toString(16).toUpperCase()) + ' in "' + around + '"' });
          }
        }
        return;
      }
      if (Array.isArray(value)) {
        value.forEach((v, i) => walk(v, trail.concat(i)));
        return;
      }
      if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) {
          if (trail.length === 0 && p.skip.includes(k)) {
            continue;
          }
          walk(v, trail.concat(k));
        }
      }
    };
    walk(script, []);
    const findings = found.sort((a, b) => a.rank - b.rank).map(f => f.text);
    const detail = strings + ' texts read in script.json: ' + findings.length + ' with a dash';
    return { pass: findings.length === 0, count: findings.length, detail: say(detail), findings: cap(findings) };
  },
};
