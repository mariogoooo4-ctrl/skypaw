/**
 * Licence status of every built-in wallpaper (asset licence manifest, data only).
 *
 * The human-readable manifest with hashes, evidence and candidates is
 * WALLPAPER_LICENSES.md at the repository root; tools/wallpaper_qa.ts checks
 * the files. This module is plain data so tests (Node) can import it.
 *
 * Status values — never claim more than the evidence shows:
 *   verified                  a licence permitting commercial redistribution is documented
 *   original                  created for ATMOS by code committed in this repository (tools/wallpaper_art/)
 *   owner-supplied            supplied by the ATMOS owner as the commercial library, with the owner's statement that
 *                             commercial use is cleared (2026-12-22); the files' own provenance is recorded per file
 *   unknown                   provenance not recorded and no embedded metadata (cannot be distributed until resolved)
 *   unverified-third-party    downloaded from a third-party site, licence not confirmed
 *   ai-generated-unconfirmed  carries AI-generator provenance (e.g. C2PA) but the rights are not confirmed
 */

export type LicenceStatus = 'verified' | 'original' | 'owner-supplied' | 'unknown' | 'unverified-third-party' | 'ai-generated-unconfirmed';

export interface AssetLicence {
  status: LicenceStatus;
  /** May be shipped in a public (commercial) build. Only `verified`, `original` and `owner-supplied` can be true. */
  distributable: boolean;
  /** Where the file came from, as far as it is known. */
  source: string;
  /** What the claim rests on (metadata found, commit, script). */
  evidence: string;
}

/** The script that produces every `original` wallpaper (seeded, reproducible). */
export const ORIGINAL_ART_SCRIPT = 'tools/wallpaper_art/render.py';

import { OWNER_WALLPAPER_FILES } from './ownerWallpaperMeta.ts';

const OWNER = (id: string): AssetLicence => {
  const f = OWNER_WALLPAPER_FILES[id];
  return {
    status: 'owner-supplied', distributable: true,
    source: `Supplied by the ATMOS owner on 2026-12-22 (Wallpapers.zip: "${f.supplied}") as the commercial-use library`,
    evidence: `Owner statement in the project chat (2026-12-22) that these replace the non-commercial wallpapers. sha256 ${f.sha256.slice(0, 16)}…; `
      + (f.aiCredentials ? 'the file carries Magnific C2PA content credentials (digitalSourceType trainedAlgorithmicMedia, i.e. AI-generated).' : 'no embedded EXIF/XMP/C2PA provenance in the file.'),
  };
};

const UNKNOWN_PIXEL = (file: string): AssetLicence => ({
  status: 'unknown', distributable: false,
  source: `src/assets/wallpapers/${file} — origin not recorded`,
  evidence: 'First committed in 501ed9b (2026-11-17, TASK 040 checkpoint) without provenance. No EXIF/XMP/C2PA or text chunks in the file (metadata stripped).',
});
const UNKNOWN_1672 = (file: string): AssetLicence => ({
  status: 'unknown', distributable: false,
  source: `src/assets/wallpapers/${file} — origin not recorded`,
  evidence: 'First committed in 501ed9b (2026-11-17) without provenance. PNG holds only IHDR/IDAT/IEND (metadata stripped). 1672×941 is the exact size of the four local OpenAI-C2PA images, which suggests but does not prove the same AI generator.',
});
const ORIGINAL = (scene: string): AssetLicence => ({
  status: 'original', distributable: true,
  source: `ATMOS original artwork, drawn procedurally by ${ORIGINAL_ART_SCRIPT} (scene "${scene}"), created 2026-12-22`,
  evidence: 'Rendered from code committed in tools/wallpaper_art/ (numpy + Pillow only, seeded); no external images, fonts, brushes or textures are used.',
});

export const BUILT_IN_LICENCES: Readonly<Record<string, AssetLicence>> = {
  ...Object.fromEntries(Object.keys(OWNER_WALLPAPER_FILES).map(id => [id, OWNER(id)])),
  'rainy-workspace': UNKNOWN_PIXEL('rainy-pixel-workspace.png'),
  'christmas-shop': UNKNOWN_PIXEL('christmas-pixel-town.png'),
  'snowy-cabin': UNKNOWN_PIXEL('snowy-moon-cabin.jpg'),
  'golden-sunset': UNKNOWN_PIXEL('golden-sunset.jpg'),
  'cherry-blossom-lake': ORIGINAL('cherry-blossom-lake'),
  'midnight-forest': ORIGINAL('midnight-forest'),
  'morning-mist': ORIGINAL('morning-mist'),
  'pixel-night-town': ORIGINAL('pixel-night-town'),
  'winter-lake': ORIGINAL('winter-lake'),
  'autumn-tuscany-farmhouse': UNKNOWN_1672('autumn-tuscany-farmhouse.png'),
  'autumn-rainy-lantern-path': UNKNOWN_1672('autumn-rainy-lantern-path.png'),
  'autumn-misty-lake': UNKNOWN_1672('autumn-misty-lake.png'),
  'budapest-christmas-1': UNKNOWN_1672('budapest-christmas-1.png'),
  'budapest-christmas-2': UNKNOWN_1672('budapest-christmas-2.png'),
  'budapest-christmas-3': UNKNOWN_1672('budapest-christmas-3.png'),
  'budapest-christmas-4': UNKNOWN_1672('budapest-christmas-4.png'),
  'budapest-christmas-5': UNKNOWN_1672('budapest-christmas-5.png'),
  'budapest-christmas-6': UNKNOWN_1672('budapest-christmas-6.png'),
};

/** True only when the wallpaper's rights allow shipping it in a public build (verified, original or owner-supplied). */
export const isDistributable = (id: string): boolean => BUILT_IN_LICENCES[id]?.distributable === true;
