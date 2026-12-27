// Check: every on-screen text of the script (each TEXTO of each section) is used by the page.
//
// The page records every text a scene takes from the script (window.__textUsed(), filled by tx(section, i)). A text that is
// in the script and never taken is a text the viewer was meant to see and does not. The film is drawn at the sampled moments
// first, so that a text a shot takes only when it is shown counts too.
//
// Params (standard.json, checks.text_used.params)
//                     (A film with a text plan declares them in the plan instead, plan.unused: those count as listed too.)
//   except     []     texts that may stay unused, each "<section>:<index>" (as the finding prints it) or the text itself.
//                     A plain list holds for every film; an object gives lists by film: { "*": [...], "e13_3.2": [...],
//                     "e13_3.2/es": [...] }
//   every      2      seconds between sampled moments (shared with page_loads and the type checks)
//   seek       true   draw the film at the sampled moments before asking the page what it used
const { cap, say, readFilm, forFilm, typeSamples } = require('./_generic.cjs');

const DEFAULTS = { except: [], every: 2, seek: true };

module.exports = {
  id: 'text_used',
  about: 'every on-screen text of the script is used by the page, or is a listed exception',
  async run(ctx) {
    const p = { ...DEFAULTS, ...ctx.params };
    const script = readFilm(ctx, 'script.json');
    if (!script) {
      return { pass: false, count: 1, detail: 'no script.json for ' + ctx.ep + ' ' + ctx.lang, findings: ['script.json is missing'] };
    }
    const page = await ctx.page();
    const used = new Set(await page.evaluate(() => (window.__textUsed ? window.__textUsed() : [])));
    if (p.seek) {
      const S = await typeSamples(ctx, p.every);
      S.textUsed.forEach(key => used.add(key));
    }
    const except = forFilm(p.except, ctx.ep, ctx.lang).map(String);
    // a film with a text plan declares the texts it leaves out there, each with its reason (plan.unused: [[section, index,
    // 'why']]): they count as listed exceptions, so a text is declared once
    const declared = await page.evaluate(() => {
      try {
        const plan = window.__plan ? window.__plan() : null;
        return plan && Array.isArray(plan.unused) ? plan.unused.map(u => (Array.isArray(u) ? u[0] + ':' + u[1] : String(u))) : [];
      } catch (e) {
        return [];
      }
    });
    if (page.__facts && declared.length) page.__facts.unused = declared;
    except.push(...declared.map(String));
    const findings = [];
    let texts = 0;
    let excused = 0;
    for (const section of script.sections || []) {
      (section.texto || []).forEach((text, i) => {
        if (!String(text).trim()) {
          return;
        }
        texts++;
        const key = section.n + ':' + i;
        if (used.has(key)) {
          return;
        }
        if (except.includes(key) || except.includes(String(text))) {
          excused++;
          return;
        }
        findings.push('section ' + section.n + ', text ' + i + ' (' + key + '): never used by the page: "' + String(text).slice(0, 120) + '"');
      });
    }
    const detail = texts + ' texts in the script, ' + (texts - findings.length - excused) + ' used, ' + excused + ' listed exceptions, ' + findings.length + ' unused';
    return { pass: findings.length === 0, count: findings.length, detail: say(detail), findings: cap(findings) };
  },
};
