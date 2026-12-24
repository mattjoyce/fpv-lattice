// Package lattice builds the Lattice place: a scaffold of Width by Length by Height cells, lifted one cell off the ground.
// Faces can hold a square gate, a full-face gate between the beams, or a solid wall panel.
// A lattice is raced in any order: the course is the set of gates, each flown once, from either side.
//
// The generator is pure: a Params gives one lattice, so a flight records its Params and a replay builds the same scaffold again.
package lattice

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
)

// A course marks the first generator that can rebuild its geometry.
const (
	versionOpen  = 1
	versionWalls = 2
	versionShape = 3
	versionSmall = 4
	versionFrame = 5
)

// The limits of a lattice's numbers.
const (
	MinSize    = 1     // cells along each side
	MaxSize    = 6     // cells along each side
	MinCell    = 0.5   // m, a set cell side
	MinBeam    = 0.005 // m, explicit beam thickness
	MinCube    = 1.0   // m, a cube's edge
	MaxCube    = 10.0  // m
	CubeGrid   = 0.5   // m
	MinSquare  = 0.2   // m, smallest rectangle that can be recorded
	MinGate    = 1.5   // m, a gate's opening, across
	GateGrid   = 0.25  // m
	MinInset   = 0.5   // m from a face's edge (the beam's centre line) to its opening, on every side
	MinGates   = 4
	MaxGates   = 20
	MinStruts  = 60 // percent of cube edges to keep
	FullStruts = 100
	MaxWalls   = 40 // percent of non-gate faces filled
	maxSeed    = 2147483646
)

// How a lattice is built.
const (
	standardCube   = 4.0 // m; geometry scales down below this size
	smallGateSteps = 20  // steps per metre (0.05 m)

	// Beam is an x beam's thickness in metres. The z beams are a shade thinner and the uprights thinner again, so where three
	// meet no two faces lie in one plane (they would flicker when drawn).
	Beam = 0.3
	// Approach is the distance in metres from the start (the origin, facing -z) to the lattice's near face.
	Approach = 20.0
	panel    = 0.16 // wall thickness in metres
	zBeam    = Beam * 0.95
	yBeam    = Beam * 0.9
)

// CellSize is a set cell's width, length and height in metres (x, z, y).
// A zero value in Params represents a cube selected through the legacy Cube field.
type CellSize [3]float64

// UnmarshalJSON requires a complete cell size when the field is present.
func (cell *CellSize) UnmarshalJSON(raw []byte) error {
	var sides []float64
	if err := json.Unmarshal(raw, &sides); err != nil {
		return err
	}
	if len(sides) != len(cell) {
		return fmt.Errorf("%w: cell needs width, length and height", ErrParams)
	}
	for _, side := range sides {
		if side == 0 {
			return fmt.Errorf("%w: cell sides must each be %g..%g m", ErrParams, MinCell, MaxCube)
		}
	}
	copy(cell[:], sides)
	return nil
}

// Params is everything a lattice is built from.
type Params struct {
	Size          int      `json:"size,omitempty"` // equal dimensions, in the original record format
	Width         int      `json:"width,omitempty"`
	Length        int      `json:"length,omitempty"`
	Height        int      `json:"height,omitempty"`
	Cube          float64  `json:"cube,omitempty"`
	Gate          float64  `json:"gate"`
	Gates         int      `json:"gates"`
	Seed          int      `json:"seed"`
	Struts        int      `json:"struts"` // 0 represents an older record with no field
	Walls         int      `json:"walls,omitempty"`
	Cell          CellSize `json:"cell,omitzero"`
	BeamThickness float64  `json:"beam_thickness,omitempty"`
	FullFace      bool     `json:"full_face,omitempty"`
}

// Box is a solid as the trainer's collision takes it: centre x and z, half-extents along its own x and z, the cosine and sine of
// its yaw, and the heights of its underside and top. Every box here is axis-aligned (cosine 1, sine 0).
type Box [8]float64

