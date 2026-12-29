# Update lab helpers (sourced by real-update.sh and e2e-update.sh). GitHub macOS runners only:
# installs Skypaw like a user, lets it update itself, and records every phase in lab-out/.
# Nothing here is meant to run on a developer's own Mac.

OUT="${OUT:-$PWD/lab-out}"; mkdir -p "$OUT"
LOG="$OUT/steps.txt"
SUM="$OUT/summary.txt"
T0=$(date +%s)
AX=/tmp/axprobe
EXE=atmos                      # Contents/MacOS/atmos (CFBundleExecutable)
BUNDLE_ID=com.atmos.desktop
LABDIR="${LABDIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"

now() { date +%s; }
el() { echo $(( $(now) - T0 )); }
step() { echo "== $(date +%T) [+$(el)s] $*" | tee -a "$LOG"; }
note() { echo "   $*" | tee -a "$LOG"; }
kv() { echo "$1=$2" >>"$SUM"; note "$1=$2"; }
shot() { screencapture -x -t jpg "$OUT/$1.jpg" 2>>"$LOG" && echo "   shot $1.jpg" >>"$LOG" || note "screencapture failed: $1"; }

build_probe() {
  swiftc -O "$LABDIR/axprobe.swift" -o "$AX" 2>>"$LOG" || { note "axprobe build failed"; exit 1; }
}

