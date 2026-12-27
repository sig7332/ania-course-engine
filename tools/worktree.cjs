// A private tree of a film's sources: what a gate checks and what a capture draws are the same files, whatever is edited
// in the project while a long capture runs.
//
//   node tools/worktree.cjs make <ep> [--lang=en] [--project=..]      -> {"tree","project","files","bytes","hash","made":true|false}
//   node tools/worktree.cjs status <ep> [--lang=en] [--project=..]    -> {"tree","exists","current","hash","tree_hash"}
//   node tools/worktree.cjs remove <folder> [--project=..] [--dry]    -> {"removed","files","links"}      exit 2 when refused
//
// The tree is <work>/<ep>/<lang>/tree: REAL COPIES of the episode's own folder and of the shared folders the project names
// (project.json "pipeline": {"tree": ["cast", "shared/kit.js"], "tree_skip": ["takes_raw"]}, paths from the project's
// root), a marker file WORK_TREE.json, and a project.json that names the tree as the project's root and everything else
// (work, assets, plates, standard, scripts) where it really is, by full path. Every later tool is given that project file.
//
// What the course series learned (lab/understand/pipeline.json, "Work trees of real files"; the wipe of 18 Dec 2026):
//   - A tree made of directory links gave the live folders a second name, and a move command that followed the links
//     emptied the live folders. So: NO LINK IS EVER MADE HERE. Files are copied. A link met in the sources is not carried
//     over (it is listed under "skipped_links").
//   - The remover takes only a folder that (1) carries the marker this tool wrote, (2) is a real folder reached through no
//     link from the work folder down, and (3) sits under the project's work folder. Anything else is refused, with the reason. A link found inside
//     the tree is unlinked itself and never followed.
//   - The marker is written before the first file is copied, so a tree left half made by a crash can still be removed by
//     this tool; it is not "complete" and is never used.
// Importable: make(P, ep, lang), status(P, ep, lang), remove(P, dir, {dry}), treeDir(P, ep, lang), sourceHash(P, ep), MARKER.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MARKER = 'WORK_TREE.json';
const MADE_BY = 'tools/worktree.cjs';
const SKIP = ['takes_raw', 'node_modules', '.git'];
const WINDOWS = process.platform === 'win32';
const same = (a, b) => WINDOWS ? a.toLowerCase() === b.toLowerCase() : a === b;
const under = (child, parent) => {
  const rel = path.relative(parent, child);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

const treeDir = (P, ep, lang) => P.out(ep, lang, 'tree');

// The sources of a film: [{rel: path inside the tree, abs: the live file}], and the links that were left out.
function sources(P, ep) {
  const settings = (P.cfg && P.cfg.pipeline) || {};
  const skip = settings.tree_skip || SKIP;
  const epRel = under(P.episodes, P.root) ? path.relative(P.root, P.episodes) : 'episodes';
  const roots = [{ abs: P.ep(ep), rel: path.join(epRel, ep) }];
  for (const name of settings.tree || []) {
    const abs = path.resolve(P.root, name);
    if (!under(abs, P.root)) {
      throw new Error('project.json pipeline.tree names a path outside the project\'s root: ' + name);
    }
    if (!fs.existsSync(abs)) {
      throw new Error('project.json pipeline.tree names a path that does not exist: ' + abs);
    }
    roots.push({ abs, rel: path.relative(P.root, abs) });
  }
  const files = [];
  const links = [];
  const walk = (abs, rel) => {
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink()) {
      links.push(rel);                                 // a link or a junction: never carried into a tree
      return;
    }
    if (st.isDirectory()) {
      if (skip.includes(path.basename(abs))) {
        return;
      }
      for (const name of fs.readdirSync(abs).sort()) {
        walk(path.join(abs, name), path.join(rel, name));
      }
      return;
    }
    if (st.isFile()) {
      files.push({ abs, rel, size: st.size });
    }
  };
  for (const r of roots) {
    if (!fs.existsSync(r.abs)) {
      throw new Error('no such episode folder: ' + r.abs);
    }
    walk(r.abs, r.rel);
  }
  return { files, links, epRel };
}

// One hash of every source file's path and bytes: it changes exactly when a tree made now would differ.
function sourceHash(P, ep, listed) {
  const { files } = listed || sources(P, ep);
  const h = crypto.createHash('sha1');
  for (const f of files) {
    h.update(f.rel.split(path.sep).join('/') + '\0');
    h.update(fs.readFileSync(f.abs));
    h.update('\0');
  }
  return h.digest('hex').slice(0, 16);
}

