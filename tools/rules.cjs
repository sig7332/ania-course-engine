// The shared core of the six rules (RULES.md): the policy, the standard and its lock, the hash of what a film is made from,
// the gate's verdict, the ledger, and the one-line JSON result every rule tool prints. The tools that enforce the rules
// (job.cjs, brief.cjs, gate.cjs, standard.cjs, fingerprint.cjs, sheet.cjs) are built on this file.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { ENGINE, bundle, readJSON, mainLang } = require('./lib.cjs');

const sha = (...parts) => { const h = crypto.createHash('sha1'); for (const p of parts) h.update(p); return h.digest('hex'); };
const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

// The result of a tool: one line of JSON on stdout, nothing else there. Human text goes to stderr.
function out1(obj, code = 0) { process.stdout.write(JSON.stringify(obj) + '\n'); process.exitCode = code; return obj; }
// A rule said no: exit code 2 and {"refused": why}.
class Refused extends Error { constructor(why, extra = {}) { super(why); this.refused = true; this.extra = extra; } }
const refuse = (why, extra) => { throw new Refused(why, extra); };
// Wraps a tool's main(): prints refusals and failures as one JSON line with the right exit code.
function run(main) {
  Promise.resolve().then(main).catch(e => {
    if (e && e.refused) return out1({ refused: e.message, ...e.extra }, 2);
    process.stderr.write(String(e && e.stack || e) + '\n'); out1({ error: String(e && e.message || e) }, 1);
  });
}

// ---- rule 5: the policy. The engine's agents/policy.json, with a project's own `agents` laid over it.
function policy(P) {
  const base = readJSON(path.join(ENGINE, 'agents', 'policy.json')), over = (P && P.cfg && P.cfg.agents) || {};
  const kinds = { ...base.kinds }; for (const [k, v] of Object.entries(over.kinds || {})) kinds[k] = { ...(kinds[k] || {}), ...v };
  return { tiers: { ...base.tiers, ...(over.tiers || {}) }, kinds };
}
// The model of a kind of job. Only the policy's own entries count (a kind named "__proto__" or "constructor" is no kind), and
// a kind that names no tier is on the standard one, as brief.cjs takes it.
const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
function modelFor(pol, kind) {
  if (!own(pol.kinds, kind) || !pol.kinds[kind]) refuse('no such kind of job: ' + kind + ' (kinds: ' + Object.keys(pol.kinds).join(', ') + ')');
  const tier = pol.kinds[kind].tier === undefined ? 'standard' : pol.kinds[kind].tier;
  return own(pol.tiers, tier) ? pol.tiers[tier] : tier;
}

// ---- rule 6: the standard. project.json may say where it is ("standard": path); default <root>/standard.json. The lock sits
// beside it.
function standardFile(P) { const here = P.file ? path.dirname(P.file) : P.root; return P.cfg.standard ? path.resolve(here, P.cfg.standard) : path.join(P.root, 'standard.json'); }
const lockFile = P => standardFile(P).replace(/\.json$/, '') + '.lock';
function standardSnapshot(P) {
  const f = standardFile(P);
  if (!fs.existsSync(f)) return { standard: null, hash: null };
  const s = readJSON(f), hash = sha(canon(s)).slice(0, 16);
  s.review = { tile_px: 400, frames_per_shot: 3, sheet_max_px: 1600, sheets_max: 6, ...(s.review || {}) };
  s.checks = s.checks || {}; s.bar = s.bar || [];
  return { standard: s, hash };
}
function standard(P) { return standardSnapshot(P).standard; }
// The hash of the standard is the hash of its meaning, not of its bytes: keys sorted, no whitespace.
const canon = v => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v);
function standardHash(P) { const f = standardFile(P); return fs.existsSync(f) ? sha(canon(readJSON(f))).slice(0, 16) : null; }
function validLock(L) {
  const named = v => typeof v === 'string' && v.trim().length > 0;
  return !!L && named(L.hash) && /^[a-f0-9]{16}$/.test(L.hash) && named(L.pilot) && named(L.by)
    && named(L.at) && Number.isFinite(Date.parse(L.at)) && Array.isArray(L.langs) && L.langs.length > 0 && L.langs.every(named);
}
function lock(P) { const f = lockFile(P); return fs.existsSync(f) ? readJSON(f) : null; }
// Any tool run on more than one episode, or on an episode other than the pilot, must call this first. Until the standard is
// frozen only the pilot can be built, and the pilot is the one the project names (project.json "pilot"): a project that
// names none can build nothing yet. Without that, every episode could be taken for the pilot in its turn and the whole
// series built one by one before any freeze, which is what this rule is there to stop. After a freeze whose standard was
// edited since, the pilot is the one the lock names.
function requireStandard(P, eps, h = standardHash(P)) {
  eps = [].concat(eps);
  const record = lock(P);
  const L = validLock(record) ? record : null;
  if (!h) {
    refuse('this project has no standard yet (' + standardFile(P) + '): write it and prove it on one pilot episode first');
  }
  if (L && L.hash === h) {
    return L;
  }
  const pilot = (L && L.pilot) || P.cfg.pilot || null;
  if (!pilot) {
    refuse('the standard is not frozen and the project names no pilot: add "pilot": "<episode>" to ' + (P.file || 'a project.json in ' + P.root)
      + ', prove the standard on that one episode (gate.cjs), then run standard.cjs freeze', { episodes: eps });
  }
  if (eps.length === 1 && eps[0] === pilot) {
    return null;                                      // the pilot itself may always be built
  }
  refuse(L ? 'the standard changed after it was frozen: run standard.cjs reopen, prove it again on the pilot ' + L.pilot + ', then freeze'
    : 'the standard is not frozen: only the pilot episode (' + pilot + ') can be built until standard.cjs freeze', { episodes: eps });
}

