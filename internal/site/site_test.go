package site

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/mattjoyce/fpv-lattice/internal/courses"
	"github.com/mattjoyce/fpv-lattice/internal/lattice"
)

func TestOnlyDaysThatHaveCome(t *testing.T) {
	t.Parallel()
	store, err := courses.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	c, err := lattice.Build(lattice.Params{Size: 2, Cell: lattice.CellSize{4, 4, 4}, Gate: 2, Gates: 5, Seed: 9})
	if err != nil {
		t.Fatal(err)
	}
	today := store.Today()
	later := time.Now().UTC().AddDate(0, 0, 3).Format("2006-01-02")
	for name, date := range map[string]string{"Now": today, "Secret": later, "Undated": ""} {
		slug, err := store.Save(courses.File{Name: name, Course: c}, false)
		if err == nil {
			err = store.SetDate(slug, date, true)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	h := New(store, fstest.MapFS{"index.html": {Data: []byte("page")}, "courses/sample.json": {Data: []byte(`{"name":"Sample"}`)}})
	get := func(url string, want int) string {
		t.Helper()
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, url, nil))
		if w.Code != want {
			t.Errorf("%s gave %d, want %d", url, w.Code, want)
		}
		return w.Body.String()
	}
	if got := get("/courses/"+today+".json", http.StatusOK); !strings.Contains(got, `"name":"Now"`) || !strings.Contains(got, `"id":"6m-100"`) {
		t.Error("today's course came back without its name and levels")
	}
	if got := get("/courses/sample.json", http.StatusOK); !strings.Contains(got, "Sample") {
		t.Error("the sample is not served")
	}
	if got := get("/api/days", http.StatusOK); !strings.Contains(got, today) || strings.Contains(got, later) || strings.Contains(got, "Secret") {
		t.Errorf("the days are %s", got)
	}
	for _, name := range []string{later, "secret", "undated", "now", "schedule", "..%2fsecret"} {
		get("/courses/"+name+".json", http.StatusNotFound)
	}
	get("/builder/", http.StatusNotFound)
	get("/api/courses", http.StatusNotFound)
}
