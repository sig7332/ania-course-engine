// Rules 2 and 5 (RULES.md): writes the brief for ONE agent, or refuses to.
//
// A brief is the only thing an agent is handed: a short task, the few files it must read, the few images it must look at,
// what to send back, and the standing lines (one job, never wait on a job, read nothing that is not listed). The kind of job
// decides which model does it and how much may be handed over; both come from agents/policy.json, with the project's own
// "agents" in its project.json laid over it. The caller then starts the agent on the returned model with a prompt that only
// says: Read <brief> and do exactly that.
//
//   node tools/brief.cjs --kind=fix --ep=e02_1.2 [--lang=<language>] --title="..." --task=<file.md> [--files=a,b,c] [--images=x.jpg,y.jpg]
//   node tools/brief.cjs --kind=summarise --title="..." --task=- < task.md          the task text from stdin
//   node tools/brief.cjs --kind=review_cold --ep=e02_1.2 --title="..." --task=t.md --images={work}/{ep}/{lang}/review/sheet_01.jpg
//     -> {"id":"...","brief":"<work>/briefs/<id>.md","kind":"fix","model":"sonnet","chars":2310,"files":3,"images":0}
//
// --project=<project.json or its folder> as in every tool (default: the current folder), and --work=<folder> to send what
// is written somewhere else. Every value is given as --name=value. A word that is not an option, an option this tool does
// not have (--file for --files) and an option given twice (other than --files and --images) fail the call: a brief that
// silently lacks its files costs more than a call made again.
// --files and --images take paths separated by commas, may be given more than once, and take @list.txt (one path per line,
// for paths with a comma in them). A path is absolute or relative to the current folder; {root}, {work}, {ep} and {lang}
// are filled in as in project.json. --ep is needed only by a kind that needs a gate. With --ep, the language is --lang,
// else the project's main one (project.json "main_lang"), else en: as tools/pipeline.cjs and tools/gate.cjs take it.
// The task file, stdin and a list file are read as UTF-8, or as UTF-16 when they start with its byte order mark (which is
// what Windows PowerShell writes with ">").
// "model" is null for the lead tier: the session's own model. "chars" is the length of the whole brief file, which is what
// the agent reads; "task_chars" is the length of the task text, which is what the kind's brief_max_chars limits.
//
// It writes <work>/briefs/<id>.md, appends {at, id, kind, model, ep, lang, chars, task_chars, files, bytes, images} to
// <work>/ledger.jsonl, and prints one line of JSON. Exit 0 written, 1 failed (a missing, unknown or doubled option, no such
// project, task file or episode, a task that is not text, a policy with a wrong value), 2 refused by a rule
// ({"refused":"..."}; nothing is written):
//   the kind is script only (watch: use job.cjs; check: use gate.cjs), or the policy has no such kind;
//   the task text is longer than brief_max_chars, or the title longer than 200 characters;
//   more files than files_max, a file that does not exist, is a folder, is an image, is not text, or is larger than
//     file_max_bytes, or all files together larger than total_max_bytes;
//   more images than images_max or fewer than images_min, an image that does not exist, is not a PNG, JPEG, GIF or WebP,
//     is cut short (half written), or is wider or taller than image_max_px;
//   the kind needs a gate and <work>/<ep>/<lang>/gate.json is missing, unreadable, failed, or was made from other inputs.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ENGINE, project, args, readJSON } = require('./lib.cjs');
const rules = require('./rules.cjs');
const gateTool = require('./gate.cjs');

const USAGE = 'usage: node tools/brief.cjs --kind=<kind> [--ep=<ep>] [--lang=<language>] --title="..." --task=<file.md or - for stdin>'
  + ' [--files=a,b,c] [--images=x.jpg,y.jpg] [--project=<project.json>] [--work=<folder>]\n';

// What a kind is given when the policy leaves a field out (the figures of RULES.md).
const DEFAULTS = {
  about: '',
  tier: 'standard',
  brief_max_chars: 6000,
  files_max: 12,
  file_max_bytes: 200000,
  images_max: 0,
  images_min: 0,
  image_max_px: 1600,
  needs_gate: false,
  script_only: false,
  returns: ['First line: `done`, `not done` or `blocked`, and one sentence that says why.'],
};

