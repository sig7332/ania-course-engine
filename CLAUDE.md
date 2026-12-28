# ANIA Course Engine: instructions for Claude

This repository turns a written script into a finished, narrated course film: voice, animation, path-traced pictures, sound, subtitles and checks. You are helping a builder make films with it. Answer in the language the builder writes in.

Read this file whole. Read the others when the work reaches them:

| When | Read |
| --- | --- |
| Before planning or writing any film | `docs/BEST_PRACTICES.md` |
| Using a command, `project.json`, a theme | `README.md` |
| Writing the script, the shots or the page's text | `templates/project/README.md`, then the heads of `page/plan.js` and `page/devices.js` |
| Starting an agent, a review or a long job | `RULES.md` |
| A film set outdoors, or in full colour | "Daylight" in `README.md`, then the head of `world/outdoor.js` |
| Before anything that touches rented GPUs | `farm/README.md` |

## The one that matters most: nail the script first

The first film made with this engine passed every automatic check, was drawn whole, and was thrown away: its owner could not follow it. Every fault was already in the text before a word was recorded. So the order is fixed, and you do not skip ahead even when asked to "just start":

1. **Purpose.** One sentence: what the viewer can DO after the film. Ask the builder if it is not clear. Write the audience in `project.json` (`audience`).
2. **Outline.** One question per section, in the order a newcomer needs. One example carried from start to end.
3. **Narration alone.** No pictures yet. Say what something is before using it.
4. **A cold reader.** The driver's `order` stage gives the narration to a model that knows nothing of the film. Fix what blocks and give the new version to a NEW reader, until the answer is `pass`.
5. **The person who asked for the film approves the narration.** Show them the words and wait for a clear yes. A model's `pass` is never that yes.
6. **Only then** on-screen text and picture notes, and after them the voice (`--voice=go`), which spends credits.

A changed line costs a minute at step 3 and a re-recorded, re-timed and partly redrawn film at the end.

## Ask the builder before

- recording or re-recording voice (it spends credits; `node tools/voz.mjs <ep> --dry` lists what would be recorded and spends nothing; if it says a take was edited by hand, ask the person before `--keep` or `--only`);
- renting a GPU: they name the provider and the ceiling in dollars, you never choose either;
- the full trace of a film: show the review sheets or a draft first and get a yes on the look;
- freezing or reopening the standard;
- publishing, uploading or sending anything outside this computer.

Never print, read out, store or commit a key, a password or a key file. `machine.json` stays out of git.

## First time on this computer

Run in the engine's folder:

```
npm install
node tools/doctor.cjs --write
node tools/fonts.cjs
```

The doctor finds Python, FFmpeg, Blender and Chrome, writes `machine.json` and says what is missing. Fix what it names before anything else, and ask before installing a program. `fonts.cjs` fetches Satoshi, the headline font, from Fontshare into the template. It is free to use in films, but its licence forbids passing the files on, so it is not in this repository: never commit it, and never send it to anyone. Each builder runs the command once. Python needs NumPy, Pillow and faster-whisper. On Windows a bare `python` is often the Store's stub. Recording needs HyperFrames' text to speech script and the builder's own login. Tell the builder what the doctor could not find; do not work around it.

This PC does not need a strong GPU: plates can be traced on rented ones. Only Windows has been run. On Linux and macOS expect small faults and report them.

Then prove the installation on the template, which records nothing:

```
node tools/new.cjs <folder outside the engine> --name="Prueba" --lang=es
node tools/pipeline.cjs next e01_demo --project=<folder>
```

## Making a film

Keep projects outside this folder. Run every command from the engine's folder with `--project=<project folder>`.

```
node tools/new.cjs <folder> --name="My course" --lang=es [--pilot=e01_intro] [--voice=<id>] [--theme=ania]
node tools/pipeline.cjs next <ep> --project=<folder>
```

`next` does everything it can, stops, and prints one line of JSON. Do what the line says, then call `next` again:

| Exit | Line | What you do |
| --- | --- | --- |
| 0 | `done` | The film is delivered |
| 0 | `needs` | A person or a reviewer must act: voice, a review, the farm. Follow `needs` |
| 3 | `waiting` | A long job runs. `node tools/job.cjs wait <job>` once, or end your turn. Never poll in a loop |
| 2 | `refused` | A rule said no. Obey it; do not look for a way round |
| 1 | `failed` or `error` | Read the log it names, fix the cause, then `--retry` |

Reviews: run the command in `needs.brief`, give the brief to a NEW agent on the model it names, save its answer to a file, then `node tools/pipeline.cjs approve <ep> --by=<who> --report=<file>` (add `--stage=order` for the script). Never write the reviewer's answer yourself and never edit a `changes` into a `pass`.

Going back: `node tools/pipeline.cjs reset <ep> --from=<stage>`. `status <ep>` shows where a film stands.

## Rules while you work

- **The script is the only place a word is typed.** Change the script file, never `script.json`, `time.json` or text inside a shot.
- **After the voice is recorded, a changed VOZ line means a new recording.** Try to solve the problem in the picture or the on-screen text first, which are free.
- **A colour is never typed in a film's code.** It comes from the theme.
- **Cue pictures on spoken words**, never on guessed seconds.
- **Do not change the engine while a film is being drawn**, and do not change the engine to make one film pass. If the engine is wrong, report it to its owner with the smallest case that shows it.
- **Do not loosen a check** in `standard.json` to get past it without the builder's yes.
- **One pilot first.** Finish one film end to end, get the builder's verdict, freeze the standard, and only then make the rest.
- **Look before you say it is done.** Report what ran, what failed and what nobody has checked.

## Spending few tokens

`RULES.md` has the six rules and the tools that enforce them. In short: no agent waits on a job; one small job per agent; scripts check before a model looks; a reviewer sees only small sheets of what changed; the cheapest model that can do the job; one pilot before the series.

## If something breaks

- A stopped trace or capture keeps its finished frames. Call `next` again (`--retry` if it failed).
- A killed job may leave a lock: `node tools/lock.cjs status`. Release it by its id only after checking that its process is gone.
- `Blender quit` with a CUDA illegal address: restart it. After several, check every frame before encoding.
- White or black frames: too many workers for the graphics card. Use fewer.
- "fonts that did not load: Satoshi": `node tools/fonts.cjs --project=<project folder>`.
- A film that came out grey: `"colour": true` is missing from its `plan.json`.
- A rented machine and any doubt at all: `python farm/farm.py stop <id>`, then have the builder look at the provider's own page.
