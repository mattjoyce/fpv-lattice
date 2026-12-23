// Command builder runs the course maker on this machine. Courses are saved under -data, which git ignores: a public repo is no
// place for next week's courses.
package main

import (
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"time"

	fpvlattice "github.com/mattjoyce/fpv-lattice"
	"github.com/mattjoyce/fpv-lattice/internal/builder"
	"github.com/mattjoyce/fpv-lattice/internal/courses"
)

func main() {
	port := flag.String("port", "8090", "port on this machine")
	data := flag.String("data", "data/courses", "folder for saved courses")
	flag.Parse()
	if err := run(*port, *data); err != nil {
		log.Fatal(err)
	}
}

func run(port, data string) error {
	store, err := courses.Open(data)
	if err != nil {
		return err
	}
	web, err := fs.Sub(fpvlattice.Web(), "web")
	if err != nil {
		return err
	}
	pages, err := fs.Sub(fpvlattice.Builder(), "builder")
	if err != nil {
		return err
	}
	l, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", port))
	if err != nil {
		return err
	}
	fmt.Printf("Course builder: http://localhost:%s/builder/\n", port)
	srv := &http.Server{Handler: builder.New(store, web, pages), ReadHeaderTimeout: 5 * time.Second}
	return srv.Serve(l)
}
