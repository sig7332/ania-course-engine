// Proof of the lesson checks (engine/checks, RULES.md rule 3) against the gate of the series they were ported from.
//
//   node proof/rules/checks_test.cjs                 every case; exit 0 only if all pass
//   node proof/rules/checks_test.cjs --only=e13_3.2  one episode's proof (and the cases that need no episode)
//   node proof/rules/checks_test.cjs --nodraw        skip the cases that draw frames (about 18 frames an episode)
//   node proof/rules/checks_test.cjs --world         also spoken_coverage on an entry that accepts in-world words (12 more
//                                                    frames drawn; left out by default to keep a run near 60 drawn frames)
//
// What it proves, for e13_3.2 en, e02_1.2 en and e21_4.4 es:
//   1. Run live on the engine's page over the whole film, the checks that need no drawn frame give the series' own verdicts and
//      counts: spoken_coverage, big_text_spoken, count_consistent, chapter_early, page_legible (edge, small), overtext's
//      overlap, pace, and for the Spanish film the rules of the probe that read only the type layer.
//   2. The samples the engine takes are the samples the series took: every page text and every in-world label of every moment
//      of the film, compared with the series' recorded labels.json, legible.json and es_probe.json.
//   3. Given the series' recorded samples, the checks that judge drawn frames give the series' verdicts, counts and lists:
//      labels_blank, inworld_legible, overtext, caption_over_world, duplicate_text.
//   4. On a short window the engine draws the frames itself (over the film's plates) and measures what the series measured.
//      Only a window: another job is using the GPU, and a whole film is 600 drawn frames.
// And the look: the footer band's brightness, the type floors and the accent the checks use come from the film's resolved
// theme (checks/_look.cjs); the default theme gives the series its own numbers, so its verdicts cannot move, and a
// project with another theme is judged with that theme's. And no_typed_look on a small project written here.
// And the failures: each check is made to fail on purpose, a missing file fails, a language can be switched off, a work
// folder with a space in its path works, a page opened the gate's way is taken over, and the checks run under the real
// tools/gate.cjs with a standard that turns them on (it passes; with a pace no film meets it fails).
// And what a careless caller, a crash or a hostile file would do: params the check does not know or of the wrong kind, a
// step of 0, a window with no moment in it, an episode or a language given as a path, a spoken list or a waivers file cut
// short, entries and waivers that give no reason, samples of another film. Each must fail or be refused, never pass.
// At the end the three films' own folders are compared with what they were at the start: nothing there may have changed.
//
// The series is read where it is and never written to. Its verdicts come from the reports its own gate left in its out/
// folder. Everything this test writes goes to proof/work.
'use strict';
const fs = require('fs');
const path = require('path');

const ENGINE = path.resolve(__dirname, '..', '..');
const lib = require(path.join(ENGINE, 'tools', 'lib.cjs'));
const PG = require(path.join(ENGINE, 'checks', '_series', 'page.cjs'));
const PR = require(path.join(ENGINE, 'checks', '_series', 'probe.cjs'));
const BX = require(path.join(ENGINE, 'checks', '_series', 'boxes.cjs'));
const { SERIES } = require(path.join(ENGINE, 'checks', '_series', 'standard.cjs'));

const PROJECT = path.join(ENGINE, 'proof', 'ania.project.json');
const args = lib.args();
const ONLY = args.opt.only ? String(args.opt.only).split(',') : null;
const NODRAW = !!args.opt.nodraw;
const WORLD = !!args.opt.world;

// Where the series' own gate left its reports for each film. The Spanish film's folder is the one its traced gate wrote on
// 22 Dec; a later English gate moved it aside under its own run.
const P0 = lib.project({ project: PROJECT });
const SERIES_OUT = path.join(P0.root, 'out');
const FILMS = [
  { ep: 'e13_3.2', lang: 'en', rec: path.join(SERIES_OUT, 'e13_3.2', 'gate') },
  { ep: 'e02_1.2', lang: 'en', rec: path.join(SERIES_OUT, 'e02_1.2', 'gate') },
  { ep: 'e21_4.4', lang: 'es', rec: path.join(SERIES_OUT, 'e21_4.4', 'en', 'runs', '2c5b6026-5f12-447e-8640-486119f008e2', 'traced', 'previous') },
];

// ---- the tally
const results = [];
const notes = [];
function ok(name, cond, info = '') {
  results.push({ name, pass: !!cond });
  process.stderr.write((cond ? '  ok    ' : '  FAIL  ') + name + (info ? '   ' + info : '') + '\n');
  return !!cond;
}
function same(name, got, want) {
  return ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got) === JSON.stringify(want) ? String(JSON.stringify(got)).slice(0, 90) : 'engine ' + JSON.stringify(got) + ' series ' + JSON.stringify(want));
}
const read = f => fs.readFileSync(f, 'utf8');
const json = f => JSON.parse(read(f));
const num = (re, txt) => {
  const m = re.exec(txt);
  return m ? m.slice(1).map(Number) : null;
};

// ---- the harness: what tools/gate.cjs will do. One page for one film; ctx.page() returns it.
async function openFilm(P, ep) {
  // the bundle goes to this test's own file, so another tool that builds the film's bundle at this moment is not disturbed
  const bundle = P.out(ep, 'checks_test', 'page.bundle.js');
  await lib.bundle(P, ep, { outfile: bundle });
  const server = await lib.serve(P, ep);
  const browser = await lib.chrome();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.route('**/page.bundle.js', route => route.fulfill({ path: bundle, contentType: 'text/javascript' }));
  await page.goto('http://127.0.0.1:' + server.address().port + '/blank').catch(() => null);
  return {
    page,
    async close() {
      await browser.close();
      server.close();
    },
  };
}

// One check, as the gate calls it. Returns its result and the data it wrote to its report file.
async function check(id, ctx) {
  const mod = require(path.join(ENGINE, 'checks', id + '.cjs'));
  const r = await mod.run(ctx);
  const shape = r && typeof r.pass === 'boolean' && Number.isInteger(r.count) && typeof r.detail === 'string' && Array.isArray(r.findings)
    && Object.keys(r).sort().join() === 'count,detail,findings,pass';
  if (!shape) throw new Error(id + ' did not return {pass, count, detail, findings}: ' + JSON.stringify(r).slice(0, 200));
  const file = ctx.P.out(ctx.ep, ctx.lang, 'checks', id + '.json');
  const report = fs.existsSync(file) ? json(file) : {};
  return { r, data: report.data, report };
}

const std = id => SERIES.checks[id].params;

// ---- the series' recorded verdicts
function recorded(f) {
  const R = { dir: f.rec };
  const sp = read(path.join(f.rec, 'spoken.txt'));
  if (!sp.startsWith(`SPOKEN-TEXT COVERAGE ${f.ep} ${f.lang}:`)) throw new Error('the series\' recorded gate in ' + f.rec + ' is not that of ' + f.ep + ' ' + f.lang);
  R.spoken = { on: num(/SPOKEN (\d+) of (\d+) on screen/, sp), noEntry: num(/TAKES without an entry: (\d+)/, sp)[0], none: num(/TAKES declared «none»: (\d+)/, sp)[0] };
  R.spokenJson = json(path.join(f.rec, 'spoken.json'));
  const lb = read(path.join(f.rec, 'labels.txt'));
  R.labels = { blank: num(/LABELS blank: (\d+)/, lb)[0], under: num(/under floor: (\d+)/, lb)[0], focus: num(/out of focus: (\d+)/, lb)[0], sheets: (lb.match(/^SHEET /gm) || []).length };
  R.labelsJson = path.join(f.rec, 'labels.json');
  const ov = read(path.join(f.rec, 'overtext.txt'));
  R.over = { words: num(/OVER IN-WORLD WORDS: (\d+)/, ov)[0], early: num(/CHAPTER EARLY: (\d+)/, ov)[0], large: num(/LARGE TEXT spoken (\d+) of (\d+)/, ov), count: num(/COUNT consistent (\d+) of (\d+)/, ov), notes: (ov.match(/^\(note\)/gm) || []).length };
  R.overJson = json(path.join(f.rec, 'overtext.json'));
  const lg = read(path.join(f.rec, 'legible.txt'));
  const m = num(/OVERLAP (\d+), BRIGHT (\d+), EDGE (\d+), SMALL (\d+)/, lg);
  R.legible = { overlap: m[0], bright: m[1], edge: m[2], small: m[3] };
  R.legibleJson = path.join(f.rec, 'legible.json');
  const pc = read(path.join(f.rec, 'pace.txt'));
  R.pace = {
    pass: pc.includes('PACE PASS'),
    words: num(/: (\d+) words/, pc)[0], takes: num(/, (\d+) takes/, pc)[0], wpm: num(/film pace ([\d.]+) words/, pc)[0], median_gap: num(/median gap ([\d.]+) s/, pc)[0],
    voice_share: num(/voice fills ([\d.]+) %/, pc)[0], shortest_gap: num(/shortest gap ([\d.]+) s/, pc)[0], short_gaps: num(/gaps under [\d.]+ s: (\d+)/, pc)[0],
    longest_run: num(/gap: (\d+) takes/, pc)[0], breaths: num(/(\d+) breaths/, pc)[0],
  };
  const gate = read(path.join(f.rec, 'GATE.txt')).split(/\r?\n/).filter(l => /^(PASS|FAIL|NOTE)  /.test(l));
  R.gate = gate;
  if (fs.existsSync(path.join(f.rec, 'es_checks.txt'))) {
    R.es = {};
    for (const l of read(path.join(f.rec, 'es_checks.txt')).split(/\r?\n/)) {
      const q = /^(PASS|NOTE|FAIL)  ([A-Z_]+) (\d+)(?: issues, (\d+) references)?/.exec(l);
      if (q) R.es[q[2]] = { status: q[1], n: +q[3], refs: q[4] === undefined ? undefined : +q[4] };
    }
    R.esJson = json(path.join(f.rec, 'es_checks.json'));
    R.probeJson = path.join(f.rec, 'es_probe.json');
    const po = /^(PASS|FAIL)  PAGEOVER (\d+) sustained, (\d+) isolated/.exec(read(path.join(f.rec, 'pageover.txt')));
    R.pageover = { status: po[1], sustained: +po[2], isolated: +po[3] };
  }
  return R;
}

// The series measured some texts in a stand-in font: a font weight is fetched when its first text shows, and for a sample or
// two that text is laid out in another face. The engine loads every face before it samples. So a moment may differ from the
// series' record ONLY like this: the same texts, in the same state, and each box that differs has in the engine the size it
// takes in the series' own record a few samples later.
//   live, rec: [{ k: what the text is, rest: its state, boxes: [[x0, y0, x1, y1]] }]; later: the series' next samples, same shape
function fontRace(live, rec, later) {
  if (live.length !== rec.length) return false;
  const sizes = B => B.map(q => [q[2] - q[0], q[3] - q[1]]);
  const alike = (A, B) => A.length === B.length && A.every((a, i) => Math.abs(a[0] - B[i][0]) <= 0.3 && Math.abs(a[1] - B[i][1]) <= 0.3);
  for (let i = 0; i < live.length; i++) {
    const a = live[i];
    const b = rec[i];
    if (a.k !== b.k || a.rest !== b.rest) return false;
    if (JSON.stringify(a.boxes) === JSON.stringify(b.boxes)) continue;
    const settled = later.some(L => L.some(x => x.k === a.k && alike(sizes(x.boxes), sizes(a.boxes))));
    if (!settled) return false;
  }
  return true;
}
// Compare the engine's samples with the series', moment by moment. shape(sample) -> the list fontRace takes.
function compare(live, rec, shape, head = () => true) {
  let differ = 0;
  let explained = 0;
  const at = [];
  for (let i = 0; i < live.length; i++) {
    const a = shape(live[i]);
    const b = rec[i] ? shape(rec[i]) : null;
    if (b && head(live[i], rec[i]) && JSON.stringify(a) === JSON.stringify(b)) continue;
    differ++;
    at.push(+live[i].t.toFixed(2));
    if (b && head(live[i], rec[i]) && fontRace(a, b, rec.slice(i + 1, i + 9).map(shape))) explained++;
  }
  return { differ, explained, at };
}
const textShape = s => s.texts.map(({ b, ...rest }) => ({ k: rest.kind + '|' + rest.text, rest: JSON.stringify(rest), boxes: [b] }));
// a text's letters; an item that is only a soft backing is left out (the backing's strength is read from the drawn frame)
const itemsShape = state => s => s.items
  .filter(i => i.parts.some(q => q.type === 'text'))
  .map(i => ({
    k: String(i.id),
    rest: JSON.stringify([i.kind, i.text, i.size, state ? [i.shown, i.think, i.big, i.footer, +i.op.toFixed(3)] : null]),
    boxes: i.parts.filter(q => q.type === 'text').map(q => q.b.map(v => +v.toFixed(2))),
  }));
const itemShape = itemsShape(false);     // the reading pass keeps a text's kind, words, size and boxes
const probeShape = itemsShape(true);     // the probe also keeps what is typed so far, its opacity and what it is

const geometry = L => JSON.stringify(L.map(l => ({ id: l.id, kind: l.kind, mat: l.mat, mode: l.mode, size_m: l.size_m, rect: l.rect, depth: l.depth, infrac: l.infrac, runs: l.runs })));