plist_version() { /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$1/Contents/Info.plist" 2>/dev/null || echo "-"; }
app_pids() { pgrep -x "$EXE" | tr '\n' ' ' | sed 's/ *$//'; }
main_pid() { pgrep -x "$EXE" | head -n1; }
proc_info() { ps -o pid=,lstart=,command= -p "$1" 2>/dev/null; }
# inode of the executable the process runs (lsof txt) and of the file now at the install path
proc_exe_inode() { lsof -a -p "$1" -d txt -Fi -Fn 2>/dev/null | awk '/^i/{i=substr($0,2)} /^n/ && /Contents\/MacOS\//{print i; exit}'; }
file_inode() { stat -f %i "$1" 2>/dev/null; }

system_info() {
  {
    sw_vers; uname -m; id; echo "TMPDIR=$TMPDIR"
    echo "--- spctl --status"; spctl --status 2>&1
    echo "--- csrutil"; csrutil status 2>&1
    ls -ld /Applications "$HOME/Downloads" 2>&1
    df -h / "$TMPDIR" 2>&1
    echo "--- screen"; "$AX" screen
    echo "--- AX trusted?"; "$AX" ax-texts 1 1 2>&1 | head -n1
  } >"$OUT/system.txt" 2>&1
}

# Everything about one copy of the app: version, xattrs (quarantine), signature, Gatekeeper.
inspect() { # label path
  local f="$OUT/inspect-$1.txt" p="$2"
  {
    echo "path=$p"; echo "version=$(plist_version "$p")"
    ls -la@ "$(dirname "$p")" 2>&1 | grep -i -A3 -E 'skypaw' | head -n 20
    echo "--- xattr (bundle)"; xattr -l "$p" 2>&1
    echo "--- xattr (executable)"; xattr -l "$p/Contents/MacOS/$EXE" 2>&1
    echo "--- files with quarantine"; xattr -r -l "$p" 2>/dev/null | grep -c com.apple.quarantine
    echo "--- codesign -dv"; codesign -dv --verbose=4 "$p" 2>&1
    echo "--- codesign --verify --deep --strict"; codesign --verify --deep --strict --verbose=2 "$p" 2>&1; echo "exit=$?"
    echo "--- spctl -a -vv -t exec"; spctl -a -vv -t exec "$p" 2>&1; echo "exit=$?"
    echo "--- syspolicy_check (15+)"; syspolicy_check distribution "$p" 2>&1 | tail -n 15
    echo "--- owner/mode"; stat -f '%Sp %Su:%Sg %i %N' "$p" "$p/Contents/MacOS/$EXE" 2>&1
    echo "--- lipo"; lipo -info "$p/Contents/MacOS/$EXE" 2>&1
    du -sh "$p" 2>&1
  } >"$f" 2>&1
  note "inspect $1: version=$(plist_version "$p") quarantine=$(xattr -p com.apple.quarantine "$p" 2>/dev/null || echo none)"
}

gatekeeper_on() {
  local st; st=$(spctl --status 2>&1); note "spctl --status (runner default): $st"
  kv gatekeeper_default "$st"
  if ! echo "$st" | grep -q 'assessments enabled'; then
    sudo spctl --global-enable >>"$LOG" 2>&1 || sudo spctl --master-enable >>"$LOG" 2>&1
    st=$(spctl --status 2>&1); note "after enabling: $st"
  fi
  kv gatekeeper "$st"
}

# As Safari/Chrome mark a download (com.apple.quarantine, flags 0083 = downloaded, not yet approved).
quarantine_like_browser() { xattr -w com.apple.quarantine "0083;$(printf %x "$(now)");Safari;$(uuidgen)" "$1"; }
quarantine_tree() { find "$1" -exec xattr -w com.apple.quarantine "0083;$(printf %x "$(now)");Safari;$(uuidgen)" {} \; 2>/dev/null; }

# Texts of every system dialog that may be up (Gatekeeper, admin password, TCC, notifications).
dialogs() { # label
  local any=0 p name
  for name in CoreServicesUIAgent SecurityAgent UserNotificationCenter NotificationCenter universalAccessAuthWarn CoreLocationAgent "System Settings" osascript $(dialog_owners); do
    for p in $(pgrep -x "$name"); do
      "$AX" ax-texts "$p" 600 >"$OUT/dialog-$1-$name-$p.txt" 2>&1
      if [ "$(grep -vc axTrusted "$OUT/dialog-$1-$name-$p.txt")" -gt 0 ]; then
        any=1; note "dialog $name($p): $(grep -v axTrusted "$OUT/dialog-$1-$name-$p.txt" | tr '\n' '|' | cut -c1-600)"
      else
        rm -f "$OUT/dialog-$1-$name-$p.txt"
      fi
    done
  done
  return $((1 - any))
}
# Owners of on-screen windows other than the usual furniture (a prompt from an unexpected process).
dialog_owners() {
  "$AX" windows 2>/dev/null | sed -E 's/^\{"owner":"([^"]*)".*/\1/' | sort -u \
    | grep -v -x -E 'Skypaw|Dock|Finder|Window Server|SystemUIServer|Control Center|Spotlight|Wallpaper|TextInputMenuAgent|Notification Center|NotificationCenter|CoreServicesUIAgent|SecurityAgent|UserNotificationCenter|universalAccessAuthWarn|CoreLocationAgent|System Settings|osascript|Terminal|Menubar|Screenshot|loginwindow' \
    | tr ' ' '.' | head -n 8
}
dismiss_dialogs() {
  local p b
  for p in $(pgrep -x CoreServicesUIAgent); do
    for b in Done Cancel OK; do
      "$AX" ax-press "$p" "$b" AXButton first >>"$LOG" 2>&1 && break
    done
  done
}

# Launch with `open` (LaunchServices + Gatekeeper, as a double-click does). PID is set on success.
LAUNCH_N=0
try_launch() { # app label [extra env...]
  local app="$1" label="$2"; shift 2
  local t envs=() e rc
  LAUNCH_N=$((LAUNCH_N + 1))
  for e in SKYPAW_LAB=1 "$@"; do envs+=(--env "$e"); done
  step "launch #$LAUNCH_N ($label): open $app"
  t=$(now)
  # `open` with --stdout/--stderr stays until the app quits, and any `open` waits while a
  # Gatekeeper dialog is up (run 1 hung here), so it runs in the background and is never waited for.
  open "${envs[@]}" --stdout "$OUT/app-$LAUNCH_N-$label.out" --stderr "$OUT/app-$LAUNCH_N-$label.err" "$app" >>"$LOG" 2>&1 &
  local op=$!
  sleep 3
  if ! kill -0 "$op" 2>/dev/null; then
    wait "$op"; rc=$?
    note "open exited at once, exit=$rc"
    if [ $rc -ne 0 ]; then note "trying a plain open"; open "$app" >>"$LOG" 2>&1 & op=$!; fi
  else
    note "open still running after 3 s (pid $op; normal with --stderr)"
  fi
  PID=""
  for _ in $(seq 1 30); do PID=$(main_pid); [ -n "$PID" ] && break; sleep 1; done
  if [ -z "$PID" ]; then
    note "no $EXE process 30 s after open"; shot "launch-$LAUNCH_N-$label-blocked"; dialogs "launch-$LAUNCH_N-$label"; return 1
  fi
  note "pid=$PID after $(( $(now) - t )) s: $(proc_info "$PID")"
  sleep 8
  if ! kill -0 "$PID" 2>/dev/null; then
    note "process $PID exited within 8 s"; shot "launch-$LAUNCH_N-$label-exited"; dialogs "launch-$LAUNCH_N-$label"; PID=""; return 1
  fi
  # "Verifying “Skypaw”…" (Gatekeeper hashing the ~200 MB binary) can last longer than that on Intel.
  local v=0
  while [ $v -lt 120 ] && dialogs "launch-$LAUNCH_N-$label-verify" && cat "$OUT"/dialog-launch-"$LAUNCH_N-$label"-verify-* 2>/dev/null | grep -q 'Verifying'; do
    rm -f "$OUT"/dialog-launch-"$LAUNCH_N-$label"-verify-*; sleep 3; v=$((v + 3))
  done
  rm -f "$OUT"/dialog-launch-"$LAUNCH_N-$label"-verify-*
  [ $v -gt 0 ] && kv "verifying_s_launch$LAUNCH_N" "$((v + 11))"
  # Gatekeeper on macOS 15 lets the process be spawned, then holds it (AMFI -423) behind the
  # "Not Opened" alert (run 2): that is a blocked launch, not a running app.
  if dialogs "launch-$LAUNCH_N-$label" && cat "$OUT"/dialog-launch-"$LAUNCH_N-$label"-* 2>/dev/null | grep -q -E 'Not Opened|could not verify|can.t be opened|damaged'; then
    note "Gatekeeper blocked it: $(cat "$OUT"/dialog-launch-"$LAUNCH_N-$label"-* | grep -E 'AXStaticText' | tr '\n' ' ' | cut -c1-300)"
    shot "launch-$LAUNCH_N-$label-gatekeeper"
    kill -9 "$PID" 2>/dev/null; PID=""
    return 1
  fi
  "$AX" apps "$BUNDLE_ID" >>"$LOG" 2>&1
  T_LAUNCH=$t
  return 0
}

# Try each way a user gets an unnotarized app to open, in order, until one works.
#   asis         double-click as downloaded (quarantined)
#   spctl-add    approve this app in the Gatekeeper database (what "Open Anyway" records; quarantine stays)
#   gk-off       Gatekeeper assessments off (quarantine stays, so App Translocation still applies)
#   xattr-clear  xattr -dr com.apple.quarantine (what many install guides tell users to do)
approve_and_launch() { # app method... (extra env in LAUNCH_ENV)
  local app="$1" m; shift
  for m in "$@"; do
    case "$m" in
      asis) ;;
      spctl-add) note "sudo spctl --add --label SkypawLab $app"; sudo spctl --add --label SkypawLab "$app" >>"$LOG" 2>&1; note "spctl --add exit=$?" ;;
      gk-off) sudo spctl --global-disable >>"$LOG" 2>&1 || sudo spctl --master-disable >>"$LOG" 2>&1; note "Gatekeeper now: $(spctl --status 2>&1)" ;;
      xattr-clear) note "xattr -dr com.apple.quarantine $app"; xattr -dr com.apple.quarantine "$app" >>"$LOG" 2>&1 ;;
    esac
    if try_launch "$app" "$m" ${LAUNCH_ENV:-}; then kv launch_method "$m"; return 0; fi
    dismiss_dialogs; sleep 2
  done
  kv launch_method none
  return 1
}

