// Proof of rule 4 (RULES.md): tools/fingerprint.cjs and tools/sheet.cjs on episode 3.2 of the ANIA series.
//
//   node proof/rules/sheet_test.cjs          exits 0 only if every case passes (about four minutes, thirteen short Chrome sessions)
//
// It reads the series where it is and never writes there: everything is built under "proof/work/_sheet test" followed by a
// space and an n with a tilde (a space and a letter outside ASCII in every path, on purpose), which is emptied first.
// The throwaway projects made there:
//   series.project.json   the series itself, read in place, with a standard of its own (one sheet at most) and no lock
//   copy/project.json     a copy of the episode's sources and of the cast it imports, which the test then edits
// What is proved:
//   refusals and failures give one line of JSON and the exit codes 2 and 1
//   two runs on the same film give the same fingerprints; the copy gives the same fingerprints as the series
//   the film's breaths are counted in their shots and the clocks agree (episode 3.2 and episode 1.2)
//   one changed text changes one shot (type only); one changed camera changes one shot (world)
//   sheet --all is capped by sheets_max and lists the rest under left_out; the changed mode shows the changed shot only
//   the sheets' pixel sizes, read from the files; the series is as it was; nothing is written outside the test folder
// And what a careless caller, a crash or a hostile input would do (each of these was a defect once):
//   an episode or a language given as a path or in another spelling is an error, and nothing is written outside the work folder
//   an unknown option, a second episode, --shots without a list, --since with --all are errors, not ignored
//   a project without a standard is refused; a standard cut short is an error that names the file
//   a baseline cut short, empty, of another film, of another language or made another way is an error before anything
//   is opened or emptied
//   two runs at once on one film: the second ends with exit 3 and touches nothing; a lock left by a dead run is taken over
//   a change of the type's accent colour alone (the class of #type) changes the fingerprints
//   a failure's result line stays short however long the input was
// And the language: without --lang both tools take the project's main one (project.json "main_lang"), else en, and say
// how to name it when the film has no such language.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ENGINE = path.resolve(__dirname, '..', '..');
const SERIES = path.resolve(ENGINE, '..', 'ania_curso', 'serie');
const T_NAME = '_sheet test \u00f1';
const T = path.join(ENGINE, 'proof', 'work', T_NAME);
const EP = 'e13_3.2';
const { machine, project, readJSON } = require(path.join(ENGINE, 'tools', 'lib.cjs'));
const { standardHash } = require(path.join(ENGINE, 'tools', 'rules.cjs'));
const { compare, oneLine: shortLine } = require(path.join(ENGINE, 'tools', 'fingerprint.cjs'));
const { spawn } = require('child_process');

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log('  ok    ' + name);
  } else {
    failures.push(name);
    console.log('  FAIL  ' + name + (detail === undefined ? '' : '   ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600)));
  }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const inside = (file, dir) => {
  const r = path.relative(dir, file);
  return !!r && !r.startsWith('..') && !path.isAbsolute(r);
};

// Runs a tool. Its stdout must be exactly one line of JSON.
function tool(name, args) {
  const started = Date.now();
  const r = spawnSync(process.execPath, [path.join(ENGINE, 'tools', name), ...args], { cwd: ENGINE, encoding: 'utf8', maxBuffer: 1 << 26 });
  const lines = String(r.stdout || '').split('\n').filter(l => l.trim());
  let json = null;
  try {
    json = lines.length === 1 ? JSON.parse(lines[0]) : null;
  } catch (e) {
    json = null;
  }
  console.log('    ' + name + ' ' + args.join(' ') + '  -> exit ' + r.status + ' in ' + ((Date.now() - started) / 1000).toFixed(1) + ' s');
  return { code: r.status, json, lines, stderr: String(r.stderr || '') };
}

// Starts a tool and goes on: { pid, done } where done resolves like tool() when it has ended.
function toolAsync(name, args) {
  const started = Date.now();
  const child = spawn(process.execPath, [path.join(ENGINE, 'tools', name), ...args], { cwd: ENGINE });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', d => {
    stdout += d;
  });
  child.stderr.on('data', d => {
    stderr += d;
  });
  const done = new Promise(resolve => {
    child.on('close', code => {
      const lines = stdout.split('\n').filter(l => l.trim());
      let json = null;
      try {
        json = lines.length === 1 ? JSON.parse(lines[0]) : null;
      } catch (e) {
        json = null;
      }
      console.log('    ' + name + ' ' + args.join(' ') + '  -> exit ' + code + ' in ' + ((Date.now() - started) / 1000).toFixed(1) + ' s (started beside the test)');
      resolve({ code, json, lines, stderr });
    });
  });
  return { pid: child.pid, done };
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Waits until a file is there, for at most so many seconds.
async function waitForFile(file, seconds) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    if (fs.existsSync(file)) {
      return true;
    }
    await sleep(100);
  }
  return false;
}

// The process id of a process that has ended.
function deadPid() {
  const r = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' });
  return Number(r.stdout.trim());
}

// The size of a JPEG, read from its frame header.
function jpegSize(file) {
  const b = fs.readFileSync(file);
  if (b[0] !== 0xff || b[1] !== 0xd8) {
    throw new Error('not a JPEG: ' + file);
  }
  let i = 2;
  while (i < b.length - 9) {
    if (b[i] !== 0xff) {
      throw new Error('bad JPEG marker in ' + file);
    }
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error('no frame header in ' + file);
}

// Looks into a sheet with Pillow: its size, the colour in the label band under a tile, how bright the tile's picture is.
function lookAtSheet(file, tile, tileW, tileH) {
  const code = [
    'import json, sys',
    'from PIL import Image, ImageStat',
    'im = Image.open(sys.argv[1]).convert("RGB")',
    'x, y, w, h = [int(v) for v in sys.argv[2:6]]',
    'band = im.getpixel((x + w // 2, y + h + 3))',
    'label = im.crop((x, y + h, x + w, y + h + 28)).convert("L")',
    'picture = ImageStat.Stat(im.crop((x, y, x + w, y + h)).convert("L"))',
    'print(json.dumps({"size": im.size, "band": band, "label_max": label.getextrema()[1], "mean": picture.mean[0], "spread": picture.stddev[0]}))',
  ].join('\n');
  const r = spawnSync(machine().python, ['-I', '-X', 'utf8', '-c', code, file, tile.x, tile.y, tileW, tileH].map(String), { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error('could not look at ' + file + ': ' + r.stderr);
  }
  return JSON.parse(r.stdout);
}

// Names, sizes and times of everything in a folder, to prove later that nothing in it changed.
function snapshot(dir, deep) {
  const list = [];
  const walk = d => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        list.push(path.relative(dir, full) + '/');
        if (deep) {
          walk(full);
        }
      } else {
        const st = fs.statSync(full);
        list.push(path.relative(dir, full) + ' ' + st.size + ' ' + st.mtimeMs);
      }
    }
  };
  walk(dir);
  return list;
}
function seriesState() {
  return {
    root: snapshot(SERIES, false),
    episode: snapshot(path.join(SERIES, 'episodes', EP), true),
    episodeTwo: snapshot(path.join(SERIES, 'episodes', 'e02_1.2'), false),
    cast: snapshot(path.join(SERIES, 'cast'), true),
    lib: snapshot(path.join(SERIES, 'lib'), true),
    out: snapshot(path.join(SERIES, 'out', EP, 'en'), false),
    plates: snapshot(path.join(SERIES, 'out', EP, 'en', 'plates', 'obj_a'), false),
  };
}

