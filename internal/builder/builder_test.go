package builder

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/mattjoyce/fpv-lattice/internal/courses"
)

const settings = `"width":3,"length":3,"height":2,"cell":[4,4,4],"gate":9,"gates":6,"seed":7,"struts":90,"walls":10`

func testServer(t *testing.T) func(method, url, body string, want int) map[string]any {
	t.Helper()
	store, err := courses.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	pages := fstest.MapFS{"index.html": {Data: []byte("page")}, "courses/sample.json": {Data: []byte(`{"name":"Sample"}`)}}
	h := New(store, pages, pages)
	return func(method, url, body string, want int) map[string]any {
		t.Helper()
		r := httptest.NewRequest(method, "http://localhost:8090"+url, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s gave %d, want %d: %s", method, url, w.Code, want, w.Body)
		}
		var out map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return out
	}
}

func TestBuildFitsTheGate(t *testing.T) {
	t.Parallel()
	do := testServer(t)
	got := do("POST", "/api/build", "{"+settings+"}", http.StatusOK)
	course, _ := got["course"].(map[string]any)
	if course["gate"] != 3.0 {
		t.Errorf("a 9 m gate in 4 m cells came back as %v, want 3", course["gate"])
	}
	if faces, _ := got["faces"].([]any); len(faces) != 4*3*2+3*3*3+3*2*4 {
		t.Errorf("got %d faces", len(faces))
	}
	do("POST", "/api/build", `{"width":0}`, http.StatusBadRequest)
	do("POST", "/api/build", `{"wdith":3}`, http.StatusBadRequest)
}

func TestSavedCourseIsServed(t *testing.T) {
	t.Parallel()
	do := testServer(t)
	body := `{"name":"First one","design":{` + strings.Replace(settings, `"gate":9`, `"gate":2`, 1) + `}}`
	do("POST", "/api/courses", body, http.StatusOK)
	if got := do("POST", "/api/courses", body, http.StatusConflict); got["exists"] != true {
		t.Errorf("a second save gave %v", got)
	}
	if got := do("GET", "/courses/first-one.json", "", http.StatusOK); got["name"] != "First one" || got["beams"] == nil {
		t.Errorf("the course file has name %v", got["name"])
	}
	if got := do("GET", "/courses/sample.json", "", http.StatusOK); got["name"] != "Sample" {
		t.Errorf("the sample has name %v", got["name"])
	}
	do("PUT", "/api/courses/first-one/date", `{"date":"2999-01-01"}`, http.StatusOK)
	do("PUT", "/api/courses/first-one/date", `{"date":"1999-01-01"}`, http.StatusBadRequest)
	do("DELETE", "/api/courses/first-one", "", http.StatusOK)
	do("GET", "/courses/first-one.json", "", http.StatusNotFound)
}

func TestOnlyThisMachine(t *testing.T) {
	t.Parallel()
	store, err := courses.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	h := New(store, fstest.MapFS{}, fstest.MapFS{})
	for name, tc := range map[string]struct {
		host, origin string
		want         int
	}{
		"localhost":      {"localhost:8090", "", http.StatusOK},
		"loopback":       {"127.0.0.1:8090", "http://127.0.0.1:8090", http.StatusOK},
		"IPv6 loopback":  {"[::1]:8090", "", http.StatusOK},
		"another name":   {"evil.example:8090", "", http.StatusForbidden},
		"another origin": {"localhost:8090", "https://evil.example", http.StatusForbidden},
	} {
		r := httptest.NewRequest("POST", "http://"+tc.host+"/api/build", strings.NewReader("{"+settings+"}"))
		r.Header.Set("Content-Type", "application/json")
		if tc.origin != "" {
			r.Header.Set("Origin", tc.origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Errorf("%s: got %d, want %d", name, w.Code, tc.want)
		}
	}
}
