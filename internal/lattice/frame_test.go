package lattice

import (
	"encoding/json"
	"errors"
	"math"
	"reflect"
	"testing"
)

func TestFrameParams(t *testing.T) {
	t.Parallel()
	frame := Params{Size: 1, Cell: [3]float64{0.5, 10, 1}, BeamThickness: 0.0095, FullFace: true, Gates: 6, Seed: 1}
	if err := frame.Check(); err != nil {
		t.Fatal(err)
	}
	if !frame.SupportsVersion(versionFrame) {
		t.Fatal("set frame must use the frame generator")
	}
	for v := versionOpen; v <= versionSmall; v++ {
		if frame.SupportsVersion(v) {
			t.Fatalf("frame accepted legacy version %d", v)
		}
	}
	for _, alter := range []func(*Params){
		func(p *Params) { p.Cube = 1 },
		func(p *Params) { p.Cell[1] = 10.5 },
		func(p *Params) { p.Cell[1] = 9.9 },
		func(p *Params) { p.Cell[0] = 0.4 },
		func(p *Params) { p.Cell[2] = 0 },
		func(p *Params) { p.BeamThickness = 0.004 },
		func(p *Params) { p.BeamThickness = 0.301 },
		func(p *Params) { p.BeamThickness = math.NaN() },
		func(p *Params) { p.Gate = 0.2 },
		func(p *Params) { p.Gates = 7 },
	} {
		bad := frame
		alter(&bad)
		if err := bad.Check(); !errors.Is(err, ErrParams) {
			t.Errorf("Check(%+v) = %v, want ErrParams", bad, err)
		}
	}
}

func TestCellSizeJSON(t *testing.T) {
	t.Parallel()
	for _, raw := range []string{`[]`, `[0.5,1]`, `[0.5,1,1,2]`, `[0,0,0]`, `[null,1,2]`} {
		var cell CellSize
		if err := json.Unmarshal([]byte(raw), &cell); !errors.Is(err, ErrParams) {
			t.Errorf("cell %s decoded as %v with error %v", raw, cell, err)
		}
	}
}

func TestFullFaceOpenings(t *testing.T) {
	t.Parallel()
	// Unequal sides distinguish all three orientations, including a horizontal gate's two sides.
	p := Params{Size: 1, Cell: [3]float64{0.5, 1.5, 1}, BeamThickness: 0.0095, FullFace: true, Gates: 6, Seed: 1}
	c := mustBuild(t, p)
	if c.Version != versionFrame || c.Lift != 1 || c.Bounds != [6]float64{-0.25, 0, -4, 0.25, 2, -2.5} ||
		len(c.Beams) != 12 || len(c.Panels) != 0 || len(c.Targets) != 6 {
		t.Fatalf("unexpected frame: %+v", c)
	}
	for _, b := range c.Beams {
		if thickness := min(2*b[2], 2*b[3], b[7]-b[6]); math.Abs(thickness-p.BeamThickness) > 1e-12 {
			t.Errorf("beam thickness = %g, want %g", thickness, p.BeamThickness)
		}
	}
	planes := map[string][4]float64{
		"x": {1.5, 1, -0.25, 0.25},
		"y": {0.5, 1.5, 1, 2},
		"z": {0.5, 1, -4, -2.5},
	}
	seen := map[string]bool{}
	for _, g := range c.Targets {
		want := planes[g.Axis]
		w, h := g.Opening()
		coord := g.X*g.Normal[0] + g.Y*g.Normal[1] + g.Z*g.Normal[2]
		if w != want[0]-p.BeamThickness || h != want[1]-p.BeamThickness ||
			coord != want[2] && coord != want[3] || !g.Outer || g.Size != 0 || seen[g.Face] {
			t.Errorf("gate %+v: want opening %g × %g on either plane %v", g, want[0]-p.BeamThickness, want[1]-p.BeamThickness, want[2:])
		}
		seen[g.Face] = true
	}
	p.BeamThickness = 0
	scaled := mustBuild(t, p)
	for _, g := range scaled.Targets {
		if g.Axis == "z" && (g.Width != 0.5-yBeam*scale(0.5) || g.Height != 1-Beam*scale(0.5)) {
			t.Errorf("gate %+v does not meet the scaled beam edges", g)
		}
	}
	p.FullFace, p.Gates, p.Gate = false, 5, 0.2
	for _, g := range mustBuild(t, p).Targets {
		if w, h := g.Opening(); w != p.Gate || h != p.Gate {
			t.Errorf("square opening is %g × %g, want %g square", w, h, p.Gate)
		}
	}
}

func TestEqualCellSidesUseTheCubeGeometry(t *testing.T) {
	t.Parallel()
	for _, side := range []float64{1, 4, 6} {
		old := Params{Width: 2, Length: 4, Height: 2, Cube: side, Gate: MinGateFor(side), Gates: 6, Seed: 4242, Walls: 15, Struts: 60}
		want := mustBuild(t, old)
		old.Cell, old.Cube = [3]float64{side, side, side}, 0
		got := mustBuild(t, old)
		if got.Version != versionFrame {
			t.Fatalf("equal cell sides used version %d", got.Version)
		}
		got.Version, got.Params = want.Version, want.Params
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%g m set sides changed the cube geometry", side)
		}
	}
}
