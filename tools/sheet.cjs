// Rule 4 (RULES.md): what a reviewer is shown. Small contact sheets of the shots that changed, never a whole film.
//
//   node tools/sheet.cjs <ep> [--lang=<language>] [--since=baseline|<file>] [--shots=a,b] [--all] [--plates=0|1] [--project=<project.json>]
//     -> {"changed":["h_ride","sum_a"],"sheets":["<work>/<ep>/<lang>/review/sheet_01.jpg"],"tiles":6,"left_out":0,
//         "mode":"changed","file":"<work>/<ep>/<lang>/review/review.json"}
//
//   (nothing)      the shots whose fingerprint differs from the baseline saved with fingerprint.cjs --save=baseline. The film
//                  is fingerprinted again here, in the same page, so the comparison is always with the film as it is now.
//                  Without a baseline this is refused (exit 2): say --all or --shots, or save a baseline first.
//   --since=       another saved baseline by its name, or a fingerprint file
//   --shots=a,b    these shots, whatever changed
//   --all          every shot
//   --plates=0     the page draws every picture itself, even when the film has path-traced plates
//   --plates=1     the plates wherever the film has them, even for a shot whose world changed
//
// Exit codes: 0 done; 1 failed (one short line {"error"}, the whole story on stderr); 2 refused ({"refused"}); 3 another
// run of this tool is making this film's sheets at this moment ({"running", "pid"}): wait for it, nothing was touched.
// --since goes only with the changed mode, and the baseline is read and checked before anything is opened or emptied: it
// must be a whole fingerprint file of this very episode and language, sampled the way the standard asks now.
//
// Each shot gets review.frames_per_shot frames, taken from the page as the film shows them: type on, and the path-traced
// plate under it when the shot has plates. One exception, in the changed mode: a shot whose world changed since the baseline
// (its staging, its set or its length) has plates of the OLD world, so the page draws that shot itself and review.json names
// it under stale_plates. Each frame becomes a tile review.tile_px wide with the shot's id and the film time under it. Tiles fill sheets of
// at most review.sheet_max_px a side, at most review.sheets_max sheets, in the film's order. Shots that do not fit are listed
// in review.json under left_out, with the --shots list that shows them in a second run.
//
// Only one run at a time works on a film: the run holds <review>/sheet.lock (its process id) while it works. A lock left
// by a run that died is taken over.
//
// Written under <work>/<ep>/<lang>/review/ (emptied first, so no old sheet stays): sheet_NN.jpg, the full frames in frames/,
// and review.json { ep, lang, mode, since, changed: [{shot, what}], removed, stale_plates, sheets: [{file, width, height,
// tiles: [{shot, t, frame, source, plate, x, y}]}], left_out: [{shot, tiles, why}], more }.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ENGINE, machine, args } = require('./lib.cjs');
const { stamp, out1, refuse, inputHash } = require('./rules.cjs');
const { FPS, setUp, runTool, writeWhole, fpFile, safeName, openFilm, insideFrames, fingerprintToFile, readBaseline, compare } = require('./fingerprint.cjs');

// A lock older than this was left by a run that died, whatever its process id says now (a run takes two or three minutes).
const LOCK_MAX_S = 1800;

// How tiles fill a sheet: as many columns and rows as fit in sheet_max_px, a small gap between tiles when there is room.
function layout(review) {
  const tileW = review.tile_px;
  const tileH = Math.round(tileW * 1080 / 1920);
  const fontPx = Math.max(14, Math.round(tileW * 0.05));
  const labelH = fontPx + 12;
  const rowH = tileH + labelH;
  const max = review.sheet_max_px;
  if (tileW > max || rowH > max) {
    throw new Error('standard.json: a tile of ' + tileW + ' px with its label does not fit a sheet of ' + max + ' px');
  }
  const cols = Math.floor(max / tileW);
  const gap = cols > 1 ? Math.min(8, Math.floor((max - cols * tileW) / (cols - 1))) : 0;
  const rows = Math.floor((max + gap) / (rowH + gap));
  return { tileW, tileH, fontPx, labelH, rowH, cols, rows, gap, perSheet: cols * rows, capacity: cols * rows * review.sheets_max };
}

