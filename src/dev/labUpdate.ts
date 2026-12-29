/**
 * Update lab hook (lab/update, GitHub macOS runners only). Does nothing unless the Rust lab flag
 * is on (SKYPAW_LAB set; `lab_enabled` is always false on Windows and in normal use). Then:
 *
 *  - every change of the update status, and the raw errors updateStore.ts writes to the console
 *    ("[updates] ..."), go to stderr through `lab_log`, so the lab sees the real error text;
 *  - with SKYPAW_LAB_UPDATE also set, Rust sends `atmos://lab-update` (src-tauri/src/macos.rs
 *    lab_start): the main window checks for an update now and, once it is downloaded, restarts
 *    into it exactly as the banner's Restart button does (restartToUpdate).
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { checkForUpdates, getUpdateSnapshot, restartToUpdate, subscribeUpdates } from '../components/updateStore';

export const LAB_UPDATE_EVENT = 'atmos://lab-update';

let started = false;

/** Main window only; call once at start. */
export function startLabUpdate(): void {
  if (started || typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
  started = true;
  invoke<boolean>('lab_enabled').then(on => {
    if (!on) return;
    const log = (line: string) => { invoke('lab_log', { line: `[update] ${line}` }).catch(() => {}); };

    const warn = console.warn.bind(console);
    console.warn = (...args: unknown[]) => {
      warn(...args);
      if (typeof args[0] === 'string' && args[0].startsWith('[updates]')) {
        log(`console ${args.map(a => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`);
      }
    };

    let last = '';
    subscribeUpdates(() => {
      const s = JSON.stringify(getUpdateSnapshot().status);
      if (s !== last) { last = s; log(`status ${s}`); }
    });
    log(`hook on, status ${JSON.stringify(getUpdateSnapshot().status)}`);

    let triggered = false;
    listen(LAB_UPDATE_EVENT, () => {
      if (triggered) return;
      triggered = true;
      log('triggered: check now, restart when ready');
      const restartWhenReady = () => {
        if (getUpdateSnapshot().status.kind !== 'ready') return false;
        log('ready: restartToUpdate()');
        void restartToUpdate();
        return true;
      };
      if (restartWhenReady()) return;
      const stop = subscribeUpdates(() => { if (restartWhenReady()) stop(); });
      void checkForUpdates();
    }).catch(() => {});
  }).catch(() => {});
}
