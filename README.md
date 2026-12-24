# fpv-lattice

A daily FPV drone course to fly in your browser. Everyone flies the same lattice each day, and the fastest runs go on the table.

**Status: courses can be made, viewed and flown. There is no public site or score table yet.** See [PLAN.md](PLAN.md), and [NOTES.md](NOTES.md) for working on it.

## The idea

- One new course a day: a scaffold of beams with numbered gates.
- Everyone flies the same drone. Retry as often as you like; your best run counts.
- The clock runs from START until every gate is flown, in any order. A crash puts you back about a second, and the clock keeps running.
- Turn and zoom the course in a 3D viewer before you fly.

## Make a course

```
go run ./cmd/builder
```

Then open http://localhost:8090/builder/. Roll seeds until a course looks good, then use **Place gates** and **Place walls** to adjust
it by hand. Save it and give it a date. Once a course's day has come (in UTC, for now) it can't be changed.

Courses are saved in `data/courses`, which git ignores, so next week's courses stay secret. Back that folder up yourself.
Run one builder at a time on that folder. It answers only on your own machine; the public site never includes it.

## Fly a course

Run the builder and follow **Fly** beside a saved course. Plug in a radio (USB joystick mode) or game controller, or use the keyboard:
W and S for throttle, A and D to turn, arrows to tilt. R starts again; Esc opens sticks, rates and camera.

`flight/` holds the drone, the beams' collisions, the clock and the motor sound. After a change there, run `tools/build-flight.sh`.

## Check a change

```
go test ./... && bun test tests
go build -o bin/builder ./cmd/builder && NODE_PATH=<folder with playwright> node tests/browser.cjs
NODE_PATH=<folder with playwright> node tests/fly.cjs
```

`web/vendor/three.js` is a cut-down [Three.js](https://threejs.org) (MIT), made by `tools/vendor-three.sh`.

## Licence

[GPL-3.0](LICENSE). The flight model (`web/sim.wasm`, [its source](third_party/bfsim/README.md)) is built on
[WebFPVSimulator](https://github.com/Mathew-Harvey/WebFPVSimulator) and
[Betaflight](https://github.com/betaflight/betaflight), both GPL.
