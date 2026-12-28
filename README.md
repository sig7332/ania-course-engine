# ANIA Course Engine

Working with Claude Code: open this folder and it reads `CLAUDE.md` by itself. People should start with `docs/BEST_PRACTICES.md`: the script comes first, and the rest of the guide is in the order of the work.

One engine for narrated films, extracted from two finished projects (the ANIA course series, 29 episodes, and an animated stage presentation). A film is one web page whose every frame is a pure function of time. The script is the only place a word is typed; the recorded voice sets the clock; pictures are cued on spoken words; the world, the type, the sound and the look are separate layers. A driver takes one film from its script to a delivered, path-traced file, and six rules keep the cost in model tokens down (`RULES.md`).

It is written for builders on their own PC (Windows, Linux or macOS), who rent cloud GPUs for the path trace. Nothing in it names a drive, a user folder or a program by its place: programs come from `machine.json`. Only the Windows branches were run; see "Not proved" at the end.

## Three things kept apart

| | What | Where |
| --- | --- | --- |
| Engine | The page core, the world kit, the tools, the checks, the themes, the farm | This repository. A build never writes inside it |
| Project | A film's or a series' own sources: scripts, episodes, assets, its standard, its theme | Any folder, named by a `project.json`. What is built goes to its `work` folder |
| Machine | Where this computer keeps Python, FFmpeg, Blender, the browser, the provider programs | `machine.json` beside the engine, not in git. `machine.example.json` shows it; `tools/doctor.cjs --write` fills it in |

Every tool takes `--project=<project.json or its folder>` (or the variable `FILM_PROJECT`; default: the current folder), prints ONE line of JSON on stdout, writes detail to files and human text to stderr, and exits 0 ok, 1 failed, 2 refused by a rule, 3 still running. Options are `--name=value`; an option a tool does not know is an error.

## First day

```
npm install                                   in the engine's folder (three, postprocessing, tone, esbuild, playwright)
node tools/doctor.cjs --write                 finds the programs, writes machine.json, says what is missing
node tools/fonts.cjs                          fetches Satoshi from Fontshare into the template (its licence forbids passing the files on)
node tools/new.cjs <folder> --name="My course" --lang=es [--theme=taller] [--voice=<voice id>]
node tools/pipeline.cjs next e01_demo --project=<folder>
```

`new.cjs` copies `templates/project`: one episode of one spoken line, with its recorded take, so the first walk records nothing and spends nothing. `next` does what can be done and stops; read its one line and its exit code:

- exit 0 `{"done":true}`: the film is delivered.
- exit 0 `{"needs":...}`: someone must act. Voice: run it again with `--voice=go` (recording spends credits). Review (the pictures, or with `--stage=order` the order of the story: `needs.kind` says which): run the command in `needs.brief`, hand the brief it writes to the model it names, save the answer to a file, then `pipeline.cjs approve <ep> [--stage=order] --by=<who> --report=<file>`. Farm: trace the request (below), then `next`.
- exit 3 `{"waiting":{"job":...}}`: run `node tools/job.cjs wait <job>` once, then `next`. Never loop on status.
- exit 2 `{"refused":...}`: a rule said no. exit 1 `{"failed":...}`: fix what it names; `--retry` runs it again.

After the pilot's gate has passed, fix the standard for the series: `node tools/standard.cjs freeze --pilot=<ep> --by=<who> --project=<folder>`. Until then only the pilot can be built (rule 6).

What trips first on a new PC:

- No `machine.json`: programs are then bare names on PATH, and on Windows `python` is often the Store's stub. Run the doctor first. Chrome must be installed (Playwright starts the installed one), Python needs NumPy, Pillow and faster-whisper, and the finished-file check downloads Whisper's model the first time it runs.
- The template's film is Spanish. `new.cjs --lang=en` makes an English project whose pilot still speaks Spanish: the first step is then the English script, and recording it spends credits. Recording needs HyperFrames' text to speech script (`heygen_tts` in `machine.json`) and its login.
- Run the tools from the engine's folder: the commands a result line carries are written to be run from the folder the call was made in.
- `--tier=A` is not a preview: it makes the film itself tier A. The preview is `--preview=A`. To trace a film again at another tier, move its plates folder aside first.
- A material that uses a scanned surface (`wall`, `floor`, `concrete`) needs its files in the project's `assets/tex`. The template ships them; a project that lacks them fails at the trace, and the trace job's log names the missing file.
- A capture or a trace that was killed leaves its lock: `node tools/lock.cjs status`, then release it by its id. The driver never clears a lock by guessing.
- Every proof but `proof/sample.cjs` and `proof/daylight.cjs` needs the course series beside the engine, which is not in this repository: they are for the engine's maintainers. On a builder's PC the proof of an installation is `node proof/sample.cjs`.

