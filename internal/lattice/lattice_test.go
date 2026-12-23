package lattice

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"reflect"
	"testing"
)

const legacyMinSize = 3

func mustBuild(t *testing.T, p Params) *Course {
	t.Helper()
	c, err := Build(p)
	if err != nil {
		t.Fatalf("Build(%+v): %v", p, err)
	}
	return c
}

func TestBuildIsDeterministicBySeed(t *testing.T) {
	t.Parallel()
	p := Params{Size: 4, Cube: 6, Gate: 2.5, Gates: 12, Seed: 4242}
	a, _ := json.Marshal(mustBuild(t, p))
	b, _ := json.Marshal(mustBuild(t, p))
	if string(a) != string(b) {
		t.Fatal("the same params built two different lattices")
	}
	p.Seed++
	c, _ := json.Marshal(mustBuild(t, p))
	if string(a) == string(c) {
		t.Fatal("another seed built the same lattice")
	}
	// The gate size moves no face: Easier and Harder keep the gates where they were.
	p.Seed--
	p.Gate = 3
	d := mustBuild(t, p)
	for i, g := range mustBuild(t, Params{Size: 4, Cube: 6, Gate: 2.5, Gates: 12, Seed: 4242}).Targets {
		if d.Targets[i].Face != g.Face {
			t.Fatalf("gate %d moved from %s to %s when only the opening changed", i, g.Face, d.Targets[i].Face)
		}
	}
}

// sweep builds every size and gate count on a run of seeds and hands each lattice to check.
func sweep(t *testing.T, check func(t *testing.T, c *Course)) {
	t.Helper()
	for size := legacyMinSize; size <= MaxSize; size++ {
		for _, cube := range []float64{MinCube, 4, 6.5, MaxCube} {
			for gates := MinGates; gates <= MaxGates; gates += 4 {
				for seed := 1; seed <= 12; seed++ {
					gate := MaxGate(cube)
					if seed%2 == 0 {
						gate = MinGateFor(cube)
					}
					check(t, mustBuild(t, Params{Size: size, Cube: cube, Gate: gate, Gates: gates, Seed: seed}))
				}
			}
		}
	}
}

func TestGatesAreDistinctFacesOfTheLattice(t *testing.T) {
	t.Parallel()
	sweep(t, func(t *testing.T, c *Course) {
		t.Helper()
		if len(c.Targets) != c.Gates {
			t.Fatalf("%+v: %d gates, want %d", c.Params, len(c.Targets), c.Gates)
		}
		seen := map[string]bool{}
		for _, g := range c.Targets {
			if seen[g.Face] {
				t.Fatalf("%+v: face %s gated twice", c.Params, g.Face)
			}
			seen[g.Face] = true
			if !onLattice(c, g) {
				t.Fatalf("%+v: gate %s is not on a face of the lattice", c.Params, g.Face)
			}
		}
	})
}

// onLattice reports whether a gate's centre is a face centre: on a plane along its axis, half a cube into a cell along the others.
func onLattice(c *Course, g Gate) bool {
	p := [3]float64{g.X, g.Y, g.Z}
	o := [3]float64{c.Bounds[0], c.Lift, c.Bounds[2]}
	n := c.Dimensions()
	for axis := range 3 {
		k := (p[axis] - o[axis]) / c.Cube
		high := n[axis]
		if axis != int(g.Axis[0]-'x') {
			k -= 0.5
			high--
		}
		if math.Abs(k-math.Round(k)) > 1e-9 || k < -1e-9 || k > float64(high)+1e-9 {
			return false
		}
	}
	return g.Normal[int(g.Axis[0]-'x')] == 1
}

// An opening, and half a cube either side of it, stay clear of the scaffold.
func TestGateOpeningsClearTheBeams(t *testing.T) {
	t.Parallel()
	sweep(t, func(t *testing.T, c *Course) {
		t.Helper()
		for _, g := range c.Targets {
			if g.Size != c.Gate || g.Size > MaxGate(c.Cube) {
				t.Fatalf("%+v: gate %s has an opening of %.2f m", c.Params, g.Face, g.Size)
			}
			axis := int(g.Axis[0] - 'x')
			ctr := [3]float64{g.X, g.Y, g.Z}
			var lo, hi [3]float64
			for k := range 3 {
				half := g.Size / 2
				if k == axis {
					half = c.Cube/2 - yBeam*scale(c.Cube)
				}
				lo[k], hi[k] = ctr[k]-half+1e-6, ctr[k]+half-1e-6
			}
			for _, s := range c.Beams {
				if a, b := extent(s); overlaps(a, b, lo, hi) {
					t.Fatalf("%+v: a beam stands in gate %s's opening: %v", c.Params, g.Face, s)
				}
			}
		}
	})
}

