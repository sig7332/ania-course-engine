// Proof of rules 2 and 5 (RULES.md): agents/policy.json and tools/brief.cjs.
//
//   node proof/rules/brief_test.cjs          exits 0 only if every case passes
//
// It builds a small fake project under proof/work/_brief_test (folders with spaces in their names, one episode, a
// standard, files and images of known sizes), writes two throwaway project files beside this test (removed at the end;
// the second one overrides a model and a limit), and runs brief.cjs as a caller would: every refusal, every failure, and
// one accepted brief of each kind that is not script only. Gate results are written by hand, with the hashes rules.cjs
// computes. The last cases read the real series through proof/ania.project.json with --work sent to the test's own
// folder, so nothing is written in the series or in the shared proof/work ledger.
//
// languageAndToolErrorCases: the language of an episode's brief is --lang, else the project's main one (project.json
// "main_lang"), else en; and a review after a gate whose checks could not run is refused with words that say it was a
// tool error, where a gate the film failed gets none of them.
//
// The second half (from callerMistakeCases on) is what a tester's attack found and fixed: options that were dropped in
// silence, a project file that is not there, kinds that only JavaScript knows (__proto__), a title used to carry the task,
// a task saved as UTF-16, files that are not text, images cut short, a policy with wrong values, a gate result or a
// ledger left half written, several calls at once, and a review of a real episode with a passing gate.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ENGINE = path.resolve(__dirname, '..', '..');
const { machine, project, readJSON } = require(path.join(ENGINE, 'tools', 'lib.cjs'));
const rules = require(path.join(ENGINE, 'tools', 'rules.cjs'));

const TOOL = path.join(ENGINE, 'tools', 'brief.cjs');
const BASE = path.join(ENGINE, 'proof', 'work', '_brief_test');
const ROOT = path.join(BASE, 'fake project');
const WORK = path.join(BASE, 'work out');
const DOCS = path.join(ROOT, 'docs and notes');
const SHEETS = path.join(ROOT, 'sheets and stills');
const PROJECT = path.join(__dirname, '_brief_test.project.json');
const OVERRIDE = path.join(__dirname, '_brief_test_override.project.json');
const WRONG = path.join(__dirname, '_brief_test_wrong.project.json');
const ANIA = path.join(ENGINE, 'proof', 'ania.project.json');
const ANIA_WORK = path.join(BASE, 'ania work');
const EP = 'e01_test';
const DASHES = /[\u2013\u2014]/;

let passed = 0;
const failures = [];

function check(name, ok, detail) {
  if (ok) {
    passed += 1;
    console.log('ok    ' + name);
    return;
  }
  failures.push(name);
  console.log('FAIL  ' + name + (detail ? '\n      ' + String(detail).slice(0, 600) : ''));
}

// Runs brief.cjs and reads its one line of JSON.
function brief(argv, o = {}) {
  const r = spawnSync(process.execPath, [TOOL, ...argv], { cwd: o.cwd || ENGINE, input: o.input || '', encoding: 'utf8' });
  const lines = r.stdout.split('\n').filter(line => line.trim());
  let json = null;
  try {
    json = JSON.parse(lines[0]);
  } catch (e) {
    json = null;
  }
  return { code: r.status, json, oneLine: lines.length === 1 && json !== null, stdout: r.stdout, stderr: r.stderr };
}

const briefCount = work => (fs.existsSync(path.join(work, 'briefs')) ? fs.readdirSync(path.join(work, 'briefs')).length : 0);

function ledgerLines(work) {
  const file = path.join(work, 'ledger.jsonl');
  if (!fs.existsSync(file)) {
    return [];
  }
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}

// A refusal: exit 2, one line {"refused": ...} that says why, and nothing written.
function expectRefused(name, argv, pattern, o = {}) {
  const work = o.work || WORK;
  const before = [briefCount(work), ledgerLines(work).length];
  const r = brief(argv, o);
  const after = [briefCount(work), ledgerLines(work).length];
  const said = r.json && typeof r.json.refused === 'string' ? r.json.refused : '';
  const ok = r.code === 2 && r.oneLine && pattern.test(said) && !DASHES.test(r.stdout + r.stderr)
    && before[0] === after[0] && before[1] === after[1];
  check('refused: ' + name, ok, 'exit ' + r.code + ' ' + r.stdout + r.stderr);
  return r;
}

// A failed call: exit 1, one line {"error": ...}, and nothing written.
function expectFailed(name, argv, pattern, o = {}) {
  const work = o.work || WORK;
  const before = [briefCount(work), ledgerLines(work).length];
  const r = brief(argv, o);
  const after = [briefCount(work), ledgerLines(work).length];
  const said = r.json && typeof r.json.error === 'string' ? r.json.error : '';
  const ok = r.code === 1 && r.oneLine && pattern.test(said) && before[0] === after[0] && before[1] === after[1];
  check('failed: ' + name, ok, 'exit ' + r.code + ' ' + r.stdout + r.stderr);
  return r;
}

