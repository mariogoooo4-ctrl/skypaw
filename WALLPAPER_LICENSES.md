# ATMOS wallpaper licence manifest

Last updated 2026-12-22. This file lists every wallpaper asset: its source, licence status, the evidence behind that status, whether it may go into a public (commercial) build, and the first 16 hex digits of its sha256.

The status of each built-in is also stored as data in `src/data/wallpaperLicences.ts` (`BUILT_IN_LICENCES`). `src/data/wallpaperContent.test.ts` checks that both agree and that every file exists. To re-measure sizes and hashes, and to rescan embedded metadata, run `node tools/wallpaper_qa.ts --local <dir with the local-only files>`. The output goes to `WALLPAPER_QA_REPORT.md`.

## Status values

| Status | Meaning | Distributable |
|---|---|---|
| **VERIFIED** | A licence that permits commercial redistribution inside a paid app is documented (licence text + source page recorded). | yes |
| **ORIGINAL** | Created for ATMOS by code committed in this repository. The project owns it outright. | yes |
| **OWNER-SUPPLIED** | Supplied by the ATMOS owner as the commercial-use library, with the owner's statement that commercial use is cleared. ATMOS records the files byte-exact with their own provenance, but has not seen the underlying licence or terms itself. | yes, on the owner's statement |
| **UNKNOWN** | Provenance was never recorded, and the file carries no metadata. | **no**, until the owner documents the source and rights |
| **UNVERIFIED-THIRD-PARTY** | Downloaded from a third-party site. Licence not confirmed. | **no** |
| **AI-GENERATED-UNCONFIRMED** | Carries AI-generator provenance (C2PA). Rights and terms not confirmed. | **no** |

No asset is VERIFIED today. No licence has been inferred or invented.

## Summary (2026-12-22, RC2 content update)

- **68 wallpapers:** 59 built-in (41 owner-supplied, 5 original, 13 legacy) and 9 local-only.
- **By status:**
  - OWNER-SUPPLIED: 41
  - ORIGINAL: 5
  - UNKNOWN: 13 (now **legacy, development builds only**)
  - UNVERIFIED-THIRD-PARTY: 5 (local-only)
  - AI-GENERATED-UNCONFIRMED: 4 (local-only)
  - VERIFIED: 0
- **Distributable in a public build: 46** (41 owner-supplied plus 5 original).
- **A public build (`ATMOS_PUBLIC_BUILD=1`) ships only these.** The 13 UNKNOWN wallpapers moved to `src/data/legacyWallpapers.ts`, which public builds swap for an empty stub, exactly like the local-only imports. Their files are kept in the repository (not deleted), and development builds still show them, so existing favourites and collections keep working.
- **Public build by scene season:** winter 12, spring 10, summer 13, autumn 10, any 1. The former autumn gap is closed.
- **What "owner-supplied" rests on:** the owner's statement in the project chat (2026-12-22) that this set replaces the wallpapers that are not cleared for commercial use. Five files carry Magnific C2PA credentials (`digitalSourceType` trainedAlgorithmicMedia, i.e. made with the Magnific/Freepik AI generator). The other 36 carry no embedded provenance. **Before launch, the owner should keep the generator plan/terms that grant commercial rights with the release records.** ATMOS has not reviewed those terms.

## Owner-supplied library (2026-12-22)

Supplied in `Wallpapers.zip` and imported by `tools/owner_wallpapers/import_owner.py`.
- **Storage:** each file is stored **byte-exact** in `src/assets/wallpapers/owner/`. The extension follows the real format: five supplied `.jpg` files are WebP.
- **Previews:** 960 px and 1920 px previews are in `src/assets/wallpapers/previews/`.
- **Record:** `tools/owner_wallpapers/import_manifest.json` holds the full sha256 values. `wallpaperContent.test.ts` re-hashes every file.

