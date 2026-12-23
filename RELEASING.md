# Releasing Skypaw

Everything lives in this one public repository:

- **Website:** `.github/workflows/pages.yml` builds `website/` and publishes it with GitHub
  Pages on every push to `master` (Settings > Pages > Source: **GitHub Actions**, once).
- **Downloads:** `.github/workflows/release.yml` builds `Skypaw-Setup.exe` (Windows) and one
  universal `Skypaw-Mac.dmg` (macOS) and attaches them, with `SHA256SUMS.txt`, to a GitHub
  Release of this repository, marked Latest. The site links to
  `releases/latest/download/<file>`, so it never needs editing for a new version.

## Publish a version

1. Set the same version in `package.json`, `src-tauri/tauri.conf.json` and
   `src-tauri/Cargo.toml` (for example `1.0.1`), commit, push.
2. Tag and push the tag:

   ```sh
   git tag v1.0.1
   git push origin v1.0.1
   ```

3. Watch **Actions > Release**. When it is green, the release page has the three files.

A dry run (build only, nothing published): **Actions > Release > Run workflow** with
"publish" unticked; the files are kept as workflow artifacts for 14 days.

The installers are not code-signed: Windows shows SmartScreen ("More info > Run anyway")
and macOS asks for "Open Anyway" in System Settings > Privacy & Security. The website
explains both. See BUILD.md for code signing.