func extent(b Box) (lo, hi [3]float64) {
	return [3]float64{b[0] - b[2], b[6], b[1] - b[3]}, [3]float64{b[0] + b[2], b[7], b[1] + b[3]}
}

func overlaps(alo, ahi, blo, bhi [3]float64) bool {
	for k := range 3 {
		if ahi[k] <= blo[k] || bhi[k] <= alo[k] {
			return false
		}
	}
	return true
}

func TestEveryGateIsReachableFromOutside(t *testing.T) {
	t.Parallel()
	sweep(t, checkReachability)
}

func TestFortyPercentWallsLeaveEveryCellAndGateReachable(t *testing.T) {
	t.Parallel()
	for size := legacyMinSize; size <= MaxSize; size++ {
		for seed := 1; seed <= 32; seed++ {
			p := Params{Size: size, Cube: 6.5, Gate: 2.5, Gates: MinGates + seed%(MaxGates-MinGates+1), Seed: seed, Struts: MinStruts}
			plain := mustBuild(t, p)
			p.Walls = 15
			light := mustBuild(t, p)
			p.Walls = MaxWalls
			c := mustBuild(t, p)
			want := int(math.Round(float64((3*(size+1)*size*size-p.Gates)*p.Walls) / 100))
			if len(c.Panels) != want || !reflect.DeepEqual(c.Panels[:len(light.Panels)], light.Panels) {
				t.Fatalf("%+v: want %d panels with the 15%% draw as a prefix, got %d", p, want, len(c.Panels))
			}
			if !reflect.DeepEqual(c.Targets, plain.Targets) {
				t.Fatalf("%+v: walls moved the gates", p)
			}
			checkReachability(t, c)
			checkSparseGeometry(t, c)
			for _, pt := range strutCentres(c) {
				if hasBeam(plain.Beams, pt) && !hasBeam(c.Beams, pt) {
					t.Fatalf("%+v: walls removed a beam at %v", p, pt)
				}
			}
		}
	}
}

// Walk the cells from outside using the actual gate and panel centres.
func checkReachability(t *testing.T, c *Course) {
	t.Helper()
	n, L := c.Dimensions(), c.Cube
	cells := n[0] * n[1] * n[2]
	o := [3]float64{c.Bounds[0], c.Lift, c.Bounds[2]}
	blocked := map[[3]float64]bool{}
	for _, g := range c.Targets {
		blocked[[3]float64{g.X, g.Y, g.Z}] = true
	}
	for _, p := range c.Panels {
		centre := [3]float64{p[0], (p[6] + p[7]) / 2, p[1]}
		if blocked[centre] {
			t.Fatalf("%+v: panel at %v shares a face with a gate or another panel", c.Params, centre)
		}
		blocked[centre] = true
	}
	centre := func(cell [3]int) [3]float64 {
		return [3]float64{o[0] + (float64(cell[0])+.5)*L, o[1] + (float64(cell[1])+.5)*L, o[2] + (float64(cell[2])+.5)*L}
	}
	inside := func(cell [3]int) bool {
		return cell[0] >= 0 && cell[0] < n[0] && cell[1] >= 0 && cell[1] < n[1] && cell[2] >= 0 && cell[2] < n[2]
	}
	seen := map[[3]int]bool{}
	var queue [][3]int
	for i := range cells {
		cell := [3]int{i / (n[1] * n[2]), i / n[2] % n[1], i % n[2]}
		for axis := range 3 {
			for _, d := range []int{-1, 1} {
				next := cell
				next[axis] += d
				f := centre(cell)
				f[axis] += float64(d) * L / 2
				if !inside(next) && !blocked[f] && !seen[cell] {
					seen[cell] = true
					queue = append(queue, cell)
				}
			}
		}
	}
	for len(queue) > 0 {
		cell := queue[0]
		queue = queue[1:]
		for axis := range 3 {
			for _, d := range []int{-1, 1} {
				next := cell
				next[axis] += d
				f := centre(cell)
				f[axis] += float64(d) * L / 2
				if inside(next) && !seen[next] && !blocked[f] {
					seen[next] = true
					queue = append(queue, next)
				}
			}
		}
	}
	if len(seen) != cells {
		t.Fatalf("%+v: only %d of %d cells are reachable", c.Params, len(seen), cells)
	}
	for _, g := range c.Targets {
		axis := int(g.Axis[0] - 'x')
		for _, d := range []float64{-1, 1} {
			p := [3]float64{g.X, g.Y, g.Z}
			p[axis] += d * L / 2
			var cell [3]int
			for k := range 3 {
				cell[k] = int(math.Floor((p[k] - o[k]) / L))
			}
			if inside(cell) && !seen[cell] {
				t.Fatalf("%+v: gate %s cannot be reached from its %+.0f side without flying another gate", c.Params, g.Face, d)
			}
		}
	}
}

