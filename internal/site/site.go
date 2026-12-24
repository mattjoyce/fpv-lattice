// Package site serves the public pages and the courses whose day has come. Nothing here says that a later course exists.
package site

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"slices"
	"strings"

	"github.com/mattjoyce/fpv-lattice/internal/courses"
	"github.com/mattjoyce/fpv-lattice/internal/lattice"
	"github.com/mattjoyce/fpv-lattice/internal/scores"
)

const maxBody = 1 << 20 // a ten-minute run, the longest the game sends, takes about 600 kB

// The pages use only their own files; the flight core is WebAssembly, and Three.js draws labels to blobs.
const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; " +
	"base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

// New serves the pages at /, each day's course at /courses/<date>.json, the days so far at /api/days, and a day's score tables at
// /api/scores/<date>, where a level takes new runs. Behind a proxy, ipHeader names the header it puts the visitor's address in; it is
// "" where visitors connect directly, as they could send any header they like.
func New(store *courses.Store, tables *scores.Store, web fs.FS, ipHeader string) http.Handler {
	files, limit := tagged(web), newLimiter()
	mux := http.NewServeMux()
	mux.Handle("GET /", files)
	mux.HandleFunc("GET /courses/{file}", func(w http.ResponseWriter, r *http.Request) {
		date, _ := strings.CutSuffix(r.PathValue("file"), ".json")
		f, err := store.Day(date)
		if errors.Is(err, courses.ErrNotFound) {
			files.ServeHTTP(w, r) // the sample, or its 404
			return
		}
		reply(w, f, err)
	})
	mux.HandleFunc("GET /api/days", func(w http.ResponseWriter, _ *http.Request) {
		days, err := store.Days()
		reply(w, map[string]any{"today": store.Today(), "days": days}, err)
	})
	mux.HandleFunc("GET /api/scores/{date}", func(w http.ResponseWriter, r *http.Request) {
		f, err := store.Day(r.PathValue("date"))
		if err != nil {
			reply(w, nil, err)
			return
		}
		var levels []string
		for _, l := range f.Levels {
			levels = append(levels, l.ID)
		}
		out, err := tables.Day(r.PathValue("date"), levels)
		reply(w, out, err)
	})
	mux.HandleFunc("POST /api/scores/{date}/{level}", func(w http.ResponseWriter, r *http.Request) {
		if !limit.allow(visitor(address(r, ipHeader))) {
			reply(w, nil, errOften)
			return
		}
		out, err := add(store, tables, w, r)
		reply(w, out, err)
	})
	safe := http.NewCrossOriginProtection().Handler(mux)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-cache")
		h.Set("Content-Security-Policy", policy)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		safe.ServeHTTP(w, r)
	})
}

// tagged serves files with one tag made from them all, so a browser fetches them again only when the site has changed.
func tagged(web fs.FS) http.Handler {
	sum, files := sha256.New(), http.FileServerFS(web)
	err := fs.WalkDir(web, ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		raw, err := fs.ReadFile(web, path)
		sum.Write(fmt.Appendf(nil, "%s %d\n", path, len(raw)))
		sum.Write(raw)
		return err
	})
	if err != nil {
		slog.Warn("site: files go out without a tag", "err", err)
		return files
	}
	tag := `"` + hex.EncodeToString(sum.Sum(nil)[:8]) + `"`
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("ETag", tag)
		files.ServeHTTP(w, r)
	})
}

func address(r *http.Request, header string) string {
	if header != "" {
		if a := r.Header.Get(header); a != "" {
			return a
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

type added struct {
	Rank  int            `json:"rank"` // 0 when it is off the end of the table
	Table []scores.Entry `json:"table"`
}

var (
	errRequest = errors.New("that is not a run")
	errOften   = errors.New("that is a lot of runs at once, so wait a minute and send it again")
)

func add(store *courses.Store, tables *scores.Store, w http.ResponseWriter, r *http.Request) (*added, error) {
	date, level := r.PathValue("date"), r.PathValue("level")
	f, err := store.Day(date)
	if err != nil {
		return nil, err
	}
	at := slices.IndexFunc(f.Levels, func(l lattice.Level) bool { return l.ID == level })
	if at < 0 {
		return nil, courses.ErrNotFound
	}
	if kind, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || kind != "application/json" {
		return nil, errRequest
	}
	var run scores.Run
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody)).Decode(&run); err != nil {
		return nil, errRequest
	}
	if err := scores.Check(f.Levels[at].Course, run); err != nil {
		slog.Info("site: refused a run", "date", date, "level", level, "why", err)
		return nil, err
	}
	rank, table, err := tables.Add(date, level, run)
	return &added{rank, table}, err
}

func reply(w http.ResponseWriter, v any, err error) {
	w.Header().Set("Content-Type", "application/json")
	if err != nil {
		status, text := http.StatusInternalServerError, "that didn't work"
		switch {
		case errors.Is(err, courses.ErrNotFound):
			status, text = http.StatusNotFound, "there is no such course"
		case errors.Is(err, errOften):
			status, text = http.StatusTooManyRequests, err.Error()
		case errors.Is(err, scores.ErrRun): // the log says why; saying it here would help a faker
			status, text = http.StatusBadRequest, scores.ErrRun.Error()
		case errors.Is(err, scores.ErrName), errors.Is(err, scores.ErrBlocked), errors.Is(err, errRequest):
			status, text = http.StatusBadRequest, err.Error()
		default:
			slog.Error("site", "err", err)
		}
		w.WriteHeader(status)
		v = map[string]string{"error": text}
	}
	if err := json.NewEncoder(w).Encode(v); err != nil {
		slog.Warn("site: sending a reply", "err", err)
	}
}
