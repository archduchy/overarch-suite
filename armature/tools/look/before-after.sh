#!/usr/bin/env bash
# Usage: bash tools/look/before-after.sh <app folder> <name> [dark|light]   Pictures and speed of one version into test-runs/look-<name>-*. Run it through locked.sh.
cd "$(dirname "$0")/../.."; export R6T_THEME="${3:-dark}" R6T_LIMIT=420000
bash tools/harness/run.sh "$1" tools/look/pictures.cjs "look-$2-pictures"; [ -n "${PICS_ONLY:-}" ] || bash tools/harness/run.sh "$1" tools/look/speed.cjs "look-$2-speed"
