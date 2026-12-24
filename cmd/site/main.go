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
	"github.com/mattjoyce/fpv-lattice/internal/scores"
	"github.com/mattjoyce/fpv-lattice/internal/site"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8080", "address to answer on")
	data := flag.String("data", "data/courses", "folder of saved courses")
	table := flag.String("scores", "data/scores", "folder of score tables")
	header := flag.String("ip-header", "", "header a proxy in front puts the visitor's address in, such as CF-Connecting-IP")
	flag.Parse()
	if err := run(*addr, *data, *table, *header); err != nil {
		log.Fatal(err)
	}
}

func run(addr, data, table, ipHeader string) error {
	store, err := courses.Open(data)
	if err != nil {
		return err
	}
	tables, err := scores.Open(table)
	if err != nil {
		return err
	}
	web, err := fs.Sub(fpvlattice.Web(), "web")
	if err != nil {
		return err
	}
	fmt.Printf("Site: http://%s/\n", addr)
	srv := &http.Server{Addr: addr, Handler: site.New(store, tables, web, ipHeader),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: time.Minute, IdleTimeout: 2 * time.Minute}
	return srv.ListenAndServe()
}