func TestLegacyCoursesRebuildBitForBit(t *testing.T) {
	t.Parallel()
	// Complete JSON courses from v0.76.0 (open), v0.79.0 (walled), v0.80.0 (non-cube) and v0.81.0 (small).
	for _, tc := range []struct {
		p   Params
		sha string
	}{
		{Params{Size: 4, Cube: 6, Gate: 2.5, Gates: 8, Seed: 4242}, "4ff5de9298af93609dc08dfadcb2df8a90b6289c2d3968f017072387292fc4d6"},
		{Params{Size: 3, Cube: 4, Gate: 2, Gates: 20, Seed: 77, Struts: 60}, "09032e025fa2a88752e09b8d14d560b8da7c1a399086d0f229f20d9c658fff3c"},
		{Params{Size: 6, Cube: 6.5, Gate: 2.5, Gates: 20, Seed: 207, Struts: 70}, "771d023d8eb218b3d8483831d8d83cb15a31a5d3d1b6388bbcf8727f729c1509"},
		{Params{Size: 4, Cube: 6, Gate: 2.5, Gates: 6, Seed: 4242, Struts: 60, Walls: 15}, "71b38f280ad0ac2e4595ceadb533d0ee895d85ee7a47f712c3592c0c6ec99f04"},
		{Params{Size: 3, Cube: 4, Gate: 2, Gates: 20, Seed: 77, Struts: 60, Walls: 40}, "76981f05aeff75058314481686f4a742861a99fa01027c12141b408768c3f36f"},
		{Params{Width: 2, Length: 4, Height: 2, Cube: 6, Gate: 2.5, Gates: 6, Seed: 4242, Struts: 60, Walls: 15}, "02667b0e92e25a9fe77f79a030944046524d3371e6fd5bdf7e1338e3a48a11de"},
		{Params{Width: 1, Length: 6, Height: 1, Cube: 6, Gate: 2.5, Gates: 6, Seed: 4242, Struts: 60, Walls: 15}, "462d73786e328c004faac997a91f684d7a66d8ee36e52c31043066ff80b0eef8"},
		{Params{Size: 3, Cube: 1, Gate: 0.4, Gates: 6, Seed: 4242, Walls: 15}, "653c86aca764b576168b7e224abb55a4adc8273648688ebabfa7e98d2be9a481"},
		{Params{Width: 1, Length: 6, Height: 1, Cube: 1.5, Gate: 0.6, Gates: 6, Seed: 77, Struts: 60, Walls: 15}, "0db11fac456bbd23cd0d1dedab26d71b8390dc8b2dd1c9a4a78900fc16111aae"},
	} {
		legacy := func(p Params) *Course {
			c := mustBuild(t, p)
			c.WallFaces = nil // newer than these records
			return c
		}
		got, err := json.Marshal(legacy(tc.p))
		if err != nil {
			t.Fatal(err)
		}
		if sum := fmt.Sprintf("%x", sha256.Sum256(got)); sum != tc.sha {
			t.Fatalf("%+v: course hash %s, want %s", tc.p, sum, tc.sha)
		}
		if tc.p.Size == 0 {
			continue
		}
		explicit := tc.p
		explicit.Size, explicit.Width, explicit.Length, explicit.Height = 0, tc.p.Size, tc.p.Size, tc.p.Size
		raw, err := json.Marshal(legacy(explicit))
		if err != nil || string(raw) != string(got) {
			t.Fatalf("%+v: explicit dimensions changed a cube course: %v", explicit, err)
		}
	}
}