// ---- one film against the series' record
async function film(f) {
  const tag = f.ep + ' ' + f.lang + ': ';
  process.stderr.write('\n== ' + f.ep + ' ' + f.lang + ' against ' + f.rec + '\n');
  const R = recorded(f);
  ok(tag + 'the series\' own gate passed its nine rules', R.gate.slice(0, 9).every(l => l.startsWith('PASS')), R.gate.length + ' rule lines');
  const H = await openFilm(P0, f.ep);
  const ctx = params => ({ P: P0, ep: f.ep, lang: f.lang, params, page: () => H.page });
  let raceAt = [];
  try {
    // ---- 1. live, the whole film, nothing drawn
    let c = await check('pace', ctx(std('pace')));
    same(tag + 'pace verdict', c.r.pass, R.pace.pass);
    same(tag + 'pace numbers (words, takes, words a minute, median gap, voice share, shortest gap, short gaps, longest run, breaths)',
      ['words', 'takes', 'wpm', 'median_gap', 'voice_share', 'shortest_gap', 'short_gaps', 'longest_run', 'breaths'].map(k => c.data[k]),
      ['words', 'takes', 'wpm', 'median_gap', 'voice_share', 'shortest_gap', 'short_gaps', 'longest_run', 'breaths'].map(k => R.pace[k]));

    c = await check('spoken_coverage', ctx(std('spoken_coverage')));
    same(tag + 'spoken_coverage verdict', c.r.pass, R.gate[0].startsWith('PASS') && R.gate[1].startsWith('PASS'));
    same(tag + 'spoken_coverage counts (on screen, of, takes without an entry, declared none)', [c.data.on_screen, c.data.of, c.data.no_entry.length, c.data.none.length], [...R.spoken.on, R.spoken.noEntry, R.spoken.none]);
    const flat = L => L.map(x => [x.take, x.item, x.status, x.first === null ? null : +x.first.toFixed(3), +x.ok.toFixed(3)]);
    same(tag + 'spoken_coverage, each of the ' + c.data.results.length + ' entries: status, first moment, seconds on screen', flat(c.data.results), flat(R.spokenJson.results));

    // ---- 2. the samples: page texts and label geometry of every moment
    const live = await PG.labelsPass(ctx({}), {}, { draw: false });
    const rec = json(R.labelsJson);
    const tc = compare(live.samples, rec.samples, textShape, (s, r) => s.t === r.t && s.shot === r.shot && s.title === r.title && s.footerTop === r.footerTop);
    const textDiff = tc.differ;
    let geoDiff = 0;
    for (const [i, s] of live.samples.entries()) {
      const r = rec.samples[i];
      if (!r || geometry(s.labels) !== geometry(r.labels) || JSON.stringify(s.cam) !== JSON.stringify(r.cam)) geoDiff++;
    }
    same(tag + 'samples taken', live.samples.length, rec.samples.length);
    ok(tag + 'in-world labels of all ' + live.samples.length + ' moments: same ids, boxes, letter sizes, depths, blur', geoDiff === 0, geoDiff + ' moments differ');
    ok(tag + 'page texts of all moments: the same, but for boxes the series measured in a stand-in font', tc.differ === tc.explained, tc.differ + ' moments differ, ' + tc.explained + ' explained (at ' + tc.at.join(', ') + ' s)');
    if (textDiff) notes.push(`${f.ep} ${f.lang}: in ${textDiff} of ${live.samples.length} moments (${tc.at.join(', ')} s) the series' labels.json holds a text box measured in a stand-in font, at the first sample of a font weight; the engine loads every face first. The box has the engine's size in the series' own record a sample or two later.`);

    c = await check('big_text_spoken', ctx(std('big_text_spoken')));
    same(tag + 'big_text_spoken verdict and count (spoken, of)', [c.r.pass, c.data.spoken, c.data.of], [R.gate[5].startsWith('PASS'), ...R.over.large]);
    same(tag + 'big_text_spoken, each large text and the take that says it', c.data.large.map(b => [b.text, b.spoken && b.spoken.take]), R.overJson.large.map(b => [b.text, b.spoken && b.spoken.take]));
    c = await check('count_consistent', ctx(std('count_consistent')));
    same(tag + 'count_consistent verdict and count (consistent, of)', [c.r.pass, c.data.consistent, c.data.of], [R.gate[6].startsWith('PASS'), ...R.over.count]);
    same(tag + 'count_consistent, each take that counts, what the voice says and what the screen shows', c.data.counts, R.overJson.counts);
    c = await check('chapter_early', ctx(std('chapter_early')));
    same(tag + 'chapter_early count', c.r.count, R.over.early);

    // the reading pass without the drawn frame: every text's boxes, and EDGE, SMALL, OVERLAP
    const boxes = await PG.boxesPass(ctx({}), { bright: false });
    const recBoxes = json(R.legibleJson);
    const bc = compare(boxes.samples, recBoxes.samples, itemShape, (s, r) => s.t === r.t && s.id === r.id);
    same(tag + 'reading pass: samples taken', boxes.samples.length, recBoxes.samples.length);
    ok(tag + 'reading pass, the letters\' boxes of every text at all ' + boxes.samples.length + ' moments: the same, but for the stand-in font', bc.differ === bc.explained, bc.differ + ' moments differ, ' + bc.explained + ' explained' + (bc.differ ? ' (at ' + bc.at.join(', ') + ' s)' : ''));
    c = await check('page_legible', ctx({ ...std('page_legible'), bright: false }));
    same(tag + 'page_legible (no frame drawn) EDGE, SMALL', [c.data.edge.length, c.data.small.length], [R.legible.edge, R.legible.small]);
    const liveOver = BX.stretches(boxes.samples, boxes.step, {}).filter(x => x.what === 'OVERLAP').length;
    same(tag + 'overtext overlap, live', liveOver, R.legible.overlap);

    // ---- 3. the series' recorded samples, judged by the engine's checks
    c = await check('labels_blank', ctx({ ...std('labels_blank'), samples: R.labelsJson }));
    same(tag + 'labels_blank on the series\' samples: verdict, blank, sheets', [c.r.pass, c.data.blank.length, c.data.sheets.length], [R.gate[2].startsWith('PASS'), R.labels.blank, R.labels.sheets]);
    same(tag + 'labels_blank, the lists (blank and sheets, with their worst frames)', [c.data.blank, c.data.sheets], [rec.report.blank, rec.report.sheets]);
    if (c.data.covered.length) notes.push(`${f.ep} ${f.lang}: labels_blank lists ${c.data.covered.length} in-world text(s) hidden behind something while the voice talks about them (${c.data.covered.map(x => '«' + x.s + '» ' + x.dur.toFixed(1) + ' s').join('; ')}). The series' gate has no such rule; it is listed, not counted.`);
    c = await check('inworld_legible', ctx({ ...std('inworld_legible'), samples: R.labelsJson }));
    same(tag + 'inworld_legible on the series\' samples: verdict, under, focus', [c.r.pass, c.data.under.length, c.data.focus.length], [R.gate[3].startsWith('PASS'), R.labels.under, R.labels.focus]);
    same(tag + 'inworld_legible, the lists', [c.data.under, c.data.focus], [rec.report.under, rec.report.focus]);
    c = await check('overtext', ctx({ samples: R.labelsJson, overlap: { samples: R.legibleJson }, sustained: { on: false } }));
    same(tag + 'overtext on the series\' samples: over words, single-sample notes, overlap', [c.data.over.length ? 'some' : 0, c.data.notes.length, c.data.overlap.length], [R.over.words ? 'some' : 0, R.overJson.notes.length, R.legible.overlap]);
    same(tag + 'overtext, the lists (crossings and notes)', [c.data.over, c.data.notes], [R.overJson.over, R.overJson.notes]);
    same(tag + 'overtext verdict (series: no page text over in-world words, 0 overlap)', c.r.pass, R.gate[4].startsWith('PASS') && R.legible.overlap === 0);

    // ---- the rules the series ran on its Spanish films
    if (R.es) {
      const rule = { cues_resolved: 'UNRESOLVED', accent_hits: 'ACCENT', shown_early: 'EARLY', think_clear: 'THINK', timing_literal: 'LITERAL', count_covered: 'COUNT', duplicate_text: 'DUP', caption_over_world: 'WORLD_BOXES', summary_words: 'SUMMARY_WORDS' };
      for (const [id, name] of Object.entries(rule)) {
        c = await check(id, ctx({ ...std(id), samples: R.probeJson }));
        const got = id === 'summary_words' ? c.data.all.length : c.r.count;
        same(tag + id + ' on the series\' probe: count and verdict (' + name + ')', [got, c.r.pass], [R.es[name].n, R.es[name].status !== 'FAIL']);
        if (id === 'count_covered') same(tag + 'count_covered references checked', c.data.checked.length, R.es.COUNT.refs);
        if (id === 'caption_over_world') same(tag + 'caption_over_world, all ' + c.report.findings.length + ' stretches', c.report.findings, R.esJson.rules.WORLD_BOXES);
      }
      c = await check('take_text', ctx({ ...std('take_text'), samples: R.probeJson }));
      same(tag + 'take_text on the series\' probe: TAKE_IN, TAKE_OUT', [c.data.take_in.length, c.data.take_out.length], [R.es.TAKE_IN.n, R.es.TAKE_OUT.n]);
      same(tag + 'take_text, the lists', [c.data.take_in, c.data.take_out], [R.esJson.rules.TAKE_IN, R.esJson.rules.TAKE_OUT]);
      c = await check('overtext', ctx({ samples: R.labelsJson, overlap: { on: false }, sustained: { on: true, samples: R.probeJson } }));
      same(tag + 'overtext sustained on the series\' probe (PAGEOVER sustained, isolated)', [c.data.sustained.length, c.data.isolated.length], [R.pageover.sustained, R.pageover.isolated]);

      // live: the probe over the whole film, the type layer only
      const probe = await PR.probePass(ctx({}), { draw: 'none' });
      const recProbe = json(R.probeJson);
      const pc = compare(probe.samples, recProbe.samples, probeShape, (s, r) => s.t === r.t && s.shot === r.shot);
      raceAt = pc.at;
      same(tag + 'probe: samples and take-boundary frames taken', [probe.samples.length, probe.boundaries.length], [recProbe.samples.length, recProbe.boundaries.length]);
      ok(tag + 'probe: every text of all ' + probe.samples.length + ' moments (kind, words shown, opacity, letters\' boxes): the same, but for the stand-in font', pc.differ === pc.explained, pc.differ + ' moments differ, ' + pc.explained + ' explained' + (pc.differ ? ' (at ' + pc.at.join(', ') + ' s)' : ''));
      same(tag + 'probe: what the page reports (missing cues, pauses, literal times, accents)', [probe.missing, probe.thinks, probe.literal, probe.accents], [recProbe.missing, recProbe.thinks, recProbe.literal, recProbe.accents]);
      for (const id of ['cues_resolved', 'accent_hits', 'shown_early', 'think_clear', 'timing_literal', 'count_covered', 'summary_words']) {
        c = await check(id, ctx({ ...std(id), draw: 'none' }));
        const got = id === 'summary_words' ? c.data.all.length : c.r.count;
        same(tag + id + ' live: count and verdict', [got, c.r.pass], [R.es[rule[id]].n, R.es[rule[id]].status !== 'FAIL']);
      }
      c = await check('take_text', ctx({ ...std('take_text'), draw: 'none' }));
      same(tag + 'take_text live: TAKE_IN, TAKE_OUT', [c.data.take_in.length, c.data.take_out.length], [R.es.TAKE_IN.n, R.es.TAKE_OUT.n]);
      c = await check('overtext', ctx({ samples: R.labelsJson, overlap: { on: false }, sustained: { on: true } }));
      same(tag + 'overtext sustained live (PAGEOVER sustained, isolated)', [c.data.sustained.length, c.data.isolated.length], [R.pageover.sustained, R.pageover.isolated]);
    }

    // ---- 4. a short window, drawn by the engine over the film's plates
    if (!NODRAW) await drawn(f, R, rec, recBoxes, ctx, tag, raceAt);
  } finally {
    await H.close();
  }
}

// The first run of `n` samples of the series' record that were all drawn and that hold words lit on screen.
function drawnWindow(rec, n) {
  const S = rec.samples;
  const isDrawn = s => s.labels.some(l => l.lum);
  for (let i = 0; i + n <= S.length; i++) {
    const w = S.slice(i, i + n);
    if (w.every(isDrawn) && w.some(s => s.labels.some(l => l.kind === 'text' && l.lum && l.lum.top >= 0.22)) && w.some(s => s.labels.some(l => l.kind !== 'text' && l.lum))) return i;
  }
  for (let i = 0; i + n <= S.length; i++) if (S.slice(i, i + n).every(isDrawn)) return i;
  return -1;
}

