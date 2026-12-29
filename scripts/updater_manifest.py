"""Write latest.json, the static update manifest the app's updater reads (tauri-plugin-updater 2).

The app checks https://github.com/<repo>/releases/latest/download/latest.json
(src-tauri/tauri.conf.json > plugins.updater). The manifest names, for each platform, the
release asset to download and its minisign signature (the .sig the Tauri bundler writes next
to each updater artifact when TAURI_SIGNING_PRIVATE_KEY is set):

  windows-x86_64   Skypaw-Setup.exe              (the NSIS setup itself, run in passive mode)
  darwin-aarch64   Skypaw-Mac-arm64.app.tar.gz   (the Apple silicon half of the universal app)
  darwin-x86_64    Skypaw-Mac-x64.app.tar.gz     (the Intel half)

The two Mac archives are cut from the one universal app the website's disk image holds
(scripts/mac_updater_archives.sh), so each Mac downloads only its own half (about 100 MB
instead of 200: the wallpapers are embedded in every architecture slice of the binary). The
app picks the key by the architecture it runs as, so universal installs (1.1.0 to 1.3.0)
update to their own half; one running under Rosetta gets the Intel half, which runs the same
way. A release that only has the old universal Skypaw-Mac.app.tar.gz still works: it then
serves both keys, as before.

A platform is listed only when its file AND its .sig are in the folder. With no signed file at
all nothing is written (a release built without the key has no latest.json, and the app simply
finds no update). The Windows and Mac files are published by different jobs, so an existing
latest.json of the SAME version can be passed with --existing: platforms it has and this run
does not are kept. One of another version is ignored.

Usage (in the folder with the downloads, see scripts/publish-release.sh):
  python3 updater_manifest.py --version 1.0.3 --tag v1.0.3 --repo owner/name [--existing prev.json] [--out latest.json]
Prints the platforms written; never prints signatures or keys.
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

WINDOWS_ASSET = "Skypaw-Setup.exe"
MAC_ARM64_ASSET = "Skypaw-Mac-arm64.app.tar.gz"
MAC_X64_ASSET = "Skypaw-Mac-x64.app.tar.gz"
#: The universal archive of 1.2.0 to 1.3.0 releases: used for a Mac key only when that key's
#: own archive is not in the folder.
MAC_UNIVERSAL_ASSET = "Skypaw-Mac.app.tar.gz"
#: Platform key -> the assets that can serve it, best first.
PLATFORM_ASSETS: dict[str, tuple[str, ...]] = {
    "windows-x86_64": (WINDOWS_ASSET,),
    "darwin-aarch64": (MAC_ARM64_ASSET, MAC_UNIVERSAL_ASSET),
    "darwin-x86_64": (MAC_X64_ASSET, MAC_UNIVERSAL_ASSET),
}
ALL_ASSETS = sorted({a for assets in PLATFORM_ASSETS.values() for a in assets})


def asset_url(repo: str, tag: str, asset: str) -> str:
    # The tag's own URL, not /latest/: a download that starts just as a newer release goes
    # out still gets the file its signature belongs to.
    return f"https://github.com/{repo}/releases/download/{tag}/{asset}"


def read_signature(folder: Path, asset: str) -> str | None:
    """The .sig content when both the file and its .sig exist and the .sig is not empty."""
    f, sig = folder / asset, folder / (asset + ".sig")
    if not f.is_file() or not sig.is_file():
        return None
    text = sig.read_text(encoding="utf-8").strip()
    return text or None


def build_manifest(version: str, tag: str, repo: str, signatures: dict[str, str],
                   existing: dict | None = None, pub_date: str | None = None, notes: str | None = None) -> dict | None:
    """signatures: asset name -> .sig content. Returns None when no platform is signed."""
    platforms: dict[str, dict[str, str]] = {}
    if existing and isinstance(existing, dict) and str(existing.get("version", "")).lstrip("v") == version.lstrip("v"):
        old = existing.get("platforms")
        if isinstance(old, dict):
            for key, entry in old.items():
                if key in PLATFORM_ASSETS and isinstance(entry, dict) and entry.get("url") and entry.get("signature"):
                    platforms[key] = {"signature": str(entry["signature"]), "url": str(entry["url"])}
    for key, assets in PLATFORM_ASSETS.items():
        for asset in assets:
            sig = signatures.get(asset)
            if sig:
                platforms[key] = {"signature": sig, "url": asset_url(repo, tag, asset)}
                break
    if not platforms:
        return None
    return {
        "version": version.lstrip("v"),
        "notes": notes if notes is not None else f"Skypaw {version.lstrip('v')}",
        "pub_date": pub_date or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": dict(sorted(platforms.items())),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Write the updater's latest.json from the signed downloads in a folder.")
    ap.add_argument("--version", required=True)
    ap.add_argument("--tag", required=True)
    ap.add_argument("--repo", required=True, help="owner/name of the repo whose Release holds the files")
    ap.add_argument("--dir", default=".", help="folder with the downloads and their .sig files")
    ap.add_argument("--existing", help="latest.json already on the release (kept platforms, same version only)")
    ap.add_argument("--out", default="latest.json")
    a = ap.parse_args(argv)

    folder = Path(a.dir)
    signatures = {asset: sig for asset in ALL_ASSETS if (sig := read_signature(folder, asset))}
    existing = None
    if a.existing and Path(a.existing).is_file():
        try:
            existing = json.loads(Path(a.existing).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            print(f"ignoring unreadable {a.existing}")
    manifest = build_manifest(a.version, a.tag, a.repo, signatures, existing)
    out = Path(a.out)
    if manifest is None:
        if out.exists():
            out.unlink()
        print("no signed updater files (TAURI_SIGNING_PRIVATE_KEY not set?): latest.json not written")
        return 0
    out.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"latest.json {manifest['version']}: " + ", ".join(f"{k} -> {v['url'].rsplit('/', 1)[-1]}" for k, v in manifest["platforms"].items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