function readMarker(dir) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8'));
    return m && m.made_by === MADE_BY ? m : null;
  } catch (e) {
    return null;
  }
}

// The project file of the tree: the tree is the root; what is big or shared stays where it is, named by full path.
function treeProject(P, dir, epRel) {
  const here = P.file ? path.dirname(P.file) : P.root;
  const cfg = JSON.parse(JSON.stringify(P.cfg || {}));
  const abs = v => path.resolve(here, v);
  // a path template: {root} meant the live root, and a relative template was relative to the live project file
  const template = v => {
    const filled = String(v).replace(/\{root\}/g, P.root.split(path.sep).join('/'));
    return /^(\{work\}|[A-Za-z]:[\\/]|[\\/])/.test(filled) ? filled : path.join(here, filled).split(path.sep).join('/');
  };
  cfg._ = 'Written by tools/worktree.cjs: a private tree of real copies of ' + (P.file || P.root) + '. Do not edit; edit the project and build again.';
  cfg.tree_of = P.file || P.root;
  cfg.root = '.';
  cfg.episodes = epRel.split(path.sep).join('/');
  cfg.work = P.work;
  cfg.assets = P.assets;
  cfg.plates = template(cfg.plates || '{work}/{ep}/{lang}/plates');
  cfg.standard = P.cfg.standard ? abs(P.cfg.standard) : path.join(P.root, 'standard.json');
  for (const key of ['plates_store', 'plates_archive', 'farm_queue']) {
    if (typeof cfg[key] === 'string') {
      cfg[key] = abs(cfg[key]);
    }
  }
  // the theme: a name of the engine's stays a name; a file of the project (named, or its own <root>/theme.json, which the
  // tree's root would no longer find) is named by its full path
  const ownTheme = path.join(P.root, 'theme.json');
  if (typeof cfg.theme === 'string' && cfg.theme) {
    if (!(/^[\w-]+$/.test(cfg.theme) && fs.existsSync(path.join(__dirname, '..', 'themes', cfg.theme + '.json')))) {
      cfg.theme = abs(cfg.theme);
    }
  } else if (fs.existsSync(ownTheme)) {
    cfg.theme = ownTheme;
  }
  if (cfg.heygen_raw) {
    cfg.heygen_raw = template(cfg.heygen_raw);
  }
  if (cfg.scripts) {
    cfg.scripts = { ...cfg.scripts, base: abs(cfg.scripts.base || '.') };
  }
  if (cfg.finish) {
    cfg.finish = { ...cfg.finish };
    if (cfg.finish.deliver) {
      cfg.finish.deliver = template(cfg.finish.deliver);
    }
    if (cfg.finish.music && cfg.finish.music.bed) {
      cfg.finish.music = { ...cfg.finish.music, bed: abs(cfg.finish.music.bed) };
    }
  }
  // imports that the live project answers from the engine are answered the same way from the tree (lib.cjs resolves the
  // left side from the root, which is now the tree, and the right side from the engine)
  return cfg;
}

function status(P, ep, lang) {
  const dir = treeDir(P, ep, lang);
  const marker = readMarker(dir);
  const hash = sourceHash(P, ep);
  return { tree: dir, project: path.join(dir, 'project.json'), exists: fs.existsSync(dir), hash, tree_hash: marker ? marker.hash : null,
    current: !!(marker && marker.complete && marker.hash === hash && fs.existsSync(path.join(dir, 'project.json'))) };
}

// Makes the tree, or leaves the one that is there when it was made from these very sources.
function make(P, ep, lang) {
  const dir = treeDir(P, ep, lang);
  const listed = sources(P, ep);
  const hash = sourceHash(P, ep, listed);
  const marker = readMarker(dir);
  const projectFile = path.join(dir, 'project.json');
  const projectText = JSON.stringify(treeProject(P, dir, listed.epRel), null, 1);
  const bytes = listed.files.reduce((n, f) => n + f.size, 0);
  if (marker && marker.complete && marker.hash === hash && fs.existsSync(projectFile)) {
    // the same sources. A setting of the project may have changed since: the tree's project file follows it
    const updated = fs.readFileSync(projectFile, 'utf8') !== projectText;
    if (updated) {
      const tmp = projectFile + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, projectText);
      fs.renameSync(tmp, projectFile);
    }
    return { tree: dir, project: projectFile, files: listed.files.length, bytes, hash, made: false, project_updated: updated, skipped_links: listed.links };
  }
  if (fs.existsSync(dir)) {
    remove(P, dir);                                    // refuses anything that is not a tree of this tool
  }
  fs.mkdirSync(dir, { recursive: true });
  const record = { made_by: MADE_BY, of: P.file || P.root, ep, lang, hash, at: new Date().toISOString(), complete: false,
    note: 'Real copies, no links. Remove only with: node tools/worktree.cjs remove <this folder>' };
  fs.writeFileSync(path.join(dir, MARKER), JSON.stringify(record, null, 1));
  for (const f of listed.files) {
    const to = path.join(dir, f.rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(f.abs, to, fs.constants.COPYFILE_EXCL);
  }
  fs.writeFileSync(projectFile, projectText);
  const copied = listed.files.map(f => ({ rel: f.rel, abs: path.join(dir, f.rel) }));
  if (sourceHash(P, ep, { files: copied }) !== hash || sourceHash(P, ep) !== hash) {
    throw new Error('the sources changed while the tree was copied. Build it again');
  }
  record.complete = true;
  record.files = listed.files.length;
  fs.writeFileSync(path.join(dir, MARKER), JSON.stringify(record, null, 1));
  return { tree: dir, project: projectFile, files: listed.files.length, bytes, hash, made: true, skipped_links: listed.links };
}

