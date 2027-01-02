#!/usr/bin/env bash
# Usage: bash tools/look/finished.sh <window|crash|hidden|ending|background|drag-window|try-build> [arguments]
# A check of the finished program that nobody hears. --mute-audio keeps the program's own sounds in; the boxes Windows draws for it (a crash, unsaved work)
# come with a sound of Windows', and no_sound.py keeps that one in. The checks start only from here.
set -u
cd "$(dirname "$0")/../.." && N="$1" && shift
export ARMATURE_SILENT=1
case "$N" in
	try-build) exec python tools/look/no_sound.py 840 powershell -NoProfile -File tools/try-build.ps1 "$@";;
	*) exec python tools/look/no_sound.py 840 node "tools/look/$N.cjs" "$@";;
esac
