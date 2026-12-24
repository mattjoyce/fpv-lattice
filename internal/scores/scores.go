package scores

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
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

	"github.com/mattjoyce/fpv-lattice/internal/files"
)

// Top is how many runs a level's table keeps.
const Top = 100

const (
	folderMode  = 0o750
	blockedFile = "blocked.txt"
)

// ErrName refuses a name.
var ErrName = errors.New("give a name of 1 to 16 letters and numbers")

// ErrBlocked refuses a name with a blocked word in it.
var ErrBlocked = errors.New("please choose another name")

// Entry is a line of a table.
type Entry struct {
	ID      string  `json:"id"` // from the flight path, so a run sent twice goes on once
	Name    string  `json:"name"`
	Time    float64 `json:"time"`
	Crashes int     `json:"crashes,omitempty"`
	Input   string  `json:"input"`
	At      string  `json:"at"`               // when it came in, UTC
	OnDay   bool    `json:"on_day,omitempty"` // it came in on the course's own day
}

// Store is a folder of tables, one file for each level of each day, with an entry on each line. They are read afresh every time, so
// a line can be deleted by hand.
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
	goodName = regexp.MustCompile(`^[\p{L}\p{N} ._'!?-]{1,16}$`)
	someName = regexp.MustCompile(`[\p{L}\p{N}]`)
	notWord  = regexp.MustCompile(`[^\p{L}]+`)
	digits   = strings.NewReplacer("0", "o", "1", "i", "3", "e", "4", "a", "5", "s", "7", "t")
)

func plain(s string) string { return notWord.ReplaceAllString(digits.Replace(strings.ToLower(s)), "") }

// name tidies a name, refusing one that can't go on a table. blocked.txt beside the tables holds a word a line to keep out.
func (s *Store) name(name string) (string, error) {
	name = strings.Join(strings.Fields(name), " ")
	if !goodName.MatchString(name) || !someName.MatchString(name) {
		return "", ErrName
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, blockedFile))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return "", err
	}
	for line := range strings.Lines(string(raw)) {
		if word := plain(line); word != "" && strings.Contains(plain(name), word) {
			return "", ErrBlocked
		}
	}
	return name, nil
}

// Add puts a checked run on the table for a level of the day date, and gives its place and the table. Place 0 is off the end.
// date and level must be ones the site has.
func (s *Store) Add(date, level string, r Run) (int, []Entry, error) {
	name, err := s.name(r.Name)
	if err != nil {
		return 0, nil, err
	}
	if r.Input != "radio" && r.Input != "keyboard" {
		return 0, nil, refuse("it was flown with %q", r.Input)
	}
	sum := sha256.Sum256(fmt.Append(nil, r.Track.Path))
	now := s.now().UTC()
	e := Entry{ID: hex.EncodeToString(sum[:8]), Name: name, Time: r.Time, Crashes: len(r.Track.Jumps), Input: r.Input,
		At: now.Format(time.RFC3339), OnDay: now.Format(time.DateOnly) == date}

	s.mu.Lock()
	defer s.mu.Unlock()
	table, err := s.read(date, level)
	if err != nil {
		return 0, nil, err
	}
	if have := slices.IndexFunc(table, func(x Entry) bool { return x.ID == e.ID }); have >= 0 {
		return have + 1, table, nil
	}
	place := slices.IndexFunc(table, func(x Entry) bool { return x.Time > e.Time }) // of equal times, the first stays ahead
	if place < 0 {
		place = len(table)
	}
	if place >= Top {
		return 0, table, nil
	}
	table = slices.Insert(table, place, e)
	table = table[:min(len(table), Top)]
	return place + 1, table, s.write(date, level, table)
}

// Day gives the tables of a day's levels, leaving out the empty ones.
func (s *Store) Day(date string, levels []string) (map[string][]Entry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := map[string][]Entry{}
	for _, level := range levels {
		table, err := s.read(date, level)
		if err != nil {
			return nil, err
		}
		if len(table) > 0 {
			out[level] = table
		}
	}
	return out, nil
}

func (s *Store) path(date, level string) string { return filepath.Join(s.dir, date, level+".json") }

func (s *Store) read(date, level string) ([]Entry, error) {
	raw, err := os.ReadFile(s.path(date, level))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var table []Entry
	if err := json.Unmarshal(raw, &table); err != nil {
		return nil, fmt.Errorf("%s: %w", s.path(date, level), err)
	}
	return table, nil
}

func (s *Store) write(date, level string, table []Entry) error {
	var b bytes.Buffer
	b.WriteString("[\n")
	for i, e := range table {
		raw, err := json.Marshal(e)
		if err != nil {
			return err
		}
		b.Write(raw)
		if i < len(table)-1 {
			b.WriteByte(',')
		}
		b.WriteByte('\n')
	}
	b.WriteString("]\n")
	if err := os.MkdirAll(filepath.Join(s.dir, date), folderMode); err != nil {
		return err
	}
	return files.Replace(s.path(date, level), b.Bytes())
}