# Copy the app to /Applications as dragging it there in Finder does (Finder itself does the copy, so
# the copy counts as moved by the user and is not translocated); ditto if Finder refuses.
finder_copy() { # src_app dest_dir
  rm -rf "$2/$(basename "$1")"
  if osascript -e "tell application \"Finder\" to duplicate (POSIX file \"$1\" as alias) to (POSIX file \"$2\" as alias) with replacing" >>"$LOG" 2>&1 \
     && [ -d "$2/$(basename "$1")" ]; then
    kv copy_method finder
  else
    note "Finder copy failed, ditto instead"; ditto "$1" "$2/$(basename "$1")"; kv copy_method ditto
  fi
}

# Make the main window fit the screen (it is 1280x800; the arm64 runner's screen is 1024x768),
# so the banner in its bottom-right corner is on screen, then bring it to the front.
prep_main() { # pid
  local pid="$1" sw sh vw vh sc w h
  for _ in $(seq 1 40); do
    "$AX" ax-windows "$pid" >"$OUT/ax-windows.txt" 2>&1 && grep -q '"title":"Skypaw"' "$OUT/ax-windows.txt" && break
    sleep 1
  done
  sed 's/^/   /' "$OUT/ax-windows.txt" >>"$LOG"
  read -r sw sh vw vh sc < <("$AX" screen)
  w=$(( vw - 40 )); [ "$w" -gt 1200 ] && w=1200; [ "$w" -lt 960 ] && w=960
  h=$(( vh - 40 )); [ "$h" -gt 760 ] && h=760; [ "$h" -lt 620 ] && h=620
  "$AX" ax-window "$pid" Skypaw 10 30 "$w" "$h" >>"$LOG" 2>&1
  "$AX" activate "$pid" >>"$LOG" 2>&1
  sleep 1
  # First start: the welcome (aria-modal) hides the rest of the window from Accessibility and dims
  # the update banner behind it (run 5). Leave it as a user would: "I'll look around".
  if "$AX" ax-find "$pid" "look around" AXButton >/dev/null 2>&1; then
    shot onboarding-$(el)s
    "$AX" ax-press "$pid" "look around" AXButton first >>"$LOG" 2>&1 && note "closed the welcome (I'll look around)"
    sleep 2
  fi
}

