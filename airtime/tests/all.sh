#!/bin/sh
# Every check. Run from anywhere: sh tests/all.sh   Only those with a window: sh tests/all.sh windows   Only those without: sh tests/all.sh pages
# The windows run one after another: they are timing-sensitive, and the PC has one lock for them.
cd "$(dirname "$0")" || exit 1
PY=C:/Users/you/AppData/Local/Programs/Python/Python310/python.exe
L=$(mktemp -d); bad=0
one() { n=$1; shift; "$PY" -B -W ignore "$@" >"$L/$n" 2>&1; r=$?
  echo "$n: $([ $r = 0 ] && echo ok || echo FAILED)  $(grep -c '^ok' "$L/$n") lines ok"
  [ $r = 0 ] || { bad=1; grep -vE '^ok' "$L/$n" | tail -60; }; }
[ "$1" = windows ] || one run run.py
if [ "$1" != pages ]; then for t in window_close window_check window_screens window_kit; do one $t $t.py; done; fi
rm -r "$L"; exit $bad