// An accepted brief: exit 0, the contract's one line, a brief file that holds everything, one new ledger line.
function expectWritten(name, argv, want, o = {}) {
  const work = o.work || WORK;
  const before = ledgerLines(work).length;
  const r = brief(argv, o);
  const j = r.json || {};
  const problems = [];
  const need = (ok, what) => {
    if (!ok) {
      problems.push(what);
    }
  };
  need(r.code === 0 && r.oneLine, 'exit ' + r.code + ', stdout ' + r.stdout + r.stderr);
  if (r.code === 0 && r.oneLine) {
    for (const key of ['id', 'brief', 'kind', 'model', 'chars', 'files', 'images']) {
      need(key in j, 'result lacks ' + key);
    }
    need(j.kind === want.kind, 'kind ' + j.kind);
    need(j.model === want.model, 'model ' + j.model + ', wanted ' + want.model);
    need(j.files === (want.files || []).length, 'files ' + j.files);
    need(j.images === (want.images || []).length, 'images ' + j.images);
    need(j.brief === path.join(work, 'briefs', j.id + '.md'), 'brief is not <work>/briefs/<id>.md: ' + j.brief);
    need(fs.existsSync(j.brief), 'no brief file');
    const text = fs.existsSync(j.brief) ? fs.readFileSync(j.brief, 'utf8') : '';
    need(text.length === j.chars, 'chars ' + j.chars + ' but the file has ' + text.length);
    need(text.startsWith('# ' + want.title + '\n'), 'the title is not the first line');
    need(text.includes('`' + want.kind + '`'), 'the kind is not named');
    need(text.includes(want.task), 'the task text is not in the brief as given');
    let bytes = 0;
    for (const file of want.files || []) {
      const size = fs.statSync(file).size;
      bytes += size;
      need(text.includes('`' + file + '` (' + size.toLocaleString('en-US') + ' bytes)'), 'file and size not listed: ' + file);
    }
    for (const [file, width, height] of want.images || []) {
      need(text.includes('`' + file + '` (' + width + ' x ' + height + ' px)'), 'image and size not listed: ' + file);
    }
    need(/## What to return/.test(text) && /Findings as a list/.test(text) && /No narration/.test(text), 'what to return is missing');
    need(/One job only/.test(text), 'standing line: one job only');
    need(/Never wait on a render, a capture, a trace or an encode/.test(text) && text.includes(path.join(ENGINE, 'tools', 'job.cjs'))
      && /report the id/.test(text), 'standing line: never wait, start it with job.cjs and report its id');
    need(/Do not read files that are not listed above unless the job cannot be done without them, and then say which/.test(text),
      'standing line: only the listed files');
    need(!DASHES.test(text), 'a dash in the brief');
    for (const piece of want.includes || []) {
      need(text.includes(piece), 'the brief lacks: ' + piece);
    }
    const ledger = ledgerLines(work);
    const last = ledger[ledger.length - 1] || {};
    need(ledger.length === before + 1, 'the ledger did not grow by one line');
    need(last.id === j.id && last.kind === want.kind && last.model === want.model, 'ledger id, kind or model');
    need(last.ep === (want.ep || null) && last.lang === (want.lang || null), 'ledger ep or lang: ' + last.ep + ' ' + last.lang);
    need(last.chars === j.chars && last.files === j.files && last.images === j.images, 'ledger chars, files or images');
    need(last.bytes === bytes, 'ledger bytes ' + last.bytes + ', wanted ' + bytes);
    need(Object.keys(last).join() === 'at,id,kind,model,ep,lang,chars,task_chars,files,bytes,images', 'ledger fields: ' + Object.keys(last).join());
    need(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(last.at || ''), 'ledger at');
  }
  check('written: ' + name, problems.length === 0, problems.join(' | '));
  return r;
}

// ---- the fake project

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

function setUp() {
  fs.rmSync(BASE, { recursive: true, force: true });
  write(path.join(ROOT, 'episodes', EP, 'episode.js'), 'export const film = { id: "e01_test", shots: ["a", "b"] };\n');
  write(path.join(ROOT, 'standard.json'), JSON.stringify({
    bar: ['Content that is missing, wrong or unreadable blocks approval.'],
    checks: { type_size: { on: true, params: { min_px: 24 } } },
  }, null, 2));
  write(path.join(ROOT, 'episodes', EP, 'en', 'script.json'), JSON.stringify({ sections: [{ id: 's01', text: 'One line.' }] }));
  const rel = p => path.relative(__dirname, p).replace(/\\/g, '/');
  write(PROJECT, JSON.stringify({ _: 'Throwaway: written and removed by brief_test.cjs.', root: rel(ROOT), work: rel(WORK) }, null, 2));
  write(OVERRIDE, JSON.stringify({
    _: 'Throwaway: written and removed by brief_test.cjs. Lays its own agents over the engine policy.',
    root: rel(ROOT),
    work: rel(WORK),
    agents: {
      tiers: { standard: 'opus' },
      kinds: {
        fix: { brief_max_chars: 80 },
        summarise: { tier: 'lead' },
        sketch: { tier: 'haiku', about: 'a kind only this project has', why: 'Proves a project can add a kind.' },
      },
    },
  }, null, 2));
}

function makeImages() {
  const list = [
    ['sheet 01 ok.jpg', 1600, 900, {}],
    ['sheet 02 ok.png', 800, 450, {}],
    ['progressive.jpg', 1280, 720, { progressive: true, quality: 80 }],
    ['lossy.webp', 1200, 675, { quality: 70 }],
    ['lossless.webp', 640, 360, { lossless: true }],
    ['small.gif', 400, 225, {}],
    ['too wide.jpg', 1601, 900, {}],
    ['too tall.png', 900, 1700, {}],
    ['big.webp', 2000, 1000, { quality: 50 }],
    ['extra 1.jpg', 320, 180, {}],
    ['extra 2.jpg', 320, 180, {}],
    ['extra 3.jpg', 320, 180, {}],
    ['extra 4.jpg', 320, 180, {}],
  ];
  fs.mkdirSync(SHEETS, { recursive: true });
  const code = [
    'import sys, json',
    'from PIL import Image',
    'for name, w, h, kw in json.loads(sys.argv[2]):',
    '    Image.new("RGB", (w, h), (20, 20, 20)).save(sys.argv[1] + "/" + name, **kw)',
  ].join('\n');
  const r = spawnSync(machine().python, ['-I', '-X', 'utf8', '-c', code, SHEETS, JSON.stringify(list)], { encoding: 'utf8' });
  check('setup: test images made with Pillow', r.status === 0, r.stderr);
}

function writeGate(P, change = {}) {
  const gate = {
    ep: EP,
    lang: 'en',
    pass: true,
    at: rules.stamp(),
    input_hash: change.input_hash,
    standard_hash: rules.standardHash(P),
    checks: [{ id: 'type_size', pass: true, count: 0, detail: 'nothing under 24 px', findings: [] }],
    ...change,
  };
  write(rules.gateFile(P, EP, 'en'), JSON.stringify(gate, null, 2));
}

// ---- the cases

function policyCases() {
  const pol = readJSON(path.join(ENGINE, 'agents', 'policy.json'));
  const kinds = ['write', 'fix', 'review_still', 'review_script', 'review_cold', 'decide', 'text', 'summarise', 'watch', 'check'];
  check('policy: tiers are lead (the session), sonnet and haiku',
    pol.tiers.lead === null && pol.tiers.standard === 'sonnet' && pol.tiers.small === 'haiku');
  check('policy: every kind of RULES.md is there', kinds.every(k => pol.kinds[k]), Object.keys(pol.kinds).join(','));
  const fields = ['tier', 'brief_max_chars', 'files_max', 'file_max_bytes', 'images_max', 'image_max_px', 'needs_gate', 'script_only', 'why'];
  const lacking = [];
  for (const [name, k] of Object.entries(pol.kinds)) {
    for (const field of fields) {
      if (!(field in k)) {
        lacking.push(name + '.' + field);
      }
    }
    const sentences = String(k.why || '').split(/[.!?](?:\s|$)/).filter(s => s.trim()).length;
    if (sentences !== 1) {
      lacking.push(name + '.why is not one sentence');
    }
    if (!(k.tier in pol.tiers)) {
      lacking.push(name + '.tier is no tier');
    }
  }
  check('policy: every kind has every field, a known tier and a one-sentence why', lacking.length === 0, lacking.join(', '));
  const lead = Object.keys(pol.kinds).filter(k => pol.kinds[k].tier === 'lead');
  check('policy: decide is the only kind on the lead tier', lead.join() === 'decide', lead.join());
  check('policy: summarise is on the small tier', pol.kinds.summarise.tier === 'small');
  const scripted = Object.keys(pol.kinds).filter(k => pol.kinds[k].script_only).sort();
  check('policy: watch and check are script only and name their tool',
    scripted.join() === 'check,watch' && /job\.cjs/.test(pol.kinds.watch.use) && /gate\.cjs/.test(pol.kinds.check.use));
  const gated = Object.keys(pol.kinds).filter(k => pol.kinds[k].needs_gate).sort();
  check('policy: the two review kinds, and only they, need a gate', gated.join() === 'review_cold,review_still', gated.join());
  const reviews = [pol.kinds.review_still, pol.kinds.review_cold];
  check('policy: a review gets 1 to 6 images of at most 1600 px',
    reviews.every(k => k.images_max >= 1 && k.images_max <= 6 && k.image_max_px <= 1600 && k.images_min >= 1));
  // Far under 150,000 tokens: text at about 4 bytes a token, an image of 1600 px at about 3,500 tokens.
  const heavy = [];
  for (const [name, k] of Object.entries(pol.kinds)) {
    const total = Math.min(k.total_max_bytes === undefined ? Infinity : k.total_max_bytes, k.file_max_bytes * k.files_max);
    const tokens = (k.brief_max_chars + total) / 4 + k.images_max * 3500;
    if (tokens > 75000 || k.brief_max_chars > 8000) {
      heavy.push(name + ' ' + Math.round(tokens));
    }
  }
  check('policy: the most any kind can be handed is under half of 150,000 tokens', heavy.length === 0, heavy.join(', '));
  check('policy: no dash in the file', !DASHES.test(fs.readFileSync(path.join(ENGINE, 'agents', 'policy.json'), 'utf8')));
  const script = pol.kinds.review_script || {};
  check('policy: review_script is on the standard tier, takes no image and no gate, one or two files',
    script.tier === 'standard' && script.images_max === 0 && script.images_min === 0 && script.needs_gate === false && script.script_only === false
    && script.files_max >= 1 && script.files_max <= 2, JSON.stringify(script).slice(0, 200));
  check('policy: review_script returns pass or changes, the faults ranked as blocks or minor, and the proposed order',
    Array.isArray(script.returns) && /`pass` or `changes`/.test(script.returns[0] || '') && /blocks.*minor/.test(script.returns.join(' ')) && /order/.test(script.returns.join(' ')));
  const taskText = fs.readFileSync(path.join(ENGINE, 'agents', 'tasks', 'review_order.md'), 'utf8');
  check('policy: the order review\'s task file fits the kind\'s limit and has no dash', taskText.trim().length <= script.brief_max_chars && !DASHES.test(taskText), taskText.trim().length + ' of ' + script.brief_max_chars);
}

// The order review (stage order of tools/pipeline.cjs): the narration is the one file, there is no image and no gate.
function reviewScriptCases(files) {
  const taskFile = path.join(ENGINE, 'agents', 'tasks', 'review_order.md');
  const task = fs.readFileSync(taskFile, 'utf8').replace(/\r\n/g, '\n').trim();
  const narration = write(path.join(DOCS, 'narration.txt'), 'Audience: teachers\n\n[1]\nOne sentence.\n\n[2]\nAnother sentence.\n');
  const base = ['--kind=review_script', '--project=' + PROJECT, '--title=Review the order of e01_test en', '--task=' + taskFile];
  const want = { kind: 'review_script', model: 'sonnet', title: 'Review the order of e01_test en', task, ep: EP, lang: 'en', files: [narration],
    includes: ['`pass` or `changes`', 'or `minor`', 'The order you would tell it in'] };
  // the gate of this episode is stale by now (gateCases changed the film): a brief of this kind does not ask for one
  expectWritten('review_script: the narration is the one file, with the real task file; the stale gate does not matter', [...base, '--ep=' + EP, '--lang=en', '--files=' + narration], want);
  expectWritten('review_script: no episode needed either (no gate)', [...base, '--files=' + narration], { ...want, ep: undefined, lang: undefined });
  expectWritten('review_script: two files are allowed', [...base, '--ep=' + EP, '--lang=en', '--files=' + narration + ',' + files.small[0]], { ...want, files: [narration, files.small[0]] });
  expectRefused('review_script: three files are too many', [...base, '--files=' + [narration, files.small[0], files.small[1]].join(',')], /3 files listed/);
  expectRefused('review_script takes no image', [...base, '--files=' + narration, '--images=' + path.join(SHEETS, 'sheet 01 ok.jpg')], /takes no images/);
  const long = write(path.join(DOCS, 'long review task.md'), 'Read it once. '.repeat(250));
  expectRefused('review_script: a task text over its limit', ['--kind=review_script', '--project=' + PROJECT, '--title=T', '--task=' + long, '--files=' + narration], /may hold 3,000/);
}

function refusalAndFailureCases(files, taskFile) {
  const base = ['--project=' + PROJECT, '--title=A test brief', '--task=' + taskFile];

  // Script only kinds, and a kind nobody defined.
  const watch = expectRefused('watch is script only and names job.cjs', ['--kind=watch', ...base], /script only.*job\.cjs/);
  check('refused: watch says which tool to use in "use"', watch.json && watch.json.use === 'tools/job.cjs');
  const chk = expectRefused('check is script only and names gate.cjs', ['--kind=check', ...base], /script only.*gate\.cjs/);
  check('refused: check says which tool to use in "use"', chk.json && chk.json.use === 'tools/gate.cjs');
  expectRefused('a kind the policy does not know', ['--kind=ponder', ...base], /no such kind of job: ponder/);

  // Calls that cannot be carried out: exit 1.
  expectFailed('no --kind', base, /--kind/);
  expectFailed('no --title', ['--kind=fix', '--project=' + PROJECT, '--task=' + taskFile], /title/);
  expectFailed('no --task', ['--kind=fix', '--project=' + PROJECT, '--title=T'], /--task/);
  expectFailed('a task file that is not there', ['--kind=fix', '--project=' + PROJECT, '--title=T', '--task=' + path.join(DOCS, 'nowhere.md')], /no task file/);
  expectFailed('an empty task on stdin', ['--kind=fix', '--project=' + PROJECT, '--title=T', '--task=-'], /empty/, { input: '  \n' });
  expectFailed('an episode the project does not have', ['--kind=fix', '--ep=e99_none', ...base], /no episode e99_none/);
  expectFailed('a project folder with no episodes', ['--kind=fix', '--project=' + DOCS, '--title=T', '--task=' + taskFile], /no episodes folder/);

  // Rule 2: the task text.
  const longTask = write(path.join(DOCS, 'long task.md'), 'Fix this. '.repeat(401));
  expectRefused('a task text over brief_max_chars', ['--kind=fix', '--project=' + PROJECT, '--title=T', '--task=' + longTask],
    /task text is 4,009 characters.*may hold 4,000/);
  expectRefused('a long task on stdin', ['--kind=summarise', '--project=' + PROJECT, '--title=T', '--task=-'],
    /task text is 2,001 characters.*may hold 2,000/, { input: 'x'.repeat(2001) });

  // Rule 2: the files.
  const many = files.small.slice(0, 7).join(',');
  expectRefused('more files than files_max', ['--kind=fix', ...base, '--files=' + many], /7 files listed.*at most 6/);
  const missing = path.join(DOCS, 'not there.md');
  const gone = expectRefused('a file that does not exist, named', ['--kind=fix', ...base, '--files=' + files.small[0] + ',' + missing],
    /not there\.md does not exist/);
  check('refused: the missing file is listed in "files"', gone.json && gone.json.files && gone.json.files[0] === missing);
  expectRefused('a file over file_max_bytes, named with its size', ['--kind=fix', ...base, '--files=' + files.large],
    /too large\.json is 60,001 bytes, over the 60,000/);
  expectRefused('two bad files are both named', ['--kind=fix', ...base, '--files=' + files.large + ',' + missing],
    /too large\.json is 60,001 bytes.*not there\.md does not exist/);
  expectRefused('files that are each small enough but too much together', ['--kind=fix', ...base, '--files=' + files.heavy.join(',')],
    /165,000 bytes together, over the 150,000/);
  expectRefused('a folder given as a file', ['--kind=fix', ...base, '--files=' + DOCS], /is a folder, not a file/);
  expectRefused('an image slipped in as a file', ['--kind=fix', ...base, '--files=' + path.join(SHEETS, 'sheet 01 ok.jpg')],
    /is an image: list it with --images/);

  // Rules 2 and 4: the images.
  const img = name => path.join(SHEETS, name);
  expectRefused('images for a kind that takes none', ['--kind=write', ...base, '--images=' + img('sheet 01 ok.jpg')], /takes no images/);
  expectRefused('more images than images_max', ['--kind=fix', ...base, '--images=' + [img('extra 1.jpg'), img('extra 2.jpg'), img('extra 3.jpg')].join(',')],
    /3 images listed.*at most 2/);
  expectRefused('an image wider than image_max_px', ['--kind=fix', ...base, '--images=' + img('too wide.jpg')],
    /too wide\.jpg is 1601 x 900 px, over the 1600 px/);
  expectRefused('an image taller than image_max_px', ['--kind=fix', ...base, '--images=' + img('too tall.png')],
    /too tall\.png is 900 x 1700 px, over the 1600 px/);
  expectRefused('a WebP over image_max_px', ['--kind=fix', ...base, '--images=' + img('big.webp')], /big\.webp is 2000 x 1000 px/);
  expectRefused('an image that does not exist', ['--kind=fix', ...base, '--images=' + img('no such sheet.jpg')], /no such sheet\.jpg does not exist/);
  const fake = write(path.join(SHEETS, 'not really.jpg'), 'this is text, not a picture');
  expectRefused('a file that is not an image', ['--kind=fix', ...base, '--images=' + fake], /not really\.jpg is not a PNG, JPEG, GIF or WebP/);
}

async function gateCases(P, taskFile) {
  const sheet = path.join(SHEETS, 'sheet 01 ok.jpg');
  const base = ['--kind=review_still', '--project=' + PROJECT, '--title=Review the stills', '--task=' + taskFile, '--images=' + sheet];
  const withEp = [...base, '--ep=' + EP];

  expectRefused('a review without --ep', base, /needs --ep.*gate/);
  expectRefused('a review with no gate result', withEp, /no gate result.*gate\.cjs/);

  const input = await rules.inputHash(P, EP, 'en');
  writeGate(P, { input_hash: input, pass: false, checks: [{ id: 'type_size', pass: false, count: 3, detail: '3 texts under 24 px', findings: [] }] });
  expectRefused('a review after a failed gate, naming the check', withEp, /the gate failed: type_size/);

  writeGate(P, { input_hash: input, standard_hash: '0000000000000000' });
  expectRefused('a review whose gate ran under another standard', withEp, /another standard/);

  writeGate(P, { input_hash: 'ffffffffffffffff' });
  expectRefused('a review whose gate was made from other inputs', withEp, /the film changed since its gate ran/);

  writeGate(P, { input_hash: input });
  expectRefused('a review with a passing gate but no image', withEp.filter(a => !a.startsWith('--images=')), /needs at least 1 image.*sheet\.cjs/);
  const seven = ['sheet 01 ok.jpg', 'sheet 02 ok.png', 'small.gif', 'extra 1.jpg', 'extra 2.jpg', 'extra 3.jpg', 'extra 4.jpg'];
  expectRefused('a review with seven images', [...withEp, '--images=' + seven.map(n => path.join(SHEETS, n)).join(',')], /7 images listed.*at most 6/);

  const task = fs.readFileSync(taskFile, 'utf8').trim();
  const images = [
    [sheet, 1600, 900],
    [path.join(SHEETS, 'sheet 02 ok.png'), 800, 450],
    [path.join(SHEETS, 'progressive.jpg'), 1280, 720],
    [path.join(SHEETS, 'lossy.webp'), 1200, 675],
    [path.join(SHEETS, 'lossless.webp'), 640, 360],
    [path.join(SHEETS, 'small.gif'), 400, 225],
  ];
  expectWritten('review_still with a passing gate and six sheets (JPEG, PNG, WebP, GIF; sizes as Pillow made them)',
    [...withEp, '--images=' + images.slice(1).map(i => i[0]).join(',')],
    { kind: 'review_still', model: 'sonnet', title: 'Review the stills', task, ep: EP, lang: 'en', images,
      includes: ['Already checked by script', 'type_size', 'Content that is missing, wrong or unreadable blocks approval.', 'Look only at the images listed above',
        'For each finding: the sheet, the shot id and time printed under the tile'] });
  expectWritten('review_cold with a passing gate',
    ['--kind=review_cold', '--project=' + PROJECT, '--ep=' + EP, '--lang=en', '--title=Cold review', '--task=' + taskFile, '--images=' + sheet],
    { kind: 'review_cold', model: 'sonnet', title: 'Cold review', task, ep: EP, lang: 'en', images: [images[0]] });

  // The film changes after its gate: the same call is now refused.
  fs.appendFileSync(path.join(ROOT, 'episodes', EP, 'episode.js'), 'export const added = 1;\n');
  expectRefused('a review after the episode changed', withEp, /the film changed since its gate ran/);
}

function acceptedCases(files, taskFile) {
  const task = fs.readFileSync(taskFile, 'utf8').replace(/\r\n/g, '\n').trim();
  const listFile = write(path.join(DOCS, 'file list.txt'), files.comma + '\r\n\r\n' + files.small[1] + '\r\n');

  expectWritten('write, with a file relative to the current folder (spaces in the path)',
    ['--kind=write', '--project=' + PROJECT, '--ep=' + EP, '--title=Write   the shots of\n one episode', '--task=' + taskFile,
      '--files=docs and notes/notes 0.md,episodes/' + EP + '/episode.js'],
    { kind: 'write', model: 'sonnet', title: 'Write the shots of one episode', task, ep: EP, lang: 'en',
      files: [files.small[0], path.join(ROOT, 'episodes', EP, 'episode.js')] },
    { cwd: ROOT });

  expectWritten('fix, with {root} {ep} {lang} filled in, a list file (a comma in a name), --files twice, one file named twice, two images',
    ['--kind=fix', '--project=' + PROJECT, '--ep=' + EP, '--lang=en', '--title=Fix three findings', '--task=' + taskFile,
      '--files={root}/episodes/{ep}/{lang}/script.json,@' + listFile, '--files=' + files.small[1] + ',' + files.small[2],
      '--images=' + path.join(SHEETS, 'sheet 01 ok.jpg') + ',' + path.join(SHEETS, 'sheet 02 ok.png')],
    { kind: 'fix', model: 'sonnet', title: 'Fix three findings', task, ep: EP, lang: 'en',
      files: [path.join(ROOT, 'episodes', EP, 'en', 'script.json'), files.comma, files.small[1], files.small[2]],
      images: [[path.join(SHEETS, 'sheet 01 ok.jpg'), 1600, 900], [path.join(SHEETS, 'sheet 02 ok.png'), 800, 450]] });

  expectWritten('fix, with a file of exactly file_max_bytes',
    ['--kind=fix', '--project=' + PROJECT, '--title=At the limit', '--task=' + taskFile, '--files=' + files.atLimit],
    { kind: 'fix', model: 'sonnet', title: 'At the limit', task, files: [files.atLimit] });

  const fromStdin = 'Choose: trace all 52 shots again, or only the 9 that changed.\n\nSay which, and why.';
  expectWritten('decide, on the lead tier (model null), the task from stdin, no episode',
    ['--kind=decide', '--project=' + PROJECT, '--title=Scope of the next trace', '--task=-', '--files=' + files.small[0]],
    { kind: 'decide', model: null, title: 'Scope of the next trace', task: fromStdin, files: [files.small[0]] },
    { input: fromStdin + '\n' });

  expectWritten('text, in Spanish',
    ['--kind=text', '--project=' + PROJECT, '--ep=' + EP, '--lang=es', '--title=Translate section 3', '--task=' + taskFile,
      '--files=' + files.small[3]],
    { kind: 'text', model: 'sonnet', title: 'Translate section 3', task, ep: EP, lang: 'es', files: [files.small[3]] });

  expectWritten('summarise, on the small tier, with no file',
    ['--kind=summarise', '--project=' + PROJECT, '--title=Summarise the findings', '--task=' + taskFile],
    { kind: 'summarise', model: 'haiku', title: 'Summarise the findings', task,
      includes: ['None. This job needs no file beyond this brief.', 'No image comes with this job.'] });

  const ids = ledgerLines(WORK).map(line => line.id);
  check('written: every brief has its own id and its own file', new Set(ids).size === ids.length && briefCount(WORK) === ids.length,
    ids.length + ' ledger lines, ' + briefCount(WORK) + ' briefs');
}

function overrideCases(files) {
  const short = write(path.join(DOCS, 'short task.md'), 'Fix finding 2: the label in shot b is cut off at the right edge.');
  const longer = write(path.join(DOCS, 'longer task.md'), 'Fix finding 2: the label in shot b is cut off. '.repeat(4));
  const shortText = fs.readFileSync(short, 'utf8');
  const longerText = fs.readFileSync(longer, 'utf8').trim();

  expectWritten('override: the project maps the standard tier to another model',
    ['--kind=fix', '--project=' + OVERRIDE, '--title=Fix one finding', '--task=' + short, '--files=' + files.small[0]],
    { kind: 'fix', model: 'opus', title: 'Fix one finding', task: shortText, files: [files.small[0]] });
  expectRefused('override: the project lowers fix.brief_max_chars to 80',
    ['--kind=fix', '--project=' + OVERRIDE, '--title=Fix one finding', '--task=' + longer], /task text is 187 characters.*may hold 80/);
  expectWritten('override: the same task is accepted under the engine policy',
    ['--kind=fix', '--project=' + PROJECT, '--title=Fix one finding', '--task=' + longer],
    { kind: 'fix', model: 'sonnet', title: 'Fix one finding', task: longerText });
  expectWritten('override: the project moves summarise to the lead tier',
    ['--kind=summarise', '--project=' + OVERRIDE, '--title=Summarise', '--task=' + short],
    { kind: 'summarise', model: null, title: 'Summarise', task: shortText });
  expectWritten('override: a kind only the project has, on a model named directly',
    ['--kind=sketch', '--project=' + OVERRIDE, '--title=Sketch', '--task=' + short],
    { kind: 'sketch', model: 'haiku', title: 'Sketch', task: shortText });
  expectRefused('override: the other project does not know that kind',
    ['--kind=sketch', '--project=' + PROJECT, '--title=Sketch', '--task=' + short], /no such kind of job: sketch/);
  expectRefused('override: watch stays script only', ['--kind=watch', '--project=' + OVERRIDE, '--title=T', '--task=' + short], /script only/);
}

// ---- what a careless caller does: each of these used to write a brief that silently lacked something.
function callerMistakeCases(files, taskFile) {
  const base = ['--kind=fix', '--project=' + PROJECT, '--title=A test brief', '--task=' + taskFile];

  expectFailed('an option the tool does not have (--file for --files)', [...base, '--file=' + files.small[0]], /unknown option --file /);
  expectFailed('a title left unquoted, so its words arrive as arguments',
    ['--kind=fix', '--project=' + PROJECT, '--title=Fix', 'two', 'findings', '--task=' + taskFile], /unexpected argument "two"/);
  expectFailed('--files with its value as the next argument', [...base, '--files', files.small[0]], /--files needs a value/);
  expectFailed('--task given twice', [...base, '--task=' + files.small[0]], /--task is given twice/);
  expectFailed('--kind given twice', [...base, '--kind=watch'], /--kind is given twice/);
  expectFailed('--project with no value', ['--kind=fix', '--project', '--title=T', '--task=' + taskFile], /--project needs a value/);

  // A project file that is not there used to fall back to the folder's defaults and write into <folder>/out.
  expectFailed('a project file that is not there',
    ['--kind=fix', '--project=' + path.join(ROOT, 'no such.project.json'), '--title=T', '--task=' + taskFile], /no project file or folder at .*no such\.project\.json/);
  check('failed: a project file that is not there writes nothing beside it', !fs.existsSync(path.join(ROOT, 'out')));
  const broken = write(path.join(BASE, 'broken project', 'project.json'), '{ "work": ');
  const cut = expectFailed('a project file that is half written', ['--kind=fix', '--project=' + broken, '--title=T', '--task=' + taskFile],
    /broken project.*cannot be opened/);
  check('failed: a failure prints its reason and the usage, not a stack trace', !/\n\s+at /.test(cut.stderr) && /usage:/.test(cut.stderr), cut.stderr);

  // Episode and language names.
  expectFailed('the episode ".."', [...base, '--ep=..'], /not an episode id/);
  expectFailed('the episode "."', [...base, '--ep=.'], /not an episode id/);
  expectFailed('an episode id in other letter case', [...base, '--ep=' + EP.toUpperCase()], /no episode E01_TEST .*there is e01_test/);
  write(path.join(ROOT, 'episodes', 'a_file'), 'not a folder');
  expectFailed('an episode id that names a file', [...base, '--ep=a_file'], /no episode a_file/);
  expectFailed('the language ".."', [...base, '--ep=' + EP, '--lang=..'], /not a language/);

  // The title is one line, not a second task text.
  expectRefused('a title of 201 characters', ['--kind=fix', '--project=' + PROJECT, '--title=' + 'x'.repeat(201), '--task=' + taskFile],
    /title is 201 characters.*may hold 200/);
  expectWritten('a title of exactly 200 characters',
    ['--kind=fix', '--project=' + PROJECT, '--title=' + 'x'.repeat(200), '--task=' + taskFile],
    { kind: 'fix', model: 'sonnet', title: 'x'.repeat(200), task: fs.readFileSync(taskFile, 'utf8').replace(/\r\n/g, '\n').trim() });

  const huge = expectRefused('a task of 3 million characters on stdin', ['--kind=fix', '--project=' + PROJECT, '--title=T', '--task=-'],
    /task text is 3,000,000 characters/, { input: 'x'.repeat(3000000) });
  check('refused: the refusal of a huge task stays short', huge.stdout.length < 300, huge.stdout.length + ' characters');

  // Kinds that are not in the policy but are in every JavaScript object.
  for (const kind of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    expectRefused('the kind ' + kind, ['--kind=' + kind, '--project=' + PROJECT, '--title=T', '--task=' + taskFile], /no such kind of job/);
  }
  const long = expectRefused('a kind of 5,000 characters is not echoed back', ['--kind=' + 'k'.repeat(5000), '--project=' + PROJECT, '--title=T', '--task=' + taskFile],
    /no such kind of job/);
  check('refused: the refusal of a long kind stays short', long.stdout.length < 400, long.stdout.length + ' characters');
}

// ---- input that is not what it says it is
function hostileInputCases(files, taskFile) {
  const base = ['--kind=fix', '--project=' + PROJECT, '--title=A test brief'];
  const words = 'Fix the headline of shot a: it says "2024", the script says "2025".';

  // A task saved by Windows PowerShell with ">" is UTF-16. It used to go into the brief as bytes with zeros between.
  const le = path.join(DOCS, 'task utf16 le.md');
  fs.writeFileSync(le, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(words + '\r\n', 'utf16le')]));
  expectWritten('a task file in UTF-16 (little endian, as PowerShell writes it)', [...base, '--task=' + le],
    { kind: 'fix', model: 'sonnet', title: 'A test brief', task: words });
  const be = path.join(DOCS, 'task utf16 be.md');
  fs.writeFileSync(be, Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(words + '\n', 'utf16le').swap16()]));
  expectWritten('a task file in UTF-16 (big endian)', [...base, '--task=' + be],
    { kind: 'fix', model: 'sonnet', title: 'A test brief', task: words });
  const bom = write(path.join(DOCS, 'task utf8 bom.md'), '\uFEFF' + words + '\n');
  expectWritten('a task file in UTF-8 with a byte order mark', [...base, '--task=' + bom],
    { kind: 'fix', model: 'sonnet', title: 'A test brief', task: words });
  const binary = path.join(DOCS, 'task binary.md');
  fs.writeFileSync(binary, Buffer.from([70, 105, 120, 0, 1, 2, 0, 65]));
  expectFailed('a task file that is not text', [...base, '--task=' + binary], /is not text/);
  const spanish = 'Corrige el título: dice «año 2024» y el guion dice «año 2025».';
  expectWritten('a task with accents, from a file with accents in its name, listing a file with accents in its name',
    [...base, '--task=' + write(path.join(DOCS, 'tarea año ñ.md'), spanish + '\n'), '--files=' + write(path.join(DOCS, 'guión ñ.md'), 'El guión.\n')],
    { kind: 'fix', model: 'sonnet', title: 'A test brief', task: spanish, files: [path.join(DOCS, 'guión ñ.md')] });

  // Files that are not text. The limits count on about 4 bytes a token; a picture or a video is not that.
  const task = ['--task=' + taskFile];
  const video = path.join(DOCS, 'clip.mp4');
  fs.writeFileSync(video, Buffer.alloc(50000, 0));
  expectRefused('a binary file listed to read', [...base, ...task, '--files=' + video], /clip\.mp4 is not a text file/);
  const disguised = path.join(DOCS, 'picture.txt');
  fs.copyFileSync(path.join(SHEETS, 'extra 1.jpg'), disguised);
  expectRefused('a JPEG listed to read under the name picture.txt', [...base, ...task, '--files=' + disguised], /picture\.txt is an image under another name/);
  expectWritten('an empty file is still a file', [...base, ...task, '--files=' + write(path.join(DOCS, 'empty.md'), '')],
    { kind: 'fix', model: 'sonnet', title: 'A test brief', task: fs.readFileSync(taskFile, 'utf8').replace(/\r\n/g, '\n').trim(), files: [path.join(DOCS, 'empty.md')] });

  // Images cut short: the header is good, the end is missing (a sheet still being written, or whose writer died).
  for (const name of ['sheet 01 ok.jpg', 'sheet 02 ok.png', 'lossy.webp', 'lossless.webp', 'small.gif']) {
    const whole = fs.readFileSync(path.join(SHEETS, name));
    const half = path.join(SHEETS, 'half of ' + name);
    fs.writeFileSync(half, whole.subarray(0, Math.max(40, Math.floor(whole.length / 2))));
    expectRefused('half of ' + name, [...base, ...task, '--images=' + half], /is cut short/);
    const most = path.join(SHEETS, 'all but one byte of ' + name);
    fs.writeFileSync(most, whole.subarray(0, whole.length - 1));
    expectRefused('all but the last byte of ' + name, [...base, ...task, '--images=' + most], /is cut short/);
  }
  expectRefused('a folder listed as an image', [...base, ...task, '--images=' + SHEETS], /is a folder, not an image/);

  // A refusal stays short however many files are bad and however long their names.
  const gone = [0, 1, 2, 3, 4, 5].map(i => path.join(DOCS, 'n'.repeat(120) + i + '.md'));
  const many = expectRefused('six missing files with long names', [...base, ...task, '--files=' + gone.join(',')], /does not exist.*and 2 more/);
  check('refused: every bad file is in "files", the message names four', many.json && many.json.files.length === 6
    && (many.json.refused.match(/does not exist/g) || []).length === 4 && many.json.refused.length < 500, many.stdout.length + ' characters');
}

