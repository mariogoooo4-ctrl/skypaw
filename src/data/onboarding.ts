/**
 * First run (RC8, design/UX_SIMPLIFY.md §9). The three-step welcome shows only on
 * a fresh install: 'atmos-onboarding' is missing and none of the keys an earlier
 * version writes exist. People upgrading get the flag set silently and one
 * "Skypaw got simpler" note. The flag is {"v":1,"done":true}. Pure functions
 * plus tolerant storage, like the other stores.
 */
export const LS_ONBOARDING = 'atmos-onboarding';

/** Keys that mean Skypaw (or ATMOS) ran on this PC before. */
export const EXISTING_USER_KEYS = ['atmos-desktop-config', 'atmos-effects-state', 'atmos-library'] as const;

export type FirstRun = 'welcome' | 'upgrade' | 'done';

interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }
const store = (): KV | null => (typeof localStorage === 'undefined' ? null : localStorage);

/** What to show at launch. Read once, before anything else writes its keys. */
export function firstRunOf(s: KV | null = store()): FirstRun {
  try {
    if (!s) return 'done';
    const raw = s.getItem(LS_ONBOARDING);
    // Started but not finished (the window was closed half-way): welcome again.
    if (raw !== null) return isStarted(raw) ? 'welcome' : 'done';
    return EXISTING_USER_KEYS.some(k => s.getItem(k) !== null) ? 'upgrade' : 'welcome';
  } catch { return 'done'; }
}

function isStarted(raw: string): boolean {
  try { const p = JSON.parse(raw) as { done?: unknown }; return !!p && typeof p === 'object' && p.done === false; } catch { return false; }
}

/** The welcome is showing (so a half-finished first run is not mistaken for an upgrade). */
export function markWelcomeStarted(s: KV | null = store()): void {
  try { if (s && s.getItem(LS_ONBOARDING) === null) s.setItem(LS_ONBOARDING, JSON.stringify({ v: 1, done: false })); } catch { /* ignore */ }
}

export function markOnboarded(s: KV | null = store()): void {
  try { s?.setItem(LS_ONBOARDING, JSON.stringify({ v: 1, done: true })); } catch { /* ignore */ }
}
