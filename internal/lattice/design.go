package lattice

import (
	"fmt"
	"math"
)

// Design is a lattice as its maker leaves it: the Params, and the faces when they were adjusted by hand.
// With no GateFaces the seed places the gates and walls. With them, the seed only chooses which struts are left out.
type Design struct {
	Params
	GateFaces []string `json:"gate_faces,omitempty"`
	WallFaces []string `json:"wall_faces,omitempty"`
}

// Face is one place a gate or wall can go: its name, axis, plane along that axis, centre and sides.
type Face struct {
	Face   string  `json:"face"`
	Axis   string  `json:"axis"`
	Plane  int     `json:"plane"`
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Z      float64 `json:"z"`
	Width  float64 `json:"width"`
	Height float64 `json:"height"`
}

// Fit moves the gate size and count to the nearest ones the cells and beams allow. Check still has the last word.
func (p Params) Fit() Params {
	n := p.Dimensions()
	for _, cells := range n {
		if cells < MinSize || cells > MaxSize {
			return p
		}
	}
	p.Gates = max(MinGates, min(p.Gates, MaxGates, FaceCapacity(n[0], n[2], n[1], p.FullFace)))
	if p.FullFace {
		p.Gate = 0
		return p
	}
	if lo, hi, grid := p.GateLimits(); hi >= lo {
		steps := math.Round(1 / grid)
		p.Gate = min(hi, max(lo, math.Round(p.Gate*steps)/steps))
	}
	return p
}

// Build makes the lattice d describes.
func (d Design) Build() (*Course, error) {
	if len(d.GateFaces) == 0 {
		if len(d.WallFaces) != 0 {
			return nil, fmt.Errorf("%w: placed walls need placed gates", ErrParams)
		}
		return Build(d.Params)
	}
	p := d.Params
	p.Gates = len(d.GateFaces)
	if err := p.Check(); err != nil {
		return nil, err
	}
	p = p.Canonical()
	g := newGrid(p)
	used := map[face]bool{}
	gates, err := g.named(d.GateFaces, used)
	if err != nil {
		return nil, err
	}
	walls, err := g.named(d.WallFaces, used)
	if err != nil {
		return nil, err
	}
	blocked := map[face]bool{}
	for _, f := range walls {
		blocked[f] = true
	}
	if !g.fullFace {
		for _, f := range gates {
			blocked[f] = true
		}
	}
	if !g.open(blocked) {
		return nil, fmt.Errorf("%w: that closes off a cell; every cell needs a way in that is not a wall or a square gate", ErrParams)
	}
	return g.course(p, gates, walls), nil
}

// named finds the faces called ids, marking each in used and refusing one that is already there.
func (g grid) named(ids []string, used map[face]bool) ([]face, error) {
	byID := make(map[string]face, len(g.faces))
	for _, f := range g.faces {
		byID[f.id()] = f
	}
	out := make([]face, 0, len(ids))
	for _, id := range ids {
		f, ok := byID[id]
		if !ok {
			return nil, fmt.Errorf("%w: there is no face %q in this lattice", ErrParams, id)
		}
		if used[f] {
			return nil, fmt.Errorf("%w: face %s is used twice", ErrParams, id)
		}
		used[f] = true
		out = append(out, f)
	}
	return out, nil
}

// Faces lists every face of p's lattice. p must pass Check.
func (p Params) Faces() []Face {
	g := newGrid(p)
	out := make([]Face, 0, len(g.faces))
	for _, f := range g.faces {
		c := g.faceCentre(f)
		width, height := openingAxes(f.axis)
		out = append(out, Face{Face: f.id(), Axis: string("xyz"[f.axis]), Plane: f.plane, X: c[0], Y: c[1], Z: c[2],
			Width: g.sides[width], Height: g.sides[height]})
	}
	return out
}

// openingAxes are the world axes an opening's width and height lie along, on a face facing axis.
func openingAxes(axis int) (width, height int) {
	switch axis {
	case 0:
		return 2, 1
	case 1:
		return 0, 2
	}
	return 0, 1
}
