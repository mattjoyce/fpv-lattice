package lattice

import "fmt"

// Level is one of a day's nine courses: the same gates, walls and beams, at one of three sizes with one of three openings.
type Level struct {
	ID string `json:"id"` // the cell side and the opening's share of the face, as "3m-75"
	*Course
}

// A level's cell sides in metres and its openings as a percentage of the face, each easiest first.
var (
	levelCells    = []int{6, 3, 1}
	levelOpenings = []int{100, 75, 50}
)

// levelBeam is the 1 m cell's beam thickness in metres. It is the scaled default, but stated, because only stated beams leave room
// for a 75% opening there.
const levelBeam = 0.075

// Levels builds c's nine levels, easiest first. Each names c's faces outright, so a level can't differ in where its gates are.
func Levels(c *Course) ([]Level, error) {
	d := Design{Params: c.Params, WallFaces: c.WallFaces}
	for _, g := range c.Targets {
		d.GateFaces = append(d.GateFaces, g.Face)
	}
	out := make([]Level, 0, len(levelCells)*len(levelOpenings))
	for _, cell := range levelCells {
		side := float64(cell)
		d.Cube, d.Cell, d.BeamThickness = 0, CellSize{side, side, side}, 0
		if cell == 1 {
			d.BeamThickness = levelBeam
		}
		for _, opening := range levelOpenings {
			d.FullFace, d.Gate = opening == 100, side*float64(opening)/100
			if d.FullFace {
				d.Gate = 0
			}
			id := fmt.Sprintf("%dm-%d", cell, opening)
			built, err := d.Build()
			if err != nil {
				return nil, fmt.Errorf("level %s: %w", id, err)
			}
			out = append(out, Level{ID: id, Course: built})
		}
	}
	return out, nil
}
