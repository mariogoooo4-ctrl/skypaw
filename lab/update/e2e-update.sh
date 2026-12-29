#!/usr/bin/env bash
# Update lab, part 2, run step (GitHub macOS runner only), after lab/update/e2e-build.sh:
# serves the new build on 127.0.0.1 (python3 -m http.server, latest.json from the release's own
# manifest code), installs the old build like a user (quarantined .dmg -> /Applications, opened
# with `open`), lets it update itself and asserts the outcome.
#
#   OUT=lab-out/banner bash lab/update/e2e-update.sh banner   # a real mouse click on the banner's Restart
#   OUT=lab-out/hook   bash lab/update/e2e-update.sh hook     # SKYPAW_LAB_UPDATE=1: the app restarts by itself
#
# Asserts: /Applications/Skypaw.app is the new version, a new process runs the new executable
# from /Applications after the restart, the update UI shows no error, no crash report, no
# "(previous version)" copy left behind. Exit 0 = PASS, 1 = FAIL (summary.txt says why).
set -uo pipefail
LABDIR=$(cd "$(dirname "$0")" && pwd)
source "$LABDIR/common.sh"
TRIGGER="${1:-banner}"
LAB_BUILD="${LAB_BUILD:-$RUNNER_TEMP/lab-build}"
source "$LAB_BUILD/versions.env"
APP=/Applications/Skypaw.app
SRV="$RUNNER_TEMP/lab-srv"

build_probe
system_info
: >"$SUM"
kv trigger "$TRIGGER"; kv arch "$(uname -m)"; kv macos "$(sw_vers -productVersion)"
kv old_version "$OLD_VERSION"; kv new_version "$NEW_VERSION"

step "Gatekeeper"
gatekeeper_on

step "serve the new version on 127.0.0.1:$PORT"
rm -rf "$SRV"; mkdir -p "$SRV"
cp "$LAB_BUILD/new/Skypaw-Mac.app.tar.gz" "$LAB_BUILD/new/Skypaw-Mac.app.tar.gz.sig" "$SRV/"
python3 -I "$LABDIR/local_manifest.py" --dir "$SRV" --version "$NEW_VERSION" --base-url "http://127.0.0.1:$PORT" --out "$SRV/latest.json" | tee -a "$LOG"
sed -E 's/"signature": "[^"]*"/"signature": "<omitted>"/' "$SRV/latest.json" >"$OUT/latest.json"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$SRV" >"$OUT/http.log" 2>&1 &
SRV_PID=$!
sleep 2
curl -fsS "http://127.0.0.1:$PORT/latest.json" >/dev/null && note "server up (pid $SRV_PID)" || note "server NOT reachable"
cleanup() { kill "$SRV_PID" 2>/dev/null; pkill -x "$EXE" 2>/dev/null; hdiutil detach "${MNT:-/nonexistent}" >/dev/null 2>&1; }
trap cleanup EXIT

step "install the old version like a user: quarantined .dmg -> /Applications"
pkill -x "$EXE" 2>/dev/null; sleep 1
rm -rf "$APP"
mkdir -p "$HOME/Downloads"; DMG="$HOME/Downloads/Skypaw-Mac-lab.dmg"
cp "$LAB_BUILD/old/Skypaw-Mac.dmg" "$DMG"
quarantine_like_browser "$DMG"
MNT=$(hdiutil attach -noautoopen "$DMG" 2>>"$LOG" | awk -F'\t' '/\/Volumes\//{print $NF}' | tail -n1)
note "mounted at '$MNT'"
ditto "$MNT/Skypaw.app" "$APP"
xattr -p com.apple.quarantine "$APP" >/dev/null 2>&1 || quarantine_tree "$APP"
hdiutil detach "$MNT" >>"$LOG" 2>&1; MNT=""
inspect before "$APP"

LAUNCH_ENV=""
[ "$TRIGGER" = hook ] && LAUNCH_ENV="SKYPAW_LAB_UPDATE=1"
approve_and_launch "$APP" asis spctl-add xattr-clear
if [ -z "${PID:-}" ]; then kv result "FAIL: the old version did not launch"; collect_logs; exit 1; fi
OLD_PID=$PID
ERR_FILE=$(ls -t "$OUT"/app-*.err 2>/dev/null | head -n1)

step "main window"
sleep 2; prep_main "$PID"; shot 01-started
open_settings "$PID"; shot 02-settings