class Refused extends Error {
  constructor(why) {
    super(why);
    this.refused = true;
  }
}

// Removes a tree this tool made. Every condition is checked before anything is touched.
function remove(P, target, o = {}) {
  const dir = path.resolve(target);
  if (!fs.existsSync(dir)) {
    throw new Refused('no such folder: ' + dir);
  }
  if (!fs.lstatSync(dir).isDirectory() || fs.lstatSync(dir).isSymbolicLink()) {
    throw new Refused('not a real folder (a link or a file): ' + dir);
  }
  // No link between the work folder and the tree. A link ABOVE the work folder is the computer's own layout (on macOS
  // /tmp and /var are links, a home folder can be one anywhere) and is not this tool's business: the folder is compared
  // from the work folder down.
  const real = fs.realpathSync(dir);
  const given = path.resolve(P.work);
  const work = fs.realpathSync(given);
  const expected = under(dir, given) ? path.join(work, path.relative(given, dir)) : dir;
  if (!same(real, expected)) {
    throw new Refused('the folder is reached through a link (' + dir + ' is really ' + real + '): nothing is removed through a link');
  }
  if (!under(real, work)) {
    throw new Refused('only a folder under the project\'s work folder is removed (' + work + '), not ' + real);
  }
  if (!readMarker(dir)) {
    throw new Refused('the folder does not carry the marker of a work tree (' + MARKER + ' written by ' + MADE_BY + '): ' + dir);
  }
  let files = 0;
  let links = 0;
  const walk = d => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) {
        links++;                                       // the link itself goes, never what it points to
        if (!o.dry) {
          try {
            fs.unlinkSync(p);
          } catch (e) {
            fs.rmdirSync(p);                           // a junction on Windows is removed as a folder name
          }
        }
      } else if (st.isDirectory()) {
        walk(p);
        if (!o.dry) {
          fs.rmdirSync(p);
        }
      } else {
        files++;
        if (!o.dry) {
          fs.unlinkSync(p);
        }
      }
    }
  };
  walk(dir);
  if (!o.dry) {
    fs.rmdirSync(dir);
  }
  return { removed: dir, files, links, dry: !!o.dry };
}

if (require.main === module) {
  const { project, args } = require('./lib.cjs');
  const { out1, run } = require('./rules.cjs');
  run(() => {
    const { pos, opt } = args();
    const known = ['project', 'work', 'lang', 'dry'];
    for (const k of Object.keys(opt)) {
      if (!known.includes(k) || (opt[k] === true && k !== 'dry')) {
        throw new Error('no such option, or an option without its value: --' + k);
      }
    }
    const verb = pos[0];
    if (!['make', 'status', 'remove'].includes(verb) || pos.length !== 2) {
      throw new Error('usage: node tools/worktree.cjs make <ep> [--lang=en] | status <ep> [--lang=en] | remove <folder> [--dry]   (with --project=..)');
    }
    const P = project(opt);
    const lang = opt.lang || 'en';
    try {
      if (verb === 'remove') {
        return out1(remove(P, pos[1], { dry: !!opt.dry }));
      }
      return out1(verb === 'make' ? make(P, pos[1], lang) : status(P, pos[1], lang));
    } catch (e) {
      if (e.refused) {
        process.stderr.write('refused: ' + e.message + '\n');
        return out1({ refused: e.message }, 2);
      }
      throw e;
    }
  });
}

module.exports = { make, status, remove, treeDir, sourceHash, sources, MARKER, Refused };