const OPTIONS = ['kind', 'ep', 'lang', 'title', 'task', 'files', 'images', 'project', 'work'];
const REPEATABLE = ['files', 'images'];
const WHOLE_NUMBERS = ['brief_max_chars', 'files_max', 'file_max_bytes', 'images_max', 'images_min', 'image_max_px'];
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
const SAFE_NAME = /^[A-Za-z0-9_.-]+$/;
const ONLY_DOTS = /^\.+$/;
const TITLE_MAX_CHARS = 200;       // a title is one line; a longer one is task text that dodges brief_max_chars
const NAMED_PROBLEMS = 4;          // a refusal names this many bad files, and counts the rest
const HEAD_BYTES = 4 * 1024 * 1024;

// A call that cannot be carried out as written (exit 1). A rule saying no is rules.refuse (exit 2).
class Usage extends Error {
  constructor(message) {
    super(message);
    this.usage = true;
  }
}

function fail(message) {
  throw new Usage(message);
}

const number = n => n.toLocaleString('en-US');
const plural = (n, word) => number(n) + ' ' + word + (n === 1 ? '' : 's');
// What the caller wrote, cut short, so that a refusal never echoes a long value back.
const cut = (text, max = 80) => (text.length > max ? text.slice(0, max) + '...' : text);

// Every argument is --name=value with a name this tool has. Anything else fails the call instead of being dropped.
function checkArguments(argv) {
  const given = {};
  for (const arg of argv) {
    if (!arg.startsWith('--')) {
      fail('unexpected argument "' + cut(arg) + '": every value is given as --name=value, in quotes when it holds a space');
    }
    const name = arg.slice(2).split('=')[0];
    if (!OPTIONS.includes(name)) {
      fail('unknown option --' + cut(name) + ' (options: ' + OPTIONS.map(o => '--' + o).join(', ') + ')');
    }
    if (!arg.includes('=')) {
      fail('--' + name + ' needs a value: --' + name + '=...');
    }
    given[name] = (given[name] || 0) + 1;
    if (given[name] > 1 && !REPEATABLE.includes(name)) {
      fail('--' + name + ' is given twice');
    }
  }
}

// Text as the caller saved it: UTF-8, with or without a byte order mark, or UTF-16 with one.
function decodeText(bytes, what) {
  let text;
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    text = bytes.toString('utf16le', 2);
  } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const even = bytes.length - (bytes.length % 2);
    text = Buffer.from(bytes.subarray(2, even)).swap16().toString('utf16le');
  } else {
    text = bytes.toString('utf8').replace(/^\uFEFF/, '');
  }
  if (text.includes('\0')) {
    fail(what + ' is not text (it holds zero bytes): save it as UTF-8');
  }
  return text;
}

// Every value given for --<name>, in order: split on commas, @file read as one path per line, blanks dropped.
function listOption(name) {
  const prefix = '--' + name + '=';
  const items = [];
  for (const arg of process.argv.slice(2)) {
    if (!arg.startsWith(prefix)) {
      continue;
    }
    for (const part of arg.slice(prefix.length).split(',')) {
      const value = part.trim();
      if (!value) {
        continue;
      }
      if (!value.startsWith('@')) {
        items.push(value);
        continue;
      }
      const listFile = path.resolve(value.slice(1));
      if (!fs.existsSync(listFile) || !fs.statSync(listFile).isFile()) {
        fail('no list file at ' + listFile + ' (given as --' + name + '=@...)');
      }
      for (const line of decodeText(fs.readFileSync(listFile), 'the list file ' + listFile).split(/\r?\n/)) {
        if (line.trim()) {
          items.push(line.trim());
        }
      }
    }
  }
  return items;
}

