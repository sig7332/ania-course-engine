// Makes a new project from the engine's project template.
//
//   node tools/new.cjs <folder> --name="The course's name" [--lang=<language, default: main_lang of the template>] [--voice=<voice id>] [--theme=<name or path>]
//                      [--pilot=<episode name>] [--template=<folder>]
//   -> {"project":"<folder>/project.json","name","lang","pilot","files":n,"next":[...]}
//   exit 0 made; 1 failed ({"error"}: no template, a bad option); 2 refused ({"refused"}: the folder already holds something).
//
// The template is the engine's templates/project folder (or --template). Everything in it is copied as it is found when
// the command runs. In text files, and in file and folder names, these are filled in:
//   {{name}}  {{lang}}  {{voice_id}}  {{theme}}  {{pilot}}  {{date}}
// Then project.json is completed, whatever the template left open:
//   name       the project's name
//   pilot      the first episode of the template. The pilot is the one film that can be built before the standard is
//              frozen (RULES.md, rule 6). With --pilot and a template of exactly one episode, that episode is renamed:
//              its folder, its script file (by the project's "scripts" pattern) and the "episode" name inside its data files.
//   main_lang  the language
//   voices     the voice of that language ({"id", "lang", "speed": 1.0}) when --voice is given; the template's own voices stay
//   theme      the theme's name or path, when given
// The template's own episode keeps its own language: it was recorded in it. When --lang is another, the result says so,
// and the first step is to write that language's script.
// Nothing is ever written over: a folder that exists and is not empty is refused. Every option is checked before the first
// file is copied, so a command that fails leaves nothing behind.
'use strict';
const fs = require('fs');
const path = require('path');
const { ENGINE, args } = require('./lib.cjs');

const OPTIONS = ['name', 'lang', 'voice', 'theme', 'pilot', 'template'];
const TEXT = /\.(json|md|js|cjs|mjs|html|css|txt|py|srt|yml|yaml|gitignore)$/i;
const SKIP = ['node_modules', '.git'];
const USAGE = 'usage: node tools/new.cjs <folder> --name="..." [--lang=<language, default: main_lang of the template>] [--voice=<voice id>] [--theme=<name or path>] [--pilot=<episode name>] [--template=<folder>]';
const say = text => process.stderr.write(text + '\n');
const out1 = (obj, code = 0) => {
  process.stdout.write(JSON.stringify(obj) + '\n');
  process.exitCode = code;
};

