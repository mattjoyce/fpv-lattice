# Working notes

For whoever picks this up next. [README](README.md) says how to run it; [PLAN](PLAN.md) says what comes next.

## Where things are

- `internal/lattice/`: makes a course. `design.go` is what the builder uses: settings plus the gates and walls moved by hand.
- `internal/courses/`: saved courses and `schedule.json` (date to course). A course whose UTC day has come is locked.
- `internal/builder/`, `cmd/builder/`: the local-only builder server, port 8090.
- `builder/`: the builder page. Every action goes through one `turn()` queue, so two can't overlap.
- `web/`: the public pages. `shape.js` is pure geometry, `parts.js` the shared Three.js parts, `fly*.js` and `controls.js` the fly page.
- `flight/`: the game itself, bundled into `web/flight.js`. `game.ts` has the rules: `createGame(core, course, rates)`, then
  `step(sticks, seconds)` returns events.
- `third_party/bfsim/`: how `web/sim.wasm` is built, with the Air75 patch.

Go has no dependencies. The pages are plain JS modules; only `flight/` is bundled.

## Flying rules as built

- The clock starts on passing START from the front and stops at the last gate.
- Gates count in any order, from either side.
- A crash puts the drone back about a second with the clock running. Before START, it goes back to the launch.
- There is no pause. Opening settings ends the run.
- After a restart nothing moves, and the motors are silent, until the throttle is low. Changing controller restarts the run.
- The simulation takes fixed 2 ms steps. Frames up to 0.25 s are flown in full; a longer freeze restarts the run.
- A radio uses its throttle stick. A standard gamepad uses the right trigger, because its stick springs back to half.
- Bests stay in the browser, separate for each course's geometry and for radio and keyboard.

## Decided

- A crash may put you back on the other side of a wall. You really flew through that spot about a second earlier.
- Two builders on one folder can lose a date. Run one at a time.

## Still to decide

- **Crash penalty.** Crashing on purpose in a dead end could be a quick way out. Adding 2 seconds per crash is suggested. Settle this
  before scores, as it changes every time on the table.
- When the day changes, and where the site is hosted (see the plan).

## Not tested yet

- A whole course flown by a person with a real radio.
- A real phone, including pinch to zoom.
- The fixes made after the reviews of the viewer, builder and fly page have passed the tests but had no second review.

## Things that trip you up

- After changing `flight/`, run `tools/build-flight.sh`. A test fails if the bundle is old.
- `web/vendor/three.js` holds only the classes we use. To use another, add it to the export list in `tools/vendor-three.sh` and run it.
- In the builder, look form fields up by the name map, not `form.elements`: a field called `length` clashes with it.
- Browser tests draw in software and run slowly. Wait for a condition, never a fixed time.