// Paths as the caller wrote them, made absolute, each one once.
function resolvePaths(items, P, ep, lang) {
  const seen = new Set();
  const paths = [];
  for (const item of items) {
    let filled = item.replace(/\{work\}/g, P.work).replace(/\{root\}/g, P.root);
    if (ep) {
      filled = filled.replace(/\{ep\}/g, ep);
    }
    if (lang) {
      filled = filled.replace(/\{lang\}/g, lang);
    }
    const full = path.resolve(filled);
    const key = process.platform === 'win32' ? full.toLowerCase() : full;
    if (!seen.has(key)) {
      seen.add(key);
      paths.push(full);
    }
  }
  return paths;
}

// The task text: a file, or stdin when the option is "-".
function readTask(option) {
  if (typeof option !== 'string' || option === '') {
    fail('give the task text: --task=<file.md>, or --task=- to read it from stdin');
  }
  let bytes;
  let what;
  if (option === '-') {
    if (process.stdin.isTTY) {
      fail('--task=- reads the task from stdin, and nothing is piped in');
    }
    try {
      bytes = fs.readFileSync(0);
    } catch (e) {
      fail('--task=- reads the task from stdin, and stdin could not be read (' + (e.code || e.message) + ')');
    }
    what = 'the task on stdin';
  } else {
    const file = path.resolve(option);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      fail('no task file at ' + file);
    }
    bytes = fs.readFileSync(file);
    what = 'the task file ' + file;
  }
  const text = decodeText(bytes, what).replace(/\r\n/g, '\n').trim();
  if (!text) {
    fail('the task text is empty');
  }
  return text;
}

// ---- the project, the policy and the kind

function openProject(opt) {
  const named = opt.project || process.env.FILM_PROJECT || process.cwd();
  if (!fs.existsSync(path.resolve(named))) {
    fail('no project file or folder at ' + path.resolve(named));
  }
  try {
    return project(opt);
  } catch (e) {
    fail('the project at ' + path.resolve(named) + ' cannot be opened: ' + e.message);
  }
  return null;
}

function readPolicy(P) {
  try {
    return rules.policy(P);
  } catch (e) {
    fail('the policy cannot be read (' + path.join(ENGINE, 'agents', 'policy.json') + '): ' + e.message);
  }
  return null;
}

// The kind's limits and its model. A kind the policy does not have is refused; a kind with a wrong value fails the call,
// because a limit that is not a number would not limit anything.
function kindOf(pol, kind) {
  const own = Object.prototype.hasOwnProperty.call(pol.kinds, kind) ? pol.kinds[kind] : null;
  if (!own || typeof own !== 'object' || Array.isArray(own)) {
    rules.refuse('no such kind of job: ' + cut(kind, 60) + ' (kinds: ' + Object.keys(pol.kinds).join(', ') + ')');
  }
  if (!SAFE_NAME.test(kind)) {
    fail('the name of the kind "' + cut(kind, 60) + '" may hold only letters, digits, "_", "." and "-"');
  }
  const K = { ...DEFAULTS, ...own };
  const wrong = [];
  for (const field of WHOLE_NUMBERS) {
    if (!Number.isInteger(K[field]) || K[field] < 0) {
      wrong.push(field + ' must be a whole number, 0 or more');
    }
  }
  if (K.total_max_bytes !== undefined && (!Number.isInteger(K.total_max_bytes) || K.total_max_bytes < 0)) {
    wrong.push('total_max_bytes must be a whole number, 0 or more');
  }
  if (Number.isInteger(K.images_min) && Number.isInteger(K.images_max) && K.images_min > K.images_max) {
    wrong.push('images_min is over images_max');
  }
  for (const field of ['needs_gate', 'script_only']) {
    if (typeof K[field] !== 'boolean') {
      wrong.push(field + ' must be true or false');
    }
  }
  for (const field of ['about', 'use', 'how']) {
    if (K[field] !== undefined && typeof K[field] !== 'string') {
      wrong.push(field + ' must be text');
    }
  }
  if (!Array.isArray(K.returns) || !K.returns.length || K.returns.some(line => typeof line !== 'string' || !line.trim())) {
    wrong.push('returns must be a list of lines of text');
  }
  let model = null;
  if (typeof K.tier !== 'string' || !K.tier) {
    wrong.push('tier must be the name of a tier or of a model');
  } else {
    const tiers = pol.tiers || {};
    model = Object.prototype.hasOwnProperty.call(tiers, K.tier) ? tiers[K.tier] : K.tier;
    if (model !== null && (typeof model !== 'string' || !model)) {
      wrong.push('the tier ' + K.tier + ' must name a model, or be null for the session\'s own model');
    }
  }
  if (wrong.length) {
    fail('the policy for the kind "' + kind + '" is wrong: ' + wrong.join('; ')
      + ' (agents/policy.json, or "agents" in the project file)');
  }
  return { K, model };
}