func TestLatticeStandsOffTheGroundAheadOfTheStart(t *testing.T) {
	t.Parallel()
	c := mustBuild(t, Params{Size: 3, Cube: 4, Gate: 2, Gates: 6, Seed: 7})
	if c.Lift < MinCube || c.Bounds[1] != 0 || c.Bounds[5] != -Approach || c.Top() != c.Lift+3*4 {
		t.Fatalf("lift %.1f, bounds %v", c.Lift, c.Bounds)
	}
	legs := 0
	for _, b := range c.Beams {
		if b[6] == 0 {
			legs++
		}
	}
	if legs != 4 || len(c.Beams) != 3*4*4 || c.Struts != FullStruts {
		t.Fatalf("%d beams with %d legs, want 48 with 4", len(c.Beams), legs)
	}
}

func TestCheckRefusesParamsOutOfRange(t *testing.T) {
	t.Parallel()
	good := Params{Size: 4, Cube: 6, Gate: 2.5, Gates: 10, Seed: 1}
	if err := good.Check(); err != nil {
		t.Fatal(err)
	}
	for name, edit := range map[string]func(*Params){
		"size small": func(p *Params) { p.Size = -1 }, "size big": func(p *Params) { p.Size = 7 },
		"both formats":        func(p *Params) { p.Width = 1 },
		"missing height":      func(p *Params) { p.Size, p.Width, p.Length = 0, 2, 4 },
		"more gates than fit": func(p *Params) { p.Size = 1 },
		"cube small":          func(p *Params) { p.Cube = 0.5 }, "cube off grid": func(p *Params) { p.Cube = 6.2 },
		"cube big": func(p *Params) { p.Cube = 10.5 }, "gate small": func(p *Params) { p.Gate = 1.25 },
		"gate fills the face": func(p *Params) { p.Gate = 5.25 }, "gate off grid": func(p *Params) { p.Gate = 2.6 },
		"few gates": func(p *Params) { p.Gates = 3 }, "many gates": func(p *Params) { p.Gates = 21 },
		"few struts": func(p *Params) { p.Struts = MinStruts - 1 }, "many struts": func(p *Params) { p.Struts = FullStruts + 1 },
		"negative walls": func(p *Params) { p.Walls = -1 }, "many walls": func(p *Params) { p.Walls = MaxWalls + 1 },
		"no seed": func(p *Params) { p.Seed = 0 }, "nan cube": func(p *Params) { p.Cube = math.NaN() },
	} {
		p := good
		edit(&p)
		if _, err := Build(p); !errors.Is(err, ErrParams) {
			t.Errorf("%s: Build(%+v) = %v, want ErrParams", name, p, err)
		}
	}
	if MaxGate(4) != 3 || MaxGate(10) != 9 {
		t.Fatal("the largest opening keeps the opening 0.5 m from each edge")
	}
}

// Check the actual solid boxes used for both drawing and collision.
func TestSparseStrutsKeepGateFramesAndStandOnTheLegs(t *testing.T) {
	t.Parallel()
	for _, size := range []int{legacyMinSize, 4, MaxSize} {
		for _, gates := range []int{MinGates, MaxGates} {
			for _, seed := range []int{1, 77, 207, 4242} {
				p := Params{Size: size, Cube: 6.5, Gate: 2.5, Gates: gates, Seed: seed}
				full := mustBuild(t, p)
				for _, percent := range []int{MinStruts, 70, 99} {
					p.Struts = percent
					c := mustBuild(t, p)
					if !reflect.DeepEqual(c.Targets, full.Targets) || !reflect.DeepEqual(c.Beams, mustBuild(t, p).Beams) {
						t.Fatalf("%+v: a sparse draw moved a gate or changed when built again", p)
					}
					checkSparseGeometry(t, c)
				}
			}
		}
	}
}