// ---- a policy with wrong values fails the call: a limit that is not a number would limit nothing.
function policyMistakeCases(taskFile) {
  const rel = p => path.relative(__dirname, p).replace(/\\/g, '/');
  const tryPolicy = (name, agents, kind, pattern) => {
    write(WRONG, JSON.stringify({ _: 'Throwaway: written and removed by brief_test.cjs.', root: rel(ROOT), work: rel(WORK), agents }, null, 2));
    return expectFailed('policy: ' + name, ['--kind=' + kind, '--project=' + WRONG, '--title=T', '--task=' + taskFile], pattern);
  };
  tryPolicy('brief_max_chars is a word', { kinds: { fix: { brief_max_chars: 'lots' } } }, 'fix', /"fix" is wrong: brief_max_chars must be a whole number/);
  tryPolicy('file_max_bytes is negative', { kinds: { fix: { file_max_bytes: -1 } } }, 'fix', /file_max_bytes must be a whole number/);
  tryPolicy('image_max_px is a fraction', { kinds: { fix: { image_max_px: 1600.5 } } }, 'fix', /image_max_px must be a whole number/);
  tryPolicy('total_max_bytes is a word', { kinds: { fix: { total_max_bytes: 'all' } } }, 'fix', /total_max_bytes must be a whole number/);
  tryPolicy('images_min is over images_max', { kinds: { fix: { images_min: 3 } } }, 'fix', /images_min is over images_max/);
  tryPolicy('needs_gate is the word "false"', { kinds: { fix: { needs_gate: 'false' } } }, 'fix', /needs_gate must be true or false/);
  tryPolicy('script_only is 0', { kinds: { watch: { script_only: 0 } } }, 'watch', /script_only must be true or false/);
  tryPolicy('returns is one string', { kinds: { fix: { returns: 'done' } } }, 'fix', /returns must be a list/);
  tryPolicy('a tier that names a number', { tiers: { standard: 5 } }, 'fix', /tier standard must name a model/);
  tryPolicy('a kind whose name is a path', { kinds: { 'a/b': { tier: 'small' } } }, 'a/b', /name of the kind "a\/b"/);

  write(WRONG, JSON.stringify({ root: rel(ROOT), work: rel(WORK), agents: { kinds: { plain: { about: 'a kind with no tier of its own' } } } }));
  expectWritten('policy: a kind with no tier gets the standard tier, and its model is in the result',
    ['--kind=plain', '--project=' + WRONG, '--title=Plain', '--task=' + taskFile],
    { kind: 'plain', model: 'sonnet', title: 'Plain', task: fs.readFileSync(taskFile, 'utf8').replace(/\r\n/g, '\n').trim() });
}

