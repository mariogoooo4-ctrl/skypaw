# Releasing Skypaw

Everything lives in this one public repository:

- **Website:** `.github/workflows/pages.yml` builds `website/` and publishes it with GitHub
  Pages on every push to `master` (Settings > Pages > Source: **GitHub Actions**, once).
- **Downloads:** `.github/workflows/release.yml` builds `Skypaw-Setup.exe` (Windows) and one
  universal `Skypaw-Mac.dmg` (macOS) and attaches them, with `SHA256SUMS.txt`, to a GitHub
  Release of this repository, marked Latest. The site links to
  `releases/latest/download/<file>`, so it never needs editing for a new version.
- **In-app updates:** with the repository secret `TAURI_SIGNING_PRIVATE_KEY` (Settings >
  Secrets and variables > Actions; the whole content of the updater key file, whose public
  half is `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`), the builds are signed for
  the updater and the release also gets `Skypaw-Mac-arm64.app.tar.gz` and
  `Skypaw-Mac-x64.app.tar.gz` (the Apple silicon and Intel halves of the universal app,
  `scripts/mac_updater_archives.sh`) and `latest.json` (`scripts/updater_manifest.py`).
  Installed apps read
  `releases/latest/download/latest.json` (at start and every 6 hours), download and verify the
  new version and offer a restart. Without the secret the release is as before, without
  `latest.json`, and apps find no update. Never lose the key: without it no installed copy
  accepts another update.
- **Mac signing certificate:** with the secrets `APPLE_CERTIFICATE` (base64 of a self-signed
  code-signing .p12) and `APPLE_CERTIFICATE_PASSWORD`, every Mac build is signed with that one
  certificate (`scripts/mac_codesign_setup.sh`), so macOS keeps Skypaw's permissions after an
  update. Make it once and keep it: a new certificate means every Mac user is asked again.
  Without it the Mac builds are signed ad-hoc.

## Publish a version

1. Set the same version in `package.json`, `src-tauri/tauri.conf.json` and
   `src-tauri/Cargo.toml` (for example `1.0.1`), commit, push.
2. Tag and push the tag:

   ```sh
   git tag v1.0.1
   git push origin v1.0.1
   ```

3. Watch **Actions > Release**. When it is green, the release page has the three files
   (with the updater key also the two Mac updater archives, their `.sig` files and
   `latest.json`).

A dry run (build only, nothing published): **Actions > Release > Run workflow** with
"publish" unticked; the files are kept as workflow artifacts for 14 days.

The installers are not signed by Microsoft or notarized by Apple: Windows shows SmartScreen
("More info > Run anyway") and macOS asks for "Open Anyway" in System Settings > Privacy &
Security. The website explains both. See BUILD.md for code signing.
