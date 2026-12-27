// The tier table (cycles/tiers.json) for JavaScript. cycles/tiers.py is the same reader for Python: keep the two alike.
//   table()                      {name: {samples, noise, scale, denoiser, kind, for}} of every tier, aliases left out
//   names()                      the tiers' names; aliases() {alias: name}; DEFAULT the default tier's name
//   resolve(name)                {tier, samples, noise, scale, denoiser} of a name or an alias (tier is the table's own
//                                name); throws on a name the table does not have, and the error lists the names
//   quality(name, over)          resolve(name) with samples, noise or scale replaced by what `over` gives; when a number
//                                then differs from the tier's, tier becomes the table's name for those three numbers,
//                                else "custom": a name always means its own numbers. The name "custom" (what this
//                                reader itself calls numbers the table has no name for, and what the driver writes into
//                                its request) is read back when `over` gives all three numbers. A number that is not
//                                one (a string, a fraction of a sample) or is out of the table's range (LIMITS) throws:
//                                nothing is rounded or guessed
//   nameOf(q)                    the table's name for three numbers, or "custom"
//   numbers(q)                   [samples, noise, scale] of a quality or of a stamp, or null when it does not hold three
//                                numbers (samples and scale whole): such a stamp says nothing
//   same(a, b)                   two qualities are the same when samples, noise and scale are (the name does not count);
//                                false when either side does not hold three numbers
//   stamp(q, more)               what a frame's f_<k>.q holds: {tier, samples, noise, scale, ...more}
//   dirOf(plates, q)             where frames of that quality live: the plates folder at 100 %, <plates>/_tier_<tier> below
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'tiers.json');
const CUSTOM = 'custom';                               // the name of numbers the table has no name for: never a tier of the table
const LIMITS = { samples: [1, 4096], scale: [5, 200] };      // whole numbers, both ends included; noise is above 0 and under 1
const real = v => typeof v === 'number' && Number.isFinite(v);
const whole = v => real(v) && Number.isInteger(v);
const inRange = (k, v) => (k === 'noise' ? real(v) && v > 0 && v < 1 : whole(v) && v >= LIMITS[k][0] && v <= LIMITS[k][1]);
const RANGE = 'samples (a whole number, ' + LIMITS.samples[0] + ' to ' + LIMITS.samples[1] + '), noise (above 0, under 1) and scale (a whole number, ' + LIMITS.scale[0] + ' to ' + LIMITS.scale[1] + ', per cent)';
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const plain = o => !!o && typeof o === 'object' && !Array.isArray(o);
let cache = null;
function load() {
  if (cache) {
    return cache;
  }
  let J;
  try {
    J = JSON.parse(fs.readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new Error('the tier table cannot be read (' + FILE + '): ' + String(e.message).split('\n')[0]);
  }
  const bad = why => {
    throw new Error('the tier table ' + FILE + ': ' + why);
  };
  if (!plain(J) || !plain(J.tiers) || !Object.keys(J.tiers).length) {
    bad('no "tiers"');
  }
  if (J.aliases !== undefined && J.aliases !== null && !plain(J.aliases)) {
    bad('"aliases" must be an object');
  }
  for (const [name, t] of Object.entries(J.tiers)) {
    if (!/^[\w.-]+$/.test(name) || name === CUSTOM) {
      bad('a tier\'s name is letters, digits, _ . and -, and not "' + CUSTOM + '" (' + JSON.stringify(name) + ')');
    }
    if (!plain(t) || !['samples', 'noise', 'scale'].every(k => inRange(k, t[k]))) {
      bad('tier ' + name + ' needs ' + RANGE);
    }
  }
  for (const [alias, name] of Object.entries(J.aliases || {})) {
    if (own(J.tiers, alias) || alias === CUSTOM || typeof name !== 'string' || !own(J.tiers, name)) {
      bad('alias ' + alias + ' must name a tier and must not be one');
    }
  }
  if (typeof J.default !== 'string' || !own(J.tiers, J.default)) {
    bad('"default" must name a tier');
  }
  cache = J;
  return J;
}
const pick = (name, t) => ({ tier: name, samples: t.samples, noise: t.noise, scale: t.scale, denoiser: t.denoiser || 'oidn' });
const names = () => Object.keys(load().tiers);
const aliases = () => ({ ...(load().aliases || {}) });
const has = name => typeof name === 'string' && (own(load().tiers, name) || own(load().aliases || {}, name));
function resolve(name) {
  const J = load();
  const real = typeof name !== 'string' ? null : own(J.tiers, name) ? name : own(J.aliases || {}, name) ? J.aliases[name] : null;
  if (!real) {
    throw new Error('no such tier: ' + name + ' (tiers: ' + names().join(', ') + ')');
  }
  return pick(real, J.tiers[real]);
}
const numbers = q => (plain(q) && whole(q.samples) && real(q.noise) && whole(q.scale) ? [q.samples, q.noise, q.scale] : null);
function same(a, b) {
  const x = numbers(a);
  const y = numbers(b);
  return !!x && !!y && x[0] === y[0] && Math.abs(x[1] - y[1]) < 1e-9 && x[2] === y[2];
}
function nameOf(q) {
  const J = load();
  return Object.keys(J.tiers).find(n => same(J.tiers[n], q)) || CUSTOM;
}
function quality(name, over) {
  const given = {};
  for (const k of ['samples', 'noise', 'scale']) {
    const v = over ? over[k] : undefined;
    given[k] = v === undefined ? null : v;
    if (given[k] !== null && !inRange(k, given[k])) {
      throw new Error('a quality is ' + RANGE + ': ' + k + ' is ' + JSON.stringify(given[k]));
    }
  }
  if (name === CUSTOM) {                               // numbers without a name: all three, and they are called what the table calls them
    if (Object.values(given).some(v => v === null)) {
      throw new Error('no such tier: ' + CUSTOM + ' without samples, noise and scale (tiers: ' + names().join(', ') + ')');
    }
    const q = { tier: CUSTOM, samples: given.samples, noise: given.noise, scale: given.scale, denoiser: 'oidn' };
    q.tier = nameOf(q);
    return q;
  }
  const q = resolve(name === undefined || name === null || name === '' ? load().default : name);
  let changed = false;
  for (const k of ['samples', 'noise', 'scale']) {
    if (given[k] !== null && given[k] !== q[k]) {
      q[k] = given[k];
      changed = true;
    }
  }
  if (changed) {
    q.tier = nameOf(q);
  }
  return q;
}
const stamp = (q, more = {}) => ({ tier: q.tier, samples: q.samples, noise: q.noise, scale: q.scale, ...more });
const dirOf = (plates, q) => (q.scale === 100 ? plates : path.join(plates, '_tier_' + q.tier));
function table() {
  const J = load();
  return Object.fromEntries(Object.entries(J.tiers).map(([n, t]) => [n, { samples: t.samples, noise: t.noise, scale: t.scale, denoiser: t.denoiser || 'oidn', kind: t.kind || 'film', for: t.for || '' }]));
}

module.exports = { FILE, CUSTOM, LIMITS, load, table, names, aliases, has, resolve, quality, nameOf, numbers, same, stamp, dirOf, get DEFAULT() { return load().default; } };

if (require.main === module) {
  // node cycles/tiers.cjs [name]: one line of JSON, the table or one tier
  try {
    const name = process.argv[2];
    process.stdout.write(JSON.stringify(name ? resolve(name) : { default: load().default, tiers: table(), aliases: aliases() }) + '\n');
  } catch (e) {
    process.stdout.write(JSON.stringify({ error: String(e.message) }) + '\n');
    process.exitCode = 1;
  }
}
