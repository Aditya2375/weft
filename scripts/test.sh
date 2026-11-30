#!/bin/sh
# Everything except the browser test and the mutation script.
set -e
cd "$(dirname "$0")/.."
node tests/units.mjs
node tests/fuzz.mjs 1000
