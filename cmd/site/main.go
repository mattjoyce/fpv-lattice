// Command site runs the public site: the pages, and the courses under -data whose day has come.
package main

import (
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"time"

	fpvlattice "github.com/mattjoyce/fpv-lattice"
	"github.com/mattjoyce/fpv-lattice/internal/courses"
	"github.com/mattjoyce/fpv-lattice/internal/site"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8080", "address to answer on")
	data := flag.String("data", "data/courses", "folder of saved courses")
	flag.Parse()
	if err := run(*addr, *data); err != nil {
		log.Fatal(err)
	}
}

func run(addr, data string) error {
	store, err := courses.Open(data)
	if err != nil {
		return err
	}
	web, err := fs.Sub(fpvlattice.Web(), "web")
	if err != nil {
		return err
	}
	fmt.Printf("Site: http://%s/\n", addr)
	srv := &http.Server{Addr: addr, Handler: site.New(store, web),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: time.Minute, IdleTimeout: 2 * time.Minute}
	return srv.ListenAndServe()
}
