// Puts the fonts a project may not carry into its assets, each from its own maker's site.
//
//   node tools/fonts.cjs [--project=<project.json or its folder>] [--check]
//   -> {"ok":true,"fonts":[{"file","state":"there"|"downloaded"|"missing"|"yours to add"}],"license":"..."}
//   exit 0 every font of the theme is there; 1 one is missing or could not be had ({"error"}).
//
// Satoshi is free to use, in films too, but its licence (ITF Free Font License, https://www.fontshare.com/licenses/itf-ffl)
// does not let anyone pass the files on: not in a repository, not by mail. Everyone gets their own copy from Fontshare.
// So the engine's repository leaves it out (.gitignore), and this tool fetches it from Fontshare to this computer.
// Without --project they go into the engine's template, so every project made afterwards has them. Running it is taking that licence. A file that is there is never written over. --check downloads nothing.
'use strict';
const fs = require('fs');
const path = require('path');
const { ENGINE, args, project } = require('./lib.cjs');

const LICENSE = 'https://www.fontshare.com/licenses/itf-ffl';
const USAGE = 'usage: node tools/fonts.cjs [--project=<project.json or its folder>] [--check]';
const CSS = w => 'https://api.fontshare.com/v2/css?f[]=satoshi@' + w;
const FROM = { Satoshi: CSS };                         // families that must come from their maker
const isWoff2 = b => b.length > 5000 && b.toString('latin1', 0, 4) === 'wOF2';

// the address of one weight's woff2 in Fontshare's style sheet; only Fontshare's own host is accepted
function addressIn(css, weight) {
  for (const face of css.match(/@font-face\s*{[^}]*}/g) || []) {
    const url = (face.match(/url\(['"]?([^'")]+\.woff2)/) || [])[1];
    if (url && new RegExp('font-weight:\\s*' + weight + '\\s*;').test(face) && /font-style:\s*normal/.test(face)) {
      const u = new URL(url, 'https://api.fontshare.com/');
      if (u.protocol === 'https:' && u.hostname === 'cdn.fontshare.com') {
        return u.href;
      }
    }
  }
  return null;
}

async function get(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'user-agent': 'Mozilla/5.0' } });
  if (!r.ok) {
    throw new Error(url + ' answered ' + r.status);
  }
  return Buffer.from(await r.arrayBuffer());
}

async function main() {
  const { pos, opt } = args();
  for (const k of Object.keys(opt)) {
    if (!['project', 'check'].includes(k) || (k === 'check') !== (opt[k] === true)) {
      throw new Error('no such option, or an option with a wrong value: --' + k + '. ' + USAGE);
    }
  }
  if (pos.length) {
    throw new Error(USAGE);
  }
  const P = project({ project: opt.project || path.join(ENGINE, 'templates', 'project') });
  const fonts = P.theme().type.fonts.map(f => ({ ...f, to: path.join(P.assets, f.file) }));
  const said = [];
  for (const f of fonts) {
    let state = fs.existsSync(f.to) ? 'there' : FROM[f.family] ? 'missing' : 'yours to add';
    if (state === 'missing' && !opt.check) {
      const url = addressIn((await get(FROM[f.family](f.weight))).toString('utf8'), f.weight);
      if (!url) {
        throw new Error('Fontshare gave no ' + f.family + ' ' + f.weight + '. Download it from https://www.fontshare.com/fonts/satoshi and save the woff2 as ' + f.to);
      }
      const body = await get(url);
      if (!isWoff2(body)) {
        throw new Error('what came from ' + url + ' is not a font file; nothing was written');
      }
      fs.mkdirSync(path.dirname(f.to), { recursive: true });
      const tmp = f.to + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, body);
      fs.renameSync(tmp, f.to);
      state = 'downloaded';
      process.stderr.write(f.family + ' ' + f.weight + ' from Fontshare: ' + f.to + '\n');
    }
    said.push({ file: f.file, state });
  }
  const ok = said.every(f => f.state === 'there' || f.state === 'downloaded');
  process.stdout.write(JSON.stringify({ ok, fonts: said, license: LICENSE, ...(ok ? {} : { error: 'fonts of the theme are not there: ' + said.filter(f => !['there', 'downloaded'].includes(f.state)).map(f => f.file).join(', ') }) }) + '\n');
  process.exitCode = ok ? 0 : 1;
}

module.exports = { addressIn, isWoff2 };
if (require.main === module) {
  main().catch(e => {
    process.stdout.write(JSON.stringify({ error: String(e && e.message || e) }) + '\n');
    process.exitCode = 1;
  });
}