| id | Title | Supplied file | Format and size | Season | Embedded provenance | Distributable | sha256 (prefix) |
|---|---|---|---|---|---|---|---|
| `blossom-blues` | Blossom Blues | `01 - Blossom Blues.jpg` | JPEG 2816×1584 | spring | none in file | yes | `56fd1f6c2ffc33a8…` |
| `april-in-the-arcades` | April in the Arcades | `02 - April in the Arcades.jpg` | JPEG 2816×1584 | spring | none in file | yes | `e74151bdd4548269…` |
| `glasshouse-rag` | Glasshouse Rag | `03 - Glasshouse Rag.jpg` | JPEG 2816×1584 | spring | none in file | yes | `7452db13e882d711…` |
| `under-the-tracks` | Under the Tracks | `04 - Under the Tracks.jpg` | JPEG 2816×1584 | spring | none in file | yes | `729d99a85ffd824f…` |
| `the-river-wakes` | The River Wakes | `05 - The River Wakes.jpg` | JPEG 2816×1584 | spring | none in file | yes | `84dcf1776101f638…` |
| `apricot-valley` | Apricot Valley | `06 - Apricot Valley.jpg` | JPEG 2816×1584 | spring | none in file | yes | `fc8f63eda9847d9b…` |
| `the-lighthouse-path` | The Lighthouse Path | `08 - The Lighthouse Path.jpg` | JPEG 2816×1584 | spring | none in file | yes | `bfa6f51c2d0c0be6…` |
| `promenade-at-eight` | Promenade at Eight | `11 - Promenade at Eight.jpg` | JPEG 2816×1584 | summer | none in file | yes | `d82df7d679def5f4…` |
| `pier-music` | Pier Music | `12 - Pier Music.jpg` | JPEG 2816×1584 | summer | none in file | yes | `c0ace2d4a0a8be34…` |
| `the-heatwave` | The Heatwave | `13 - The Heatwave.jpg` | JPEG 2816×1584 | summer | none in file | yes | `ba366a9d28eaa190…` |
| `brass-bandstand` | Brass Bandstand | `14 - Brass Bandstand.jpg` | JPEG 2816×1584 | summer | none in file | yes | `daa9e6fe6b45596b…` |
| `drift` | Drift | `15 - Drift.jpg` | JPEG 2816×1584 | summer | none in file | yes | `7b8d0af5b8e71c5d…` |
| `harbour-swing` | Harbour Swing | `15 - Harbour Swing.jpg` | JPEG 2816×1584 | summer | none in file | yes | `8a66c7771248f252…` |
| `lemon-coast` | Lemon Coast | `16 - Lemon Coast.jpg` | JPEG 2816×1584 | summer | none in file | yes | `8a1d090f06a9312e…` |
| `the-lavender-train` | The Lavender Train | `17 - The Lavender Train.jpg` | JPEG 2816×1584 | summer | none in file | yes | `7580cce43cbc63f9…` |
| `sail-to-the-sun` | Sail to the Sun | `18 - Sail to the Sun.jpg` | JPEG 2816×1584 | summer | none in file | yes | `e665705b1f92f870…` |
| `in-the-sunflowers` | In the Sunflowers | `19 - In the Sunflowers.jpg` | JPEG 2816×1584 | summer | none in file | yes | `a798878041b0b695…` |
| `august-fireflies` | August Fireflies | `20 - August Fireflies.jpg` | JPEG 2816×1584 | summer | none in file | yes | `9905925621b3f0cb…` |
| `copper-steps` | Copper Steps | `21 - Copper Steps.jpg` | JPEG 2816×1584 | autumn | none in file | yes | `31b6588070642e2f…` |
| `autumn-interlude` | Autumn Interlude | `22 - Autumn Interlude.jpg` | JPEG 2816×1584 | autumn | none in file | yes | `e81aee0cc2baf65e…` |
| `steam-at-six` | Steam at Six | `23 - Steam at Six.jpg` | JPEG 2816×1584 | autumn | none in file | yes | `6118b3174887a396…` |
| `chestnut-corner` | Chestnut Corner | `24 - Chestnut Corner.jpg` | JPEG 2816×1584 | autumn | none in file | yes | `49ab9758d0cc20cc…` |
| `the-last-balcony` | The Last Balcony | `25 - The Last Balcony.jpg` | JPEG 2816×1584 | autumn | none in file | yes | `5a4ae63819ddbc45…` |
| `october-viaduct` | October Viaduct | `26 - October Viaduct.jpg` | JPEG 2816×1584 | autumn | none in file | yes | `32227a3921285e54…` |
| `cider-hills` | Cider Hills | `27 - Cider Hills.jpg` | JPEG 2816×1584 | autumn | none in file | yes | `a74cd581cf9ac1fd…` |
| `november-inlet` | November Inlet | `28 - November Inlet.jpg` | JPEG 2816×1584 | autumn | none in file | yes | `b9a310d9e89942ee…` |
| `snow-on-seventh` | Snow on Seventh | `31 - Snow on Seventh.jpg` | JPEG 2816×1584 | winter | none in file | yes | `8898babb57ab211f…` |
| `moonlight-express` | Moonlight Express | `32 - Moonlight Express.jpg` | JPEG 2816×1584 | winter | none in file | yes | `67a33dfa67943f68…` |
| `midnight-at-the-ritz` | Midnight at the Ritz | `33 - Midnight at the Ritz.jpg` | JPEG 2816×1584 | winter | none in file | yes | `fa791299bcb7ae72…` |
| `winter-overture` | Winter Overture | `34 - Winter Overture.jpg` | JPEG 2816×1584 | winter | none in file | yes | `112ee6ea2cd41fd3…` |
| `after-the-encore` | After the Encore | `35 - After the Encore.jpg` | JPEG 2816×1584 | winter | none in file | yes | `e253340e59a1410c…` |
| `road-to-the-pass` | Road to the Pass | `36 - Road to the Pass.jpg` | JPEG 2816×1584 | winter | none in file | yes | `b51122ab5b618bed…` |
| `blue-hour-bells` | Blue Hour Bells | `37 - Blue Hour Bells.jpg` | JPEG 2816×1584 | winter | none in file | yes | `4d57c9c0abf219ea…` |
| `the-red-line` | The Red Line | `38 - The Red Line.jpg` | JPEG 2816×1584 | winter | none in file | yes | `24e4cf3b84c02c47…` |
| `last-light-on-the-fjord` | Last Light on the Fjord | `39 - Last Light on the Fjord.jpg` | JPEG 2816×1584 | winter | none in file | yes | `3ca32a078733d1e6…` |
| `aurora-over-the-inlet` | Aurora Over the Inlet | `40 - Aurora Over the Inlet.jpg` | JPEG 2816×1584 | winter | none in file | yes | `e768068c7f54f959…` |
| `seagull-shore` | Seagull Shore | `magnific_a-cheeky-seagull-swoops-low_1lfclKfr4r.jpg` | WEBP 2816×1584 | summer | Magnific C2PA credentials (AI-generated) | yes | `2fd7723e62e8df18…` |
| `red-canoe-river` | Red Canoe River | `magnific_a-single-minuscule-red-canoe_0eirqd2TfW.jpg` | WEBP 2816×1584 | autumn | Magnific C2PA credentials (AI-generated) | yes | `05d4a118e61ef961…` |
| `golden-maze` | Golden Maze | `magnific_no-central-hero_O6rIeMVynm.jpg` | WEBP 2816×1584 | autumn | Magnific C2PA credentials (AI-generated) | yes | `01b6424c9e3fee54…` |
| `alpine-cable-cars` | Alpine Cable Cars | `magnific_panoramic-169-illustrated-wallpaper_9Zsv8r8NYZ.jpg` | WEBP 2816×1584 | winter | Magnific C2PA credentials (AI-generated) | yes | `35fae4afe9a0cb79…` |
| `cliffside-falls` | Cliffside Falls | `magnific_panoramic-169-illustrated-wallpaper_xSET2aEjfW.jpg` | WEBP 2816×1584 | spring | Magnific C2PA credentials (AI-generated) | yes | `fc370dfc286625f4…` |

