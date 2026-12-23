import { EffectsState, EFFECT_DEFAULTS, normalizeEffects } from './effectsState';

export const DESKTOP_CONFIG_KEY = 'atmos-desktop-config';

export interface DesktopConfig {
  wallpaperId: string | null;
  /** The desktop layer was running when last changed: restart it on launch. */
  active?: boolean;
  effects: EffectsState;
}

const DEFAULT_CONFIG: DesktopConfig = {
  wallpaperId: null,
  effects: EFFECT_DEFAULTS,
};

export function readDesktopConfig(): DesktopConfig {
  try {
    const raw = localStorage.getItem(DESKTOP_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DesktopConfig>;
      return {
        wallpaperId: parsed.wallpaperId ?? null,
        active: parsed.active === true,
        effects: normalizeEffects(parsed.effects),
      };
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_CONFIG };
}

export function writeDesktopConfig(config: DesktopConfig): void {
  try {
    localStorage.setItem(DESKTOP_CONFIG_KEY, JSON.stringify(config));
  } catch { /* ignore */ }
}
