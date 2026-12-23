// Package courses keeps course files and the dates they are flown on, in one folder.
//
// A course is saved whole, beams and all, so a later generator cannot change a past day. Once its day has come it is locked.
package courses

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/mattjoyce/fpv-lattice/internal/lattice"
)

// Format is the course file's version.
const Format = 1

const (
	day          = "2006-01-02"
	scheduleFile = "schedule.json"
	folderMode   = 0o750
	maxName      = 60
)

// What a Store refuses.
var (
	ErrName     = errors.New("a course needs a name with a letter or number in it, up to 60 characters")
	ErrExists   = errors.New("there is already a course with that name")
	ErrNotFound = errors.New("no such course")
	ErrLocked   = errors.New("that course's day has come, so it can't change")
	ErrDate     = errors.New("give a date from today on, as YYYY-MM-DD")
	ErrToday    = errors.New("that is today, and a course can't change once its day has come")
	ErrTaken    = errors.New("that date already has a course")
)

// File is a saved course.
type File struct {
	Format int    `json:"format"`
	Name   string `json:"name"`
	Edited bool   `json:"edited,omitempty"` // its faces were adjusted by hand, so its seed alone won't rebuild it
	*lattice.Course
}

// Entry is a line in the list of courses. Date is empty until it has one.
type Entry struct {
	Slug   string `json:"slug"`
	Name   string `json:"name"`
	Gates  int    `json:"gates"`
	Date   string `json:"date,omitempty"`
	Locked bool   `json:"locked,omitempty"`
}

// Store is a folder of course files with their schedule. Its methods can be called from several goroutines.
type Store struct {
	mu  sync.Mutex
	dir string
	now func() time.Time
}

// Open uses dir, making it if needed.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, folderMode); err != nil {
		return nil, err
	}
	return &Store{dir: dir, now: time.Now}, nil
}

var (
	notSlug  = regexp.MustCompile(`[^a-z0-9]+`)
	goodSlug = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
)

// Slug is the file name for a course name, or "" when it leaves nothing.
func Slug(name string) string {
	slug := strings.Trim(notSlug.ReplaceAllString(strings.ToLower(name), "-"), "-")
	if len(name) > maxName || slug == "schedule" {
		return ""
	}
	return slug
}

// Today is the date in UTC, when the store decides whether a day has come.
func (s *Store) Today() string { return s.now().UTC().Format(day) }

func (s *Store) path(slug string) string { return filepath.Join(s.dir, slug+".json") }

// Load reads one course.
func (s *Store) Load(slug string) (*File, error) {
	if !goodSlug.MatchString(slug) || slug == "schedule" {
		return nil, ErrNotFound
	}
	raw, err := os.ReadFile(s.path(slug))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	f := &File{}
	if err := json.Unmarshal(raw, f); err != nil {
		return nil, fmt.Errorf("%s: %w", slug, err)
	}
	if f.Course == nil || f.Format != Format {
		return nil, fmt.Errorf("%s: not a course file of format %d", slug, Format)
	}
	return f, nil
}

// Save writes a course under its name and returns its slug. An existing one is only written over with replace.
func (s *Store) Save(f File, replace bool) (string, error) {
	f.Name, f.Format = strings.TrimSpace(f.Name), Format
	slug := Slug(f.Name)
	if slug == "" {
		return "", ErrName
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := os.Stat(s.path(slug)); err == nil {
		if err := s.unlocked(slug); err != nil {
			return "", err
		}
		if !replace {
			return "", ErrExists
		}
	}
	return slug, s.write(s.path(slug), f)
}

// Delete removes a course and its date.
func (s *Store) Delete(slug string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.Load(slug); err != nil {
		return err
	}
	if err := s.unlocked(slug); err != nil {
		return err
	}
	if err := s.move(slug, ""); err != nil {
		return err
	}
	return os.Remove(s.path(slug))
}

// SetDate puts a course on a date, or takes it off its date with "". Today locks it at once, so that needs today to be true.
func (s *Store) SetDate(slug, date string, today bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.Load(slug); err != nil {
		return err
	}
	if err := s.unlocked(slug); err != nil {
		return err
	}
	if date != "" {
		if _, err := time.Parse(day, date); err != nil || date < s.Today() {
			return ErrDate
		}
		if date == s.Today() && !today {
			return ErrToday
		}
	}
	return s.move(slug, date)
}

// List gives every course, those with dates first, in date order.
func (s *Store) List() ([]Entry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	files, err := os.ReadDir(s.dir)
	if err != nil {
		return nil, err
	}
	dates, err := s.dates()
	if err != nil {
		return nil, err
	}
	out := []Entry{}
	for _, file := range files {
		slug, ok := strings.CutSuffix(file.Name(), ".json")
		if !ok || file.Name() == scheduleFile || !goodSlug.MatchString(slug) {
			continue
		}
		f, err := s.Load(slug)
		if err != nil {
			return nil, err
		}
		date := dateOf(dates, slug)
		out = append(out, Entry{Slug: slug, Name: f.Name, Gates: len(f.Targets), Date: date, Locked: date != "" && date <= s.Today()})
	}
	slices.SortFunc(out, func(a, b Entry) int {
		if (a.Date == "") != (b.Date == "") {
			return strings.Compare(b.Date, a.Date)
		}
		return strings.Compare(a.Date+a.Slug, b.Date+b.Slug)
	})
	return out, nil
}

func dateOf(dates map[string]string, slug string) string {
	for date, s := range dates {
		if s == slug {
			return date
		}
	}
	return ""
}

func (s *Store) unlocked(slug string) error {
	dates, err := s.dates()
	if err != nil {
		return err
	}
	if date := dateOf(dates, slug); date != "" && date <= s.Today() {
		return ErrLocked
	}
	return nil
}

// dates reads the schedule: each date and its course's slug.
func (s *Store) dates() (map[string]string, error) {
	dates := map[string]string{}
	raw, err := os.ReadFile(filepath.Join(s.dir, scheduleFile))
	if errors.Is(err, fs.ErrNotExist) {
		return dates, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(raw, &dates); err != nil {
		return nil, fmt.Errorf("%s: %w", scheduleFile, err)
	}
	return dates, nil
}

func (s *Store) move(slug, date string) error {
	dates, err := s.dates()
	if err != nil {
		return err
	}
	if have, ok := dates[date]; ok && have != slug {
		return ErrTaken
	}
	old := dateOf(dates, slug)
	if old == date {
		return nil
	}
	delete(dates, old)
	if date != "" {
		dates[date] = slug
	}
	return s.write(filepath.Join(s.dir, scheduleFile), dates)
}

// write replaces path in one step, so a crash can't leave half a file.
func (s *Store) write(path string, v any) error {
	raw, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(s.dir, ".new-*")
	if err != nil {
		return err
	}
	_, err = tmp.Write(append(raw, '\n'))
	if err = errors.Join(err, tmp.Sync(), tmp.Close()); err == nil {
		err = os.Rename(tmp.Name(), path)
	}
	if err != nil {
		return errors.Join(err, os.Remove(tmp.Name()))
	}
	return nil
}