function copyFiles(from, to, keep) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.isFile() && keep.test(entry.name)) {
      fs.copyFileSync(path.join(from, entry.name), path.join(to, entry.name));
    }
  }
}

// ---------------------------------------------------------------- the two throwaway projects
function makeProjects() {
  if (path.basename(T) !== T_NAME || !inside(T, path.join(ENGINE, 'proof', 'work'))) {
    throw new Error('refusing to empty ' + T);
  }
  fs.rmSync(T, { recursive: true, force: true });
  fs.mkdirSync(T, { recursive: true });
  const legacy = { lib: 'page', 'cast/world.js': 'world/world.js' };
  const seriesFromT = path.relative(T, SERIES).replace(/\\/g, '/');

  // the series, read in place
  fs.writeFileSync(path.join(T, 'series.project.json'), JSON.stringify({
    root: seriesFromT,
    work: 'series work',
    plates: '{root}/out/{ep}/{lang}/plates',
    legacy,
    standard: 'series.standard.json',
    pilot: EP,
  }, null, 1));
  // the same series with its plates looked for where there are none: a frame asked for with --plates cannot come out with one
  fs.writeFileSync(path.join(T, 'noplates.project.json'), JSON.stringify({
    root: seriesFromT,
    work: 'series work',
    plates: 'no plates here/{ep}/{lang}',
    legacy,
    standard: 'series.standard.json',
    pilot: EP,
  }, null, 1));
  fs.writeFileSync(path.join(T, 'series.standard.json'), JSON.stringify({
    bar: ['only missing, wrong or unreadable content blocks a film'],
    checks: {},
    review: { tile_px: 400, frames_per_shot: 3, sheet_max_px: 1600, sheets_max: 1 },
  }, null, 1));

  // the same project with a standard no sheet can be made from
  fs.writeFileSync(path.join(T, 'bad.project.json'), JSON.stringify({
    root: seriesFromT,
    work: 'bad work',
    legacy,
    standard: 'bad.standard.json',
    pilot: EP,
  }, null, 1));
  fs.writeFileSync(path.join(T, 'bad.standard.json'), JSON.stringify({ review: { tile_px: 2000, sheet_max_px: 1600 } }, null, 1));

  // the same project without a standard, and with a standard a crash cut short
  fs.writeFileSync(path.join(T, 'nostd.project.json'), JSON.stringify({
    root: seriesFromT,
    work: 'nostd work',
    legacy,
    standard: 'nostd.standard.json',
    pilot: EP,
  }, null, 1));
  fs.writeFileSync(path.join(T, 'cut.project.json'), JSON.stringify({
    root: seriesFromT,
    work: 'cut work',
    legacy,
    standard: 'cut.standard.json',
    pilot: EP,
  }, null, 1));
  fs.writeFileSync(path.join(T, 'cut.standard.json'), '{ "review": { "tile_px": 320,');

  // the copy: the episode's sources and the cast, to be edited
  const C = path.join(T, 'copy');
  const from = path.join(SERIES, 'episodes', EP);
  const to = path.join(C, 'episodes', EP);
  copyFiles(from, to, /\.(js|json)$/);
  copyFiles(path.join(from, 'en'), path.join(to, 'en'), /\.json$/);
  copyFiles(path.join(from, 'es'), path.join(to, 'es'), /\.(js|json)$/);
  copyFiles(path.join(SERIES, 'cast'), path.join(C, 'cast'), /\.js$/);
  const seriesFromC = path.relative(C, SERIES).replace(/\\/g, '/');
  fs.writeFileSync(path.join(C, 'project.json'), JSON.stringify({
    assets: seriesFromC + '/assets',
    plates: seriesFromC + '/out/{ep}/{lang}/plates',
    legacy,
    pilot: EP,
  }, null, 1));
  fs.writeFileSync(path.join(C, 'standard.json'), JSON.stringify({
    bar: [],
    checks: {},
    review: { tile_px: 320, frames_per_shot: 3, sheet_max_px: 1000, sheets_max: 2 },
  }, null, 1));
}