# The update lines the UI shows (banner, Settings > Updates), joined with |.
update_texts() { # pid
  "$AX" ax-texts "$1" 5000 2>/dev/null \
    | grep -E 'You have Skypaw|Checking for updates|Downloading Skypaw|is ready|up to date|Restarting|[Cc]ould not|No update|The update|Install the new|Restart to update|Move Skypaw|is available|wasn.t installed|Try again' \
    | sed -E 's/^[A-Za-z]+: //' | sort -u | tr '\n' '|' | sed 's/|$//'
}

open_settings() { # pid
  "$AX" ax-press "$1" Settings AXButton first >>"$LOG" 2>&1 || "$AX" ax-click "$1" Settings AXButton first >>"$LOG" 2>&1
  sleep 2
}

# Poll the UI until the banner says "ready" (0), an error shows (2), the app is up to date (4),
# the process is gone (3), it asks to be moved to Applications (5) or time runs out (1). Status changes go to update-status.txt.
watch_until_ready() { # pid timeout_s
  local pid="$1" until=$(( $(now) + $2 )) last="" s n=0
  while [ "$(now)" -lt "$until" ]; do
    if ! kill -0 "$pid" 2>/dev/null; then note "app process $pid is gone"; return 3; fi
    s=$(update_texts "$pid")
    if [ "$s" != "$last" ]; then echo "+$(el)s $s" >>"$OUT/update-status.txt"; note "status: $s"; last="$s"; fi
    n=$((n + 1)); [ $((n % 12)) -eq 0 ] && shot "waiting-$(el)s"
    case "$s" in
      *"is ready"*) T_READY=$(now); return 0 ;;
      *"Move Skypaw"*|*"is available"*) T_READY=$(now); return 5 ;;
      *"could not"*|*"Could not"*|*"No update"*|*"The update"*|*"t installed"*) UPDATE_ERROR="$s"; return 2 ;;
      *"up to date"*) return 4 ;;
    esac
    sleep 5
  done
  return 1
}