// ---- files another process left half written
async function brokenStateCases(P, taskFile) {
  const sheet = path.join(SHEETS, 'sheet 01 ok.jpg');
  const review = ['--kind=review_cold', '--project=' + PROJECT, '--ep=' + EP, '--title=Cold review', '--task=' + taskFile, '--images=' + sheet];
  const input = await rules.inputHash(P, EP, 'en');
  const good = { ep: EP, lang: 'en', pass: true, at: rules.stamp(), input_hash: input, standard_hash: rules.standardHash(P), checks: [] };
  const whole = JSON.stringify(good, null, 2);
  const gateFile = rules.gateFile(P, EP, 'en');

  // A gate result cut off mid-write used to end the call with "Unexpected end of JSON input" and exit 1.
  for (const [name, text] of [['cut off in the middle', whole.slice(0, whole.length / 2)], ['empty', ''], ['the word null', 'null'], ['a list', '[]'],
    ['checks that are not a list', JSON.stringify({ ...good, checks: 'none' })], ['a check that is null', JSON.stringify({ ...good, checks: [null] })]]) {
    write(gateFile, text);
    const r = expectRefused('a review whose gate result is ' + name, review, /gate result cannot be read.*run gate\.cjs again/);
    check('refused: an unreadable gate result names the gate file and the tool', r.json && r.json.gate === gateFile && r.json.use === 'tools/gate.cjs');
  }
  write(gateFile, whole);
  expectWritten('the same review once the gate result is whole', review,
    { kind: 'review_cold', model: 'sonnet', title: 'Cold review', task: fs.readFileSync(taskFile, 'utf8').trim(), ep: EP, lang: 'en', images: [[sheet, 1600, 900]] });

  const standardFile = rules.standardFile(P);
  const standardText = fs.readFileSync(standardFile, 'utf8');
  fs.writeFileSync(standardFile, standardText.slice(0, 20));
  expectFailed('a review while the standard is half written', review, /standard at .*standard\.json cannot be read/);
  fs.writeFileSync(standardFile, standardText);

  // A ledger whose writer died mid-line: the next record must still be a line of its own.
  const mended = path.join(BASE, 'work mended');
  const fix = ['--kind=fix', '--project=' + PROJECT, '--title=T', '--task=' + taskFile];
  write(path.join(mended, 'ledger.jsonl'), '{"at":"2026-12-25T00:00:00Z","id":"whole"}\n{"at":"2026-12-25T00:00:01Z","id":"cut o');
  const first = brief([...fix, '--work=' + mended]);
  const second = brief([...fix, '--work=' + mended]);
  const lines = fs.readFileSync(path.join(mended, 'ledger.jsonl'), 'utf8').split('\n').filter(Boolean);
  const parsed = lines.map(line => {
    try {
      return JSON.parse(line);
    } catch (e) {
      return null;
    }
  });
  check('ledger: after a line cut off by a dead writer, each new record is a line of its own',
    first.code === 0 && second.code === 0 && lines.length === 4 && parsed[0].id === 'whole' && parsed[1] === null
    && parsed[2] && parsed[2].id === first.json.id && parsed[3] && parsed[3].id === second.json.id, lines.join(' / '));
  check('written: --work is passed on in the line that starts a job',
    first.code === 0 && fs.readFileSync(first.json.brief, 'utf8').includes('"--work=' + mended + '" -- <command>'));

  // A ledger that cannot be written: no brief may stay behind without its ledger line.
  const blocked = path.join(BASE, 'work blocked');
  fs.mkdirSync(path.join(blocked, 'ledger.jsonl'), { recursive: true });
  const r = brief([...fix, '--work=' + blocked]);
  check('failed: a ledger that cannot be written leaves no brief behind',
    r.code === 1 && r.oneLine && /ledger line cannot be written/.test(r.json.error) && briefCount(blocked) === 0, r.stdout + r.stderr);
  const asFile = write(path.join(BASE, 'work is a file'), 'not a folder');
  const w = brief([...fix, '--work=' + asFile]);
  check('failed: a work folder that is a file', w.code === 1 && w.oneLine && /cannot be written/.test(w.json.error), w.stdout + w.stderr);
}

