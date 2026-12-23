import { useMemo } from 'react';
import type { TrackedWindow } from './useWindowTracker';
import { computeOcclusion, type OccludedWindow } from '../data/occlusion';

/**
 * React hook: returns windows annotated with visible regions.
 * Re-computes only when the window list reference changes.
 */
export function useOcclusionEngine(
  windows: TrackedWindow[],
  dpr = window.devicePixelRatio ?? 1,
): OccludedWindow[] {
  return useMemo(() => computeOcclusion(windows, dpr), [windows, dpr]);
}
