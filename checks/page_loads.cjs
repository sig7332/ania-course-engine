// Check: the film's page builds, reaches ready with no error, can draw every sampled moment, and has no cue without words.
//
// What it looks at
//   1. the page opens and reports ready (a build error or a page that never gets ready fails here)
//   2. nothing went wrong while it loaded: no script error, no console error, no file the page asked for and did not get
//   3. every sampled moment of the film can be drawn (params.seek): a shot that throws when it is shown fails here, and so
//      does a film of which there is nothing to draw (no shots, no length)
//   4. window.__missing() is empty: in a language other than the one the film was written in, every moment the picture is
//      cued on has its words in that language's cue table
//
// Params (standard.json, checks.page_loads.params)
//   seek       true   draw the film at the sampled moments (shared with type_floor and type_overlap: one pass for all)
//   every      2      seconds between sampled moments; each shot's start and middle are always added
//   ignore     []     texts: a page message that contains one of them is not a finding (an empty text ignores nothing)
const { cap, say, sec, listOf, typeSamples, facts } = require('./_generic.cjs');

const DEFAULTS = { seek: true, every: 2, ignore: [] };

module.exports = {
  id: 'page_loads',
  about: 'the page builds, reaches ready without errors, draws every sampled moment and has no cue without words',
  async run(ctx) {
    const p = { ...DEFAULTS, ...ctx.params };
    const parts = listOf(p.ignore).filter(part => part.trim() !== '');
    const ignored = text => parts.some(part => String(text).includes(part));
    const findings = [];
    let page;
    try {
      page = await ctx.page();
    } catch (e) {
      const why = String(e && e.message || e).split('\n')[0];
      return { pass: false, count: 1, detail: 'the page did not get ready', findings: cap(['load: ' + why]) };
    }
    const F = await facts(ctx);
    // What the page said while it loaded for this gate run, and (below) while the film was drawn. Messages from a later
    // load of the same page by another check are not this check's to judge.
    const messages = [...(page.__loadErrs || page.__errs || [])];
    const missing = new Set();
    let seeked = 0;
    if (p.seek) {
      const S = await typeSamples(ctx, p.every);
      seeked = S.moments.length;
      for (const e of S.errors) {
        if (!ignored(e.error)) {
          findings.push(sec(e.t) + ': this moment could not be drawn: ' + e.error);
        }
      }
      if (!S.moments.length && !S.errors.length) {
        findings.push('no moment of the film was drawn: the page reports ' + F.shots.length + ' shots and a length of ' + F.total + ' s');
      }
      messages.push(...S.messages);
      S.missing.forEach(cue => missing.add(cue));
    }
    for (const message of new Set(messages)) {
      if (!ignored(message)) {
        findings.push('page message: ' + message);
      }
    }
    (await page.evaluate(() => (window.__missing ? window.__missing() : []))).forEach(cue => missing.add(cue));
    for (const cue of missing) {
      findings.push('take ' + cue + ': a cue without words in ' + ctx.lang);
    }
    const detail = 'ready, ' + F.shots.length + ' shots, ' + seeked + ' moments drawn, ' + findings.length + ' problems (' + missing.size + ' cues without words)';
    return { pass: findings.length === 0, count: findings.length, detail: say(detail), findings: cap(findings) };
  },
};
