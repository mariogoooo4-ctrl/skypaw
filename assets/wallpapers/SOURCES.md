# Wallpaper sources (TASK 047)

Imported wallpapers are **local-only** until their licences are confirmed:

- **Originals.** Byte-exact copies are kept in `assets/wallpapers/incoming/`, with the original file names, which carry the source. They are never modified. Embedded XMP and C2PA data is preserved.
- **App copies.** Display masters and thumbnails are in `src/assets/wallpapers/local/`.
- **Git.** Both folders are git-ignored.
- **Public builds.** A build with `ATMOS_PUBLIC_BUILD=1` swaps the list for an empty one (`src/data/localWallpapers.public.ts` via `vite.config.ts`), so none of these files is bundled. This was verified: the public build has 0 of the 18 files.
- **Rights.** No commercial redistribution right is claimed. No watermark was found, and none was removed.

| id | original file | original | display master | licence status | sha256 (original) |
|---|---|---|---|---|---|
| `island-lighthouse` | `lighthouse-on-the-island-at-night_5376x3072_likeapic.com.jpg` | 5376×3072 | 4200×2400 | Third-party (likeapic.com) — licence **unverified** | `86b250202e9f83ae…` |
| `neon-highway` | `city-highway-at-night-top-view_5120x2880_likeapic.com.jpg` | 5120×2880 | 4267×2400 | Third-party (likeapic.com) — licence **unverified** | `e016a4275b65011d…` |
| `rio-sunset` | `christ-redeemer-at-sunset-view_3840x2160_likeapic.com.jpg` | 3840×2160 | 3840×2160 | Third-party (likeapic.com) — licence **unverified** | `a4c6a4a61559503f…` |
| `christmas-aurora` | `snowy-christmas-village-under-aurora_8360x4705_likeapic.com.jpg` | 8360×4705 | 4264×2400 | Third-party (likeapic.com) — licence **unverified** | `30fba5eff0543a91…` |
| `snowy-street` | `a-cozy-snowcovered-street_8000x5474_likeapic.com.jpg` | 8000×5474 | 3840×2628 | Third-party (likeapic.com) — licence **unverified** | `b5ce3137498f12ac…` |
| `winter-village` | `c5aec4be-de77-4bf8-9bef-30cb222faccc.png` | 1672×941 | 1672×941 | AI-generated — OpenAI C2PA content credentials embedded; rights **not confirmed** | `97af6c0ec62f66e6…` |
| `spring-garden-cottage` | `8106a090-ebd8-4ebe-9721-c4b2feab8c4a.png` | 1672×941 | 1672×941 | AI-generated — OpenAI C2PA content credentials embedded; rights **not confirmed** | `c602678c57e95bbd…` |
| `summer-campfire` | `d3e61eff-85c4-4c68-9b6c-9c66fae8ca0e.png` | 1672×941 | 1672×941 | AI-generated — OpenAI C2PA content credentials embedded; rights **not confirmed** | `8f718803bf6bd69c…` |
| `autumn-rain-cottage` | `de5f194b-5fef-4a99-94bc-f1678c96eb09.png` | 1672×941 | 1672×941 | AI-generated — OpenAI C2PA content credentials embedded; rights **not confirmed** | `72132d3d90718949…` |

**Skipped:** *Moonlit Castle*. The only copy available was the image attached in chat, a 2000×1125 re-encode. No original file was found in the user's Downloads, so nothing was imported or fabricated.

Full data: `assets/wallpapers/import_manifest.json`. Re-run: `python tools/import_wallpapers.py`.

## Built-in wallpapers and the full manifest (2026-12-22)

The licence status of **every** wallpaper is recorded in [`WALLPAPER_LICENSES.md`](../../WALLPAPER_LICENSES.md) at the repo root. That covers the 18 committed built-ins as well as these 9 local imports. The data lives in `src/data/wallpaperLicences.ts`.

- **ORIGINAL (5):** five built-ins are original ATMOS artwork, rendered by `python tools/wallpaper_art/render.py`. These are Cherry Blossom Lake, Midnight Forest, Morning Mist, Pixel Night Town and Winter Lake.
- **UNKNOWN (13):** the other 13 built-ins have unknown provenance. They have no recorded source and no embedded metadata. They must be cleared before a commercial release.
- **QA:** `node tools/wallpaper_qa.ts --local src/assets/wallpapers/local` writes `WALLPAPER_QA_REPORT.md` with sizes, hashes, metadata evidence and 4K/framing checks.
