#!/usr/bin/env bash
# Update lab, part 2, run step (GitHub macOS runner only), after lab/update/e2e-build.sh:
# serves the new build on 127.0.0.1 (python3 -m http.server, latest.json from the release's own
# manifest code), installs the old build like a user (quarantined .dmg opened like a
# double-click) and lets it update itself. MODE:
#
#   banner        /Applications; a real mouse click on the banner's Restart
#   hook          /Applications; SKYPAW_LAB_UPDATE=1, the app restarts by itself (src/dev/labUpdate.ts)
#   dmg           run straight from the mounted disk image
#   translocated  left quarantined in ~/Downloads (App Translocation)
#
# banner/hook assert: /Applications/Skypaw.app is the new version and holds exactly the archive
# served for this Mac's architecture (codesign --verify passes), a new process runs it after the
# restart, the UI shows the new version and no error, no crash report, nothing left behind.
# dmg/translocated assert: the app says "move to Applications" and downloads nothing (with code
# that has app_install_location; older code is expected to fail there, which the summary shows).
# Location Services permission is granted before the update and read again after it.
#   OUT=lab-out/<mode> bash lab/update/e2e-update.sh <mode>     exit 0 = PASS, 1 = FAIL, summary.txt says why
set -uo pipefail
LABDIR=$(cd "$(dirname "$0")" && pwd)
source "$LABDIR/common.sh"
MODE="${1:-banner}"
LAB_BUILD="${LAB_BUILD:-$RUNNER_TEMP/lab-build}"
source "$LAB_BUILD/versions.env"
SRV="$RUNNER_TEMP/lab-srv"

build_probe
system_info
: >"$SUM"
kv mode "$MODE"; kv arch "$(uname -m)"; kv macos "$(sw_vers -productVersion)"
kv old_version "$OLD_VERSION"; kv new_version "$NEW_VERSION"; kv archives "${ARCHIVES:-?}"; kv signing "${SIGN:-adhoc}"

step "Gatekeeper"
gatekeeper_on

step "serve the new version on 127.0.0.1:$PORT"
rm -rf "$SRV"; mkdir -p "$SRV"
cp "$LAB_BUILD"/new/*.app.tar.gz "$LAB_BUILD"/new/*.app.tar.gz.sig "$SRV/"
python3 -I "$LABDIR/local_manifest.py" --dir "$SRV" --version "$NEW_VERSION" --base-url "http://127.0.0.1:$PORT" --out "$SRV/latest.json" | tee -a "$LOG"
sed -E 's/"signature": "[^"]*"/"signature": "<omitted>"/' "$SRV/latest.json" >"$OUT/latest.json"
KEY=$([ "$(uname -m)" = arm64 ] && echo darwin-aarch64 || echo darwin-x86_64)
SERVED=$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["platforms"][sys.argv[2]]["url"].rsplit("/",1)[-1])' "$SRV/latest.json" "$KEY")
EXPECT_SHA=$(grep "^$SERVED " "$LAB_BUILD/new/archives.txt" | sed -E 's/.*sha256=([0-9a-f]+).*/\1/')
kv served_archive "$KEY -> $SERVED ($(grep "^$SERVED " "$LAB_BUILD/new/archives.txt" | cut -d' ' -f2-4))"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$SRV" >"$OUT/http.log" 2>&1 &
SRV_PID=$!
sleep 2
curl -fsS "http://127.0.0.1:$PORT/latest.json" >/dev/null && note "server up (pid $SRV_PID)" || note "server NOT reachable"
: >"$OUT/http.log"   # only the app's requests from here on
cleanup() { kill "$SRV_PID" 2>/dev/null; pkill -x "$EXE" 2>/dev/null; hdiutil detach "${MNT:-/nonexistent}" >/dev/null 2>&1; }
trap cleanup EXIT

