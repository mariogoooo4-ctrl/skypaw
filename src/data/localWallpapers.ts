/**
 * Local-only wallpapers (TASK 047 import).
 *
 * These images were imported from the user's own files. Their licences are NOT
 * verified, so they are:
 *   • kept out of git (src/assets/wallpapers/local/ and the byte-exact originals
 *     in assets/wallpapers/incoming/ are git-ignored; assets/wallpapers/SOURCES.md
 *     records each file's origin and sha256);
 *   • excluded from public distribution builds: with ATMOS_PUBLIC_BUILD=1 the
 *     Vite config replaces this module with localWallpapers.public.ts (empty),
 *     so none of these files can be bundled;
 *   • resolved with import.meta.glob, so a checkout without the files simply
 *     has no local wallpapers (nothing breaks).
 * Origins: five files from likeapic.com (third-party, licence unverified, source
 * information kept in the file name / embedded XMP); four AI-generated images
 * carrying OpenAI C2PA content credentials (rights not confirmed).
 */
import type { Wallpaper } from './wallpapers';

const files = import.meta.glob<string>('../assets/wallpapers/local/*.{jpg,png}', { eager: true, import: 'default' });
const url = (name: string): string | null => files[`../assets/wallpapers/local/${name}`] ?? null;

type LocalDef = Omit<Wallpaper, 'imageFile' | 'thumbFile'> & { file: string };