// Start is where the course's Start gate stands, on the ground, and its heading (0 faces -z, towards the lattice).
type Start struct {
	X float64 `json:"x"`
	Z float64 `json:"z"`
	H float64 `json:"h"`
}

// Gate is a gated face: its name (Face, e.g. "y2.0.1": axis, plane, then the cell along each of the other two axes), the
// centre of its opening, the face's normal (along +x, +y or +z; the gate is flown either way), the opening across, whether the
// face is on the lattice's outside, and a word for where it is.
type Gate struct {
	Face   string     `json:"face"`
	Axis   string     `json:"axis"`
	X      float64    `json:"x"`
	Y      float64    `json:"y"`
	Z      float64    `json:"z"`
	Normal [3]float64 `json:"nrm"`
	Size   float64    `json:"size,omitempty"`
	Outer  bool       `json:"outer"`
	Where  string     `json:"where"`
	Width  float64    `json:"width,omitempty"`
	Height float64    `json:"height,omitempty"`
}

// Opening gives a gate's width and height in its own plane.
func (g Gate) Opening() (width, height float64) {
	if g.Width != 0 {
		return g.Width, g.Height
	}
	return g.Size, g.Size
}

// Course is a built lattice: its version and Params, how high it is lifted, the start, its bounds ([min x, y, z, max x, y, z]),
// the beams and wall panels, and the gates in the order they were drawn.
type Course struct {
	Version int `json:"ver"`
	Params
	Lift    float64    `json:"lift"`
	Start   Start      `json:"start"`
	Bounds  [6]float64 `json:"bounds"`
	Beams   []Box      `json:"beams"`
	Panels  []Box      `json:"panels,omitempty"`
	Targets []Gate     `json:"targets"`

	WallFaces []string `json:"wall_faces,omitempty"` // the panels' faces, in the same order
}

// Ring gives the START ring's centre and radius in metres, as startRing in web/shape.js does. It shrinks with cells under 4 m.
func (c *Course) Ring() (centre [3]float64, radius float64) {
	s := scale(c.ShortSide())
	radius = 2.5 * s
	return [3]float64{c.Start.X, radius + 0.6*s, c.Start.Z}, radius
}

// ErrParams is wrapped by every error Check returns.
var ErrParams = errors.New("lattice")

// MaxGate is the largest opening on the cube’s grid that leaves its minimum inset on each side.
func MaxGate(cube float64) float64 {
	maximum := cube - 2*Inset(cube)
	if cube < standardCube {
		// A five-inch's collision pad (half its 0.25 m width) must fit between the opening and the beam's inner face, or the
		// opening's outer edge can't be flown. Only the 1 m cube is short of it.
		maximum = min(maximum, cube-2*(Beam/2*scale(cube)+quadPad))
		return math.Floor(maximum*smallGateSteps+1e-9) / smallGateSteps
	}
	return maximum
}

// quadPad is the five-inch's collision pad in metres (client/core/collision: min(SOLID_PAD, width/2) with width 0.25).
const quadPad = 0.125

func scale(cube float64) float64 { return min(1, cube/standardCube) }

// Inset is the minimum distance from a face's edge to its opening.
func Inset(cube float64) float64 { return MinInset * scale(cube) }

// GateGridFor is the opening's step size for this cube.
func GateGridFor(cube float64) float64 {
	if cube < standardCube {
		return 1.0 / smallGateSteps
	}
	return GateGrid
}

// MinGateFor rounds the scaled minimum opening up to the first gate grid point.
func MinGateFor(cube float64) float64 {
	return math.Ceil(MinGate*scale(cube)*smallGateSteps) / smallGateSteps
}

func onGrid(v, grid float64) bool { return math.Abs(v/grid-math.Round(v/grid)) < 1e-9 }