async function drawn(f, R, rec, recBoxes, ctx, tag, avoid) {
  const N = 8;
  const i0 = drawnWindow(rec, N);
  if (!ok(tag + 'a window of ' + N + ' drawn samples exists in the series\' record', i0 >= 0)) return;
  const from = rec.samples[i0].t;
  const win = { from, to: from + N * rec.step - 1e-6 };
  const live = await PG.labelsPass(ctx({}), { ...win, plates: true });
  const part = rec.samples.slice(i0, i0 + N);
  same(tag + 'drawn window ' + from + ' to ' + (from + N * rec.step) + ' s: samples, frames drawn', [live.samples.length, live.drawn], [N, part.filter(s => s.labels.some(l => l.lum)).length]);
  // The picture carries film grain, which is random at every draw, so no two measurements of a label's light are the same.
  // Two runs of the engine on one window differ by up to 0.015 in top and mean and 0.05 in spread on a label 145 px wide
  // (e13_3.2, 97 s), and by up to 0.074 on a label 18 px wide and 4 px tall (e21_4.4 es, 1 s). The comparison has that room.
  const big = { n: 0, light: 0, spread: 0 };
  const small = { n: 0, light: 0, spread: 0 };
  let seenWorst = 0;
  let shape = true;
  for (const [k, s] of live.samples.entries()) {
    const r = part[k];
    if (s.plate !== r.plate || geometry(s.labels) !== geometry(r.labels)) shape = false;
    for (const [j, l] of s.labels.entries()) {
      const q = r.labels[j];
      if (!q || !!l.lum !== !!q.lum) {
        shape = false;
        continue;
      }
      if (!l.lum) continue;
      const side = Math.min(l.rect[2] - l.rect[0], l.rect[3] - l.rect[1]);
      const w = side >= 24 ? big : small;
      w.n++;
      w.light = Math.max(w.light, Math.abs(l.lum.top - q.lum.top), Math.abs(l.lum.mean - q.lum.mean));
      w.spread = Math.max(w.spread, Math.abs(l.lum.spread - q.lum.spread));
      seenWorst = Math.max(seenWorst, Math.abs((l.seen ?? 1) - (q.seen ?? 1)));
    }
  }
  ok(tag + 'drawn window: the same frames come from plates, the same labels are measured', shape);
  ok(tag + 'drawn window: light on ' + big.n + ' labels of 24 px or more as the series measured it (top and mean within 0.03, spread within 0.08)', big.light <= 0.03 && big.spread <= 0.08, 'largest differences ' + big.light.toFixed(3) + ' and ' + big.spread.toFixed(3));
  ok(tag + 'drawn window: light on ' + small.n + ' smaller labels (within 0.1: a few pixels of grain)', small.light <= 0.1 && small.spread <= 0.1, 'largest differences ' + small.light.toFixed(3) + ' and ' + small.spread.toFixed(3));
  ok(tag + 'drawn window: the depth test sees what the series saw (within 0.1)', seenWorst <= 0.1, 'largest difference ' + seenWorst.toFixed(2));
  // the three checks on the engine's own drawn samples against the same window of the series' samples
  const cutFile = P0.out(f.ep, f.lang, 'checks_test', 'window.labels.json');
  fs.mkdirSync(path.dirname(cutFile), { recursive: true });
  fs.writeFileSync(cutFile, JSON.stringify({ step: rec.step, plates: rec.plates, samples: part }));
  for (const id of ['labels_blank', 'inworld_legible', 'overtext']) {
    const base = id === 'overtext' ? { overlap: { on: false }, sustained: { on: false } } : std(id);
    const a = await check(id, ctx({ ...base, ...win, plates: true }));
    const b = await check(id, ctx({ ...base, samples: cutFile }));
    const pick = d => (id === 'labels_blank' ? [d.blank.map(x => x.id), d.sheets.map(x => x.id), d.covered.map(x => x.id)] : id === 'inworld_legible' ? [d.under.map(x => x.id), d.focus.map(x => x.id), d.words.map(x => [x.id, x.s, x.max])] : [d.over.map(x => x.text), d.notes.map(x => x.text)]);
    same(tag + 'drawn window: ' + id + ' on the engine\'s frames as on the series\' samples', [a.r.pass, a.r.count, pick(a.data)], [b.r.pass, b.r.count, pick(b.data)]);
  }
  // the ground behind page text: the first stretch the series called BRIGHT, or the window above
  const firstBright = recBoxes.list.find(x => x.what === 'BRIGHT');
  const b0 = firstBright ? Math.max(0, firstBright.from - 1) : from;
  const M = 6;
  const bwin = { from: b0, to: b0 + M * recBoxes.step - 1e-6 };
  const lb = await PG.boxesPass(ctx({}), { ...bwin, bright: true, plates: true });
  const recPart = recBoxes.samples.filter(s => s.t >= bwin.from - 1e-6 && s.t < bwin.to);
  const flag = S => S.map(s => [s.t, (s.bad || BX.judge(s.items, { ground: recBoxes.lum })).filter(x => x[0] === 'BRIGHT').map(x => x[1]).sort()]);
  same(tag + 'drawn window ' + b0 + ' to ' + (b0 + M * recBoxes.step) + ' s: the texts over a bright ground, moment by moment', flag(lb.samples), flag(recPart));
  let lumWorst = 0;
  for (const [k, s] of lb.samples.entries()) {
    const bad = BX.judge(s.items, { ground: recBoxes.lum }).filter(x => x[0] === 'BRIGHT');
    for (const x of bad) {
      const q = (recPart[k].bad || []).find(y => y[0] === 'BRIGHT' && y[1] === x[1]);
      if (q) lumWorst = Math.max(lumWorst, Math.abs(q[2] - x[2]));
    }
  }
  ok(tag + 'drawn window: the ground behind those texts as the series measured it (within 0.03)', lumWorst <= 0.03, 'largest difference ' + lumWorst.toFixed(3));
  if (R.es) await drawnProbe(f, R, ctx, tag, avoid);
}

// The probe, drawn as the series draws it, on the first two seconds where the series found in-world boxes near page text.
async function drawnProbe(f, R, ctx, tag, avoid) {
  const rec = json(R.probeJson);
  const K = 8;
  let i0 = -1;
  for (let i = 0; i + K <= rec.samples.length && i0 < 0; i++) {
    // not where the series measured a text in a stand-in font
    const w = rec.samples.slice(i, i + K);
    if (w.every(s => (s.worldBoxes || []).length) && !avoid.some(t => t > w[0].t - 1 && t < w[K - 1].t + 1)) i0 = i;
  }
  if (!ok(tag + 'a window of ' + K + ' probe samples with in-world boxes exists in the series\' record', i0 >= 0)) return;
  const win = { from: i0 * rec.step, to: (i0 + K) * rec.step - 1e-6 };
  const part = rec.samples.slice(i0, i0 + K);
  const round = v => +v.toFixed(1);
  const shape = S => S.map(s => ({
    t: +s.t.toFixed(3), shot: s.shot, footerTop: s.footerTop,
    items: s.items.map(i => [i.id, i.kind, i.text, i.shown, i.parts.map(q => [q.type, q.b.map(round)])]),
    world: (s.world || []).map(w => w.id),
    worldBoxes: (s.worldBoxes || []).map(w => [w.id, w.kind, w.text, w.b.map(round)]),
  }));
  for (const draw of ['all', 'needed']) {
    const live = await PR.probePass(ctx({}), { ...win, draw });
    same(tag + 'drawn probe window ' + win.from + ' to ' + (win.from + K * rec.step) + ' s, draw «' + draw + '»: every text with its backings, the in-world words and boxes', shape(live.samples), shape(part));
    same(tag + 'drawn probe window, draw «' + draw + '»: frames drawn', live.drawn, K);
  }
  const cutFile = P0.out(f.ep, f.lang, 'checks_test', 'window.probe.json');
  fs.writeFileSync(cutFile, JSON.stringify({ ...rec, samples: part, boundaries: [] }));
  const a = await check('caption_over_world', ctx({ ...win, draw: 'all' }));
  const b = await check('caption_over_world', ctx({ samples: cutFile }));
  same(tag + 'drawn probe window: caption_over_world on the engine\'s frames as on the series\' samples', a.report.findings, b.report.findings);
}