function main() {
  const { pos, opt } = args();
  for (const k of Object.keys(opt)) {
    if (!OPTIONS.includes(k) || opt[k] === true) {
      throw new Error('no such option, or an option without its value: --' + k + '. ' + USAGE);
    }
  }
  if (pos.length !== 1 || !opt.name) {
    throw new Error(USAGE);
  }
  const template = path.resolve(opt.template || path.join(ENGINE, 'templates', 'project'));
  // without --lang the project is in the template's own language (its project.json "main_lang"): the template's pilot is written and recorded in it
  let templateLang = 'en';
  let scripted = true;
  try {
    const cfg = require('./lib.cjs').readJSON(path.join(template, 'project.json'));
    templateLang = require('./lib.cjs').mainLang({ cfg });
    scripted = cfg.scripts && Object.keys(cfg.scripts).some(k => k !== 'base' && cfg.scripts[k]);
  } catch (e) {
    templateLang = 'en';
  }
  const lang = opt.lang || templateLang;
  if (!/^[a-z]{2,8}$/.test(lang)) {
    throw new Error('--lang is a language code in small letters (en, es, pt): ' + lang);
  }
  if (opt.pilot !== undefined && (!/^[A-Za-z0-9_.-]+$/.test(opt.pilot) || ['.', '..'].includes(opt.pilot))) {
    throw new Error('--pilot is a folder name (letters, digits, _ . -): ' + opt.pilot);
  }
  if (opt.pilot && scripted && !/^e\d+_.+$/.test(opt.pilot)) {
    throw new Error('--pilot needs an episode number and name for the script, for example e01_intro');
  }
  if (!fs.existsSync(template) || !fs.statSync(template).isDirectory()) {
    throw new Error('the project template is not there (' + template + '): the engine has no templates/project folder yet, or --template names a folder that does not exist');
  }
  const target = path.resolve(pos[0]);
  if (fs.existsSync(target) && (!fs.statSync(target).isDirectory() || fs.readdirSync(target).length)) {
    say('refused: ' + target + ' already holds something');
    return out1({ refused: 'the folder already holds something, and a new project is never written over one: ' + target }, 2);
  }
  const inside = path.relative(template, target);
  if (!inside || (!inside.startsWith('..') && !path.isAbsolute(inside))) {
    throw new Error('the new project cannot be made inside its own template: ' + target);
  }

  // the theme is checked before anything is copied: a wrong name must not leave half a project that cannot be made again
  if (opt.theme) {
    const named = /^[\w-]+$/.test(opt.theme) && fs.existsSync(path.join(ENGINE, 'themes', opt.theme + '.json'));
    const own = fs.existsSync(path.resolve(template, opt.theme));
    if (!named && !own) {
      const names = fs.existsSync(path.join(ENGINE, 'themes')) ? fs.readdirSync(path.join(ENGINE, 'themes')).filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)) : [];
      throw new Error('no theme ' + opt.theme + ': the engine has ' + (names.join(', ') || 'none') + ', and the template holds no file ' + opt.theme + '. Nothing was made');
    }
  }

  const values = { name: String(opt.name), lang, voice_id: opt.voice || '', theme: opt.theme || '', pilot: opt.pilot || '', date: new Date().toISOString().slice(0, 10) };
  const fill = text => text.replace(/\{\{(name|lang|voice_id|theme|pilot|date)\}\}/g, (whole, key) => (key === 'pilot' && !values.pilot ? whole : values[key]));

  // ---- copy, filling in names and text
  let files = 0;
  const copy = (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      if (SKIP.includes(entry.name) || entry.isSymbolicLink()) {
        continue;                                      // a link is never carried into a new project
      }
      const a = path.join(from, entry.name);
      const b = path.join(to, fill(entry.name));
      if (entry.isDirectory()) {
        copy(a, b);
      } else if (entry.isFile()) {
        if (TEXT.test(entry.name)) {
          fs.writeFileSync(b, fill(fs.readFileSync(a, 'utf8')), { flag: 'wx' });
        } else {
          fs.copyFileSync(a, b, fs.constants.COPYFILE_EXCL);
        }
        files++;
      }
    }
  };
  copy(template, target);

  // ---- project.json
  const projectFile = path.join(target, 'project.json');
  let cfg = {};
  if (fs.existsSync(projectFile)) {
    try {
      cfg = JSON.parse(fs.readFileSync(projectFile, 'utf8').replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new Error('the template\'s project.json cannot be read once filled in (' + projectFile + '): ' + String(e.message).split('\n')[0]);
    }
  }
  const episodes = path.resolve(target, cfg.episodes || 'episodes');
  fs.mkdirSync(episodes, { recursive: true });
  const isEpisode = n => fs.statSync(path.join(episodes, n)).isDirectory() && !n.startsWith('.') && !n.startsWith('_');
  let eps = fs.readdirSync(episodes).filter(isEpisode).sort();
  let pilot = eps[0] || null;
  const scriptFile = (pattern, ep) => {
    const m = ep.match(/^e(\d+)_(.+)$/);
    return path.resolve(target, (cfg.scripts && cfg.scripts.base) || '.', pattern.replace('{ep}', ep).replace('{nn}', m ? m[1] : '').replace('{id}', m ? m[2] : ep));
  };
  if (opt.pilot && opt.pilot !== pilot) {
    if (eps.length === 1) {
      const old = eps[0];
      fs.renameSync(path.join(episodes, old), path.join(episodes, opt.pilot));
      // its script, by the project's own pattern
      for (const [key, pattern] of Object.entries(cfg.scripts || {})) {
        if (key !== 'base' && typeof pattern === 'string') {
          const from = scriptFile(pattern, old);
          const to = scriptFile(pattern, opt.pilot);
          if (fs.existsSync(from) && !fs.existsSync(to)) {
            fs.mkdirSync(path.dirname(to), { recursive: true });
            fs.renameSync(from, to);
          }
        }
      }
      // and the name the film's data files carry (a tool refuses a time file that names another film)
      const patch = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const file = path.join(dir, entry.name);
          if (entry.isDirectory() && dir === path.join(episodes, opt.pilot)) {
            patch(file);
          } else if (entry.isFile() && entry.name.endsWith('.json')) {
            let data = null;
            try {
              data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
            } catch (e) {
              data = null;
            }
            if (data && !Array.isArray(data) && data.episode === old) {
              data.episode = opt.pilot;
              fs.writeFileSync(file, JSON.stringify(data, null, 1));
            }
          }
        }
      };
      patch(path.join(episodes, opt.pilot));
    } else if (!eps.includes(opt.pilot)) {
      if (eps.length) {
        throw new Error('the template has ' + eps.length + ' episodes (' + eps.join(', ') + ') and none is called ' + opt.pilot + ': name one of them as --pilot');
      }
      fs.mkdirSync(path.join(episodes, opt.pilot, lang), { recursive: true });
    }
    pilot = opt.pilot;
    eps = fs.readdirSync(episodes).filter(isEpisode).sort();
  }
  // the languages the pilot comes in, as the template made it
  const pilotLangs = pilot ? fs.readdirSync(path.join(episodes, pilot)).filter(n => /^[a-z]{2,8}$/.test(n) && fs.statSync(path.join(episodes, pilot, n)).isDirectory()) : [];
  cfg.name = values.name;
  if (pilot) {
    cfg.pilot = pilot;
  }
  cfg.main_lang = lang;
  const voices = cfg.voices && typeof cfg.voices === 'object' ? cfg.voices : {};
  if (opt.voice) {
    const was = voices[lang] || {};
    voices[lang] = { ...was, id: opt.voice, lang: was.lang !== undefined ? was.lang : (lang === 'en' ? null : lang), speed: was.speed === undefined ? 1.0 : was.speed };
  }
  cfg.voices = voices;
  if (opt.theme) {
    cfg.theme = opt.theme;                             // a theme of the engine by its name, or the project's own theme file (checked above)
  }
  fs.writeFileSync(projectFile, JSON.stringify(cfg, null, 1) + '\n');

  // commands that run as they are printed: a folder with a space in its name goes in quotes
  // (double quotes for cmd and PowerShell; single quotes for sh, where nothing inside them is expanded: untested there)
  const quoted = process.platform === 'win32' ? '"' + target + '"' : "'" + target.replace(/'/g, "'\\''") + "'";
  const p = '--project=' + (/[\s&|;()^$`'"!*?~#]/.test(target) ? quoted : target);
  const has = pilotLangs.includes(lang);
  const buildLang = has ? lang : pilotLangs[0];
  const next = [
    'Check this computer: node tools/doctor.cjs',
    pilot && buildLang ? 'See the engine work on the pilot as the template made it (' + buildLang + '), one call at a time: node tools/pipeline.cjs next ' + pilot + ' --lang=' + buildLang + ' ' + p : null,
    pilot && !has ? 'The pilot ' + pilot + ' has no ' + lang + ' yet (it comes in: ' + (pilotLangs.join(', ') || 'no language') + '): write its ' + lang + ' script'
      + (cfg.scripts && cfg.scripts[lang] ? ' as ' + scriptFile(cfg.scripts[lang], pilot) : ', name it in project.json ("scripts": {"' + lang + '": "<file pattern>"})') + ', then node tools/pipeline.cjs next ' + pilot + ' --lang=' + lang + ' ' + p : null,
    pilot ? null : 'Add the first episode under ' + episodes + ' and name it in project.json as "pilot"',
    (cfg.voices[lang] && cfg.voices[lang].id) ? null : 'Give the voice of ' + lang + ': project.json "voices": {"' + lang + '": {"id": "<voice id>", "lang": ' + (lang === 'en' ? 'null' : '"' + lang + '"') + ', "speed": 1.0}}',
    fs.existsSync(path.join(target, 'standard.json')) ? null : 'Write the standard: copy the engine\'s standard.example.json to ' + path.join(target, 'standard.json'),
    pilot ? 'When the pilot is right, fix the standard for the series: node tools/standard.cjs freeze --pilot=' + pilot + ' --by="<who>" ' + p : null,
  ].filter(Boolean);
  say('new project ' + values.name + ' in ' + target + ' (' + files + ' files; pilot ' + (pilot || 'not named yet') + ', language ' + lang + ')');
  next.forEach((n, i) => say('  ' + (i + 1) + '. ' + n));
  out1({ project: projectFile, name: values.name, lang, pilot, pilot_langs: pilotLangs, voice: (cfg.voices[lang] && cfg.voices[lang].id) || null, theme: cfg.theme || null, files, next });
}

try {
  main();
} catch (e) {
  say(String(e && e.stack || e));
  out1({ error: String(e && e.message || e) }, 1);
}
