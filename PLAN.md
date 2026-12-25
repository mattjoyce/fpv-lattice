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

## 4. Levels, front page and past days (done)

- Each day has nine levels: cells of 6, 4 and 2 m, with gates opening 100, 75 and 50% of the face. The gates and walls are the same.
- The front page shows today's course and its levels. A calendar leads to every past day.
- A crash costs 2 seconds.

## 5. Scores (done)

- Each level of each day has a table of its top 100 runs: rank, name, time. No accounts; you type a name, as on an arcade machine.
- Every run counts, so a name can be there many times.
- One table for radio and keyboard, with an icon for which.
- Past days still take scores. A run flown on the day itself has a star.
- Each run comes with its flight path. The server checks that it passes the gates, clear of the beams, at speeds the drone can reach.
  This stops casual fakes, not determined ones.
- Names go past a list of blocked words. The owner takes a run off by deleting its line.

Left for later: draw the leader's line in the course to chase. Paths are checked but not kept yet.

## 6. Go public

- A container on a home server, reached through a Cloudflare Tunnel. One address can send 20 runs at once, then one every 10 seconds.
- Still to do: put it there, and back up the courses and scores somewhere else.
- Try it with a few pilots for two weeks before sharing it widely.

## Course files

A course is built once and saved whole: its settings, generator version, beams, panels, gates and START. The site never rebuilds a
past course, so a later generator can't change it or its scores.

## Open questions

- When does the day change? Midnight UTC for now.
