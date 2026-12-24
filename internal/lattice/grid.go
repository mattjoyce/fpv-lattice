package lattice

import (
	"fmt"
	"maps"
	"math"
)

// grid is a lattice's cells and faces, from the corner o (least x, y and z), lifted above the ground.
type grid struct {
	n           [3]int
	gate        float64
	fullFace    bool
	sides, half [3]float64
	o, span     [3]float64
	lift, scale float64
	faces       []face
}

// face is one face of a cell: the axis it faces along (0 x, 1 y, 2 z), its plane along that axis, and its cell along each of
// the other two axes, in axis order.
type face struct{ axis, plane, a, b int }

// others are the two other axes of each axis, in order.
var others = [3][2]int{{1, 2}, {0, 2}, {0, 1}}

func newGrid(p Params) grid {
	n := p.Dimensions()
	d := p.CellSides()
	span := [3]float64{float64(n[0]) * d[0], float64(n[1]) * d[1], float64(n[2]) * d[2]}
	s := scale(p.ShortSide())
	half := [3]float64{Beam / 2 * s, yBeam / 2 * s, zBeam / 2 * s}
	if p.BeamThickness != 0 {
		h := p.BeamThickness / 2
		half = [3]float64{h, h, h}
	}
	g := grid{n: n, sides: d, half: half, gate: p.Gate, fullFace: p.FullFace, span: span, lift: d[1], scale: s,
		o: [3]float64{-span[0] / 2, d[1], -Approach*s - span[2]}}
	g.faces = make([]face, 0, faceCount(n))
	// Keep the original face order: by axis, then plane, then a, then b.
	for axis, o := range others {
		for plane := range n[axis] + 1 {
			for a := range n[o[0]] {
				for b := range n[o[1]] {
					g.faces = append(g.faces, face{axis, plane, a, b})
				}
			}
		}
	}
	return g
}

func faceCount(n [3]int) int {
	x, y, z := n[0], n[1], n[2]
	return (x+1)*y*z + x*(y+1)*z + x*y*(z+1)
}

func (f face) id() string { return fmt.Sprintf("%c%d.%d.%d", "xyz"[f.axis], f.plane, f.a, f.b) }

// outer reports whether f is on the lattice's outside.
func (g grid) outer(f face) bool { return f.plane == 0 || f.plane == g.n[f.axis] }

// cells are the cells on each side of f, as [x, y, z] indices; a side outside the lattice is ok false.
func (g grid) cells(f face) (lo, hi [3]int, loOK, hiOK bool) {
	o := others[f.axis]
	lo[f.axis], hi[f.axis] = f.plane-1, f.plane
	lo[o[0]], lo[o[1]], hi[o[0]], hi[o[1]] = f.a, f.b, f.a, f.b
	return lo, hi, f.plane > 0, f.plane < g.n[f.axis]
}

// cellFace is the face of cell c on its low (side 0) or high (side 1) side along axis.
func cellFace(c [3]int, axis, side int) face {
	o := others[axis]
	return face{axis: axis, plane: c[axis] + side, a: c[o[0]], b: c[o[1]]}
}

func (g grid) faceOrder(seed uint32) []int {
	r := rng(seed)
	order := make([]int, len(g.faces))
	for i := range order {
		order[i] = i
	}
	for i := len(order) - 1; i > 0; i-- {
		j := int(r.next() * float64(i+1))
		order[i], order[j] = order[j], order[i]
	}
	return order
}

// pick draws k faces in the seed's order, keeping each only while every cell can still be reached from outside without
// crossing a gate. Thus either side of each gate can be flown to before any gate is flown.
func (g grid) pick(k int, seed uint32) ([]face, error) {
	gated := map[face]bool{}
	var out []face
	for _, i := range g.faceOrder(seed ^ 0x1a77ce) {
		f := g.faces[i]
		gated[f] = true
		if !g.fullFace && !g.open(gated) {
			delete(gated, f)
			continue
		}
		out = append(out, f)
		if len(out) == k {
			return out, nil
		}
	}
	return nil, fmt.Errorf("%w: only %d of %d gates fit", ErrParams, len(out), k)
}

// pickWalls fills a share of the non-gate faces in an independent seed order, preserving the same access as pick.
func (g grid) pickWalls(gates []face, percent int, seed uint32) []face {
	count := int(math.Round(float64((len(g.faces)-len(gates))*percent) / 100))
	if count == 0 {
		return nil
	}
	gated, blocked := map[face]bool{}, map[face]bool{}
	for _, f := range gates {
		gated[f] = true
		if !g.fullFace {
			blocked[f] = true
		}
	}
	walls := make([]face, 0, count)
	for _, i := range g.faceOrder(seed ^ 0x7a115) {
		f := g.faces[i]
		if gated[f] {
			continue
		}
		blocked[f] = true
		if !g.open(blocked) {
			delete(blocked, f)
			continue
		}
		walls = append(walls, f)
		if len(walls) == count {
			break
		}
	}
	return walls
}

