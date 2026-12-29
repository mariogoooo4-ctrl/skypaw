"""Make the public Skypaw repository: app + website, fresh history, nothing private.

Owner's decision (2026-12-23): everything is public, in one repository. This script copies
the tracked files of this repository into a separate folder (default ../skypaw) and leaves
out everything that must not be published:

  * test evidence (TASK_*_evidence/): screenshots of the owner's real desktop, logs with
    local paths;
  * internal reports and design notes (delivery reports, design/, website/BRIEF.md ...);
  * the 13 legacy wallpapers of unknown provenance, their previews, and the metadata of
    the local-only, licence-unverified imports (their source files were never in git);
  * tooling that imports files from the owner's own folders.

The destination becomes its own git repository with a new history, so nothing from this
repository's history (author e-mail, old paths, removed files) is published.

Usage:  python scripts/export_public_repo.py [--dest ../skypaw]
Then, in the destination: npm ci, npm test, git add -A, git commit.
"""
from __future__ import annotations

import argparse
import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# Whole folders / files left out (matched against the repo-relative POSIX path).
EXCLUDE_PREFIXES = (
    "design/", ".claude/", "lab/", "graphify-out/",
    "website/screens/", "website/tools/",
)
EXCLUDE_FILES = {
    "AGENT_DELIVERY_SUMMARY.md", "ATMOS_RC2_REPORT.md", "ATMOS_TODAY_COMPLETION_REPORT.md",
    "OVERNIGHT_RUN_SUMMARY.md", "RELEASE_CHECKLIST.md", "KNOWN_ISSUES.md",
    "WALLPAPER_QA_REPORT.md", "window_tracker.rs",
    "lab.html", "quick-lab.html", "README.md",
    "website/BRIEF.md", "website/QA_REPORT.md", "website/wireframe.html", "website/lab.html",
    "website/src/lab.ts", "website/src/lab.css", "website/README.md",
    "scripts/export_site_repo.py",
}
EXCLUDE_RE = (
    re.compile(r"^TASK_[^/]*_evidence/"),
    re.compile(r"^TASK_[^/]*\.md$"),
)

LEGACY_BASES = (
    "rainy-pixel-workspace", "christmas-pixel-town", "snowy-moon-cabin", "golden-sunset",
    "autumn-tuscany-farmhouse", "autumn-rainy-lantern-path", "autumn-misty-lake",
    "budapest-christmas-1", "budapest-christmas-2", "budapest-christmas-3",
    "budapest-christmas-4", "budapest-christmas-5", "budapest-christmas-6",
)


def excluded(rel: str) -> bool:
    if rel == "design/MACOS_PORT.md":
        return False
    if rel in EXCLUDE_FILES or rel.startswith(EXCLUDE_PREFIXES):
        return True
    if any(r.search(rel) for r in EXCLUDE_RE):
        return True
    name = rel.rsplit("/", 1)[-1]
    if rel.startswith("src/assets/wallpapers/") and any(name.startswith(b + ".") for b in LEGACY_BASES):
        return True
    return False


# Files rewritten in the public copy. The app's public build already swaps these two
# modules for the empty stubs (vite.config.ts); the public source simply is the stub.
LEGACY_TS = """/**
 * Legacy built-in wallpapers: none in the public repository.
 * (Development-only images whose provenance could not be confirmed were left out.)
 */
import type { Wallpaper } from './wallpapers';

const DEFS: Wallpaper[] = [];

export const legacyWallpapers: Wallpaper[] = DEFS;
"""

LOCAL_TS = """/**
 * Local-only wallpapers: images a developer keeps on their own machine in
 * src/assets/wallpapers/local/ (git-ignored). None are part of this repository, and
 * public builds (ATMOS_PUBLIC_BUILD=1) never include them.
 */
import type { Wallpaper } from './wallpapers';

export const LOCAL_WALLPAPER_DEFS: readonly Wallpaper[] = [];
export const localWallpapers: Wallpaper[] = [];
"""


def rewrite(rel: str, text: str) -> str:
    if rel == "src/components/SnowCanvas.tsx":
        text = re.sub(r"^ \* Behavioral reference only:.*\n", "", text, flags=re.M)
    return text


