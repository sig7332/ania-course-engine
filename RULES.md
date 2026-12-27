# The six rules for spending model tokens

Measured on this project (`lab/tokens/usage.py`, 62,996 model calls): in three days at the start of the course films, 41 % of all
tokens ever used here were spent, and nine tenths of that was agents reading again what they already had. Fifteen agents carried
half a million tokens each through 300 to 560 calls, most of them a shell command that started a render or asked whether it had
finished. 405 times an agent sat idle past the cache's lifetime and paid to load everything again.

These rules stop that. Each one is enforced by a tool, not by good intentions. They hold for every project the engine builds, and
`tools/install_rules.cjs` puts the same six rules into the user's own Claude instructions so they hold in every other project too.

| # | Rule | Enforced by |
| --- | --- | --- |
| 1 | No agent waits on a job. Scripts run, watch and report; a model is called only when there is a judgement to make. | `tools/job.cjs`; the brief kind `watch` is refused |
| 2 | One small job per agent: a short brief and only the files it needs. | `tools/brief.cjs` limits, from `agents/policy.json` |
| 3 | Automatic checks run before any model looks. A reviewer sees only what a script cannot judge. | `tools/gate.cjs`; `brief.cjs` refuses a review without a passing gate |
| 4 | A reviewer gets a small contact sheet of the shots that changed, never a whole film. | `tools/fingerprint.cjs`, `tools/sheet.cjs` |
| 5 | The cheapest model that can do the job, by rule. | `agents/policy.json` (tiers by kind of job) |
| 6 | The standard is fixed before a series is built in bulk: one pilot episode first. | `standard.json`, `tools/standard.cjs`, the bulk guard in `tools/rules.cjs` |

And one tool to see whether the rules were kept: `tools/tokens.py` reads the session transcripts of any project and reports where
the tokens went and which threads broke a rule.

## Contract (file formats and commands)

All commands take `--project=<project.json>` (default: `project.json` in the current folder). Everything they write goes under the
project's `work` folder. Every command prints ONE line of JSON on stdout as its result (so the caller's context stays small) and
writes details to files; human text goes to stderr. Exit codes: 0 ok, 1 failed, 2 refused by a rule, 3 still running.
Options are written `--name=value`. An option a tool does not know, an option without its value (`--lang es`) or a stray
word is an error (exit 1, `{"error":"..."}`), never left out in silence. The shared core of the rule tools is
`tools/rules.cjs` (the result line, the policy, the standard and its lock, the input hash, the gate's verdict, the ledger);
`tools/lib.cjs` is the project, the machine, the bundler, the server and the browser.
The language a rule tool works in is `--lang`, else the project's main one (`project.json` `"main_lang"`), else `en`:
`gate.cjs`, `fingerprint.cjs`, `sheet.cjs` and `brief.cjs` take it as the driver (`tools/pipeline.cjs`) does, and a film that
has no such language is an error that says how to name it. A bare `--lang` is an error in all four, never the main language. `standard.cjs freeze` has no default language: without `--lang`
it wants every language the pilot has.

### Rule 1: jobs (`tools/job.cjs`)

A job is any command that takes more than a few seconds: a capture, a trace, an encode, a check with Whisper.

    node tools/job.cjs start --name=capture [--cwd=dir] -- <command and arguments>   -> {"id":"capture-20261225-191530-a1b2","dir":"..."}
    node tools/job.cjs status <id>                                                    -> the status object below
    node tools/job.cjs wait <id> [--timeout=540]      blocks without a model call; exit 0 done, 1 failed, 3 still running
    node tools/job.cjs tail <id> [--lines=20]         the last lines of its log, on stderr; the status object on stdout
    node tools/job.cjs list [--state=running]         -> {"jobs":[...]}
    node tools/job.cjs kill <id>                      stops only that job's own process tree

`<work>/jobs/<id>/job.json` `{id, name, cmd, args, cwd, pid, started, supervisor}`, `log.txt` (stdout and stderr), `status.json`
`{id, name, state: "running"|"done"|"failed"|"killed", exit, started, ended, seconds, progress: {done, total}|null, last}`.
A job reports progress by printing a line `@progress {"done":120,"total":900}`; `last` is its last other line, cut to 200
characters. The job runs detached and survives the caller. A job whose process is gone without a recorded end is `failed`
(`last` says so). `wait` never prints the log. Only `wait` turns the job's state into an exit code (0 done, 1 failed or
killed, 3 still running; `wait <id> --timeout=0` does it without blocking); `status`, `tail`, `list` and `kill` exit 0
whenever the command did its work, whatever the job's state. `list` prints `{"jobs":[...],"total":n}`, the newest 30
(`--last=N`), each a status object without `last`. `<id>` may also be the job's folder, and `--dir=<jobs folder>` names
the folder for a project without a `project.json`.

