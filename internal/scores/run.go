// Package scores keeps the top runs of each level of each day, and checks a run before it goes on.
package scores

import (
	"errors"
	"fmt"
	"math"
	"slices"

	"github.com/mattjoyce/fpv-lattice/internal/lattice"
)

// Run is a finished run as the game sends it (track in flight/game.ts).
type Run struct {
	Name  string  `json:"name"`
	Time  float64 `json:"time"`  // s, with the penalties
	Input string  `json:"input"` // radio or keyboard
	Track Track   `json:"track"`
}

// Track is a run's flight path. Each four numbers of Path are a point: steps of 2 ms, then x, y and z in thousandths of a mm, each as the change
// from the point before. The line from point Start to the next goes through START, and Jumps are the points a crash put it at.
type Track struct {
	Start int     `json:"start"`
	Jumps []int   `json:"jumps"`
	Path  []int64 `json:"path"`
}

const (
	step     = 0.002 // s
	unit     = 1e-6  // m
	penalty  = 2.0   // s for a crash, as in web/rules.js
	maxJumps = 500
	maxReach = 1 << 40 // far past any real point, and safe to add up

	maxSpeed  = 26.0  // m/s; the Air75 reaches 22.3 in a full-throttle dive
	slack     = 0.05  // m a point may be out
	edge      = 0.02  // m outside an opening that still counts, as the path is straight between points
	skin      = 0.005 // m into a beam that is let pass, for the same reason
	backClose = 0.7   // m between where a crash puts the drone and the nearest point flown before
	timeClose = 0.005 // s between the time claimed and the path's
	lastSteps = 12    // steps in the last line, which reaches a little past the last gate and may end in a beam
)

// ErrRun is wrapped by every error a run is refused with.
var ErrRun = errors.New("that run did not check out")

type point struct {
	t   float64 // s
	pos [3]float64
}

func refuse(f string, a ...any) error {
	return fmt.Errorf("%w: "+f, append([]any{ErrRun}, a...)...)
}

func (t Track) points() ([]point, error) {
	const each = 4
	if len(t.Path)%each != 0 {
		return nil, refuse("the path is cut short")
	}
	out := make([]point, 0, len(t.Path)/each)
	var at [each]int64
	for i := 0; i < len(t.Path); i += each {
		for k := range at {
			d := t.Path[i+k]
			if d > maxReach || d < -maxReach || k == 0 && d < 0 {
				return nil, refuse("point %d is out of range", i/each)
			}
			if at[k] += d; at[k] > maxReach || at[k] < -maxReach {
				return nil, refuse("point %d is out of range", i/each)
			}
		}
		out = append(out, point{float64(at[0]) * step, [3]float64{float64(at[1]) * unit, float64(at[2]) * unit, float64(at[3]) * unit}})
	}
	return out, nil
}

func distance(a, b [3]float64) float64 {
	return math.Hypot(math.Hypot(a[0]-b[0], a[1]-b[1]), a[2]-b[2])
}