func checkSparseGeometry(t *testing.T, c *Course) {
	t.Helper()
	type bounds struct{ lo, hi [3]float64 }
	solids := make([]bounds, len(c.Beams))
	var queue []int
	seen := make([]bool, len(c.Beams))
	for i, b := range c.Beams {
		lo, hi := extent(b)
		solids[i] = bounds{lo, hi}
		if lo[1] == 0 {
			queue = append(queue, i)
			seen[i] = true
		}
	}
	if len(queue) != 4 {
		t.Fatalf("%+v: %d legs, want four", c.Params, len(queue))
	}
	for head := 0; head < len(queue); head++ {
		a := solids[queue[head]]
		for i, b := range solids {
			if !seen[i] && overlaps(a.lo, a.hi, b.lo, b.hi) {
				seen[i] = true
				queue = append(queue, i)
			}
		}
	}
	if len(queue) != len(solids) {
		t.Fatalf("%+v: %d beam boxes are disconnected from the legs", c.Params, len(solids)-len(queue))
	}
	if c.Walls == 0 && c.Size >= legacyMinSize {
		kept := 0
		for _, p := range strutCentres(c) {
			if hasBeam(c.Beams, p) {
				kept++
			}
		}
		n := c.Size
		if want := int(math.Round(float64(3*n*(n+1)*(n+1)*c.Struts) / 100)); kept != want {
			t.Fatalf("%+v: kept %d cube edges, want %d", c.Params, kept, want)
		}
	}
	for _, g := range c.Targets {
		checkFrame(t, c, [3]float64{g.X, g.Y, g.Z}, int(g.Axis[0]-'x'))
	}
	for _, panel := range c.Panels {
		lo, hi := extent(panel)
		axis := 0
		for k := 1; k < 3; k++ {
			if hi[k]-lo[k] < hi[axis]-lo[axis] {
				axis = k
			}
		}
		checkFrame(t, c, [3]float64{panel[0], (panel[6] + panel[7]) / 2, panel[1]}, axis)
	}
}

func hasBeam(boxes []Box, p [3]float64) bool {
	for _, b := range boxes {
		lo, hi := extent(b)
		if p[0] >= lo[0] && p[0] <= hi[0] && p[1] >= lo[1] && p[1] <= hi[1] && p[2] >= lo[2] && p[2] <= hi[2] {
			return true
		}
	}
	return false
}

func strutCentres(c *Course) [][3]float64 {
	var out [][3]float64
	n := c.Dimensions()
	for axis := range 3 {
		for x := 0; x <= n[0]; x++ {
			for y := 0; y <= n[1]; y++ {
				for z := 0; z <= n[2]; z++ {
					if ([3]int{x, y, z})[axis] < n[axis] {
						p := [3]float64{c.Bounds[0] + float64(x)*c.Cube, c.Lift + float64(y)*c.Cube, c.Bounds[2] + float64(z)*c.Cube}
						p[axis] += c.Cube / 2
						out = append(out, p)
					}
				}
			}
		}
	}
	return out
}

func checkFrame(t *testing.T, c *Course, centre [3]float64, normal int) {
	t.Helper()
	for axis := range 3 {
		if axis == normal {
			continue
		}
		for _, side := range []float64{-1, 1} {
			p := centre
			p[axis] += side * c.Cube / 2
			if !hasBeam(c.Beams, p) {
				t.Fatalf("%+v: missing frame edge at %v around face centred at %v", c.Params, p, centre)
			}
		}
	}
}

func TestNonCubeLatticeBoundsAndFaces(t *testing.T) {
	t.Parallel()
	p := Params{Width: 2, Length: 4, Height: 3, Cube: 6, Gate: 2.5, Gates: 12, Seed: 4242, Struts: 70, Walls: 25}
	c := mustBuild(t, p)
	if c.Version != versionShape || c.Params != p || c.Start != (Start{}) || c.Bounds != ([6]float64{-6, 0, -44, 6, 24, -20}) {
		t.Fatalf("unexpected course: version %d, params %+v, start %+v, bounds %v", c.Version, c.Params, c.Start, c.Bounds)
	}
	if len(c.Targets) != p.Gates || len(c.Panels) != 22 || !reflect.DeepEqual(c, mustBuild(t, p)) {
		t.Fatalf("got %d gates and %d panels or the same params built a different course", len(c.Targets), len(c.Panels))
	}
	for _, g := range c.Targets {
		if !onLattice(c, g) {
			t.Fatalf("gate %+v is outside the grid", g)
		}
	}
	checkReachability(t, c)
	checkSparseGeometry(t, c)
}

