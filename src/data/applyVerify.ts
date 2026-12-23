/**
 * After a look is applied (RC8; the check DesktopControls did in RC1): the desktop layer runs in
 * the background, so its real state is read back. If it has not picked up the wallpaper within
 * VERIFY_MS, the main window says so (Skypaw's "Try again?" line) instead of a false "is on your
 * desktop". Outside Tauri (plain Vite) the status cannot be read and the apply counts as done.
 */
import { invoke } from '@tauri-apps/api/core';
import { TEXT } from './platform';

export const VERIFY_MS = 10_000;
const VERIFY_STEP_MS = 500;

interface DesktopStatus { active: boolean; wallpaperId?: string; unavailable?: boolean }
export type VerifyResult = 'ok' | 'unavailable' | 'failed' | 'superseded';

/** First line of a Rust error, without the diagnostic dump that follows it. */
export function shortError(e: unknown): string {
  const line = String(e ?? '').replace(/^Error:\s*/, '').split('\n').map(l => l.trim()).find(Boolean);
  return line && line.length <= 140 ? line : TEXT.layerRefused;
}

/** Poll get_desktop_status until it shows `wallpaperId`, or give up after VERIFY_MS. `cancelled()` stops it. */
export function verifyDesktop(wallpaperId: string, cancelled: () => boolean = () => false): Promise<VerifyResult> {
  const started = Date.now();
  return new Promise(resolve => {
    const step = () => {
      if (cancelled()) { resolve('superseded'); return; }
      invoke<DesktopStatus>('get_desktop_status').then(s => {
        if (s.unavailable) { resolve('unavailable'); return; }
        if (s.active && s.wallpaperId === wallpaperId) { resolve('ok'); return; }
        if (Date.now() - started >= VERIFY_MS) { resolve('failed'); return; }
        setTimeout(step, VERIFY_STEP_MS);
      }).catch(() => resolve('ok'));
    };
    step();
  });
}