README = """# Skypaw

**Your desktop, in season.** Skypaw is a free app for Windows 11 and macOS (beta) that puts
live weather on your desktop: snow that settles on your windows and the taskbar (sweep it
with the cursor, roll snowballs), rain, autumn leaves, blossom petals, pollen, fireflies and
falling stars, over 46 hand-picked wallpapers in four seasons.

- **Website:** https://mariogoooo4-ctrl.github.io/skypaw/
- **Download:** [latest release](../../releases/latest): `Skypaw-Setup.exe` (Windows 11),
  `Skypaw-Mac.dmg` (macOS 11+, Apple silicon and Intel, beta)

![Skypaw quick controls](website/public/img/app/quick-seasons-800.webp)

## Build

Requirements: Node.js 24, Rust (stable), and on Windows the WebView2 runtime.

```sh
npm ci
npm test              # app unit tests
npm run tauri dev     # run the app
npm run web:dev       # the website, http://127.0.0.1:5190
```

Release builds: see [BUILD.md](BUILD.md) and [RELEASING.md](RELEASING.md).
Public builds (`ATMOS_PUBLIC_BUILD=1`) contain only wallpapers that may be distributed.

## Repository

- `src/`: the interface (React + TypeScript) and the effects engine
- `src-tauri/`: the desktop shell (Rust, Tauri 2), Windows and macOS layers
- `website/`: the website, published with GitHub Pages
- `.github/workflows/`: the website and the release builds

The app and website are © the Skypaw author. No licence is granted to reuse the code,
wallpapers or logo unless stated otherwise. Third-party libraries keep their own licences.
"""

RELEASING = """# Releasing Skypaw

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
"""


def adapt_release_workflow(text: str) -> str:
    """Publish on this repository with the workflow's own token (no PAT needed)."""
    text = text.replace("GH_TOKEN: ${{ secrets.SITE_RELEASE_TOKEN }}", "GH_TOKEN: ${{ github.token }}")
    text = text.replace("SITE_REPO: ${{ vars.SITE_REPO || 'mariogoooo4-ctrl/skypaw' }}", "SITE_REPO: ${{ github.repository }}")
    text = text.replace(
        '          if [ -z "$GH_TOKEN" ]; then echo "::error::secret SITE_RELEASE_TOKEN is not set (see RELEASING.md)"; exit 1; fi\n', "")
    # The publish job writes the release: give only that job write access.
    for cond in ("needs.meta.outputs.publish == 'true'",
                 "always() && needs.meta.outputs.publish == 'true' && needs.publish.result != 'failure'"):
        text = text.replace(
            f"    if: {cond}\n    runs-on: ubuntu-latest\n",
            f"    if: {cond}\n    runs-on: ubuntu-latest\n    permissions:\n      contents: write\n",
        )
    body = text.split("name: Release", 1)[1]
    if "SITE_RELEASE_TOKEN" in body or "vars.SITE_REPO" in body:
        raise SystemExit("release.yml: a publish step still uses the private repo's token or SITE_REPO")
    head = text.split("name: Release", 1)
    header = """# Skypaw release: builds the two downloads and attaches them to a Release of this repo.
#
#   Skypaw-Setup.exe   Windows NSIS setup (per-user, no admin), built by scripts/build-release.ps1
#   Skypaw-Mac.dmg     macOS disk image, one universal app (Apple silicon + Intel), ad-hoc signed
#   SHA256SUMS.txt     hashes of both
#
# With the repository secret TAURI_SIGNING_PRIVATE_KEY the builds are also signed for the in-app
# updater and the release gets Skypaw-Mac.app.tar.gz and latest.json (what installed apps read);
# without it the release is as above and apps find no update.
#
# Runs on a pushed tag v* (must match the app version, e.g. v1.0.0) or by hand
# (Actions > Release > Run workflow; without "publish" it is a dry run). See RELEASING.md.

"""
    return header + "name: Release" + head[1]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dest", default=str(ROOT.parent / "skypaw"))
    args = ap.parse_args()
    dest = Path(args.dest).resolve()
    if dest == ROOT or ROOT in dest.parents:
        raise SystemExit("destination must be outside this repository")
    if (dest / ".git").exists():
        # Check the release workflow can be adapted before anything is removed.
        adapt_release_workflow((ROOT / ".github/workflows/release.yml").read_text(encoding="utf-8"))
        # Refresh: replace the files, keep the destination's own history.
        for p in dest.iterdir():
            if p.name not in (".git", "node_modules"):
                shutil.rmtree(p) if p.is_dir() else p.unlink()
    dest.mkdir(parents=True, exist_ok=True)

    files = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True).stdout.decode("utf-8").split("\0")
    copied = skipped = 0
    for rel in filter(None, files):
        src = ROOT / rel
        if excluded(rel) or not src.is_file():
            skipped += 1
            continue
        out = dest / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        if src.suffix in (".ts", ".tsx", ".md", ".yml", ".json", ".rs", ".ps1", ".py", ".html", ".css", ".toml", ".txt", ".nsh"):
            text = src.read_text(encoding="utf-8")
            if rel == ".github/workflows/release.yml":
                text = adapt_release_workflow(text)
            out.write_text(rewrite(rel, text), encoding="utf-8", newline="")
        else:
            shutil.copy2(src, out)
        copied += 1
    (dest / "README.md").write_text(README, encoding="utf-8")
    (dest / "RELEASING.md").write_text(RELEASING, encoding="utf-8")
    print(f"copied {copied} files, left out {skipped}, into {dest}")


if __name__ == "__main__":
    main()