// Check reports whether r could be a run of c: through START and every gate, clear of the beams, no faster than the drone flies, and
// in the time it claims. It stops casual fakes; a path made with care would pass.
func Check(c *lattice.Course, r Run) error {
	p, err := r.Track.points()
	if err != nil {
		return err
	}
	start, jumps := r.Track.Start, r.Track.Jumps
	if start < 1 || start > len(p)-3 || len(jumps) > maxJumps {
		return refuse("it has %d points, %d jumps and starts at %d", len(p), len(jumps), start)
	}
	ring, radius := c.Ring()
	if distance(p[0].pos, ring) > 8*radius {
		return refuse("it does not begin at the launch")
	}
	began, ok := throughStart(c, p[start], p[start+1])
	if !ok {
		return refuse("it misses START")
	}
	flown, took, timed := make([]bool, len(c.Targets)), 0.0, false
	lost := penalty * float64(len(jumps))
	for i := 1; i < len(p); i++ {
		a, b := p[i-1], p[i]
		if len(jumps) > 0 && jumps[0] == i && i > start+1 {
			jumps = jumps[1:]
			if !flownNear(p[:i], b.pos) {
				return refuse("the crash at point %d goes back to a place not flown", i)
			}
			continue
		}
		if distance(a.pos, b.pos) > maxSpeed*(b.t-a.t)+slack {
			return refuse("it is too fast at point %d", i)
		}
		if i <= start {
			continue
		}
		if hits(c, a.pos, b.pos) && (i < len(p)-1 || b.t-a.t > lastSteps*step) {
			return refuse("it goes through a beam or wall at point %d", i)
		}
		crossed := crossings(c, a, b, flown)
		if slices.Contains(flown, false) {
			continue
		}
		// The run ends at a gate once all are flown. The path goes on a little, maybe through another, so any that fits will do.
		for _, t := range crossed {
			took = t - began + lost
			timed = timed || math.Abs(took-r.Time) <= timeClose
		}
	}
	if len(jumps) != 0 {
		return refuse("its crashes are out of order")
	}
	if slices.Contains(flown, false) {
		return refuse("it misses a gate")
	}
	if !timed {
		return refuse("it took %.3f s and claims %.3f", took, r.Time)
	}
	return nil
}

// crossings marks the gates a to b goes through in flown, and gives the times.
func crossings(c *lattice.Course, a, b point, flown []bool) []float64 {
	var out []float64
	for k, g := range c.Targets {
		if t, ok := through(g, a, b); ok {
			out, flown[k] = append(out, t), true
		}
	}
	return out
}

func flownNear(before []point, pos [3]float64) bool {
	for _, q := range before {
		if distance(q.pos, pos) <= backClose {
			return true
		}
	}
	return false
}

// throughStart gives the time a to b goes through the START ring from the front.
func throughStart(c *lattice.Course, a, b point) (float64, bool) {
	ring, radius := c.Ring()
	sin, cos := math.Sincos(c.Start.H)
	side := func(p [3]float64) float64 { return (p[0]-ring[0])*sin - (p[2]-ring[2])*cos }
	from, to := side(a.pos), side(b.pos)
	if from >= 0 || to < 0 {
		return 0, false
	}
	t, at := between(a, b, from/(from-to))
	return t, distance(at, ring) <= radius+edge
}

// through gives the time a to b goes through g's opening, from either side.
func through(g lattice.Gate, a, b point) (float64, bool) {
	centre, axis := [3]float64{g.X, g.Y, g.Z}, int(g.Axis[0]-'x')
	from, to := a.pos[axis]-centre[axis], b.pos[axis]-centre[axis]
	if (from < 0) == (to < 0) {
		return 0, false
	}
	t, at := between(a, b, from/(from-to))
	u, v := lattice.OpeningAxes(axis)
	width, height := g.Opening()
	return t, math.Abs(at[u]-centre[u]) <= width/2+edge && math.Abs(at[v]-centre[v]) <= height/2+edge
}

func between(a, b point, k float64) (float64, [3]float64) {
	var at [3]float64
	for i := range at {
		at[i] = a.pos[i] + (b.pos[i]-a.pos[i])*k
	}
	return a.t + (b.t-a.t)*k, at
}

// hits reports whether the line from a to b goes more than skin into any of c's boxes. They all lie along the axes.
func hits(c *lattice.Course, a, b [3]float64) bool {
	for _, boxes := range [][]lattice.Box{c.Beams, c.Panels} {
		for _, x := range boxes {
			lo := [3]float64{x[0] - x[2] + skin, x[6] + skin, x[1] - x[3] + skin}
			hi := [3]float64{x[0] + x[2] - skin, x[7] - skin, x[1] + x[3] - skin}
			enter, leave := 0.0, 1.0
			for k := range 3 {
				d := b[k] - a[k]
				if d == 0 {
					if a[k] <= lo[k] || a[k] >= hi[k] {
						leave = -1
					}
					continue
				}
				t0, t1 := (lo[k]-a[k])/d, (hi[k]-a[k])/d
				enter, leave = max(enter, min(t0, t1)), min(leave, max(t0, t1))
			}
			if enter < leave {
				return true
			}
		}
	}
	return false
}