## What the engine holds

| Path | What |
| --- | --- |
| `page/` | The page: `engine.js` (renderer, grade, plates under the live layer, `window.__seek(t)`), `type.js` (text from the script, cues on the voice), `plan.js` (the text plan: every text of the page as data), `devices.js` (shots, cameras, holds, lamps, cues that refuse to be wrong), `theme.js`, `furniture.js`, `kit.js`, `points.js`, `page.html` |
| `world/world.js` | `World`, the material library, marked textures, layers |
| `world/outdoor.js` | Open daylight: sky, sun, distance air, water, mountains, and the materials stone, rock, gold, copper, bronze and verdigris (see "Daylight") |
| `themes/` | A film's look as one JSON file: `ania.json` (the default, documents every key), `taller.json` (colour visible, cool shadows, teal accent), `daylight.json` (outdoors, full colour) |
| `templates/project/` | The starting project: script, episode, text plan, standard, fonts, the scanned concrete the library materials need, one recorded take. Its `README.md` explains the files |
| `templates/daylight/` | The template's episode set outdoors: one file to copy over a new project's `episode.js` |
| `tools/` | Every command below; `lib.cjs` and `settings.py` (engine, project, machine), `rules.cjs` (the six rules' shared core) |
| `checks/` | The gate's checks: generic ones for any film (among them `no_typed_look`: a film without `legacy` puts no style sheet of its own into the page, writes no CSS with `!important` and types no colour, the look is its theme's), the three plan checks, and the course's lesson checks in `checks/_series/`. What a check needs of the look (the footer band's brightness, the type floors, the accent) it reads from the film's resolved theme through `checks/_look.cjs`; the default theme holds the course's numbers |
| `cycles/` | The path trace: export from the page, `render.py` for Blender, manifests, audits |
| `farm/` | Rented GPUs for the path trace (`farm/README.md`) |
| `agents/policy.json`, `rules/` | Which model does which kind of job, and the six rules as installed for every project |
| `proof/` | The proofs. They read the course series where it is and write only in `proof/work` |
| `RULES.md`, `standard.example.json` | The six rules and their contract; a standard to copy |

## The driver's stages

`tools/pipeline.cjs` runs its 22 stages in this order, cheap before dear, and each only when what it is made from changed: script, order (a model reads what the voice will say, in order, before any voice is paid for), voice, clock, build (a private tree of real copies of the film's sources), gate_draft, fingerprint, review (contact sheets of the changed shots, then a model's verdict), export, preview (optional), trace, manifest, capture, recapture, sound, encode, subtitles, music (only with a bed), patches, check, gate_full, deliver (each copy read back past the disk cache and recorded in `<work>/deliverables.json`). The head of `tools/pipeline.cjs` has every option and every guard. Things to know:

- The order stage: it writes `<work>/<ep>/<lang>/order/narration.txt` (one line on the audience from `project.json` `audience`, then only the spoken words, one block per section headed `[n]`) and stops with `needs.kind: review_script`. Run `needs.brief`, hand the brief to the model it names (the task is `agents/tasks/review_order.md`), save the answer, then `pipeline.cjs approve <ep> --stage=order --by=<who> --report=<file>`: the first line of the answer must start with `pass`, and a pass that lists a fault that `blocks` is refused. `approve` without `--stage` is still the picture review. It asks again only when what is said, or the order it is said in, changes (on-screen text and picture notes do not count). It is off for sources `"given"` and for any language but the project's `main_lang`. A film already past `voice` stops here at its next call, shown as unreviewed by `status`, and nothing after it runs again once the order is approved.
- State is `<work>/<ep>/<lang>/state.json`. A second run does nothing. `reset <ep> --from=<stage>` runs a stage and the later ones again; a stage that is done is not looked at again while its inputs are the same, so after losing plates or frames by hand, reset.
- `--window=a,b` builds only those seconds as a test and delivers nothing.
- `--tier=final|hero|between|A|B` sets the trace quality (final: 64 samples, the course's; A and B are previews). One film, one tier: a second tier is refused, also when every plate is already there, unless `--mix`. To look before the dear trace use `--preview=A`, which traces every 15th frame into its own folder.
- A film without path-traced plates says `"pipeline": {"trace": "none"}`; a film traced on rented GPUs says `"trace": "farm"`.

## Tools

Run from the engine's folder. `<ep>` is the episode's folder name; the language is `--lang` or the second word. Without `--lang`, the driver, `gate.cjs`, `fingerprint.cjs`, `sheet.cjs`, `brief.cjs`, `shot.cjs`, `captura.cjs`, `recapture.cjs`, `sonido.cjs`, `cycles/export.cjs`, `new.cjs` (the template's) and `checks/frames_ok.py` take the project's main language (`project.json` `"main_lang"`, trimmed; `lib.mainLang(P)`), else `en`; `standard.cjs freeze` takes every language the pilot has. The Python and `voz.mjs` tools still take `en` (see the gaps below). The tools that draw a frame (`gate`, `fingerprint`, `sheet`, `sonido`, `shot`, `captura`, `export`) serve the language's own bundle, `<work>/<ep>/<lang>/page.bundle.js`, and open the browser as the capture does (`chrome({ steady })`; `machine.json` `steady_backend`, which `tools/doctor.cjs` checks). A JSON file may start with a byte order mark.

| Tool | Purpose | Command |
| --- | --- | --- |
| `tools/doctor.cjs` | Checks this computer and writes `machine.json` | `node tools/doctor.cjs [--quick] [--write]` |
| `tools/fonts.cjs` | Fetches the theme's fonts that the repository may not carry (Satoshi, from Fontshare). `--check` only looks | `node tools/fonts.cjs [--project=<project>] [--check]` |
| `tools/new.cjs` | A new project from the template | `node tools/new.cjs <folder> --name="..." [--lang=en] [--voice=<id>] [--theme=<name>] [--pilot=<ep>]` |
| `tools/pipeline.cjs` | The driver: one film from script to delivered file | `node tools/pipeline.cjs status\|next\|run\|reset\|approve <ep> [--lang=..]` |
| `tools/job.cjs` | Rule 1: runs long work detached; one `wait`, no watching | `node tools/job.cjs start --name=<n> -- <command>`, `wait <id>`, `status`, `tail`, `list`, `kill` |
| `tools/brief.cjs` | Rules 2 and 5: the brief for one agent and its model, or a refusal | `node tools/brief.cjs --kind=fix --title="..." --task=<file> [--ep= --lang= --files= --images=]` |
| `tools/gate.cjs` | Rule 3: the automatic checks of the standard. Three outcomes: passed (exit 0), the film failed (exit 1, `"failed"`), a check could not run (exit 1 with `"error"` and `"errors"`: a tool error, nothing to fix in the film). The driver's draft and full gates are this same command, told apart by whether `frames_ok` found frames | `node tools/gate.cjs <ep> [--lang=<language>] [--only=id,id]` |
| `tools/fingerprint.cjs` | Rule 4: which shots changed (no frame is drawn) | `node tools/fingerprint.cjs <ep> [--lang=<language>] [--save=baseline]` |
| `tools/sheet.cjs` | Rule 4: small contact sheets of the changed shots | `node tools/sheet.cjs <ep> [--lang=<language>] [--since=baseline] [--shots=a,b] [--all]` |
| `tools/standard.cjs` | Rule 6: the standard and its lock | `node tools/standard.cjs status`, `freeze --pilot=<ep> --by="who"`, `reopen --reason="..."` |
| `tools/tokens.py` | Where a project's model tokens went, and which threads broke a rule | `python tools/tokens.py [--since=2026-12-01] [--audit]` |
| `tools/install_rules.cjs` | Puts the six rules into the user's own Claude instructions | `node tools/install_rules.cjs [--dry-run] [--remove]` |
| `tools/guion.py` | The script in Markdown to `script.json` | `python tools/guion.py <ep> <lang>` |
| `tools/voz.mjs` | Voice takes by text to speech; `--dry` lists, spends nothing. A take edited by hand since it was recorded stops the tool: `--keep` accepts it, `--only` records it again (paid) | `node tools/voz.mjs <ep> [--lang=en] [--dry] [--only=id,id] [--keep]` |
| `tools/tiempo.py` | Takes and pauses to the voice track and `time.json`. `"word_onset": true` in `plan.json` corrects the word times of very short takes, which the voice service returns late by the silence at their start | `python tools/tiempo.py <ep> <lang>` |
| `tools/shot.cjs` | Looks at single frames. A time is on the film's clock (with the breaths) and is taken to the film's frame it falls in; a bare shot id is that shot's first frame; each frame says `frame` and `world_frame`. With `--plates` asked, a frame that has no plate is an error | `node tools/shot.cjs <ep> "12.5,s05a+1.2,obj_b" [--lang=..] [--plates=0\|1] [--only=<shots>] [--theme=<name>]` |
| `tools/captura.cjs` | Captures a film frame by frame; stamps each frame plate or raster. Refuses (exit 1, one line) when plates are asked for and the plate manifest is missing, see below | `node tools/captura.cjs <ep> [--lang=en] [--from= --to=] [--force] [--notype] [--raster]` |
| `tools/recapture.cjs` | Finds frames that do not belong, captures them again, holds or fails the rest | `node tools/recapture.cjs <ep> [--lang=en]` |
| `tools/sonido.cjs`, `sonido.py` | The sound effects from the page's cues, with the theme's sound values | `node tools/sonido.cjs <ep> [--lang=en]` |
| `tools/encode.py` | Mixes the sound and encodes the film from its frames. The small copy for messaging (`_chat.mp4`) follows the film's length (6.25 MB a minute, at most 29 MiB) and is never larger than the film file; `--size-plan` prints both targets and writes nothing, not even a folder. The film is encoded in grey unless `plan.json` says `"colour": true`; when the frames have colour and the plan says nothing, it warns | `python tools/encode.py <ep> [lang] [--out=<folder>] [--size-plan]` |
| `tools/subs.py` | Subtitles from the clock; the finishing settings | `python tools/subs.py <ep> [lang] [--out=<folder>]` |
| `tools/musica.py` | A quiet music bed under a finished film | `python tools/musica.py <ep> [lang] --bed=<file>` |
| `tools/check.py` | Checks the finished file: frames, sound, words heard by Whisper | `python tools/check.py <ep> [lang] [--file=<film.mp4>]` |
| `tools/glitch.py` | Finds frames or sound that do not belong | `python tools/glitch.py frames <folder>`, `sound <film> <mix>` |
| `tools/deliver.py` | Delivers, verifies with an uncached read, keeps the manifest | `python tools/deliver.py deliver <ep> <lang>`, `verify <file> --sha256=<hex>`, `list` |
| `tools/lock.cjs` | One holder at a time for the capture and the trace | `node tools/lock.cjs status`, `release --name=capture --id=<id>` |
| `tools/worktree.cjs` | The private tree of a film's sources | `node tools/worktree.cjs make\|status <ep>`, `remove <folder>` |
| `cycles/export.cjs` | What the path tracer needs, from the film's own page. `--max=n` the first n frames of each shot; `--at=<film seconds, or fNNN a film frame>` the one frame the film's clock puts there (found through the page, so breaths are allowed for); `--last` the last frame of each shot. These three narrow the shot's files ("partial": true); use `--out` to keep the whole export | `node cycles/export.cjs <ep> [--lang=..] [--shots=a,b] [--max=n \| --at=T \| --last]` |
| `cycles/render.py` | The path trace, in Blender, from files alone | `blender -b --python-exit-code 1 -P cycles/render.py -- <cy> <plates> all --samples=64 --noise=0.02` |
| `cycles/manifest.py` | Tells the page which plates it may show. `--window=a,b` (film seconds): `--complete` then means complete inside the window | `python cycles/manifest.py <ep> [lang] [--complete] [--window=a,b]` |
| `cycles/clock.py` | The film's clock to the world's: which plate (world frame) is on screen at a film second, through the breaths of the voice, as the page maps them. `render.py --times=<film seconds>` and `manifest.py --window` use it; `--clock=<time.json or facts.json>` names the clock when it is not found beside the export | `python cycles/clock.py` is a module, not a command |
| `cycles/audit.py`, `rehome.py` | Audit plates against a clean trace; keep plates when frame numbers move | `python cycles/audit.py <ep> [lang]`, `python cycles/rehome.py <ep> [lang] [--dry]` |
| `cycles/exrcheck.py`, `exrcmp.py` | Decode every plate; measure plates against each other (no GPU) | `blender -b --factory-startup -P cycles/exrcheck.py -- <plates dir>` |
| `cycles/variant.py`, `passes.py` | A look in other colours without a new trace (new, by another part: read its header) | `python cycles/variant.py <plates with passes> <out> --theme=<theme>` |
| `farm/farm.py`, `farm/watch.py` | Rented GPUs: request, plan, start, tick, status, stop | see "The farm" |

### A stretch of the gate, and a capture that will not fall back to raster

`node tools/gate.cjs <ep> --window=a,b` (film seconds, 0 <= a < b) looks at that stretch of the film only.
- Its result is partial: it is written to `gate.partial.json` (the line's `file` names it) with `"windowed": [a, b]`, `"partial": true` and `"pass": false` whatever the checks said; `checks_pass` says whether the checks that ran passed. It never becomes the film's gate: `gate.json` is left alone, a film never gated whole has no gate result, freeze refuses a pilot that has only a partial one, and a whole run removes `gate.partial.json`.
- A check that samples the film moment by moment (its params have `from` and `to`: the probe-pass checks such as `count_covered`, `cues_resolved`, `shown_early`, `take_text`, and `labels_blank`, `inworld_legible`, `overtext`, `page_legible`) is run over the stretch, laid inside its own `from` and `to`, and reports findings inside the window only. `count_covered` reports only the references of takes that overlap the window and the markers of the script that those takes say. The result lists these checks in `windowed_checks`.
- A check that cannot be windowed (for example `no_dashes`, `clock`, `spoken_coverage`) still judges the whole film: its id is in `whole_film_checks`, so a failure there may lie outside the window. Read both lists before trusting a windowed pass.

`tools/captura.cjs` refuses to fall back to raster frames by itself. When the project traces plates (`pipeline.trace` is not `"none"`), the film has a path-traced export (`<work>/<ep>/<lang>/cy/shots`) and no shot has its `manifest.json` in the plates folder, the capture exits 1 with one line of JSON that names the first missing manifest and the command that writes it: `python cycles/manifest.py <ep> <lang> --project=<project.json> --complete [--window=a,b]`. A capture that is meant to be raster says `--raster` (`--plates=0` also counts); a film with no export, or a project with `trace: "none"`, is captured as before.

## project.json

Every key is optional; paths are relative to the file; `{ep} {lang} {work} {root}` are filled in.

| Key | Meaning | Default |
| --- | --- | --- |
| `name`, `main_lang` | The project's name; the language the driver, the gate, the fingerprint, the sheets, the briefs and `frames_ok` take when `--lang` is not given (the template says `es`) | `en` |
| `root`, `work`, `episodes`, `assets` | The project's folder; where everything is built; the films' sources; fonts, textures, HDRIs | the file's folder, `<root>/out`, `<root>/episodes`, `<root>/assets` |
| `plates`, `plates_store` | Where a film's path-traced frames are; a folder on another disk to keep them on | `{work}/{ep}/{lang}/plates` |
| `standard`, `pilot` | The standard (its lock sits beside it); the one episode that can be built before the freeze | `<root>/standard.json` |
| `theme` | A name in `themes/` or the path of the project's own theme file | `<root>/theme.json` if there, else `ania` |
| `audience` | One line on who watches the films: the first line of the narration the order review reads (`order` stage). Optional: without it the review is told none was stated | |
| `scripts` | `{"base": "<folder>", "<lang>": "v{nn}_{id}.md"}`: where each film's script is | |
| `voices` | `{"<lang>": {"id", "lang", "speed"}}`: the voice that reads each language | |
| `pipeline` | `sources` ("given": a finished film read where it is), `tree` (folders beside the episode its page imports), `trace` (local, farm, none), `tier`, `pr`, `workers`, `preview_step`, `args` (more arguments by stage) | local, final, 2, 3, 15 |
| `finish` | `deliver`, `name`, loudness and size (`lufs`, `true_peak`, `mb_per_min`, `chat_mib`, `chat_mb_per_min`), `subtitles`, `whisper_prompt`, `spelling`, `music` (`tools/subs.py` lists them) | `{work}/deliver/{lang}` |
| `patches`, `heygen_raw` | Patches the encode applies to a film; where untrimmed takes are kept | |
| `agents` | Overrides of `agents/policy.json` for this project | |
| `legacy` | `{"<path in the project>": "<path in the engine>"}`: sources written against the course series' layout run unchanged | |

## Writing a film

`import { boot } from '@engine/page/engine.js'`, `import { film } from '@engine/page/plan.js'`, shots with `shot(id, when, build)` from `@engine/page/devices.js`, then `boot(film({ id, world, plan }))`. Words are typed once, in the script's TEXTO; the plan names them by `[section, index]` and cues them on spoken phrases. The page refuses to build, naming the entry, for a phrase the voice does not say, a text nobody uses, a headline that is not spoken, a pin whose object is missing, hidden or covered, two entries in one line, a counter that is not the spoken number. The heads of `page/plan.js` and `page/devices.js` have every key; `templates/project/README.md` is the worked example. A text the film leaves out is declared once, in the plan (`unused: [[2, 5, 'why']]`).

## Themes

One JSON file holds a look. In `project.json`: `"theme": "taller"`, or a path to your own file, which gives only what it changes and may say `"extends": "taller"`. Three tiers: the page (palette, type, grade, furniture: free, nothing is traced again; an episode may override them in `<episodes>/<ep>/theme.json`), the trace (material tints, light colours: only the frames they touch get new hashes) and the sound (`tools/sonido.py` reads it). An unknown key, a colour not written `#rrggbb`, or an accent under the theme's own contrast rule stops every tool at once. In a film's code never type a colour: `import { THEME, accentLinear } from '@engine/page/theme.js'`. A changed theme makes a gate result stale, shows every shot to the reviewer again and draws every frame again. New projects get grain that is the same on every draw of a frame, so any range can be captured again alone; projects with `legacy` keep the grain they were approved with.

## Daylight

A second look for films set outdoors. It is off unless a film asks for it, and a film that does not use it keeps every frame it had. To see it:

```
node tools/new.cjs <folder> --name="My course" --theme=daylight
copy templates/daylight/episode.js over <folder>/episodes/e01_demo/episode.js
node tools/shot.cjs e01_demo "2.5,6.5" --project=<folder> --plates=0
```

In a film's world: `import { daylight, water, ridge } from '@engine/world/outdoor.js'`, then `daylight(W)`, `water(W, { size, y })`, `ridge(W, { at, length, height })`, and `box(..., 'stone', ...)` with the new material names. The head of `world/outdoor.js` has every option.

- **Mood.** `sunset` or `morning`: in the project's theme (`"extends": "daylight", "sky": { "mood": "morning" }`), or for one film `daylight(W, { mood: 'morning' })`. Any value of a mood can be given instead (the sun's direction, strength and colour, the horizon, the zenith, the air).
- **Rooms and open air in one film.** `daylight(W, { always: false })`, then `W.show('sky')` in the shots outdoors. Shots without the sky are lit by the set's own lights, as always.
- **What moves which frame.** The mood and the outdoor materials are in the hash of the frames that show them and in no other. The theme's page tier (tone, colour, accent) moves none.
- **Colour.** A film whose theme has a `sky` is encoded in colour unless its `plan.json` says `"colour": false`. Every other film still needs `"colour": true`.
- **Optional theme keys**, which the default does not hold: `grade.tone` (`aces`, the default, or `agx`, which keeps a bright sky from burning out), `sky.mood`, `furniture.plate.scrim` (how strong the shade behind a title is), and tints for the new materials. With `agx`, `grade.saturation` may go up to 1.5.
- **Limits.** The sky is a clean gradient: no clouds. Nothing grows: no trees or grass. Colours cannot be changed later without a new trace (`--passes` is refused with a sky). The page's preview shows light, colour and framing, but the surfaces of stone, metal and water are only right in a traced frame. Water moves in every frame, so a still shot over water is traced whole, except in a hold.
- **Measured once.** The template's film, 291 frames at 64 samples on an RTX 2080 Ti: 4 to 13 seconds a frame. The trace stopped twice with Blender's illegal address fault (see `CLAUDE.md`, "If something breaks"); restarted, it kept what it had, and all 291 frames were then checked and good. The cause is not known. Never traced on a rented GPU.

## The farm

When the driver stops with `needs: farm` it has written `<work>/<ep>/<lang>/trace.request.json`. The same ask keeps its `request` id from call to call; once every plate has come the file is marked `answered_at`, and asking again (plates lost or taken away, the stage reset) writes a NEW id with `replaces: <the old id>`, since the farm has already served the old one:

```
python farm/farm.py request --from=<that file> --ceiling=40 --providers=runpod,vast --project=<project>
python farm/farm.py plan <id>          what it would rent and cost; spends nothing
python farm/farm.py start <id>
node tools/job.cjs start --name=farm --project=<project> -- python farm/watch.py <id> --every=30 --project=<project>
node tools/job.cjs wait <job>          then: node tools/pipeline.cjs next <ep>
python farm/farm.py stop <id>          deletes every machine of the request, always
```

The ceiling (US dollars) and the providers are required: only a person decides where money goes. Every frame that comes back is checked and stamped with its quality (`.q`); the farm traces again any frame stamped with other settings, and the driver refuses a second tier in one film. First try: `--providers=fake` rents a folder on your own PC and costs nothing. `farm/README.md` has the money rules, the dead-man switch and what only a real provider can prove.

## Proofs

Each part is proved before it counts. All of them read the course series where it is (`proof/ania.project.json`) and write only in `proof/work`. Run one at a time; the long ones as a job. Results as run on 26 and 27 December 2026 on the PC the engine was built on (Windows 11, RTX 2080 Ti, Blender 5.2.4):

| Proof | What it shows | Result |
| --- | --- | --- |
| `node proof/sample.cjs` | A NEW project from the template (theme taller) through the driver alone: script to delivered film, every frame path traced on this GPU, review brief, standard frozen, second run builds nothing; then the same film's trace through the fake farm, stamped, and two tiers refused | Pass, 38 cases, about 10 minutes, run on 27 Dec in a fresh copy of this repository. Film of 9.7 s, 291 frames, all over path-traced plates (tier A, 16 samples: see "Not proved"); the walk printed 5,944 characters in 22 calls; no model call |
| `node proof/daylight.cjs` | The daylight look, from this repository alone: its theme keys are checked, another mood moves every frame outdoors and none indoors, a hold stills the water, the day lights only the shots that show the sky, `--passes` is refused | Pass, 20 checks, 27 December, about a minute |
| `node proof/plates.cjs --reuse --skip-series` | The export gives every frame hash of two course episodes as the series has them; `render.py` is the series' text above the hashed line; manifest and rehome agree with the series' tools; since 26 Dec also the film's clock (`cycles/clock.py`), `manifest.py --window` and `audit.py`'s reading of stamps | Pass (84 checks on 27 Dec): 10,158 and 16,008 frame hashes equal the series'. Its GPU step (three frames traced against the series' plates) was not run: `--gpu` |
| `node proof/finish.cjs --skip-capture` | Sound, mix, encode, subtitles and check reproduce the series' finished files | Pass, 32 of 33 steps on 27 Dec (the other is a note): `sfx.json` and `sfx.wav` byte for byte, the mix, the subtitles; the engine's encode VMAF 96.2 against the captured frames |
| `node proof/voice.cjs --no-spend` | The voice tool's cache keys and trimming equal the series' takes; nothing is recorded | Pass: 275 cache keys equal the series'; 92 of 92 files trimmed from the untrimmed takes equal its takes; the one real take was skipped |
| `node proof/theme.cjs` | The default theme draws series films as before the themes, pixel for pixel; a second theme changes only what it says | Pass, 40 checks on 27 Dec (cases 1, 2, 4, 5): of 120 frames 118 byte for byte, 2 inside the old engine's own spread, 0 not equal. Case 3 (the trace) not run on this day |
| `node proof/plan.cjs` | The text plan, the devices, the three plan checks and the template; each rule broken on a copy | Pass, 118 cases |
| `node proof/driver.cjs` | The driver's walk on a course episode and every guard; `--only=template` for a new project the whole way without plates | Pass, 366 cases on 27 Dec; the walk printed 5,204 characters. `--only=template` not run on this day (the sample proof covers the template, with plates) |
| `node proof/farm.cjs` | The farm with the fake provider: money rules, dead-man switch, verification, one real Blender range | Pass, 38 cases on 27 Dec, one real Blender range of 4 frames |
| `proof/rules/*_test.cjs`, `tokens_test.py` | The six rules' tools: jobs, briefs, gate, checks, sheets, the chain, the meter (`doctor_test.cjs` is the setup check's own); `encode_test.cjs`: the size of the copy for messaging, planned for every film of the course and encoded for two films of three seconds | Pass: brief 179, chain 113, checks 342, encode 40 (26 Dec: the AAC coder measured), gate 223, sheet 156 (run after the checks, the gate's three outcomes, the main language and the copy's size changed, and again after the second look at them); job 215 and tokens 20 of 20 as before, not run again |
| `python proof/clock.py` | `guion.py` and `tiempo.py` rebuild the series' scripts and clocks | 58 of 58 scripts, 57 of 58 clocks (27 Dec; one course episode had its clock changed by hand after it was built, so the script exits 1) |

