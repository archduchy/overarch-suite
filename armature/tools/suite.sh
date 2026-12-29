#!/usr/bin/env bash
# Usage: bash tools/suite.sh <app folder> [test ...]   Runs the tests (all of tools/tests by default) side by side and prints a line per failure.
# A run that never got the page up (a busy PC) is repeated once. A line that ends in ERROR didn't get through all its checks, whatever its numbers say.
cd "$(dirname "$0")/.."; A="$1"; shift; T=("$@"); [ $# -eq 0 ] && T=($(cd tools/tests; ls *.cjs | grep -v "^lib\|^explore" | sed 's/\.cjs$//'))
mkdir -p test-runs/out
# ways-in-odd starts Blender some forty times: about 2 minutes by itself, longer beside others.
one() { local o="test-runs/out/$A-$1.txt" most=150000; [ "$1" = ways-in-odd ] && most=300000; for n in 1 2; do R6T_LIMIT="${R6T_LIMIT:-$most}" bash tools/harness/run.sh "$A" "tools/tests/$1.cjs" "s-$A-$1" > "$o" 2>&1; grep -q ": 0/0 pass" "$o" || break; done; }
for t in "${T[@]}"; do one "$t" & done; wait
for t in "${T[@]}"; do head -1 "test-runs/out/$A-$t.txt" | cut -c1-200; grep -E "^FAIL" "test-runs/out/$A-$t.txt" | cut -c1-${WIDE:-260}; done