// ---- the failures and the refusals: every check made to fail on purpose
async function failures() {
  process.stderr.write('\n== failures, on e13_3.2 en with samples made up for the purpose\n');
  const ep = 'e13_3.2';
  const lang = 'en';
  const noPage = () => {
    throw new Error('this case must not touch the page');
  };
  const ctx = (params, page = noPage) => ({ P: P0, ep, lang, params, page });
  const T = json(path.join(P0.ep(ep), lang, 'time.json'));
  const SC = json(path.join(P0.ep(ep), lang, 'script.json'));
  const dir = P0.out(ep, lang, 'checks_test');
  fs.mkdirSync(dir, { recursive: true });
  const put = (name, data) => {
    const f = path.join(dir, name);
    fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data));
    return f;
  };
  const take = T.lines.find(l => l.id === 's03c');     // «Without approval, you don't have answers to those three questions.»
  const mid = Math.round((take.start + 1) * 2) / 2;
  const times = [mid, mid + 0.5, mid + 1, mid + 1.5];
  const cam = { fov: 30, focus: 1.4, fstop: 2.8 };
  const lum = { top: 0.8, mean: 0.7, spread: 0.02 };
  const sample = (t, texts, labels) => ({ t, shot: 'made_up', plate: false, title: false, texts, cam, labels });

  // pace
  let c = await check('pace', ctx({ wpm_max: 50, median_gap_min: 5 }));
  ok('pace fails when the film is faster than the standard allows', !c.r.pass && c.r.count === 2 && c.r.findings.length === 2, c.r.detail.slice(0, 80));
  const fast = { total: 10, lines: [0, 1, 2, 3, 4, 5].map(i => ({ id: 't' + i, text: 'one two three four five six', start: i * 1.5, end: i * 1.5 + 1.4, words: [] })) };
  const M = require(path.join(ENGINE, 'checks', 'pace.cjs')).measure(fast, require(path.join(ENGINE, 'checks', 'pace.cjs')).DEFAULTS);
  same('pace on a made-up rushed film: all five rules fail', M.rules.map(r => r.ok), [false, false, false, false, false]);

  // labels_blank: a blank card lit for 2 s, then waived
  const blankLabel = { id: 'tray/paper 60x90', kind: 'plain', mat: 'paper', mode: null, size_m: [0.0003, 0.06, 0.09], rect: [900, 500, 1000, 560], depth: 1.2, infrac: 1, lum, seen: 1 };
  const fBlank = put('blank.json', { step: 0.5, plates: false, samples: times.map(t => sample(t, [], [blankLabel])) });
  c = await check('labels_blank', ctx({ samples: fBlank }));
  ok('labels_blank fails on a card with no texture that is lit and seen for 2 s', !c.r.pass && c.r.count === 1 && /BLANK/.test(c.r.findings[0]), c.r.findings[0]);
  const fWaive = put('waivers.json', { blank_ok: { 'tray/paper': 'blank on purpose in this test' } });
  c = await check('labels_blank', ctx({ samples: fBlank, waivers_file: fWaive }));
  ok('labels_blank passes when the episode waives that label with a reason', c.r.pass && c.r.count === 0);
  c = await check('labels_blank', ctx({ samples: put('blank_short.json', { step: 0.5, plates: false, samples: times.slice(0, 1).map(t => sample(t, [], [blankLabel])) }) }));
  ok('labels_blank does not count a label blank for half a second', c.r.pass);

  // inworld_legible: words the voice is saying, too small; then echoed by the page; then large but out of focus; then hidden
  const run = (em, coc, seen = 1) => ({ id: 'plate3', kind: 'text', mat: 'brass', mode: 'engrave', size_m: [0, 0.1, 0.3], runs: [{ s: 'THREE QUESTIONS', em, at: [960, 540], depth: 2, coc, rect: [800, 520, 1120, 560] }], rect: [800, 520, 1120, 560], depth: 2, infrac: 1, lum, seen });
  const fSmall = put('small.json', { step: 0.5, plates: false, samples: times.map(t => sample(t, [], [run(20, 0)])) });
  c = await check('inworld_legible', ctx({ samples: fSmall }));
  ok('inworld_legible fails on words the voice is saying at em 20 px with no page echo', !c.r.pass && c.r.count === 1 && /UNDER/.test(c.r.findings[0]), c.r.findings[0].slice(0, 110));
  const echo = { kind: 'key', text: 'three questions', shown: 'three questions', done: true, op: 1, b: [100, 100, 600, 160], size: 56 };
  c = await check('inworld_legible', ctx({ samples: put('echo.json', { step: 0.5, plates: false, samples: times.map(t => sample(t, [echo], [run(20, 0)])) }) }));
  ok('inworld_legible passes when a page text carries the same words', c.r.pass);
  c = await check('inworld_legible', ctx({ samples: put('blur.json', { step: 0.5, plates: false, samples: times.map(t => sample(t, [], [run(60, 20)])) }) }));
  ok('inworld_legible fails on the same words large but with a 20 px blur circle', !c.r.pass && /FOCUS/.test(c.r.findings[0]), c.r.findings[0].slice(0, 110));
  c = await check('inworld_legible', ctx({ samples: fSmall, floor_world: 18 }));
  ok('inworld_legible passes when the standard lowers the floor under the letters', c.r.pass);
  const fHidden = put('hidden.json', { step: 0.5, plates: false, samples: times.map(t => sample(t, [], [run(60, 0, 0.2)])) });
  c = await check('labels_blank', ctx({ samples: fHidden }));
  ok('labels_blank lists words hidden while the voice names them, and passes (the series has no such rule)', c.r.pass && c.data.covered.length === 1);
  c = await check('labels_blank', ctx({ samples: fHidden, covered_counts: true }));
  ok('labels_blank fails on them when the standard says covered words count', !c.r.pass && c.r.count === 1 && /COVERED/.test(c.r.findings[0]));

  // overtext: a key line across lit in-world words for two samples; for one sample only; two page texts on each other
  const across = { kind: 'pin', text: 'RETENTION', shown: 'RETENTION', done: true, op: 1, b: [820, 510, 1000, 570], size: 44 };
  c = await check('overtext', ctx({ samples: put('over.json', { step: 0.5, plates: false, samples: times.slice(0, 2).map(t => sample(t, [across], [run(60, 0)])) }), overlap: { on: false } }));
  ok('overtext fails on a page text across lit in-world words for two samples running', !c.r.pass && c.r.count === 1 && /OVER/.test(c.r.findings[0]), c.r.findings[0].slice(0, 110));
  c = await check('overtext', ctx({ samples: put('over1.json', { step: 0.5, plates: false, samples: [sample(times[0], [across], [run(60, 0)]), sample(times[1], [], [run(60, 0)])] }), overlap: { on: false } }));
  ok('overtext lists a single-sample crossing as a note and passes', c.r.pass && c.data.notes.length === 1);
  const item = (id, text, b, size = 56, kind = 'key') => ({ id, kind, text, shown: text, parts: [{ type: 'text', b }], glyphs: [b], op: 1, size });
  const fClash = put('clash.json', { step: 0.5, samples: times.map(t => ({ t, id: 'made_up', items: [item(1, 'One line', [100, 100, 700, 160]), item(2, 'Another line', [400, 130, 900, 190])] })) });
  c = await check('overtext', ctx({ samples: put('none.json', { step: 0.5, plates: false, samples: [] }), overlap: { samples: fClash }, sustained: { on: true, samples: fClash } }));
  ok('overtext fails on two page texts whose letters share the same place (overlap and lasting collision)', !c.r.pass && c.data.overlap.length === 1 && c.data.sustained.length === 1, c.r.findings.join(' | ').slice(0, 120));

  // page_legible: a small list line, a text at the edge
  const fEdge = put('edge.json', { step: 0.5, samples: times.map(t => ({ t, id: 'made_up', items: [item(1, 'A small list line', [200, 300, 700, 340], 40, 'item'), item(2, 'At the edge', [5, 500, 400, 560])] })) });
  c = await check('page_legible', ctx({ samples: fEdge, bright: false }));
  ok('page_legible fails on a 40 px list line and on a text 5 px from the edge', !c.r.pass && c.r.count === 2 && c.data.small.length === 1 && c.data.edge.length === 1, c.r.detail.slice(0, 60));
  c = await check('page_legible', ctx({ samples: fEdge, bright: false, floor_list: 39.5, edge_margin: 4 }));
  ok('page_legible passes when the standard allows that size and that margin', c.r.pass);

  // big_text_spoken, chapter_early, count_consistent on made-up type
  const head = (text, kind = 'headline', size = 110) => ({ kind, text, shown: text, done: true, op: 1, b: [150, 140, 1500, 280], size });
  c = await check('big_text_spoken', ctx({ samples: put('large.json', { step: 0.5, plates: false, samples: times.map(t => sample(t, [head('Words the voice never says here.')], [])) }) }));
  ok('big_text_spoken fails on a headline the voice does not say', !c.r.pass && c.r.count === 1, c.r.findings[0].slice(0, 100));
  c = await check('big_text_spoken', ctx({ samples: put('large_ok.json', { step: 0.5, plates: false, samples: times.map(t => sample(t, [head(take.text)], [])) }) }));
  ok('big_text_spoken passes on a headline that is the take being said', c.r.pass && c.data.of === 1);
  // a text of the script that belongs to one section only, whose part does not open the film: a marker for that part
  const { norm } = require(path.join(ENGINE, 'checks', '_series', 'common.cjs'));
  const partOf = s => T.lines.findIndex(l => l.part === 's' + String(s.n).padStart(2, '0'));
  let sec = null;
  let marker = null;
  for (const s of SC.sections) {
    for (const x of s.texto || []) {
      if (!sec && x && partOf(s) > 0 && SC.sections.find(q => (q.texto || []).some(y => norm(y) === norm(x))) === s) {
        sec = s;
        marker = x;
      }
    }
  }
  const prev = T.lines[partOf(sec) - 1];
  c = await check('chapter_early', ctx({ samples: put('early.json', { step: 0.5, plates: false, samples: [sample(prev.end - 1, [head(marker, 'chapcard', 60)], [])] }) }));
  ok('chapter_early fails on a marker shown a second before the last take of the part before ends', !c.r.pass && c.r.count === 1, c.r.findings[0].slice(0, 110));
  c = await check('chapter_early', ctx({ samples: put('early_ok.json', { step: 0.5, plates: false, samples: [sample(prev.end + 0.1, [head(marker, 'chapcard', 60)], [])] }) }));
  ok('chapter_early passes on the same marker shown after it', c.r.pass);
  c = await check('count_consistent', ctx({ samples: put('count.json', { step: 0.5, plates: false, samples: times.slice(0, 2).map(t => sample(t, [head('QUESTION 2 OF 5 · THE DATA', 'mono', 50)], [])) }) }));
  ok('count_consistent fails on «QUESTION 2 OF 5» while the voice says «three questions»', !c.r.pass && c.r.count === 1, c.r.findings[0].slice(0, 120));

  // the probe's rules on a made-up probe
  const cap = (id, text, o = {}) => ({ id, kind: 'key', text, shown: text, parts: [{ type: 'text', b: [100, 700, 900, 760] }], glyphs: [[100, 700, 900, 760]], op: 1, size: 56, think: false, big: false, footer: false, ...o });
  const pause = [take.end + 0.3, take.end + 8.3];
  const probe = {
    ep, lang, step: 0.25,
    samples: [0, 0.25, 0.5, 0.75].map(d => ({ t: pause[0] + d, shot: 'made_up', items: [cap(7, 'A caption left on in the pause'), cap(8, 'PART 9 OF 4')], world: [], worldBoxes: [] })),
    boundaries: [], missing: ['a phrase with no cue'], thinks: [pause], literal: ['shots_a.js:12 at 14.5'],
    accents: [{ text: 'A headline', tokens: ['absent'], hits: [] }],
  };
  const fProbe = put('probe.json', probe);
  c = await check('cues_resolved', ctx({ samples: fProbe }));
  ok('cues_resolved fails on a cue phrase the cue table does not give', !c.r.pass && c.r.count === 1);
  c = await check('cues_resolved', ctx({ samples: fProbe, waivers_file: put('nonverbal.json', { nonverbal: { 'a phrase with no cue': 'a sound, not a word' } }) }));
  ok('cues_resolved passes when the episode declares that cue wordless', c.r.pass);
  c = await check('timing_literal', ctx({ samples: fProbe }));
  ok('timing_literal fails on a moment written as a number', !c.r.pass && /shots_a\.js:12 at 14\.5/.test(c.r.findings[0]));
  c = await check('think_clear', ctx({ samples: fProbe }));
  ok('think_clear fails on a caption left on during the pause', !c.r.pass && c.r.count === 2, c.r.findings[0].slice(0, 90));
  c = await check('count_covered', ctx({ samples: fProbe, tables: { nouns: ['part'], of_word: 'of', numbers: 'zero one two three four five six seven eight nine ten'.split(' '), ones: ['a', 'an'], ordinal_stems: '- first second third fourth'.split(' '), ordinal_strip: '$^', plurals: {}, skip_text: '\\bmodule\\b.*\\bvideo\\b' } }));
  ok('count_covered fails on a marker whose number is over its total («PART 9 OF 4»), with English tables', !c.r.pass && c.r.findings.some(x => /invalid marker/.test(x)), c.r.findings[0]);
  c = await check('accent_hits', ctx({ samples: fProbe }));
  ok('accent_hits lists an accent word that is not in its headline, and passes (the series only lists it)', c.r.pass && c.r.count === 1 && /^NOTE/.test(c.r.detail));
  c = await check('accent_hits', ctx({ samples: fProbe, blocks: true }));
  ok('accent_hits fails on it when the standard says it blocks', !c.r.pass && c.r.count === 1);
  c = await check('take_text', ctx({ samples: fProbe, blocks: true }));
  ok('take_text fails, when it blocks, on takes whose words never show', !c.r.pass && c.data.take_in.length === T.lines.length, c.r.detail);
  const recap = T.lines.find(l => l.recap) || null;
  const sumProbe = { ...probe, samples: T.lines.map(l => ({ t: l.start + 0.25, shot: 'made_up', items: [cap(9, 'Something else entirely')], world: [], worldBoxes: [] })), thinks: [] };
  const fSum = put('summary.json', sumProbe);
  c = await check('summary_words', ctx({ samples: fSum, section_titles: '.' }));
  const nSum = c.data.all.length;
  ok('summary_words fails when a summary\'s captions are not the voice\'s words', !c.r.pass && nSum > 0 && c.r.count === nSum, c.r.detail + (recap ? '' : ' (every section taken as a summary)'));
  const fTxt = put('waivers.txt', T.lines.map(l => l.id + ' waived in this test').join('\n') + '\n');
  c = await check('summary_words', ctx({ samples: fSum, section_titles: '.', take_waivers: fTxt }));
  ok('summary_words passes when every such take is waived with a reason', c.r.pass && c.data.all.length === nSum);
  c = await check('summary_words', ctx({ samples: fSum, section_titles: '.', blocks: false }));
  ok('summary_words only lists when the standard says it does not block (a traced film)', c.r.pass && c.r.count === nSum);

  // the probe's instrumenting of sources
  const src = "const a = { at: 12.5, out: 3 };\nconst b = { at: es ? 4 : 14, out: line('s01a').end };\n// at: 99\nconst c = 'at: 77';\n";
  const ins = PR.instrument(src, 'x.js');
  ok('the probe wraps a bare time over 5 s (12.5, and the 14 of a choice), not 3, 4, a comment or a string',
    ins.includes('"x.js:1 at 12.5"') && ins.includes('"x.js:2 at 14"') && !/"x\.js:\d+ (at|out) (3|4|99|77)"/.test(ins), ins.split('\n')[1].slice(0, 80));

  // a language switched off, a language's own params
  c = await check('pace', ctx({ langs: ['es'], wpm_max: 1 }));
  ok('a check the standard gives to other languages only is not run and passes', c.r.pass && c.r.count === 0 && /not run for en/.test(c.r.detail), c.r.detail);
  c = await check('pace', ctx({ wpm_max: 500, by_lang: { en: { wpm_max: 1 } } }));
  ok('params.by_lang lays a language\'s own threshold over the others', !c.r.pass && c.r.count === 1);

  // failures: a missing episode, a missing samples file, a missing spoken list
  const thrown = async run => {
    try {
      await run();
      return null;
    } catch (e) {
      return e;
    }
  };
  let threw = await thrown(() => check('pace', { P: P0, ep: 'e99_none', lang: 'en', params: {}, page: noPage }));
  ok('a check on an episode with no time.json throws (the gate reports a failure, not a pass)', threw && /no time\.json/.test(threw.message), threw && threw.message.slice(0, 80));
  threw = await thrown(() => check('labels_blank', ctx({ samples: path.join(dir, 'not there.json') })));
  ok('a check told to judge a samples file that is not there throws', !!threw);
  threw = await thrown(() => check('labels_blank', ctx({ samples: put('wrong.json', { hello: 1 }) })));
  ok('a check told to judge a file that holds no samples throws', threw && /not a samples file/.test(threw.message));
  c = await check('spoken_coverage', ctx({ spoken_file: 'no such list.json' }));
  ok('spoken_coverage fails when the episode has no spoken list', !c.r.pass && c.r.count === T.lines.length, c.r.detail.slice(0, 70));
}

