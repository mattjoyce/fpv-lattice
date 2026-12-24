#!/bin/sh
# Bundle flight/ into web/flight.js, which the fly page loads. Run it after any change there. Needs bun.
set -eu
cd "$(dirname "$0")/.."
bun build flight/index.ts --format=esm --target=browser --outfile="${1:-web/flight.js}"
