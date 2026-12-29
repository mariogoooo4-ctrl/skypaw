"""latest.json for the end-to-end update lab (lab/update/e2e-update.sh).

Built by the release's own code (scripts/updater_manifest.py: same platforms, same .sig reading),
then pointed at the lab's local HTTP server instead of the GitHub release:

  python3 -I lab/update/local_manifest.py --dir SRV --version 1.3.0 --base-url http://127.0.0.1:8765 --out SRV/latest.json
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import updater_manifest as um  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True)
    ap.add_argument("--version", required=True)
    ap.add_argument("--base-url", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    folder = Path(a.dir)
    # 1.3.0: one asset per platform; from d456c31: tuples (per-arch first, universal as fallback).
    assets = getattr(um, "ALL_ASSETS", None) or sorted({a for v in um.PLATFORM_ASSETS.values() for a in ((v,) if isinstance(v, str) else v)})
    sigs = {asset: sig for asset in assets if (sig := um.read_signature(folder, asset))}
    manifest = um.build_manifest(a.version, f"v{a.version}", "lab/local", sigs)
    if manifest is None:
        print("no signed updater archive in", folder)
        return 1
    for entry in manifest["platforms"].values():
        entry["url"] = a.base_url.rstrip("/") + "/" + entry["url"].rsplit("/", 1)[-1]
    Path(a.out).write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"latest.json {manifest['version']}: " + ", ".join(f"{k} -> {v['url']}" for k, v in manifest["platforms"].items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
