#!/usr/bin/env bash
# Usage: bash tools/suite.sh <app folder> [test ...]   Runs the tests (all of tools/tests by default) side by side and prints a line per failure.
# Every test runs once. FAIL, ERROR, NO RESULT or 0 checks: the test failed, and this ends with exit code 1.
cd "$(dirname "$0")/.."; A="$1"; shift; T=("$@"); [ $# -eq 0 ] && T=($(cd tools/tests; ls *.cjs | grep -v "^lib\|^explore" | sed 's/\.cjs$//'))
mkdir -p test-runs/out
# ways-in-odd starts Blender some forty times: about 2 minutes by itself, longer beside others.
one() { local o="test-runs/out/$A-$1.txt" most=150000; [ "$1" = ways-in-odd ] && most=300000; R6T_LIMIT="${R6T_LIMIT:-$most}" bash tools/harness/run.sh "$A" "tools/tests/$1.cjs" "s-$A-$1" > "$o" 2>&1; }
for t in "${T[@]}"; do one "$t" & done; wait
bad=0; for t in "${T[@]}"; do o="test-runs/out/$A-$t.txt"; head -1 "$o" | cut -c1-200; grep -E "^FAIL" "$o" | cut -c1-${WIDE:-260}; head -1 "$o" | grep -qE ": ([1-9][0-9]*)/\1 pass$" || bad=1; done; exit $bad
