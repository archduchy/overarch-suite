#!/bin/bash
# Every test, each group in a throwaway folder of its own, six at a time. sh tests/all.sh
cd "$(dirname "$0")" || exit 1
out=$(mktemp -d); bad=0; n=0
for t in "test_question.py" "test_restart.py Works" "test_restart.py Trouble" "test_restart.py Slow" "test_restart.py Files" "test_hide.py" "test_server.py" "test_end.py" "test_emboss.py" "test_armature.py" "test_link.py" "test_base_folders.py" "test_base_link.py" "test_taste.py" "test_taste_page.py" "test_app_marquee.py" "test_app_marquee_copies.py Copies Dump Limits" "test_app_marquee_copies.py Back Same Luau" "test_app_marquee_views.py Views" "test_app_marquee_views.py Match" "test_app_easel.py" "test_app_keystone.py" "test_app_relay.py" "test_app_commons.py" "test_app_foley.py" "test_app_airtime.py" "test_shelf.py" "test_desk_tables.py" "test_desk_texts.py" "test_desk_refs.py" "test_desk_blind.py" "test_desk_settings.py" \
  "test_pics_tools.py" "test_textures.py" "test_fx_files.py" "test_fx_show.py" "test_fx_gui.py" "test_fx_mends.py" "test_models.py" "test_rbxfile.py" "test_easel_near.py" "test_state_after.py" "test_whole.py" "test_update.py Base Sessions.test_opened_with_220 Sessions.test_opened_with_230" "test_update.py Sessions.test_the_real_210" "test_update.py Sessions.test_the_real_220" "test_update.py Sessions.test_the_real_230" "test_update.py Sessions.test_the_real_231" "test_update.py Sessions.test_the_real_240" "test_update.py Sessions.test_the_real_241" "test_update.py Sessions.test_what_had_failed_already Sessions.test_a_call_and_a_job_over_the_swap Takes" "test_app_tether.py" "test_guides.py" "test_formats.py" "test_registry.py" "test_control.py" "test_window.py" "test_real.py RealTest.test_commons RealTest.test_airtime" "test_real.py RealTest.test_relay" \
  "test_real.py RealTest.test_keystone" "test_real.py RealTest.test_open_and_close" "test_real.py RealTest.test_close_never_forces"; do
  while [ "$(jobs -r | wc -l)" -ge 6 ]; do sleep 0.5; done
  n=$((n+1)); (python $t > "$out/$n.txt" 2>&1; echo $? > "$out/$n.rc"; echo "$t" > "$out/$n.name") &
done
wait
[ -n "$CLAUDE_CODE_EXECPATH" ] || { bad=1; echo "FAIL  the two tests with the real Claude Code did not run (CLAUDE_CODE_EXECPATH is not set)"; }
for f in test_*.py; do grep -qs "^$f" "$out"/*.name || { bad=1; echo "FAIL  $f did not run"; }; done
for i in $(seq 1 $n); do
  if [ "$(cat "$out/$i.rc")" = 0 ] && grep -q '^Ran [1-9]' "$out/$i.txt"; then echo "ok    $(cat "$out/$i.name") $(grep -o 'skipped=[0-9]*' "$out/$i.txt")"; grep '^NOTE' "$out/$i.txt"; else bad=1; echo "FAIL  $(cat "$out/$i.name")"; tail -40 "$out/$i.txt"; fi
done
rm -rf "$out"; exit $bad
