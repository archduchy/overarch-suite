#!/usr/bin/env bash
# Usage: bash tools/look/locked.sh [options] <what> <command ...>   Runs a command that opens hidden windows while holding this PC's shared window lock.
# Stands in the line all apps share (first come, first served): with-lock.sh waits, takes the lock, gives it back and passes the exit code on.
# Options go to the line as they are: --free (the hidden tests of suite.sh and run.sh: own folder, profile and port, so runs from different
# worktrees may overlap; never the finished program, never two runs in one folder), --alone (measures speed), --beside, --plain, --live, --min N, --gb N.
# Plan at most about 10 minutes a turn, with small tests together in one; the 870 seconds only stop what hangs.
LINE="${WINDOW_LINE:-D:/claude/claude app/work/shell/with-lock.sh}"
roomy() { [ "$(node -p 'os.freemem()>2147483648?1:0')" = 1 ]; }
if [ "$1" = --turn ]; then shift
	# our turn, but under 2 GB of free memory (rule of the shared lock): wait a minute, then let the next one go first (76)
	for i in 1 2 3 4 5 6 7 8 9 10 11 12; do roomy && { timeout 870 "$@"; exit $?; }; sleep 5; done
	exit 76
fi
O=(); while :; do case "$1" in
	--free|--alone|--beside|--plain|--live) O+=("$1"); shift;;
	--min|--gb) O+=("$1" "$2"); shift 2;;
	*) break;;
esac; done
W="$1"; shift
[ -f "$LINE" ] || { echo "the shared line is missing: $LINE"; exit 1; }
while :; do
	until roomy; do sleep 10; done
	sh "$LINE" "${O[@]}" "Armature ($W)" bash "$0" --turn "$@"; R=$?
	[ $R = 76 ] || exit $R
done
