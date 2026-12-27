# Template project

The smallest whole film the engine builds: one episode, one spoken line («Esta es una prueba del motor.»), a test bench with three props, two shots, and a text plan. Copy this folder anywhere, rename it, and start from it. It is also the engine's own end to end sample (`node proof/plan.cjs` in the engine builds it, gates it and breaks each rule on a copy).

## What is where

| Path | What |
| --- | --- |
| `project.json` | The project: its pilot episode, where the scripts are, the voice of each language |
| `standard.json` | What blocks approval, and the automatic checks with their thresholds (the generic ones and the three plan checks) |
| `scripts/v01_demo.md` | The script. The ONLY place a word is typed: what the voice says (VOZ) and what the screen shows (TEXTO) |
| `episodes/e01_demo/plan.json` | The pauses the picture needs from the voice: head, tail, gaps |
| `episodes/e01_demo/episode.js` | The world (bench, motor, weight, lamp) and the two shots |
| `episodes/e01_demo/text.js` | The text plan: every text of the page as data (kind, which text of the script, its cue, how long it stays, its object) |
| `episodes/e01_demo/es/` | Made by the tools from the script: `script.json`, the recorded take (`takes/`, `takes.json`), the clock (`time.json`). `cues.json` is empty: the page asks for it in every language but English |
| `assets/fonts/` | The fonts the default theme names |
| `assets/tex/` | The scanned concrete (Poly Haven, CC0) that the library materials `wall`, `floor` and `concrete` are made of on the page and in the path tracer. Without these five files the room's wall cannot be traced. A material of your own that uses a scan needs its files here too |

## Commands

Run from the engine's folder, with `--project=<this folder>`. The film's language is `es`.

```
python tools/guion.py e01_demo es --project=<this folder>         the script to es/script.json
node tools/voz.mjs e01_demo --lang=es --project=<this folder>     the takes (the one take is here: nothing is recorded)
python tools/tiempo.py e01_demo es --project=<this folder>        the takes on the clock: es/time.json
node tools/shot.cjs e01_demo "1.5,s02a+1,8" --lang=es --plates=0 --project=<this folder>     look at frames
node tools/gate.cjs e01_demo --lang=es --project=<this folder>    the automatic checks
```

## Writing the page's text

Nothing is typed twice. A text is written in the script's TEXTO and the plan names it by `[section, index]`:

```js
{ id: 'tested', kind: 'key', text: [2, 0], cue: { take: 's02a', say: 'una' }, until: 'shot' },
{ id: 'motor', kind: 'pin', text: [2, 1], object: 'motor', cue: { take: 's02a', say: 'motor' }, until: 'shot' },
```

The engine's `page/plan.js` explains every key. The page does not build when a cue phrase is not spoken in its take, when a text of the script is used by no entry, when a headline is not what the voice says, when a pin's object is missing, hidden, off screen or behind something at its cue, when two entries want the same line of a zone, when a counter's number is not the spoken one, or when the plan holds a slip (a key nobody knows, a line its zone does not have, a time that is not a number). The message names the entry.

Three things to know:

- A film in two languages gives a cue phrase for each where they differ: `say: { es: 'una', en: 'a' }`. The page of a language whose phrase is missing or not spoken does not build.
- A text of the script the film does not show is declared with its reason: `unused: [[2, 5, 'kept for the next cut']]`. List it in `standard.json` as well (`checks.text_used.params.except: ["2:5"]`), or the check `text_used` fails on it.
- `shot.cjs --only=<shot ids>` builds those shots alone, for a quick look. Every text of the plan is still made; a pin or a ring that belongs to a shot left out is left out too.

- The film is the object `film({ ... })` returns, and `boot()` runs. Its keys: `id` (the episode's folder name), `world`, `plan`, `read` (the reading pass), `accent`, and `sfx` (the sound cues: `api => [[seconds, 'tick', { gain }], ...]`; the demo has one; the instruments are those of `tools/sonido.py`).
- Sound: `node tools/sonido.cjs e01_demo --lang=es --project=<this folder>` writes `sfx.json` and `sfx.wav` from `sfx`.

In the world's code, `shot()`, `camera()`, `cue()`, `lamp()` and the others come from the engine's `page/devices.js`.

## Writing the script

The automatic checks cannot tell whether a viewer understands. The first film made with this engine proved it: its script passed
every check of facts, words and length, the film was traced and captured whole, and the owner could not follow it. It told how
the engine came to be instead of how to use it, used things four sections before it explained them, and gave its six rules in
the order 3, 4, 1, 2, 5, 6. All of that was in the text before a word was recorded. So, in this order:

1. Write one sentence first: what the viewer can DO after the film. A section that does not serve it goes.
2. Choose one example and carry it through the whole film.
3. In a film that teaches, each section says what goes in, what you do, what comes out and the mistake to avoid. The history of
   the thing gets a sentence, not a section.
4. Write the narration alone. Give it to a reader who knows nothing of the film (the driver's `order` stage; task in
   `agents/tasks/review_order.md`). Rewrite, and give the new version to a NEW reader, until nothing blocks.
5. Show the narration to the person who asked for the film. Their verdict on the words costs a minute; on the finished cut it
   costs the film.
6. Only then write pictures, on-screen text and sound, and record.

## Starting a new film from it

1. Copy the folder. Rename the episode folder and the script (`e02_name`, `scripts/v02_name.md`), and name the pilot in `project.json`.
2. Write the script. Give `project.json` the voice of your language, then run `guion.py`, `voz.mjs` (this records, and costs) and `tiempo.py`.
3. Build the world and the shots in `episode.js`, the page's text in `text.js`. Look with `shot.cjs`; run `gate.cjs` until it passes.
4. Freeze the standard on the pilot (`tools/standard.cjs freeze`) before building more episodes.
