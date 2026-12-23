/**
 * Legacy built-in wallpapers (development builds only, 2026-12-22).
 *
 * These 13 images have UNKNOWN provenance (no source or licence recorded; see
 * WALLPAPER_LICENSES.md), so they must not ship commercially. A public build
 * (ATMOS_PUBLIC_BUILD=1) swaps this module for legacyWallpapers.public.ts
 * (empty) through vite.config.ts, so neither the images nor their previews are
 * bundled. Development builds keep them so existing favourites, collections and
 * season choices that point at them keep working. The files are not deleted.
 */
import type { Wallpaper } from './wallpapers';
import rainyWorkspaceUrl from '../assets/wallpapers/rainy-pixel-workspace.png';
import christmasTownUrl from '../assets/wallpapers/christmas-pixel-town.png';
import snowyCabinUrl from '../assets/wallpapers/snowy-moon-cabin.jpg';
import goldenSunsetUrl from '../assets/wallpapers/golden-sunset.jpg';
import budapestChristmas1Url from '../assets/wallpapers/budapest-christmas-1.png';
import budapestChristmas2Url from '../assets/wallpapers/budapest-christmas-2.png';
import budapestChristmas3Url from '../assets/wallpapers/budapest-christmas-3.png';
import budapestChristmas4Url from '../assets/wallpapers/budapest-christmas-4.png';
import budapestChristmas5Url from '../assets/wallpapers/budapest-christmas-5.png';
import budapestChristmas6Url from '../assets/wallpapers/budapest-christmas-6.png';
import autumnTuscanyUrl from '../assets/wallpapers/autumn-tuscany-farmhouse.png';
import autumnRainyLanternUrl from '../assets/wallpapers/autumn-rainy-lantern-path.png';
import autumnMistyLakeUrl from '../assets/wallpapers/autumn-misty-lake.png';

const BASE: Readonly<Record<string, string>> = {
  'rainy-workspace': 'rainy-pixel-workspace',
  'christmas-shop': 'christmas-pixel-town',
  'snowy-cabin': 'snowy-moon-cabin',
  'golden-sunset': 'golden-sunset',
  'autumn-tuscany-farmhouse': 'autumn-tuscany-farmhouse',
  'autumn-rainy-lantern-path': 'autumn-rainy-lantern-path',
  'autumn-misty-lake': 'autumn-misty-lake',
  'budapest-christmas-1': 'budapest-christmas-1',
  'budapest-christmas-2': 'budapest-christmas-2',
  'budapest-christmas-3': 'budapest-christmas-3',
  'budapest-christmas-4': 'budapest-christmas-4',
  'budapest-christmas-5': 'budapest-christmas-5',
  'budapest-christmas-6': 'budapest-christmas-6',
};
const _previews = import.meta.glob<string>(
  ['../assets/wallpapers/previews/{rainy-pixel-workspace,christmas-pixel-town,snowy-moon-cabin,golden-sunset,autumn-tuscany-farmhouse,autumn-rainy-lantern-path,autumn-misty-lake,budapest-christmas-1,budapest-christmas-2,budapest-christmas-3,budapest-christmas-4,budapest-christmas-5,budapest-christmas-6}.{thumb,preview}.jpg'],
  { eager: true, import: 'default' },
);
const pv = (base: string, kind: 'thumb' | 'preview'): string | null => _previews[`../assets/wallpapers/previews/${base}.${kind}.jpg`] ?? null;