const DEFS: LocalDef[] = [
  {
    id: 'spring-garden-cottage', title: 'Spring Garden Cottage', file: 'spring-garden-cottage.png',
    description: 'A storybook cottage beneath blossoming cherry trees, tulips along a stepping-stone path, a little bridge and a waterfall glowing in the spring sunset.',
    category: 'spring', type: 'photo', tags: ['spring', 'blossom', 'cherry blossom', 'cottage', 'garden', 'sunset', 'waterfall', 'cozy'],
    gradient: 'linear-gradient(160deg, #6f8cff 0%, #c58be0 35%, #ffb8d0 60%, #7cc46a 85%, #3f8a3a 100%)', resolution: '1672×941',
    source: { origin: 'AI-generated (OpenAI C2PA content credentials in the file)', license: 'ai-generated-unconfirmed', localOnly: true, original: '8106a090-ebd8-4ebe-9721-c4b2feab8c4a.png' },
  },
  {
    id: 'summer-campfire', title: 'Summer Campfire', file: 'summer-campfire.png',
    description: 'A lakeside cabin on a starry summer night: string lights, lanterns, a crackling campfire ringed by log stools, a rowing boat at the jetty and a full moon over the mountains.',
    category: 'summer', type: 'photo', tags: ['summer', 'night', 'campfire', 'fire', 'lake', 'cabin', 'stars', 'moon', 'cozy'],
    gradient: 'linear-gradient(170deg, #0b1236 0%, #1b2a6b 40%, #2a2a5c 65%, #3b2a18 88%, #1a120a 100%)', resolution: '1672×941',
    source: { origin: 'AI-generated (OpenAI C2PA content credentials in the file)', license: 'ai-generated-unconfirmed', localOnly: true, original: 'd3e61eff-85c4-4c68-9b6c-9c66fae8ca0e.png' },
  },
  {
    id: 'autumn-rain-cottage', title: 'Autumn Rain', file: 'autumn-rain-cottage.png',
    description: 'Rain sweeps across a lake under dark clouds while a warmly lit cottage, pumpkins and blazing maple trees glow through the autumn dusk.',
    category: 'autumn', type: 'photo', tags: ['autumn', 'rain', 'cottage', 'lake', 'maple', 'leaves', 'dusk', 'cozy'],
    gradient: 'linear-gradient(170deg, #2a2b48 0%, #4a3b5c 40%, #a3482a 70%, #e07a2a 90%, #3a1d10 100%)', resolution: '1672×941',
    source: { origin: 'AI-generated (OpenAI C2PA content credentials in the file)', license: 'ai-generated-unconfirmed', localOnly: true, original: 'de5f194b-5fef-4a99-94bc-f1678c96eb09.png' },
  },
  {
    id: 'island-lighthouse', title: 'Island Lighthouse', file: 'island-lighthouse.jpg',
    description: 'A lit lighthouse and a stone house on a rocky island, framed by leaves, under a huge green-gold moon above a calm night sea.',
    category: 'night', type: 'photo', tags: ['night', 'coastal', 'lighthouse', 'island', 'moon', 'sea', 'ocean'],
    gradient: 'linear-gradient(170deg, #0b2a3a 0%, #134a5c 40%, #2a7a7a 60%, #0d3a48 85%, #06202a 100%)', resolution: '4200×2400',
    source: { origin: 'likeapic.com (third-party)', license: 'unverified-third-party', localOnly: true, original: 'lighthouse-on-the-island-at-night_5376x3072_likeapic.com.jpg' },
  },
  {
    id: 'neon-highway', title: 'Neon Highway', file: 'neon-highway.jpg',
    description: 'A city interchange at night seen from above: a red-lit overpass crossing blue light trails and waiting cars.',
    category: 'night', type: 'photo', tags: ['night', 'city', 'urban', 'neon', 'highway', 'aerial', 'lights'],
    gradient: 'linear-gradient(135deg, #04102e 0%, #0b2a6b 35%, #6b0a1a 55%, #0b2a6b 75%, #02081a 100%)', resolution: '4267×2400',
    source: { origin: 'likeapic.com (third-party)', license: 'unverified-third-party', localOnly: true, original: 'city-highway-at-night-top-view_5120x2880_likeapic.com.jpg' },
  },
  {
    id: 'rio-sunset', title: 'Rio Sunset', file: 'rio-sunset.jpg',
    description: 'Golden sunset over Rio de Janeiro: the bay, Sugarloaf Mountain and the city seen from the Christ the Redeemer statue.',
    category: 'summer', type: 'photo', tags: ['summer', 'sunset', 'coastal', 'city', 'bay', 'golden hour', 'mountains'],
    gradient: 'linear-gradient(170deg, #f7a23a 0%, #f58a1f 35%, #d9661a 55%, #6b4a2a 80%, #2a2014 100%)', resolution: '3840×2160',
    focal: { x: 0.6, y: 0.5 },
    source: { origin: 'likeapic.com (third-party)', license: 'unverified-third-party', localOnly: true, original: 'christ-redeemer-at-sunset-view_3840x2160_likeapic.com.jpg' },
  },
  {
    id: 'christmas-aurora', title: 'Christmas Aurora', file: 'christmas-aurora.jpg',
    description: 'A snowy Christmas village of glowing cabins and a decorated tree beside a frozen pond, under ribbons of aurora and a starry sky.',
    category: 'christmas', type: 'photo', tags: ['christmas', 'winter', 'snow', 'aurora', 'village', 'night', 'festive'],
    gradient: 'linear-gradient(170deg, #1a1a6b 0%, #3a2a9a 35%, #2aa0b8 50%, #c9d4ff 80%, #e8ecff 100%)', resolution: '4264×2400',
    source: { origin: 'likeapic.com (third-party)', license: 'unverified-third-party', localOnly: true, original: 'snowy-christmas-village-under-aurora_8360x4705_likeapic.com.jpg' },
  },
  {
    id: 'snowy-street', title: 'Snowy Street', file: 'snowy-street.jpg',
    description: 'A quiet snow-covered street at dusk, lamp-lit houses and bare trees on both sides as fresh snow keeps falling.',
    category: 'winter', type: 'photo', tags: ['winter', 'snow', 'street', 'dusk', 'houses', 'lamps', 'cozy'],
    gradient: 'linear-gradient(180deg, #3a4560 0%, #56607a 45%, #8a8f9e 70%, #d9dde6 100%)', resolution: '3840×2628',
    source: { origin: 'likeapic.com (third-party)', license: 'unverified-third-party', localOnly: true, original: 'a-cozy-snowcovered-street_8000x5474_likeapic.com.jpg' },
  },
  {
    id: 'winter-village', title: 'Winter Village', file: 'winter-village.png',
    description: 'A snowman with a lantern, glowing cabins, a lantern-lit bridge over a frozen river and a reindeer, beneath snowy mountains and the northern lights.',
    category: 'winter', type: 'photo', tags: ['winter', 'snow', 'village', 'snowman', 'aurora', 'christmas', 'night'],
    gradient: 'linear-gradient(170deg, #1a1a6b 0%, #3b3ab0 35%, #6a8ae0 60%, #dfe6ff 85%, #ffffff 100%)', resolution: '1672×941',
    source: { origin: 'AI-generated (OpenAI C2PA content credentials in the file)', license: 'ai-generated-unconfirmed', localOnly: true, original: 'c5aec4be-de77-4bf8-9bef-30cb222faccc.png' },
  },
];

/** Local wallpapers whose image is present (missing files → not listed). */
export const localWallpapers: Wallpaper[] = DEFS
  .map(({ file, ...w }) => ({ ...w, imageFile: url(file), thumbFile: url(file.replace(/\.(jpg|png)$/, '.thumb.jpg')), previewFile: url(file.replace(/\.(jpg|png)$/, '.preview.jpg')) }))
  .filter(w => w.imageFile !== null);

/** Definitions (for tests and the import report), independent of which files are present. */
export const LOCAL_WALLPAPER_DEFS: readonly LocalDef[] = DEFS;
