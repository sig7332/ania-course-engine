// Puts the six rules where every project sees them (RULES.md, "For every project").
//   node tools/install_rules.cjs [--home=<folder>] [--dry-run] [--remove]
// It writes rules/global.md between two marker lines in <home>/.claude/CLAUDE.md (Claude Code loads that file in every project
// and hands it to every subagent), keeping whatever else the file holds, and copies the skill rules/lean-agents with the two
// tools that work anywhere (job.cjs with the two files it needs, tokens.py) to <home>/.claude/skills/lean-agents.
// --home is for testing (default: the user's home). --remove takes both out again. Prints one line of JSON.
const fs = require('fs'), path = require('path'), os = require('os');
const { ENGINE, args } = require('./lib.cjs'), { out1, run } = require('./rules.cjs');

const BEGIN = '<!-- lean-agents:begin (installed by the film engine, tools/install_rules.cjs: edit rules/global.md there, not here) -->';
const END = '<!-- lean-agents:end -->';
const TOOLS = ['job.cjs', 'rules.cjs', 'lib.cjs', 'tokens.py'];

function withoutBlock(text) {
  const a = text.indexOf(BEGIN), b = text.indexOf(END);
  if (a < 0 || b < a) return text;
  return (text.slice(0, a).replace(/\s+$/, '') + '\n\n' + text.slice(b + END.length).replace(/^\s+/, '')).replace(/^\s+/, '').replace(/\s+$/, '') + '\n';
}

run(() => {
  const { opt } = args();
  const home = path.resolve(opt.home || os.homedir()), claude = path.join(home, '.claude');
  const md = path.join(claude, 'CLAUDE.md'), skill = path.join(claude, 'skills', 'lean-agents');
  const had = fs.existsSync(md) ? fs.readFileSync(md, 'utf8') : '';
  const rest = withoutBlock(had).trim();
  const block = BEGIN + '\n' + fs.readFileSync(path.join(ENGINE, 'rules', 'global.md'), 'utf8').trim() + '\n' + END + '\n';
  const next = opt.remove ? (rest ? rest + '\n' : '') : (rest ? rest + '\n\n' : '') + block;
  const missing = TOOLS.filter(f => !fs.existsSync(path.join(ENGINE, 'tools', f)));
  if (!opt.remove && missing.length) throw new Error('not built yet: tools/' + missing.join(', tools/'));
  const plan = { home, claude_md: md, skill, action: opt.remove ? 'remove' : 'install', kept_other_text_chars: rest.length, dry_run: !!opt['dry-run'] };
  if (opt['dry-run']) return out1(plan);
  fs.mkdirSync(claude, { recursive: true });
  if (had && had !== next) fs.writeFileSync(md + '.before_lean_agents', had);          // the file as it was, once per change
  if (next) fs.writeFileSync(md, next); else if (fs.existsSync(md)) fs.unlinkSync(md);
  if (opt.remove) { if (fs.existsSync(skill)) fs.rmSync(skill, { recursive: true, force: true }); return out1(plan); }
  fs.mkdirSync(path.join(skill, 'tools'), { recursive: true });
  fs.copyFileSync(path.join(ENGINE, 'rules', 'lean-agents', 'SKILL.md'), path.join(skill, 'SKILL.md'));
  for (const f of TOOLS) fs.copyFileSync(path.join(ENGINE, 'tools', f), path.join(skill, 'tools', f));
  // lib.cjs reads machine.example.json beside the engine when a tool asks for the machine: give the copy one, so nothing breaks
  fs.copyFileSync(path.join(ENGINE, 'machine.example.json'), path.join(skill, 'machine.example.json'));
  out1({ ...plan, tools: TOOLS });
});
