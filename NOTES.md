# Working notes

For whoever picks this up next. [README](README.md) says how to run it; [PLAN](PLAN.md) says what comes next.

## Where things are

- `internal/lattice/`: makes a course. `design.go` is what the builder uses: settings plus the gates and walls moved by hand.
- `internal/courses/`: saved courses and `schedule.json` (date to course). A course whose UTC day has come is locked.
- `internal/builder/`, `cmd/builder/`: the local-only builder server, port 8090.
- `internal/lattice/levels.go`: the nine levels. They are saved in the course file; a day's are never rebuilt.
- `internal/site/`, `cmd/site/`: the public server, port 8080. It reads the same folder and serves only days that have come.
- `internal/scores/`: the tables (`scores.go`) and the check on a run's flight path (`run.go`). `track` in `game.ts` records the path.
- `builder/`: the builder page. Every action goes through one `turn()` queue, so two can't overlap.
- `web/`: the public pages. `shape.js` is pure geometry, `parts.js` the shared Three.js parts, `fly*.js` and `controls.js` the fly page,
  `index.js` the front page, `history.js` the calendar, `day.js` what they share, `scores.js` the tables,
  `rules.js` the crash penalty.
- `flight/`: the game itself, bundled into `web/flight.js`. `game.ts` has the rules: `createGame(core, course, rates)`, then
  `step(sticks, seconds)` returns events.
- `third_party/bfsim/`: how `web/sim.wasm` is built, with the Air75 patch.

Go has no dependencies. The pages are plain JS modules; only `flight/` is bundled.

## Flying rules as built

- The clock starts on passing START from the front and stops at the last gate.
- Gates count in any order, from either side.
- A crash puts the drone back about a second and adds 2 seconds to the clock. Before START, it goes back to the launch at no cost.
- There is no pause. Opening settings ends the run.
- After a restart nothing moves, and the motors are silent, until the throttle is low. Changing controller restarts the run.
- The simulation takes fixed 2 ms steps. Frames up to 0.25 s are flown in full; a longer freeze restarts the run.
- A radio uses its throttle stick. A standard gamepad uses the right trigger, because its stick springs back to half.
- Bests stay in the browser, separate for each course's geometry and for radio and keyboard.

## Decided

- A crash may put you back on the other side of a wall. You really flew through that spot about a second earlier.
- Two builders on one folder can lose a date. Run one at a time.

## Still to decide

- Whether midnight UTC is the right time for the day to change. It is what the site does now.
- Where the site is hosted.

## Not tested yet

- A whole course flown by a person with a real radio.
- A real phone, including pinch to zoom.
- The fixes made after the reviews of the viewer, builder and fly page have passed the tests but had no second review.

## Things that trip you up

- The crash penalty, step length and START ring are in both the game and `internal/scores/run.go`. A Go test on a run recorded by
  `tests/make-run.js` fails if they drift apart. `tests/pilot.js` finds a way round any course, for tests.
- The 1 m levels state their beam thickness (the usual 7.5 cm): only stated beams leave room for a 75% opening.
- Rolling a seed with full-face gates gives another layout about once in 1,000 seeds, so levels name their faces instead of rolling.
- After changing `flight/`, run `tools/build-flight.sh`. A test fails if the bundle is old.
- `web/vendor/three.js` holds only the classes we use. To use another, add it to the export list in `tools/vendor-three.sh` and run it.
- In the builder, look form fields up by the name map, not `form.elements`: a field called `length` clashes with it.
- Browser tests draw in software and run slowly. Wait for a condition, never a fixed time.
