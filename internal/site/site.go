// Package site serves the public pages and the courses whose day has come. Nothing here says that a later course exists.
package site

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"

	"github.com/mattjoyce/fpv-lattice/internal/courses"
)

// The pages use only their own files; the flight core is WebAssembly, and Three.js draws labels to blobs.
const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; " +
	"base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

// New serves the pages at /, each day's course at /courses/<date>.json, and the days so far at /api/days.
func New(store *courses.Store, web fs.FS) http.Handler {
	files := http.FileServerFS(web)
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
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-cache")
		h.Set("Content-Security-Policy", policy)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		mux.ServeHTTP(w, r)
	})
}

func reply(w http.ResponseWriter, v any, err error) {
	if err != nil {
		slog.Error("site", "err", err)
		http.Error(w, "that didn't work", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(v); err != nil {
		slog.Warn("site: sending a reply", "err", err)
	}
}
