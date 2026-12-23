/**
 * Main-window places (RC8 simplification, design/UX_SIMPLIFY.md §4): one Browse
 * screen ('home') and the Settings sheet over it ('settings').
 *
 * The page names of earlier versions can still arrive through `open_main_page`
 * / atmos://navigate (an older Quick Controls window, the tray of a running
 * older build, a stored link). They are accepted and all open Browse.
 */
export const NAV_PAGES = ['home', 'settings'] as const;
export type NavPage = typeof NAV_PAGES[number];
export const NAV_LABELS: Readonly<Record<NavPage, string>> = { home: 'Browse', settings: 'Settings' };

/** Pages removed in RC8; each one maps to Browse. */
export const LEGACY_PAGES = ['seasons', 'wallpapers', 'effects', 'collection'] as const;
export type LegacyPage = typeof LEGACY_PAGES[number];

/** Any page name the navigate event may carry (current or legacy). */
export const isNavPage = (x: unknown): x is NavPage | LegacyPage =>
  typeof x === 'string' && ((NAV_PAGES as readonly string[]).includes(x) || (LEGACY_PAGES as readonly string[]).includes(x));

/** Where a page name leads now: Settings opens the Settings sheet; everything else is Browse. Null for unknown names. */
export function toNavPage(x: unknown): NavPage | null {
  if (!isNavPage(x)) return null;
  return x === 'settings' ? 'settings' : 'home';
}
