#!/usr/bin/env bash
# Attach the downloads found in the current folder (Skypaw-Setup.exe and/or Skypaw-Mac.dmg) to the
# release $TAG of $SITE_REPO, with SHA256SUMS.txt for the ones present. Safe to run again: files are
# replaced, so the Mac job can add its disk image after the Windows setup is already public.
# Env: GH_TOKEN, SITE_REPO, TAG, VERSION.
set -euo pipefail
files=()
for f in Skypaw-Setup.exe Skypaw-Mac.dmg; do
  if [ -f "$f" ]; then files+=("$f"); fi
done
if [ ${#files[@]} -eq 0 ]; then echo "::error::no downloads to publish"; exit 1; fi
sha256sum "${files[@]}" > SHA256SUMS.txt
cat SHA256SUMS.txt
cat > notes.md <<NOTES
Skypaw $VERSION. Free.

- **Windows 11:** download \`Skypaw-Setup.exe\` and run it. No admin rights needed. If SmartScreen says "Windows protected your PC", choose **More info → Run anyway** (the setup is not code-signed yet).
- **macOS 11 or later (Apple silicon and Intel):** open \`Skypaw-Mac.dmg\` and drag Skypaw into Applications. The first time, macOS says it cannot verify Skypaw: open **System Settings → Privacy & Security**, scroll down and click **Open Anyway** (the app is not notarized by Apple yet).

Check a download with \`SHA256SUMS.txt\`.
NOTES
if gh release view "$TAG" --repo "$SITE_REPO" >/dev/null 2>&1; then
  gh release upload "$TAG" "${files[@]}" SHA256SUMS.txt --repo "$SITE_REPO" --clobber
  gh release edit "$TAG" --repo "$SITE_REPO" --draft=false --latest --notes-file notes.md
else
  gh release create "$TAG" "${files[@]}" SHA256SUMS.txt --repo "$SITE_REPO" --title "Skypaw $VERSION" --notes-file notes.md --latest
fi
echo "Published ${files[*]}: https://github.com/$SITE_REPO/releases/tag/$TAG"