# Click the banner's Restart like a user (real mouse click on the bottom-right "Restart" button),
# falling back to AXPress if nothing happened.
click_restart() { # pid
  local pid="$1"
  "$AX" activate "$pid" >>"$LOG" 2>&1; sleep 1
  "$AX" ax-find "$pid" Restart AXButton >"$OUT/restart-buttons.txt" 2>&1
  shot before-restart
  T_CLICK=$(now)
  "$AX" ax-click "$pid" Restart AXButton bottomright >>"$LOG" 2>&1
  CLICK_HOW=mouse
  sleep 3
  if kill -0 "$pid" 2>/dev/null && ! update_texts "$pid" | grep -q 'Restarting'; then
    note "no reaction to the mouse click after 3 s: AXPress"
    "$AX" ax-press "$pid" Restart AXButton bottomright >>"$LOG" 2>&1
    CLICK_HOW=axpress
  fi
  kv click "$CLICK_HOW"
}

# After Restart: follow the old process, the bundle on disk and the new process, second by second.
observe_restart() { # app_path old_pid seconds
  local app="$1" old="$2" secs="$3" t pids ver oldver i
  local f="$OUT/after-restart.txt"
  oldver=$(plist_version "$app")
  T_OLD_EXIT=""; T_REPLACED=""; T_NEW=""; NEW_PID=""
  for i in $(seq 0 "$secs"); do
    t=$(( $(now) - T_CLICK ))
    pids=$(app_pids); ver=$(plist_version "$app")
    echo "+${t}s pids=[$pids] installed=$ver" >>"$f"
    [ -z "$T_OLD_EXIT" ] && ! kill -0 "$old" 2>/dev/null && { T_OLD_EXIT=$t; note "old process $old exited at +${t}s"; }
    [ -z "$T_REPLACED" ] && [ "$ver" != "$oldver" ] && { T_REPLACED=$t; note "bundle replaced at +${t}s: $oldver -> $ver"; }
    if [ -z "$T_NEW" ]; then
      for p in $pids; do [ "$p" != "$old" ] && { NEW_PID=$p; T_NEW=$t; note "new process $p at +${t}s: $(proc_info "$p")"; break; }; done
    fi
    case $t in 1|3|6|10|20|40|60|90|120|180) shot "restart-+${t}s"; dialogs "restart-+${t}s" ;; esac
    [ -n "$T_NEW" ] && [ -n "$T_OLD_EXIT" ] && [ "$t" -ge 25 ] && break
    if [ -n "$T_OLD_EXIT" ] && [ -z "$pids" ] && [ "$t" -ge 60 ]; then note "nothing running 60 s after the click"; break; fi
    sleep 1
  done
  kv t_old_exit_s "${T_OLD_EXIT:-never}"
  kv t_bundle_replaced_s "${T_REPLACED:-never}"
  kv t_new_process_s "${T_NEW:-never}"
  kv installed_version_after "$(plist_version "$app")"
}