// Dimensions gives the cell counts in world axis order (x, y, z).
func (p Params) Dimensions() [3]int {
	if p.Size != 0 {
		return [3]int{p.Size, p.Size, p.Size}
	}
	return [3]int{p.Width, p.Height, p.Length}
}

// CellSides gives the sides in metres in world axis order (x, y, z).
func (p Params) CellSides() [3]float64 {
	if p.Cell == ([3]float64{}) {
		return [3]float64{p.Cube, p.Cube, p.Cube}
	}
	return [3]float64{p.Cell[0], p.Cell[2], p.Cell[1]}
}

// ShortSide returns the side that sets the scale for the default beams and START.
func (p Params) ShortSide() float64 {
	d := p.CellSides()
	return min(d[0], d[1], d[2])
}

// GateLimits gives the square opening's range and grid. Explicit beams leave room for a 0.10 m quad.
func (p Params) GateLimits() (lo, hi, grid float64) {
	side := p.ShortSide()
	hi, grid = MaxGate(side), GateGridFor(side)
	if p.BeamThickness != 0 {
		clear := min(side-2*Inset(side), side-p.BeamThickness-0.10)
		hi = math.Floor(clear/grid+1e-9) / math.Round(1/grid)
	}
	return max(MinSquare, min(MinGateFor(side), hi)), hi, grid
}

// GateCapacity is the number of faces that can be gated while leaving every cell reachable.
// The graph of cells and outside needs one open edge per cell to span it.
func GateCapacity(width, length, height int) int {
	return faceCount([3]int{width, height, length}) - width*length*height
}

// FaceCapacity includes every face for full-face gates, which can also serve as access to cells.
func FaceCapacity(width, length, height int, fullFace bool) int {
	if fullFace {
		return faceCount([3]int{width, height, length})
	}
	return GateCapacity(width, length, height)
}

// Canonical gives checked params their record form, including full struts for records from before the Struts card.
func (p Params) Canonical() Params {
	if p.Struts == 0 {
		p.Struts = FullStruts
	}
	if p.Size == 0 && p.isCube() {
		p.Size, p.Width, p.Length, p.Height = p.Width, 0, 0, 0
	}
	return p
}

func (p Params) isCube() bool {
	x, y, z := p.Width, p.Height, p.Length
	return x == y && y == z
}

func (p Params) version() int {
	if p.Cell != ([3]float64{}) || p.BeamThickness != 0 || p.FullFace {
		return versionFrame
	}
	if p.Cube < standardCube {
		return versionSmall
	}
	if !p.isCube() {
		return versionShape
	}
	if p.Walls > 0 {
		return versionWalls
	}
	return versionOpen
}

// SupportsVersion reports whether a recorded version can rebuild p. Version 1 also covers walled cubes from 0.77.0.
func (p Params) SupportsVersion(ver int) bool {
	built := p.version()
	return ver == built || ver == versionOpen && built == versionWalls
}