How to use it: start the job, end the turn or go on with other work, and read `status` once when notified or when the next step
needs it. Never loop on `status` from a model. One `wait` with a long timeout is one call.

### Rules 2 and 5: briefs and tiers (`agents/policy.json`, `tools/brief.cjs`)

`agents/policy.json`:

    { "tiers": { "lead": null, "standard": "sonnet", "small": "haiku" },
      "kinds": { "<kind>": { "tier": "standard", "brief_max_chars": 6000, "files_max": 12, "file_max_bytes": 200000,
                             "images_max": 0, "image_max_px": 1600, "needs_gate": false, "script_only": false, "why": "..." } } }

Optional fields of a kind: `total_max_bytes` (all listed files together; without it `files_max` times `file_max_bytes`),
`images_min` (1 for the review kinds: a review without a contact sheet is refused), `about` and `returns` (the words of
the brief), and for a script only kind `use` and `how` (the script to run instead).

`lead` (null) means the session's own model. Kinds, at least: `write` (author an episode's shots from a script), `fix` (apply
listed findings), `review_still` (look at contact sheets before a trace or capture), `review_script` (read a script's narration once, in order, before its voice is recorded: no image, no gate), `review_cold` (look at the finished file's
sheets), `decide` (choose scope or approve: lead tier), `text` (rewrite or translate script text), `summarise` (small tier),
`watch` and `check` (`script_only: true`: refused, with the script to use instead). A project may override any field in its
`project.json` under `agents`.

    node tools/brief.cjs --kind=fix [--ep=e02_1.2] [--lang=<language>] --title="..." --task=<file.md | - for stdin> [--files=a,b,c] [--images=x.jpg,y.jpg]
      -> {"id":"...","brief":"<work>/briefs/<id>.md","kind":"fix","model":"sonnet","chars":2310,"task_chars":640,"files":3,"images":0}

`--ep` is needed only by a kind that needs a gate. `chars` is the length of the whole brief file, which is what the agent
reads; `task_chars` is the length of the task text, which is what `brief_max_chars` limits.

It writes the brief (title, the task text, the list of files to read with their sizes, the images, the output the agent must
return, and the standing lines: do one job, do not wait on jobs, return one short result), appends a line to
`<work>/ledger.jsonl` `{at, id, kind, model, ep, lang, chars, task_chars, files, bytes, images}`, and REFUSES (exit 2, `{"refused":"..."}`)
when: the kind is script only; the task text or the file list is over the kind's limits; an image is wider or taller than
`image_max_px` or there are too many; the kind needs a gate and `<work>/<ep>/<lang>/gate.json` is missing, failed, or was made
from other inputs than the current ones. The caller starts the agent with the returned model and a prompt that only points at
the brief file.

### Rule 3: the gate (`tools/gate.cjs`, `checks/`)

    node tools/gate.cjs <ep> [--lang=<language>] [--only=id,id]  -> {"pass":true,"failed":[],"file":"<work>/<ep>/<lang>/gate.json"}