// The episode as its folder is named, letter for letter: the id goes into the brief's name and the ledger.
function checkEpisode(P, ep) {
  if (!SAFE_NAME.test(ep) || ONLY_DOTS.test(ep)) {
    fail('not an episode id: ' + cut(ep));
  }
  const names = fs.readdirSync(P.episodes);
  if (names.includes(ep) && fs.statSync(P.ep(ep)).isDirectory()) {
    return;
  }
  const near = names.find(name => name.toLowerCase() === ep.toLowerCase() && fs.statSync(P.ep(name)).isDirectory());
  fail('no episode ' + ep + ' in ' + P.episodes + (near ? ' (there is ' + near + ')' : ''));
}

// ---- image sizes, read from the file's header (no decoding, no other program).

function pngSize(b) {
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.toString('latin1', 12, 16) !== 'IHDR') {
    return null;
  }
  return { format: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function gifSize(b) {
  const magic = b.toString('latin1', 0, 6);
  if (b.length < 10 || (magic !== 'GIF87a' && magic !== 'GIF89a')) {
    return null;
  }
  return { format: 'gif', width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
}

// JPEG: walk the segments to the start-of-frame marker, which carries the size.
function jpegSize(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) {
    return null;
  }
  let at = 2;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) {
      return null;
    }
    const marker = b[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const standsAlone = marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);
    if (standsAlone) {
      at += 2;
      continue;
    }
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      return { format: 'jpeg', width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) };
    }
    if (marker === 0xd9 || marker === 0xda) {
      return null;
    }
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