// ---------------------------------------------------------------- the cases
function refusals(seriesPJ) {
  console.log('\nRefusals and failures (no browser is opened)');
  const oneLine = r => r.lines.length === 1 && r.json !== null;

  let r = tool('sheet.cjs', [EP, '--project=' + seriesPJ]);
  check('sheet without a baseline is refused: exit 2, {"refused"}', r.code === 2 && oneLine(r) && typeof r.json.refused === 'string' && /baseline/.test(r.json.refused), r);

  r = tool('fingerprint.cjs', ['e02_1.2', '--project=' + seriesPJ]);
  check('fingerprint of an episode that is not the pilot, standard not frozen: exit 2', r.code === 2 && oneLine(r) && typeof r.json.refused === 'string', r);

  r = tool('sheet.cjs', ['e02_1.2', '--all', '--project=' + seriesPJ]);
  check('sheet of an episode that is not the pilot, standard not frozen: exit 2', r.code === 2 && oneLine(r) && typeof r.json.refused === 'string', r);

  r = tool('sheet.cjs', [EP, '--shots=open', '--all', '--project=' + seriesPJ]);
  check('sheet with --shots and --all: exit 1, {"error"}', r.code === 1 && oneLine(r) && typeof r.json.error === 'string', r);

  r = tool('fingerprint.cjs', ['e99_9.9', '--project=' + seriesPJ]);
  check('fingerprint of an episode that does not exist: exit 1', r.code === 1 && oneLine(r) && /no episode/.test(r.json.error), r);

  r = tool('fingerprint.cjs', [EP, '--lang=fr', '--project=' + seriesPJ]);
  check('fingerprint in a language the episode does not have: exit 1', r.code === 1 && oneLine(r) && /language/.test(r.json.error), r);

  r = tool('fingerprint.cjs', ['--project=' + seriesPJ]);
  check('fingerprint without an episode: exit 1', r.code === 1 && oneLine(r) && typeof r.json.error === 'string', r);

  r = tool('sheet.cjs', [EP, '--all', '--plates=2', '--project=' + seriesPJ]);
  check('sheet --plates=2: exit 1', r.code === 1 && oneLine(r) && /--plates/.test(r.json.error), r);

  r = tool('fingerprint.cjs', [EP, '--save=../x', '--project=' + seriesPJ]);
  check('fingerprint --save with a path for a name: exit 1', r.code === 1 && oneLine(r) && /plain name/.test(r.json.error), r);

  r = tool('sheet.cjs', [EP, '--all', '--project=' + path.join(T, 'bad.project.json')]);
  check('sheet under a standard whose tile is wider than its sheet: exit 1', r.code === 1 && oneLine(r) && /does not fit/.test(r.json.error), r);

  // names that are paths or other spellings: on Windows they would open the episode and build under another folder
  for (const name of ['../episodes/' + EP, EP.toUpperCase(), EP + '.', 'episodes/../' + EP]) {
    for (const toolName of ['fingerprint.cjs', 'sheet.cjs']) {
      r = tool(toolName, toolName === 'sheet.cjs' ? [name, '--all', '--project=' + seriesPJ] : [name, '--project=' + seriesPJ]);
      check(toolName + ' with the episode given as ' + name + ': exit 1, it is not opened', r.code === 1 && oneLine(r) && /no episode/.test(r.json.error), r);
    }
  }
  check('and nothing was built, in the work folder or beside it', !fs.existsSync(path.join(T, 'episodes')) && !fs.existsSync(path.join(T, 'series work')));
  for (const lang of ['.', 'EN', '../en', 'en/', '']) {
    r = tool('fingerprint.cjs', [EP, '--lang=' + lang, '--project=' + seriesPJ]);
    check('fingerprint with the language given as "' + lang + '": exit 1', r.code === 1 && oneLine(r) && /no language/.test(r.json.error) && /it has: en, es/.test(r.json.error), r);
  }

  r = tool('sheet.cjs', [EP, '--al', '--project=' + seriesPJ]);
  check('sheet with an option it does not know (--al for --all): exit 1, the option is named', r.code === 1 && oneLine(r) && /unknown option --al /.test(r.json.error), r);
  r = tool('fingerprint.cjs', [EP, '--shots=open', '--project=' + seriesPJ]);
  check('fingerprint with an option of sheet.cjs: exit 1', r.code === 1 && oneLine(r) && /unknown option --shots/.test(r.json.error), r);
  r = tool('sheet.cjs', [EP, '--shots=open,', 'obj_a', '--project=' + seriesPJ]);
  check('sheet with a space inside --shots (a second name): exit 1, not half the list', r.code === 1 && oneLine(r) && /one episode at a time/.test(r.json.error), r);
  r = tool('fingerprint.cjs', [EP, 'e02_1.2', '--project=' + seriesPJ]);
  check('fingerprint of two episodes: exit 1', r.code === 1 && oneLine(r) && /one episode at a time/.test(r.json.error), r);
  r = tool('sheet.cjs', [EP, '--shots', '--project=' + seriesPJ]);
  check('sheet --shots without a list: exit 1', r.code === 1 && oneLine(r) && /--shots takes a list/.test(r.json.error), r);
  r = tool('sheet.cjs', [EP, '--shots=,', '--project=' + seriesPJ]);
  check('sheet --shots with an empty list: exit 1', r.code === 1 && oneLine(r) && /--shots takes a list/.test(r.json.error), r);
  r = tool('sheet.cjs', [EP, '--all', '--since=first', '--project=' + seriesPJ]);
  check('sheet --all with --since: exit 1, --since is not ignored', r.code === 1 && oneLine(r) && /--since/.test(r.json.error), r);
  r = tool('sheet.cjs', [EP, '--since=', '--project=' + seriesPJ]);
  check('sheet --since without a name: exit 1', r.code === 1 && oneLine(r) && /--since takes/.test(r.json.error), r);

  r = tool('sheet.cjs', [EP, '--all', '--project=' + path.join(T, 'no such folder', 'project.json')]);
  check('a project file that does not exist: exit 1, one line', r.code === 1 && oneLine(r) && typeof r.json.error === 'string', r);
  for (const toolName of ['fingerprint.cjs', 'sheet.cjs']) {
    r = tool(toolName, [EP, '--project=' + path.join(T, 'nostd.project.json')]);
    check(toolName + ' in a project without a standard: refused, exit 2', r.code === 2 && oneLine(r) && /no standard/.test(r.json.refused), r);
    r = tool(toolName, [EP, '--project=' + path.join(T, 'cut.project.json')]);
    check(toolName + ' under a standard a crash cut short: exit 1, the file is named', r.code === 1 && oneLine(r) && /cut\.standard\.json/.test(r.json.error), r);
  }
  check('those two projects built nothing', !fs.existsSync(path.join(T, 'nostd work')) && !fs.existsSync(path.join(T, 'cut work')));

  const long = shortLine('first line\n   second line\r\n' + 'x'.repeat(5000));
  check('a long message with line breaks becomes one line of 400 characters at most', long.length <= 400 && !/[\r\n]/.test(long) && long.startsWith('first line | second line | x'), long.length);
}

// What must hold in any fingerprint file of a film.
function checkClock(label, fp, time, wantFlow) {
  const shots = fp.shots;
  check(label + ': the film has breaths and they were found', fp.holds > 0 && time.pauses.length === fp.holds, { holds: fp.holds, pauses: time.pauses.length });
  check(label + ': every sampled frame shows the shot it was counted in', fp.edges === 0 && shots.every(s => s.samples.every(x => !x.shows)), fp.edges);
  check(label + ': the shots cover the film frame by frame, from 0 to its last frame',
    shots[0].f0 === 0 && shots.every((s, k) => !shots[k + 1] || shots[k + 1].f0 === s.f1 + 1) && shots[shots.length - 1].f1 + 1 === Math.round(time.total * 30),
    { last: shots[shots.length - 1].f1, total: time.total });
  check(label + ': each shot is sampled at its first and last frame, and at 3 moments or more between',
    shots.every(s => s.samples[0].f === s.f0 && s.samples[s.samples.length - 1].f === s.f1 && (s.samples.length >= 5 || s.f1 - s.f0 < 4)));
  const gap = Math.max(...shots.map(s => Math.max(0, ...s.samples.slice(1).map((x, i) => x.f - s.samples[i].f))));
  check(label + ': no gap between two samples is longer than 2 s', gap <= 61, gap);
  const last = shots[shots.length - 1].samples.slice(-1)[0];
  const breaths = time.total - time.world_total;
  check(label + ': at the film\'s end the film clock is ahead of the world clock by the sum of the breaths (' + breaths.toFixed(1) + ' s)',
    Math.abs(last.f / 30 - last.tw - breaths) < 0.05, { film: last.f / 30, world: last.tw });
  // a breath at a cut: the world stands still, so the middle of the breath has the world of the shot's last frame
  const held = shots.filter(s => {
    const end = s.samples[s.samples.length - 1];
    return s.samples.some(x => x.breath && x.f < end.f && x.tw === end.tw && x.world === end.world);
  });
  check(label + ': in a breath at a cut the world stands still while the film goes on (' + held.length + ' shots)', held.length > 0);
  // a flowing breath: the world runs on slowly, so a film frame inside it falls between two world frames
  const between = shots.reduce((n, s) => n + s.samples.filter(x => Math.abs(x.tw * 30 - Math.round(x.tw * 30)) > 1e-3).length, 0);
  if (wantFlow) {
    check(label + ': inside a flowing breath a film frame falls between two world frames (' + between + ' samples)', between > 0);
  }
  check(label + ': world time never runs backwards', shots.every(s => s.samples.every((x, i) => !i || x.tw >= s.samples[i - 1].tw)));
}

