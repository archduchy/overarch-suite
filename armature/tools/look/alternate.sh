#!/usr/bin/env bash
# Usage: bash tools/look/alternate.sh <runs> <app folder> <app folder> ...   The speed with a 100-bone model, the versions taking turns so that a busy PC hits them alike. Run it through locked.sh.
cd "$(dirname "$0")/../.."; N="$1"; shift; export R6T_ONLY=hundred R6T_LIMIT=120000
for i in $(seq 1 "$N"); do for a in "$@"; do n="alt-$(basename "$a")${R6T_THEME:+-$R6T_THEME}-$i"; bash tools/harness/run.sh "$a" tools/look/speed.cjs "$n" > "test-runs/$n.txt" 2>&1; echo "$i $(basename "$a") $(head -1 "test-runs/$n.txt" | grep -o '[0-9]*/[0-9]* pass')"; done; done
for a in "$@"; do echo "== $(basename "$a")"; for i in $(seq 1 "$N"); do cat "test-runs/alt-$(basename "$a")${R6T_THEME:+-$R6T_THEME}-$i.txt"; done | node -e '
const r={};for(const l of require("fs").readFileSync(0,"utf8").split("\n")){const m=l.match(/note (.+?)\s+middle ([\d.]+)\s+p95 ([\d.]+)\s+worst ([\d.]+)\s+over50 (\d+)\/\d+\s+work ([\d.]+)/);if(m)(r[m[1]]??=[]).push(m.slice(2).map(Number))}
const mid=(a)=>{a=[...a].sort((x,y)=>x-y);return a[a.length>>1]};for(const [k,v] of Object.entries(r))console.log(k.padEnd(28),"middle",v.map(x=>x[0]).join(" "),"| p95",mid(v.map(x=>x[1])),"| worst",Math.max(...v.map(x=>x[2])),"| over 50 ms",v.reduce((s,x)=>s+x[3],0),"| work",v.map(x=>x[4]).join(" "))'; done
