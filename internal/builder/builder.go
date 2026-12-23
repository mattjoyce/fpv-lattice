// Package builder serves the course maker to its owner's own machine: the page, a live build of the settings on it, and the
// saved courses with their dates. It has no log-in, so it answers only requests addressed to this machine.
package builder

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"strings"

	"github.com/mattjoyce/fpv-lattice/internal/courses"
	"github.com/mattjoyce/fpv-lattice/internal/lattice"
)

const maxBody = 1 << 16

type server struct{ store *courses.Store }

// limits is what the page's gate fields may hold for the lattice on show.
type limits struct {
	GateMin  float64 `json:"gate_min"`
	GateMax  float64 `json:"gate_max"`
	GateStep float64 `json:"gate_step"`
	Gates    int     `json:"gates"`
}

type built struct {
	Course *lattice.Course `json:"course"`
	Faces  []lattice.Face  `json:"faces"`
	Limits limits          `json:"limits"`
}

type saving struct {
	Name    string         `json:"name"`
	Replace bool           `json:"replace"`
	Design  lattice.Design `json:"design"`
}

// New serves the public site's pages at /, the builder at /builder/, and the builder's API.
func New(store *courses.Store, web, pages fs.FS) http.Handler {
	s := server{store}
	mux := http.NewServeMux()
	mux.Handle("GET /", http.FileServerFS(web))
	mux.Handle("GET /builder/", http.StripPrefix("/builder", http.FileServerFS(pages)))
	mux.HandleFunc("GET /courses/{file}", func(w http.ResponseWriter, r *http.Request) {
		slug, _ := strings.CutSuffix(r.PathValue("file"), ".json")
		f, err := store.Load(slug)
		if errors.Is(err, courses.ErrNotFound) {
			http.FileServerFS(web).ServeHTTP(w, r)
			return
		}
		reply(w, f, err)
	})
	mux.HandleFunc("POST /api/build", s.build)
	mux.HandleFunc("GET /api/courses", s.list)
	mux.HandleFunc("POST /api/courses", s.save)
	mux.HandleFunc("DELETE /api/courses/{slug}", func(w http.ResponseWriter, r *http.Request) {
		reply(w, struct{}{}, store.Delete(r.PathValue("slug")))
	})
	mux.HandleFunc("PUT /api/courses/{slug}/date", s.date)
	return onlyHere(http.NewCrossOriginProtection().Handler(mux))
}

// onlyHere refuses other host names, so a page elsewhere can't reach the builder by pointing its own name at this machine.
func onlyHere(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		if ip := net.ParseIP(strings.Trim(host, "[]")); host != "localhost" && (ip == nil || !ip.IsLoopback()) {
			http.Error(w, "the builder answers only on this machine", http.StatusForbidden)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'") // no page can put this one under its visitors' clicks
		next.ServeHTTP(w, r)
	})
}

func (s server) build(w http.ResponseWriter, r *http.Request) {
	var d lattice.Design
	if !read(w, r, &d) {
		return
	}
	d.Params = d.Fit()
	c, err := d.Build()
	if err != nil {
		reply(w, nil, err)
		return
	}
	n := c.Dimensions()
	out := built{Course: c, Faces: c.Faces(), Limits: limits{Gates: min(lattice.MaxGates, lattice.FaceCapacity(n[0], n[2], n[1], c.FullFace))}}
	out.Limits.GateMin, out.Limits.GateMax, out.Limits.GateStep = c.GateLimits()
	reply(w, out, nil)
}

func (s server) save(w http.ResponseWriter, r *http.Request) {
	var in saving
	if !read(w, r, &in) {
		return
	}
	c, err := in.Design.Build()
	if err != nil {
		reply(w, nil, err)
		return
	}
	slug, err := s.store.Save(courses.File{Name: in.Name, Edited: len(in.Design.GateFaces) != 0, Course: c}, in.Replace)
	reply(w, map[string]string{"slug": slug}, err)
}

func (s server) list(w http.ResponseWriter, _ *http.Request) {
	list, err := s.store.List()
	reply(w, map[string]any{"courses": list, "today": s.store.Today()}, err)
}

func (s server) date(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Date  string `json:"date"`
		Today bool   `json:"today"`
	}
	if read(w, r, &in) {
		reply(w, struct{}{}, s.store.SetDate(r.PathValue("slug"), in.Date, in.Today))
	}
}

func read(w http.ResponseWriter, r *http.Request, into any) bool {
	if kind, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || kind != "application/json" {
		http.Error(w, "send JSON", http.StatusUnsupportedMediaType)
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(into); err != nil {
		send(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return false
	}
	return true
}

// reply sends v, or err with the status that suits it. An error nobody expected is logged, not shown.
func reply(w http.ResponseWriter, v any, err error) {
	status := http.StatusOK
	switch {
	case err == nil:
		send(w, status, v)
		return
	case errors.Is(err, courses.ErrNotFound):
		status = http.StatusNotFound
	case errors.Is(err, courses.ErrExists), errors.Is(err, courses.ErrTaken), errors.Is(err, courses.ErrToday), errors.Is(err, courses.ErrLocked):
		status = http.StatusConflict
	case errors.Is(err, lattice.ErrParams), errors.Is(err, courses.ErrName), errors.Is(err, courses.ErrDate):
		status = http.StatusBadRequest
	default:
		slog.Error("builder", "err", err)
		send(w, http.StatusInternalServerError, map[string]string{"error": "that didn't work; the builder's window says why"})
		return
	}
	body := map[string]any{"error": strings.TrimPrefix(err.Error(), "lattice: ")}
	if errors.Is(err, courses.ErrExists) {
		body["exists"] = true
	}
	if errors.Is(err, courses.ErrToday) {
		body["today"] = true
	}
	send(w, status, body)
}

func send(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		slog.Warn("builder: sending a reply", "err", err)
	}
}