async function seriesCases(seriesPJ) {
  console.log('\nThe series, read in place: fingerprints');
  const work = path.join(T, 'series work');
  const fpPath = path.join(work, EP, 'en', 'shots.fp.json');
  const time = readJSON(path.join(SERIES, 'episodes', EP, 'en', 'time.json'));

  const r1 = tool('fingerprint.cjs', [EP, '--project=' + seriesPJ, '--save=first']);
  check('fingerprint runs: exit 0, one line', r1.code === 0 && r1.json && r1.json.shots > 0, r1);
  check('its file is where the contract says, in the work folder', r1.json && path.resolve(r1.json.file) === fpPath && fs.existsSync(fpPath), r1.json);
  const savedPath = path.join(work, EP, 'en', 'shots.fp.first.json');
  check('--save=first keeps a named copy beside it', r1.json && path.resolve(r1.json.saved || '') === savedPath && fs.existsSync(savedPath), r1.json);
  const first = readJSON(fpPath);
  check('the file lists every shot with a fingerprint', first.shots.length === r1.json.shots && first.shots.every(s => /^[0-9a-f]{16}$/.test(s.fp)) && first.frames_per_shot === 3);
  check('the saved copy is the same fingerprint', same(readJSON(savedPath).shots, first.shots));
  checkClock('episode 3.2', first, time, true);

  const r2 = tool('fingerprint.cjs', [EP, '--project=' + seriesPJ]);
  const second = readJSON(fpPath);
  check('a second run on the same inputs gives identical fingerprints, sample by sample', r2.code === 0 && second.at !== undefined && same(first.shots, second.shots));
  check('and so nothing differs from the saved one', same(compare(second, readJSON(savedPath)), { changed: [], removed: [] }));

  const dir = path.join(work, EP, 'en', 'review');

  console.log('\nThe series: named shots');
  const r4 = tool('sheet.cjs', [EP, '--shots=nope,obj_b', '--project=' + seriesPJ]);
  check('a shot that does not exist: exit 1, the error names it', r4.code === 1 && r4.json && /nope/.test(r4.json.error) && !/obj_b,/.test(r4.json.error.split('(')[0]), r4);
  const many = Array.from({ length: 400 }, (x, i) => 'no_such_shot_number_' + i);
  const r4b = tool('sheet.cjs', [EP, '--shots=' + many.join(',') + ',obj_b', '--project=' + seriesPJ]);
  check('400 shots that do not exist: exit 1, and the one line stays under 500 characters',
    r4b.code === 1 && r4b.lines.length === 1 && r4b.json && /no_such_shot_number_0, /.test(r4b.json.error) && /and 395 more/.test(r4b.json.error) && r4b.lines[0].length < 500, r4b.lines.map(l => l.length));

  // two runs at once on one film: the first holds the lock, the second must leave everything alone
  const lockPath = path.join(dir, 'sheet.lock');
  const beside = toolAsync('sheet.cjs', [EP, '--shots=obj_b', '--plates=0', '--project=' + seriesPJ]);
  const locked = await waitForFile(lockPath, 60);
  const taken = tool('sheet.cjs', [EP, '--shots=open', '--project=' + seriesPJ]);
  check('a second run while the first is at work: exit 3, {"running"} with the first run\'s process id',
    locked && taken.code === 3 && taken.lines.length === 1 && taken.json && typeof taken.json.running === 'string' && taken.json.pid === beside.pid, taken);
  const r5 = await beside.done;
  check('the first run was not disturbed, and its lock is gone when it ends', r5.code === 0 && !fs.existsSync(lockPath) && fs.readdirSync(path.join(dir, 'frames')).every(n => /^obj_b_/.test(n)), fs.readdirSync(path.join(dir, 'frames')));
  const review5 = r5.json && r5.json.file ? readJSON(r5.json.file) : null;
  check('--shots=obj_b --plates=0: 3 tiles of that shot, drawn by the page', r5.code === 0 && review5 && r5.json.tiles === 3 && same(r5.json.changed, ['obj_b']) && review5.sheets[0].tiles.every(t => t.shot === 'obj_b' && t.plate === false), r5);
  const size5 = review5 ? jpegSize(review5.sheets[0].file) : {};
  check('a sheet of 3 tiles is 1200 x 257 px', size5.width === 1200 && size5.height === 257, size5);

  console.log('\nThe series: sheet --all under a standard of one sheet');
  const r3 = tool('sheet.cjs', [EP, '--all', '--project=' + seriesPJ]);
  check('sheet --all runs: exit 0, one line', r3.code === 0 && r3.json && r3.json.mode === 'all', r3);
  const review = r3.json ? readJSON(r3.json.file) : null;
  if (review) {
    check('the result names the sheets: one sheet, sheets_max is 1', r3.json.sheets.length === 1 && path.resolve(r3.json.sheets[0]) === path.join(dir, 'sheet_01.jpg'), r3.json.sheets);
    check('24 tiles: 4 columns of 400 px and 6 rows fit 1600 px', r3.json.tiles === 24 && review.sheets[0].tiles.length === 24, r3.json.tiles);
    check('8 shots are shown, 3 frames each, in the film\'s order',
      same(review.shown, first.shots.slice(0, 8).map(s => s.id)) && review.shown.every(id => review.sheets[0].tiles.filter(t => t.shot === id).length === 3), review.shown);
    check('the other shots are in left_out, each with its tiles and why',
      r3.json.left_out === first.shots.length - 8 && same(review.left_out.map(x => x.shot), first.shots.slice(8).map(s => s.id)) && review.left_out.every(x => x.tiles === 3 && /sheets_max/.test(x.why)), review.left_out.length);
    check('review.json says how to see the rest', review.more === '--shots=' + first.shots.slice(8).map(s => s.id).join(','));
    check('the result\'s "changed" lists every shot of the film', same(r3.json.changed, first.shots.map(s => s.id)));
    const size = jpegSize(review.sheets[0].file);
    check('the sheet file is 1600 x 1542 px, read from the file, and no side is over 1600', size.width === 1600 && size.height === 1542 && same(size, { height: review.sheets[0].height, width: review.sheets[0].width }), size);
    const tilesOk = review.sheets[0].tiles.every(t => {
      const shot = first.shots.find(s => s.id === t.shot);
      const src = jpegSize(t.source);
      return src.width === 1920 && src.height === 1080 && inside(t.source, dir) && t.frame > shot.f0 && t.frame < shot.f1 && Math.abs(t.t - t.frame / 30) < 0.001 && t.x % 400 === 0 && t.y % 257 === 0;
    });
    check('every tile names its shot, film time and source frame (a 1920 x 1080 file inside the review folder)', tilesOk);
    const traced = shot => fs.existsSync(path.join(SERIES, 'out', EP, 'en', 'plates', shot, 'manifest.json'));
    const fromPlates = review.sheets[0].tiles.filter(t => t.plate).length;
    check('the tiles show the path-traced plate wherever the shot has plates (' + fromPlates + ' of 24), the page\'s own picture elsewhere',
      review.sheets[0].tiles.every(t => t.plate === traced(t.shot)) && (fromPlates > 0) === review.shown.some(traced), review.sheets[0].tiles.map(t => t.shot + ' ' + t.plate));
    const look = lookAtSheet(review.sheets[0].file, review.sheets[0].tiles[5], 400, 225);
    check('under a tile there is a label band with light letters, and the tile is a picture, not a blank',
      Math.abs(look.band[0] - 52) < 12 && look.label_max > 180 && look.spread > 4, look);
    check('the earlier run\'s 3 frames and its sheet are gone from the review folder', fs.readdirSync(path.join(dir, 'frames')).length === 24 && fs.readdirSync(dir).filter(n => /^sheet_/.test(n)).length === 1);
    console.log('    sheet to look at: ' + review.sheets[0].file);
  } else {
    check('review.json was written', false);
  }

  return first;
}