// ---- several callers at once: every brief its own file, every ledger line whole
// ---- the language when --lang is not given, and a gate that could not run its checks
async function languageAndToolErrorCases(P, taskFile) {
  const sheet = path.join(SHEETS, 'sheet 01 ok.jpg');
  const task = fs.readFileSync(taskFile, 'utf8').trim();
  // the same fake project through a file that names Spanish as its main language, with a work folder of its own
  const SPANISH = path.join(BASE, 'spanish.project.json');
  const workEs = path.join(BASE, 'work es');
  const o = { work: workEs };
  write(SPANISH, JSON.stringify({ root: 'fake project', work: 'work es', main_lang: 'es' }, null, 2));
  write(path.join(ROOT, 'episodes', EP, 'es', 'script.json'), JSON.stringify({ sections: [{ id: 's01', text: 'Una linea.' }] }));
  const text = ['--kind=text', '--project=' + SPANISH, '--ep=' + EP, '--title=Rewrite section 1', '--task=' + taskFile];
  expectWritten('main_lang: a brief for an episode without --lang is in the project\'s main language (es), {lang} filled in with it',
    [...text, '--files={root}/episodes/{ep}/{lang}/script.json'],
    { kind: 'text', model: 'sonnet', title: 'Rewrite section 1', task, ep: EP, lang: 'es', files: [path.join(ROOT, 'episodes', EP, 'es', 'script.json')],
      includes: ['language `es`'] }, o);
  expectWritten('main_lang: --lang still wins over it',
    [...text, '--lang=en', '--files={root}/episodes/{ep}/{lang}/script.json'],
    { kind: 'text', model: 'sonnet', title: 'Rewrite section 1', task, ep: EP, lang: 'en', files: [path.join(ROOT, 'episodes', EP, 'en', 'script.json')] }, o);
  expectRefused('main_lang: a review without --lang asks for the gate of es, and the refusal names the command with --lang=es',
    ['--kind=review_still', '--project=' + SPANISH, '--ep=' + EP, '--title=Review', '--task=' + taskFile, '--images=' + sheet],
    new RegExp('no gate result for ' + EP + ' es.*gate\\.cjs ' + EP + ' --lang=es'), o);
  expectRefused('a project that names no main language: the same review asks for the gate of en',
    ['--kind=review_still', '--project=' + PROJECT, '--work=' + workEs, '--ep=' + EP, '--title=Review', '--task=' + taskFile, '--images=' + sheet],
    new RegExp('no gate result for ' + EP + ' en'), o);
  expectWritten('a brief without an episode has no language, whatever the project\'s main one',
    ['--kind=summarise', '--project=' + SPANISH, '--title=Sum it up', '--task=' + taskFile],
    { kind: 'summarise', model: 'haiku', title: 'Sum it up', task }, o);

  // a gate whose checks could not run did not judge the film: the refusal says so
  const review = ['--kind=review_cold', '--project=' + PROJECT, '--ep=' + EP, '--title=Cold review', '--task=' + taskFile, '--images=' + sheet];
  const input = await rules.inputHash(P, EP, 'en');
  writeGate(P, { input_hash: input, pass: false, errors: ['type_size'],
    checks: [{ id: 'type_size', pass: false, error: true, count: 1, detail: 'the check could not run: boom', findings: ['boom'] }] });
  let r = expectRefused('a review after a gate whose check could not run: refused, and it says a tool error, not a fault of the film',
    review, /the gate failed: type_size \(type_size could not run: a tool error, not a fault of the film; "detail" of each in gate\.json says why\)/);
  writeGate(P, { input_hash: input, pass: false, checks: [{ id: 'type_size', pass: false, count: 3, detail: '3 texts under 24 px', findings: [] }] });
  r = expectRefused('a review after a gate the film failed: refused, with no word of a tool error', review, /the gate failed: type_size\. Automatic checks/);
  check('refused: a failed film is not called a tool error', r.json && !/tool error/.test(r.json.refused), r.stdout);
  writeGate(P, { input_hash: input });
  expectWritten('and the same review once the gate passes', review,
    { kind: 'review_cold', model: 'sonnet', title: 'Cold review', task, ep: EP, lang: 'en', images: [[sheet, 1600, 900]] });
  await integrationCases(taskFile, SPANISH, workEs);
}