## Built-in wallpapers (committed in `src/assets/wallpapers/`)

| id | file | native px | source | licence status | evidence | distributable | sha256 (16) |
|---|---|---|---|---|---|---|---|
| `rainy-workspace` | `rainy-pixel-workspace.png` | 2048×1152 | not recorded | UNKNOWN | First committed in `501ed9b` (2026-11-17, TASK 040 checkpoint) with no provenance. The PNG holds only IHDR/IDAT/IEND (no tEXt/iTXt/eXIf/caBX). | no | `89e496e7586caf1e` |
| `christmas-shop` | `christmas-pixel-town.png` | 2048×1152 | not recorded | UNKNOWN | as above | no | `7210604114a050be` |
| `snowy-cabin` | `snowy-moon-cabin.jpg` | 2048×857 | not recorded | UNKNOWN | `501ed9b`. JPEG has JFIF + sRGB ICC only (no EXIF/XMP/C2PA). | no | `da349e6edc25db6c` |
| `golden-sunset` | `golden-sunset.jpg` | 2048×1280 | not recorded | UNKNOWN | as above | no | `38911876b9c1bceb` |
| `cherry-blossom-lake` | `cherry-blossom-lake.png` | 3840×2400 | ATMOS original: `tools/wallpaper_art/scenes_pixel.py` → `cherry_blossom_lake()` | **ORIGINAL** | Created 2026-12-22 by code in `tools/wallpaper_art/` (numpy + Pillow only, seeded). No external image data. Replaces the never-committed `cherry-blossom-moonlit-lake.png` reference (the entry was a gradient). | **yes** | `4b503a50a1f66c8e` |
| `midnight-forest` | `midnight-forest.jpg` | 3840×2400 | ATMOS original: `tools/wallpaper_art/scenes_landscape.py` → `midnight_forest()` | **ORIGINAL** | as above (was a gradient placeholder) | **yes** | `a0c4e58494d4909d` |
| `morning-mist` | `morning-mist.jpg` | 3840×2400 | ATMOS original: `scenes_landscape.py` → `morning_mist()` | **ORIGINAL** | as above (was a gradient placeholder) | **yes** | `63b95325f4c26281` |
| `pixel-night-town` | `pixel-night-town.png` | 3840×2400 | ATMOS original: `scenes_pixel.py` → `pixel_night_town()` | **ORIGINAL** | as above (was a gradient placeholder) | **yes** | `6e338492a03349b7` |
| `winter-lake` | `winter-lake.jpg` | 3840×2400 | ATMOS original: `scenes_landscape.py` → `winter_lake()` | **ORIGINAL** | as above (was a gradient placeholder) | **yes** | `2741e438dc1faff0` |
| `autumn-tuscany-farmhouse` | `autumn-tuscany-farmhouse.png` | 1672×941 | not recorded | UNKNOWN | `501ed9b`. Metadata stripped (IHDR/IDAT/IEND only). 1672×941 is the exact output size of the four local OpenAI-C2PA images below. That **suggests, but does not prove,** the same AI generator. | no | `f7cd0f469f7c3c7e` |
| `autumn-rainy-lantern-path` | `autumn-rainy-lantern-path.png` | 1672×941 | not recorded | UNKNOWN | as above | no | `1a974c4848670c58` |
| `autumn-misty-lake` | `autumn-misty-lake.png` | 1672×941 | not recorded | UNKNOWN | as above | no | `95511398d00bc717` |
| `budapest-christmas-1` | `budapest-christmas-1.png` | 1672×941 | not recorded | UNKNOWN | as above. Also depicts real landmarks (Great Market Hall). Images of buildings in public places are generally fine in Hungary, but this needs checking once the source is known. | no | `c4c633b15dc76f89` |
| `budapest-christmas-2` | `budapest-christmas-2.png` | 1672×941 | not recorded | UNKNOWN | as above | no | `44d6da002f0a2a8f` |
| `budapest-christmas-3` | `budapest-christmas-3.png` | 1672×941 | not recorded | UNKNOWN | as above | no | `bbe801c88a2d9f12` |
| `budapest-christmas-4` | `budapest-christmas-4.png` | 1672×941 | not recorded | UNKNOWN | as above | no | `618a177149611df9` |
| `budapest-christmas-5` | `budapest-christmas-5.png` | 1672×941 | not recorded | UNKNOWN | as above | no | `cbaec018ee7700e4` |
| `budapest-christmas-6` | `budapest-christmas-6.png` | 1672×941 | not recorded | UNKNOWN | as above | no | `c6371bc9a7998321` |

