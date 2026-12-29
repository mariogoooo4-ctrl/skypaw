#!/usr/bin/env bash
# Attach the downloads found in the current folder (Skypaw-Setup.exe and/or Skypaw-Mac.dmg) to the
# release $TAG of $SITE_REPO, with SHA256SUMS.txt for the ones present. Safe to run again: files are
# replaced, so the Mac job can add its disk image after the Windows setup is already public.
#
# In-app updates: when the builds were signed (TAURI_SIGNING_PRIVATE_KEY), the folder also holds
# Skypaw-Setup.exe.sig and/or the Mac updater archives Skypaw-Mac-arm64.app.tar.gz and
# Skypaw-Mac-x64.app.tar.gz (+ .sig; the universal Skypaw-Mac.app.tar.gz of 1.2.0 to 1.3.0 is
# still accepted). The archives are attached too, and
# latest.json (scripts/updater_manifest.py) is written from the signatures, merged with the
# release's current latest.json of the same version (the other job's platforms), and uploaded
# last, after the files it points to. Without signatures there is no latest.json.
# Env: GH_TOKEN, SITE_REPO, TAG, VERSION.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
files=()
for f in Skypaw-Setup.exe Skypaw-Mac.dmg Skypaw-Mac-arm64.app.tar.gz Skypaw-Mac-x64.app.tar.gz Skypaw-Mac.app.tar.gz; do
  if [ -f "$f" ]; then files+=("$f"); fi
done
if [ ${#files[@]} -eq 0 ]; then echo "::error::no downloads to publish"; exit 1; fi
sha256sum "${files[@]}" > SHA256SUMS.txt
cat SHA256SUMS.txt
updates=""
if ls ./*.sig >/dev/null 2>&1; then
  updates="From this version on, Skypaw updates itself: when a new version is ready it offers a restart (Settings → Updates). The \`.app.tar.gz\` files and \`latest.json\` are for those updates; you do not need to download them."
fi
cat > notes.md <<NOTES
Skypaw $VERSION. Free.

- **Windows 11:** download \`Skypaw-Setup.exe\` and run it. No admin rights needed. If SmartScreen says "Windows protected your PC", choose **More info → Run anyway** (the setup is not code-signed yet).
- **macOS 11 or later (Apple silicon and Intel):** open \`Skypaw-Mac.dmg\` and drag Skypaw into Applications. The first time, macOS says it cannot verify Skypaw: open **System Settings → Privacy & Security**, scroll down and click **Open Anyway** (the app is not notarized by Apple yet).

${updates}

Check a download with \`SHA256SUMS.txt\`.
NOTES
if gh release view "$TAG" --repo "$SITE_REPO" >/dev/null 2>&1; then
  gh release upload "$TAG" "${files[@]}" SHA256SUMS.txt --repo "$SITE_REPO" --clobber
  gh release edit "$TAG" --repo "$SITE_REPO" --draft=false --latest --notes-file notes.md
else
  gh release create "$TAG" "${files[@]}" SHA256SUMS.txt --repo "$SITE_REPO" --title "Skypaw $VERSION" --notes-file notes.md --latest
fi
echo "Published ${files[*]}: https://github.com/$SITE_REPO/releases/tag/$TAG"

# ── Updater manifest ──────────────────────────────────────────────────────────
rm -rf prev-manifest latest.json
existing=()
if gh release download "$TAG" --repo "$SITE_REPO" --pattern latest.json --dir prev-manifest >/dev/null 2>&1; then
  existing=(--existing prev-manifest/latest.json)
fi
python3 "$here/updater_manifest.py" --version "$VERSION" --tag "$TAG" --repo "$SITE_REPO" --out latest.json "${existing[@]}"
if [ -f latest.json ]; then
  gh release upload "$TAG" latest.json --repo "$SITE_REPO" --clobber
  echo "Published latest.json: https://github.com/$SITE_REPO/releases/download/$TAG/latest.json"
fi