// The integration list of 26 Dec 2026: the shared defaults and readers every tool takes.
//   item 4  rules.inputHash, rules.gateFile and rules.gateOk take the project's main language when none is given, and the bundle
//           that hash builds is the language's own (<work>/<ep>/<lang>/page.bundle.js), which the tools then serve with serve(P, ep, 0, { lang })
//   item 5  readJSON takes a byte order mark: a project file saved by an editor or by PowerShell's Out-File with one is a project file
function integrationCases(taskFile, spanish, workEs) {
  const lib = require(path.join(ENGINE, 'tools', 'lib.cjs'));
  const Pes = project({ project: spanish, work: workEs });
  check('item 4: lib.mainLang is the project\'s main language, trimmed, else en', lib.mainLang(Pes) === 'es' && lib.mainLang({ cfg: { main_lang: ' pt ' } }) === 'pt' && lib.mainLang({ cfg: {} }) === 'en' && lib.mainLang({ cfg: { main_lang: '  ' } }) === 'en' && lib.mainLang(null) === 'en');
  check('item 4: rules.gateFile without a language is the main language\'s (es)', rules.gateFile(Pes, EP) === rules.gateFile(Pes, EP, 'es') && /[\\/]es[\\/]gate\.json$/.test(rules.gateFile(Pes, EP)), rules.gateFile(Pes, EP));
  return rules.inputHash(Pes, EP).then(async h => {
    check('item 4: rules.inputHash without a language is the main language\'s', h === await rules.inputHash(Pes, EP, 'es'));
    check('item 4: and it built the main language\'s own bundle, <work>/<ep>/es/page.bundle.js', fs.existsSync(path.join(workEs, EP, 'es', 'page.bundle.js')), workEs);
    const bom = path.join(BASE, 'bom.project.json');
    write(bom, '\uFEFF' + JSON.stringify({ root: 'fake project', work: 'work es', main_lang: 'es' }, null, 2));
    check('item 5: readJSON reads a file that starts with a byte order mark', lib.readJSON(bom).main_lang === 'es');
    check('item 5: and project() reads a project file that has one', project({ project: bom }).cfg.main_lang === 'es');
    expectWritten('item 5: a brief is made through a project file with a byte order mark, in its main language',
      ['--kind=text', '--project=' + bom, '--ep=' + EP, '--title=Rewrite section 1', '--task=' + taskFile, '--files={root}/episodes/{ep}/{lang}/script.json'],
      { kind: 'text', model: 'sonnet', title: 'Rewrite section 1', task: fs.readFileSync(taskFile, 'utf8').trim(), ep: EP, lang: 'es', files: [path.join(ROOT, 'episodes', EP, 'es', 'script.json')], includes: ['language `es`'] }, { work: workEs });
  });
}