function copyCases(copyPJ, seriesFp) {
  console.log('\nThe copy: one text changed, then one camera changed');
  const C = path.join(T, 'copy');
  const lang = path.join(C, 'out', EP, 'en');
  const dir = path.join(lang, 'review');
  const fpPath = path.join(lang, 'shots.fp.json');
  const basePath = path.join(lang, 'shots.fp.baseline.json');
  const lockPath = path.join(dir, 'sheet.lock');

  // in this project the work folder is the default, <root>/out: a path for an episode would build inside the sources
  const rp = tool('fingerprint.cjs', ['../episodes/' + EP, '--project=' + copyPJ]);
  check('the episode given as a path: exit 1, and nothing is built inside the project\'s sources',
    rp.code === 1 && rp.json && /no episode/.test(rp.json.error) && !fs.existsSync(path.join(C, 'episodes', EP, 'page.bundle.js')) && !fs.existsSync(path.join(C, 'out')), rp);

  const r1 = tool('fingerprint.cjs', [EP, '--project=' + copyPJ, '--save']);
  check('fingerprint --save keeps shots.fp.baseline.json', r1.code === 0 && r1.json && path.resolve(r1.json.saved) === basePath && fs.existsSync(basePath), r1);
  const base = readJSON(basePath);
  check('the copy, built in another folder, has the very fingerprints of the series', same(base.shots, seriesFp.shots));

  // 1. one text of the script, shown as a key line in the cold open
  const scriptFile = path.join(C, 'episodes', EP, 'en', 'script.json');
  const scriptBefore = fs.readFileSync(scriptFile);
  const script = JSON.parse(scriptBefore);
  const section = script.sections.find(s => s.n === 1);
  check('the text to change is in the copy\'s script', section && section.texto[0] === 'The answer comes back in seconds.', section && section.texto[0]);
  // the episode itself refuses a key line the voice does not say: the page fails, and the tool must say so in one short line
  section.texto[0] = 'The answer comes back in a moment.';
  fs.writeFileSync(scriptFile, JSON.stringify(script, null, 1));
  const r0 = tool('fingerprint.cjs', [EP, '--project=' + copyPJ]);
  check('a film whose page fails to build: exit 1, one short line with the page\'s error',
    r0.code === 1 && r0.lines.length === 1 && r0.json && /missing spoken cue/.test(r0.json.error) && r0.lines[0].length < 400, r0.lines);
  check('and the fingerprint file is left as it was', same(readJSON(fpPath).shots, base.shots));
  // the same words with other punctuation: the voice still says them, the type on screen differs
  section.texto[0] = 'The answer comes back, in seconds!';
  fs.writeFileSync(scriptFile, JSON.stringify(script, null, 1));
  const r2 = tool('sheet.cjs', [EP, '--project=' + copyPJ, '--since=baseline']);
  const reviewText = r2.json && r2.json.file ? readJSON(r2.json.file) : null;
  check('one changed text: sheet in its changed mode finds one shot', r2.code === 0 && r2.json && r2.json.mode === 'changed' && same(r2.json.changed, ['open']), r2);
  if (reviewText) {
    check('review.json says what changed in it: its type, nothing else', same(reviewText.changed, [{ shot: 'open', what: ['type'] }]) && reviewText.removed.length === 0, reviewText.changed);
    check('the sheet shows that shot only: 3 tiles', r2.json.tiles === 3 && r2.json.sheets.length === 1 && reviewText.sheets[0].tiles.every(t => t.shot === 'open'));
    check('its world did not change, so its path-traced plates are shown', reviewText.stale_plates.length === 0 && reviewText.sheets[0].tiles.every(t => t.plate === true), reviewText.sheets[0].tiles.map(t => t.plate));
  } else {
    check('review.json was written', false);
  }
  const afterText = readJSON(fpPath);
  check('sheet wrote the film\'s present fingerprint; the other ' + (base.shots.length - 1) + ' shots keep theirs',
    afterText.shots.filter((s, k) => s.fp === base.shots[k].fp).length === base.shots.length - 1 && same(compare(afterText, base).changed.map(c => c.shot), ['open']));

  // baselines that must not be compared with: each is an error at once, before the film is opened or the review folder emptied
  console.log('\nThe copy: baselines that cannot be used, and a run that finds the film taken');
  const state = () => JSON.stringify([snapshot(dir, true).filter(line => !/^sheet\.lock /.test(line)), fs.statSync(fpPath).mtimeMs]);
  const stateBefore = state();
  const baseText = fs.readFileSync(basePath, 'utf8');
  const badDir = path.join(T, 'bad baselines');
  fs.mkdirSync(badDir, { recursive: true });
  const badBaselines = [
    ['cut short by a crash', baseText.slice(0, Math.floor(baseText.length / 2)), /cannot be read/],
    ['an empty object', '{}', /not a fingerprint file/],
    ['of another episode', JSON.stringify({ ...base, ep: 'e02_1.2' }), /fingerprint of e02_1\.2 en, not of/],
    ['of another language', JSON.stringify({ ...base, lang: 'es' }), /fingerprint of e13_3\.2 es, not of/],
    ['made by an older fingerprint.cjs', JSON.stringify({ ...base, probe: undefined }), /another version/],
    ['sampled with 5 frames a shot', JSON.stringify({ ...base, frames_per_shot: 5 }), /sampled another way/],
  ];
  badBaselines.forEach(([what, text, pattern], k) => {
    const file = path.join(badDir, 'baseline ' + k + '.json');
    fs.writeFileSync(file, text);
    const rb = tool('sheet.cjs', [EP, '--project=' + copyPJ, '--since=' + file]);
    check('a baseline ' + what + ': exit 1, one line that says so', rb.code === 1 && rb.lines.length === 1 && rb.json && pattern.test(rb.json.error) && rb.lines[0].length < 500, rb.lines);
  });
  check('none of them opened the film or emptied the review folder: the sheet and the fingerprint are as they were', state() === stateBefore);

  // the film taken by another run that is alive (this test's own process stands in for it)
  fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  const rl = tool('sheet.cjs', [EP, '--all', '--project=' + copyPJ]);
  check('a run that finds the film\'s lock held by a living process: exit 3, {"running"} with that process id',
    rl.code === 3 && rl.lines.length === 1 && rl.json && typeof rl.json.running === 'string' && rl.json.pid === process.pid, rl);
  check('it touched nothing, and left the lock to its holder', state() === stateBefore && fs.existsSync(lockPath));
  // the lock of a run that died: the next run (below) must take it over
  fs.writeFileSync(lockPath, JSON.stringify({ pid: deadPid(), at: new Date().toISOString() }));

  // 2. the text put back: nothing to show
  fs.writeFileSync(scriptFile, scriptBefore);
  const r4 = tool('sheet.cjs', [EP, '--project=' + copyPJ, '--since=' + basePath]);
  check('with the edit undone nothing changed: no sheet, exit 0', r4.code === 0 && r4.json && same(r4.json.changed, []) && same(r4.json.sheets, []) && r4.json.tiles === 0, r4);
  check('the lock of a run that died was taken over, and is gone now', r4.code === 0 && /taken over/.test(r4.stderr) && !fs.existsSync(lockPath));
  check('and the old sheet is gone, so nobody reviews a stale one', fs.readdirSync(dir).filter(n => /\.jpg$/.test(n)).length === 0 && fs.readdirSync(path.join(dir, 'frames')).length === 0);
  check('the copy is back to the series\' fingerprints', same(readJSON(fpPath).shots, seriesFp.shots));

  // 3. the type's accent colour, which is a class of #type itself: no box and no text of any piece of type changes
  const episodeFile = path.join(C, 'episodes', EP, 'episode.js');
  const episodeBefore = fs.readFileSync(episodeFile, 'utf8');
  check('the accent is switched on once in the copy\'s episode', episodeBefore.split('accent: true').length === 2);
  fs.writeFileSync(episodeFile, episodeBefore.replace('accent: true', 'accent: false'));
  const ra = tool('fingerprint.cjs', [EP, '--project=' + copyPJ]);
  const accent = ra.code === 0 ? compare(readJSON(fpPath), base) : { changed: [] };
  check('the accent switched off: the fingerprints see it, in the type only (sum_a, whose chapter rule changes colour, among ' + accent.changed.length + ' shots)',
    ra.code === 0 && accent.changed.some(c => c.shot === 'sum_a') && accent.changed.every(c => same(c.what, ['type'])), accent.changed.slice(0, 6));
  fs.writeFileSync(episodeFile, episodeBefore);

  // 4. the camera of one shot (the copy is left in this state, with its sheet to look at). A lock too old to be true is
  // in the way: its process is alive, but no run takes two hours
  fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, at: '2026-01-01T00:00:00Z' }));
  const longAgo = new Date(Date.now() - 2 * 3600 * 1000);
  fs.utimesSync(lockPath, longAgo, longAgo);
  const shotsFile = path.join(C, 'episodes', EP, 'shots_a.js');
  const shotsBefore = fs.readFileSync(shotsFile, 'utf8');
  const cameraWas = 'p: [3.1, 1.72, 2.2]';
  check('the camera position to change is once in the copy\'s shots', shotsBefore.split(cameraWas).length === 2);
  fs.writeFileSync(shotsFile, shotsBefore.replace(cameraWas, 'p: [3.1, 1.9, 2.2]'));
  const r3 = tool('sheet.cjs', [EP, '--project=' + copyPJ]);
  const review = r3.json && r3.json.file ? readJSON(r3.json.file) : null;
  check('one changed camera: sheet finds the one shot whose camera moved', r3.code === 0 && r3.json && r3.json.mode === 'changed' && same(r3.json.changed, ['obj_a']), r3);
  if (review) {
    check('review.json says what changed in it: the world, and nothing new or removed',
      review.changed.length === 1 && review.changed[0].what.includes('world') && !review.changed[0].what.includes('new') && !review.changed[0].what.includes('timing') && review.removed.length === 0, review.changed);
    check('the sheet shows that shot only: 3 tiles, nothing left out',
      r3.json.tiles === 3 && r3.json.left_out === 0 && r3.json.sheets.length === 1 && review.sheets[0].tiles.every(t => t.shot === 'obj_a') && same(review.shown, ['obj_a']), review.shown);
    check('its plates are of the old camera: the page drew the shot itself and review.json says so',
      same(review.stale_plates, ['obj_a']) && review.sheets[0].tiles.every(t => t.plate === false), review.stale_plates);
    const size = jpegSize(review.sheets[0].file);
    check('under the copy\'s standard (tiles of 320 px, a gap of 8) the sheet is 976 x 208 px', size.width === 976 && size.height === 208, size);
    check('the baseline it compared with is the saved one', path.resolve(review.since) === basePath);
    check('the lock too old to be true was taken over, and is gone now', /taken over/.test(r3.stderr) && !fs.existsSync(lockPath));
    console.log('    sheet to look at: ' + review.sheets[0].file);
  } else {
    check('review.json was written', false);
  }

  // 5. the other language of the same film
  const enBefore = fs.statSync(fpPath).mtimeMs;
  const re = tool('fingerprint.cjs', [EP, '--lang=es', '--project=' + copyPJ]);
  const esPath = path.join(C, 'out', EP, 'es', 'shots.fp.json');
  const es = re.code === 0 && fs.existsSync(esPath) ? readJSON(esPath) : null;
  check('the Spanish film is fingerprinted into its own folder, and the English file is not touched',
    re.code === 0 && re.json && path.resolve(re.json.file) === esPath && es && es.lang === 'es' && es.ep === EP && es.shots.length === re.json.shots && es.shots.length > 0 && fs.statSync(fpPath).mtimeMs === enBefore, re);
  const english = new Map(base.shots.map(s => [s.id, s.fp]));
  check('its type is not the English type: every shot that shows type has another fingerprint', es && es.shots.every(s => !s.samples.some(x => x.n) || english.get(s.id) !== s.fp));
  check('no file is left half written: no .tmp beside the fingerprints', !fs.readdirSync(lang).some(n => /\.tmp$/.test(n)) && !fs.readdirSync(path.dirname(esPath)).some(n => /\.tmp$/.test(n)));

  // 6. the language when --lang is not given: the project's main one (project.json "main_lang"), else en
  console.log('\nThe copy: the language when --lang is not given');
  const mainPJ = path.join(C, 'spanish.project.json');
  fs.writeFileSync(mainPJ, JSON.stringify({ ...readJSON(path.join(C, 'project.json')), main_lang: 'es' }, null, 1));
  const enAgain = fs.statSync(fpPath).mtimeMs;
  const rm = tool('fingerprint.cjs', [EP, '--project=' + mainPJ]);
  const es2 = rm.code === 0 && fs.existsSync(esPath) ? readJSON(esPath) : null;
  check('fingerprint without --lang, in a project whose main_lang is es: the Spanish film, into its own folder, the same fingerprints as with --lang=es',
    rm.code === 0 && rm.json && path.resolve(rm.json.file) === esPath && es2 && es2.lang === 'es' && es && same(es2.shots.map(s => [s.id, s.fp]), es.shots.map(s => [s.id, s.fp])) && fs.statSync(fpPath).mtimeMs === enAgain, rm);
  const enBaseline = path.join(T, 'bad baselines', 'english for spanish.json');
  fs.writeFileSync(enBaseline, JSON.stringify(readJSON(fpPath)));
  const esBaseline = path.join(T, 'bad baselines', 'spanish for english.json');
  fs.writeFileSync(esBaseline, JSON.stringify(es2 || {}));
  const rmEn = tool('sheet.cjs', [EP, '--lang=en', '--project=' + mainPJ, '--since=' + esBaseline]);
  check('  --lang still wins over main_lang: with --lang=en a Spanish baseline is the one refused',
    rmEn.code === 1 && rmEn.json && new RegExp('fingerprint of ' + EP.replace('.', '\\.') + ' es, not of ' + EP.replace('.', '\\.') + ' en').test(rmEn.json.error), rmEn.lines);
  const rs = tool('sheet.cjs', [EP, '--project=' + mainPJ, '--since=' + enBaseline]);
  check('sheet without --lang takes the main language too: an English baseline is refused as "not of ' + EP + ' es", before anything is opened',
    rs.code === 1 && rs.json && new RegExp('fingerprint of ' + EP.replace('.', '\\.') + ' en, not of ' + EP.replace('.', '\\.') + ' es').test(rs.json.error), rs.lines);
  const rsEn = tool('sheet.cjs', [EP, '--project=' + copyPJ, '--since=' + enBaseline, '--lang=fr']);
  check('  and a project that names no main language still takes en: the hint to name one comes only when --lang was not given',
    rsEn.code === 1 && rsEn.json && /has no language fr/.test(rsEn.json.error) && !/main_lang/.test(rsEn.json.error), rsEn.lines);
  for (const toolName of ['fingerprint.cjs', 'sheet.cjs']) {
    const rb = tool(toolName, [EP, '--lang', '--project=' + mainPJ]);
    check(toolName + ' with a bare --lang (no value): exit 1 and the error says so; it is not taken for the main language',
      rb.code === 1 && rb.json && /--lang needs a value, written --lang=<value>/.test(rb.json.error), rb.lines);
  }
  const onlyEs = path.join(T, 'only es');
  fs.mkdirSync(path.join(onlyEs, 'episodes', 'e01_solo', 'es'), { recursive: true });
  fs.writeFileSync(path.join(onlyEs, 'episodes', 'e01_solo', 'episode.js'), '// a film in Spanish only\n');
  fs.writeFileSync(path.join(onlyEs, 'episodes', 'e01_solo', 'es', 'time.json'), JSON.stringify({ episode: 'e01_solo', lang: 'es', total: 1, fps: 30, lines: [] }));
  fs.writeFileSync(path.join(onlyEs, 'standard.json'), JSON.stringify({ bar: [], checks: {} }));
  fs.writeFileSync(path.join(onlyEs, 'project.json'), JSON.stringify({ pilot: 'e01_solo' }));
  for (const toolName of ['fingerprint.cjs', 'sheet.cjs']) {
    const rn = tool(toolName, ['e01_solo', '--project=' + path.join(onlyEs, 'project.json')]);
    check(toolName + ' on a film with no English, in a project that names no main language: exit 1, and the error says how to name the language',
      rn.code === 1 && rn.json && /has no language en/.test(rn.json.error) && /it has: es/.test(rn.json.error) && /--lang=<language>/.test(rn.json.error) && /"main_lang"/.test(rn.json.error) && !fs.existsSync(path.join(onlyEs, 'out')), rn.lines);
  }
}