// WebP: three kinds of first chunk (lossy, lossless, extended), each with its own place for the size.
function webpSize(b) {
  if (b.length < 30 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunk = b.toString('latin1', 12, 16);
  if (chunk === 'VP8 ') {
    return { format: 'webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    const bits = b.readUInt32LE(21);
    return { format: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') {
    return { format: 'webp', width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  }
  return null;
}

// {format, width, height} from the first bytes of a PNG, JPEG, GIF or WebP, or null when they are none of them.
function imageHeader(head) {
  const size = pngSize(head) || jpegSize(head) || gifSize(head) || webpSize(head);
  return size && size.width > 0 && size.height > 0 ? size : null;
}

// Whether the file ends as its format ends. A sheet that is still being written, or whose writer died, has a good header
// and no end: an agent that opens it gets an error or half a picture.
function endsWell(format, head, tail, fileSize) {
  if (format === 'png') {
    return tail.includes(Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]));     // "IEND" and its checksum
  }
  if (format === 'jpeg') {
    return tail.includes(Buffer.from([0xff, 0xd9]));
  }
  if (format === 'gif') {
    let last = tail.length - 1;
    while (last >= 0 && tail[last] === 0) {
      last -= 1;
    }
    return last >= 0 && tail[last] === 0x3b;
  }
  return head.readUInt32LE(4) + 8 <= fileSize;       // WebP says its own length
}

// The first bytes of a file (the size sits there in every format but JPEG, where metadata can come first: 4 MB is far
// more than any header), its last 64 bytes and its length.
function readEnds(file, headBytes) {
  const handle = fs.openSync(file, 'r');
  try {
    const fileSize = fs.fstatSync(handle).size;
    const head = Buffer.alloc(Math.min(fileSize, headBytes));
    fs.readSync(handle, head, 0, head.length, 0);
    const tail = Buffer.alloc(Math.min(fileSize, 64));
    fs.readSync(handle, tail, 0, tail.length, fileSize - tail.length);
    return { head, tail, fileSize };
  } finally {
    fs.closeSync(handle);
  }
}

// {width, height, complete} of an image file, or null when it is not a PNG, JPEG, GIF or WebP.
function imageSize(file) {
  const { head, tail, fileSize } = readEnds(file, HEAD_BYTES);
  const size = imageHeader(head);
  if (!size) {
    return null;
  }
  return { width: size.width, height: size.height, complete: endsWell(size.format, head, tail, fileSize) };
}

// ---- the checks. Each one returns what goes in the brief, or refuses and says which file is at fault.

// One refusal for all the bad files of a list: the first few by name with the reason, the rest counted, and every full
// path under `key`.
function refuseListed(what, key, problems) {
  const named = problems.slice(0, NAMED_PROBLEMS).map(p => cut(path.basename(p.file)) + ' ' + p.why);
  const more = problems.length - named.length;
  rules.refuse(what + ' cannot go in this brief: ' + named.join('; ') + (more > 0 ? '; and ' + more + ' more' : ''),
    { [key]: problems.map(p => p.file) });
}

function checkFiles(paths, kind, K) {
  if (paths.length > K.files_max) {
    const allowed = K.files_max === 0 ? 'none' : 'at most ' + K.files_max;
    rules.refuse(plural(paths.length, 'file') + ' listed and a ' + kind + ' brief may list ' + allowed
      + ': give the agent only what this one job needs', { limit: 'files_max' });
  }
  const files = [];
  const problems = [];
  for (const file of paths) {
    if (!fs.existsSync(file)) {
      problems.push({ file, why: 'does not exist' });
      continue;
    }
    const stat = fs.statSync(file);
    if (!stat.isFile()) {
      problems.push({ file, why: 'is a folder, not a file' });
      continue;
    }
    if (IMAGE_EXTENSIONS.includes(path.extname(file).toLowerCase())) {
      problems.push({ file, why: 'is an image: list it with --images' });
      continue;
    }
    if (stat.size > K.file_max_bytes) {
      problems.push({
        file,
        why: 'is ' + number(stat.size) + ' bytes, over the ' + number(K.file_max_bytes) + ' a ' + kind
          + ' brief allows for one file',
      });
      continue;
    }
    // The limits count on text, about 4 bytes a token. A picture under another name, a sound or a video is neither
    // readable nor that cheap.
    const { head } = readEnds(file, 65536);
    if (imageHeader(head)) {
      problems.push({ file, why: 'is an image under another name: list it with --images' });
      continue;
    }
    if (head.includes(0)) {
      problems.push({ file, why: 'is not a text file (it holds zero bytes): an agent cannot read it' });
      continue;
    }
    files.push({ path: file, bytes: stat.size });
  }
  if (problems.length) {
    refuseListed('a file', 'files', problems);
  }
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  const totalMax = K.total_max_bytes === undefined ? K.file_max_bytes * K.files_max : K.total_max_bytes;
  if (total > totalMax) {
    const largest = files.slice().sort((a, b) => b.bytes - a.bytes)[0];
    rules.refuse('the files listed are ' + number(total) + ' bytes together, over the ' + number(totalMax) + ' a ' + kind
      + ' brief allows (the largest is ' + path.basename(largest.path) + ', ' + number(largest.bytes)
      + ' bytes): list fewer, or cut the job in two', { limit: 'total_max_bytes' });
  }
  return { files, bytes: total };
}

function checkImages(paths, kind, K) {
  if (paths.length > K.images_max) {
    const allowed = K.images_max === 0 ? 'takes no images' : 'takes at most ' + K.images_max;
    rules.refuse(plural(paths.length, 'image') + ' listed and a ' + kind + ' brief ' + allowed
      + ': show a contact sheet of the shots that changed (tools/sheet.cjs), never single frames or a whole film',
      { limit: 'images_max' });
  }
  if (paths.length < K.images_min) {
    rules.refuse('a ' + kind + ' brief needs at least ' + plural(K.images_min, 'image') + ' to look at and '
      + (paths.length ? 'only ' + paths.length + ' was listed' : 'none was listed')
      + ': make the contact sheets with tools/sheet.cjs and list them with --images', { limit: 'images_min' });
  }
  const images = [];
  const problems = [];
  for (const file of paths) {
    if (!fs.existsSync(file)) {
      problems.push({ file, why: 'does not exist' });
      continue;
    }
    if (!fs.statSync(file).isFile()) {
      problems.push({ file, why: 'is a folder, not an image' });
      continue;
    }
    const size = imageSize(file);
    if (!size) {
      problems.push({ file, why: 'is not a PNG, JPEG, GIF or WebP image' });
      continue;
    }
    if (!size.complete) {
      problems.push({ file, why: 'is cut short (half written, or its writer died): make it again' });
      continue;
    }
    if (size.width > K.image_max_px || size.height > K.image_max_px) {
      problems.push({
        file,
        why: 'is ' + size.width + ' x ' + size.height + ' px, over the ' + K.image_max_px + ' px a ' + kind
          + ' brief allows on the long side',
      });
      continue;
    }
    images.push({ path: file, width: size.width, height: size.height });
  }
  if (problems.length) {
    refuseListed('an image', 'images', problems);
  }
  return images;
}

// A kind that needs a gate gets its brief only when the automatic checks passed on the film as it is now.
async function checkGate(P, kind, ep, lang) {
  if (!ep) {
    rules.refuse('a ' + kind + ' brief needs --ep: it is written only after that episode passed its gate (tools/gate.cjs)',
      { use: 'tools/gate.cjs' });
  }
  const file = rules.gateFile(P, ep, lang);
  const no = why => rules.refuse('no ' + kind + ' brief for ' + ep + ' ' + lang + ': ' + why
    + '. Automatic checks run before any model looks (node tools/gate.cjs ' + ep + ' --lang=' + lang + ')',
    { use: 'tools/gate.cjs', gate: file });
  const unreadable = 'the gate result cannot be read (half written, or not a gate result): run gate.cjs again';

  // A gate result that a dead or still running gate left half written is no gate result.
  if (fs.existsSync(file)) {
    let gate = null;
    try {
      gate = readJSON(file);
    } catch (e) {
      gate = null;
    }
    const isObject = gate && typeof gate === 'object' && !Array.isArray(gate);
    const checksOk = isObject && (gate.checks === undefined
      || (Array.isArray(gate.checks) && gate.checks.every(c => c && typeof c === 'object')));
    if (!checksOk) {
      no(unreadable);
    }
  }
  try {
    rules.standardHash(P);
  } catch (e) {
    fail('the standard at ' + rules.standardFile(P) + ' cannot be read: ' + e.message);
  }
  let verdict;
  try {
    verdict = await rules.gateOk(P, ep, lang);
  } catch (e) {
    if (e instanceof SyntaxError) {
      no(unreadable);                                  // written over between the look above and this one
    }
    throw e;
  }
  if (!verdict.ok) {
    // a gate that did not pass because checks could not run (gate.json "errors") is a tool error, not a fault of the
    // film: the refusal says so, so nobody is sent to fix a film that was never judged
    let crashed = [];
    try {
      const gate = readJSON(file);
      crashed = Array.isArray(gate.errors) ? gate.errors.filter(id => typeof id === 'string').slice(0, 12) : [];
    } catch (e) {
      crashed = [];
    }
    no(verdict.why + (crashed.length ? ' (' + crashed.join(', ') + ' could not run: a tool error, not a fault of the film; "detail" of each in gate.json says why)' : ''));
  }
  return verdict.gate;
}

// ---- the brief itself: everything an agent told only "Read <brief> and do exactly that" needs.

function briefText(b) {
  const quoted = p => '`' + p + '`';
  const lines = [];
  lines.push('# ' + b.title);
  lines.push('');
  let head = 'Brief ' + quoted(b.id) + '. Kind: ' + quoted(b.kind) + (b.K.about ? ' (' + b.K.about + ')' : '') + '.';
  if (b.ep) {
    head += ' Episode ' + quoted(b.ep) + ', language ' + quoted(b.lang) + '.';
  } else if (b.lang) {
    head += ' Language ' + quoted(b.lang) + '.';
  }
  head += ' Project: ' + quoted(b.projectPath) + '.';
  lines.push(head);
  lines.push('');
  lines.push('## The job');
  lines.push('');
  lines.push(b.task);
  lines.push('');
  lines.push('## Files to read');
  lines.push('');
  if (b.files.length) {
    lines.push('Read each of these once, in full, before you start. They are all this job needs.');
    lines.push('');
    for (const f of b.files) {
      lines.push('- ' + quoted(f.path) + ' (' + number(f.bytes) + ' bytes)');
    }
  } else {
    lines.push('None. This job needs no file beyond this brief.');
  }
  lines.push('');
  if (b.images.length) {
    lines.push('## Images to look at');
    lines.push('');
    for (const i of b.images) {
      lines.push('- ' + quoted(i.path) + ' (' + i.width + ' x ' + i.height + ' px)');
    }
    lines.push('');
  }
  if (b.gate) {
    const passed = (b.gate.checks || []).filter(c => c.pass).map(c => c.id);
    lines.push('## Already checked by script');
    lines.push('');
    lines.push('The automatic checks passed on this film as it is now (gate of ' + (b.gate.at || 'unknown time') + ')'
      + (passed.length ? ': ' + passed.join(', ') : '') + '. Do not repeat them. Judge only what a script cannot.');
    if (b.bar.length) {
      lines.push('');
      lines.push('What blocks approval, by the project\'s standard:');
      lines.push('');
      for (const item of b.bar) {
        lines.push('- ' + item);
      }
    }
    lines.push('');
  }
  lines.push('## What to return');
  lines.push('');
  lines.push('Your final message is the whole result, and it is short:');
  lines.push('');
  for (const item of b.K.returns) {
    lines.push('- ' + item);
  }
  lines.push('- Findings as a list, one line each. No narration: no account of the steps you took, no restating of this brief,'
    + ' no file contents.');
  lines.push('');
  lines.push('## Standing rules');
  lines.push('');
  lines.push('- One job only: the one above. If you see other work, name it in one line of your result and leave it.');
  lines.push('- Never wait on a render, a capture, a trace or an encode, and never poll one. Start it with '
    + '`node "' + path.join(ENGINE, 'tools', 'job.cjs') + '" start --name=<name> "--project=' + b.projectPath + '"'
    + (b.workGiven ? ' "--work=' + b.workGiven + '"' : '') + ' -- <command>`,'
    + ' report the id it prints in your result, and stop.');
  lines.push('- Do not read files that are not listed above unless the job cannot be done without them, and then say which'
    + ' ones in your result.');
  if (b.images.length) {
    lines.push('- Look only at the images listed above. Do not open the film, capture frames or make more sheets.');
  } else {
    lines.push('- No image comes with this job. Do not open the film, capture frames or make sheets to look at.');
  }
  lines.push('');
  return lines.join('\n');
}

function newId(kind, ep, lang) {
  const now = new Date();
  const two = n => String(n).padStart(2, '0');
  const day = now.getFullYear() + two(now.getMonth() + 1) + two(now.getDate());
  const time = two(now.getHours()) + two(now.getMinutes()) + two(now.getSeconds());
  const parts = [kind];
  if (ep) {
    parts.push(ep, lang);
  }
  parts.push(day, time, crypto.randomBytes(2).toString('hex'));
  return parts.join('-');
}

// A ledger whose last line was cut off (its writer died) gets its line end back, so the next record is a line of its own.
function mendLedger(P) {
  const file = path.join(P.work, 'ledger.jsonl');
  if (!fs.existsSync(file)) {
    return;
  }
  const { tail } = readEnds(file, 0);
  if (tail.length && tail[tail.length - 1] !== 0x0a) {
    fs.appendFileSync(file, '\n');
  }
}

// Writes the brief under a name no other brief has, then its ledger line. Without the ledger line there is no brief.
function writeBrief(P, b) {
  const folder = path.join(P.work, 'briefs');
  let id;
  let text;
  let briefFile;
  try {
    fs.mkdirSync(folder, { recursive: true });
    for (let attempt = 1; ; attempt += 1) {
      id = newId(b.kind, b.ep, b.lang);
      text = briefText({ ...b, id });
      briefFile = path.join(folder, id + '.md');
      try {
        fs.writeFileSync(briefFile, text, { flag: 'wx' });
        break;
      } catch (e) {
        if (e.code !== 'EEXIST' || attempt >= 5) {
          throw e;
        }
      }
    }
  } catch (e) {
    fail('the brief cannot be written under ' + folder + ': ' + e.message);
  }
  try {
    mendLedger(P);
    rules.ledger(P, {
      id,
      kind: b.kind,
      model: b.model,
      ep: b.ep,
      lang: b.lang,
      chars: text.length,
      task_chars: b.task.length,
      files: b.files.length,
      bytes: b.bytes,
      images: b.images.length,
    });
  } catch (e) {
    fs.rmSync(briefFile, { force: true });
    fail('the ledger line cannot be written under ' + P.work + ', so no brief was written: ' + e.message);
  }
  return { id, briefFile, chars: text.length };
}

async function main() {
  checkArguments(process.argv.slice(2));
  const { opt } = args();
  const kind = opt.kind;
  if (typeof kind !== 'string' || !kind) {
    fail('give the kind of job: --kind=<kind>');
  }
  const P = openProject(opt);
  const { K, model } = kindOf(readPolicy(P), kind);

  if (K.script_only) {
    const tool = K.use || 'a script';
    rules.refuse('no model is called for the kind "' + kind + '"' + (K.about ? ' (' + K.about + ')' : '') + ': it is script only. Use '
      + tool + (K.how ? ': ' + K.how : ''), { kind, use: tool });
  }

  const ep = opt.ep || null;
  // the language of an episode's brief: --lang, else the project's main one (project.json "main_lang"), else en
  const lang = opt.lang || (ep ? gateTool.mainLang(P) : null);
  if (ep) {
    checkEpisode(P, ep);
  }
  if (lang && (!SAFE_NAME.test(lang) || ONLY_DOTS.test(lang))) {
    fail('not a language: ' + cut(lang));
  }
  const title = (opt.title || '').replace(/\s+/g, ' ').trim();
  if (!title) {
    fail('give the brief a title: --title="..."');
  }
  if (title.length > TITLE_MAX_CHARS) {
    rules.refuse('the title is ' + number(title.length) + ' characters and a title may hold ' + TITLE_MAX_CHARS
      + ': it is one line that names the job, and the job itself goes in the task text', { limit: 'title' });
  }
  const task = readTask(opt.task);

  if (task.length > K.brief_max_chars) {
    rules.refuse('the task text is ' + number(task.length) + ' characters and a ' + kind + ' brief may hold '
      + number(K.brief_max_chars) + ': one small job per agent, so cut the job in two or say it shorter',
      { limit: 'brief_max_chars' });
  }
  const gate = K.needs_gate ? await checkGate(P, kind, ep, lang) : null;
  const listed = checkFiles(resolvePaths(listOption('files'), P, ep, lang), kind, K);
  const images = checkImages(resolvePaths(listOption('images'), P, ep, lang), kind, K);
  const standard = gate ? rules.standard(P) : null;

  const written = writeBrief(P, {
    kind, K, model, title, task, ep, lang, gate,
    files: listed.files,
    bytes: listed.bytes,
    images,
    bar: standard && Array.isArray(standard.bar) ? standard.bar : [],
    projectPath: P.file || P.root,
    workGiven: opt.work ? P.work : null,
  });
  process.stderr.write('brief written for ' + (model || 'the session\'s own model') + ': ' + written.briefFile + '\n');
  rules.out1({
    id: written.id,
    brief: written.briefFile,
    kind, model,
    chars: written.chars,
    task_chars: task.length,
    files: listed.files.length,
    images: images.length,
  });
}

// Run as a tool, it writes a brief. Required as a module (the test does), it only lends its reader of image headers.
if (require.main === module) {
  rules.run(async () => {
    try {
      await main();
    } catch (e) {
      if (!e || !e.usage) {
        throw e;
      }
      process.stderr.write(e.message + '\n' + USAGE);
      rules.out1({ error: e.message }, 1);
    }
  });
}

module.exports = { imageSize };
