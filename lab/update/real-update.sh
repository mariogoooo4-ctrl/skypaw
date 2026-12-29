#!/usr/bin/env bash
# Update lab, part 1: the REAL update path, from the published releases (no build).
# GitHub macOS runner only. Installs FROM_TAG (default v1.2.0) from Skypaw-Mac.dmg the way a user
# does, lets it find the newest release through the real latest.json, clicks the banner's
# Restart and records what happens. Everything lands in lab-out/ (summary.txt first).
#
#   bash lab/update/real-update.sh VARIANT
#     applications  DMG -> /Applications (as dragging to the Applications alias does)
#     dmg           run straight from the mounted disk image
#     downloads     copy left in ~/Downloads, still quarantined (App Translocation)
#     closed        /Applications, but the main window is closed right after the start (Skypaw
#                   keeps running in the menu bar) and only opened again 5 minutes later
set -uo pipefail
LABDIR=$(cd "$(dirname "$0")" && pwd)
source "$LABDIR/common.sh"
VARIANT="${1:-applications}"
REPO=mariogoooo4-ctrl/skypaw
FROM="${FROM_TAG:-v1.2.0}"
REL="https://github.com/$REPO/releases"

build_probe
system_info
: >"$SUM"
kv variant "$VARIANT"
kv arch "$(uname -m)"
kv macos "$(sw_vers -productVersion)"
kv from_tag "$FROM"
curl -fsSL "$REL/latest/download/latest.json" -o "$OUT/latest.json" && sed -i '' -E 's/"signature": "[^"]*"/"signature": "<omitted>"/' "$OUT/latest.json"
kv latest_version "$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["version"])' "$OUT/latest.json" 2>/dev/null)"

step "Gatekeeper"
gatekeeper_on

step "download $FROM Skypaw-Mac.dmg into ~/Downloads, quarantined like a browser download"
mkdir -p "$HOME/Downloads"
DMG="$HOME/Downloads/Skypaw-Mac.dmg"
t=$(now); curl -fsSL -o "$DMG" "$REL/download/$FROM/Skypaw-Mac.dmg" || { note "download failed"; exit 1; }
note "downloaded $(stat -f %z "$DMG") bytes in $(( $(now) - t )) s"
quarantine_like_browser "$DMG"
xattr -l "$DMG" >>"$LOG"

mount_dmg() {   # as a double-click does (DiskImageMounter); hdiutil only as a fallback
  MNT=""
  open -g "$DMG" >>"$LOG" 2>&1 &
  for _ in $(seq 1 90); do
    MNT=$(ls -d /Volumes/Skypaw*/Skypaw.app 2>/dev/null | tail -n1); MNT="${MNT%/Skypaw.app}"
    [ -n "$MNT" ] && break; sleep 1
  done
  if [ -z "$MNT" ]; then
    note "double-click mount did not appear in 90 s"; shot mount-blocked; dialogs mount
    MNT=$(hdiutil attach -noautoopen "$DMG" 2>>"$LOG" | awk -F'\t' '/\/Volumes\//{print $NF}' | tail -n1)
    kv mount_method hdiutil
  else
    kv mount_method open
  fi
  note "mounted at '$MNT'"
  sleep 2
  [ -d "$MNT/Skypaw.app" ] || { note "no Skypaw.app on the disk image"; ls -la "$MNT" >>"$LOG" 2>&1; exit 1; }
}
step "mount the disk image"
mount_dmg
ls -la@ "$MNT" >>"$LOG" 2>&1
inspect dmg-app "$MNT/Skypaw.app"
shot 00-dmg-mounted

LAUNCH_ENV=""
case "$VARIANT" in
  applications|closed)
    step "copy to /Applications (ditto keeps the quarantine, as a Finder copy does)"
    rm -rf /Applications/Skypaw.app
    ditto "$MNT/Skypaw.app" /Applications/Skypaw.app
    xattr -p com.apple.quarantine /Applications/Skypaw.app >/dev/null 2>&1 || { note "copy is not quarantined: adding it as Finder would"; quarantine_tree /Applications/Skypaw.app; }
    hdiutil detach "$MNT" >>"$LOG" 2>&1
    APP=/Applications/Skypaw.app
    inspect before "$APP"
    approve_and_launch "$APP" asis spctl-add xattr-clear || { note "could not launch"; }
    ;;
  dmg)
    APP="$MNT/Skypaw.app"
    approve_and_launch "$APP" asis spctl-add gk-off || {
      step "detach, take the quarantine off the .dmg file, mount again, launch from the volume"
      hdiutil detach "$MNT" >>"$LOG" 2>&1
      xattr -d com.apple.quarantine "$DMG"
      mount_dmg; APP="$MNT/Skypaw.app"
      inspect dmg-app-unquarantined "$APP"
      try_launch "$APP" dmg-unquarantined && kv launch_method dmg-unquarantined
    }
    inspect before "$APP"
    ;;
  downloads)
    step "copy left in ~/Downloads, quarantined (as unzipping or a non-Finder copy leaves it)"
    rm -rf "$HOME/Downloads/Skypaw.app"
    ditto "$MNT/Skypaw.app" "$HOME/Downloads/Skypaw.app"
    xattr -p com.apple.quarantine "$HOME/Downloads/Skypaw.app" >/dev/null 2>&1 || quarantine_tree "$HOME/Downloads/Skypaw.app"
    hdiutil detach "$MNT" >>"$LOG" 2>&1
    APP="$HOME/Downloads/Skypaw.app"
    inspect before "$APP"
    approve_and_launch "$APP" asis spctl-add gk-off xattr-clear || { note "could not launch"; }
    ;;
