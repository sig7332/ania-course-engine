# farm: rented GPUs for the path trace, from your own PC

Path-traced plates (Blender Cycles, `cycles/render.py`) are the slow part of a film. The farm rents GPUs from a cloud provider, feeds them
frame ranges of an exported job, brings the frames home, checks every one and puts the good ones in the film's plates folder. It is the
engine's port of the farm of the course series the engine comes from (which delivered 1,291,022 verified frames in 14 days).
Every guard of that farm is kept; what changed is where things come from (the project, the machine, the request) and that nothing needs a
loop that must stay alive on one particular PC.

Windows, Linux or macOS on the controller; the rented machines run Linux. Nothing here knows a drive letter or an absolute path: programs come
from `machine.json`, folders from the project (`work`), money from the request.

## The five commands

```
python farm/farm.py request --ep=<film> --lang=en --ceiling=40 --providers=runpod,vast [--tier=final] [--shots=a,b] [--frames=shot:0:99] [--passes=on] [--id=<name>]   writes a request file
python farm/farm.py request --from=<work>/<ep>/<lang>/trace.request.json --ceiling=40 --providers=runpod    the same, from the driver's own request (below)
python farm/farm.py plan   <request.json | id>     what it would rent, the expected time and cost. Spends nothing, writes nothing
python farm/farm.py start  <request.json | id>     books, the hard ceiling, the first rentals
python farm/farm.py tick   <request id>            ONE pass: feed, collect, verify, install, delete what is done or stalled, update the books
python farm/farm.py status <request id>            reads the books and the plates, talks to nobody
python farm/farm.py stop   <request id>            deletes every machine this request rented, and says what it deleted and what it could not
python farm/watch.py <request id> [--every=30]     a small scheduler loop for people without one
```

`plan` and `start` take a request file or the id the `request` command printed; `tick`, `status` and `stop` take the id of a started request or its file.
The options that make a request (`--ep`, `--ceiling`, ...) belong to `request` only: given to another command they are an error, not ignored.
`watch.py` prints a line only when something changed and `@progress {"done", "total"}` for `tools/job.cjs`; it exits 0 when the request is finished, 2 when a tick
is refused or the request ended as blocked (below, "A request that cannot rent"), 3 when `--max-ticks` ran out with the request still running, 1 after six failed
ticks in a row (it then runs `stop`).

All take `--project=<project.json or folder>` (or `FILM_PROJECT`). Each prints ONE line of JSON on stdout; detail goes to files, human text to
stderr. Exit codes (RULES.md): 0 ok, 1 failed, 2 refused by a rule, 3 another tick of the same request is running.
Start long runs with `tools/job.cjs`; never loop on `status` from a model: `watch.py` is the loop, and it is a script.

`tick` is one short process: it reads `state.json`, talks to the provider and the machines, writes `state.json`, and ends. Run it every 30 seconds from
cron, Task Scheduler, a CI job, `watch.py` or by hand; two at once are refused (exit 3). All state is files under
`<work>/farm/<request id>/`, so a different PC can pick the request up: copy that folder (and have the same export and plates folder) and tick it
there. A tick never needs the previous one to have run on the same PC.

## The request

```json
{ "ep": "e13_3.2", "lang": "en",
  "ceiling": 40,
  "providers": ["runpod", "vast"],
  "quality": { "tier": "final" }, "passes": false,
  "shots": ["g_seventh"], "frames": { "g_seventh": [0, 99] },
  "max_machines": 8, "chunk": 120 }
```