// ---- rule 3: what a gate result was made from. The bundle is the film's whole program (the episode, the engine's page, the
// project's shared code), so its hash, with the language's data and the standard, changes exactly when the film can change.
const LANG_DATA = ['script.json', 'time.json', 'cues.json', 'spoken.json', 'plan.json'];
// The film's bundle, built now, as bytes. lib.bundle builds it beside its place (<work>/<ep>/page.bundle.js) and puts it
// there, by a rename, only when it differs from the file that is there. So a page that is loading the bundle at this
// moment (a capture, a gate) never reads half a file, and asking for the hash of a film that has not changed (brief.cjs and
// standard.cjs do, through gateOk) writes nothing. The bundle in its place is the current one afterwards, which gate.cjs,
// fingerprint.cjs and sheet.cjs count on: they serve it to the page right after asking for the hash.
async function freshBundle(P, ep, lang) {
  return fs.readFileSync(await bundle(P, ep, lang ? { lang } : {}));      // the language's own bundle, <work>/<ep>/<lang>/page.bundle.js, which a tool serves with serve(P, ep, 0, { lang })
}
async function inputHash(P, ep, lang = mainLang(P), hash) {
  // The bundle without the comment lines the bundler writes (each module's path, as seen from the project's root): the
  // same film read through its project file and through the driver's private tree (tools/worktree.cjs, another folder)
  // is the same program and must give the same hash, or a gate that passed in the tree could never be shown to
  // standard.cjs freeze or brief.cjs through the project's own file.
  const program = (await freshBundle(P, ep, lang)).toString('utf8').split('\n').filter(l => !/^\s*\/\/ /.test(l)).join('\n');
  const h = crypto.createHash('sha1'); h.update(program); h.update(fs.readFileSync(path.join(ENGINE, 'page', 'page.html')));
  for (const f of LANG_DATA) for (const p of [path.join(P.ep(ep), lang, f), path.join(P.ep(ep), f)]) if (fs.existsSync(p)) { h.update(f); h.update(fs.readFileSync(p)); }
  // the look: page.html no longer holds it, the film's theme does (served beside the bundle), so a gate result made under
  // another theme, or before a colour of the theme was changed, does not count
  if (typeof P.theme === 'function') h.update('theme').update(canon(P.theme(ep)));
  h.update((hash === undefined ? standardHash(P) : hash) || 'no standard'); return h.digest('hex').slice(0, 16);
}
const gateFile = (P, ep, lang = mainLang(P)) => P.out(ep, lang, 'gate.json');
// {ok, why}: the gate passed, on these very inputs, under this very standard. A gate.json that cannot be read as a gate
// result (cut short by a crash, emptied, null) is an answer too, {ok: false}, never an exception.
async function gateOk(P, ep, lang = mainLang(P)) {
  const f = gateFile(P, ep, lang); if (!fs.existsSync(f)) return { ok: false, why: 'no gate result for ' + ep + ' ' + lang + ': run gate.cjs first' };
  let g = null, bad = 'it does not hold a gate result';
  try { g = readJSON(f); } catch (e) { bad = String(e && e.message || e).split('\n')[0]; }
  if (!g || typeof g !== 'object' || Array.isArray(g)) return { ok: false, why: 'there is no gate result that can be read for ' + ep + ' ' + lang + ' (' + f + ': ' + bad + '): run gate.cjs again' };
  if (g.pass !== true) return { ok: false, why: 'the gate failed: ' + (Array.isArray(g.checks) ? g.checks : []).filter(c => c && !c.pass).map(c => c.id).join(', ') };
  if (g.standard_hash !== standardHash(P)) return { ok: false, why: 'the gate result was made under another standard: run gate.cjs again' };
  if (g.input_hash !== await inputHash(P, ep, lang)) return { ok: false, why: 'the film changed since its gate ran: run gate.cjs again' };
  return { ok: true, gate: g };
}

// ---- the ledger: what was handed to a model, one line each.
function ledger(P, rec) { fs.mkdirSync(P.work, { recursive: true }); fs.appendFileSync(path.join(P.work, 'ledger.jsonl'), JSON.stringify({ at: stamp(), ...rec }) + '\n'); }

module.exports = { sha, stamp, out1, refuse, Refused, run, policy, modelFor, standardFile, lockFile, standard, standardSnapshot, standardHash, lock, validLock, requireStandard, inputHash, gateFile, gateOk, ledger, canon };