step "install the old version like a user"
pkill -x "$EXE" 2>/dev/null; sleep 1
hdiutil info | awk -F'\t' '/\/Volumes\/Skypaw/{print $NF}' | while read -r v; do hdiutil detach "$v" -force >/dev/null 2>&1; done
rm -rf /Applications/Skypaw.app "$HOME/Downloads/Skypaw.app"
rm -rf "$HOME/Library/WebKit/$BUNDLE_ID" "$HOME/Library/Caches/$BUNDLE_ID"   # a first start, as for a new user
mkdir -p "$HOME/Downloads"; DMG="$HOME/Downloads/Skypaw-Mac-lab.dmg"
cp "$LAB_BUILD/old/Skypaw-Mac.dmg" "$DMG"
quarantine_like_browser "$DMG"
mount_dmg() {   # as a double-click does (DiskImageMounter); hdiutil only as a fallback
  MNT=""
  open -g "$DMG" >>"$LOG" 2>&1 &
  for _ in $(seq 1 90); do
    MNT=$(ls -d /Volumes/Skypaw*/Skypaw.app 2>/dev/null | tail -n1); MNT="${MNT%/Skypaw.app}"
    [ -n "$MNT" ] && break; sleep 1
  done
  if [ -z "$MNT" ]; then
    note "double-click mount did not appear in 90 s"; dialogs mount
    MNT=$(hdiutil attach -noautoopen "$DMG" 2>>"$LOG" | awk -F'\t' '/\/Volumes\//{print $NF}' | tail -n1)
  fi
  note "mounted at '$MNT' (app quarantine: $(xattr -p com.apple.quarantine "$MNT/Skypaw.app" 2>/dev/null || echo none))"
  sleep 2
}
mount_dmg
case "$MODE" in
  banner|hook)
    APP=/Applications/Skypaw.app
    finder_copy "$MNT/Skypaw.app" /Applications
    xattr -p com.apple.quarantine "$APP" >/dev/null 2>&1 || quarantine_tree "$APP"
    hdiutil detach "$MNT" >>"$LOG" 2>&1; MNT=""
    METHODS="asis spctl-add xattr-clear" ;;
  dmg)
    APP="$MNT/Skypaw.app"
    METHODS="asis spctl-add gk-off" ;;
  translocated)
    APP="$HOME/Downloads/Skypaw.app"
    ditto "$MNT/Skypaw.app" "$APP"
    xattr -p com.apple.quarantine "$APP" >/dev/null 2>&1 || quarantine_tree "$APP"
    hdiutil detach "$MNT" >>"$LOG" 2>&1; MNT=""
    METHODS="asis spctl-add gk-off" ;;   # no xattr-clear: that would end the translocation
esac
inspect before "$APP"

LAUNCH_ENV=""
[ "$MODE" = hook ] && LAUNCH_ENV="SKYPAW_LAB_UPDATE=1"
# shellcheck disable=SC2086
approve_and_launch "$APP" $METHODS
if [ -z "${PID:-}" ] && [ "$MODE" = dmg ]; then
  step "launch from an unquarantined disk image instead"
  hdiutil detach "$MNT" >>"$LOG" 2>&1; xattr -d com.apple.quarantine "$DMG"; mount_dmg; APP="$MNT/Skypaw.app"
  try_launch "$APP" dmg-unquarantined && kv launch_method dmg-unquarantined
fi
if [ -z "${PID:-}" ]; then kv result "FAIL: the old version did not launch"; collect_logs; exit 1; fi
OLD_PID=$PID
RUN_EXE=$(ps -o command= -p "$PID" | awk '{print $1}')
kv running_exe "$RUN_EXE"
case "$RUN_EXE" in *AppTranslocation*) kv translocated yes ;; *) kv translocated no ;; esac
ERR_FILE=$(ls -t "$OUT"/app-*.err 2>/dev/null | head -n1)

step "main window, Settings"
sleep 2; prep_main "$PID"; shot 01-started
open_settings "$PID"; shot 02-settings

FAILS=()
if [ "$MODE" = banner ]; then   # (the hook restarts too soon for this)
  step "Location Services permission before the update"
  location_services_on
  grant_location "$PID" before allow
  location_state before
  "$AX" ax-texts "$PID" 5000 | grep -i -E 'locat|weather|°' | head -n 20 >"$OUT/location-ui-before.txt" 2>&1
fi

case "$MODE" in
  dmg|translocated)
    step "wait: the app should offer 'move to Applications' instead of downloading"
    watch_until_ready "$PID" 240; rc=$?
    kv watch_result "$rc"
    shot 03-after-wait
    kv ui "$(update_texts "$PID")"
    sleep 5
    grep -q 'GET /latest.json' "$OUT/http.log" || FAILS+=("the app never asked for latest.json")
    grep -q 'GET /[^ ]*\.tar\.gz' "$OUT/http.log" && FAILS+=("it downloaded the update anyway: $(grep -o 'GET /[^ ]*\.tar\.gz' "$OUT/http.log" | head -n1)")
    [ $rc -eq 5 ] || FAILS+=("no 'move to Applications' message (watch=$rc: $(update_texts "$PID"))")
    if "$AX" ax-find "$PID" "Show in Finder" AXButton >/dev/null 2>&1; then
      "$AX" ax-click "$PID" "Show in Finder" AXButton first >>"$LOG" 2>&1; sleep 3; shot 04-show-in-finder
      kv finder_windows "$("$AX" windows | grep '"owner":"Finder"' | grep -v '"layer":-' | sed -E 's/.*"name":"([^"]*)".*/\1/' | tr '\n' ';')"
    else
      FAILS+=("no Show in Finder button")
    fi
    ;;
  hook)
    sleep 15
    if ! grep -q '\[update\] hook on' "$ERR_FILE" 2>/dev/null; then
      kv result "SKIP: this build has no SKYPAW_LAB_UPDATE hook (src/dev/labUpdate.ts)"; collect_logs; exit 0
    fi
    step "hook: the app checks, downloads and restarts by itself"
    T_CLICK=$(now); kv click hook
    observe_restart "$APP" "$OLD_PID" 300
    ;;
  banner)
    step "wait for the banner"
    watch_until_ready "$PID" 600; rc=$?
    kv watch_result "$rc"
    shot 03-after-wait
    if [ $rc -ne 0 ]; then
      FAILS+=("no update offered (watch=$rc): $(update_texts "$PID")")
    else
      kv t_ready_s "$(( T_READY - T_LAUNCH ))"
      step "click Restart in the banner"
      click_restart "$PID"
      observe_restart "$APP" "$OLD_PID" 180
    fi
    ;;
