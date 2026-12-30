#!/bin/sh
# Every check but the browsers, about 6 minutes. Run from anywhere: sh tests/all.sh
# Only those without a window: sh tests/all.sh plain   Only the windows: sh tests/all.sh windows (they need the PC's lock for windows)
cd "$(dirname "$0")" || exit 1
PY=${LOCALAPPDATA:?}/Programs/Python/Python310/python.exe
L=$(mktemp -d)
one() { n=$1; shift; "$PY" -B -W ignore "$@" >"$L/$n" 2>&1; echo $? >"$L/$n.code"; }
if [ "$1" != windows ]; then
  for t in test_registry test_window test_control.Opening test_control.Failing test_control.Closing test_control.Restarting test_control.Matching test_control.Betas test_control.Browsers test_control.Leaving; do
    one $t -m unittest $t & done
  one window-kit window_check.py kit &
  wait
fi
if [ "$1" != plain ]; then
  # one after another: several at once on a full PC, and a window's program takes far longer to end
  for w in closed lost killed signout told front; do one end-$w window_end.py $w; done
  for w in place signout renew; do one window-$w window_check.py $w; done
  one window window_check.py
fi
bad=0
for c in "$L"/*.code; do
  f=${c%.code}; r=$(cat "$c"); echo "$(basename "$f"): $([ "$r" = 0 ] && echo ok || echo FAILED)  $(grep -E '^Ran|failed$|all ok|in step' "$f" | tail -1)  $(grep -c '^ok' "$f") lines ok"
  [ "$r" = 0 ] || { bad=1; grep -vE '^ok' "$f" | tail -60; }
done
[ -z "$KEEP" ] || cp -r "$L" "$KEEP"
rm -r "$L"; exit $bad