// The integration list of 26 Dec 2026, items 1, 2 and 4 on a real film with breaths (episode 3.2: the film's clock is 78 frames
// ahead of the world's by its second shot): shot.cjs seeks by FILM frame and says so; cycles/export.cjs has --at and --last; both
// take the project's main language.
function exportTool(args) {
  const started = Date.now();
  const r = spawnSync(process.execPath, [path.join(ENGINE, 'cycles', 'export.cjs'), ...args], { cwd: ENGINE, encoding: 'utf8', maxBuffer: 1 << 26 });
  const lines = String(r.stdout || '').split('\n').filter(l => l.trim());
  let json = null;
  try {
    json = lines.length === 1 ? JSON.parse(lines[0]) : null;
  } catch (e) {
    json = null;
  }
  console.log('    export.cjs ' + args.join(' ') + '  -> exit ' + r.status + ' in ' + ((Date.now() - started) / 1000).toFixed(1) + ' s');
  return { code: r.status, json, lines, stderr: String(r.stderr || '') };
}
function integrationCases(seriesPJ, seriesFp, mainPJ) {
  console.log('\nThe series: shot.cjs and export.cjs on the film\'s clock, in the main language');
  const noPlates = path.join(T, 'noplates.project.json');
  const work = path.join(T, 'series work');
  const ob = seriesFp.shots.find(x => x.id === 'obj_b');
  check('episode 3.2 has the shot obj_b, whose film frame is well past its world frame (the film has breaths)', !!ob && ob.f0 > 800, ob && ob.f0);
  const first = ob.f0;

  // item 1: a shot id is the shot on the film's clock
  let r = tool('shot.cjs', [EP, 'obj_b,obj_b+1', '--plates=1', '--project=' + seriesPJ]);
  const f = r.json && r.json.frames || [];
  check('item 1: shot.cjs obj_b is the shot obj_b (on the world clock its start is the end of obj_a), within 3 frames of the fingerprint\'s first frame',
    r.code === 0 && f.length === 2 && f[0].shot === 'obj_b' && f[0].frame >= first && f[0].frame <= first + 3 && f[1].shot === 'obj_b' && Math.abs(f[1].frame - (first + 30)) <= 1, r.json || r.stderr.slice(-300));
  check('item 1: every frame is a whole film frame (the time is not rounded below it), and each says the world frame it drew from',
    f.every(x => Math.abs(x.t * 30 - x.frame) < 1e-6 && Number.isInteger(x.frame) && Number.isInteger(x.world_frame)) && f[0].world_frame < f[0].frame - 60, f);
  check('item 1: both frames have their plate', f.every(x => x.plate === true));
  const half = ((first + 20 + 0.5) / 30).toFixed(7);
  r = tool('shot.cjs', [EP, half, '--plates=1', '--project=' + seriesPJ]);
  check('item 1: a time at half a frame goes to the later frame and still has its plate (it used to come back as the raster, without it)',
    r.code === 0 && r.json.frames[0].frame === first + 21 && r.json.frames[0].plate === true && r.json.frames[0].shot === 'obj_b', r.json || r.stderr.slice(-300));
  r = tool('shot.cjs', [EP, 'obj_b', '--plates=1', '--project=' + noPlates]);
  check('item 1: --plates asked and no plate found: exit 1, an error that says so, and the frames it drew are in the line',
    r.code === 1 && r.json && /--plates asked, and no plate was found for 1 of 1 frames/.test(r.json.error) && r.json.frames && r.json.frames[0].plate === false, r.json || r.stderr.slice(-300));
  r = tool('shot.cjs', [EP, 'obj_b', '--project=' + noPlates]);
  check('item 1: without --plates a frame without a plate is the raster, as before: exit 0, plate false', r.code === 0 && r.json.frames[0].plate === false, r.json || r.stderr.slice(-300));
  r = tool('shot.cjs', [EP, 'obj_b', '--plates=0', '--project=' + noPlates]);
  check('item 1: --plates=0 is no error either', r.code === 0 && r.json.frames[0].plate === false, r.json || r.stderr.slice(-300));
  r = tool('shot.cjs', [EP, 'no_such_shot+1', '--project=' + seriesPJ]);
  check('item 1: a shot the film does not have is still an error', r.code === 1 && /no take and no shot is called no_such_shot/.test(r.json.error), r.json);

  // item 4: no --lang, and the project's main language is es
  r = tool('shot.cjs', [EP, '5', '--plates=0', '--project=' + mainPJ]);
  check('item 4: shot.cjs without --lang draws the main language (es) from its own bundle',
    r.code === 0 && r.json.lang === 'es' && fs.existsSync(path.join(T, 'copy', 'out', EP, 'es', 'page.bundle.js')) && r.json.frames[0].shot !== undefined, r.json || r.stderr.slice(-300));

  // item 2: export --at and --last
  const out = path.join(work, 'export out');
  let w = tool('shot.cjs', [EP, '31.5', '--project=' + seriesPJ]);
  const worldAt = w.json && w.json.frames[0].world_frame;
  const e1 = exportTool([EP, '--at=31.5', '--project=' + seriesPJ, '--out=' + path.join(out, 'at')]);
  const j1 = e1.json && fs.existsSync(path.join(out, 'at', EP, 'en', 'cy', 'shots', 'obj_b.json')) ? readJSON(path.join(out, 'at', EP, 'en', 'cy', 'shots', 'obj_b.json')) : null;
  check('item 2: export --at=31.5 (film seconds) exports the one frame the film clock puts there, the same world frame shot.cjs drew',
    e1.code === 0 && e1.json.frames === 1 && e1.json.shots === 1 && j1 && j1.f0 === worldAt && j1.f1 === worldAt && j1.n === 1 && j1.partial === true && e1.json.partial[0].shot === 'obj_b' && e1.json.partial[0].frame === worldAt && worldAt < 945, [e1.json || e1.stderr.slice(-300), worldAt, j1]);
  const e2 = exportTool([EP, '--at=f945', '--project=' + seriesPJ, '--out=' + path.join(out, 'atf')]);
  check('item 2: --at=f945 (a film frame, which is 31.5 s) is the same frame', e2.code === 0 && e2.json.partial && e2.json.partial[0].frame === worldAt, e2.json || e2.stderr.slice(-300));
  const e3 = exportTool([EP, '--last', '--shots=obj_a,obj_b', '--project=' + seriesPJ, '--out=' + path.join(out, 'last')]);
  const la = e3.json ? ['obj_a', 'obj_b'].map(id => readJSON(path.join(out, 'last', EP, 'en', 'cy', 'shots', id + '.json'))) : [];
  check('item 2: --last exports the last frame of each shot named, and the other shots are left alone',
    e3.code === 0 && e3.json.frames === 2 && la.length === 2 && la.every(j => j.f0 === j.f1 && j.n === 1 && j.f1 === Math.ceil(j.t1 * 30 - 1e-6) - 1) && fs.readdirSync(path.join(out, 'last', EP, 'en', 'cy', 'shots')).filter(n => n.endsWith('.json')).length === 2, [e3.json || e3.stderr.slice(-300), la]);
  const e4 = exportTool([EP, '--at=9999', '--project=' + seriesPJ, '--out=' + path.join(out, 'late')]);
  check('item 2: --at past the end of the film is an error that says how long the film is', e4.code === 1 && e4.json && /the film is 395\.4 s long/.test(e4.json.error), e4.json);
  const e5 = exportTool([EP, '--at=31.5', '--max=3', '--project=' + seriesPJ, '--out=' + path.join(out, 'two')]);
  check('item 2: --at with --max is an error (one part of a shot at a time)', e5.code === 1 && e5.json && /one of them at a time/.test(e5.json.error), e5.json);
  const e6 = exportTool([EP, '--at=soon', '--project=' + seriesPJ, '--out=' + path.join(out, 'three')]);
  check('item 2: --at=soon is not a time', e6.code === 1 && e6.json && /--at is a film time/.test(e6.json.error), e6.json);
  const e7 = exportTool([EP, '--last=1', '--project=' + seriesPJ, '--out=' + path.join(out, 'four')]);
  check('item 2: --last takes no value', e7.code === 1 && e7.json && /--last/.test(e7.json.error), e7.json);
  const e8 = exportTool([EP, '--at=5', '--project=' + mainPJ, '--out=' + path.join(out, 'es')]);
  check('item 4: export without --lang takes the project\'s main language (es)', e8.code === 0 && e8.json.lang === 'es' && /[\\/]es[\\/]cy$/.test(e8.json.cy), e8.json || e8.stderr.slice(-300));
}

