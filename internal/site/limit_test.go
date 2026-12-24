package site

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/mattjoyce/fpv-lattice/internal/courses"
	"github.com/mattjoyce/fpv-lattice/internal/scores"
)

func TestLimiter(t *testing.T) {
	t.Parallel()
	at := time.Unix(1000, 0)
	l := newLimiter()
	l.now = func() time.Time { return at }
	for i := range burst {
		if !l.allow("a") {
			t.Fatalf("run %d of the burst was refused", i+1)
		}
	}
	if l.allow("a") {
		t.Error("one more than the burst was let in")
	}
	if !l.allow("b") {
		t.Error("one visitor's runs count against another")
	}
	if at = at.Add(every); !l.allow("a") || l.allow("a") {
		t.Error("the wait should give one run back, and only one")
	}
	for i := range forgetAt {
		l.full[string(rune(i))+"x"] = at
	}
	if at = at.Add(time.Hour); !l.allow("c") || len(l.full) != 1 {
		t.Errorf("%d visitors are still remembered", len(l.full))
	}
}

func TestVisitor(t *testing.T) {
	t.Parallel()
	for give, want := range map[string]string{
		"203.0.113.9": "203.0.113.9", "::ffff:203.0.113.9": "203.0.113.9", "2001:db8:1:2:3:4:5:6": "2001:db8:1:2::/64", "odd": "odd",
	} {
		if got := visitor(give); got != want {
			t.Errorf("%s is %s, want %s", give, got, want)
		}
	}
}

// Runs are counted by the proxy's header only when it is named, and the pages carry a tag.
func TestAddressAndTag(t *testing.T) {
	t.Parallel()
	const header = "CF-Connecting-IP"
	store, err := courses.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	tables, err := scores.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for name, last := range map[string]int{header: http.StatusNotFound, "": http.StatusTooManyRequests} {
		h := New(store, tables, fstest.MapFS{"a.js": {Data: []byte("1")}}, name)
		send := func(from string) int {
			r := httptest.NewRequest(http.MethodPost, "/api/scores/2026-01-01/3m-75", strings.NewReader("{}"))
			r.Header.Set(header, from)
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			return w.Code
		}
		for range burst {
			if got := send("203.0.113.1"); got != http.StatusNotFound {
				t.Fatalf("a run within the burst gave %d", got)
			}
		}
		if got := send("203.0.113.1"); got != http.StatusTooManyRequests {
			t.Errorf("one over the burst gave %d", got)
		}
		if got := send("203.0.113.2"); got != last {
			t.Errorf("with header %q, another address gave %d, want %d", name, got, last)
		}
		get := func(tag string) *httptest.ResponseRecorder {
			r := httptest.NewRequest(http.MethodGet, "/a.js", nil)
			r.Header.Set("If-None-Match", tag)
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			return w
		}
		if w := get("W/" + get("").Header().Get("ETag")); w.Code != http.StatusNotModified {
			t.Errorf("a file the browser has gave %d", w.Code)
		}
	}
}
