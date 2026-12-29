#!/usr/bin/env bash
# Update lab, part 2, build step (GitHub macOS runner only): from ONE commit, two builds of the
# app signed with a THROWAWAY updater key made in the job (never the real one):
#
#   old  version OLD_VERSION (default 0.0.1), Skypaw.app + .dmg. Its updater endpoint is
#        http://127.0.0.1:PORT/latest.json and its pubkey the throwaway public key
#        (plugins.updater via --config; dangerousInsecureTransportProtocol for plain http).
#   new  the commit's own version, Skypaw.app.tar.gz + .sig (createUpdaterArtifacts).
#
# Output: $LAB_BUILD/old/{Skypaw.app,Skypaw-Mac.dmg}, $LAB_BUILD/new/{Skypaw-Mac.app.tar.gz,.sig},
# $LAB_BUILD/versions.env. The key pair stays in $RUNNER_TEMP and dies with the runner.
set -euo pipefail
LAB_BUILD="${LAB_BUILD:-$RUNNER_TEMP/lab-build}"
PORT="${PORT:-8765}"
OLD_VERSION="${OLD_VERSION:-0.0.1}"
NEW_VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
KEY="$RUNNER_TEMP/lab-updater.key"
B=src-tauri/target/release/bundle
mkdir -p "$LAB_BUILD/old" "$LAB_BUILD/new" lab-out

echo "== throwaway updater key (no password)"
rm -f "$KEY" "$KEY.pub"
npx tauri signer generate --ci -w "$KEY" -f >/dev/null
test -s "$KEY" && test -s "$KEY.pub"
export TAURI_SIGNING_PRIVATE_KEY="$KEY"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""

conf() { # version file
  python3 -I - "$1" "$(cat "$KEY.pub")" "$PORT" >"$2" <<'PY'
import json, sys
version, pub, port = sys.argv[1:4]
print(json.dumps({
    "version": version,
    "bundle": {"createUpdaterArtifacts": True},
    "plugins": {"updater": {
        "pubkey": pub,
        "endpoints": [f"http://127.0.0.1:{port}/latest.json"],
        "dangerousInsecureTransportProtocol": True,
    }},
}))
PY
}
conf "$OLD_VERSION" "$RUNNER_TEMP/lab-old.conf.json"
conf "$NEW_VERSION" "$RUNNER_TEMP/lab-new.conf.json"

echo "== old build $OLD_VERSION"
cp package.json "$RUNNER_TEMP/package.json.orig"
npm pkg set version="$OLD_VERSION"          # the version Settings shows (__APP_VERSION__)
t=$(date +%s)
npx tauri build --bundles app,dmg --config "$RUNNER_TEMP/lab-old.conf.json" 2>&1 | tee lab-out/build-old.log | tail -n 25
echo "old build: $(( $(date +%s) - t )) s"
cp "$RUNNER_TEMP/package.json.orig" package.json
ditto "$B/macos/Skypaw.app" "$LAB_BUILD/old/Skypaw.app"
cp "$(ls "$B"/dmg/*.dmg | head -n1)" "$LAB_BUILD/old/Skypaw-Mac.dmg"
rm -rf "$B"

echo "== new build $NEW_VERSION"
t=$(date +%s)
npx tauri build --bundles app --config "$RUNNER_TEMP/lab-new.conf.json" 2>&1 | tee lab-out/build-new.log | tail -n 25
echo "new build: $(( $(date +%s) - t )) s"
cp "$B/macos/Skypaw.app.tar.gz" "$LAB_BUILD/new/Skypaw-Mac.app.tar.gz"
cp "$B/macos/Skypaw.app.tar.gz.sig" "$LAB_BUILD/new/Skypaw-Mac.app.tar.gz.sig"
shasum -a 256 "$B/macos/Skypaw.app/Contents/MacOS/atmos" | awk '{print $1}' >"$LAB_BUILD/new/atmos.sha256"

cat >"$LAB_BUILD/versions.env" <<EOF
OLD_VERSION=$OLD_VERSION
NEW_VERSION=$NEW_VERSION
PORT=$PORT
EOF
ls -la "$LAB_BUILD"/old "$LAB_BUILD"/new
