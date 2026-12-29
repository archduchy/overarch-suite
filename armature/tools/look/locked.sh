#!/usr/bin/env bash
# Usage: bash tools/look/locked.sh <what> <command ...>   Runs a command that opens hidden windows while holding this PC's shared window lock.
# Waits for its turn, holds the lock at most 15 minutes, and only ever takes away its own; the pause afterwards gives others a turn.
L="D:/claude/claude app/work/look-audit/window.lock"; W="$1"; shift; ME="Armature restyle ($W), bash pid $$"
roomy() { [ "$(node -p 'os.freemem()>2147483648?1:0')" = 1 ]; }
# under 2 GB of free memory: wait (rule of the shared lock)
until roomy && mkdir "$L" 2>/dev/null; do sleep 3; done
echo "$ME, $(date '+%I:%M %p')" > "$L/owner.txt"
trap 'grep -qF "$ME" "$L/owner.txt" 2>/dev/null && rm -f "$L/owner.txt" && rmdir "$L" && sleep 5' EXIT
timeout 870 "$@"; exit $?
