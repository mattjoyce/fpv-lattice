# fpv-lattice

A daily FPV drone course to fly in your browser. Everyone flies the same lattice each day, and the fastest runs go on the table.

**Status: the site runs, with a course a day, nine levels, past days and score tables. It is not hosted yet.** See [PLAN.md](PLAN.md), and [NOTES.md](NOTES.md) for working on it.

## The idea

- One new course a day: a scaffold of beams with numbered gates.
- Nine levels of it, all with the same gates in the same places: cells of 6, 3 or 1 m, and gates that open 100, 75 or 50% of a face.
- Everyone flies the same drone. Retry as often as you like. Every run can go on the table, which keeps the top 100 of each level.
- The clock runs from START until every gate is flown, in any order. A crash puts you back about a second and adds 2 seconds to the clock.
- Turn and zoom the course in a 3D viewer before you fly.

## Make a course

```
go run ./cmd/builder
```

Then open http://localhost:8090/builder/. Roll seeds until a course looks good, then use **Place gates** and **Place walls** to adjust
it by hand. Save it and give it a date. Once a course's day has come (in UTC, for now) it can't be changed.

Saving makes all nine levels, whatever cell and gate size you drew it at.

Courses are saved in `data/courses`, which git ignores, so next week's courses stay secret. Back that folder up yourself.
Run one builder at a time on that folder. It answers only on your own machine; the public site never includes it.

## Fly a course

Run the builder and follow **Fly** beside a saved course. Plug in a radio (USB joystick mode) or game controller, or use the keyboard:
W and S for throttle, A and D to turn, arrows to tilt. R starts again; Esc opens the settings: motor sound, sticks, rates and camera.

`flight/` holds the drone, the beams' collisions, the clock and the motor sound. After a change there, run `tools/build-flight.sh`
and `bun tests/make-run.js > internal/scores/testdata/run.json`.

## Run the site

```
go run ./cmd/site
```

It shows today's course at http://localhost:8080 and past ones under **Past days**. It serves nothing of a course whose day has not
come, so `data/courses` can hold next month's.

Scores are in `data/scores`, a folder for each day and a file for each level, with a run on each line. To take one off, delete its
line and keep the commas right. Words in `data/scores/blocked.txt`, one a line, are refused in names. Back this folder up too.

An address can send 20 runs at once and then one every 10 seconds.

`Dockerfile` builds it as a container, with the courses and scores in `/data` and user 1000:1000. Behind Cloudflare, add
`-ip-header CF-Connecting-IP`, or everyone counts as one address. Leave it off if visitors can reach the site directly, as they could
send that header themselves.

The game sends a run's flight path with it, and the server checks that the path goes through START and every gate, misses the beams
and is no faster than the drone. That stops casual fakes, not determined ones.

## Check a change

```
go test ./... && bun test tests
go build -o bin/ ./cmd/... && export NODE_PATH=<folder with playwright>
node tests/browser.cjs && node tests/fly.cjs && node tests/site.cjs
```

`web/vendor/three.js` is a cut-down [Three.js](https://threejs.org) (MIT), made by `tools/vendor-three.sh`.

## Licence

[GPL-3.0](LICENSE). The flight model (`web/sim.wasm`, [its source](third_party/bfsim/README.md)) is built on
[WebFPVSimulator](https://github.com/Mathew-Harvey/WebFPVSimulator) and
[Betaflight](https://github.com/betaflight/betaflight), both GPL.
