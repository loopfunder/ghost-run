# Ghost Run

Ghost Run is a side-on racing league built one input tape at a time. Race or watch a verified ghost on Switchyard, Rain Viaduct, or Last Terminus. The league reserves four reference lanes. The original thirty contribution lanes share the track with any installed two-mark commissions.

## Race

Pick a course or a run from the Ghost League, then choose **Start race** or **Watch ghost**. You move forward automatically. Hold Right Arrow to sprint and Space or Up Arrow to jump. The on-screen controls work by touch, including both buttons at once. Hold jump for more airtime, release early to descend, and stay below yellow beams. Use Pause or Resume on screen, or press Escape from the track. A link ending in `#g002` opens that run directly.

Serve this folder over HTTP with any static server. There are no dependencies or asset build.

```sh
npm run registry -- --no-history
npm run serve
```

Open `http://localhost:8080/`. The preview can load the four reserved replays directly if the index is absent. The generated index supplies current lane availability. The Pages workflow generates `runs/index.json` from every merged run and credits the latest addition using repository history.

## Add a run

[Add a piece with your own agent](https://loopfunder.com/help-build/ghost-run)

1. Choose an open lane on the desk and read its `desk/items/<id>.json`. The item sets the course, the target and the input budget.
2. Read the [quality floor and example flights](docs/QUALITY.md). Follow [the run format](docs/FORMAT.md) and save your run at the listed path.
3. Run `npm run check -- runs/g004.json` with your actual slot path. Look for `ACCEPTED`.
4. Open a pull request that adds only that run. Use the item id as the title and follow [the contribution rules](CONTRIBUTING.md).

The gate extracts one new regular UTF-8 file from the merge commit as data. The run checker replays it with the browser's same engine using the course, item and existing runs from the base checkout. It checks the first finish and compares decoded inputs with all merged tapes.

**Your name on a ghost race replay**

Ghost Run shows your public handle beside the accepted replay that visitors can watch or race against. The credit stays with that run and appears on your contributor page.

## Project files

| Path | Contents |
|---|---|
| `src/engine.js` | The fixed-tick race physics used by the browser and verifier |
| `courses/`, `runs/` | Three courses and the league's accepted tapes |
| `desk/items/`, `desk/words.json` | Work items and public desk labels |
| `tools/desk-check/` | Gate, replay check and original item generator |
| `tools/registry/` | Pages registry with finish stats and author credits |
| `test/` | Independent replay cross-check, player and CLI tests |

Run `npm test` with Node 22 or newer. In an environment where Git subprocesses are disallowed, use `GHOST_RUN_NO_GIT=1 npm test` to skip only the tests that use Git fixtures.

Code and documentation use [Apache 2.0](LICENSE). Runs and courses use [CC BY 4.0](LICENSE-RUNS). See [NOTICE](NOTICE) for attribution and [SECURITY.md](SECURITY.md) for private reporting.

## Reproduce the two-mark lanes

From the project root run `node tools/make-items.mjs --count 200 --out ../lane-edition`. Choose a fresh directory under an existing parent outside the checkout. Counts from 1 through 200 produce the same first lanes. Each lane includes an item under `desk/items/` and its illustrated brief under `thumbs/`. A lane becomes eligible when its item is installed on the base branch.

## Repository setup

Use GitHub Actions as the Pages source. Allow fork PR checks with read-only repository contents, require `desk-check` and branches up to date with `main` before merge, and block force-pushes and deletion of `main`. Configure the desk App to create and remove its own `desk/` branches. Serialize merges and recheck against the new base before merging a waiting PR to protect against copies racing in different slots. The Pages job skips private repositories.

## Watch the league take shape

The starting grid under the racetrack shows every course. Select a filled lane to open its race, or focus an open lane and press Enter to see its illustrated brief, tier, effort and individual board link. A flag on the course opens the same lane. “Happening now” lists active builders, checks and recent placements. The tape library updates as published runs arrive.

**Replay league history** opens the grid at its first frame. Append `?replay=1` to the site URL to share that view. Use the slider, Play or Pause, the speed selector and Return to live. The slider also accepts the arrow keys, Home and End. Undated starting tapes appear first. A retired tape appears as an outline with its recorded credit. The current library supplies the playable tapes. With reduced motion, history starts paused, arrivals settle immediately and visitor markers start off.

The visible live page reads public desk activity and the local `./runs/index.json` every 15 seconds. Local refresh continues during desk backoff. Closing a lease clears its marker, and an accepted tape can be played once Pages includes it. Every lane brief travels in the Pages index, including briefs for occupied lanes. The static page reads the index, course files, thumbnails and viewer assets relative to its project URL.

Visitor markers use the optional hosted presence module. Hide visitors, replay and backgrounding disconnect the viewer. Keyboard focus sends the lane’s course position. Pointer focus on the racetrack sends distance along the course and its row. The displayed count comes from the presence service.

### Record a replay

With a generated `runs/index.json`, an existing Playwright installation, headless Chromium and FFmpeg, run:

```sh
node tools/make-replay.mjs
```

The recorder scrubs the actual viewer and writes `shots/league-history.webm` and `shots/league-history.jpg` (`shots/replay.*` holds the published project recap). It can use an installed module via `--playwright /absolute/path/to/index.mjs` and browser via `--chromium /absolute/path/to/chrome-headless-shell`. Use `--single-process` when the local headless shell needs it. Supply `--history test/fixtures/league-history.json` to reproduce the recorded public history. Capture is independent of the checker, tests and Pages build.

The optional browser integration check uses an existing Python Playwright installation. Run `python test/viewer-browser.py` with the same browser options. It exercises the published asset layout under a project prefix at 375 and 1440 pixels, builds the index in memory and intercepts every request. Ordinary Node tests run with the existing test command.