Three outcomes. Passed: exit 0. The film failed: exit 1, `"failed"` names the checks that judged the film and found faults.
A tool error: exit 1 (the code the contract gives every tool error) with `"error"` in the line and `"errors"` naming the
checks that could not run (crashed, ran out of time, printed no result, gave no verdict, that is no `pass` that is true or
false, or named by the standard and not there); `"failed"`
then holds only the checks that did judge the film, and in `gate.json` the run has `errors` and each such check
`"error": true` beside `"pass": false`. It never counts as a pass, and nothing in the film needs fixing for it: the check
or its params do. `brief.cjs` says so when it refuses a review after such a gate.
There is no `--mode`: the driver's draft and full gates (`gate_draft`, `gate_full`) are this same command, run before and
after the capture, and the driver tells them apart by what `frames_ok` found (a full gate whose `frames_ok` says "no
frames yet" is refused by the driver's own reading of the report).

A run with `--only` is partial: it is written to `gate.partial.json`, its line carries `"partial":true` and
`"checks_pass"`, and it never counts as a pass (`gate.json` is left as the last whole run wrote it). Exit 3 with
`{"running":true}` means another gate of the same episode still holds its page bundle: wait and run it again.

`gate.json`: `{ep, lang, pass, at, input_hash, standard_hash, checks: [{id, pass, count, detail, findings: [...up to 20]}]}`
(and `errors: [ids]` with `error: true` on each of those checks, when some could not run).
Checks are modules in `engine/checks/<id>.cjs` (`module.exports = { id, about, async run(ctx) }`, `ctx = { P, ep, lang, params,
page(), shared, dir, src }`: one page for the whole run, an object the checks of one run share, the folder
`<work>/<ep>/<lang>` and the film's own folder for the language; returning `{pass, count, detail, findings}`) or `<id>.py` (prints the same object as one JSON line; it
is handed a ctx file with its params and the page's `facts`, and a line `# gate: needs facts` in it makes the gate open the
page for it: that is how `frames_ok` learns the holds a film's shots declare, `facts.declared`, on the film's clock, and
does not report them as a stuck capture, while a frozen stretch outside them still is one; when the page could not be
opened and a run of one picture is found, `frames_ok` gives no verdict, which is a tool error and not a failed film; every
run that had the page open also keeps those facts in `<work>/<ep>/<lang>/facts.json`, with the film's `input_hash`, for a
tool that runs without a page). Which checks run,
and their thresholds, come from the project's `standard.json`. `input_hash` covers the episode's sources, its `script.json`,
`time.json`, cue table, its theme and the standard, so a gate result made from older inputs, or under another look, does not
count. (The bundle is hashed without the bundler's path comments, so the same film gives the same hash through its project
file and through the driver's private tree.) `rules.cjs` exports
`inputHash(P, ep, lang)` and `gateOk(P, ep, lang)`. `gateOk` answers `{ok, why}` and never throws on a `gate.json` that
cannot be read. `inputHash` builds the film's page bundle and leaves the current one at `<work>/<ep>/page.bundle.js`.
`lib.bundle`, which every tool builds the page with, makes the file beside its place and puts it there whole (a rename),
and only when it changed: a page that is loading never reads half a bundle, two tools that bundle one film at the same
moment both end with a whole file, and asking for a hash writes nothing when the film did not change.
Generic checks (any film) and lesson checks (a narrated lesson with a spoken list; ported from the course series, listed in
`checks/_series/standard.cjs`) run in the same gate run on the same page, in the order the standard lists them.
A check types no colour and no type size of its own: the footer band's brightness, the type floors (`type_floor`'s `min_px`
when the standard leaves it out, the lesson checks' `floor_page`, `floor_list`, `floor_world`) and the accent come from the
film's resolved theme (`checks/_look.cjs`: `palette.band`, `type.floors`, `palette.accent`), and a param in the standard
still wins. The default theme holds the course's numbers, so its verdicts are the ones it was approved with.
`no_typed_look` holds a film to the same: in a project without `"legacy"` it fails when the film's sources put a style
sheet of their own into the page, write CSS with `!important`, or type a colour (a hex or an rgb triple) where they should
import it from `page/theme.js` (also a colour given to three.js by its name, and what is typed in a file the film imports
from outside its root); `params.except` lists what is excused.

### Rule 4: what a reviewer is shown (`tools/fingerprint.cjs`, `tools/sheet.cjs`)

    node tools/fingerprint.cjs <ep> [--lang=<language>] [--save=baseline]   -> {"shots":52,"file":"<work>/<ep>/<lang>/shots.fp.json"}
    node tools/sheet.cjs <ep> [--lang=<language>] [--since=baseline|<file>] [--shots=a,b] [--all]
      -> {"changed":["h_ride","sum_a"],"sheets":["<work>/<ep>/<lang>/review/sheet_01.jpg"],"tiles":18,"file":".../review.json"}

A shot's fingerprint is a hash of what the page would draw at sampled moments of it: the world's state and the visible type with
its position. No frame is drawn or traced to make it. `sheet.cjs` shows only shots whose fingerprint differs from the baseline
(all of them when there is none and `--all` is given), a few frames each, as tiles `review.tile_px` wide (400: the size the film
is watched at on a phone) with the shot's id and time under each, on sheets no larger than `review.sheet_max_px`, at most
`review.sheets_max` sheets. What does not fit is listed in `review.json` under `left_out`, never dropped silently.

### Rule 6: the standard (`standard.json`, `tools/standard.cjs`)

`standard.json`, in the project's root: `{ "bar": ["what blocks approval, in words"], "checks": { "<id>": { "on": true,
"params": {...} } }, "review": { "tile_px": 400, "frames_per_shot": 3, "sheet_max_px": 1600, "sheets_max": 6 } }`.

    node tools/standard.cjs status                          -> {"frozen":false,"hash":"...","pilot":"e13_3.2","file":"...","gates":{"count":0,"failed":0,"stale":0}}
    node tools/standard.cjs freeze --pilot=<ep> --by="who" [--lang=en,es]   needs that episode's gate to pass, in every
                                                            language it has or in the ones named; writes standard.lock
    node tools/standard.cjs reopen --reason="..."           removes the lock; lists the episodes whose gate no longer counts

`standard.lock`: `{hash, pilot, by, at, langs}`. `rules.cjs` exports `requireStandard(P, eps)`: any tool run on more than one episode, or
on an episode other than the pilot, throws (exit 2) unless the lock exists and its hash is the hash of `standard.json`. Until
then only the pilot can be built, and the pilot is the episode the project names in `project.json` (`"pilot": "<ep>"`). A
project that names none can build nothing before the freeze: every episode is refused, and the refusal says to name the
pilot (if any single episode passed for the pilot, a whole series could be built one by one with no freeze). `gate.cjs` and `fingerprint.cjs` (and `sheet.cjs` through it) call `requireStandard`; `project.json` may also say where
the standard is (`"standard": "<path>"`, the lock beside it). This is the rule that would have saved the most: the first twenty-odd episodes were processed
three times while the standard was still being found.

### Measuring (`tools/tokens.py`)

    python tools/tokens.py [--transcripts=<folder>] [--since=2026-12-01] [--until=...] [--json=out.json] [--audit]

By default it reads the transcripts of the project the current folder belongs to (under `~/.claude/projects`). It counts every
model call once, and prints per day: calls, weighted token units (input 1, cache write 1.25, cache read 0.1, output 5), the
share of each, main thread against agents, the models, images shown, and how often a cache expired and was written again.
`--audit` lists the threads that broke a rule: a thread of more than 60 calls of which over half are shell commands (rule 1), a
mean context over 150,000 tokens (rule 2), a costly model on a kind of work the policy gives to a cheaper one (rule 5), a
context written again after the cache expired more than twice (rule 1), more than 40 images in one thread (rule 4).

## For every project

`node tools/install_rules.cjs` writes the six rules, in general words, between markers in `~/.claude/CLAUDE.md` (which Claude Code
loads in every project and hands to every subagent) and installs the skill `lean-agents` in `~/.claude/skills/` with `job.cjs`
(and `rules.cjs` and `lib.cjs`, which it uses when they are beside it) and `tokens.py`, so any project can run a job without a model watching it and can measure itself. Run it again after changing the
rules; `--remove` takes them out.