async function atOnceCase(taskFile) {
  const work = path.join(BASE, 'work at once');
  const argv = [TOOL, '--kind=fix', '--project=' + PROJECT, '--work=' + work, '--title=At once', '--task=' + taskFile];
  const runs = await Promise.all(Array.from({ length: 8 }, () => new Promise(resolve => {
    const child = spawn(process.execPath, argv, { cwd: ENGINE });
    let stdout = '';
    child.stdout.on('data', chunk => {
      stdout += chunk;
    });
    child.stderr.resume();
    child.on('close', code => resolve({ code, stdout }));
  })));
  const ids = runs.map(r => {
    try {
      return JSON.parse(r.stdout).id;
    } catch (e) {
      return null;
    }
  });
  let ledger = [];
  try {
    ledger = ledgerLines(work);
  } catch (e) {
    ledger = [];
  }
  check('at once: eight calls give eight briefs, eight ids and eight whole ledger lines',
    runs.every(r => r.code === 0) && new Set(ids).size === 8 && !ids.includes(null) && briefCount(work) === 8
    && ledger.length === 8 && ids.every(id => ledger.some(line => line.id === id)), runs.map(r => r.code).join(','));
}

// The reader of image headers against Pillow, on files the test did not make itself (whatever sheets and stills the
// engine's proofs have left under proof/, at most 40). Sizes must agree, and no whole file may be called cut short.
function realImageCases() {
  const { imageSize } = require(TOOL);
  const found = [];
  const stood = {};
  const walk = (folder, depth) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (found.length >= 40 || full === BASE) {
        continue;
      }
      if (entry.isDirectory() && depth < 4) {
        walk(full, depth + 1);
      } else if (entry.isFile() && /\.(png|jpe?g|webp|gif)$/i.test(entry.name) && fs.statSync(full).mtimeMs < Date.now() - 60000) {
        found.push(full);
        stood[full] = fs.statSync(full).size;
      }
    }
  };
  walk(path.join(ENGINE, 'proof'), 0);
  const code = [
    'import sys, json',
    'from PIL import Image',
    'out = []',
    'for name in json.loads(sys.stdin.read()):',
    '    try:',
    '        with Image.open(name) as im:',
    '            size = list(im.size)',
    '            im.load()',
    '        out.append(size)',
    '    except Exception:',
    '        out.append(None)',
    'print(json.dumps(out))',
  ].join('\n');
  const r = spawnSync(machine().python, ['-I', '-X', 'utf8', '-c', code], { input: JSON.stringify(found), encoding: 'utf8' });
  const pillow = r.status === 0 ? JSON.parse(r.stdout) : [];
  const differ = [];
  let compared = 0;
  found.forEach((file, i) => {
    const still = fs.existsSync(file) && fs.statSync(file).size === stood[file];
    if (!pillow[i] || !still) {
      return;                  // Pillow could not read it whole, or another tool is writing it: not a file to compare on
    }
    compared += 1;
    const ours = imageSize(file);
    if (!ours || ours.width !== pillow[i][0] || ours.height !== pillow[i][1] || !ours.complete) {
      differ.push(file + ' ' + JSON.stringify(ours) + ' against ' + pillow[i]);
    }
  });
  check('real images: ' + compared + ' of the engine\'s own proof images read as Pillow reads them, none called cut short',
    r.status === 0 && differ.length === 0, r.stderr + differ.join(' | '));
}

