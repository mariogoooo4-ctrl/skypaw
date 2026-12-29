#!/usr/bin/env bash
# Update lab, part 2, build step (GitHub macOS runner only): from ONE commit, two builds of the
# app signed with a THROWAWAY updater key made in the job (never the real one):
#
#   old  version OLD_VERSION (default 0.0.1), Skypaw.app + .dmg. Its updater endpoint is
#        http://127.0.0.1:PORT/latest.json and its pubkey the throwaway public key
#        (plugins.updater via --config; dangerousInsecureTransportProtocol for plain http).
#   new  the commit's own version, packaged for the updater the way the release does it: with
#        scripts/mac_updater_archives.sh (per-arch Skypaw-Mac-arm64/-x64.app.tar.gz + .sig cut
#        from the universal app) when the commit has it, else the bundler's universal archive.
# Both are universal (--target universal-apple-darwin), as the published app is.
#
# Output: $LAB_BUILD/old/{Skypaw.app,Skypaw-Mac.dmg}, $LAB_BUILD/new/{*.app.tar.gz,.sig},
# $LAB_BUILD/versions.env. The key pair stays in $RUNNER_TEMP and dies with the runner.
set -euo pipefail
LAB_BUILD="${LAB_BUILD:-$RUNNER_TEMP/lab-build}"
PORT="${PORT:-8765}"
OLD_VERSION="${OLD_VERSION:-0.0.1}"
NEW_VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
KEY="$RUNNER_TEMP/lab-updater.key"
B=src-tauri/target/universal-apple-darwin/release/bundle
rustup target add aarch64-apple-darwin x86_64-apple-darwin >/dev/null
mkdir -p "$LAB_BUILD/old" "$LAB_BUILD/new" lab-out

echo "== throwaway updater key"
# With a random password, like the release's key: `tauri signer sign` (used by
# scripts/mac_updater_archives.sh) failed in the lab with an empty one (e2e run 3).
PW="lab-$(uuidgen)"
rm -f "$KEY" "$KEY.pub"
npx tauri signer generate --ci -p "$PW" -w "$KEY" -f >/dev/null
test -s "$KEY" && test -s "$KEY.pub"
export TAURI_SIGNING_PRIVATE_KEY="$(cat "$KEY")"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$PW"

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
npx tauri build --target universal-apple-darwin --bundles app,dmg --config "$RUNNER_TEMP/lab-old.conf.json" 2>&1 | tee lab-out/build-old.log | tail -n 25
echo "old build: $(( $(date +%s) - t )) s"
cp "$RUNNER_TEMP/package.json.orig" package.json
ditto "$B/macos/Skypaw.app" "$LAB_BUILD/old/Skypaw.app"
cp "$(ls "$B"/dmg/*.dmg | head -n1)" "$LAB_BUILD/old/Skypaw-Mac.dmg"
rm -rf "$B"

echo "== new build $NEW_VERSION"
t=$(date +%s)
npx tauri build --target universal-apple-darwin --bundles app --config "$RUNNER_TEMP/lab-new.conf.json" 2>&1 | tee lab-out/build-new.log | tail -n 25
echo "new build: $(( $(date +%s) - t )) s"
if [ -f scripts/mac_updater_archives.sh ]; then
  echo "== per-arch updater archives (scripts/mac_updater_archives.sh)"
  if bash scripts/mac_updater_archives.sh "$B/macos/Skypaw.app" "$LAB_BUILD/new" "$NEW_VERSION" src-tauri/Entitlements.plist 2>&1 | tee lab-out/mac-updater-archives.log; then
    ARCHIVES=per-arch
  else
    # e2e run 4: the release script's case pattern never matched "x86_64 arm64" (no universal
    # binary found). Go on with a copy whose pattern is fixed, and say so in the summary.
    echo "== mac_updater_archives.sh FAILED; retrying with a lab copy whose arch pattern is fixed"
    sed -E 's/^( *)\*" arm64 "\*" x86_64 "\*\|\*" x86_64 "\*" arm64 "\*\)/\1*arm64*x86_64*|*x86_64*arm64*)/' scripts/mac_updater_archives.sh >"$RUNNER_TEMP/mac_updater_archives.lab.sh"
    diff scripts/mac_updater_archives.sh "$RUNNER_TEMP/mac_updater_archives.lab.sh" | tee -a lab-out/mac-updater-archives.log || true
    bash "$RUNNER_TEMP/mac_updater_archives.lab.sh" "$B/macos/Skypaw.app" "$LAB_BUILD/new" "$NEW_VERSION" src-tauri/Entitlements.plist 2>&1 | tee -a lab-out/mac-updater-archives.log
    ARCHIVES="per-arch (release script failed; lab copy with the arch pattern fixed)"
  fi
else
  cp "$B/macos/Skypaw.app.tar.gz" "$LAB_BUILD/new/Skypaw-Mac.app.tar.gz"
  cp "$B/macos/Skypaw.app.tar.gz.sig" "$LAB_BUILD/new/Skypaw-Mac.app.tar.gz.sig"
  ARCHIVES=universal
fi
# What each archive installs: executable hash and architectures, and does it verify on its own?
: >"$LAB_BUILD/new/archives.txt"
for a in "$LAB_BUILD"/new/*.app.tar.gz; do
  w=$(mktemp -d); tar -xzf "$a" -C "$w"
  exe="$w/Skypaw.app/Contents/MacOS/atmos"
  codesign --verify --deep --strict "$w/Skypaw.app" 2>/dev/null && v=ok || v=FAIL
  echo "$(basename "$a") size=$(stat -f %z "$a") archs=$(lipo -archs "$exe") sha256=$(shasum -a 256 "$exe" | awk '{print $1}') codesign_verify=$v appledouble=$(tar -tzf "$a" | grep -c '/\._' || true)" | tee -a "$LAB_BUILD/new/archives.txt"
  rm -rf "$w"
done
cp "$LAB_BUILD/new/archives.txt" lab-out/archives.txt

cat >"$LAB_BUILD/versions.env" <<EOF
OLD_VERSION=$OLD_VERSION
NEW_VERSION=$NEW_VERSION
PORT=$PORT
ARCHIVES="$ARCHIVES"
EOF
ls -la "$LAB_BUILD"/old "$LAB_BUILD"/new
