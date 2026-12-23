package courses

import (
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/mattjoyce/fpv-lattice/internal/lattice"
)

func open(t *testing.T) *Store {
	t.Helper()
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.now = func() time.Time { return time.Date(2027, 1, 10, 12, 0, 0, 0, time.UTC) }
	return s
}

func course(t *testing.T, name string) File {
	t.Helper()
	c, err := lattice.Build(lattice.Params{Size: 2, Cell: lattice.CellSize{4, 4, 4}, Gate: 2, Gates: 5, Seed: 9, Walls: 10})
	if err != nil {
		t.Fatal(err)
	}
	return File{Name: name, Course: c}
}

func check(t *testing.T, what string, got, want error) {
	t.Helper()
	if !errors.Is(got, want) {
		t.Errorf("%s: got %v, want %v", what, got, want)
	}
}

func TestSaveAndLoad(t *testing.T) {
	t.Parallel()
	s, want := open(t), course(t, "  Big Drop #1 ")
	slug, err := s.Save(want, false)
	if err != nil || slug != "big-drop-1" {
		t.Fatalf("Save gave %q, %v", slug, err)
	}
	got, err := s.Load(slug)
	if err != nil {
		t.Fatal(err)
	}
	if got.Name != "Big Drop #1" || !reflect.DeepEqual(got.Course, want.Course) {
		t.Fatal("the course came back different")
	}
	_, err = s.Save(want, false)
	check(t, "saving over it", err, ErrExists)
	_, err = s.Save(want, true)
	check(t, "replacing it", err, nil)
	for _, name := range []string{"", " ../ ", "Schedule"} {
		_, err = s.Save(course(t, name), false)
		check(t, "the name "+name, err, ErrName)
	}
	for _, slug := range []string{"../big-drop-1", "schedule", "none", ""} {
		_, err = s.Load(slug)
		check(t, "loading "+slug, err, ErrNotFound)
	}
}

func TestDates(t *testing.T) {
	t.Parallel()
	s := open(t)
	for _, name := range []string{"a", "b", "c"} {
		if _, err := s.Save(course(t, name), false); err != nil {
			t.Fatal(err)
		}
	}
	check(t, "a past date", s.SetDate("a", "2027-01-09", false), ErrDate)
	check(t, "not a date", s.SetDate("a", "2027-02-30", false), ErrDate)
	check(t, "next week", s.SetDate("a", "2027-01-17", false), nil)
	check(t, "a taken date", s.SetDate("b", "2027-01-17", false), ErrTaken)
	check(t, "moving it", s.SetDate("a", "2027-01-12", false), nil)
	check(t, "the freed date", s.SetDate("b", "2027-01-17", false), nil)
	check(t, "today, unconfirmed", s.SetDate("c", "2027-01-10", false), ErrToday)
	check(t, "today", s.SetDate("c", "2027-01-10", true), nil)
	check(t, "moving today's", s.SetDate("c", "", false), ErrLocked)
	check(t, "deleting today's", s.Delete("c"), ErrLocked)
	_, err := s.Save(course(t, "c"), true)
	check(t, "replacing today's", err, ErrLocked)
	check(t, "deleting next week's", s.Delete("b"), nil)
	check(t, "clearing a date", s.SetDate("a", "", false), nil)
	got, err := s.List()
	want := []Entry{{Slug: "c", Name: "c", Gates: 5, Date: "2027-01-10", Locked: true}, {Slug: "a", Name: "a", Gates: 5}}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("List gave %+v, %v; want %+v", got, err, want)
	}
}
