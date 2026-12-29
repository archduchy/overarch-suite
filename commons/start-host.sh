#!/bin/sh
# Starts the host on Mac or Linux. Ctrl+C stops it. Needs Node.js 22.13 or newer.
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null 2>&1 || { echo "Node.js is missing. Get version 22 or newer from https://nodejs.org"; exit 1; }
[ -d node_modules/ws ] || { echo "First start: fetching one small package..."; npm ci --omit=dev || exit 1; }
exec node host/main.mjs "$@"