The preview files `src/assets/wallpapers/previews/<name>.thumb.jpg` (960 px) and `<name>.preview.jpg` (1920 px) are downscales of these masters and carry the same status.

### How the ORIGINAL wallpapers are made

- **Command:** `python tools/wallpaper_art/render.py` renders all five, or pass a scene id to render one. It writes the 3840×2400 master and the preview and thumb files, using the same settings as `tools/make_previews.py`.
- **Code:** `artlib.py` holds the gradients, value noise, ridges, masks, blur, stars, grain and dither. The scenes are in `scenes_landscape.py` (Morning Mist, Midnight Forest, Winter Lake) and `scenes_pixel.py` (Pixel Night Town, Cherry Blossom Lake). The pixel scenes are drawn on a 480×300 canvas, ordered-dithered, then scaled ×8 with nearest-neighbour sampling.
- **Inputs:** only numpy and Pillow, both already used by the repo's tools. No external images, fonts, brushes, textures, or AI output are used. No text or logos appear in the pictures. The neon signs in Pixel Night Town are plain shapes (heart, cup, crescent).
- **Reproducibility:** every scene uses a fixed seed, so a re-run reproduces the picture.
- **Ownership:** the images are works of the ATMOS project. Licence them under whatever terms the product uses.

## Local-only wallpapers (git-ignored, never in a public build)

