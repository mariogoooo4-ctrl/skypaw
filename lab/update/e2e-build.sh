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

SIGN=adhoc
if [ "${LAB_SIGN:-0}" = 1 ]; then
  # A THROWAWAY "Skypaw Code Signing" certificate, made here the way the real one was made
  # (RELEASING.md), then set up by the release's own scripts/mac_codesign_setup.sh. The p12 and
  # its password never leave this step and are not printed.
  echo "== throwaway signing certificate"
  OSSL="$(brew --prefix openssl@3 2>/dev/null)/bin/openssl"; [ -x "$OSSL" ] || OSSL=openssl
  C="$RUNNER_TEMP/lab-cert"; rm -rf "$C"; mkdir -p "$C"
  cat >"$C/req.cnf" <<'CNF'
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = Skypaw Code Signing
[ext]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
subjectKeyIdentifier = hash
CNF
  "$OSSL" version
  "$OSSL" req -x509 -newkey rsa:2048 -sha256 -days 7300 -nodes -config "$C/req.cnf" -keyout "$C/key.pem" -out "$C/cert.pem" 2>/dev/null
  P12PW="lab-$(uuidgen)"
  "$OSSL" pkcs12 -export -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 -name "Skypaw Code Signing" \
    -inkey "$C/key.pem" -in "$C/cert.pem" -out "$C/cert.p12" -passout "pass:$P12PW"
  "$OSSL" x509 -in "$C/cert.pem" -noout -subject -fingerprint -sha1 -ext basicConstraints,keyUsage,extendedKeyUsage >lab-out/cert.txt 2>&1 || true
  ENVF="$RUNNER_TEMP/lab-sign.env"; : >"$ENVF"
  APPLE_CERTIFICATE="$(base64 <"$C/cert.p12" | tr -d '\n')" APPLE_CERTIFICATE_PASSWORD="$P12PW" GITHUB_ENV="$ENVF" \
    bash scripts/mac_codesign_setup.sh 2>&1 | tee lab-out/codesign-setup.log
  rm -f "$C/key.pem" "$C/cert.p12"; unset P12PW
  APPLE_SIGNING_IDENTITY="$(sed -n 's/^APPLE_SIGNING_IDENTITY=//p' "$ENVF" | tail -n1)"
  export APPLE_SIGNING_IDENTITY
  echo "identity: $APPLE_SIGNING_IDENTITY" | tee -a lab-out/codesign-setup.log
  [ -n "$APPLE_SIGNING_IDENTITY" ] && [ "$APPLE_SIGNING_IDENTITY" != "-" ] || { echo "::error::no signing identity"; exit 1; }
  SIGN=cert
fi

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
  # The release's own script, unpatched (it must pass for the lab to go on).
  bash scripts/mac_updater_archives.sh "$B/macos/Skypaw.app" "$LAB_BUILD/new" "$NEW_VERSION" src-tauri/Entitlements.plist 2>&1 | tee lab-out/mac-updater-archives.log
  ARCHIVES=per-arch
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

# Signing evidence: who signed, the designated requirement (DR) of the old app, the new app and
# each per-arch half, and whether each later signing satisfies the old app's DR (what macOS
# checks when it keeps a permission across an update).
dr_of() { codesign -d -r- "$1" 2>&1 | sed -n 's/^#* *designated => //p' | head -n1; }
sig_of() { codesign -dvv "$1" 2>&1 | grep -E '^(Identifier|Authority|TeamIdentifier|Signature|Timestamp|CDHash|Format|flags|CodeDirectory)' ; }
set +e
OLD_DR=$(dr_of "$LAB_BUILD/old/Skypaw.app")
{
  echo "signing=$SIGN identity=${APPLE_SIGNING_IDENTITY:--}"
  echo "--- tauri build log lines about signing"
  grep -h -i -E 'signing with|timestamp|codesign|identity' lab-out/build-old.log lab-out/build-new.log | sort | uniq -c | head -n 30
  echo "--- old app (the DMG's app)"; sig_of "$LAB_BUILD/old/Skypaw.app"; echo "DR: $OLD_DR"
  echo "--- new app"; sig_of "$B/macos/Skypaw.app"; echo "DR: $(dr_of "$B/macos/Skypaw.app")"
  echo "DR equal (old vs new build): $([ "$OLD_DR" = "$(dr_of "$B/macos/Skypaw.app")" ] && echo yes || echo no)"
  codesign --verify --deep --strict -R="=$OLD_DR" "$B/macos/Skypaw.app" 2>&1 && echo "new app satisfies the old app's DR: yes" || echo "new app satisfies the old app's DR: NO"
  for a in "$LAB_BUILD"/new/*.app.tar.gz; do
    w=$(mktemp -d); tar -xzf "$a" -C "$w"
    echo "--- $(basename "$a")"; sig_of "$w/Skypaw.app"; echo "DR: $(dr_of "$w/Skypaw.app")"
    codesign --verify --deep --strict --verbose=2 "$w/Skypaw.app" 2>&1 | tail -n 2
    codesign --verify --deep --strict -R="=$OLD_DR" "$w/Skypaw.app" 2>&1 && echo "satisfies the old app's DR: yes" || echo "satisfies the old app's DR: NO"
    spctl -a -vv -t exec "$w/Skypaw.app" 2>&1 | head -n 3
    rm -rf "$w"
  done
} >lab-out/signing.txt 2>&1
cat lab-out/signing.txt
set -e

cat >"$LAB_BUILD/versions.env" <<EOF
OLD_VERSION=$OLD_VERSION
NEW_VERSION=$NEW_VERSION
PORT=$PORT
ARCHIVES="$ARCHIVES"
SIGN=$SIGN
EOF
ls -la "$LAB_BUILD"/old "$LAB_BUILD"/new
