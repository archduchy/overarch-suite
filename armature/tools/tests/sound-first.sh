#!/bin/bash
# The first runs of the Sound view in the app, for the shared line of window tests: stops at once when a part it loads is missing or doesn't parse, instead of failing slowly.
cd "$(dirname "$0")/../.." || exit 1
for f in sound sound-audio sound-play sound-worker sound-worklet sound-view sound-mixer sound-pattern sound-library sound-clip sound-to-roblox sound-export; do
	[ -f "app/out/renderer/studio/$f.js" ] || { echo "MISSING app/out/renderer/studio/$f.js"; exit 3; }
	node --check "app/out/renderer/studio/$f.js" || exit 3
done
[ $# -gt 0 ] || set -- sound-view sound-panels
bash tools/suite.sh app "$@"