Files live in `src/assets/wallpapers/local/`, with byte-exact originals in `assets/wallpapers/incoming/`; see `assets/wallpapers/SOURCES.md`. A build with `ATMOS_PUBLIC_BUILD=1` replaces their list with an empty one. The hashes below are of the display copies in `local/`; SOURCES.md records the originals' hashes.

| id | display file | native px | source | licence status | evidence found in the file | distributable | sha256 (16) |
|---|---|---|---|---|---|---|---|
| `island-lighthouse` | `local/island-lighthouse.jpg` | 4200×2400 | likeapic.com (original name `lighthouse-on-the-island-at-night_5376x3072_likeapic.com.jpg`) | UNVERIFIED-THIRD-PARTY | file name only. The display copy has JFIF only. | no | `440ab04097f12d84` |
| `neon-highway` | `local/neon-highway.jpg` | 4267×2400 | likeapic.com (`city-highway-at-night-top-view_5120x2880_likeapic.com.jpg`) | UNVERIFIED-THIRD-PARTY | EXIF + XMP present (Adobe/Photoshop tool strings). No rights statement found. | no | `a1ca8ef2d6979e98` |
| `rio-sunset` | `local/rio-sunset.jpg` | 3840×2160 | likeapic.com (`christ-redeemer-at-sunset-view_3840x2160_likeapic.com.jpg`) | UNVERIFIED-THIRD-PARTY | no metadata. The statue in the picture may also raise image-rights questions. | no | `a4c6a4a61559503f` |
| `christmas-aurora` | `local/christmas-aurora.jpg` | 4264×2400 | likeapic.com (`snowy-christmas-village-under-aurora_8360x4705_likeapic.com.jpg`) | UNVERIFIED-THIRD-PARTY | EXIF only | no | `4abd2ba7298e7004` |
| `snowy-street` | `local/snowy-street.jpg` | 3840×2628 | likeapic.com (`a-cozy-snowcovered-street_8000x5474_likeapic.com.jpg`) | UNVERIFIED-THIRD-PARTY | JFIF only | no | `0161336d565330a3` |
| `winter-village` | `local/winter-village.png` | 1672×941 | AI-generated (`c5aec4be-de77-4bf8-9bef-30cb222faccc.png`) | AI-GENERATED-UNCONFIRMED | `caBX` C2PA manifest naming OpenAI | no | `97af6c0ec62f66e6` |
| `spring-garden-cottage` | `local/spring-garden-cottage.png` | 1672×941 | AI-generated (`8106a090-…png`) | AI-GENERATED-UNCONFIRMED | `caBX` C2PA manifest naming OpenAI | no | `c602678c57e95bbd` |
| `summer-campfire` | `local/summer-campfire.png` | 1672×941 | AI-generated (`d3e61eff-…png`) | AI-GENERATED-UNCONFIRMED | `caBX` C2PA manifest naming OpenAI | no | `8f718803bf6bd69c` |
| `autumn-rain-cottage` | `local/autumn-rain-cottage.png` | 1672×941 | AI-generated (`de5f194b-…png`) | AI-GENERATED-UNCONFIRMED | `caBX` C2PA manifest naming OpenAI | no | `72132d3d90718949` |

