package lattice

import (
	"errors"
	"reflect"
	"slices"
	"testing"
)

func design(p Params) (Design, *Course) {
	c, err := Build(p)
	if err != nil {
		return Design{}, nil
	}
	d := Design{Params: p, WallFaces: c.WallFaces}
	for _, g := range c.Targets {
		d.GateFaces = append(d.GateFaces, g.Face)
	}
	return d, c
}

// Naming the faces the seed chose must give the same course, so a saved course can be opened and adjusted from where it was.
func TestDesignRebuildsTheSeedsCourse(t *testing.T) {
	t.Parallel()
	for seed := 1; seed <= 40; seed++ {
		for _, full := range []bool{false, true} {
			p := Params{Width: 4, Length: 3, Height: 2, Cell: CellSize{4, 5, 3}, Gate: 1.5, Gates: 9, Seed: seed, Struts: 80, Walls: 20, FullFace: full}
			d, want := design(p.Fit())
			if want == nil {
				t.Fatalf("seed %d did not build", seed)
			}
			got, err := d.Build()
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("seed %d, full %t: the named faces built another course", seed, full)
			}
		}
	}
}

func TestDesignAdjusts(t *testing.T) {
	t.Parallel()
	d, _ := design(Params{Size: 3, Cube: 5, Gate: 2, Gates: 6, Seed: 5, Struts: 100})
	var free string
	for _, f := range d.Faces() {
		if !slices.Contains(d.GateFaces, f.Face) {
			free = f.Face
			break
		}
	}
	d.GateFaces = append(d.GateFaces[1:], free)
	c, err := d.Build()
	if err != nil {
		t.Fatal(err)
	}
	if n := len(c.Targets); n != 6 || c.Gates != 6 || c.Targets[5].Face != free {
		t.Fatalf("got %d gates, last on %s; want 6, last on %s", n, c.Targets[5].Face, free)
	}
}

func TestDesignRefuses(t *testing.T) {
	t.Parallel()
	one := Params{Size: 1, Cube: 5, Gate: 2, Seed: 1, Struts: 100}
	all := []string{"x0.0.0", "x1.0.0", "y0.0.0", "y1.0.0", "z0.0.0", "z1.0.0"}
	full := one
	full.FullFace, full.Gate = true, 0
	for name, d := range map[string]Design{
		"a sealed cell":   {Params: one, GateFaces: all[:5], WallFaces: all[5:]},
		"an unknown face": {Params: one, GateFaces: append([]string{"x9.0.0"}, all[1:4]...)},
		"a repeated face": {Params: one, GateFaces: append([]string{all[1]}, all[1:4]...)},
		"a gated wall":    {Params: one, GateFaces: all[:4], WallFaces: all[:1]},
		"three gates":     {Params: one, GateFaces: all[:3]},
		"walls alone":     {Params: Params{Size: 1, Cube: 5, Gate: 2, Gates: 4, Seed: 1}, WallFaces: all[:1]},
	} {
		if _, err := d.Build(); !errors.Is(err, ErrParams) {
			t.Errorf("%s: got %v, want ErrParams", name, err)
		}
	}
	if _, err := (Design{Params: full, GateFaces: all}).Build(); err != nil {
		t.Errorf("a cell with six full-face gates: %v", err)
	}
}

func TestFitAlwaysBuilds(t *testing.T) {
	t.Parallel()
	for _, cell := range []CellSize{{0.5, 0.5, 0.5}, {1, 2, 1.5}, {4, 4, 4}, {10, 6, 3.5}} {
		for _, gate := range []float64{0, 0.33, 2.6, 99} {
			for size := MinSize; size <= MaxSize; size++ {
				p := Params{Size: size, Cell: cell, BeamThickness: 0.02, Gate: gate, Gates: 20, Seed: 3}.Fit()
				if _, err := Build(p); err != nil {
					t.Errorf("%v cells, %g m gate: %v", cell, gate, err)
				}
			}
		}
	}
}