collect_logs() {
  step "logs"
  local mins=$(( ($(el) / 60) + 3 ))
  sudo log show --last "${mins}m" --style compact --predicate 'process == "atmos" OR process == "Skypaw"' 2>&1 | tail -n 4000 >"$OUT/log-app.txt"
  sudo log show --last "${mins}m" --style compact \
    --predicate 'process == "syspolicyd" OR process == "tccd" OR process == "lsd" OR process == "CoreServicesUIAgent" OR process == "XprotectService" OR process == "launchd" OR process == "kernel" OR process == "amfid" OR process == "taskgated" OR process == "sandboxd"' 2>&1 \
    | grep -i -E 'skypaw|atmos|com\.atmos|translocat|AppBundles|app management|SystemPolicyAppBundles' | tail -n 4000 >"$OUT/log-system.txt"
  note "log-app.txt $(wc -l <"$OUT/log-app.txt") lines, log-system.txt $(wc -l <"$OUT/log-system.txt") lines"
  mkdir -p "$OUT/crash"
  for d in "$HOME/Library/Logs/DiagnosticReports" /Library/Logs/DiagnosticReports; do
    find "$d" -maxdepth 2 \( -iname '*atmos*' -o -iname '*skypaw*' \) -exec cp {} "$OUT/crash/" \; 2>/dev/null
  done
  note "crash reports: $(ls "$OUT/crash" | tr '\n' ' ')"
  kv crash_reports "$(ls "$OUT/crash" | wc -l | tr -d ' ')"
  {
    echo "--- app support"; ls -la "$HOME/Library/Application Support/$BUNDLE_ID" 2>&1
    echo "--- webkit"; find "$HOME/Library/WebKit/$BUNDLE_ID" -maxdepth 6 2>/dev/null | head -n 60
    echo "--- caches"; ls -la "$HOME/Library/Caches/$BUNDLE_ID" 2>&1
    echo "--- updater temp dirs (TMPDIR and /Applications)"; ls -la "$TMPDIR" 2>/dev/null | grep -i tauri; ls -la /Applications | grep -i -E 'skypaw|tauri'
    echo "--- localStorage update prefs"
    find "$HOME/Library/WebKit/$BUNDLE_ID" -name '*.sqlite3' -path '*LocalStorage*' 2>/dev/null | while read -r db; do
      echo "$db"; python3 -I - "$db" <<'PY'
import sqlite3, sys
try:
    c = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
    for k, v in c.execute("select key, value from ItemTable"):
        if "update" in k.lower():
            print(k, "=", v.decode("utf-16-le", "replace") if isinstance(v, bytes) else v)
except Exception as e:
    print("unreadable:", e)
PY
    done
  } >"$OUT/app-data.txt" 2>&1
}

# Location Services permission (locationd's clients.plist) for Skypaw: Authorized + the code requirement
# it was granted to (for an ad-hoc signed app that requirement is the exact build's cdhash).
location_state() { # label
  sudo cat /var/db/locationd/clients.plist 2>/dev/null | python3 -I -c '
import plistlib, sys
try:
    d = plistlib.loads(sys.stdin.buffer.read())
except Exception as e:
    print("unreadable:", e); sys.exit()
hits = [(k, v) for k, v in d.items() if "atmos" in k.lower() or "skypaw" in k.lower() or (isinstance(v, dict) and "atmos" in str(v.get("BundleId", "")).lower())]
print("entries:", len(hits))
for k, v in hits:
    v = v if isinstance(v, dict) else {}
    print(k, {x: (str(v.get(x))[:160]) for x in ("Authorized", "BundleId", "BundlePath", "Executable", "Requirement", "Registered", "Hide") if x in v})
' >"$OUT/location-$1.txt" 2>&1
  note "location $1: $(tr '\n' ' ' <"$OUT/location-$1.txt" | cut -c1-400)"
}
location_services_on() {
  sudo -u _locationd defaults -currentHost write com.apple.locationd LocationServicesEnabled -int 1 >>"$LOG" 2>&1
  sudo killall locationd >>"$LOG" 2>&1; sleep 3
  note "LocationServicesEnabled=$(sudo -u _locationd defaults -currentHost read com.apple.locationd LocationServicesEnabled 2>&1)"
}
# Press "Use my location" (Settings > Weather) and answer the system prompt with Allow.
grant_location() { # pid label [allow|deny|none]
  local pid="$1" label="$2" answer="${3:-allow}" p b
  "$AX" ax-press "$pid" "Use my location" AXButton first >>"$LOG" 2>&1 || { note "no 'Use my location' button"; return 1; }
  sleep 4; shot "location-$label-prompt"; dialogs "location-$label"
  [ "$answer" = none ] && return 0
  for p in $(pgrep -x CoreLocationAgent) $(pgrep -x UserNotificationCenter) $(for n in $(dialog_owners); do pgrep -x "$n"; done); do
    for b in "=Allow While Using App" "=Allow While Using the App" "=Allow Once" "=Allow" "=OK"; do
      [ "$answer" = deny ] && b="=Don’t Allow"
      "$AX" ax-press "$p" "$b" AXButton first >>"$LOG" 2>&1 && { note "location prompt: pressed ${b#=} in pid $p"; sleep 6; return 0; }
    done
  done
  note "no location prompt to answer"
  return 1
}