## What the owner must do before a commercial launch

1. **Clear the 13 UNKNOWN built-ins.** For each one, record where it came from: the generator account or tool, or the site with its licence page. If it was AI-generated, record the generator's terms and confirm they permit commercial redistribution. If a file cannot be cleared, exclude it from the public build. That needs a filter on `BUILT_IN_LICENCES[id].distributable` in the library, or an alias in `vite.config.ts`. It is not implemented here, because those files belong to other owners.
2. **Do not ship the 9 local-only wallpapers** until each one has a VERIFIED licence. Today they are excluded automatically.
3. **Commission or approve replacements for the gaps:** autumn has 0 distributable wallpapers, and winter and summer have 1 each. The candidates below are a starting point.

## Candidates awaiting owner approval

**Nothing below has been downloaded or added.** Each entry needs the owner's approval, plus a visual review at full size, before it is imported with `tools/import_wallpapers.py`-style provenance.

### Licence screening of common sources (read 2026-12-22)

| Source | Licence page | Verdict for a paid wallpaper app |
|---|---|---|
| Unsplash | https://unsplash.com/license | **Not suitable.** It excludes "compiling images from Unsplash to replicate a similar or competing service", and images "cannot be sold without significant modification". A wallpaper library is exactly that kind of compilation. |
| Pexels | https://www.pexels.com/license/ | **Not suitable.** The licence says: "Don't redistribute or sell the photos and videos on other stock photo or wallpaper platforms." |
| Pixabay | https://pixabay.com/service/license-summary/ | **Not suitable as-is.** "You cannot sell or distribute Content … on a Standalone basis". A wallpaper shipped unaltered is standalone content. |
| Wikimedia Commons, files tagged **CC0 1.0** | https://creativecommons.org/publicdomain/zero/1.0/ | **Suitable** when the file page shows CC0 from the author. CC0 waives copyright, including commercial redistribution. Still check the file page for trademarks, identifiable people and the photographer's claim to the work. Attribution is optional but recommended. |
| Museum open-access works (public-domain paintings and prints, e.g. The Met Open Access, CC0) | — | **Suitable in principle** (CC0 for public-domain works). Not checked today: the Art Institute of Chicago pages refused automated reading (HTTP 403). |

### Specific candidates (Wikimedia Commons, CC0, checked through the Commons API on 2026-12-22)

