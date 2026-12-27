# Spending tokens: six rules for every project

Owner's instruction, 25 December 2026, after measuring one project: three days of work had used 41 % of all its tokens, and
nine tenths of that was agents reading again what they already had (agents with half a million tokens of context used as
timers for renders, contexts reloaded after the cache expired, the same items processed three times while the standard was
still moving, everything on the dearest model). These rules apply to the main session and to every subagent.

1. **Never wait on a job inside a model's context.** Anything that runs longer than about half a minute (a render, a build, a
   test suite, a download, an encode) is started in the background and left: use `run_in_background`, or
   `node ~/.claude/skills/lean-agents/tools/job.cjs start --name=<name> -- <command>` where a job must outlive the session.
   Do not poll, sleep or check again in a loop: read the result once, when notified or when the next step needs it. A subagent
   that has started a long job hands back at once with the job's id; it does not sit on it. A watcher, a timer or a scheduled
   check is a script, and it calls a model only when it finds something that needs judgement. A thread left idle for more than
   a few minutes pays to load its whole context again, so finish or hand back before a long wait.
2. **One small job per agent.** A brief is a goal, the files to read and what done looks like, in under a page. Split work by
   item (one episode, one chapter, one module), not by pass over all items. Keep an agent's context far below 150,000 tokens:
   start a fresh agent for new work instead of resuming one that is already large. Tools print a one-line result and write the
   rest to a file; read the tail of a log, not the log.
3. **Scripts check before a model looks.** Whatever a script can decide (counts, sizes, presence, format, differences,
   coverage of a text, a broken frame) is decided by a script first. A model is shown only what passed, and only the part that
   needs judgement.
4. **Show a reviewer only what changed, and small.** For pictures: a contact sheet of the changed parts at the size the
   audience sees them, at most about six sheets for one reviewer, never full-size frames one by one and never a whole film or
   document when one part changed.
5. **The cheapest model that can do the job.** Lookups, summaries and stuck checks: Haiku. Building, fixing and reviewing
   against a written bar: Sonnet. Only decisions and design: the session's own model. Name the model when starting an agent.
   When the user sets the scale of a session themselves (for example ultracode), that decides how many agents run; these rules
   still decide how each one is used.
6. **Pilot before bulk.** Before fanning out over many items, finish ONE end to end, get the user's verdict, and turn their
   standard into automatic checks. Only then fan out. If the standard changes while a fan-out is running, stop it and prove the
   new standard on the pilot again.

To see whether the rules were kept in any project: `python ~/.claude/skills/lean-agents/tools/tokens.py --audit` (run from
the project's folder). The skill `lean-agents` has the details.
