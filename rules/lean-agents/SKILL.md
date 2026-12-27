---
name: lean-agents
description: Spend far fewer model tokens when work is spread over subagents, workflows or long-running jobs. Use BEFORE fanning work out to agents or a workflow, before starting a render, build, capture, encode, test run or any job that takes more than half a minute, when planning a review of pictures or long documents, and whenever the user asks where tokens or usage went, why a session was expensive, or how to make agents cheaper. Carries two tools that work in any project, job.cjs (run a long job with no model waiting on it) and tokens.py (measure a project's token use per day and list the threads that wasted it).
---

# Lean agents

Six rules, measured on a real project where three days of agent work used 41 % of all tokens the project ever spent and only
9 % of that paid for anything being written. The rest was context read again on every call. The causes, in order of size:

| Cause | Share of that period | Rule |
| --- | --- | --- |
| Agents with 460,000 to 580,000 tokens of context making 300 to 560 calls each | 45 % in fifteen agents | 2 |
| Calls that only started a job or asked whether it had finished (14,539 shell calls in three days) | most of the calls | 1 |
| Contexts written to the cache again after it expired (405 times, 53 minutes idle on average) | 22 % | 1 |
| The dearest model for everything, mechanical work included | 82 % of the period on it | 5 |
| The same items processed three times while the standard was still being found | not separable | 6 |

Later in the same project the rules below were in place in practice: a builder cost a tenth of what it had, cache expiry fell
from 22 % to 5 %, and the typical agent made 4 calls.

## 1. Never wait on a job inside a model's context

A model call re-reads the whole conversation. A wait made of fifty status checks is fifty readings of everything.

- In a Claude Code session: start the command with `run_in_background` and end the step. The harness wakes you when it ends.
  Do not sleep, do not poll its output file.
- Where the job must outlive the session, or a subagent starts it, or another tool (a scheduler, Codex) must see it:

      node ~/.claude/skills/lean-agents/tools/job.cjs start --name=render --dir=<a jobs folder> -- <command and arguments>
      node ~/.claude/skills/lean-agents/tools/job.cjs status <id> --dir=<the same folder>     one line of JSON
      node ~/.claude/skills/lean-agents/tools/job.cjs wait <id> --timeout=540 --dir=...        one call, no output until it ends
      node ~/.claude/skills/lean-agents/tools/job.cjs tail <id> --lines=20 --dir=...           when it failed and you need to see why

  The job runs detached. Its log is a file. A program reports progress by printing `@progress {"done":120,"total":900}`.
- A subagent that starts a long job reports the job id and stops. The caller, or a script, picks it up.
- A watcher is a script. If something must be checked every hour, a scheduled script checks it and calls a model only when it
  finds something to decide. Never give an agent the job "watch this until it finishes".
- A thread that comes back after more than a few minutes pays to write its context to the cache again. Before a long wait,
  finish the turn's work and hand back; do not plan to "check in later" from a large context.

## 2. One small job per agent

- The brief: the goal in a sentence or two, the files to read (paths, not contents), what has been ruled out, what done looks
  like, what to return. Under a page. If it cannot be written that short, split the job.
- Split by item, not by pass. "Apply the reading pass to episodes 14 to 22" made one agent carry nine episodes; nine agents of
  one episode each cost less and can fail one at a time.
- Do not resume an agent that is already large for new work: start a fresh one with a short brief.
- Make tools quiet. A tool prints one line (a verdict, a count, a path) and writes the detail to a file. Read a log's tail.
  Never paste a long output into the conversation to "have it at hand".
- Ask for structured, short returns: findings as a list, no narration of what was done.

## 3. Scripts check before a model looks

List what a script can decide, and make the script decide it first: does every item exist, are sizes and counts right, is the
text that should be on screen there when it is spoken, is a frame black, did only the intended files change, do numbers match
their source. A reviewer model then gets only work that passed, and only the question a script cannot answer (does this read
well, is this the right picture for the idea).

## 4. Show a reviewer only what changed, and small

- Work out what changed since the last review (a hash per part is enough) and show only that.
- Pictures go on contact sheets: tiles at the size the audience will see (for a film watched on a phone, 400 pixels wide),
  each labelled with where it comes from, a sheet no larger than about 1600 pixels, at most about six sheets per reviewer.
  One full-size frame costs about as much as a whole sheet of nine.
- Say what was left out. Never let a cap pass for full coverage.

## 5. The cheapest model that can do the job

| Kind of work | Model |
| --- | --- |
| Lookups, counting, summaries, "is it stuck" | Haiku, or better a script |
| Building from a clear brief, fixing listed findings, reviewing against a written bar, translating | Sonnet |
| Deciding scope, approving, design, a hard diagnosis | the session's own model |

Name the model when starting the agent. A scale the user sets for a session (ultracode, "use a workflow") decides how many
agents run, not which rules each one follows.

## 6. Pilot before bulk

Before work fans out over many items: take ONE item to the finish, show it to the user, and write their verdict down as
automatic checks (rule 3). Then fan out. If their standard changes while the fan-out runs, stop it, prove the change on the
pilot, and only then continue. Reworking twenty items three times costs more than any amount of care on the first one.

## Measuring

    python ~/.claude/skills/lean-agents/tools/tokens.py              the current project's tokens by day
    python ~/.claude/skills/lean-agents/tools/tokens.py --audit      the threads that broke a rule, dearest first
    python ~/.claude/skills/lean-agents/tools/tokens.py --list       every project that has transcripts

It reads the session transcripts Claude Code keeps under `~/.claude/projects` (read only), counts every model call once, and
weights tokens roughly as they are billed (input 1, cache write 1.25, cache read 0.1, output 5). It does not know prices and
does not see work done in other tools.

The film engine these rules come from enforces them with more tools (briefs with limits, a gate, a frozen standard, contact
sheets of changed shots): see its `RULES.md`.
