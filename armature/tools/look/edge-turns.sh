#!/usr/bin/env bash
# Usage: bash tools/look/edge-turns.sh <rounds> <app folder> <app folder> ...   Dragging the edge between two panels (edge-drag.cjs), the versions taking turns, each round beginning with another one.
# Adds each drag to test-runs/edge-turns.jsonl. Run it through locked.sh with --alone; a run takes about 40 s. What came out: node tools/look/edge-sum.cjs
cd "$(dirname "$0")/../.."; N="$1"; shift; A=("$@"); export R6T_LIMIT=150000
for i in $(seq 1 "$N"); do for k in "${!A[@]}"; do a="${A[$(((k + i - 1) % ${#A[@]}))]}"; v="$(echo "$a" | tr '/' '-')"; r="edge-$v-$(date +%H%M%S)"
bash tools/harness/run.sh "$a" tools/look/edge-drag.cjs "$r" > "test-runs/$r.txt" 2>&1; head -1 "test-runs/$r.txt"
node -e 'const fs=require("fs"),[f,v,r]=process.argv.slice(1);if(!fs.existsSync(f)){console.log("nothing measured: "+r);process.exit(1)}for(const x of JSON.parse(fs.readFileSync(f,"utf8")))fs.appendFileSync("test-runs/edge-turns.jsonl",JSON.stringify({v,r,...x})+"\n")' "test-runs/$r/edge.json" "$v" "$r"; done; done
