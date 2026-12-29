#!/usr/bin/env bash
# The Mac code-signing identity for a release build (macOS runner only; .github/workflows/release.yml,
# RELEASING.md "Mac signing certificate").
#
# Why: an ad-hoc signature changes with every build, and macOS remembers permissions (Location,
# Files and Folders, the login item) by the app's signature, so after every update it asked again.
# One self-signed certificate, made once and kept as a repository secret, gives every release the
# same designated requirement (identifier "com.atmos.desktop" and that certificate), and macOS
# keeps the permissions across updates. It does not replace Apple notarization: the first open
# still needs System Settings > Privacy & Security > Open Anyway.
#
# With APPLE_CERTIFICATE (base64 of the .p12) and APPLE_CERTIFICATE_PASSWORD set: import it into a
# keychain of its own (kept for the rest of the job, so the updater archives are signed with the
# same identity) and write APPLE_SIGNING_IDENTITY=<SHA-1 of the certificate> to $GITHUB_ENV, which
# `tauri build` and scripts/mac_updater_archives.sh use. The certificate is not given to `tauri
# build` itself: its own keychain would be gone before the archives are cut.
# Without the secret: APPLE_SIGNING_IDENTITY=- (ad-hoc, as before).
#
# Usage: scripts/mac_codesign_setup.sh            (set up)
#        scripts/mac_codesign_setup.sh --cleanup  (remove the keychain at the end of the job)
set -euo pipefail

keychain="$HOME/Library/Keychains/skypaw-signing.keychain-db"
env_out="${GITHUB_ENV:-/dev/null}"

if [ "${1:-}" = "--cleanup" ]; then
  security delete-keychain "$keychain" 2>/dev/null || true
  exit 0
fi

if [ -z "${APPLE_CERTIFICATE:-}" ]; then
  echo "mac code signing: ad-hoc (secret APPLE_CERTIFICATE not set)"
  echo "APPLE_SIGNING_IDENTITY=-" >> "$env_out"
  exit 0
fi
[ -n "${APPLE_CERTIFICATE_PASSWORD:-}" ] || { echo "::error::APPLE_CERTIFICATE is set but APPLE_CERTIFICATE_PASSWORD is not"; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
printf '%s' "$APPLE_CERTIFICATE" | tr -d ' \r\n' | base64 --decode > "$work/cert.p12"
kc_pass="$(openssl rand -hex 24)"

security delete-keychain "$keychain" 2>/dev/null || true
security create-keychain -p "$kc_pass" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$kc_pass" "$keychain"
security import "$work/cert.p12" -k "$keychain" -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security > /dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$kc_pass" "$keychain" > /dev/null
# Put it first in the search list, keeping the runner's own keychains.
existing="$(security list-keychains -d user | tr -d '"' | xargs)"
# shellcheck disable=SC2086
security list-keychains -d user -s "$keychain" $existing

# A self-signed certificate is not trusted by the runner, so `find-identity -v` would hide it;
# list all identities in this keychain and take the code-signing one by its SHA-1.
identity="$(security find-identity -p codesigning "$keychain" | awk '/[0-9]+\) [0-9A-F]{40} /{print $2; exit}')"
[ -n "$identity" ] || { security find-identity -p codesigning "$keychain"; echo "::error::no code-signing identity in APPLE_CERTIFICATE"; exit 1; }

# Prove it signs before the long build: a throwaway binary, signed and verified.
cp /usr/bin/true "$work/probe"
codesign --force --sign "$identity" --keychain "$keychain" "$work/probe"
codesign --verify --strict "$work/probe"
echo "mac code signing: certificate $(codesign -dvv "$work/probe" 2>&1 | sed -n 's/^Authority=//p' | head -n1) ($identity)"

echo "APPLE_SIGNING_IDENTITY=$identity" >> "$env_out"
