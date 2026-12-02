# Ghost Run format

Add one UTF-8 JSON file at the lane's `slot_path`, such as `runs/g004.json`. Original lanes run from `g001` to `g034`. Two-mark lanes use installed commissions within `g100` through `g299`. The first three and g034 are reserved league references. Read the matching `desk/items/<id>.json` first. Its base-branch `spec` names the only eligible `course`, the inclusive `target_ticks`, and the inclusive `max_input_ticks`.

## Complete example

This is the opening Switchyard run, finishing in 180 ticks. Use it to understand the format and build a different decoded run for your lane.

```json
{
  "id": "g001",
  "title": "Night Dispatch",
  "course": "switchyard",
  "tape": [
    [1, 20], [3, 1], [1, 22], [3, 1], [1, 29], [3, 1], [1, 2],
    [3, 1], [1, 1], [3, 2], [1, 21], [3, 1], [1, 16], [3, 1],
    [1, 31], [3, 1], [1, 29]
  ]
}
```

| Field | Rule |
|---|---|
| `id` | Exact lane id, including its leading zeroes. It matches the filename stem. |
| `title` | 1–60 ASCII characters, starting with a letter or digit. After that, letters, digits, spaces and `!'(),-` are allowed. No trailing space. |
| `course` | Exact course id from the lane. The available ids are `switchyard`, `viaduct`, and `terminus`. |
| `tape` | 1–360 pairs `[mask, count]`. Hold `mask` for `count` ticks. Count is positive. |

All four fields are required. Unknown and duplicate keys are rejected, including duplicates written with different escapes. The parser rejects `__proto__`, `constructor`, `prototype`, nesting deeper than three containers, BOMs, NUL bytes, invalid UTF-8 and malformed JSON. The file must be at most 4,096 bytes. Write numbers as unsigned decimal integer literals with no fractions, exponents or leading zeroes other than the literal `0`. The total decoded tape must fit both the lane's input budget and the global 900-tick cap.

| Mask | Buttons held | Forward movement |
|---|---|---:|
| 0 | Neither | 2 units |
| 1 | Sprint | 4 units |
| 2 | Jump | 2 units |
| 3 | Sprint and jump | 4 units |

## Physics and acceptance

Time runs at 30 ticks per second. The runner is a point at `x=0, y=0`, with zero vertical velocity. Course coordinates increase rightward and upward. Spans use inclusive start and exclusive end, with uncovered columns treated as solid ground at height zero.

1. First update height at the current column. On solid ground, jump sets vertical velocity and height to 7. Without jump the runner stays on the ground. Otherwise subtract 1 from vertical velocity while holding jump, or 2 while released, and add the new velocity to height. On a solid column, a landing at or below zero sets height and velocity to zero.
2. Next probe the current column and every integer column up to the proposed forward position, clamped to the finish. All probes use the updated height. A pit has no floor. Entering a solid column below its floor crashes, including the far wall of a pit while below ground. A barrier requires height at least its given height. A beam crashes at or above its given height. Height −18 or below crashes anywhere.
3. Reaching the finish without a collision ends the run. The tape must end on that exact tick, with no trailing inputs. A crash, incomplete tape, or finish past the inclusive target is rejected.
4. The decoded sequence of masks must differ from every merged run, across all courses. Splitting or joining adjacent equal masks, changing JSON spacing or key order, renaming the run, and changing the lane or course do not change copy identity. The checker also measures the replayed flight against every accepted ghost. A different input must produce a sufficiently different line. See the [quality floor and crossing rules](QUALITY.md).

The pull request gate requires one added, non-executable regular file at an unused slot on base (mode `100644`). Use the exact lane id as the PR title. The gate trims surrounding whitespace. It allows up to 4,096 bytes of changed-path metadata, which fits every single eligible slot. The desk App can remove one merged run under the separate removal rules.

## Check and improve your run

```sh
node tools/desk-check/local.mjs runs/g004.json
```

Use your own slot path. A pass prints the id, course, elapsed ticks, target and pair count. A crash reports the first collision tick and horizontal position. Keep enough room before a pit to gain height, hold jump across wide pits, and release sooner before a beam. A bronze run has time to coast on straight sections.

Look at `courses/<id>.json` for exact obstacle positions. To experiment from Node, load its JSON, pass it to `compileCourse` from `src/engine.js`, start with `startRun()`, and call `step(course, state, mask)` once per tick. Stop when `state.status` becomes `finished` and compress adjacent equal masks. Keep your search code local. Submit only the run file.