// open reports whether every cell can be reached from outside the lattice without crossing any blocked face.
func (g grid) open(blocked map[face]bool) bool {
	n := g.n
	seen := make([]bool, n[0]*n[1]*n[2])
	idx := func(c [3]int) int { return (c[0]*n[1]+c[1])*n[2] + c[2] }
	var queue [][3]int
	visit := func(c [3]int) {
		if !seen[idx(c)] {
			seen[idx(c)] = true
			queue = append(queue, c)
		}
	}
	for _, f := range g.faces {
		if !g.outer(f) || blocked[f] {
			continue
		}
		lo, hi, loOK, _ := g.cells(f)
		if loOK {
			visit(lo)
		} else {
			visit(hi)
		}
	}
	for len(queue) > 0 {
		c := queue[0]
		queue = queue[1:]
		for axis := range 3 {
			for side := range 2 {
				d := c
				d[axis] += 2*side - 1
				if d[axis] < 0 || d[axis] >= n[axis] || blocked[cellFace(c, axis, side)] {
					continue
				}
				visit(d)
			}
		}
	}
	for _, s := range seen {
		if !s {
			return false
		}
	}
	return true
}

// box is the axis-aligned box from lo to hi.
func box(lo, hi [3]float64) Box {
	return Box{(lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2, (hi[0] - lo[0]) / 2, (hi[2] - lo[2]) / 2, 1, 0, lo[1], hi[1]}
}

// strut is one cube edge, from vertex at to the next vertex along axis.
type strut struct {
	at   [3]int
	axis int
}

func (s strut) end() [3]int {
	p := s.at
	p[s.axis]++
	return p
}

func (g grid) isLeg(p [3]int) bool {
	return p[1] == 0 && (p[0] == 0 || p[0] == g.n[0]) && (p[2] == 0 || p[2] == g.n[2])
}

func frameStruts(faces []face) map[strut]bool {
	frames := map[strut]bool{}
	for _, f := range faces {
		axes := others[f.axis]
		a, b := axes[0], axes[1]
		var p [3]int
		p[f.axis], p[a], p[b] = f.plane, f.a, f.b
		for i, axis := range axes {
			for step := range 2 {
				q := p
				q[axes[1-i]] += step
				frames[strut{q, axis}] = true
			}
		}
	}
	return frames
}

// keepStruts keeps the gate frames, then joins the grid to the four legs in seeded order.
// The remaining edges fill the requested share in that same order. Wall frames and their supports are added to that scaffold.
func (g grid) keepStruts(gates, walls []face, percent int, seed uint32) map[strut]bool {
	if percent == FullStruts {
		return nil
	}
	nx, ny, nz := g.n[0]+1, g.n[1]+1, g.n[2]+1
	root := nx * ny * nz
	parent := make([]int, root+1)
	for i := range parent {
		parent[i] = i
	}
	id := func(p [3]int) int { return (p[0]*ny+p[1])*nz + p[2] }
	find := func(i int) int {
		for parent[i] != i {
			parent[i] = parent[parent[i]]
			i = parent[i]
		}
		return i
	}
	join := func(s strut) bool {
		a, b := find(id(s.at)), find(id(s.end()))
		parent[a] = b
		return a != b
	}
	frames := frameStruts(gates)
	for s := range frames {
		join(s)
	}
	for _, x := range []int{0, g.n[0]} {
		for _, z := range []int{0, g.n[2]} {
			parent[find(id([3]int{x, 0, z}))] = root
		}
	}
	order := g.strutOrder(seed)
	kept := maps.Clone(frames)
	for _, s := range order {
		if join(s) {
			kept[s] = true
		}
	}
	target := int(math.Round(float64(len(order)*percent) / 100))
	extra := frameStruts(walls)
	if len(kept) > target {
		g.trimStruts(kept, frames, extra, order, target)
	}
	for _, s := range order {
		if len(kept) >= target {
			break
		}
		kept[s] = true
	}
	maps.Copy(kept, extra)
	return kept
}

func (g grid) strutOrder(seed uint32) []strut {
	n := g.n
	order := make([]strut, 0, n[0]*(n[1]+1)*(n[2]+1)+(n[0]+1)*n[1]*(n[2]+1)+(n[0]+1)*(n[1]+1)*n[2])
	for x := range n[0] + 1 {
		for y := range n[1] + 1 {
			for z := range n[2] + 1 {
				p := [3]int{x, y, z}
				for axis := range 3 {
					if p[axis] < n[axis] {
						order = append(order, strut{p, axis})
					}
				}
			}
		}
	}
	r := rng(seed ^ 0x57a075)
	for i := len(order) - 1; i > 0; i-- {
		j := int(r.next() * float64(i+1))
		order[i], order[j] = order[j], order[i]
	}
	return order
}

// At low density with many frames, trim unused branches of the spanning scaffold to fit the budget.
func (g grid) trimStruts(kept, frames, extra map[strut]bool, order []strut, target int) {
	// Save a trimmed edge if its leaf supports a wall frame, then carry that need inward towards a leg.
	load := map[[3]int]bool{}
	for s := range extra {
		load[s.at], load[s.end()] = true, true
	}
	degree := map[[3]int]int{}
	for s := range kept {
		degree[s.at]++
		degree[s.end()]++
	}
	tip := func(p [3]int) bool { return degree[p] == 1 && !g.isLeg(p) }
	for len(kept) > target {
		before := len(kept)
		for _, s := range order {
			if kept[s] && !frames[s] && (tip(s.at) || tip(s.end())) {
				if tip(s.at) && load[s.at] || tip(s.end()) && load[s.end()] {
					extra[s] = true
					load[s.at], load[s.end()] = true, true
				}
				delete(kept, s)
				degree[s.at]--
				degree[s.end()]--
				if len(kept) == target {
					return
				}
			}
		}
		if len(kept) == before {
			return
		}
	}
}

// beams turns runs of kept edges into solid boxes, so neighbouring collinear edges have no seams.
// Full runs retain the geometry and box order of the original generator.
func (g grid) beams(keep map[strut]bool) []Box {
	var out []Box
	n := g.n
	for _, axis := range []int{0, 2, 1} {
		a, b := others[axis][0], others[axis][1]
		half := g.half[axis]
		for i := 0; i <= n[a]; i++ {
			for j := 0; j <= n[b]; j++ {
				var p [3]int
				p[a], p[b] = i, j
				leg := axis == 1 && g.isLeg(p)
				add := func(first, last int) {
					var lo, hi [3]float64
					for k := range 3 {
						c := g.o[k] + float64(p[k])*g.sides[k]
						lo[k], hi[k] = c-half, c+half
					}
					lo[axis] = g.o[axis] + float64(first)*g.sides[axis] - half
					hi[axis] = g.o[axis] + float64(last)*g.sides[axis] + half
					if leg && first == 0 {
						lo[axis] = 0
					}
					out = append(out, box(lo, hi))
				}
				start := -1
				if leg {
					start = 0
				}
				for k := 0; k <= n[axis]; k++ {
					p[axis] = k
					if k < n[axis] && (keep == nil || keep[strut{p, axis}]) {
						if start < 0 {
							start = k
						}
					} else if start >= 0 {
						add(start, k)
						start = -1
					}
				}
			}
		}
	}
	return out
}

func (g grid) faceCentre(f face) [3]float64 {
	oa := others[f.axis]
	var c [3]float64
	c[f.axis] = g.o[f.axis] + float64(f.plane)*g.sides[f.axis]
	c[oa[0]] = g.o[oa[0]] + (float64(f.a)+0.5)*g.sides[oa[0]]
	c[oa[1]] = g.o[oa[1]] + (float64(f.b)+0.5)*g.sides[oa[1]]
	return c
}

func (g grid) panelAt(f face) Box {
	lo, hi := g.faceCentre(f), g.faceCentre(f)
	for axis := range 3 {
		half := g.sides[axis] / 2
		if axis == f.axis {
			half = panel / 2 * g.scale
		}
		lo[axis] -= half
		hi[axis] += half
	}
	return box(lo, hi)
}

// gateAt places the opening at the face centre, with the normal along its axis.
func (g grid) gateAt(f face) Gate {
	c := g.faceCentre(f)
	var nrm [3]float64
	nrm[f.axis] = 1
	gate := Gate{Face: f.id(), Axis: string("xyz"[f.axis]), X: c[0], Y: c[1], Z: c[2], Normal: nrm, Size: g.gate,
		Outer: g.outer(f), Where: g.where(f)}
	if g.fullFace {
		width, height := OpeningAxes(f.axis)
		gate.Width = g.sides[width] - 2*g.half[height]
		gate.Height = g.sides[height] - 2*g.half[width]
	}
	return gate
}

// where is a word for a face's place: which outside face of the lattice it is on, or inside.
func (g grid) where(f face) string {
	if !g.outer(f) {
		return "inside"
	}
	hi := f.plane == g.n[f.axis]
	switch f.axis {
	case 0:
		return map[bool]string{false: "left side", true: "right side"}[hi]
	case 1:
		return map[bool]string{false: "underside", true: "top"}[hi]
	}
	return map[bool]string{false: "back", true: "front"}[hi]
}

// rng is mulberry32: a small, fixed generator, so a seed gives the same lattice on every platform.
type rng uint32

func (r *rng) next() float64 {
	*r += 0x6d2b79f5
	t := uint32(*r)
	t = (t ^ (t >> 15)) * (t | 1)
	t ^= t + (t^(t>>7))*(t|61)
	return float64(t^(t>>14)) / 4294967296
}
