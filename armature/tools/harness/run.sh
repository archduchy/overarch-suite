#!/usr/bin/env bash
# Usage: bash tools/harness/run.sh <app folder> <test script> [out name]     (paths relative to the project folder)
# Runs one test script against an app folder, hidden, with a throwaway profile and animations folder.
# At most 4 runs at a time on this PC; the others wait for a slot.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && (pwd -W 2>/dev/null || pwd))"
APP="$ROOT/$1"; SCRIPT="$ROOT/$2"; NAME="${3:-$(basename "$1")-$(basename "$2" .cjs)}"
RUN="$ROOT/test-runs/$NAME"; SLOTS="$ROOT/test-runs/.slots"; mkdir -p "$SLOTS"
SLOT=""
while [ -z "$SLOT" ]; do
  find "$SLOTS" -mindepth 1 -maxdepth 1 -mmin +8 -exec rmdir {} \; 2>/dev/null
  for n in 1 2 3 4; do if mkdir "$SLOTS/$n" 2>/dev/null; then SLOT="$SLOTS/$n"; break; fi; done
  [ -z "$SLOT" ] && sleep 1
done
trap 'rmdir "$SLOT" 2>/dev/null' EXIT
rm -rf "$RUN"; mkdir -p "$RUN/profile" "$RUN/animations"
[ -d "$ROOT/test-runs/fixtures" ] && cp -r "$ROOT/test-runs/fixtures/." "$RUN/animations/"
APPDIR="$ROOT/test-runs/runtime/resources/app"; mkdir -p "$APPDIR"
cmp -s "$ROOT/tools/harness/main.cjs" "$APPDIR/main.cjs" || cp "$ROOT/tools/harness/main.cjs" "$APPDIR/main.cjs"
[ -f "$APPDIR/package.json" ] || echo '{"name":"r6-animator-test","version":"0.0.0","main":"main.cjs"}' > "$APPDIR/package.json"
env -u ELECTRON_RUN_AS_NODE R6T_APP="$APP" R6T_SCRIPT="$SCRIPT" R6T_OUT="$RUN" R6ANIM_DIR="$RUN/animations" R6ANIM_MCP_PORT=0 \
  R6ANIM_TEST_HOOKS=1 "$ROOT/test-runs/runtime/electron.exe" --user-data-dir="$RUN/profile" > "$RUN/out.log" 2>&1
CODE=$?
node "$ROOT/tools/harness/show.cjs" "$RUN/result.json" "$CODE"
exit $CODE
