#!/usr/bin/env bash
# Runs a heavy command when a slot is free, so many builders can share this PC.
# slot.sh run <command...>   tests, type checks, lint, builds (3 at once)
# slot.sh dev <command...>   dev servers and browsers, held until they exit (3 at once)
pool="$1"; shift
max=3; dir="$(cd "$(dirname "$0")" && pwd)/.slots"; mkdir -p "$dir"
for _ in $(seq 1 "${SLOT_WAIT:-600}"); do
  for n in $(seq 1 $max); do
    s="$dir/$pool-$n"
    if mkdir "$s" 2>/dev/null; then
      echo $$ > "$s/pid"; trap 'rm -rf "$s"' EXIT INT TERM
      "$@"; exit $?
    fi
    p=$(cat "$s/pid" 2>/dev/null)
    if [ -n "$p" ]; then kill -0 "$p" 2>/dev/null || rm -rf "$s"
    elif [ -n "$(find "$s" -maxdepth 0 -mmin +1 2>/dev/null)" ]; then rm -rf "$s"; fi
  done
  sleep 1
done
echo "slot.sh: no free $pool slot in time" >&2; exit 75
