#!/usr/bin/env bash
# The Mac updater archives, one per architecture, cut from the universal Skypaw.app that the
# disk image holds (macOS runner only; .github/workflows/release.yml, RELEASING.md "Updates").
#
#   Skypaw-Mac-arm64.app.tar.gz (+ .sig)   Apple silicon   latest.json darwin-aarch64
#   Skypaw-Mac-x64.app.tar.gz   (+ .sig)   Intel           latest.json darwin-x86_64
#
# Why: the frontend (about 96 MB, mostly wallpapers) is embedded in the binary, once per
# architecture slice, so the universal app is about 200 MB and every Mac update downloaded all
# of it. Each half is about 100 MB. The website keeps the one universal disk image.
#
# How: copy the app, `lipo -thin` every universal Mach-O in it to the one architecture, check the
# code signature (thinning keeps each slice's own signature; if the check fails the copy is signed
# again with the release's identity, APPLE_SIGNING_IDENTITY from scripts/mac_codesign_setup.sh, or
# ad-hoc without one, with the same hardened runtime and entitlements as tauri.macos.conf.json),
# tar it the way the updater unpacks it (one top folder, Skypaw.app, no AppleDouble files), and
# sign the archive for the updater with `tauri signer sign --app-version` (the version goes into
# the signature's trusted comment, as `tauri build` does for its own archives).
#
# Usage: scripts/mac_updater_archives.sh <path/to/Skypaw.app> <out dir> <version> <entitlements.plist>
# Env:   TAURI_SIGNING_PRIVATE_KEY (required), TAURI_SIGNING_PRIVATE_KEY_PASSWORD (optional),
#        APPLE_SIGNING_IDENTITY (optional; - or unset = ad-hoc).
set -euo pipefail

app="${1:?Skypaw.app path}"
out="${2:?out dir}"
version="${3:?version}"
entitlements="${4:?entitlements plist}"
[ -d "$app/Contents/MacOS" ] || { echo "::error::not an app bundle: $app"; exit 1; }
[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ] || { echo "::error::TAURI_SIGNING_PRIVATE_KEY is not set"; exit 1; }
mkdir -p "$out"
out="$(cd "$out" && pwd)"
name="$(basename "$app")"
identity="${APPLE_SIGNING_IDENTITY:--}"
# The disk image's app and both halves must carry the same designated requirement, or macOS
# asks for its permissions again after the update.
# (codesign prints an implicit requirement as "# designated => ...")
dr_of() { codesign -d -r- "$1" 2>&1 | sed -n 's/^#* *designated => //p' | head -n1; }
app_dr="$(dr_of "$app")"
echo "designated requirement: ${app_dr:-none}"
if [ "$identity" != "-" ]; then
  case "$app_dr" in *certificate*) ;; *) echo "::error::$app is not signed with the release certificate: ${app_dr:-none}"; exit 1 ;; esac
fi

for arch in arm64 x86_64; do
  case "$arch" in arm64) label=arm64 ;; x86_64) label=x64 ;; esac
  work="$(mktemp -d)"
  # ditto keeps the bundle's symlinks and modes; no extended attributes or resource forks.
  ditto --norsrc --noextattr --noqtn "$app" "$work/$name"

  thinned=0
  while IFS= read -r -d '' f; do
    archs=" $(lipo -archs "$f" 2>/dev/null || true) "
    # lipo prints the slices separated by single spaces ("x86_64 arm64"), so test each
    # name as a whole word on its own; one pattern holding both names never matches.
    case "$archs" in *" arm64 "*) has_arm=1 ;; *) has_arm=0 ;; esac
    case "$archs" in *" x86_64 "*) has_x64=1 ;; *) has_x64=0 ;; esac
    if [ "$has_arm" = 1 ] && [ "$has_x64" = 1 ]; then
      lipo "$f" -thin "$arch" -output "$f.thin"
      chmod "$(stat -f '%Lp' "$f")" "$f.thin"
      mv -f "$f.thin" "$f"
      thinned=$((thinned + 1))
    fi
  done < <(find "$work/$name" -type f -perm -u+x -print0)
  [ "$thinned" -gt 0 ] || { echo "::error::no universal binary found in $app"; exit 1; }

  exe="$work/$name/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$work/$name/Contents/Info.plist")"
  [ "$(lipo -archs "$exe")" = "$arch" ] || { echo "::error::$exe is not $arch only: $(lipo -archs "$exe")"; exit 1; }

  if ! codesign --verify --deep --strict "$work/$name" 2>/dev/null; then
    if [ "$identity" = "-" ]; then
      echo "re-signing the $arch app ad-hoc (the thinned signature did not verify)"
      codesign --force --sign - --options runtime --entitlements "$entitlements" "$work/$name"
    else
      echo "re-signing the $arch app with the release certificate (the thinned signature did not verify)"
      codesign --force --sign "$identity" --timestamp=none --options runtime --entitlements "$entitlements" "$work/$name"
    fi
  fi
  codesign --verify --deep --strict --verbose=2 "$work/$name"
  if [ "$identity" != "-" ]; then
    # What macOS checks when it keeps a permission: the new app must satisfy the old one's requirement.
    codesign --verify --deep --strict --test-requirement="=$app_dr" "$work/$name" \
      || { echo "::error::the $arch half does not satisfy the app's designated requirement"; exit 1; }
    [ "$(dr_of "$work/$name")" = "$app_dr" ] || { echo "::error::the $arch half has another designated requirement: $(dr_of "$work/$name")"; exit 1; }
  fi

  archive="$out/Skypaw-Mac-$label.app.tar.gz"
  rm -f "$archive" "$archive.sig"
  # One top folder (the updater drops the first path component), no ._ AppleDouble entries,
  # which would land inside the bundle and break its signature.
  COPYFILE_DISABLE=1 tar --no-mac-metadata -czf "$archive" -C "$work" "$name"
  if tar -tzf "$archive" | grep -E '(^|/)\._' > /dev/null; then echo "::error::AppleDouble files in $archive"; exit 1; fi
  npm run --silent tauri -- signer sign --app-version "$version" "$archive" > /dev/null
  [ -s "$archive.sig" ] || { echo "::error::no signature for $archive"; exit 1; }
  echo "$(basename "$archive"): $(du -h "$archive" | cut -f1) ($(lipo -info "$exe" | sed 's/.*: //'))"
  rm -rf "$work"
done