// Check reports the first of p's numbers out of its limits or off its grid.
func (p Params) Check() error {
	fail := func(f string, a ...any) error { return fmt.Errorf("%w: "+f, append([]any{ErrParams}, a...)...) }
	n := p.Dimensions()
	x, y, z := n[0], n[1], n[2]
	cellErr := CheckCell(p.Cell, p.Cube)
	inRange := func(n int) bool { return n >= MinSize && n <= MaxSize }
	switch {
	case p.Size != 0 && (p.Width != 0 || p.Length != 0 || p.Height != 0):
		return fail("give either size or width, length and height")
	case !inRange(x) || !inRange(y) || !inRange(z):
		return fail("width, length and height must each be %d..%d cells", MinSize, MaxSize)
	case cellErr != nil:
		return cellErr
	case !ValidBeam(p.BeamThickness):
		return fail("beam thickness must be %g..%g m", MinBeam, Beam)
	case p.FullFace && p.Gate != 0:
		return fail("full-face gates take no square opening")
	case !p.FullFace && !p.gateFits():
		lo, hi, grid := p.GateLimits()
		if hi < lo {
			return fail("the beams leave too little room for a square gate of at least %g m", MinSquare)
		}
		return fail("gate must be %g..%g m (at least %g m of inset each side) in steps of %g",
			lo, hi, Inset(p.ShortSide()), grid)
	case p.Gates < MinGates || p.Gates > MaxGates:
		return fail("gates must be %d..%d", MinGates, MaxGates)
	case p.Gates > FaceCapacity(x, z, y, p.FullFace):
		return fail("only %d gates fit in a %d × %d × %d lattice", FaceCapacity(x, z, y, p.FullFace), x, z, y)
	case p.Struts != 0 && (p.Struts < MinStruts || p.Struts > FullStruts):
		return fail("struts must be %d..%d percent", MinStruts, FullStruts)
	case p.Walls < 0 || p.Walls > MaxWalls:
		return fail("walls must be 0..%d percent", MaxWalls)
	case p.Seed < 1 || p.Seed > maxSeed:
		return fail("seed must be 1..%d", maxSeed)
	}
	return nil
}

func (p Params) gateFits() bool {
	lo, hi, grid := p.GateLimits()
	return p.Gate >= lo && p.Gate <= hi+1e-9 && onGrid(p.Gate, grid)
}

// CheckCell checks the optional set sides, or the legacy cube size when they are absent.
func CheckCell(cell CellSize, cube float64) error {
	if cell == ([3]float64{}) {
		if !(cube >= MinCube && cube <= MaxCube) || !onGrid(cube, CubeGrid) {
			return fmt.Errorf("%w: cube must be %g..%g m in steps of %g", ErrParams, MinCube, MaxCube, CubeGrid)
		}
		return nil
	}
	if cube != 0 {
		return fmt.Errorf("%w: give either cube or cell sides", ErrParams)
	}
	for _, side := range cell {
		if !(side >= MinCell && side <= MaxCube) || !onGrid(side, CubeGrid) {
			return fmt.Errorf("%w: cell sides must each be %g..%g m in steps of %g", ErrParams, MinCell, MaxCube, CubeGrid)
		}
	}
	return nil
}

// ValidBeam accepts an explicit thickness or zero for the scaled default.
func ValidBeam(thickness float64) bool {
	return thickness == 0 || thickness >= MinBeam && thickness <= Beam
}

// Build makes the lattice p describes.
func Build(p Params) (*Course, error) {
	if err := p.Check(); err != nil {
		return nil, err
	}
	p = p.Canonical()
	g := newGrid(p)
	seed := uint32(p.Seed) //nolint:gosec // G115: Check bounds the seed to 1..2147483646.
	faces, err := g.pick(p.Gates, seed)
	if err != nil {
		return nil, err
	}
	return g.course(p, faces, g.pickWalls(faces, p.Walls, seed)), nil
}

// course puts gates and walls on the grid's faces and stands the beams that hold them.
func (g grid) course(p Params, gates, walls []face) *Course {
	seed := uint32(p.Seed) //nolint:gosec // G115: Check bounds the seed to 1..2147483646.
	c := &Course{Version: p.version(), Params: p, Lift: g.lift, Start: Start{}, Beams: g.beams(g.keepStruts(gates, walls, p.Struts, seed))}
	for _, f := range walls {
		c.Panels = append(c.Panels, g.panelAt(f))
		c.WallFaces = append(c.WallFaces, f.id())
	}
	c.Bounds = [6]float64{g.o[0], 0, g.o[2], g.o[0] + g.span[0], g.o[1] + g.span[1], g.o[2] + g.span[2]}
	for _, f := range gates {
		c.Targets = append(c.Targets, g.gateAt(f))
	}
	return c
}

// Top is the height of the lattice's top in metres.
func (c *Course) Top() float64 { return c.Bounds[4] }
