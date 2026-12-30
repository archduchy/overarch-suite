#!/bin/sh
# Every check, about six minutes. Run from anywhere: sh tests/all.sh
cd "$(dirname "$0")" || exit 1
PY=C:/Users/you/AppData/Local/Programs/Python/Python310/python.exe
L=$(mktemp -d)
( "$PY" -B -m unittest test_logic >"$L/logic" 2>&1; echo $? >"$L/logic.code" ) &
( "$PY" -B window_check.py place >"$L/window-place" 2>&1; echo $? >"$L/window-place.code" ) &
( "$PY" -B window_check.py closing >"$L/window-closing" 2>&1; echo $? >"$L/window-closing.code" ) &
( "$PY" -B window_check.py again >"$L/window-again" 2>&1; echo $? >"$L/window-again.code" ) &
( "$PY" -B window_check.py kit >"$L/kit" 2>&1; echo $? >"$L/kit.code" ) &
wait
"$PY" -B window_check.py >"$L/window" 2>&1; echo $? >"$L/window.code"   # by itself
"$PY" -B window_check.py places >"$L/window-places" 2>&1; echo $? >"$L/window-places.code"
for p in left more words; do "$PY" -B window_check.py $p >"$L/window-$p" 2>&1; echo $? >"$L/window-$p.code"; done
bad=0
for c in "$L"/*.code; do
  f=${c%.code}; r=$(cat "$c"); echo "$(basename "$f"): $([ "$r" = 0 ] && echo ok || echo FAILED)  $(grep -E '^Ran|failed$|all ok' "$f" | tail -1)"
  grep -o 'left behind, a file in it is still held: .*' "$f"
  [ "$r" = 0 ] || { bad=1; grep -vE '^ok' "$f" | tail -40; }
done
rm -r "$L"; exit $bad