esac
dialogs after
grep -h '\[update\]' "$OUT"/app-*.err >"$OUT/update-hook-log.txt" 2>/dev/null
kv http_requests "$(grep -o 'GET [^ ]*' "$OUT/http.log" | sort | uniq -c | tr -s ' ' | tr '\n' ';')"

if [ "$MODE" = banner ] || [ "$MODE" = hook ]; then
  step "assertions"
  inspect after "$APP"
  installed=$(plist_version "$APP")
  [ "$installed" = "$NEW_VERSION" ] || FAILS+=("installed version is $installed, not $NEW_VERSION")
  got=$(shasum -a 256 "$APP/Contents/MacOS/$EXE" 2>/dev/null | awk '{print $1}')
  [ "$got" = "$EXPECT_SHA" ] || FAILS+=("installed executable ($got) is not the one in $SERVED")
  kv installed_archs "$(lipo -archs "$APP/Contents/MacOS/$EXE" 2>&1)"
  codesign --verify --deep --strict "$APP" >>"$LOG" 2>&1 && kv codesign_verify_after ok || { kv codesign_verify_after FAIL; FAILS+=("codesign --verify fails on the installed app"); }
  if [ -n "${NEW_PID:-}" ] && kill -0 "$NEW_PID" 2>/dev/null; then
    exe=$(ps -o command= -p "$NEW_PID" | awk '{print $1}')
    [ "$exe" = "$APP/Contents/MacOS/$EXE" ] || FAILS+=("new process runs $exe")
    [ "$(proc_exe_inode "$NEW_PID")" = "$(file_inode "$APP/Contents/MacOS/$EXE")" ] || FAILS+=("new process does not run the installed file")
    sleep 5; prep_main "$NEW_PID"; open_settings "$NEW_PID"; sleep 20
    ui=$(update_texts "$NEW_PID"); kv new_version_ui "$ui"
    shot 10-new-version-settings
    case "$ui" in *"$NEW_VERSION"*) ;; *) FAILS+=("Settings does not show $NEW_VERSION: $ui") ;; esac
    case "$ui" in *[Cc]"ould not"*|*"The update"*|*"No update"*|*"t installed"*) FAILS+=("error after the update: $ui") ;; esac
    [ "$MODE" = banner ] && {
    step "Location Services permission after the update"
    location_state after
    "$AX" ax-texts "$NEW_PID" 5000 | grep -i -E 'locat|weather|°' | head -n 20 >"$OUT/location-ui-after.txt" 2>&1
    grant_location "$NEW_PID" after none     # does macOS ask again? (dialogs are recorded, not answered)
    location_state after-click
    }
  else
    FAILS+=("no new process after the restart (old process: $(kill -0 "$OLD_PID" 2>/dev/null && echo still running || echo gone))")
    kill -0 "$OLD_PID" 2>/dev/null && { kv old_ui "$(update_texts "$OLD_PID")"; shot 10-old-still-running; }
  fi
  kill -0 "$OLD_PID" 2>/dev/null && FAILS+=("the old process $OLD_PID is still running")
  grep -E '"kind":"error"|failed' "$OUT/update-hook-log.txt" >/dev/null 2>&1 && FAILS+=("updater error: $(grep -E '"kind":"error"|failed' "$OUT/update-hook-log.txt" | head -n1 | cut -c1-300)")
  ls /Applications | grep -q 'previous version' && FAILS+=("a '(previous version)' copy was left in /Applications")
  ls -d "$TMPDIR"/tauri_* /Applications/tauri_* 2>/dev/null | grep -q . && note "updater temp dirs left: $(ls -d "$TMPDIR"/tauri_* /Applications/tauri_* 2>/dev/null | tr '\n' ' ')"
fi
collect_logs
[ "$(ls "$OUT/crash" 2>/dev/null | wc -l)" -eq 0 ] || FAILS+=("crash report(s): $(ls "$OUT/crash" | tr '\n' ' ')")

if [ ${#FAILS[@]} -eq 0 ]; then
  kv result PASS; step "PASS"; exit 0
fi
kv result "FAIL: $(printf '%s; ' "${FAILS[@]}")"
step "FAIL"; printf '   - %s\n' "${FAILS[@]}" | tee -a "$LOG"
exit 1
