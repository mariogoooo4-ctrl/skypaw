"""Tests for scripts/updater_manifest.py (run: python -m unittest discover -s scripts -p "test_*.py")."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import updater_manifest as um  # noqa: E402

REPO, TAG, VER = "owner/skypaw", "v1.0.3", "1.0.3"
WIN_URL = "https://github.com/owner/skypaw/releases/download/v1.0.3/Skypaw-Setup.exe"
MAC_URL = "https://github.com/owner/skypaw/releases/download/v1.0.3/Skypaw-Mac.app.tar.gz"
ARM_URL = "https://github.com/owner/skypaw/releases/download/v1.0.3/Skypaw-Mac-arm64.app.tar.gz"
X64_URL = "https://github.com/owner/skypaw/releases/download/v1.0.3/Skypaw-Mac-x64.app.tar.gz"


def write(folder: Path, name: str, text: str = "x") -> None:
    (folder / name).write_text(text, encoding="utf-8")


class BuildManifest(unittest.TestCase):
    def test_all_platforms_with_both_signatures(self):
        m = um.build_manifest(VER, TAG, REPO, {"Skypaw-Setup.exe": "WSIG", "Skypaw-Mac.app.tar.gz": "MSIG"}, pub_date="2026-12-27T00:00:00Z")
        self.assertEqual(m["version"], "1.0.3")
        self.assertEqual(m["pub_date"], "2026-12-27T00:00:00Z")
        self.assertEqual(m["notes"], "Skypaw 1.0.3")
        self.assertEqual(m["platforms"], {
            "darwin-aarch64": {"signature": "MSIG", "url": MAC_URL},
            "darwin-x86_64": {"signature": "MSIG", "url": MAC_URL},
            "windows-x86_64": {"signature": "WSIG", "url": WIN_URL},
        })

    def test_each_mac_gets_its_own_half(self):
        m = um.build_manifest(VER, TAG, REPO, {"Skypaw-Setup.exe": "WSIG", "Skypaw-Mac-arm64.app.tar.gz": "ASIG", "Skypaw-Mac-x64.app.tar.gz": "XSIG"})
        self.assertEqual(m["platforms"], {
            "darwin-aarch64": {"signature": "ASIG", "url": ARM_URL},
            "darwin-x86_64": {"signature": "XSIG", "url": X64_URL},
            "windows-x86_64": {"signature": "WSIG", "url": WIN_URL},
        })

    def test_per_architecture_archive_wins_over_universal(self):
        sigs = {"Skypaw-Mac.app.tar.gz": "USIG", "Skypaw-Mac-arm64.app.tar.gz": "ASIG"}
        m = um.build_manifest(VER, TAG, REPO, sigs)
        self.assertEqual(m["platforms"]["darwin-aarch64"], {"signature": "ASIG", "url": ARM_URL})
        # no Intel half in the folder: the universal archive still serves Intel Macs
        self.assertEqual(m["platforms"]["darwin-x86_64"], {"signature": "USIG", "url": MAC_URL})

    def test_per_architecture_replaces_universal_entries_of_same_version(self):
        old = um.build_manifest(VER, TAG, REPO, {"Skypaw-Setup.exe": "WSIG", "Skypaw-Mac.app.tar.gz": "USIG"})
        new = um.build_manifest(VER, TAG, REPO, {"Skypaw-Mac-arm64.app.tar.gz": "ASIG", "Skypaw-Mac-x64.app.tar.gz": "XSIG"}, existing=old)
        self.assertEqual(new["platforms"]["darwin-aarch64"]["url"], ARM_URL)
        self.assertEqual(new["platforms"]["darwin-x86_64"]["url"], X64_URL)
        self.assertEqual(new["platforms"]["windows-x86_64"]["signature"], "WSIG")

    def test_no_signatures_means_no_manifest(self):
        self.assertIsNone(um.build_manifest(VER, TAG, REPO, {}))
        self.assertIsNone(um.build_manifest(VER, TAG, REPO, {"Skypaw-Setup.exe": ""}))

    def test_windows_only_then_mac_merges_same_version(self):
        first = um.build_manifest(VER, TAG, REPO, {"Skypaw-Setup.exe": "WSIG"})
        self.assertEqual(sorted(first["platforms"]), ["windows-x86_64"])
        both = um.build_manifest(VER, TAG, REPO, {"Skypaw-Mac.app.tar.gz": "MSIG"}, existing=first)
        self.assertEqual(sorted(both["platforms"]), ["darwin-aarch64", "darwin-x86_64", "windows-x86_64"])
        self.assertEqual(both["platforms"]["windows-x86_64"]["signature"], "WSIG")

    def test_new_signature_replaces_existing_entry(self):
        old = um.build_manifest(VER, TAG, REPO, {"Skypaw-Setup.exe": "OLD", "Skypaw-Mac.app.tar.gz": "MSIG"})
        new = um.build_manifest(VER, TAG, REPO, {"Skypaw-Setup.exe": "NEW"}, existing=old)
        self.assertEqual(new["platforms"]["windows-x86_64"]["signature"], "NEW")
        self.assertEqual(new["platforms"]["darwin-aarch64"]["signature"], "MSIG")

    def test_existing_of_another_version_or_garbage_is_ignored(self):
        old = um.build_manifest("1.0.2", "v1.0.2", REPO, {"Skypaw-Mac.app.tar.gz": "MSIG"})
        m = um.build_manifest(VER, TAG, REPO, {"Skypaw-Setup.exe": "WSIG"}, existing=old)
        self.assertEqual(sorted(m["platforms"]), ["windows-x86_64"])
        for junk in (None, [], {"version": VER, "platforms": []}, {"version": VER, "platforms": {"darwin-aarch64": {"url": ""}, "linux-x86_64": {"url": "u", "signature": "s"}}}):
            m = um.build_manifest(VER, TAG, REPO, {"Skypaw-Setup.exe": "WSIG"}, existing=junk)
            self.assertEqual(sorted(m["platforms"]), ["windows-x86_64"])
        self.assertIsNone(um.build_manifest(VER, TAG, REPO, {}, existing={"version": "1.0.2", "platforms": {"windows-x86_64": {"url": "u", "signature": "s"}}}))

    def test_v_prefix(self):
        m = um.build_manifest("v1.0.3", TAG, REPO, {"Skypaw-Setup.exe": "W"}, existing={"version": "1.0.3", "platforms": {"darwin-aarch64": {"url": "u", "signature": "s"}}})
        self.assertEqual(m["version"], "1.0.3")
        self.assertIn("darwin-aarch64", m["platforms"])


class Cli(unittest.TestCase):
    def test_folder_with_signed_files(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            write(p, "Skypaw-Setup.exe"); write(p, "Skypaw-Setup.exe.sig", "WSIG\n")
            write(p, "Skypaw-Mac.app.tar.gz"); write(p, "Skypaw-Mac.app.tar.gz.sig", "  MSIG \n")
            write(p, "Skypaw-Mac.dmg")
            out = p / "latest.json"
            self.assertEqual(um.main(["--version", VER, "--tag", TAG, "--repo", REPO, "--dir", d, "--out", str(out)]), 0)
            m = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(m["platforms"]["windows-x86_64"], {"signature": "WSIG", "url": WIN_URL})
            self.assertEqual(m["platforms"]["darwin-x86_64"], {"signature": "MSIG", "url": MAC_URL})

    def test_folder_with_per_architecture_archives(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            write(p, "Skypaw-Mac-arm64.app.tar.gz"); write(p, "Skypaw-Mac-arm64.app.tar.gz.sig", "ASIG\n")
            write(p, "Skypaw-Mac-x64.app.tar.gz"); write(p, "Skypaw-Mac-x64.app.tar.gz.sig", "XSIG\n")
            write(p, "Skypaw-Mac.dmg")
            out = p / "latest.json"
            self.assertEqual(um.main(["--version", VER, "--tag", TAG, "--repo", REPO, "--dir", d, "--out", str(out)]), 0)
            m = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(m["platforms"], {
                "darwin-aarch64": {"signature": "ASIG", "url": ARM_URL},
                "darwin-x86_64": {"signature": "XSIG", "url": X64_URL},
            })

    def test_sig_without_its_file_and_unsigned_build(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            write(p, "Skypaw-Setup.exe")                       # no .sig: built without the key
            write(p, "Skypaw-Mac.app.tar.gz.sig", "MSIG")      # .sig without its file
            out = p / "latest.json"
            write(p, "latest.json", "stale")
            self.assertEqual(um.main(["--version", VER, "--tag", TAG, "--repo", REPO, "--dir", d, "--out", str(out)]), 0)
            self.assertFalse(out.exists())

    def test_existing_file_is_merged_and_bad_file_ignored(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            write(p, "Skypaw-Mac.app.tar.gz"); write(p, "Skypaw-Mac.app.tar.gz.sig", "MSIG")
            prev = p / "prev.json"
            prev.write_text(json.dumps(um.build_manifest(VER, TAG, REPO, {"Skypaw-Setup.exe": "WSIG"})), encoding="utf-8")
            out = p / "latest.json"
            um.main(["--version", VER, "--tag", TAG, "--repo", REPO, "--dir", d, "--existing", str(prev), "--out", str(out)])
            self.assertEqual(sorted(json.loads(out.read_text(encoding="utf-8"))["platforms"]), ["darwin-aarch64", "darwin-x86_64", "windows-x86_64"])
            prev.write_text("{not json", encoding="utf-8")
            um.main(["--version", VER, "--tag", TAG, "--repo", REPO, "--dir", d, "--existing", str(prev), "--out", str(out)])
            self.assertEqual(sorted(json.loads(out.read_text(encoding="utf-8"))["platforms"]), ["darwin-aarch64", "darwin-x86_64"])


if __name__ == "__main__":
    unittest.main()
