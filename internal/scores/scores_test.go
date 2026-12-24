package scores

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/mattjoyce/fpv-lattice/internal/lattice"
)

func load(t *testing.T, path string, into any) {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err == nil {
		err = json.Unmarshal(raw, into)
	}
	if err != nil {
		t.Fatal(err)
	}
}

// recorded gives the sample course and a run of it from tests/make-run.js.
func recorded(t *testing.T) (*lattice.Course, Run) {
	t.Helper()
	var c lattice.Course
	var r Run
	load(t, "../../web/courses/sample.json", &c)
	load(t, "testdata/run.json", &r)
	return &c, r
}

func check(t *testing.T, what string, got, want error) {
	t.Helper()
	if !errors.Is(got, want) {
		t.Errorf("%s: got %v, want %v", what, got, want)
	}
}

func TestCheck(t *testing.T) {
	t.Parallel()
	c, good := recorded(t)
	check(t, "the recorded run", Check(c, good), nil)
	if len(good.Track.Jumps) != 2 {
		t.Fatalf("the recorded run has %d crashes, want 2", len(good.Track.Jumps))
	}
	n := len(good.Track.Path)
	again := good // the end of the path goes back through a gate already flown
	again.Track.Path = append(slices.Clone(good.Track.Path), 5, -good.Track.Path[n-3], -good.Track.Path[n-2], -good.Track.Path[n-1])
	check(t, "a gate crossed again after the finish", Check(c, again), nil)
	at := 4 * (good.Track.Jumps[1] + 20)
	for name, spoil := range map[string]func(*Run){
		"a faster claim":      func(r *Run) { r.Time -= 0.02 },
		"no crash penalty":    func(r *Run) { r.Time -= 4 },
		"a hidden crash":      func(r *Run) { r.Track.Jumps = r.Track.Jumps[:1]; r.Time -= 2 },
		"a made-up crash":     func(r *Run) { r.Track.Jumps = append(r.Track.Jumps, 1<<30); r.Time += 2 },
		"stopped early":       func(r *Run) { r.Track.Path = r.Track.Path[:len(r.Track.Path)-400] },
		"a faster clock":      func(r *Run) { halveSteps(r.Track.Path) },
		"moved half a metre":  func(r *Run) { r.Track.Path[4*(r.Track.Start-1)+3] -= 30000000 },
		"a hop":               func(r *Run) { r.Track.Path[at+1] += 3000000 },
		"time going back":     func(r *Run) { r.Track.Path[at] = -10 },
		"numbers out of hand": func(r *Run) { r.Track.Path[at+1] = 1 << 62 },
		"cut short":           func(r *Run) { r.Track.Path = r.Track.Path[:len(r.Track.Path)-1] },
		"start off the end":   func(r *Run) { r.Track.Start = len(r.Track.Path) },
		"start before it":     func(r *Run) { r.Track.Start = -1 },
		"nothing":             func(r *Run) { r.Track = Track{} },
	} {
		r := good
		r.Track.Path, r.Track.Jumps = slices.Clone(good.Track.Path), slices.Clone(good.Track.Jumps)
		spoil(&r)
		check(t, name, Check(c, r), ErrRun)
	}
	walled := *c
	walled.Panels = append(slices.Clone(c.Panels), lattice.Box{0, -20, 10, 0.1, 1, 0, 0, 20}) // right across the front
	check(t, "through a wall", Check(&walled, good), ErrRun)
}

func halveSteps(path []int64) {
	for i := 0; i < len(path); i += 4 {
		path[i] = path[i] * 3 / 10
	}
}

func open(t *testing.T) *Store {
	t.Helper()
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.now = func() time.Time { return time.Date(2027, 1, 10, 12, 0, 0, 0, time.UTC) }
	return s
}

func run(name string, time float64, n int64) Run {
	return Run{Name: name, Time: time, Input: "keyboard", Track: Track{Path: []int64{n}}}
}

func TestTable(t *testing.T) {
	t.Parallel()
	s := open(t)
	add := func(r Run, want int) []Entry {
		t.Helper()
		place, table, err := s.Add("2027-01-10", "3m-75", r)
		if err != nil || place != want {
			t.Errorf("%s in %g came %d, %v; want %d", r.Name, r.Time, place, err, want)
		}
		return table
	}
	add(run("AAA", 20, 1), 1)
	add(run("BBB", 10, 2), 1)
	add(run("CCC", 20, 3), 3) // of equal times, the first stays ahead
	add(run("AAA", 15, 4), 2) // every attempt counts
	add(run("AAA", 15, 4), 2) // but one sent twice only once
	var names []string
	for _, e := range add(run("AAA", 15, 4), 2) {
		names = append(names, e.Name)
	}
	if !reflect.DeepEqual(names, []string{"BBB", "AAA", "AAA", "CCC"}) {
		t.Errorf("the table is %v", names)
	}
	for i := range 96 {
		add(run("X", 30, int64(10+i)), 5+i)
	}
	add(run("Late", 31, 900), 0)
	if table := add(run("First", 1, 901), 1); len(table) != Top || !table[0].OnDay || table[Top-1].Time != 30 {
		t.Errorf("a full table came back with %d runs, first %+v", len(table), table[0])
	}
	day, err := s.Day("2027-01-10", []string{"3m-75", "1m-50"})
	if err != nil || len(day) != 1 || len(day["3m-75"]) != Top {
		t.Errorf("the day has %d tables, %v", len(day), err)
	}
	if _, table, _ := s.Add("2027-01-09", "3m-75", run("Later", 9, 1)); table[0].OnDay {
		t.Error("a run on a past day is marked as flown on the day")
	}
}

func TestNames(t *testing.T) {
	t.Parallel()
	s := open(t)
	if err := os.WriteFile(filepath.Join(s.dir, blockedFile), []byte("darn\n\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, tc := range [][2]string{{"  Zoë   K ", "Zoë K"}, {"ADA-2", "ADA-2"}, {"日本", "日本"}} {
		if got, err := s.name(tc[0]); err != nil || got != tc[1] {
			t.Errorf("%q became %q, %v", tc[0], got, err)
		}
	}
	backwards, unseen := string(rune(0x202e)), string(rune(0x200b)) // a right-to-left override and a zero-width space
	for _, bad := range []string{"", "   ", "...", "<b>x</b>", "a" + backwards + "b", "a" + unseen + "b", "12345678901234567"} {
		_, err := s.name(bad)
		check(t, fmt.Sprintf("the name %q", bad), err, ErrName)
	}
	_, err := s.name("D4-rN it")
	check(t, "a blocked name", err, ErrBlocked)
}