const DEFS: Wallpaper[] = [
  {
    id: 'rainy-workspace',
    title: 'Rainy Workspace',
    description:
      'A cozy pixel-art workspace bathed in the soft glow of a laptop screen. City lights shimmer through rain-streaked windows as the night deepens outside.',
    category: 'pixel-art',
    type: 'pixel-art',
    tags: ['rain', 'cozy', 'city', 'night', 'workspace'],
    imageFile: rainyWorkspaceUrl,
    gradient:
      'linear-gradient(135deg, #04111e 0%, #0a2240 30%, #0d3660 55%, #071828 85%, #030c16 100%)',
    resolution: '2048×1152',
    featured: true,
  },
  {
    id: 'christmas-shop',
    title: 'Christmas Shop',
    description:
      'A warm pixel-art Christmas shop glowing with festive golden light, snowflakes drifting past frosted windows lined with tiny ornaments.',
    category: 'pixel-art',
    type: 'pixel-art',
    tags: ['christmas', 'snow', 'festive', 'warm', 'shop'],
    imageFile: christmasTownUrl,
    gradient:
      'linear-gradient(135deg, #0d1f0d 0%, #1a3a18 25%, #2d1a12 55%, #180a08 80%, #0d0505 100%)',
    resolution: '2048×1152',
  },
  {
    id: 'snowy-cabin',
    title: 'Snowy Cabin',
    description:
      'A solitary cabin blanketed in deep snow beneath a full silver moon. Warm amber light glows from within, the only warmth in a frozen world.',
    category: 'winter',
    type: 'pixel-art',
    tags: ['snow', 'cabin', 'moon', 'winter', 'solitude'],
    imageFile: snowyCabinUrl,
    gradient:
      'linear-gradient(170deg, #060b1a 0%, #0e1f3d 35%, #192e54 60%, #0a1832 85%, #04090f 100%)',
    resolution: '2048×857',
  },
  {
    id: 'golden-sunset',
    title: 'Golden Sunset',
    description:
      'A cinematic landscape bathed in golden hour light. Layers of silhouetted hills recede into a horizon ablaze with amber, copper and deep violet.',
    category: 'cinematic',
    type: 'photo',
    tags: ['sunset', 'landscape', 'golden', 'cinematic', 'photography'],
    imageFile: goldenSunsetUrl,
    gradient:
      'linear-gradient(170deg, #3d1a08 0%, #8b3e0a 20%, #c4620e 45%, #d4972a 65%, #2a1205 85%, #100803 100%)',
    resolution: '2048×1280',
  },
  {
    id: 'autumn-tuscany-farmhouse',
    title: 'Tuscan Autumn Farmhouse',
    description:
      'A sun-drenched stone farmhouse nestled in the Tuscan hills on a bright autumn afternoon. Crimson and gold maple trees frame a cobblestone path, with rolling golden fields stretching toward a hilltop villa under a vivid blue sky.',
    category: 'autumn',
    type: 'photo',
    tags: ['autumn', 'tuscany', 'farmhouse', 'leaves', 'golden', 'italy', 'countryside', 'sunny'],
    imageFile: autumnTuscanyUrl,
    gradient:
      'linear-gradient(135deg, #1a0c04 0%, #3d1a06 20%, #6b3010 45%, #4a2808 70%, #1a0e06 100%)',
    resolution: '1672×941',
  },
  {
    id: 'autumn-rainy-lantern-path',
    title: 'Autumn Lantern Path',
    description:
      'An atmospheric autumn evening on a rain-slicked cobblestone path. Iron lanterns cast a warm amber glow over crimson maple leaves, while mist rises from a hillside lake below and a distant village glimmers through storm clouds.',
    category: 'autumn',
    type: 'photo',
    tags: ['autumn', 'rain', 'lantern', 'cobblestone', 'mist', 'moody', 'leaves', 'lake', 'evening'],
    imageFile: autumnRainyLanternUrl,
    gradient:
      'linear-gradient(135deg, #0d0604 0%, #1f0e08 25%, #2e1208 50%, #200e06 75%, #0e0804 100%)',
    resolution: '1672×941',
  },
  {
    id: 'autumn-misty-lake',
    title: 'Autumn Misty Lake',
    description:
      'A serene autumn lakeside at dusk, still water mirroring the fiery orange and red canopy overhead. A glowing iron street lamp stands beside a stone bench as mist drifts across the mountains and the lights of a stone villa reflect in the lake.',
    category: 'autumn',
    type: 'photo',
    tags: ['autumn', 'lake', 'mist', 'reflection', 'bench', 'lamp', 'moody', 'leaves', 'mountains', 'dusk'],
    imageFile: autumnMistyLakeUrl,
    gradient:
      'linear-gradient(185deg, #0a0604 0%, #1a0c06 25%, #2a1208 50%, #1a0e06 75%, #0a0804 100%)',
    resolution: '1672×941',
  },

  // ── Budapest Christmas Collection ────────────────────────────────────────────
  {
    id: 'budapest-christmas-1',
    title: 'Great Market Hall Christmas',
    description:
      'Budapest\'s magnificent Great Market Hall transformed for the festive season. Christmas wreaths adorn every arch, snow dusts the ornate Zsolnay tile roof, and gas lanterns cast a warm amber glow across the icy square.',
    category: 'christmas',
    type: 'photo',
    tags: ['budapest', 'christmas', 'market hall', 'snow', 'night', 'architecture'],
    imageFile: budapestChristmas1Url,
    gradient:
      'linear-gradient(135deg, #0a0d14 0%, #1a1208 25%, #2d1a08 50%, #180d04 75%, #0a0804 100%)',
    resolution: '1672×941',
    featured: true,
  },
  {
    id: 'budapest-christmas-2',
    title: 'Danube Winter Promenade',
    description:
      'A quiet evening on the snow-covered Danube promenade. Fairy lights drape the bare winter trees, and across the river the illuminated Parliament shimmers in the dark water below the Chain Bridge.',
    category: 'christmas',
    type: 'photo',
    tags: ['budapest', 'christmas', 'danube', 'parliament', 'chain bridge', 'snow', 'night'],
    imageFile: budapestChristmas2Url,
    gradient:
      'linear-gradient(185deg, #040e18 0%, #071a2a 30%, #0d2840 60%, #071420 100%)',
    resolution: '1672×941',
  },
  {
    id: 'budapest-christmas-3',
    title: "Fisherman's Bastion at Christmas",
    description:
      "The fairy-tale turrets of Fisherman's Bastion rise above the Danube, draped in Christmas garlands beside Matthias Church. The Chain Bridge and Parliament glow in the valley below under a crescent winter moon.",
    category: 'christmas',
    type: 'photo',
    tags: ['budapest', 'christmas', "fisherman's bastion", 'matthias church', 'castle hill', 'snow', 'night'],
    imageFile: budapestChristmas3Url,
    gradient:
      'linear-gradient(185deg, #07040f 0%, #150820 25%, #0d1030 55%, #060418 100%)',
    resolution: '1672×941',
  },
  {
    id: 'budapest-christmas-4',
    title: "St. Stephen's Basilica Market",
    description:
      "Budapest's beloved Christmas market spreads before the illuminated neo-classical St. Stephen's Basilica. Wooden market stalls glow with golden light as snowflakes drift over the festive square.",
    category: 'christmas',
    type: 'photo',
    tags: ['budapest', 'christmas', "st. stephen's basilica", 'christmas market', 'snow', 'night'],
    imageFile: budapestChristmas4Url,
    gradient:
      'linear-gradient(185deg, #040810 0%, #080f20 30%, #0d1835 60%, #060c1a 100%)',
    resolution: '1672×941',
  },
  {
    id: 'budapest-christmas-5',
    title: 'Chain Bridge Christmas Night',
    description:
      "Budapest's iconic Széchenyi Chain Bridge adorned with Christmas wreaths and garlands, its golden lights mirrored in the still Danube. Buda Castle presides over the scene from the illuminated hill above.",
    category: 'christmas',
    type: 'photo',
    tags: ['budapest', 'christmas', 'chain bridge', 'buda castle', 'danube', 'snow', 'night'],
    imageFile: budapestChristmas5Url,
    gradient:
      'linear-gradient(185deg, #02060f 0%, #04101e 30%, #071828 60%, #030c18 100%)',
    resolution: '1672×941',
  },
  {
    id: 'budapest-christmas-6',
    title: 'Parliament Winter Night',
    description:
      'The grand Hungarian Parliament blazes with golden light across the winter Danube, its neo-Gothic spires reflected in the icy water. A Christmas lantern glows in the foreground beneath a dramatic aurora-streaked sky.',
    category: 'christmas',
    type: 'photo',
    tags: ['budapest', 'christmas', 'parliament', 'danube', 'chain bridge', 'buda castle', 'night', 'aurora'],
    imageFile: budapestChristmas6Url,
    gradient:
      'linear-gradient(185deg, #050208 0%, #100614 30%, #1a0820 60%, #0d0510 100%)',
    resolution: '1672×941',
  },
];

/** Legacy wallpapers with their pre-rendered previews (dev builds only). */
export const legacyWallpapers: Wallpaper[] = DEFS.map(w => ({ ...w, thumbFile: pv(BASE[w.id], 'thumb'), previewFile: pv(BASE[w.id], 'preview') }));
