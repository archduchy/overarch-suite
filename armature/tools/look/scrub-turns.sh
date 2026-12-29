#!/usr/bin/env bash
# Usage: bash tools/look/scrub-turns.sh <runs> <app folder> <app folder> ...   Scrubbing 100 bones (scrub.cjs), the versions taking turns, five scrubs a run.
# Adds a line per scrub to test-runs/scrub-turns.txt: version, middle, p95, worst, how busy the PC was. Run it through locked.sh; 4 runs of two versions fit in one lock.
cd "$(dirname "$0")/../.."; N="$1"; shift; export R6T_LIMIT=120000
for i in $(seq 1 "$N"); do for a in "$@"; do v="$(basename "$a")"; bash tools/harness/run.sh "$a" tools/look/scrub.cjs "scrub-$v" > "test-runs/scrub-$v.txt" 2>&1
sed -nE "s/.*the time moved: ([0-9]+) frames, middle ([0-9.]+) p95 ([0-9.]+) worst ([0-9.]+); PC ([0-9]+) .*/$v frames \1 middle \2 p95 \3 worst \4 busy \5/p" "test-runs/scrub-$v.txt" >> test-runs/scrub-turns.txt; done; done
