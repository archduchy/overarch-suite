#!/bin/sh
# Every check, about ten minutes. Run from anywhere: sh tests/all.sh
cd "$(dirname "$0")" || exit 1
PY=C:/Users/you/AppData/Local/Programs/Python/Python310/python.exe
L=$(mktemp -d)
# a file left open is an error; one met while it is cleared away is only printed, so the output counts too
one() { n=$1; shift; "$PY" -B -W default -W error::ResourceWarning "$@" >"$L/$n" 2>&1; r=$?; [ "$r" = 0 ] && grep -q ResourceWarning "$L/$n" && r=1; echo "$r" >"$L/$n.code"; }
for t in scan library send media inventory; do one "$t" -m unittest "test_$t" & done
one window-place window_check.py place &
one window-closing window_check.py closing &
wait
one window window_check.py   # alone: it measures times
one window-listening window_check.py listening
one window-leaving window_check.py leaving
one window-notes window_check.py notes
one window-long window_check.py long
one window-looking window_check.py looking
one window-wording window_check.py wording
bad=0
for c in "$L"/*.code; do
  f=${c%.code}; r=$(cat "$c"); echo "$(basename "$f"): $([ "$r" = 0 ] && echo ok || echo FAILED)  $(grep -E '^Ran|failed$|all ok' "$f" | tail -1)  $(grep -c '^ok' "$f") lines ok"
  [ "$r" = 0 ] || { bad=1; grep -vE '^ok' "$f" | tail -40; }
done
rm -r "$L"; exit $bad
