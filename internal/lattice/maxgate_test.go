package lattice

import "testing"

// The largest opening leaves room for the five-inch's collision pad inside the beams (0.81.0 review).
func TestMaxGateClearsQuadPad(t *testing.T) {
	want := map[float64]float64{1: 0.65, 1.5: 1.1, 2: 1.5, 3.5: 2.6}
	for cube, w := range want {
		if g := MaxGate(cube); g < w-1e-9 || g > w+1e-9 {
			t.Errorf("MaxGate(%g) = %g, want %g", cube, g, w)
		}
		if gap := (cube-Beam*scale(cube))/2 - MaxGate(cube)/2; gap < quadPad-1e-9 {
			t.Errorf("cube %g: %g m between opening and beam, less than the %g m pad", cube, gap, quadPad)
		}
	}
}