// What a careless standard, a crashed process or a hostile file would hand a check. Nothing here opens the page.
async function careless() {
  process.stderr.write('\n== careless params, broken files, names that are paths (no page)\n');
  const ep = 'e13_3.2';
  const lang = 'en';
  const noPage = () => {
    throw new Error('this case must not touch the page');
  };
  const ctx = (params, o = {}) => ({ P: P0, ep, lang, params, page: noPage, ...o });
  const T = json(path.join(P0.ep(ep), lang, 'time.json'));
  const dir = P0.out(ep, lang, 'checks_test');
  fs.mkdirSync(dir, { recursive: true });
  const put = (name, data) => {
    const f = path.join(dir, name);
    fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data));
    return f;
  };
  // a check that throws is a check the gate reports as a tool error («the check could not run»): never a pass
  const throws = async (name, re, id, c) => {
    let e = null;
    let r = null;
    try {
      r = await check(id, c);
    } catch (x) {
      e = x;
    }
    ok(name, e && re.test(e.message), e ? e.message.split('\n')[0].slice(0, 110) : 'it returned pass ' + (r && r.r.pass) + ': ' + (r && r.r.detail.slice(0, 80)));
  };

  // params
  await throws('a param the check does not know is an error, not a default kept in silence', /unknown param «wpm_maxx»/, 'pace', ctx({ wpm_maxx: 10 }));
  await throws('a param of the wrong kind is an error (a text where a number belongs)', /«wpm_max».*must be a number/, 'pace', ctx({ wpm_max: 'fast' }));
  await throws('  and so is null where a number belongs', /«wpm_max».*must be a number/, 'pace', ctx({ wpm_max: null }));
  await throws('  and a text where seconds belong, which would make a label never count', /«min_dur».*must be a number/, 'labels_blank', ctx({ min_dur: 'long' }));
  await throws('a param of a language is read as strictly as the others', /unknown param «wpm» in by_lang\.es/, 'pace', ctx({ by_lang: { es: { wpm: 1 } } }));
  await throws('by_lang that is not an object is an error', /«by_lang».*must be an object/, 'pace', ctx({ by_lang: 'en' }));
  await throws('a step of 0 is refused before the page is touched (it would never end)', /«step».*must be over 0/, 'chapter_early', ctx({ step: 0 }));
  await throws('  a negative step too', /«step».*must be over 0/, 'spoken_coverage', ctx({ step: -0.25 }));
  await throws('  and a step that is a text', /«step».*must be a number/, 'big_text_spoken', ctx({ step: '0.5' }));
  await throws('  and a step of 0 for the page-text pass inside overtext', /«step» in overlap must be over 0/, 'overtext', ctx({ overlap: { step: 0 } }));
  await throws('a window that holds no moment is an error, not a pass on nothing (to under from)', /«to».*must be over «from»/, 'big_text_spoken', ctx({ from: 30, to: 10 }));
  await throws('  a window past the film\'s end too', /no moment of the film to look at/, 'big_text_spoken', ctx({ from: 99999 }));
  await throws('  and a «to» that is a text', /«to».*must be null or a number/, 'count_consistent', ctx({ to: 'abc' }));
  await throws('overtext: «overlap» must be an object (false would have left it on)', /«overlap».*must be an object/, 'overtext', ctx({ overlap: false }));
  await throws('overtext: a param «overlap» does not know is an error', /unknown param «stepp» in overlap/, 'overtext', ctx({ overlap: { stepp: 1 } }));
  await throws('the probe: «draw» must be all, needed or none', /«draw» must be one of all, needed, none/, 'caption_over_world', ctx({ draw: 'ALL' }));
  let c = await check('pace', ctx({ langs: 'es', wpm_max: 1 }));
  ok('langs given as one code, not a list, still switches the check off for the other languages', c.r.pass && /not run for en/.test(c.r.detail), c.r.detail);
  ok('  and its report says so too (the report of an earlier run, when it still ran, is not left to be read as this one\'s)', /not run for en/.test(c.report.detail || ''), c.report.detail);
  c = await check('pace', ctx({ _why: 'a comment in the standard', wpm_max: 500 }));
  ok('a param whose name starts with an underscore is a comment', c.r.pass);
  c = await check('pace', ctx(null));
  ok('no params at all means the defaults', c.r.pass);
  const passes = [PG.labelsPass, PG.boxesPass, PR.probePass];
  for (const [i, pass] of passes.entries()) {
    let e = null;
    try {
      await pass(ctx({}), { step: 0 });
    } catch (x) {
      e = x;
    }
    ok('a pass called by hand with a step of 0 refuses too (' + ['labels', 'boxes', 'probe'][i] + ')', e && /step between samples must be a number over 0/.test(e.message), e && e.message.slice(0, 80));
  }

  // names that are paths: nothing may be written outside <work>/<ep>/<lang>/checks
  const strayDir = path.join(P0.work, '..', 'episodes');   // where <work>/../episodes/<ep> would have put the report
  const strayBefore = fs.existsSync(strayDir);
  await throws('an episode given as a path is refused (its report would land outside the work folder)', /not the name of an episode/, 'pace', ctx({}, { ep: '../episodes/' + ep }));
  await throws('a language given as a path is refused', /not the name of a language/, 'pace', ctx({}, { lang: '../' + ep + '/' + lang }));
  await throws('an episode that is not a text is refused', /not the name of an episode/, 'pace', ctx({}, { ep: undefined }));
  ok('nothing was written beside the work folder', fs.existsSync(strayDir) === strayBefore, strayDir);
  const C0 = require(path.join(ENGINE, 'checks', '_series', 'common.cjs'));
  let refused = null;
  try {
    C0.reportDir({ P: { work: P0.work, out: () => path.join(P0.work, '..', 'elsewhere') }, ep, lang });
  } catch (x) {
    refused = x;
  }
  ok('a report folder outside the work folder is refused, and not made', refused && /only write under the work folder/.test(refused.message) && !fs.existsSync(path.join(P0.work, '..', 'elsewhere')));

  // the spoken list: broken files and entries that say nothing
  await throws('a spoken list cut short (a crash while it was written) is an error that names the file', /not JSON .*spoken cut\.json/, 'spoken_coverage', ctx({ spoken_file: put('spoken cut.json', JSON.stringify(json(path.join(P0.ep(ep), lang, 'spoken.json'))).slice(0, 300)) }));
  await throws('an empty spoken list file is an error', /not JSON/, 'spoken_coverage', ctx({ spoken_file: put('spoken empty.json', '') }));
  await throws('a spoken list that is an object, not a list, is an error', /not a list of entries/, 'spoken_coverage', ctx({ spoken_file: put('spoken object.json', { take: 's01a' }) }));
  await throws('a spoken list of things that are not entries is an error', /not a list of entries/, 'spoken_coverage', ctx({ spoken_file: put('spoken nulls.json', [null, 3, 'x']) }));
  const allNone = T.lines.map(l => ({ take: l.id, none: 'declared so for this test' }));
  c = await check('spoken_coverage', ctx({ spoken_file: put('spoken bom.json', '\uFEFF' + JSON.stringify(allNone)) }));
  ok('a spoken list saved with a byte order mark is read (and a list of «none» with reasons needs no page)', c.r.pass && c.data.none.length === T.lines.length, c.r.detail);
  const saysNothing = [
    ['an entry with neither «show» nor «none»', { item: 'x' }, /neither a «show» string nor a «none»/],
    ['a «none» with an empty reason', { none: '' }, /«none» has no reason/],
    ['a «none» that is true, not a reason', { none: true }, /«none» has no reason/],
    ['an empty «show»', { item: 'x', show: '' }, /«show» is not an on-screen string/],
    ['a «show» that is an empty list', { item: 'x', show: [] }, /«show» is not an on-screen string/],
    ['a «show» that is a number', { item: 'x', show: 5 }, /«show» is not an on-screen string/],
    ['a «by» that is a text', { item: 'x', show: 'words', by: 'soon' }, /«by» is not a number/],
  ];
  for (const [what, entry, re] of saysNothing) {
    const list = [{ take: T.lines[0].id, ...entry }, ...allNone.slice(1)];
    c = await check('spoken_coverage', ctx({ spoken_file: put('spoken nothing.json', list) }));
    ok('spoken_coverage fails on ' + what + ' (it would excuse its take without a word)', !c.r.pass && c.r.count === 1 && re.test(c.r.findings[0]) && c.data.none.length === T.lines.length - 1, c.r.findings[0]);
  }
  c = await check('spoken_coverage', ctx({ spoken_file: put('spoken notake.json', [{ none: 'no take named' }, ...allNone]) }));
  ok('spoken_coverage fails on an entry that names no take', !c.r.pass && c.r.count === 1 && /names no take/.test(c.r.findings[0]));
  c = await check('spoken_coverage', ctx({ spoken_file: put('spoken proto.json', [{ take: 'constructor', none: 'a take named like a built-in' }, { take: '__proto__', none: 'and another' }, ...allNone]) }));
  ok('entries for takes named «constructor» and «__proto__» are entries for takes that do not exist, not a crash', !c.r.pass && c.data.unknown.join() === 'constructor,__proto__', c.r.detail.slice(-70));
  const many = [...allNone];
  for (let i = 0; i < 5000; i++) many.push({ take: 'zz' + i, none: 'x'.repeat(200) });
  c = await check('spoken_coverage', ctx({ spoken_file: put('spoken long.json', many) }));
  ok('a very long broken list: all 5000 findings counted, 20 handed to the gate, the rest in the report file', !c.r.pass && c.r.count === 5000 && c.r.findings.length === 20 && c.report.findings.length === 5000);

  // the film's own files
  let made = 0;
  const filmOf = files => {
    const root = path.join(dir, 'made up project \u00f1 ' + (++made));   // a space and a letter outside ASCII in the path
    fs.mkdirSync(path.join(root, 'episodes', 'e00_x', 'en'), { recursive: true });
    fs.writeFileSync(path.join(root, 'episodes', 'e00_x', 'episode.js'), '');
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(root, 'episodes', 'e00_x', 'en', name), text);
    return { P: lib.project({ project: root, work: path.join(root, 'out') }), ep: 'e00_x', lang: 'en', params: {}, page: noPage };
  };
  const script = JSON.stringify({ sections: [] });
  await throws('an episode with no takes (an empty time.json) is an error', /has no takes/, 'pace', filmOf({ 'time.json': JSON.stringify({ total: 10, lines: [] }), 'script.json': script }));
  await throws('a time.json cut short is an error that names the file', /not JSON .*time\.json/, 'pace', filmOf({ 'time.json': '{"total": 10, "lines": [{"id": "s0', 'script.json': script }));
  await throws('a take without its times is an error', /a take without \{ id, text, start, end \}/, 'pace', filmOf({ 'time.json': JSON.stringify({ total: 10, lines: [{ id: 's01a', text: 'Words.' }] }), 'script.json': script }));
  await throws('a film without a length is an error', /gives the film no length/, 'pace', filmOf({ 'time.json': JSON.stringify({ lines: [{ id: 's01a', text: 'Words.', start: 0, end: 1 }] }), 'script.json': script }));
  await throws('a language the episode does not have is an error', /no time\.json for e13_3\.2 fr/, 'pace', ctx({}, { lang: 'fr' }));

  // waivers
  const lum = { top: 0.8, mean: 0.7, spread: 0.02 };
  const blank = { id: 'tray/paper 60x90', kind: 'plain', mat: 'paper', mode: null, size_m: [0.0003, 0.06, 0.09], rect: [900, 500, 1000, 560], depth: 1.2, infrac: 1, lum, seen: 1 };
  const fBlank = put('careless blank.json', { step: 0.5, plates: false, samples: [10, 10.5, 11, 11.5].map(t => ({ t, shot: 'made_up', plate: false, title: false, texts: [], cam: { fov: 30, focus: 1.4, fstop: 2.8 }, labels: [blank] })) });
  for (const [what, value] of [['an empty reason', ''], ['no reason (null)', null], ['a reason that is true', true]]) {
    c = await check('labels_blank', ctx({ samples: fBlank, waivers_file: put('careless waiver.json', { blank_ok: { 'tray/paper': value } }) }));
    ok('labels_blank does not waive a label with ' + what + ', and says the waiver was ignored', !c.r.pass && c.r.count === 1 && /waivers ignored for want of a reason: 1/.test(c.r.detail) && c.report.listed.some(x => /waiver ignored/.test(x)), c.r.detail.slice(-90));
  }
  c = await check('labels_blank', ctx({ samples: fBlank, waivers_file: put('careless waiver.json', { blank_ok: ['tray/paper'] }) }));
  ok('labels_blank does not take a list of ids for waivers', !c.r.pass && c.r.count === 1);
  c = await check('inworld_legible', ctx({ samples: fBlank, waivers_file: put('careless waiver.json', { read_ok: [{ id: 'plate3' }, { id: 'plate3', span: [0, 9], reason: '' }] }) }));
  ok('inworld_legible ignores a read_ok without a span or a reason, and does not crash on it', c.r.pass && /waivers ignored for want of a reason: 2/.test(c.r.detail), c.r.detail.slice(-60));
  await throws('a waivers file cut short is an error that names the file', /not JSON .*careless waiver\.json/, 'labels_blank', ctx({ samples: fBlank, waivers_file: put('careless waiver.json', '{"blank_ok": {"tray') }));
  await throws('a waivers file that is a list is an error', /waivers file is not an object/, 'labels_blank', ctx({ samples: fBlank, waivers_file: put('careless waiver.json', '[]') }));

  // samples files
  c = await check('labels_blank', ctx({ samples: fBlank }));
  ok('a verdict on a samples file says so in its detail (it did not look at the page)', /JUDGED FROM A SAMPLES FILE, not the page \(careless blank\.json\)/.test(c.r.detail), c.r.detail.slice(-80));
  await throws('samples that name another film are refused', /are those of e02_1\.2 es, not of e13_3\.2 en/, 'labels_blank', ctx({ samples: put('careless other.json', { ep: 'e02_1.2', lang: 'es', step: 0.5, samples: [] }) }));
  await throws('samples that run past the film\'s end are refused (another film\'s, or an older cut\'s)', /they are not this film's/, 'labels_blank', ctx({ samples: put('careless long.json', { step: 0.5, samples: [{ t: T.total + 60, texts: [], labels: [] }] }) }));
  await throws('samples cut short are an error that names the file', /not JSON .*careless cut\.json/, 'inworld_legible', ctx({ samples: put('careless cut.json', fs.readFileSync(fBlank, 'utf8').slice(0, 200)) }));
  await throws('samples without their labels are not a samples file', /not a samples file/, 'labels_blank', ctx({ samples: put('careless shape.json', { step: 0.5, samples: [{ t: 1 }] }) }));
  await throws('a probe file without items is not a probe file', /not a probe file/, 'think_clear', ctx({ samples: put('careless probe.json', { step: 0.25, samples: [{ t: 1 }] }) }));

  // a made-up film in a folder with a space and a letter outside ASCII: the check runs and reports under that work folder
  const tiny = filmOf({
    'time.json': JSON.stringify({ total: 20, lines: [{ id: 's01a', text: 'One two three.', start: 1, end: 3 }, { id: 's01b', text: 'Four five six.', start: 6, end: 8 }] }),
    'script.json': script,
  });
  c = await check('pace', tiny);
  const tinyReport = path.join(tiny.P.work, 'e00_x', 'en', 'checks', 'pace.json');
  ok('a project in a folder with a space and an «\u00f1»: the check runs and its report is under that work folder', c.r.pass && fs.existsSync(tinyReport) && tinyReport.includes('\u00f1'), tinyReport);

  // A report is written whole or not at all: beside itself under another name, then renamed. So a reader never finds half
  // of it, and a write that stops halfway (a crash, a full disk) leaves the report that was there.
  const realWrite = fs.writeFileSync;
  const written = [];
  fs.writeFileSync = (file, ...rest) => {
    written.push(String(file));
    return realWrite(file, ...rest);
  };
  try {
    c = await check('pace', tiny);
  } finally {
    fs.writeFileSync = realWrite;
  }
  ok('a report is never written in place: every write goes to a temporary name that is then renamed',
    written.length === 2 && written.every(f => f.endsWith('.tmp')) && json(tinyReport).pass === true, written.map(f => path.basename(f)).join(' '));
  const kept = read(tinyReport);
  fs.writeFileSync = (file, text, ...rest) => {
    realWrite(file, String(text).slice(0, 40), ...rest);
    throw new Error('the disk is full (made up for this test)');
  };
  let crashed = null;
  try {
    await check('pace', tiny);
  } catch (e) {
    crashed = e;
  } finally {
    fs.writeFileSync = realWrite;
  }
  ok('a write that stops halfway leaves the report that was there, whole, and no temporary file',
    !!crashed && read(tinyReport) === kept && !fs.readdirSync(path.dirname(tinyReport)).some(n => n.endsWith('.tmp')), crashed ? crashed.message : 'the write did not stop');

  // four processes write the same report at once, twenty times each: all end well, the report left is whole, and no
  // temporary file stays behind
  const { spawn } = require('child_process');
  const writer = `
    const lib = require(${JSON.stringify(path.join(ENGINE, 'tools', 'lib.cjs'))});
    const pace = require(${JSON.stringify(path.join(ENGINE, 'checks', 'pace.cjs'))});
    const P = lib.project({ project: process.argv[1], work: process.argv[2] });
    (async () => {
      for (let i = 0; i < 20; i++) await pace.run({ P, ep: 'e00_x', lang: 'en', params: {} });
    })().catch(e => { process.stderr.write(String(e && e.message)); process.exit(1); });`;
  const exits = await Promise.all([0, 1, 2, 3].map(() => new Promise(resolve => {
    const child = spawn(process.execPath, ['-e', writer, path.dirname(tiny.P.episodes), tiny.P.work], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    child.stderr.on('data', d => process.stderr.write('  writer: ' + String(d).slice(0, 200) + '\n'));
    child.on('close', resolve);
  })));
  const reports = fs.readdirSync(path.dirname(tinyReport));
  let whole = true;
  try {
    JSON.parse(read(tinyReport));
  } catch (e) {
    whole = false;
  }
  ok('four processes writing one report at once: all end well, the report left is whole, no temporary file is left',
    exits.every(x => x === 0) && whole && !reports.some(n => n.endsWith('.tmp')), 'exits ' + exits.join(' '));
}

// spoken_coverage on a take whose entry also accepts in-world words («world»: true): the only path of that check that draws
// frames (it reads the words of in-world textures, tests them against the depth of the set and reads their light). None of
// the three films above has such an entry. Twelve frames are drawn, so it runs only when asked: --world.
async function worldEntry() {
  process.stderr.write('\n== spoken_coverage on an entry that accepts in-world words (e20_4.3 en, take s01b)\n');
  const ep = 'e20_4.3';
  const lang = 'en';
  const take = 's01b';
  const T = json(path.join(P0.ep(ep), lang, 'time.json'));
  const own = json(path.join(P0.ep(ep), lang, 'spoken.json')).filter(e => e.take === take);
  const rec = json(path.join(SERIES_OUT, ep, 'gate', 'spoken.json'));
  if (!ok('the series recorded that take for ' + ep + ' ' + lang + ', with an entry that accepts in-world words', rec.ep === ep && rec.lang === lang && own.some(e => e.world))) return;
  const rest = T.lines.filter(l => l.id !== take).map(l => ({ take: l.id, none: 'not read in this test' }));
  const dir = P0.out(ep, lang, 'checks_test');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'spoken world.json');
  fs.writeFileSync(file, JSON.stringify([...own, ...rest]));
  const H = await openFilm(P0, ep);
  try {
    const c = await check('spoken_coverage', { P: P0, ep, lang, params: { spoken_file: file }, page: () => H.page });
    const flat = L => L.map(x => [x.take, x.item, x.status, x.first === null ? null : +x.first.toFixed(3), +x.ok.toFixed(3), x.why]);
    same('the entry\'s status, first moment, seconds on screen and the reasons it was not readable (in-world letters too small, hidden, dark) equal the series\'',
      flat(c.data.results), flat(rec.results.filter(r => r.take === take)));
    ok('  the in-world words were read: the reasons name them', c.data.results.some(r => Object.keys(r.why).some(k => /^in-world|^hidden$|^dark$/.test(k))));
  } finally {
    await H.close();
  }
}