function frozenCase(seriesPJ) {
  console.log('\nA frozen standard, and a second film with breaths (episode 1.2)');
  const P = project({ project: seriesPJ });
  fs.writeFileSync(path.join(T, 'series.standard.lock'), JSON.stringify({ hash: standardHash(P), pilot: EP, by: 'sheet_test', at: new Date().toISOString(), langs: ['en'] }));
  const r = tool('fingerprint.cjs', ['e02_1.2', '--project=' + seriesPJ]);
  check('with the standard frozen another episode is fingerprinted: exit 0', r.code === 0 && r.json && r.json.shots > 0, r);
  if (r.code === 0) {
    checkClock('episode 1.2', readJSON(r.json.file), readJSON(path.join(SERIES, 'episodes', 'e02_1.2', 'en', 'time.json')));
  }
}

async function main() {
  const before = seriesState();
  makeProjects();
  const seriesPJ = path.join(T, 'series.project.json');
  const copyPJ = path.join(T, 'copy', 'project.json');

  refusals(seriesPJ);
  const seriesFp = await seriesCases(seriesPJ);
  copyCases(copyPJ, seriesFp);
  integrationCases(seriesPJ, seriesFp, path.join(T, 'copy', 'spanish.project.json'));
  frozenCase(seriesPJ);

  console.log('\nRead only');
  const after = seriesState();
  for (const part of Object.keys(before)) {
    check('the series is as it was: ' + part + ' (' + before[part].length + ' entries)', same(before[part], after[part]));
  }
  const written = [];
  const walk = d => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        written.push(full);
      }
    }
  };
  walk(T);
  const outputs = written.filter(f => /shots\.fp|review[\\/]|page\.bundle\.js$/.test(f));
  check('what the tools built (' + outputs.length + ' files) is under the projects\' work folders in ' + path.relative(ENGINE, T),
    outputs.length > 0 && outputs.every(f => inside(f, path.join(T, 'series work')) || inside(f, path.join(T, 'copy', 'out'))));
  check('the project with the bad standard built nothing', !fs.existsSync(path.join(T, 'bad work')));
  const expected = ['bad baselines', 'bad.project.json', 'bad.standard.json', 'copy', 'cut.project.json', 'cut.standard.json', 'noplates.project.json', 'nostd.project.json', 'only es',
    'series work', 'series.project.json', 'series.standard.json', 'series.standard.lock'];
  check('the test folder holds what the test made and the two work folders, nothing else', same(fs.readdirSync(T).sort(), expected), fs.readdirSync(T).sort());
  check('the copy holds its sources and its work folder, nothing else', same(fs.readdirSync(path.join(T, 'copy')).sort(), ['cast', 'episodes', 'out', 'project.json', 'spanish.project.json', 'standard.json']), fs.readdirSync(path.join(T, 'copy')).sort());

  console.log('\n' + passed + ' passed, ' + failures.length + ' failed');
  if (failures.length) {
    console.log('failed:\n  ' + failures.join('\n  '));
    process.exit(1);
  }
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
