# Plan

Each step is usable by itself. Code moves over from a private trainer project only as a step needs it.

## 1. Viewer (done)

A page that shows one course. Three.js, no flight code.

- Drag to rotate, scroll or pinch to zoom, on desktop and phone.
- Beams, wall panels, numbered gates and START.
- Reads a course file, the same one the game flies.

## 2. Builder (done)

A private tool for making courses, with the viewer as its live preview.

- Set width, length and height in cells, cell size, beam thickness, gate count and size, walls and seed.
- Roll a new seed until one looks good, then save it as a course file.
- Add or remove gates and walls by hand, one layer of the lattice at a time.
- Put courses on dates, so a month can be ready ahead.
- Not on the public site.

## 3. Fly it (first version done)

- A course in the browser, with a radio, gamepad or keyboard.
- One drone for everyone: the Air75. Pilots use their own rates.
- START gate, course clock and splits. Gates in any order; a run ends when all are flown, so there is no miss to penalise.

## 4. Scores

- The first page shows today's course.
- A name and a time, no accounts. Top 20 for today, and past days.
- Separate tables for radio and keyboard.
- Each score uploads its flight path. The server checks that it passes the gates at speeds the drone can reach. This stops casual
  fakes, not determined ones.
- The leader's line is drawn in the course to chase.
- A name filter, and a way to delete entries.

## 5. Go public

- Hosting and a domain. Try it with a few pilots for two weeks before sharing it widely.

## Course files

A course is built once and saved whole: its settings, generator version, beams, panels, gates and START. The site never rebuilds a
past course, so a later generator can't change it or its scores.

## Open questions

- When does the day change: midnight UTC, or somewhere else?
- Where is it hosted?