// 83.42 -> "1:23.4"
function clock(seconds) {
  const tenths = Math.round(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  return minutes + ':' + ((tenths - minutes * 600) / 10).toFixed(1).padStart(4, '0');
}

// The baseline to compare with: a name (shots.fp.<name>.json beside the fingerprint) or a file.
function baselineFile(P, ep, lang, since) {
  if (since === undefined || since === true) {
    return fpFile(P, ep, lang, 'baseline');
  }
  const asFile = path.resolve(String(since));
  if (/[\\/]/.test(String(since)) || (asFile.endsWith('.json') && fs.existsSync(asFile))) {
    return asFile;
  }
  return fpFile(P, ep, lang, String(since));
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// Who holds a lock file: { pid, at }, or null when nobody does (its process is gone, or it is too old to be true).
function lockHolder(file) {
  let age;
  try {
    age = (Date.now() - fs.statSync(file).mtimeMs) / 1000;
  } catch (e) {
    return null;
  }
  if (age > LOCK_MAX_S) {
    return null;
  }
  let other = null;
  try {
    other = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    other = null;
  }
  if (!other || !Number.isInteger(other.pid)) {
    // not a lock this tool wrote, unless it is being written at this very moment
    return age < 5 ? { pid: null, at: null } : null;
  }
  return alive(other.pid) ? other : null;
}

// Takes the lock of a review folder: one run at a time empties and fills it. Returns { release() } when the lock is
// taken, { holder: { pid, at } } when another run that is still alive holds it.
function takeLock(dir) {
  const file = path.join(dir, 'sheet.lock');
  const mine = JSON.stringify({ pid: process.pid, at: stamp() });
  const release = () => {
    try {
      if (fs.readFileSync(file, 'utf8') === mine) {
        fs.rmSync(file);
      }
    } catch (e) {
      // already gone
    }
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.writeFileSync(file, mine, { flag: 'wx' });
      process.on('exit', release);
      return { release };
    } catch (e) {
      if (e.code !== 'EEXIST') {
        throw e;
      }
    }
    const holder = lockHolder(file);
    if (holder) {
      return { holder };
    }
    process.stderr.write('a lock left by a run that died is taken over (' + file + ')\n');
    fs.rmSync(file, { force: true });
  }
  throw new Error('could not take the lock ' + file);
}

// Empties the review folder of what an earlier run of this tool left there.
function emptyReview(dir) {
  fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
  for (const name of fs.readdirSync(dir)) {
    if (/^sheet_\d+\.jpg$/.test(name) || name === 'review.json' || name === 'tiles.job.json') {
      fs.rmSync(path.join(dir, name));
    }
  }
  for (const name of fs.readdirSync(path.join(dir, 'frames'))) {
    if (name.endsWith('.jpg')) {
      fs.rmSync(path.join(dir, 'frames', name));
    }
  }
}

// Places the tiles on sheets, in order, and returns the job for sheet_tile.py.
function placeTiles(tiles, L, dir, quality) {
  const sheets = [];
  tiles.forEach((tile, i) => {
    const onSheet = i % L.perSheet;
    if (onSheet === 0) {
      sheets.push({ file: path.join(dir, 'sheet_' + String(sheets.length + 1).padStart(2, '0') + '.jpg'), tiles: [] });
    }
    tile.x = (onSheet % L.cols) * (L.tileW + L.gap);
    tile.y = Math.floor(onSheet / L.cols) * (L.rowH + L.gap);
    sheets[sheets.length - 1].tiles.push(tile);
  });
  for (const sheet of sheets) {
    const n = sheet.tiles.length;
    const colsUsed = Math.min(n, L.cols);
    const rowsUsed = Math.ceil(n / L.cols);
    sheet.width = colsUsed * L.tileW + (colsUsed - 1) * L.gap;
    sheet.height = rowsUsed * L.rowH + (rowsUsed - 1) * L.gap;
  }
  return {
    font_px: L.fontPx,
    label_h: L.labelH,
    quality,
    separators: L.gap === 0,
    sheets: sheets.map(sheet => ({
      file: sheet.file,
      width: sheet.width,
      height: sheet.height,
      tiles: sheet.tiles.map(t => ({ src: t.source, x: t.x, y: t.y, w: L.tileW, h: L.tileH, left: t.shot, right: clock(t.t), band: t.band })),
    })),
    _sheets: sheets,
  };
}

// Draws the sheets with Pillow (tools/sheet_tile.py) and returns what it wrote.
function drawSheets(job, dir) {
  const jobFile = path.join(dir, 'tiles.job.json');
  const { _sheets, ...plainJob } = job;
  fs.writeFileSync(jobFile, JSON.stringify(plainJob, null, 1) + '\n');
  const python = machine().python;
  const r = spawnSync(python, ['-I', '-X', 'utf8', path.join(ENGINE, 'tools', 'sheet_tile.py'), jobFile], { encoding: 'utf8' });
  if (r.error) {
    throw new Error('could not start Python (' + python + ', from machine.json): ' + r.error.message);
  }
  if (r.status !== 0) {
    process.stderr.write(String(r.stderr || ''));
    throw new Error('sheet_tile.py failed: ' + String(r.stderr || '').trim().split('\n').pop().trim());
  }
  const drawn = JSON.parse(r.stdout.trim().split('\n').pop()).sheets;
  for (const sheet of drawn) {
    if (!fs.existsSync(sheet.file)) {
      throw new Error('sheet_tile.py did not write ' + sheet.file);
    }
  }
  return drawn;
}

async function main() {
  const { pos, opt } = args();
  const { P, ep, lang, review } = setUp(pos, opt, ['since', 'shots', 'all', 'plates']);
  const L = layout(review);
  if (opt.shots !== undefined && opt.all) {
    throw new Error('give --shots or --all, not both');
  }
  if (opt.all !== undefined && opt.all !== true) {
    throw new Error('--all takes no value');
  }
  const mode = opt.shots !== undefined ? 'shots' : opt.all ? 'all' : 'changed';
  if (mode !== 'changed' && opt.since !== undefined) {
    throw new Error('--since compares the film with a baseline: it does not go with --shots or --all');
  }
  if (opt.since === '') {
    throw new Error('--since takes the name of a saved baseline or a fingerprint file');
  }
  const asked = mode === 'shots' && opt.shots !== true ? String(opt.shots).split(',').map(s => s.trim()).filter(Boolean) : [];
  if (mode === 'shots' && !asked.length) {
    throw new Error('--shots takes a list of shot ids, as in --shots=a,b');
  }
  const plates = opt.plates === undefined ? 'auto' : opt.plates === true ? '1' : String(opt.plates);
  if (!['auto', '0', '1'].includes(plates)) {
    throw new Error('--plates takes 0 or 1, not ' + JSON.stringify(opt.plates));
  }
  const since = mode === 'changed' ? baselineFile(P, ep, lang, opt.since) : null;
  if (mode === 'changed' && !fs.existsSync(since)) {
    refuse('there is no baseline to compare with (' + since + '): save one with fingerprint.cjs --save=baseline, or name the shots with --shots, or ask for the whole film with --all');
  }
  const baseline = since ? readBaseline(since, ep, lang, review) : null;
  const dir = P.out(ep, lang, 'review');
  fs.mkdirSync(dir, { recursive: true });
  const held = takeLock(dir);
  if (held.holder) {
    const who = held.holder.pid ? 'process ' + held.holder.pid + ', since ' + held.holder.at : 'it has just started';
    out1({ running: 'another run of sheet.cjs is making the sheets of ' + ep + ' ' + lang + ' (' + who + '): wait for it to end', pid: held.holder.pid }, 3);
    return;
  }
  emptyReview(dir);                                // first of all: if this run fails, no sheet of an earlier run is left to be reviewed
  const hash = await inputHash(P, ep, lang);      // this also bundles the film's page

  const film = await openFilm(P, ep, lang, { plates: plates !== '0' });
  let changed = [];
  let removed = [];
  let stalePlates = [];
  let hasPlates = false;
  const shown = [];
  const leftOut = [];
  const tiles = [];
  try {
    const shots = await film.page.evaluate(() => window.__shots);
    hasPlates = shots.some(s => s.plates);
    const byId = new Map(shots.map(s => [s.id, s]));

    // which shots
    if (mode === 'changed') {
      const made = await fingerprintToFile(P, ep, lang, review, film.page, hash);
      const diff = compare(made.fp, baseline);
      changed = diff.changed;
      removed = diff.removed;
    } else if (mode === 'shots') {
      const unknown = asked.filter(id => !byId.has(id));
      if (unknown.length) {
        const named = unknown.slice(0, 5).join(', ') + (unknown.length > 5 ? ' and ' + (unknown.length - 5) + ' more' : '');
        throw new Error('no such shot in ' + ep + ': ' + named + ' (shots: ' + shots.map(s => s.id).join(' ') + ')');
      }
      changed = shots.filter(s => asked.includes(s.id)).map(s => ({ shot: s.id, what: ['asked'] }));
    } else {
      changed = shots.map(s => ({ shot: s.id, what: ['all'] }));
    }

    // which of them fit: whole shots, in the film's order, until the sheets are full
    let room = L.capacity;
    let full = false;
    for (const c of changed) {
      const frames = insideFrames(byId.get(c.shot), review.frames_per_shot);
      if (full || frames.length > room) {
        full = true;
        leftOut.push({ shot: c.shot, tiles: frames.length, why: 'over the limit of ' + review.sheets_max + ' sheets of ' + L.perSheet + ' tiles (review.sheets_max)' });
        continue;
      }
      room -= frames.length;
      shown.push(c.shot);
      for (const f of frames) {
        tiles.push({ shot: c.shot, frame: f, t: Math.round(f / FPS * 1000) / 1000, band: (shown.length - 1) % 2 });
      }
    }

    // plates traced before a shot's world changed are pictures of the old world: the page draws those shots itself
    if (plates === 'auto') {
      const moved = c => c.what.some(w => w === 'world' || w === 'set' || w === 'timing');
      stalePlates = changed.filter(c => moved(c) && byId.get(c.shot).plates).map(c => c.shot);
    }

    // the frames, as the film shows them
    for (let i = 0; i < tiles.length; i++) {
      const tile = tiles[i];
      const seek = { t: tile.frame / FPS, raster: stalePlates.includes(tile.shot) };
      await film.page.evaluate(o => window.__seek(o.t, o.raster ? { raster: true } : {}), seek);
      const state = await film.page.evaluate(() => window.__state);
      tile.plate = !!state.plate;
      tile.source = path.join(dir, 'frames', safeName(tile.shot) + '_' + String(tile.frame).padStart(6, '0') + '.jpg');
      await film.page.screenshot({ path: tile.source, type: 'jpeg', quality: 92 });
      process.stderr.write('@progress ' + JSON.stringify({ done: i + 1, total: tiles.length }) + '\n');
    }
  } finally {
    await film.close();
  }

  // the sheets
  const job = placeTiles(tiles, L, dir, review.jpeg_quality);
  const drawn = tiles.length ? drawSheets(job, dir) : [];
  const sheets = job._sheets.map((sheet, i) => ({
    file: sheet.file,
    width: drawn[i].width,
    height: drawn[i].height,
    tiles: sheet.tiles.map(t => ({ shot: t.shot, t: t.t, frame: t.frame, source: t.source, plate: t.plate, x: t.x, y: t.y })),
  }));
  const file = path.join(dir, 'review.json');
  const record = {
    ep,
    lang,
    at: stamp(),
    mode,
    since,
    input_hash: hash,
    review: { tile_px: review.tile_px, frames_per_shot: review.frames_per_shot, sheet_max_px: review.sheet_max_px, sheets_max: review.sheets_max },
    plates: hasPlates && plates !== '0',
    stale_plates: stalePlates,
    changed,
    removed,
    shown,
    sheets,
    tiles: tiles.length,
    left_out: leftOut,
    more: leftOut.length ? '--shots=' + leftOut.map(x => x.shot).join(',') : null,
  };
  writeWhole(file, JSON.stringify(record, null, 1) + '\n');
  held.release();
  if (leftOut.length) {
    process.stderr.write(leftOut.length + ' shots did not fit and are listed in review.json under left_out\n');
  }
  if (stalePlates.length) {
    process.stderr.write('the world of ' + stalePlates.join(', ') + ' changed: the plates are of the old world, so the page drew these shots\n');
  }
  out1({ changed: changed.map(c => c.shot), sheets: sheets.map(s => s.file), tiles: tiles.length, left_out: leftOut.length, mode, file });
}

module.exports = { layout, clock, baselineFile, placeTiles, takeLock, lockHolder, LOCK_MAX_S };

if (require.main === module) {
  runTool(main);
}