if [ "$TRIGGER" = hook ]; then
  sleep 15
  if ! grep -q '\[update\] hook on' "$ERR_FILE" 2>/dev/null; then
    kv result "SKIP: this build has no SKYPAW_LAB_UPDATE hook (src/dev/labUpdate.ts)"; collect_logs; exit 0
  fi
  step "hook: the app checks, downloads and restarts by itself"
  T_CLICK=$(now); kv click hook
  observe_restart "$APP" "$OLD_PID" 300
else
  step "wait for the banner"
  watch_until_ready "$PID" 600; rc=$?
  kv watch_result "$rc"
  shot 03-after-wait
  if [ $rc -ne 0 ]; then
    kv result "FAIL: no update offered (watch=$rc): $(update_texts "$PID")"
    grep -h '\[update\]' "$OUT"/app-*.err >"$OUT/update-hook-log.txt" 2>/dev/null
    collect_logs; exit 1
  fi
  kv t_ready_s "$(( T_READY - T_LAUNCH ))"
  step "click Restart in the banner"
  click_restart "$PID"
  observe_restart "$APP" "$OLD_PID" 180
fi
dialogs after-restart

step "assertions"
inspect after "$APP"
grep -h '\[update\]' "$OUT"/app-*.err >"$OUT/update-hook-log.txt" 2>/dev/null
FAILS=()
installed=$(plist_version "$APP")
[ "$installed" = "$NEW_VERSION" ] || FAILS+=("installed version is $installed, not $NEW_VERSION")
[ "$(shasum -a 256 "$APP/Contents/MacOS/$EXE" 2>/dev/null | awk '{print $1}')" = "$(cat "$LAB_BUILD/new/atmos.sha256")" ] || FAILS+=("installed executable is not the new build")
if [ -n "${NEW_PID:-}" ] && kill -0 "$NEW_PID" 2>/dev/null; then
  exe=$(ps -o command= -p "$NEW_PID" | awk '{print $1}')
  [ "$exe" = "$APP/Contents/MacOS/$EXE" ] || FAILS+=("new process runs $exe")
  [ "$(proc_exe_inode "$NEW_PID")" = "$(file_inode "$APP/Contents/MacOS/$EXE")" ] || FAILS+=("new process does not run the installed file")
  sleep 5; prep_main "$NEW_PID"; open_settings "$NEW_PID"; sleep 20
  ui=$(update_texts "$NEW_PID"); kv new_version_ui "$ui"
  shot 10-new-version-settings
  case "$ui" in *"$NEW_VERSION"*) ;; *) FAILS+=("Settings does not show $NEW_VERSION: $ui") ;; esac
  case "$ui" in *[Cc]"ould not"*|*"The update"*|*"No update"*) FAILS+=("error after the update: $ui") ;; esac
else
  FAILS+=("no new process after the restart (old process: $(kill -0 "$OLD_PID" 2>/dev/null && echo still running || echo gone))")
  kill -0 "$OLD_PID" 2>/dev/null && { kv old_ui "$(update_texts "$OLD_PID")"; shot 10-old-still-running; }
fi
kill -0 "$OLD_PID" 2>/dev/null && FAILS+=("the old process $OLD_PID is still running")
grep -i -E 'error|failed' "$OUT/update-hook-log.txt" >/dev/null 2>&1 && FAILS+=("updater error: $(grep -i -E 'error|failed' "$OUT/update-hook-log.txt" | head -n1 | cut -c1-300)")
ls /Applications | grep -q 'previous version' && FAILS+=("a '(previous version)' copy was left in /Applications")
grep -c 'GET /' "$OUT/http.log" >/dev/null && kv http_requests "$(grep -o 'GET [^ ]*' "$OUT/http.log" | sort | uniq -c | tr -s ' ' | tr '\n' ';')"
collect_logs
[ "$(ls "$OUT/crash" 2>/dev/null | wc -l)" -eq 0 ] || FAILS+=("crash report(s): $(ls "$OUT/crash" | tr '\n' ' ')")

if [ ${#FAILS[@]} -eq 0 ]; then
  kv result PASS; step "PASS"; exit 0
fi
kv result "FAIL: $(printf '%s; ' "${FAILS[@]}")"
step "FAIL"; printf '   - %s\n' "${FAILS[@]}" | tee -a "$LOG"
exit 1