`proof/pages.cjs` is retired: since the themes the engine's page and the series' page are no longer the same text, by design; `proof/theme.cjs` compares their frames instead.

The integrator looked at the sample film's contact sheet and at three frames of the delivered file: the picture is whole, the type is readable, the pin stands on the motor, and the theme's accent is the bar beside the headline.

## Known limits

- Comments that name `lab/` point to measurements kept with the maintainers, not in this repository.
- Draws are identical to the bit only with multisampling 0 (`"render": { "multisampling": 0 }` in `project.json`; the default keeps antialiasing on, 4 samples at pixel ratio 2). Otherwise two draws of one frame agree within the driver noise bound: at most 4 pixels by at most 2 levels, measured on PNG. `node proof/pure.cjs --strict` counts such a draw apart (`driver_noise`) and fails on anything larger.
- Linux and macOS are written but untested.
- No real farm provider has been tested: only the fake provider ran.

## Not proved, and known gaps

- Linux and macOS: every branch is written and none was run (programs and browser flags in `lib.cjs` and `doctor.cjs`, `pgrep` in the proofs, file locks, process groups and ssh paths in the farm).
- The farm against Runpod and Vast themselves: only the fake provider and a stand-in command line ran. Nothing was rented.
- A voice recorded through the driver: the template ships its take, and the proofs record nothing.
- The sample was traced at preview tier A (16 samples), not at the course's final tier: the film is 291 frames, over the 250 the proof allows itself on a shared GPU. `node proof/sample.cjs --tier=final` does it.
- The proofs need the course series beside the engine and reference frames made on this PC and this browser. On another PC `proof/theme.cjs` must first make its references (`--before`), and `proof/sample.cjs` is the one proof that needs nothing but the engine.
- The page's wall, floor and concrete are drawn by the page without the detail the path tracer gives them, so a review sheet made before the trace does not show the wall as the film will.
- Language is still decided by code in three places: a film in `es` gets the caption bands and the footer band, `en` is the language cue phrases are written in, any other language gets the English behaviour (`page/type.js`, `furniture.js`, `engine.js`). `type.js at()` still falls back in silence in languages other than English; `devices.js cue()` is the strict one.
- Not themed: text shadow and plate strengths in `page.html`, engraving colours and the font of words drawn into textures, the zones of the text plan. (The checks are themed since 26 Dec: the footer band's brightness and the type floors come from the film's theme. No check ever held the accent's colour: `accent_hits` reads the class a headline's accented words carry, and `no_typed_look` names the theme's accent when a film types it.)
- `--lang` still defaults to `en`, whatever the project's `main_lang`, in `cycles/audit.py`, `cycles/manifest.py`, `cycles/rehome.py` and `worktree.cjs`; the script, clock, voice and finishing tools (`guion.py`, `tiempo.py`, `voz.mjs`, `encode.py`, `subs.py`, `musica.py`, `check.py`) take the project's `main_lang` since 26 Dec; the driver always names the language when it calls them. `new.cjs` without `--lang` takes the template's own `main_lang`.
- A film's declared holds (a shot that returns `hold`) reach `frames_ok` through the gate, which opens the page and keeps what it said in `<work>/<ep>/<lang>/facts.json`. `tools/check.py` reads them from there since 26 December (second integration): a still inside a declared hold, to 0.35 s either side, is not a problem; without a facts.json (the gate not yet run) none is excused. A hold that starts or ends inside a slowed breath (`pause_flow`) is placed as the page's own clock places it; one that ends on the very frame a breath holds runs to the end of that breath.
- Some frames of one course episode (1.5, frames 6636 and 7094) are not drawn twice the same by the browser; captures of series films vary by a few pixels by one level between runs. `captura.cjs` does not read the canvas back before a screenshot.
- The template's fonts are copies of the course's (Satoshi, Work Sans, Roboto Mono): check Satoshi's licence before handing the template to another organisation, or name other fonts in the theme.
- A theme may set its own contrast floor below 7 to 1; the engine holds no floor of its own. That is the owner's decision.
- `count_covered` counts a noun the voice says with its number. In a section whose takes open with a bare number ("Uno: ..."), name the noun in the standard: `"lead_numbers": { "s15": "paso" }`.
- `no_typed_look` reads hex colours, `rgb()` and `hsl()`, and what is given to three.js (numbers or a name). A colour named in CSS (`style.color = 'red'`) is not seen, and a number sign before figures that could be a hex (`"Sala #204"`) reads as a colour until `params.except` excuses it.
- The driver (`tools/pipeline.cjs`) reads a gate that could not run a check as "the gate failed": it does not yet tell the tool error (`gate.json` `errors`) from a failed film, as `brief.cjs` does.
- `.gitignore` leaves out what is built or belongs to one computer: `node_modules/`, `machine.json`, `doctor.json`, `proof/work/`, any `out/` folder, Python's compiled files and half written temporary files.

## Rules

- No em dashes or en dashes in any text.
- A build writes in the project's `work` folder, never in the engine.
- A finished film is read, never changed, unless its owner asks.
- A part is not done until its proof passes; say what is unproved.
- The six token rules: `RULES.md`.
