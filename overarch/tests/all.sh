#!/bin/sh
# Every check side by side, about a minute. Run from anywhere: sh tests/all.sh
cd "$(dirname "$0")" || exit 1
PY=C:/Users/you/AppData/Local/Programs/Python/Python310/python.exe
L=$(mktemp -d)
for t in test_registry test_control.Opening test_control.Failing test_control.Closing test_control.Restarting test_control.Matching test_control.Betas test_control.Browsers test_control.Leaving; do
  ( "$PY" -W ignore -m unittest $t >"$L/$t" 2>&1; echo $? >"$L/$t.code" ) & done
for w in kit place signout renew; do ( "$PY" window_check.py $w >"$L/window-$w" 2>&1; echo $? >"$L/window-$w.code" ) & done
wait
"$PY" window_check.py >"$L/window" 2>&1; echo $? >"$L/window.code"   # alone: it is the most timing-sensitive one
bad=0
for c in "$L"/*.code; do
  f=${c%.code}; r=$(cat "$c"); echo "$(basename "$f"): $([ "$r" = 0 ] && echo ok || echo FAILED)  $(grep -E '^Ran|failed$|all ok' "$f" | tail -1)"
  [ "$r" = 0 ] || { bad=1; grep -vE '^ok' "$f" | tail -40; }
done
rm -r "$L"; exit $bad
