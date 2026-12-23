/**
 * Shared display polling (TASK 053). Four windows used to poll the layout every
 * 5 s and store a NEW array each time, so every poll re-rendered them, re-ran the
 * large-window detectors and made Quick Controls call quick_set_bounds again.
 * These hooks keep the previous value while nothing changed.
 */
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { DisplayInfo, Rect4 } from '../data/largeWindow';
import { sameLayout, sameRect } from '../data/displayLayout';

const POLL_MS = 5000;

/** Monitors (physical px). Re-read every 5 s and when this window is resized (DPI / display change). */
export function useDisplayLayout(enabled = true): DisplayInfo[] {
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    const load = () => invoke<DisplayInfo[]>('get_display_layout')
      .then(next => { if (!disposed && Array.isArray(next) && next.length) setDisplays(prev => (sameLayout(prev, next) ? prev : next)); })
      .catch(() => {});
    load();
    const id = setInterval(load, POLL_MS);
    window.addEventListener('resize', load);
    return () => { disposed = true; clearInterval(id); window.removeEventListener('resize', load); };
  }, [enabled]);
  return displays;
}

/** Primary taskbar rect (physical px), null if unknown. Re-read every 5 s. */
export function useTaskbarRect(enabled = true): Rect4 | null {
  const [rect, setRect] = useState<Rect4 | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    const load = () => invoke<Rect4 | null>('get_taskbar_rect')
      .then(next => { if (!disposed) setRect(prev => (sameRect(prev, next ?? null) ? prev : next ?? null)); })
      .catch(() => { if (!disposed) setRect(null); });
    load();
    const id = setInterval(load, POLL_MS);
    return () => { disposed = true; clearInterval(id); };
  }, [enabled]);
  return rect;
}
