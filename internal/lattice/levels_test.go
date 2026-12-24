package lattice

import (
	"errors"
	"slices"
	"testing"
)

func TestLevelsShareOneLayout(t *testing.T) {
	t.Parallel()
	faces := func(c *Course) []string {
		var out []string
		for _, g := range c.Targets {
			out = append(out, g.Face)
		}
		return append(append(out, "walls"), c.WallFaces...)
	}
	for seed := 1; seed <= 300; seed++ {
		c, err := Build(Params{Width: 4, Length: 3, Height: 2, Cell: CellSize{5, 4, 3}, Gate: 1.5, Gates: 9, Seed: seed, Struts: 80, Walls: 10})
		if err != nil {
			t.Fatal(err)
		}
		levels, err := Levels(c)
		if err != nil {
			t.Fatal(err)
		}
		for _, l := range levels {
			if !slices.Equal(faces(l.Course), faces(c)) || len(l.Beams) != len(c.Beams) {
				t.Fatalf("seed %d: level %s has another layout", seed, l.ID)
			}
		}
	}
}

func TestLevelSizes(t *testing.T) {
	t.Parallel()
	c, err := Build(Params{Size: 3, Cube: 4, Gate: 2, Gates: 9, Seed: 5})
	if err != nil {
		t.Fatal(err)
	}
	levels, err := Levels(c)
	if err != nil {
		t.Fatal(err)
	}
	want := []struct {
		id      string
		opening float64
	}{
		{"6m-100", 5.7}, {"6m-75", 4.5}, {"6m-50", 3},
		{"3m-100", 2.775}, {"3m-75", 2.25}, {"3m-50", 1.5},
		{"1m-100", 0.925}, {"1m-75", 0.75}, {"1m-50", 0.5},
	}
	for i, l := range levels {
		// A gate facing z, as the full-face opening is a little different on each axis.
		at := slices.IndexFunc(l.Targets, func(g Gate) bool { return g.Axis == "z" })
		width, _ := l.Targets[at].Opening()
		if l.ID != want[i].id || width < want[i].opening-1e-9 || width > want[i].opening+0.05 {
			t.Errorf("level %d is %s with %g m across, want %s with %g", i, l.ID, width, want[i].id, want[i].opening)
		}
	}
	if len(levels) != len(want) {
		t.Errorf("got %d levels, want %d", len(levels), len(want))
	}
}

func TestLevelsNeedAWayIn(t *testing.T) {
	t.Parallel()
	// Full-face gates can close a cell in; the same faces with square gates can't be flown.
	d := Design{Params: Params{Size: 2, Cell: CellSize{4, 4, 4}, FullFace: true, Seed: 1},
		GateFaces: []string{"x0.0.0", "x1.0.0", "y0.0.0", "y1.0.0", "z0.0.0", "z1.0.0"}}
	c, err := d.Build()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Levels(c); !errors.Is(err, ErrParams) {
		t.Errorf("got %v, want an ErrParams", err)
	}
}