// The real series, read where it is. --work sends what is written to the test's own folder.
async function realProjectCases(taskFile) {
  const P = project({ project: ANIA });
  const epDir = P.ep('e13_3.2');
  const listing = () => fs.readdirSync(epDir, { recursive: true }).map(name => {
    const stat = fs.statSync(path.join(epDir, name));
    return name + ' ' + stat.size + ' ' + stat.mtimeMs;
  }).sort().join('\n');
  const before = listing();
  const task = fs.readFileSync(taskFile, 'utf8').trim();
  const base = ['--project=' + ANIA, '--work=' + ANIA_WORK, '--ep=e13_3.2', '--task=' + taskFile];
  const o = { work: ANIA_WORK };

  expectWritten('real series: a fix brief for e13_3.2 in Spanish listing two of its sources',
    ['--kind=fix', ...base, '--lang=es', '--title=Fix two findings in 3.2', '--files={root}/episodes/{ep}/episode.js,{root}/episodes/{ep}/{lang}/script.json'],
    { kind: 'fix', model: 'sonnet', title: 'Fix two findings in 3.2', task, ep: 'e13_3.2', lang: 'es',
      files: [path.join(epDir, 'episode.js'), path.join(epDir, 'es', 'script.json')], includes: [ANIA] }, o);
  expectRefused('real series: the 1.5 MB geo.json is refused by name',
    ['--kind=fix', ...base, '--title=T', '--files={root}/episodes/{ep}/geo.json'], /geo\.json is [\d,]+ bytes, over the 60,000/, o);
  expectRefused('real series: a cold review with no gate result',
    ['--kind=review_cold', ...base, '--title=T', '--images=' + path.join(SHEETS, 'sheet 01 ok.jpg')], /no gate result for e13_3\.2 en/, o);
  expectRefused('real series: watch', ['--kind=watch', ...base, '--title=T'], /job\.cjs/, o);
  expectFailed('real series: an episode that is not there', ['--kind=fix', '--project=' + ANIA, '--work=' + ANIA_WORK, '--ep=e99_9.9', '--title=T', '--task=' + taskFile],
    /no episode e99_9\.9/, o);

  // A review of the real episode. The gate result is written by hand under the redirected work folder with the hashes
  // rules.cjs computes there (it bundles the episode into that folder, not into proof/work).
  const Pw = project({ project: ANIA, work: ANIA_WORK });
  const sheet = path.join(SHEETS, 'sheet 01 ok.jpg');
  const review = ['--kind=review_cold', ...base, '--title=Cold review of 3.2', '--images=' + sheet];
  const input = await rules.inputHash(Pw, 'e13_3.2', 'en');
  const gate = { ep: 'e13_3.2', lang: 'en', pass: true, at: rules.stamp(), input_hash: input, standard_hash: rules.standardHash(Pw),
    checks: [{ id: 'type_size', pass: true, count: 0, detail: '', findings: [] }] };
  write(rules.gateFile(Pw, 'e13_3.2', 'en'), JSON.stringify(gate));
  expectWritten('real series: a cold review of e13_3.2 once its gate passed on the episode as it is',
    review, { kind: 'review_cold', model: 'sonnet', title: 'Cold review of 3.2', task, ep: 'e13_3.2', lang: 'en', images: [[sheet, 1600, 900]],
      includes: ['Already checked by script', 'type_size'] }, o);
  write(rules.gateFile(Pw, 'e13_3.2', 'en'), JSON.stringify({ ...gate, input_hash: '0123456789abcdef' }));
  expectRefused('real series: the same review with a gate made from other inputs', review, /the film changed since its gate ran/, o);
  expectRefused('real series: a Spanish review while only the English gate ran', [...review, '--lang=es'], /no gate result for e13_3\.2 es/, o);
  expectFailed('real series: the episode id in other letter case',
    ['--kind=fix', '--project=' + ANIA, '--work=' + ANIA_WORK, '--ep=E13_3.2', '--title=T', '--task=' + taskFile], /no episode E13_3\.2 .*there is e13_3\.2/, o);
  check('real series: nothing in the episode folder was touched', listing() === before);
  check('real series: nothing was written outside the redirected work folder', !fs.existsSync(path.join(P.root, 'briefs')) && !fs.existsSync(path.join(P.root, 'ledger.jsonl')));
}

async function main() {
  setUp();
  makeImages();
  const taskFile = write(path.join(DOCS, 'the task.md'),
    'Apply these three findings to the episode and nothing else.\r\n\r\n1. Shot `a`: the headline says "2024", the script says "2025".\r\n'
    + '2. Shot `b`: the label is cut off at the right edge.\r\n3. Shot `b`: the arrow points at the wrong bar.\r\n');
  const cleanTask = write(path.join(DOCS, 'review task.md'), 'Look at the sheets. Report content that is missing, wrong or unreadable.\n');
  const files = {
    small: [0, 1, 2, 3, 4, 5, 6].map(i => write(path.join(DOCS, 'notes ' + i + '.md'), '# Notes ' + i + '\n' + 'A line of notes.\n'.repeat(10 + i))),
    comma: write(path.join(DOCS, 'data, with comma.md'), 'A name with a comma in it.\n'),
    atLimit: write(path.join(DOCS, 'at the limit.json'), 'x'.repeat(60000)),
    large: write(path.join(DOCS, 'too large.json'), 'x'.repeat(60001)),
    heavy: [1, 2, 3].map(i => write(path.join(DOCS, 'heavy ' + i + '.js'), 'y'.repeat(55000))),
  };

  policyCases();
  refusalAndFailureCases(files, taskFile);
  await gateCases(project({ project: PROJECT }), cleanTask);
  acceptedCases(files, taskFile);
  reviewScriptCases(files);
  overrideCases(files);
  callerMistakeCases(files, taskFile);
  hostileInputCases(files, taskFile);
  policyMistakeCases(cleanTask);
  await brokenStateCases(project({ project: PROJECT }), cleanTask);
  await languageAndToolErrorCases(project({ project: PROJECT }), cleanTask);
  await atOnceCase(cleanTask);
  realImageCases();
  await realProjectCases(cleanTask);

  for (const own of [TOOL, __filename]) {
    check('no dash in ' + path.basename(own), !DASHES.test(fs.readFileSync(own, 'utf8')));
  }
}

main().catch(e => {
  failures.push('the test itself: ' + (e && e.stack || e));
  console.log('FAIL  the test itself\n' + (e && e.stack || e));
}).finally(() => {
  fs.rmSync(PROJECT, { force: true });
  fs.rmSync(OVERRIDE, { force: true });
  fs.rmSync(WRONG, { force: true });
  console.log('\n' + passed + ' passed, ' + failures.length + ' failed' + (failures.length ? ':\n  ' + failures.join('\n  ') : ''));
  process.exitCode = failures.length ? 1 : 0;
});
