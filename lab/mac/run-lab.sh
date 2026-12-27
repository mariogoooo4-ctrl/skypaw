#!/usr/bin/env bash
# Mac lab: runs on a GitHub macOS runner after `tauri build --bundles app`.
# Measures the Dock (AX + window list) at several sizes, then runs Skypaw with SKYPAW_LAB=1,
# turns on heavy winter snow, sweeps the snow on the Dock, rolls a snowball and opens/closes
# the Quick Controls panel, with a screenshot after each step. Everything lands in lab-out/.
set -uo pipefail
OUT="$PWD/lab-out"; mkdir -p "$OUT"
LOG="$OUT/steps.txt"
step() { echo "== $(date +%T) $*" | tee -a "$LOG"; }
shot() { screencapture -x -t jpg "$OUT/$1.jpg" 2>>"$LOG" || echo "screencapture failed: $1" >>"$LOG"; }
PROBE="$OUT/probe"

step "system"
sw_vers >>"$LOG"; uname -m >>"$LOG"
system_profiler SPDisplaysDataType 2>/dev/null | grep -E "Resolution|Retina|Main" >>"$LOG"
swiftc -O lab/mac/probe.swift -o "$PROBE" 2>>"$LOG" || { echo "probe build failed" >>"$LOG"; exit 1; }
defaults export com.apple.dock "$OUT/dock-original.plist"
defaults read com.apple.dock >"$OUT/dock-defaults.txt" 2>&1
"$PROBE" dock >"$OUT/dock-base.txt" 2>&1
"$PROBE" windows >"$OUT/windows-base.txt" 2>&1
shot 00-base

dockrun() {   # name
  killall Dock; sleep 5
  "$PROBE" dock >"$OUT/dock-$1.txt" 2>&1
  "$PROBE" windows | grep '"owner":"Dock"' >>"$OUT/dock-$1.txt"
  defaults read com.apple.dock tilesize >>"$OUT/dock-$1.txt" 2>&1
  shot "dock-$1"
}
step "dock calibration"
for ts in 36 48 64; do defaults write com.apple.dock tilesize -int $ts; dockrun "ts$ts"; done
for app in Calculator TextEdit Chess; do
  defaults write com.apple.dock persistent-apps -array-add "<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>/System/Applications/$app.app</string><key>_CFURLStringType</key><integer>0</integer></dict></dict></dict>"
done
for ts in 48 64; do defaults write com.apple.dock tilesize -int $ts; dockrun "ts$ts-plus3"; done
defaults write com.apple.dock show-recents -bool false; dockrun "ts64-plus3-norecents"
defaults write com.apple.dock magnification -bool true; defaults write com.apple.dock largesize -int 100; dockrun "ts64-plus3-norecents-mag"
step "restore the Dock"
defaults import com.apple.dock "$OUT/dock-original.plist"; killall Dock; sleep 5
"$PROBE" dock >"$OUT/dock-restored.txt" 2>&1
step "Dock: a running app that is not pinned, a recent app, a minimized window"
open -a Chess; sleep 6; "$PROBE" dock >"$OUT/dock-chess-running.txt" 2>&1; shot dock-chess-running
osascript -e 'tell application "Chess" to quit' >>"$LOG" 2>&1; sleep 4
"$PROBE" dock >"$OUT/dock-chess-quit.txt" 2>&1; shot dock-chess-quit
defaults read com.apple.dock recent-apps >>"$OUT/dock-chess-quit.txt" 2>&1
osascript -e 'tell application "TextEdit" to make new document' -e 'delay 2' -e 'tell application "TextEdit" to set miniaturized of window 1 to true' >>"$LOG" 2>&1
sleep 3; "$PROBE" dock >"$OUT/dock-minimized.txt" 2>&1; shot dock-minimized
"$PROBE" windows-all TextEdit >"$OUT/windows-all-textedit.txt" 2>&1
"$PROBE" windows-all >"$OUT/windows-all.txt" 2>&1
osascript -e 'tell application "TextEdit" to quit saving no' >>"$LOG" 2>&1; sleep 2