| Could replace / fill | File page | Author | Licence | Resolution | Notes |
|---|---|---|---|---|---|
| a second distributable winter wallpaper (alongside `winter-lake`) | https://commons.wikimedia.org/wiki/File:Lake_in_the_winter.jpg | Iurie Nistor | CC0 1.0 (http://creativecommons.org/publicdomain/zero/1.0/deed.en) | 6016×4012 | 3:2 photo, above 4K. Not visually reviewed. |
| winter (alternative) | https://commons.wikimedia.org/wiki/File:Lake_in_the_winter_04.jpg | Iurie Nistor | CC0 1.0 | 6016×4012 | same series |
| winter (alternative) | https://commons.wikimedia.org/wiki/File:Lake_in_the_winter_05.jpg | Iurie Nistor | CC0 1.0 | 6016×4012 | same series |
| winter (alternative) | https://commons.wikimedia.org/wiki/File:Lake_in_the_winter_06.jpg | Iurie Nistor | CC0 1.0 | 6016×4012 | same series |
| winter (alternative) | https://commons.wikimedia.org/wiki/File:Birds_on_a_lake_in_the_winter.jpg | Iurie Nistor | CC0 1.0 | 6016×4012 | has birds. Check the composition. |
| winter (alternative) | https://commons.wikimedia.org/wiki/File:Overlooking_the_Lake_by_Okanagan_Centre_on_a_Late_Winter_Morning.png | Extemporalist | CC0 1.0 | 4096×3072 | 4:3. Covers 3840×2160 and 3840×2400 without upscaling. |
| **autumn** (0 distributable today) | https://commons.wikimedia.org/wiki/File:Atutumn_trees_in_Dumitru_Rascanu_Park.jpg | Iurie Nistor | CC0 1.0 | 5467×3643 | park trees in autumn colour (the file name has the typo "Atutumn") |
| autumn | https://commons.wikimedia.org/wiki/File:Autumn_path,_Dumitru_Rascanu_park.jpg | Iurie Nistor | CC0 1.0 | 5615×3743 | path through autumn trees |
| autumn | https://commons.wikimedia.org/wiki/File:Autumn_field_in_Onitcani_01.jpg | Iurie Nistor | CC0 1.0 | 5992×3372 | ≈16:9 open landscape |
| autumn | https://commons.wikimedia.org/wiki/File:Autumn_leaves,_Valea_Morilor_park.jpg | Iurie Nistor | CC0 1.0 | 6000×4000 | close-up of leaves. Check that it works as a desktop background. |
| autumn | https://commons.wikimedia.org/wiki/File:Leaves_from_Dumitru_Rascanu_park.jpg | Iurie Nistor | CC0 1.0 | 5997×3376 | ≈16:9 |
| spring | https://commons.wikimedia.org/wiki/File:Spring_Leaves_11.jpg | iurie.ph (Iurie Nistor's account name on the file page) | CC0 1.0 | 6016×4012 | spring foliage |
| spring | https://commons.wikimedia.org/wiki/File:Public_domain_photography_37.jpg | Iurie Nistor | CC0 1.0 | 6016×4012 | from Category:Spring_in_Moldova. Subject not reviewed. |

None of these has been opened at full size, so all need a visual review (sharpness, people, logos). Their dimensions, authors and CC0 status come from the Commons API (`imageinfo` + `extmetadata`) on 2026-12-22. The autumn and spring candidates were found through `Category:Autumn_in_Moldova` and `Category:Spring_in_Moldova`. `File:A_child_looking_a_the_Lake_Nr1_of_Dumitru_Rascanu_Park.jpg` was left out on purpose, because it shows an identifiable child.

**Searches that failed or found nothing:** the Commons full-text search for CC0 autumn, spring and summer returned "Search is currently too busy" (`cirrussearch-too-busy-error`) on every attempt today. `Category:Summer_in_Moldova` has no CC0 file; its files are CC BY / CC BY-SA / GFDL, which need attribution or share-alike and are not suitable without legal review. `Category:Autumn_landscapes` has no CC0 / public-domain file ≥ 3840 px wide. **Summer still has no candidate.**

Rejected from the same search, because they are too small or portrait: `Convict_Lake_Winter_1/2.jpg` (1080×1349), `Mono_Lake_Winter_2017.jpg` (750×498), `Winter_Sunset_Near_Crater_Lake.jpg` (1080×1080), and the two Echo Lake files (portrait).