| Key | Meaning |
| --- | --- |
| `ceiling` | **Required**, US dollars: the most the request may ever cost. No default. Checked before every rent and every tick (see Money) |
| `providers` | **Required**: `runpod`, `vast`, `fake`. The farm does not choose where money goes |
| `quality` | `{tier, samples, noise, scale}`. The tier is a name or an alias of `cycles/tiers.json`, the one table the driver reads too; the farm holds no tier of its own. Left out: the table's default (`final`, 64 samples, 0.02, 100 %). Today: `final`, `hero` 256, `between` 128, `hero96` 96 / 0.015 (what the farm called hero; alias `farm_hero`), `standard` 48, `draft` 32 / 0.03, `A` 16 / 0.0001, `B` 16 / 0.0001 / 50 %, `preview` 16 / 0.05 / 50 % (`python cycles/tiers.py` prints the table). A number in the object replaces the tier's, and the name then becomes the table's name for the three numbers, or `custom`: a name always means its own numbers. `custom` with all three numbers is valid; a name the table lacks, or a number out of its range, is refused |
| `passes` | `true`: trace with the passes a variant needs (`cycles/render.py --passes`): every frame comes home with `f_<k>.passes.exr` and the shot's `passes.json`, verified like the plate, and a frame counts as in place only with both. Default `false` |
| `shots`, `frames` | Which shots (default all) and, per shot, an inclusive frame range |
| `max_machines` 8, `chunk` 120, `test_frames` 50 | How many machines at most; frames a machine takes at a time; the first range of a GPU type that is not measured yet |
| `silent` 600, `idle` 600 | The dead-man switch on each machine: seconds without a word from the controller, seconds without a task |
| `stall` 420, `grace` 100 | Controller side: seconds a task may make no frame; seconds a machine may wait for work |
| `max_per_1000` | Optional absolute cap, dollars per 1,000 frames. Default: three times the best estimate at `start` |
| `tiers` | Runpod tiers allowed: `["secure","community"]` (secure is tried first) |
| `blender`, `blender_sha256`, `blender_archive` | The exact Blender version the machines run (default: this PC's, `blender --version`); its Linux archive's checksum (default: read once from blender.org, cached in `<work>/farm/blender/`); a local copy of the archive for hosts that cannot download |
| `allow_black` | Shots whose frames may be black (a fade). A shot's own json may say `"black_ok": true` |
| `accept_unstamped` | Count frames that have no quality stamp, or one that does not hold three numbers, as in place: plates older than stamps (a local `render.py` stamps its frames since the table). Off by default; never for a request with passes |
| `dest` | Where frames go, relative to `work`. Default: `cycles/tiers.py dir_of()`, the folder the driver counts in: the film's plates folder; for any size under 100 % `<plates>/_tier_<tier>` |
| `no_rent_passes` 120 | Passes in a row in which nothing could be rented under the request's own rules, after which it ends as `blocked` (below) |
| `min_free_gb` 5, `measure_min` 40, `boot_wait` 900, `rent_per_tick` 2, `max_secs` | Free disk (where the plates go and where the books are) below which no new range is claimed and no machine is rented by a tick, until there is room (not counted towards `no_rent_passes`); frames before a GPU type counts as measured; seconds a machine may take to boot; rentals per tick; slowest acceptable seconds a frame |
| `fake` | Options of the fake provider (below) |

A key the farm does not know is refused, not ignored, and so is a value of the wrong kind, by name: a number that must be 1 or more (`chunk`, `max_machines`, the
waits), a price cap that is not above 0, a film or language that is a path, a shot list that is not a list. `frames` may only name shots the request traces: a
range for a shot that is not traced (a typing mistake in its name) used to be ignored, and the whole of every other shot traced instead. Naming `frames` without
`shots` traces every shot of the film, the named ones only in their range; `plan` shows the count. An export with no shots is refused: it must not count as done.

**From the driver.** When `tools/pipeline.cjs` runs with `"trace": "farm"` it writes `<work>/<ep>/<lang>/trace.request.json` and stops with `needs: farm`. That file
is not a farm request (it names no ceiling and no providers: only a person decides where money goes). `farm.py request --from=<that file> --ceiling=... --providers=...`
takes the film, the language, the tier by its name with its samples, noise and size, and `"passes": true` from it, so the farm traces exactly what the driver recorded,
under the same name: both read `cycles/tiers.json`. The driver's `export` field is not taken: it is the driver's own 16-character hash of the set and the shots' json,
not `cycles/request.py digest()`, which the farm computes itself at `start`; the two are never compared. Frames at a size under 100 % go to
`<plates>/_tier_<tier>/<shot>/` (`dir_of()`), where the driver's own reduced traces go (`render.py --plain-folders`) and where it counts them.

**A request started before the digest changed.** `digest()` now covers the shots' slots (`.bin`), the textures and the materials' pictures, and remembers the hashes of
big files in `<cy>/digest.cache.json`. A request started under the older digest is refused at its next tick as a changed export (its machines are deleted): make a new
request. The pack names its files, so `digest.cache.json` never travels.

## What the farm does

| Step | How |
| --- | --- |
| Plan | Reads the export (`<work>/<ep>/<lang>/cy`), counts the frames in place at this quality, lists offers with dollars per 1,000 frames from measured or estimated seconds a frame |
| Pack | `cy/` (only the wanted shots) and `cycles/render.py` as `tar.xz` in the request's `pack/`; the key includes the quality, so a machine never reuses a frame traced at other settings |
| Rent | The offer with the lowest dollars a frame that fits the cap and the headroom; one machine of a GPU type until that type has been measured |
| Set up | `pod/` files sent, **the watchdog started and proved running before anything else**, then `pod/setup.py`: Blender at the request's version, GPU and driver check |
| Work | `agent.py start` runs `pod/task.py` in Blender (`--python-exit-code 1`: a script that fails ends Blender with an error, not with exit 0): `render.py` unchanged, with `--tier=<the request's tier>` and, when asked, `--passes`; then every frame measured. The next range is started before the last one travels home. The books hold a range as an intent before the machine is told (below) |
| Verify | per frame, below. The frames come as one tar stream over ssh, each with the stamp `render.py` wrote beside it and, with passes, its passes file and the shot's `passes.json` |
| Install | the passes file (with passes), the picture, then `<frame>.q` (the quality stamp), with passes the frame's line in `<shot>/passes.json`, then **`<frame>.h` last**: a crash before it leaves a frame that is traced again. A frame replaced without passes loses the passes file of the picture it replaces |
| Manifests | when a request ends with its frames in the film's plates folder, the farm runs `cycles/manifest.py` itself (below) |
| Delete | when nothing is left, when a machine has had no work for `grace` seconds, when it stalls, when it is slow or, once its kind is measured, dearer a frame than the request allows |

### Verification (every frame, `verdict()` in `farm.py`)

In the transfer; the sha256 here equals the sha256 the machine measured; rendered from the shot's hash; traced at the request's samples,
noise and size (the task reports what it used, and the stamp `render.py` wrote beside the frame must say the same); an OpenEXR of the expected size (`1920 x scale %`); **whole**: every scanline block the
header promises is inside the file (a cut-short file that kept its checksum fails here, without a decoder); at least 5,000 bytes; no
non-finite pixel; not black unless the request or the shot says so; not white; no jump against both neighbours. A frame that is black, white or
jumping and is measured the same on a second trace is accepted (it is really like that). Refusals are counted by reason in the books and in
every tick line, written to `suspects.tsv`, and the frame is traced again; after three refusals it is left to the local renderer
(`done_with_left`). A transfer counts too: each fetch tries the transfer three times, and a frame that is still missing then has one refusal
(a frame whose transfer never works used to be traced and fetched for ever).

With **passes** the frame's passes file is checked like the plate: in the transfer, its sha256 here equal to the one the machine measured, an OpenEXR
(single-part or the multi-part file `render.py` writes: every part of the frame's size, every chunk its offset tables promise inside the file), at least
5,000 bytes, and the machine's `passes.json` holds the frame under the shot's hash. `<shot>/passes.json` in the plates folder is the machine's record
(what the passes were traced with: set, lights, families) with the verified frames' lines laid over the lines already there; `render.py`'s own rule
holds: lines of another set, other lights or other tints are dropped.

A frame is **in place** when its `.h` equals the shot's hash **and** its `.q` holds the request's samples, noise threshold and size (`cycles/tiers.py same()`:
the three numbers; the tier's name does not count). For a request with passes it also needs its passes file and its line in `passes.json`.
The farm's stamp is the one `render.py` wrote on the machine (tier, samples, noise, scale, device, Blender, time: the keys of a local trace's stamp) with the request's own
quality, completed with what only the controller knows: the GPU that was rented (`gpu`), what the machine itself reported (`machine`: name, driver, memory),
`provider`, `request`, `at` (installed; `traced_at` is the machine's time), and `passes: true` when traced with them. So frames of either origin count for the other:

- a frame a local `render.py` traced and stamped at the same three numbers is in place, and is not traced again;
- a frame the farm installed is read by the driver, `cycles/manifest.py` and `cycles/tiers.cjs` like a local one;
- a variant's frame (`cycles/variant.py`, tier `variant`, the numbers of the plates it was made from) is in place for its look at those numbers, also for a request
  with passes (its passes stay with the plates it was made from), and is never traced again;
- a stamp of other numbers is traced again; a stamp that cannot be read, holds words for numbers or lacks one of the three says nothing, like no stamp:
  traced again unless `accept_unstamped` (which now concerns only plates older than stamps).

### A CPU denoise fails the job

`pod/task.py` runs with Cycles' log on, reads every line `Denoising on: <device> [` of its own log (after flushing Blender's output to it) and fails the
task if any names a CPU: same picture, 5.6 s a frame instead of 0.13 s (`lab/RECOMMENDATION.md`). `agent.py poll` applies the same rule to a task that
is still running, so a range is not waited out at that speed. The farm records an alert and a BLOCK event, deletes the machine and does not use that host again.
The device the log named is kept in the books (`denoise_device`).

**When the log cannot tell.** A task that traced frames and whose log names no denoise device (another Blender build, another log level) cannot be checked.
Its frames are installed, and the books say so: `unverified.denoise_device` (`state.json`, the tick and status lines, `DONE.json`) counts every such task and
its frames and names the machines; one NOTE event (`UNVERIFIED`) and one alert, once a request. At the preview tier on this PC the log names the device
(`proof/farm.cjs`, `real_blender`), so nothing is booked there.

## Money (all of it is arithmetic you can read in `farm.py`)

- **The ceiling is required** and is checked before every rent (`rent_one`: no room, no rental), before every tick (at 97.5 % of it nothing more is rented,
  every machine is deleted, `BUDGET_STOP` is written) and in the reserve: each live machine reserves 30 minutes plus a range, each unconfirmed rental an hour.
  `farm_max_ceiling` in `machine.json` lowers the largest ceiling any request may name: a number of dollars, 0 or left out for no limit. A value that is not
  one (text, a negative number) is refused for every request, never read as "no limit".
- **Price cap per 1,000 frames** (`allowance()`): the headroom divided by the frames still to trace in *this request*, never above an absolute cap fixed at `start`.
  The series divided by `max(1, 383,000 - frames done)`, a fixed total; as the frames left shrank the cap grew to the whole headroom and stopped nothing. Tested on
  made-up offers (`proof/farm.cjs`, case `units`).
- **Offers are chosen by dollars a frame** = price an hour x seconds a frame (measured, else estimated), not by hourly price or memory: the series measured a 16 times spread
  between GPU types. `providers/__init__.py` holds the table of relative speeds (RTX 4090 = 1.0; sources in its comment); `tick` writes what it measures to
  `<work>/farm/speeds.json` (per provider, GPU type, samples and size), which replaces the table for that type after `measure_min` frames.
- The controller books each rental against the remaining ceiling. Each machine boots independently, starts its watchdog as soon as it answers
  and gets work as soon as setup and checks pass. While waiting, the controller continues to poll and feed working machines.
  A new rental must prove its watchdog is running before `start` or `tick` returns success. A failed boot with confirmed deletion leaves the others working.
  **Billing can begin before the watchdog runs.** Neither paid adapter sets an independent expiry at creation. If the controller dies during creation
  or boot, run `farm.py stop <id>` and check the provider for the labels recorded in the books.
- **Four machines in a row that fail before making a frame** stop the renting (`bad_streak`).
- **A machine that turns out too dear goes.** After each range, once its GPU type is measured (`measure_min` frames), a machine whose frames cost more than the
  allowance gets no further range and is deleted (`too dear` in the books), and its type is not rented again. Without this the cap only stopped the next rental.
- **A machine whose delete cannot be confirmed** keeps its money reserve and is marked `closing`: it gets no work and every later tick tries the delete again.
  `stop` names it under `left` and exits 1.
- **A machine the books closed that the provider still lists** (seen gone, exited or stopped: a stopped Vast instance still bills its disk) is deleted by the next tick
  and by `stop`, and the events say so.
- **`stop` always works.** It needs neither the export (changed or removed since the start) nor readable books: what it cannot read it learns from each provider's
  list, by the request's label. A tick that finds the export changed or gone deletes the machines and refuses.
- The provider's own figure replaces the estimate when it is higher (`billed()`; Vast's charges, read every 15 minutes).
- Machines are named `film-farm-<rental_namespace>-<random>`. Each start saves a fresh namespace in `request.json` before renting.
  For old requests with a shared prefix, check ownership of any possible rental that has no exact label in the books.
- A lost reply blocks further rentals and triggers cleanup. Check `pending` labels and `left` machines with the provider. The watcher retries
  unresolved cleanup up to six times and exits 1 if it still cannot confirm deletion.
  Only after checking on the provider's own page that a create never happened and is no longer in progress, use
  `python farm/farm.py stop <id> --ack-absent=<exact pending label>`. This still stops the whole request. It records the acknowledgement in
  `events.log` only if the provider's list is readable and the label is absent. Repeat for each missing label.

## A pass that is killed, and a request that cannot rent

- **The intent first.** A range is written into the books (`task.intent`, or `next` for the range a machine gets while its last one travels home) and the books
  saved before the machine is told to start. A pass that finds an intent asks the machine (`agent.py poll`): `NONE` means it was never told, and the task is
  started now under the same id; anything else means it runs or has ended, and it is taken up (a NOTE event says so). `agent.py start` itself does not start an
  id whose process is running. Before this, a pass killed between the start and the books left a task the books did not know, and the next pass started the same
  range beside it. `<machine>/starts.log` lists every start.
- **A task's report is whole or not there.** `task.py` writes `DONE` (and `FAIL`) under another name and renames it; `agent.py poll` says DONE only with a
  report that reads as JSON (asked once more after a second, then a FAIL with that reason), and the controller asks again at the next pass when the answer
  itself arrives cut short (three times, then the machine goes). Before this, a poll that met the report half written ended the machine on a Python error
  and its finished range was traced again on a new rental.
- **A request that cannot rent ends.** With frames to trace, no machine and none on its way, a pass that can rent nothing for a reason no later pass changes by
  itself (no offer in stock fits the cap or the headroom, the ceiling leaves no room, four machines in a row failed) is counted; `no_rent_passes` (120) of them in
  a row end the request as `blocked`: `BLOCKED.json`, a BLOCK event, the reason in every later tick and status line, and `watch.py` exits 2. The frames in place
  stay; a new request takes up what is left. It needs another id: the id is made of the film, the quality, the shots and the frames, so the same request with a
  higher ceiling or cap has the same one and `start` refuses it as already started ("id" in the request file, or `request --id=<name>`). A pass that rents, or one that could not ask (no stock, a provider's list that cannot be read), starts the count again.

## The manifests

The page shows a plate only when its shot's `manifest.json` says it is there. **The farm writes them**: at the tick that ends a request (and at a `start` that
finds every frame in place) it runs `cycles/manifest.py <ep> <lang> --request=<id>`, with `--complete` when the request traced the whole film and left nothing
(that refuses a partial or changed export), without it for some shots or frames of a film. The result is in the tick line, the books and `DONE.json`
(`manifest: {ran, complete, ok, have, frames}`); a failure is an alert and a BLOCK event, not a failed tick. Frames of a reduced size are not in the film's plates
folder and get no manifest. `manifest.py` is given the project as the farm was given it (`--project`, else `FILM_PROJECT`, else the current folder), so a
project file of any name works. The driver's own `manifest` stage runs `--complete` again when its turn comes and finds them current.

## The dead-man switch and the stall rules

`pod/watchdog.py` runs on every machine. It deletes the machine (with the machine's own identity; nothing of the account is on it) when

1. the controller has not spoken to it for `silent` seconds (every `agent.py` call touches `hb`), or
2. no task has been running for `idle` seconds, even while the controller keeps talking (a task counts while its process is alive: pid file, and on Linux any process with `farmtask=`).

`watchdog.py start` prints `FARM_WATCHDOG running S I` only after the loop's pid is alive and its alive file is written, and the controller will not give a
machine work until it has read that back; `check` must say `FARM_WATCHDOG ok` first. (The series' bash version tested `pgrep -f` inside the shell whose own command line
held the pattern, so it never ran on any machine until 9 Dec, and a power cut left rented machines billing for hours.) On the controller side a task that makes no frame in `stall` seconds is
killed and its machine deleted. `proof/farm.cjs` fires both rules.

What "delete" means comes from the provider adapter (`self_delete.json`): Runpod `runpodctl remove pod` with the pod's own key; Vast: destroy the instance with
`CONTAINER_API_KEY`, wipe the job data first, and as a last resort stop the container.

## Providers (`providers/`)

One small interface (`providers/__init__.py`): `offers`, `rent`, `status`, `list_ours`, `delete`, `billed`, and how to run an `agent.py` verb on a machine.
`rent` raises `Refused` (nothing rented) or `Unknown` (the answer was lost: the controller looks the label up in the provider's list and deletes what it finds).

| Adapter | |
| --- | --- |
| `runpod.py` | The series' calls: `runpod catalog / pod create / pod get / pod list / pod delete`, secure then community tier, image `runpod/pytorch:2.4.0-...`, ssh with your key |
| `vast.py` | The series' calls and offer rules (verified, reliability, datacenter or 0.99, not CN), a Python base installed on the plain CUDA image, per-machine reference frame |
| `fake.py` | Rents a folder on this PC and runs the machine's files as child processes (same `agent.py`, `setup.py`, watchdog). With `"fake": {"stub": true}` the task is `pod/stub_task.py` (small real OpenEXR files, no Blender); without it a real Blender runs. For tests and a first dry run: `"providers": ["fake"]` costs nothing |

`machine.json` keys read here (a program may be a path, a bare name or a list `["python","-m","runpod"]`):
`runpod`, `vastai`, `ssh`, `ssh_key` (the private key's path; `<path>.pub` is read for the machines), `key_files` (`{"runpod": "<path>", "vast": "<path>"}`),
`farm_python3`, `farm_max_ceiling`. Keys: `RUNPOD_API_KEY` / `VAST_API_KEY` in the environment, or the file `key_files` names; handed to the program in its
environment, never on a command line, never logged (`redact()` removes a known key from any text). The farm never reads anything else from a key file.
`machine.example.json` lists these keys with what each means (`_farm`). `node tools/doctor.cjs --project=<project>` checks, for a project that traces on the
farm, that ssh and at least one provider's program are present (`--only=farm`: that check alone); it looks for the key files and never opens one. A project
named with `--project` that cannot be read (`farm:project`), `--project` without a value, `ssh` given as a list and a `farm_max_ceiling` that is not a number
(`farm:max_ceiling`) are failures there, not notes.

## Pod side (`pod/`)

| File | Job |
| --- | --- |
| `agent.py` | The only way the controller talks to a machine: verbs `ensure unpack start poll kill stats tar clean gc put cat reset`, plain command lines, the same over ssh and as a child process. `start` runs Blender with `--python-exit-code 1` and never starts a running id twice; `poll` says `NONE` for a task that was never started; `tar` sends each frame with its `.q` and, with `--passes`, its passes file and `passes.json`; `clean` removes a range's `.exr`, `.h`, `.q` and `.passes.exr`; `reset` (after every setup) stops tasks the books do not know |
| `setup.py` | Blender at the request's version from blender.org (or the controller's verified archive when the host cannot download: `FARM_NEED_BLENDER`), sha256 checked, version checked, GPU and driver; OptiX when the driver is 575 or newer, **CUDA with a note when it is older, never the CPU**, and it fails when there is no device |
| `task.py` | One range in Blender: `render.py` unchanged (`--tier`, `--passes` passed through), device and denoiser checks, per-frame measurements of the plate and of its passes file |
| `watchdog.py`, `self_delete_runpod.sh`, `self_delete_vast.sh`, `self_delete_fake.py` | The dead-man switch and what it runs |
| `podlib.py`, `stub_task.py` | Shared helpers; the test task |

The Blender download fallback of the series (`blender_tar()`) was deleted in a refactor on 16 Dec and never restored: 41 Vast instances and 15 pods failed setup because of it.
It exists again (`blender_archive()` in `farm.py`, `setup.py`) and is tested (`fallbacks`).

## Logs

`farm.log` writes a line at most twice a minute, counting numbers as the same (`pod 17 lost` and `pod 18 lost` are one line); the rest is counted and reported once.
`events.log` (what an operator reads: START, FIRST_BATCH, STALL, LOST, BLOCK, NOTE, DONE) never repeats a text. The series' farm.log was 77 % one repeating line.
Files in `<work>/farm/<id>/`: `request.json`, `state.json` (the books), `state.prev.json` (the books of the pass before), `events.log`, `farm.log`, `suspects.tsv`,
`pack/`, `kh/` (host keys), `vast_charges.json`, `DONE.json`, `BLOCKED.json`, `BUDGET_STOP`, and with `fake` the fake machines. Create `STOP` there to make the next tick stop the request.

The books are written whole (a new file, flushed, then renamed; on Windows the rename waits up to 20 s for a reader to let go of the file). If `state.json` cannot
be read all the same (a power cut, a full disk, a folder copied while it was written), the next command uses `state.prev.json`, says so (`problem` in its line, a NOTE
event) and deletes any machine those older books do not know. If both are lost, `tick` and `status` fail with a sentence that says to run `stop`, and `stop` deletes
the request's machines by their label and writes new books (the unreadable ones are kept as `*.unreadable`).

## Proof

`node proof/farm.cjs` (fake provider only; one job, about eight minutes; two Blender processes of about 20 s each, the second with passes): see the header of
that file for the cases. It fails on a case name it does not have and when nothing ran; `--skip-real` leaves the Blender case out and says so.

### What only a real provider can prove

The adapters were tested against a stand-in command line program, not the services. Unproved here: that the `runpod` and `vastai` command lines behave as the series saw them
today (flags, JSON shapes, stock phrases); ssh to a real machine (host keys, Git ssh path conversion on Windows); the self-delete with the machine's own key on Runpod
(proved by the series on 9 Dec 2026) and **on Vast (never proved by the series)**; that `blender.org` and the Linux archive checksum are reachable and match; `apt` on a bare
Vast image; OptiX on a real driver and the real Linux Blender (the series ran 5.2.4); the Cycles log line `Denoising on:` on a machine whose denoiser really fell back to the CPU
(it was read on this PC's GPU, where it names the GPU); transfer speeds and tar streaming over a long ssh link; billing against the provider's own invoices (Vast's were never read in the series);
the reference frame comparison (`refcheck`) with a real different GPU (no test runs it at all); waiting for a real machine's ssh to come up (`reachable`, proved
with a stand-in) and a setup whose ssh connection really breaks; passes on a rented machine (the real passes file was traced and checked through the fake provider
on this PC's Blender only; a Linux Blender without OpenImageIO for Python keeps Blender's whole multilayer file, about 51 MB a frame at 1080p, which the same check
reads but which was not run); the flush of Blender's own output before the log is read (`ucrtbase` on Windows was run, the C library of Linux and macOS was not);
Linux and macOS controllers (see below).

### Linux and macOS (written, untested)

The controller is Python and path-agnostic; the system calls that differ are: file locking (`fcntl.flock` in `lock()`; Windows uses `msvcrt`), process detaching (`start_new_session`
in `agent.py` and `watchdog.py`; Windows uses creation flags), process liveness and killing (`os.kill`, `os.killpg`, the `/proc` scan on Linux; Windows uses `OpenProcess` and `taskkill`),
`ssh` and its host-key file path (`SshProvider.sshargs`: Git for Windows' ssh wants `/c/...` paths, other systems take paths as they are), and the programs named in `machine.json`
(`ssh` is machine.json's or the one on PATH; nothing is looked for at a fixed place). On Linux the scan of `/proc` counts only tasks of the machine's own folder, so
several fake machines on one PC do not see each other's tasks. `proof/farm.cjs` asks for running Blenders with `tasklist` on Windows and `pgrep` elsewhere. Only the
Windows branches were run.