step "launch Skypaw"
APP=$(ls -d src-tauri/target/*/bundle/macos/Skypaw.app src-tauri/target/release/bundle/macos/Skypaw.app 2>/dev/null | head -n1)
BIN="$APP/Contents/MacOS/$(ls "$APP/Contents/MacOS" | head -n1)"
echo "app=$APP bin=$BIN" >>"$LOG"
SKYPAW_LAB=1 SKYPAW_LAB_HIDE_MAIN=1 SKYPAW_LAB_ACTIONS='[{"type":"season","id":"winter"},{"type":"amount","amount":"heavy"}]' \
  "$BIN" >"$OUT/app.log" 2>&1 &
PID=$!
echo "pid=$PID" >>"$LOG"
sleep 30; shot 01-started
"$PROBE" windows >"$OUT/windows-app.txt" 2>&1
step "let the snow pile up (150 s)"
sleep 150; shot 03-piled
"$PROBE" dock >"$OUT/dock-with-skypaw.txt" 2>&1
grep -o 'ground_px=Some(\[[-0-9, ]*\])' "$OUT/app.log" | tail -n1 >>"$OUT/dock-with-skypaw.txt"

SCALE=$(grep -m1 -o 'scale=[0-9.]*' "$OUT/dock-restored.txt" | cut -d= -f2); SCALE=${SCALE:-1}
G=$(grep -o 'ground_px=Some(\[[-0-9, ]*\])' "$OUT/app.log" | tail -n1 | grep -o '\[.*\]' | tr -d '[] ')
echo "scale=$SCALE ground_px=$G" >>"$LOG"
if [ -n "$G" ]; then
  IFS=, read -r GL GT GR GB <<<"$G"
  L=$(echo "$GL/$SCALE+30" | bc); R=$(echo "$GR/$SCALE-30" | bc); T=$(echo "$GT/$SCALE" | bc)
else
  L=300; R=1500; T=1000
fi
echo "sweep line x=$L..$R y=$((T-4)), top=$T" >>"$LOG"

step "sweep along the Dock"
"$PROBE" move $L $((T-60)); sleep 1
"$PROBE" sweep $L $((T-4)) $R $((T-4)) 90 16
"$PROBE" sweep $R $((T-6)) $((L+(R-L)/2)) $((T-6)) 45 16
sleep 1; shot 04-swept

step "roll a snowball"
X0=$((L+(R-L)/4))
"$PROBE" drag $X0 $((T-3)) $((X0+260)) $((T-5)) 80 25 &
DRAG=$!
sleep 1.4; shot 05-rolling
wait $DRAG
sleep 1.5; shot 06-released

step "Quick Controls"
"$PROBE" windows >"$OUT/windows-app2.txt" 2>&1
Q=$(grep '"owner":"Skypaw"' "$OUT/windows-app2.txt" | grep -E '"w":5[0-9]\.0' | head -n1)
echo "quick=$Q" >>"$LOG"
if [ -n "$Q" ]; then
  QX=$(echo "$Q" | sed -E 's/.*"x":([-0-9.]+).*/\1/'); QY=$(echo "$Q" | sed -E 's/.*"y":([-0-9.]+).*/\1/')
  CX=$(echo "$QX+28" | bc | cut -d. -f1); CY=$(echo "$QY+28" | bc | cut -d. -f1)
  osascript -e 'tell application "Finder" to activate' >>"$LOG" 2>&1; sleep 1
  "$PROBE" click $CX $CY; sleep 2; shot 07-panel-open
  "$PROBE" windows | grep '"owner":"Skypaw"' >>"$LOG"
  "$PROBE" click 120 300; sleep 2; shot 08-clicked-desktop
  "$PROBE" windows | grep '"owner":"Skypaw"' >>"$LOG"
fi

step "snow on a Finder window (the user's reference picture)"
open "$HOME"; sleep 3
osascript -e 'tell application "Finder" to activate' \
  -e 'tell application "Finder" to set bounds of front window to {360, 260, 1160, 700}' >>"$LOG" 2>&1
sleep 2; shot 10-finder-open
"$PROBE" windows | grep '"owner":"Finder"' >>"$LOG"
FW=$("$PROBE" windows | grep '"owner":"Finder"' | grep -v '"layer":-' | head -n1)
WY=$(echo "$FW" | sed -E 's/.*"y":([-0-9.]+).*/\1/' | cut -d. -f1); WX=$(echo "$FW" | sed -E 's/.*"x":([-0-9.]+).*/\1/' | cut -d. -f1)
WW=$(echo "$FW" | sed -E 's/.*"w":([-0-9.]+).*/\1/' | cut -d. -f1)
echo "finder window x=$WX y=$WY w=$WW" >>"$LOG"
step "let snow pile on the window (90 s)"
sleep 90; shot 11-window-piled
if [ -n "$WY" ]; then
  step "sweep the window top, then roll a snowball off it"
  "$PROBE" sweep $((WX+60)) $((WY-3)) $((WX+WW/2)) $((WY-3)) 40 25
  sleep 1; shot 12-window-swept
  "$PROBE" drag $((WX+WW-80)) $((WY-2)) $((WX+WW-300)) $((WY-60)) 60 25 &
  DRAG=$!
  sleep 0.8; shot 13-window-rolling
  wait $DRAG; sleep 1.5; shot 14-window-released
fi
step "click on the Dock pile while a window is open (reveal desktop setting on)"
defaults write com.apple.WindowManager EnableStandardClickToShowDesktop -bool true
"$PROBE" click $((X0+300)) $((T-3)); sleep 2; shot 15-after-click-on-pile
"$PROBE" windows | grep '"owner":"Finder"' >>"$LOG"

step "rain: relaunch with heavy rain (window corners, Dock ends, rain beside the Dock)"
kill "$PID" 2>/dev/null; sleep 2; kill -9 "$PID" 2>/dev/null
osascript -e 'tell application "Finder" to activate' \
  -e 'tell application "Finder" to set bounds of front window to {360, 260, 1160, 700}' >>"$LOG" 2>&1
SKYPAW_LAB=1 SKYPAW_LAB_HIDE_MAIN=1 SKYPAW_LAB_ACTIONS='[{"type":"season","id":"autumn"},{"type":"effect","key":"snow","enabled":false},{"type":"effect","key":"autumnLeaves","enabled":false},{"type":"effect","key":"rain","enabled":true},{"type":"amount","amount":"heavy"}]' \
  "$BIN" >"$OUT/app-rain.log" 2>&1 &
PID=$!
sleep 45; shot 20-rain
GL2=${GL:-600}; GR2=${GR:-2400}
DL=$(echo "$GL2/$SCALE" | bc); DR=$(echo "$GR2/$SCALE" | bc)
screencapture -x -t jpg -R $((DL-120)),$((T-90)),300,160 "$OUT/21-rain-dock-left.jpg" 2>>"$LOG"
screencapture -x -t jpg -R $((DR-180)),$((T-90)),300,160 "$OUT/22-rain-dock-right.jpg" 2>>"$LOG"
if [ -n "$WY" ]; then
  screencapture -x -t jpg -R $((WX-60)),$((WY-60)),240,140 "$OUT/23-rain-window-corner-left.jpg" 2>>"$LOG"
  screencapture -x -t jpg -R $((WX+WW-180)),$((WY-60)),240,140 "$OUT/24-rain-window-corner-right.jpg" 2>>"$LOG"
fi
grep -ci 'error\|panic' "$OUT/app-rain.log" >>"$LOG"

step "done"
kill "$PID" 2>/dev/null; sleep 2; kill -9 "$PID" 2>/dev/null
grep -c '\[lab-js\]' "$OUT/app.log" >>"$LOG"
exit 0
