// Package fpvlattice holds the pages: Web is the public site, Builder the course maker, which the public site never serves.
package fpvlattice

import "embed"

//go:embed web
var web embed.FS

//go:embed builder
var builder embed.FS

// Web is the public site's files, under web/.
func Web() embed.FS { return web }

// Builder is the course maker's files, under builder/.
func Builder() embed.FS { return builder }