esac

if [ -z "${PID:-}" ]; then
  step "the app never ran"; kv result "not launched"; collect_logs; exit 0
fi
RUN_EXE=$(ps -o command= -p "$PID" | awk '{print $1}')
kv running_exe "$RUN_EXE"
case "$RUN_EXE" in *AppTranslocation*) kv translocated yes ;; *) kv translocated no ;; esac
RUN_APP="${RUN_EXE%/Contents/MacOS/*}"
[ "$RUN_APP" != "$APP" ] && inspect running-copy "$RUN_APP"
OLD_PID=$PID

step "main window"
sleep 2
prep_main "$PID"
shot 01-started
"$AX" ax-texts "$PID" 3000 >"$OUT/ax-texts-start.txt" 2>&1

if [ "$VARIANT" = closed ]; then
  step "close the main window (red button); Skypaw stays in the menu bar"
  "$AX" ax-close "$PID" Skypaw >>"$LOG" 2>&1
  sleep 3; "$AX" windows | grep '"owner":"Skypaw"' >>"$LOG"; shot 02-closed
  step "wait 5 minutes with the window closed"
  sleep 300
  "$AX" windows | grep '"owner":"Skypaw"' >>"$LOG"; shot 03-still-closed
  dialogs closed-wait
  step "open Skypaw again (as from Launchpad / the Dock / Finder): open $APP"
  open "$APP" >>"$LOG" 2>&1; sleep 4
  kv pids_after_reopen "$(app_pids)"
  prep_main "$PID"; shot 04-reopened
  "$AX" ax-texts "$PID" 3000 >"$OUT/ax-texts-reopened.txt" 2>&1
  note "banner on reopen: $(grep -c 'is ready' "$OUT/ax-texts-reopened.txt")"
fi

step "open Settings (Updates shows the status and the last error)"
open_settings "$PID"
shot 05-settings
step "wait for the update (check about 10 s after start, then the download)"
watch_until_ready "$PID" 1000; rc=$?
kv watch_result "$rc"
kv t_ready_s "$([ -n "${T_READY:-}" ] && echo $(( T_READY - T_LAUNCH )) || echo never)"
shot 06-after-wait
"$AX" ax-texts "$PID" 5000 >"$OUT/ax-texts-ready.txt" 2>&1
grep -n -E 'Updates|Skypaw [0-9]' "$OUT/ax-texts-ready.txt" >>"$LOG"
if [ $rc -ne 0 ]; then
  kv result "no update offered (watch=$rc): $(update_texts "$PID")"
  dialogs no-update
  collect_logs; pkill -x "$EXE"; exit 0
fi

step "click Restart in the banner"
click_restart "$PID"
observe_restart "$APP" "$OLD_PID" 180
dialogs after-restart

step "after the restart"
inspect after "$APP"
[ "$RUN_APP" != "$APP" ] && [ -e "$RUN_APP" ] && inspect after-running-copy "$RUN_APP"
ls -la "$(dirname "$APP")" >>"$LOG" 2>&1
if [ -n "${NEW_PID:-}" ] && kill -0 "$NEW_PID" 2>/dev/null; then
  kv new_process "$(proc_info "$NEW_PID")"
  kv new_exe_is_installed_file "$([ "$(proc_exe_inode "$NEW_PID")" = "$(file_inode "$APP/Contents/MacOS/$EXE")" ] && echo yes || echo no)"
  sleep 5; prep_main "$NEW_PID"; shot 10-new-version
  open_settings "$NEW_PID"; sleep 25
  kv new_version_ui "$(update_texts "$NEW_PID")"
  shot 11-new-version-settings
  "$AX" ax-texts "$NEW_PID" 5000 >"$OUT/ax-texts-new.txt" 2>&1
elif kill -0 "$OLD_PID" 2>/dev/null; then
  kv old_still_running "yes: $(update_texts "$OLD_PID")"
  prep_main "$OLD_PID"; open_settings "$OLD_PID"; shot 10-old-still-running
  "$AX" ax-texts "$OLD_PID" 5000 >"$OUT/ax-texts-old-after.txt" 2>&1
  dialogs old-still-running
else
  kv nothing_running yes
  shot 10-nothing-running
fi

ver=$(plist_version "$APP")
if [ -n "${NEW_PID:-}" ] && kill -0 "$NEW_PID" 2>/dev/null && [ "$ver" != "${FROM#v}" ]; then
  kv result "updated to $ver and running"
elif [ "$ver" != "${FROM#v}" ]; then
  kv result "bundle is $ver but the new version did not start"
else
  kv result "not updated (still $ver)"
fi
collect_logs
pkill -x "$EXE"
hdiutil detach "${MNT:-/nonexistent}" >/dev/null 2>&1
step "done"
exit 0
