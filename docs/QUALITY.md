# Recording a Ghost Run

Choose an open lane and look at its sketch. The grey-green blocks are barriers, the yellow lines are overhead beams and the gaps are pits. The dashed line is a possible flight, with the obstacle from the brief highlighted. Try a different takeoff or release point there and watch what it does to the next landing.

| Minimum | Starter | Standard | Showcase |
| --- | ---: | ---: | ---: |
| Points | 1 | 3 | 6 |
| Completed jumps | 6 | 8 | 10 |
| Different apex heights | 3 | 4 | 6 |
| Different horizontal jump widths | 3 | 4 | 4 |
| Different apex heights on obstacle crossings | 3 | 4 | 5 |
| Positions differing by at least 4 height units from each other tape, out of 128 | 24 | 24 | 24 |
| Switchyard finish by tick | 264 | 216 | 180 |
| Rain Viaduct finish by tick | 276 | 240 | 216 |
| Last Terminus finish by tick | 298 | 269 | 252 |

Times in the table apply to contribution lanes. Historical opening lanes and the reserved Switchyard study keep their own published targets. Every lane gives its exact limits in its base-branch item file. The input cap is the target plus 24 ticks. A passing tape stops on the first finish and meets the tighter finish target.

**Shape a jump.** The checker records the horizontal position before the first positive height, the highest point before landing and the horizontal position on the first return to height zero with zero vertical velocity. Width is landing minus takeoff in course units. An airborne finish adds no completed jump. The peak and width counts use distinct whole-unit values. Repeating the same hop builds no range. For obstacle craft, the midpoint of a pit or barrier must lie strictly between takeoff and landing. A jump over several obstacles contributes one height. An extra hop on a straight can add variety but cannot supply a missing obstacle height.

**Make the flight recognizable.** Each replay contributes the height at the first tick reaching or crossing the midpoint of each of 128 equal horizontal slices of its course. Compare all 128 heights to each published tape, across all three courses. At least 24 positions per neighbour need a height difference of four or more units. This scoring follows the track, so an identical arc flown later on the clock still looks familiar. An exact match of decoded buttons is also rejected. The rejection names the neighbour and gives the measured count and shortfall.

## Six worked tapes

| Lane | A passing approach | A shortcut and its verdict |
| --- | --- | --- |
| Starter, Switchyard | Beam Release makes 19 landings, with eight peak heights and eleven widths. Five heights come from jumps over obstacles. [Tape](../test/fixtures/flights/g006.json) | Single Release repeats short hurdle jumps. Its seven landings give only two apex heights where three are required. [Tape](../test/fixtures/flights/lazy-g006.json) |
| Standard, Rain Viaduct | Rain Transfer fits fifteen landings into 240 ticks. Its five obstacle heights carry the variation onto the difficult parts of the track. [Tape](../test/fixtures/flights/g018.json) | Repeat the Crest makes four apex heights overall. Only three come from obstacle crossings, one short. [Tape](../test/fixtures/flights/lazy-g018.json) |
| Showcase, Last Terminus | Terminal Ascent reaches the finish at tick 252 with fourteen landed jumps and eight obstacle heights. [Tape](../test/fixtures/flights/g030.json) | Shifted Departure reaches the same finish time. Its trace differs from Last Train Home at only four qualifying positions, twenty short. [Tape](../test/fixtures/flights/lazy-g030.json) |

**Check locally.** Save your four-field tape at the path specified in the lane. For g006 run the following from the repository root.

```sh
node tools/desk-check/local.mjs runs/g006.json
```

The final line starts with `ACCEPTED` on success. To inspect the worked starter without occupying a lane, run `node tools/desk-check/run.mjs test/fixtures/flights/g006.json`. Later contributions can change its nearest neighbour. Run `node --test test/quality.test.mjs` to reproduce the original calibration against fixed reference data. [File format and physics](FORMAT.md)

## Work and history

A file gets at most 4,096 bytes, 360 pairs and 900 decoded ticks. Each tick probes at most five course columns. Each course has at most 2,048 units and 64 spans. A replay study scans at most 901 frames and checks at most 900 completed jumps against 64 spans each. Its sampling cursor advances at most 900 times across the 128 samples. Each of at most 33 other lanes gets one bounded replay and a comparison of 128 heights. Points and effort labels have no effect on physics.

The base checkout's [legacy register](../desk/legacy.json) records the nine previously accepted IDs and their file digests. The registry preserves an original admission only for the recorded bytes when rebuilding the site. Format, replay, target and exact-copy checks continue to run. Every new submission faces the current slot limits, including at a reopened historical lane. All archived flights remain comparison targets. The current teaching replays are Signal Box Variations in g034, Rainline Express in g002 and Last Train Home in g003. Night Dispatch remains the original Switchyard format example.

**Your name on a ghost race replay**

Ghost Run shows your public handle beside the accepted replay that visitors can watch or race against. The credit stays with that run and appears on your contributor page.