// spoken_coverage made to fail on the live page: an item that never shows, a take with no entry, an entry for no take
async function spokenFailures() {
  process.stderr.write('\n== spoken_coverage made to fail, on the live page of e13_3.2 en\n');
  const ep = 'e13_3.2';
  const lang = 'en';
  const E = json(path.join(P0.ep(ep), lang, 'spoken.json'));
  const firstTake = E[0].take;
  const broken = E.filter(e => e.take !== firstTake);              // the first take loses its entries
  const victim = broken.find(e => e.show);
  const shown = victim.show;
  victim.show = 'These words are never on screen';                 // an item that never shows
  const late = broken.find(e => e.show && e !== victim);
  late.by = -5;                                                     // an item that must be there before its take starts
  broken.push({ take: 'zz99', item: 'an entry for a take that is not in the film', show: 'x' });
  const dir = P0.out(ep, lang, 'checks_test');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'spoken broken.json');
  fs.writeFileSync(file, JSON.stringify(broken));
  const H = await openFilm(P0, ep);
  try {
    const c = await check('spoken_coverage', { P: P0, ep, lang, params: { spoken_file: file }, page: () => H.page });
    const st = Object.fromEntries(c.data.results.map(r => [r.take + '|' + r.item, r.status]));
    ok('spoken_coverage fails on the broken list', !c.r.pass && c.r.count === 4, c.r.detail);
    ok('  an item whose string never shows is MISSING (it was «' + String(shown).slice(0, 30) + '»)', st[victim.take + '|' + victim.item] === 'MISSING');
    ok('  an item that shows after its «by» is LATE', st[late.take + '|' + late.item] === 'LATE');
    ok('  the take with no entry is named', c.data.no_entry.join() === firstTake);
    ok('  the entry for a take that does not exist is named', c.data.unknown.join() === 'zz99');
  } finally {
    await H.close();
  }
}

// The gate opens the page its own way (tools/lib.cjs open(): no recording of canvas text, the raster picture, another frame
// scale). A check must still find the words of in-world textures, so it makes the page ready itself.
async function takeover() {
  process.stderr.write('\n== a page opened the way lib.open() opens it is taken over by the checks\n');
  const f = FILMS[0];
  const H = await openFilm(P0, f.ep);
  try {
    const origin = new URL(H.page.url()).origin;
    await H.page.goto(origin + '/?lang=' + f.lang + '&pr=1&plates=0');
    await H.page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 600000 });
    const before = await H.page.evaluate(() => [typeof window.__gate, window.__world.meshes.some(m => m.material.map && m.material.map.image && m.material.map.image.__txt)]);
    same('as the gate opens it, the page has no probe and knows no word of any in-world texture', before, ['undefined', false]);
    const rec = json(path.join(f.rec, 'labels.json'));
    const i0 = rec.samples.findIndex(s => s.labels.some(l => l.kind === 'text'));
    const from = rec.samples[i0].t;
    const D = await PG.labelsPass({ P: P0, ep: f.ep, lang: f.lang, params: {}, page: () => H.page }, { from, to: from + 2 }, { draw: false });
    const words = D.samples.flatMap(s => s.labels.filter(l => l.kind === 'text').flatMap(l => l.runs.map(r => r.s)));
    const want = rec.samples.slice(i0, i0 + 4).flatMap(s => s.labels.filter(l => l.kind === 'text').flatMap(l => l.runs.map(r => r.s)));
    same('after the check made it ready, the in-world words of ' + from + ' to ' + (from + 2) + ' s are the series\'', words, want);
    let url = new URL(H.page.url());
    ok('a pass that draws nothing keeps the gate\'s frame scale and leaves the plates off', url.searchParams.get('plates') === '0' && url.searchParams.get('pr') === '1' && url.searchParams.get('lang') === f.lang, url.search);
    await PG.prepare({ P: P0, ep: f.ep, lang: f.lang, params: {}, page: () => H.page }, { pr: 0.5, plates: true });
    url = new URL(H.page.url());
    ok('a pass that draws over plates loads the page again with plates and at its own frame scale', url.searchParams.get('plates') === null && url.searchParams.get('pr') === '0.5', url.search);
    const draws = await H.page.evaluate(async () => {
      const c = document.getElementById('c');
      const g = c.getContext('webgl2') || c.getContext('webgl');
      await window.__seek(100);
      const px = new Uint8Array(4 * 64);
      g.readPixels(c.width / 2 - 4, c.height / 2 - 4, 8, 8, g.RGBA, g.UNSIGNED_BYTE, px);
      return px.some(v => v > 0);
    });
    ok('after a pass the page draws again (the next check of the gate finds it as it was)', draws);
    // ctx.page given as the page itself, not a function, is accepted too
    const c = await check('chapter_early', { P: P0, ep: f.ep, lang: f.lang, params: { to: 20 }, page: H.page });
    ok('a ctx whose page is the page itself is accepted', c.r.pass);
    ok('a verdict on a window of the film says so in its detail', /ONLY 0 to 20 s of the film's [\d.]+ s/.test(c.r.detail), c.r.detail);
    // A pass is kept for the run and handed to the next check that asks for the same one. Not to a check whose params would
    // have drawn other frames: it would judge labels nobody measured, find nothing to judge, and pass.
    const cx = { P: P0, ep: f.ep, lang: f.lang, params: {}, page: () => H.page };
    const win = { from, to: from + 2 };
    const p1 = await PG.labelsPass(cx, { ...win, min_side: 1e9, talk_before: -1e9, talk_after: -1e9 }, { draw: false });
    const p2 = await PG.labelsPass(cx, win, { draw: false });
    const p3 = await PG.labelsPass(cx, win, { draw: false });
    ok('a kept pass is not handed to a check whose params decide other frames to draw', p2 !== p1 && p2.samples.length === p1.samples.length);
    ok('  and is handed to the next check with the same params', p3 === p2);
    // a pass that stops on an error leaves the page drawing (surfaces: 5 makes the page's label finder throw, after the
    // pass switched drawing off for its own seeks)
    let stopped = null;
    try {
      await PG.labelsPass(cx, { ...win, surfaces: 5 }, { draw: false });
    } catch (e) {
      stopped = e;
    }
    const drawsAfter = await H.page.evaluate(async () => {
      const cv = document.getElementById('c');
      const g = cv.getContext('webgl2') || cv.getContext('webgl');
      await window.__seek(100);
      const px = new Uint8Array(4 * 64);
      g.readPixels(cv.width / 2 - 4, cv.height / 2 - 4, 8, 8, g.RGBA, g.UNSIGNED_BYTE, px);
      return px.some(v => v > 0);
    });
    ok('a pass that stops on an error still leaves the page drawing for the next check', !!stopped && drawsAfter, stopped ? stopped.message.split('\n')[0].slice(0, 80) : 'the pass did not stop');
  } finally {
    await H.close();
  }
}