func TestThinLatticesRemainReachableAndSupported(t *testing.T) {
	t.Parallel()
	for _, dims := range [][3]int{{1, 1, 1}, {1, 6, 1}, {6, 1, 1}, {1, 1, 6}, {6, 1, 6}, {1, 6, 6}, {6, 6, 1}} {
		for seed := 1; seed <= 16; seed++ {
			capacity := min(MaxGates, GateCapacity(dims[0], dims[1], dims[2]))
			for _, gates := range []int{MinGates, capacity} {
				for _, walls := range []int{0, MaxWalls} {
					p := Params{Width: dims[0], Length: dims[1], Height: dims[2], Cube: 4.5, Gate: 2, Gates: gates,
						Seed: seed, Struts: MinStruts, Walls: walls}
					c := mustBuild(t, p)
					if len(c.Targets) != gates {
						t.Fatalf("%+v: got %d gates", p, len(c.Targets))
					}
					checkReachability(t, c)
					checkSparseGeometry(t, c)
				}
			}
		}
	}
}

func TestOneMetreLattice(t *testing.T) {
	t.Parallel()
	c := mustBuild(t, Params{Size: 3, Cube: 1, Gate: 0.4, Gates: 6, Seed: 4242, Walls: 15})
	if c.Version != 4 || c.Lift != 1 || c.Bounds != [6]float64{-1.5, 0, -8, 1.5, 4, -5} || c.Start != (Start{}) {
		t.Fatalf("one-metre lattice: version %d, lift %g, bounds %v, start %+v", c.Version, c.Lift, c.Bounds, c.Start)
	}
	thickness := func(b Box) float64 { return min(2*b[2], b[7]-b[6], 2*b[3]) }
	// Full struts keep the x, z and y beam runs in this order.
	for i, want := range []float64{0.075, 0.07125, 0.0675} {
		for _, b := range c.Beams[i*16 : (i+1)*16] {
			if d := thickness(b); math.Abs(d-want) > 1e-12 {
				t.Errorf("beam thickness %g, want %g", d, want)
			}
		}
	}
	if len(c.Panels) == 0 {
		t.Fatal("walled lattice has no panels")
	}
	for _, b := range c.Panels {
		if d := thickness(b); math.Abs(d-0.04) > 1e-12 {
			t.Errorf("panel thickness %g, want 0.04", d)
		}
	}
	checkReachability(t, c)
}

func TestSmallCubeGateGrid(t *testing.T) {
	t.Parallel()
	for i, bounds := range [][2]float64{{0.4, 0.65}, {0.6, 1.1}, {0.75, 1.5}, {0.95, 1.85}, {1.15, 2.25}, {1.35, 2.6}} {
		cube := 1 + float64(i)*0.5
		p := Params{Width: 2, Length: 3, Height: 2, Cube: cube, Gate: bounds[0], Gates: 5, Seed: 77}
		if MinGateFor(cube) != bounds[0] || MaxGate(cube) != bounds[1] || GateGridFor(cube) != 0.05 {
			t.Errorf("%g m cube has gates %g..%g in steps of %g", cube, MinGateFor(cube), MaxGate(cube), GateGridFor(cube))
		}
		for _, gate := range bounds {
			p.Gate = gate
			if err := p.Check(); err != nil {
				t.Errorf("%g m cube rejected %g m gate: %v", cube, gate, err)
			}
		}
		for _, gate := range []float64{bounds[0] - 0.05, bounds[1] + 0.05, bounds[0] + 0.025} {
			p.Gate = gate
			if err := p.Check(); !errors.Is(err, ErrParams) {
				t.Errorf("%g m cube accepted %g m gate: %v", cube, gate, err)
			}
		}
	}
}
