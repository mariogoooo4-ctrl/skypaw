// The four seasons of the landing page: wallpaper, weather, accent colour and words.
import type { Kind } from './effects/index.ts';

export type Season = 'winter' | 'spring' | 'summer' | 'autumn';
export const SEASON_ORDER: readonly Season[] = ['winter', 'spring', 'summer', 'autumn'];

export interface Look { id: string; title: string; widths: readonly number[] }

export interface SeasonInfo {
  label: string;
  kind: Kind;
  /** Effect name as the app's mini panel says it. */
  effectName: string;
  final: string;
  /** Live-region line on switch. */
  announce: string;
  /** Visually hidden description of the hero visual. */
  desc: string;
  hint: string;
  /** Four looks for the mini panel's ◀ ▶ (the first is the hero wallpaper). */
  looks: readonly Look[];
}

const HERO_W = [640, 1280, 1920, 2560] as const;
const GAL_W = [640, 1280] as const;
const L = (id: string, title: string, hero = false): Look => ({ id, title, widths: hero ? HERO_W : GAL_W });

export const SEASONS: Readonly<Record<Season, SeasonInfo>> = {
  winter: {
    label: 'Winter', kind: 'snow', effectName: 'Snow', final: 'Make it snow.',
    announce: 'Winter. Snow is falling.',
    desc: 'Live snow is falling over the wallpaper and settling on the season bar.',
    hint: 'Push the snow around with your cursor. Press and hold to roll a snowball.',
    looks: [L('blue-hour-bells', 'Blue Hour Bells', true), L('snow-on-seventh', 'Snow on Seventh'), L('aurora-over-the-inlet', 'Aurora Over the Inlet'), L('last-light-on-the-fjord', 'Last Light on the Fjord')],
  },
  spring: {
    label: 'Spring', kind: 'petals', effectName: 'Blossom petals', final: 'Let it bloom.',
    announce: 'Spring. Blossom petals are drifting.',
    desc: 'Live blossom petals are drifting over the wallpaper.',
    hint: 'Move your cursor through the petals to stir them.',
    looks: [L('blossom-blues', 'Blossom Blues', true), L('apricot-valley', 'Apricot Valley'), L('april-in-the-arcades', 'April in the Arcades'), L('the-river-wakes', 'The River Wakes')],
  },
  summer: {
    label: 'Summer', kind: 'fireflies', effectName: 'Fireflies', final: 'Light up the night.',
    announce: 'Summer. Fireflies are glowing.',
    desc: 'Live fireflies are glowing over the wallpaper.',
    hint: 'Move your cursor near the fireflies to startle them.',
    looks: [L('august-fireflies', 'August Fireflies', true), L('the-lavender-train', 'The Lavender Train'), L('lemon-coast', 'Lemon Coast'), L('sail-to-the-sun', 'Sail to the Sun')],
  },
  autumn: {
    label: 'Autumn', kind: 'leaves', effectName: 'Autumn leaves', final: 'Let the leaves fall.',
    announce: 'Autumn. Leaves are falling.',
    desc: 'Live autumn leaves are falling over the wallpaper and gathering on the season bar.',
    hint: 'Sweep your cursor through the fallen leaves to kick them up.',
    looks: [L('autumn-interlude', 'Autumn Interlude', true), L('october-viaduct', 'October Viaduct'), L('november-inlet', 'November Inlet'), L('cider-hills', 'Cider Hills')],
  },
};

export const isSeason = (s: string): s is Season => (SEASON_ORDER as readonly string[]).includes(s);

/** Dec–Feb winter, Mar–May spring, Jun–Aug summer, Sep–Nov autumn. */
export function seasonForMonth(month0: number): Season {
  const m = ((month0 % 12) + 12) % 12;
  return m === 11 || m <= 1 ? 'winter' : m <= 4 ? 'spring' : m <= 7 ? 'summer' : 'autumn';
}

export function findLook(id: string): { season: Season; look: Look } | null {
  for (const s of SEASON_ORDER) for (const look of SEASONS[s].looks) if (look.id === id) return { season: s, look };
  return null;
}

export const srcset = (look: Look, ext: 'avif' | 'webp') =>
  look.widths.map(w => `img/wallpapers/${look.id}-${w}.${ext} ${w}w`).join(', ');