// The look is the theme's (checks/_look.cjs): the footer band's brightness, the type floors and the accent come from the
// film's resolved theme, and the default theme gives the series the numbers it was approved with. And the check
// no_typed_look, on a small project written here. No page is opened.
async function lookAndTyped() {
  process.stderr.write('\n== the look is the theme\'s; no_typed_look\n');
  const LOOK = require(path.join(ENGINE, 'checks', '_look.cjs'));
  const CM = require(path.join(ENGINE, 'checks', '_series', 'common.cjs'));
  const LB = require(path.join(ENGINE, 'checks', '_series', 'labels.cjs'));
  const legible = require(path.join(ENGINE, 'checks', 'page_legible.cjs'));
  const typeFloor = require(path.join(ENGINE, 'checks', 'type_floor.cjs'));
  const typed = require(path.join(ENGINE, 'checks', 'no_typed_look.cjs'));
  const ep = 'e13_3.2';
  const lang = 'en';
  const noPage = () => {
    throw new Error('this case must not touch the page');
  };

  // ---- the default theme's numbers are the series' numbers: the course's verdicts cannot move
  same('the default theme gives the checks the series\' numbers (band #161616 reads 0.086; floors 44 and 48 less half a pixel)',
    LOOK.DEFAULT_PARAMS, { footer_lum: 0.086, floor_page: 43.5, floor_list: 47.5, floor_world: 44 });
  same('  its accent, its band and its floors, read from themes/ania.json', [LOOK.DEFAULT.accent, LOOK.DEFAULT.band, LOOK.DEFAULT.floors],
    ['#d9b25e', '#161616', { key: 48, list: 48, label: 44, phone_width: 400 }]);
  same('  and the checks\' own defaults hold exactly those: boxes, the page text pass, labels, the probe, spoken_coverage, type_floor',
    [BX.BOXES.floor_page, BX.BOXES.floor_list, PG.BOXES_PASS.footer_lum, LB.LABELS.floor_world, PR.PROBE.floor_world,
      require(path.join(ENGINE, 'checks', 'spoken_coverage.cjs')).DEFAULTS.floor_page, require(path.join(ENGINE, 'checks', 'spoken_coverage.cjs')).DEFAULTS.floor_world, typeFloor.DEFAULTS.min_px],
    [43.5, 47.5, 0.086, 44, 44, 43.5, 44, 44]);
  const course = { P: P0, ep, lang, params: {}, page: noPage, shared: {} };
  same('the course\'s own resolved theme gives the same numbers (its films are judged as they were approved)',
    [LOOK.look(course).band_lum, LOOK.look(course).floors.label, LOOK.look(course).floors.list, LOOK.look(course).accent, LOOK.themed(course, legible.DEFAULTS)],
    [0.086, 44, 48, '#d9b25e', { footer_lum: 0.086, floor_page: 43.5, floor_list: 47.5 }]);
  let p = CM.settle(course, legible.DEFAULTS);
  same('  and page_legible settles on them for the course', [p.footer_lum, p.floor_page, p.floor_list], [0.086, 43.5, 47.5]);

  // ---- a project with another theme: a lighter band and higher floors
  const base = path.join(P0.work, '_checks test', 'look');
  fs.rmSync(base, { recursive: true, force: true });
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(path.join(base, 'tall.json'), JSON.stringify({
    extends: 'ania',
    palette: { band: '#303030', accent: '#6fdcd6', contrast: { against: '#303030', accent_min: 4.5 } },
    type: { floors: { label: 50, list: 54 } },
  }, null, 1));
  const pf = path.join(base, 'tall.project.json');
  fs.writeFileSync(pf, JSON.stringify({ ...P0.cfg, root: P0.root, work: 'work here', theme: 'tall.json' }, null, 1));
  const P1 = lib.project({ project: pf });
  const tall = (params = {}) => ({ P: P1, ep, lang, params, page: noPage, shared: {} });
  const L = LOOK.look(tall());
  same('another theme: the band, its brightness, the floors and the accent are that theme\'s (a key it leaves out is the default\'s)',
    [L.band, L.band_lum, L.floors.label, L.floors.list, L.floors.key, L.accent], ['#303030', 0.188, 50, 54, 48, '#6fdcd6']);
  p = CM.settle(tall(), legible.DEFAULTS);
  same('  page_legible settles on the theme\'s numbers', [p.footer_lum, p.floor_page, p.floor_list], [0.188, 49.5, 53.5]);
  same('  and so does the pass over page text when it is given a few params by hand', LOOK.themed(tall(), PG.BOXES_PASS), { footer_lum: 0.188 });
  p = CM.settle(tall({ floor_page: 40, by_lang: { en: { floor_list: 41 } } }), legible.DEFAULTS);
  same('  a number the standard gives wins over the theme, and one for the language over both', [p.floor_page, p.floor_list, p.footer_lum], [40, 41, 0.188]);
  same('  in-world letters take the theme\'s label floor', CM.settle(tall(), LB.LABELS).floor_world, 50);
  // the same text judged under the two themes: 46 px passes the series' floor and fails the taller one
  const items = [
    { id: 0, kind: 'pin', text: 'A PIN AT 46', size: 46, lum: 0, parts: [{ type: 'text', b: [400, 400, 700, 450] }] },
    { id: 1, kind: 'item', text: 'a list line at 50', size: 50, lum: 0, parts: [{ type: 'text', b: [400, 600, 800, 660] }] },
  ];
  same('a pin at 46 px and a list line at 50 px: fine under the series\' theme', BX.judge(items, CM.settle(course, legible.DEFAULTS)), []);
  same('  SMALL, both, under the theme with floors of 50 and 54', BX.judge(items, CM.settle(tall(), legible.DEFAULTS)), [['SMALL', 'A PIN AT 46', 46], ['SMALL', 'a list line at 50', 50]]);
  // type_floor (the generic check) on samples handed to it: its floor is the theme's label floor unless the standard gives one
  const samples = () => ({ 'typeSamples@2': { moments: [{ t: 0, why: 'every', shot: 'a', els: [{ cls: 'label', text: 'Hello there', opacity: 1, font: 46, rects: [[200, 200, 520, 250, 1]] }] }], errors: [], messages: [], textUsed: [], missing: [], seconds: 0 } });
  let r = await typeFloor.run({ ...course, shared: samples() });
  ok('type_floor: a label at 46 px passes under the series\' theme (floor 44)', r.pass && /0 under 44 px/.test(r.detail), r.detail);
  r = await typeFloor.run({ ...tall(), shared: samples() });
  ok('  fails under the theme whose label floor is 50, and says 50', !r.pass && r.count === 1 && /"Hello there" \(label\) 46 px, under 50 px/.test(r.findings[0]) && /1 under 50 px/.test(r.detail), r.findings[0] || r.detail);
  r = await typeFloor.run({ ...tall({ min_px: 40 }), shared: samples() });
  ok('  and min_px in the standard wins over the theme', r.pass && /0 under 40 px/.test(r.detail), r.detail);
  ok('the colours a check compares are spelled one way: #rgb, 0xrrggbb, rgb() and alpha all give #rrggbb',
    LOOK.hexOf('#FFF') === '#ffffff' && LOOK.hexOf('0xD9B25E') === '#d9b25e' && LOOK.hexOf('rgb(217, 178, 94)') === '#d9b25e' && LOOK.hexOf('#d9b25e80') === '#d9b25e' && LOOK.hexOf('rgba(22,22,22,.5)') === '#161616' && LOOK.hexOf('#type') === null);

  // ---- no_typed_look
  const root = path.join(P0.work, '_checks test', 'typed look');
  fs.rmSync(root, { recursive: true, force: true });
  const put = (rel, text) => {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  };
  const film = (name, files) => {
    for (const [rel, text] of Object.entries(files)) put(path.join('episodes', name, rel), text);
  };
  put('project.json', JSON.stringify({ work: 'out' }));
  put('legacy.project.json', JSON.stringify({ work: 'out', legacy: { lib: 'page' } }));
  put('teal.project.json', JSON.stringify({ work: 'out', theme: 'taller' }));
  film('e01_clean', {
    'episode.js': [
      'import { THEME, accentLinear } from \'@engine/page/theme.js\';',
      'import { PLAN } from \'./text.js\';',
      '// a colour in a comment is not typed into the page: #ff0000, 0x00ff88, rgb(1, 2, 3) !important',
      '/* nor is a style sheet: document.createElement(\'style\') */',
      'const key = new THREE.SpotLight(0xffffff, 4.2);                 // white: no colour, the theme tints a light',
      'const dark = new THREE.Color(0, 0, 0), plain = new THREE.Color(1, 1, 1);',
      'el.style.color = THEME.palette.accent; el.style.background = `rgba(${r}, ${g}, ${b}, .5)`; el.style.border = \'1px solid var(--c-ink)\';',
      'document.querySelector(\'#add\'); const frag = \'page.html#abc\'; class K { #bad = 1; get v() { return this.#bad; } }',
      'const sel = \'#fade .x\'; const rgbOf = \'rgb(var(--c-accent-rgb))\'; const n = 0x1F; const big = 0x12345678;',
    ].join('\n') + '\n',
    'text.js': 'export const PLAN = [{ id: \'a\', kind: \'key\', text: [1, 0] }];\n',
  });
  film('e02_typed', {
    'episode.js': [
      'import { helper } from \'./parts/look.js\';',
      'import \'./sheet.css\';',
      'const s = document.createElement(\'style\');',
      's.textContent = `#type .label{color:#D9B25E !important; background: rgb(22, 22, 22)}`;',
      'document.head.appendChild(s);',
      'const m = new THREE.MeshBasicMaterial({ color: 0x00ff88 });',
      'el.style.setProperty(\'color\', \'red\', \'important\');',
    ].join('\n') + '\n',
    'parts/look.js': 'export const helper = () => new THREE.Color(0.8, 0.7, 0.3);\nexport const ink = \'#fff\';\n',
    'sheet.css': '/* #000 in a comment */\n.pin { color: #0b0b0b; }\n',
    'not_imported.js': 'export const stray = \'#123456\';\n',
  });
  film('e03_none', { 'text.js': 'export const PLAN = [];\n' });
  // what hid a typed look from the first version of the check: a regular expression with a backtick, a quote or two
  // slashes in it (the rest of the file, or of the line, was read as a text or a comment), a style sheet linked with
  // setAttribute, a colour given to three.js by its name, and a file kept outside the project's root
  film('e04_tricks', {
    'episode.js': [
      'import { far } from \'../../../outside/shared.js\';',
      'const clean = s => s.replace(/`/g, "\'").replace(/https?:\\/\\//, \'\'); const m1 = new THREE.MeshBasicMaterial({ color: 0x00ff88 });',
      'const quote = s => s.replace(/\'/g, \'\'); const m2 = new THREE.MeshBasicMaterial({ color: 0x00ff99 });',
      'link.setAttribute(\'rel\', \'stylesheet\');',
      'const c = new THREE.Color(\'red\'), w = new THREE.Color(\'white\');',
      'const half = (a + b) / 2, q = x / y, r = i++ / 2; const n = 0x112233; const t = half / q;',
    ].join('\n') + '\n',
  });
  put('../outside/shared.js', 'export const far = \'#123456\';\n');
  const PT = lib.project({ project: path.join(root, 'project.json') });
  const run = (name, params = {}, P = PT) => typed.run({ P, ep: name, lang: 'en', params, page: noPage, shared: {} });
  r = await run('e01_clean');
  ok('no_typed_look: a film that takes its look from the theme passes (comments, a white light, an id in a selector, a private field and a computed rgba() are not typed colours)',
    r.pass && r.count === 0 && /^2 source files read \(episodes\/e01_clean\/episode\.js, episodes\/e01_clean\/text\.js\): 0 style sheets, 0 with !important, 0 typed colours$/.test(r.detail), r.findings.join(' | ') || r.detail);
  r = await run('e02_typed');
  const has = re => r.findings.some(x => re.test(x));
  ok('no_typed_look: a film that types its look fails: 10 findings in the 3 files it imports (the file nobody imports is not read)',
    !r.pass && r.count === 10 && /^3 source files read .*: 2 style sheets, 2 with !important, 6 typed colours$/.test(r.detail), r.count + ': ' + r.detail);
  ok('  a style element, and an imported .css file, each named with its file and line',
    has(/^episodes\/e02_typed\/episode\.js:3: a style element is made \(createElement\('style'\)\): a film's own style sheet wins over its theme/) && has(/^episodes\/e02_typed\/episode\.js:2: the style sheet \.\/sheet\.css is imported/), r.findings.join(' | '));
  ok('  CSS with !important, in a text and as the third argument of setProperty',
    has(/^episodes\/e02_typed\/episode\.js:4: CSS with !important: it overrides/) && has(/^episodes\/e02_typed\/episode\.js:7: style\.setProperty\(\.\.\., 'important'\)/), r.findings.join(' | '));
  ok('  the accent typed as a hex is named as the theme\'s palette.accent, with the import that replaces it',
    has(/episode\.js:4: the colour #d9b25e is typed; it is the theme's palette\.accent: import \{ THEME \} from '@engine\/page\/theme\.js' and use THEME\.palette\.accent \(accentLinear\(\) for a light or an emitter\)/), r.findings.join(' | '));
  ok('  an rgb triple that is the theme\'s band, a hex in code that is no colour of the theme, a triple given to Color(), a short hex, and a colour in the style sheet file',
    has(/episode\.js:4: the colour rgb\(22, 22, 22\) is typed; it is the theme's palette\.band/) && has(/episode\.js:6: the colour 0x00ff88 is typed; it is no colour of the theme "ania"/)
      && has(/parts\/look\.js:1: the colour Color\(0\.8, 0\.7, 0\.3\) is typed/) && has(/parts\/look\.js:2: the colour #fff is typed; it is the theme's palette\.ink/) && has(/sheet\.css:2: the colour #0b0b0b is typed; it is the theme's palette\.word/), r.findings.join(' | '));
  r = await run('e02_typed', {}, lib.project({ project: path.join(root, 'teal.project.json') }));
  ok('  under another theme the same hex is no longer the accent: the finding follows the film\'s resolved theme',
    !r.pass && r.findings.some(x => /episode\.js:4: the colour #d9b25e is typed; it is no colour of the theme "taller"/.test(x)), r.findings.join(' | '));
  r = await run('e02_typed', { except: ['sheet.css', 'episodes/e02_typed/parts/look.js', '0x00FF88', 'style sheet', '!important', 'episode.js: rgb(22,22,22)'] });
  ok('params.except: a file by its name or its path, a value, and a value in one file excuse exactly those: one finding is left',
    !r.pass && r.count === 1 && /the colour #d9b25e is typed/.test(r.findings[0]) && /; 9 excused by params\.except$/.test(r.detail), r.count + ': ' + r.findings.join(' | '));
  r = await run('e02_typed', { except: { e01_clean: ['episode.js'], '*': ['sheet.css'] } });
  ok('  given by film: a list for another film excuses nothing here, the one for every film does', !r.pass && r.count === 9, r.count + ': ' + r.detail);
  r = await run('e02_typed', { except: ['episode.js', 'look.js', 'sheet.css'] });
  ok('  and with every file excused the check passes, saying how many it excused', r.pass && r.count === 0 && /10 excused by params\.except/.test(r.detail), r.detail);
  r = await run('e01_clean', { neutral: [] });
  ok('params.neutral: with no neutral values the white light and the black and white Color() are typed colours too', !r.pass && r.count === 3 && r.findings.some(x => /0xffffff/.test(x)) && r.findings.some(x => /Color\(0, 0, 0\)/.test(x)), r.findings.join(' | '));
  r = await run('e02_typed', {}, lib.project({ project: path.join(root, 'legacy.project.json') }));
  ok('a legacy project (the delivered course) is not judged: the check passes and says why', r.pass && r.count === 0 && /^a legacy project \(project\.json "legacy"\)/.test(r.detail), r.detail);
  r = await typed.run({ ...course });
  ok('  and so the course itself, whose films carry their own style sheets, passes it', r.pass && /^a legacy project/.test(r.detail), r.detail);
  r = await run('e04_tricks');
  ok('no_typed_look: a regular expression with a backtick, a quote or two slashes in it hides nothing after it, and a division is not taken for one: 6 findings',
    !r.pass && r.count === 6 && /: 1 style sheets, 0 with !important, 5 typed colours$/.test(r.detail)
      && [/episode\.js:2: the colour 0x00ff88 is typed/, /episode\.js:3: the colour 0x00ff99 is typed/, /episode\.js:6: the colour 0x112233 is typed/].every(re => r.findings.some(x => re.test(x))), r.count + ': ' + r.findings.join(' | '));
  ok('  a style sheet linked in code (setAttribute(\'rel\', \'stylesheet\')) and a colour given to three.js by its name (white is no look) are findings',
    r.findings.some(x => /episode\.js:4: a style sheet is linked \('stylesheet'\)/.test(x)) && r.findings.some(x => /episode\.js:5: the colour Color\('red'\) is typed/.test(x)) && !r.findings.some(x => /white/.test(x)), r.findings.join(' | '));
  ok('  and a file the film imports from outside the project\'s root is read too: what is typed there is still typed',
    /^2 source files read \(episodes\/e04_tricks\/episode\.js, \.\.\/outside\/shared\.js\)/.test(r.detail) && r.findings.some(x => /^\.\.\/outside\/shared\.js:1: the colour #123456 is typed/.test(x)), r.detail);
  same('  the regions of a regular expression are neither text nor code (3), and a division stays code',
    [...typed.regions('a = b / c; d = /`\'/g; e = 1')].join(''), '000000000000000333300000000');
  r = await run('e03_none');
  ok('a film without an episode.js is a failure, not a pass on nothing read', !r.pass && r.count === 1 && /no source file was read/.test(r.findings[0]), r.detail);
  let thrown = null;
  try {
    await run('e01_clean', { exept: [] });
  } catch (e) {
    thrown = e;
  }
  ok('a param the check does not know is an error', thrown && /unknown param «exept»/.test(thrown.message), thrown ? thrown.message : 'it ran');
  same('the regions of a source: a text, a comment and code are told apart (a ${ } inside a template is code again)',
    [...typed.regions('a = `x${ b + \'c\' }y`; // d\n"e"')].join(''), '000001000000001000100022220010');
}

// The checks under the real gate (tools/gate.cjs), with a standard that turns some of them on. The project file, its
// standard and its work folder are made for this test, with spaces in their paths.
function gateRuns() {
  process.stderr.write('\n== under tools/gate.cjs\n');
  const { spawnSync } = require('child_process');
  const gate = path.join(ENGINE, 'tools', 'gate.cjs');
  if (!ok('tools/gate.cjs is there', fs.existsSync(gate))) return;
  const base = path.join(P0.work, '_checks test', 'gate run');
  fs.mkdirSync(base, { recursive: true });
  const pf = path.join(base, 'ania gate.project.json');
  const sf = path.join(base, 'standard.json');
  fs.writeFileSync(pf, JSON.stringify({ ...P0.cfg, root: P0.root, work: 'work here', standard: 'standard.json' }, null, 1));
  const f = FILMS[0];
  const write = checks => fs.writeFileSync(sf, JSON.stringify({ bar: ['the checks of the series'], checks }, null, 1));
  const run = extra => {
    const r = spawnSync(process.execPath, [gate, f.ep, '--lang=' + f.lang, '--project=' + pf, ...extra], { cwd: ENGINE, encoding: 'utf8', timeout: 540000 });
    const lines = String(r.stdout || '').trim().split(/\r?\n/);
    let line = null;
    try {
      line = JSON.parse(lines[lines.length - 1]);
    } catch (e) {
      line = null;
    }
    return { code: r.status, line, lines: lines.length, err: String(r.stderr || '').slice(-600) };
  };
  // the checks that draw nothing, the whole film, as the standard of the series sets them
  const cheap = {};
  for (const id of ['pace', 'spoken_coverage', 'big_text_spoken', 'count_consistent', 'chapter_early']) cheap[id] = SERIES.checks[id];
  cheap.page_legible = { on: true, params: { bright: false } };
  cheap.cues_resolved = SERIES.checks.cues_resolved;     // for Spanish only: not run for this film, and says so
  write(cheap);
  let g = run([]);
  ok('the gate runs the checks and passes: one JSON line, exit 0', g.code === 0 && g.lines === 1 && g.line && g.line.pass === true && g.line.failed.length === 0, g.line ? JSON.stringify(g.line).slice(0, 160) : g.err);
  if (g.line && g.line.file && fs.existsSync(g.line.file)) {
    const G = json(g.line.file);
    const by = Object.fromEntries(G.checks.map(c => [c.id, c]));
    same('gate.json holds every check that is on, each passing', G.checks.map(c => [c.id, c.pass]), Object.keys(cheap).map(id => [id, true]));
    ok('gate.json: spoken_coverage with the series\' count', by.spoken_coverage && /SPOKEN 81 of 81 on screen/.test(by.spoken_coverage.detail), by.spoken_coverage && by.spoken_coverage.detail);
    ok('gate.json: the check for another language says it was not run', by.cues_resolved && /not run for en/.test(by.cues_resolved.detail));
    ok('gate.json carries the hash of the film and of the standard', !!G.input_hash && !!G.standard_hash);
  } else {
    ok('the gate wrote gate.json', false, g.err);
  }
  // a threshold the film does not meet
  write({ ...cheap, pace: { on: true, params: { wpm_max: 50 } } });
  g = run(['--only=pace']);
  ok('with a pace no film meets the gate fails on pace: exit 1, a failed film and no tool error', g.code === 1 && g.line && g.line.failed.join() === 'pace' && !('error' in g.line) && !('errors' in g.line), g.line ? JSON.stringify(g.line).slice(0, 160) : g.err);
  // a standard with a mistyped param: the gate fails and says why, it does not pass on the default
  const gateJson = () => (g.line && g.line.file && fs.existsSync(g.line.file) ? json(g.line.file) : { checks: [] });
  write({ ...cheap, pace: { on: true, params: { wpm_maxx: 500 } } });
  g = run(['--only=pace']);
  let entry = gateJson().checks.find(c => c.id === 'pace');
  ok('with a param the check does not know the gate does not pass: exit 1, one line, and gate.json says the check could not run',
    g.code === 1 && g.lines === 1 && g.line && g.line.pass === false && entry && /could not run: unknown param «wpm_maxx»/.test(entry.detail), entry ? entry.detail.slice(0, 120) : g.err);
  ok('  and that is a tool error, not a film that failed: "failed" is empty, "errors" names the check, the line carries "error"',
    g.line && g.line.failed.join() === '' && (g.line.errors || []).join() === 'pace' && /could not run: a tool error, not a verdict on the film/.test(g.line.error || '') && entry && entry.error === true, g.line ? JSON.stringify(g.line).slice(0, 300) : g.err);
  // a spoken list whose entries say nothing, 300 of them: the gate fails, stdout stays one line, gate.json keeps 20 findings
  const T = json(path.join(P0.ep(f.ep), f.lang, 'time.json'));
  const list = path.join(base, 'spoken nothing.json');
  fs.writeFileSync(list, JSON.stringify([...T.lines.map(l => ({ take: l.id, none: 'declared so for this test' })), ...Array.from({ length: 300 }, (x, i) => ({ take: 'zz' + i, item: 'an entry that says nothing ' + 'x'.repeat(400) }))]));
  write({ ...cheap, spoken_coverage: { on: true, params: { spoken_file: list } } });
  g = run(['--only=spoken_coverage']);
  entry = gateJson().checks.find(c => c.id === 'spoken_coverage');
  ok('with a spoken list of entries that say nothing the gate fails: exit 1, one line of stdout under 400 characters',
    g.code === 1 && g.lines === 1 && g.line && g.line.failed.join() === 'spoken_coverage' && JSON.stringify(g.line).length < 400, g.line ? JSON.stringify(g.line).slice(0, 160) : g.err);
  ok('  gate.json keeps the count (600) and 20 findings of at most 300 characters; the report file keeps them all',
    entry && entry.count === 600 && entry.findings.length === 20 && entry.findings.every(x => x.length <= 300)
      && json(path.join(path.dirname(g.line.file), 'checks', 'spoken_coverage.json')).findings.length === 600, entry ? entry.count + ' counted, ' + entry.findings.length + ' kept' : g.err);
  fs.rmSync(list);
  // everything the gate and its checks wrote is under the work folder: beside it only what this test put there
  same('the gate and its checks wrote only under the project\'s work folder', fs.readdirSync(base).sort(), ['ania gate.project.json', 'standard.json', 'work here']);
}

// a work folder and a project file with spaces in their paths
async function spaces() {
  process.stderr.write('\n== a project file and a work folder with spaces in their paths\n');
  const base = path.join(P0.work, '_checks test', 'a folder with spaces');
  fs.mkdirSync(base, { recursive: true });
  const cfg = { ...P0.cfg, root: P0.root, work: 'work here', plates: P0.cfg.plates };
  const pf = path.join(base, 'ania spaced.project.json');
  fs.writeFileSync(pf, JSON.stringify(cfg, null, 1));
  const P = lib.project({ project: pf });
  const f = FILMS[0];
  let c = await check('pace', { P, ep: f.ep, lang: f.lang, params: {}, page: () => { throw new Error('no page'); } });
  const rep = path.join(base, 'work here', f.ep, f.lang, 'checks', 'pace.json');
  ok('pace runs for a project file with spaces and writes its report under the spaced work folder', c.r.pass && fs.existsSync(rep) && fs.existsSync(rep.replace(/json$/, 'txt')), rep);
  c = await check('labels_blank', { P, ep: f.ep, lang: f.lang, params: { samples: path.join(f.rec, 'labels.json') }, page: () => { throw new Error('no page'); } });
  ok('labels_blank judges a samples file there too', c.r.pass && fs.existsSync(path.join(base, 'work here', f.ep, f.lang, 'checks', 'labels_blank.json')));
  const H = await openFilm(P, f.ep);
  try {
    c = await check('chapter_early', { P, ep: f.ep, lang: f.lang, params: { to: 30 }, page: () => H.page });
    ok('a live check runs with its bundle and reports under the spaced path', c.r.pass && fs.existsSync(path.join(base, 'work here', f.ep, 'checks_test', 'page.bundle.js')), c.r.detail);
  } finally {
    await H.close();
  }
}

// every check file has the gate's interface
function interfaces() {
  process.stderr.write('\n== the interface of every check\n');
  const dir = path.join(ENGINE, 'checks');
  const ids = fs.readdirSync(dir).filter(n => n.endsWith('.cjs')).map(n => n.slice(0, -4));
  const mine = Object.keys(SERIES.checks);
  ok('every check of the series\' standard has its module', mine.every(id => ids.includes(id)), mine.filter(id => !ids.includes(id)).join(' '));
  for (const id of mine) {
    const m = require(path.join(dir, id + '.cjs'));
    const src = read(path.join(dir, id + '.cjs'));
    ok(id + ': exports { id, about, run }, starts with a comment, has no long dash', m.id === id && typeof m.about === 'string' && m.about.length > 20 && typeof m.run === 'function' && src.startsWith('//') && !/[\u2013\u2014]/.test(src));
  }
  for (const n of fs.readdirSync(path.join(dir, '_series'))) {
    const src = read(path.join(dir, '_series', n));
    ok('_series/' + n + ': starts with a comment, has no long dash', src.startsWith('//') && !/[\u2013\u2014]/.test(src));
  }
}

// Every file of a folder with its size and the time it was last written.
function snapshot(dir) {
  const out = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) {
        walk(f);
      } else {
        const st = fs.statSync(f);
        out.push(path.relative(dir, f) + ' ' + st.size + ' ' + st.mtimeMs);
      }
    }
  };
  walk(dir);
  return out.sort().join('\n');
}

(async () => {
  const t0 = Date.now();
  const before = FILMS.map(f => snapshot(P0.ep(f.ep)));
  interfaces();
  for (const f of FILMS) {
    if (ONLY && !ONLY.includes(f.ep)) continue;
    await film(f);
  }
  await failures();
  await careless();
  await lookAndTyped();
  if (!ONLY || ONLY.includes('e13_3.2')) await spokenFailures();
  await takeover();
  if (WORLD) await worldEntry();
  gateRuns();
  await spaces();
  process.stderr.write('\n== the series is read, never written\n');
  for (const [i, f] of FILMS.entries()) {
    ok('the sources of ' + f.ep + ' are as they were before this test (every file, its size and its time)', snapshot(P0.ep(f.ep)) === before[i], before[i].split('\n').length + ' files');
  }
  const failed = results.filter(r => !r.pass);
  process.stderr.write('\n');
  for (const n of notes) process.stderr.write('note: ' + n + '\n');
  process.stderr.write(`\n${results.length - failed.length} of ${results.length} cases pass, ${((Date.now() - t0) / 60000).toFixed(1)} min\n`);
  for (const r of failed) process.stderr.write('FAILED: ' + r.name + '\n');
  process.stdout.write(JSON.stringify({ pass: failed.length === 0, cases: results.length, failed: failed.map(r => r.name), notes }) + '\n');
  process.exitCode = failed.length ? 1 : 0;
})().catch(e => {
  process.stderr.write(String(e && e.stack || e) + '\n');
  process.stdout.write(JSON.stringify({ error: String(e && e.message || e) }) + '\n');
  process.exitCode = 1;
});
