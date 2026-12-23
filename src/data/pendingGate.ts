/**
 * Counts operations that are still in flight (RC1).
 *
 * The main window learns which ATMOS wallpaper is on the desktop by re-reading
 * the shared desktop config every 5 s (another window or the Stop button may
 * change it). A wallpaper change writes that config only when its queued job
 * runs (desktopWallpaper.ts serialises layer calls), so a poll that lands while
 * a change is still queued read the OLD wallpaper: the scene profile flipped
 * back for one poll, the wallpaper-switch rule replaced the season's scene with
 * the old wallpaper's scene, and the user's choice could be lost. The poll now
 * skips while any change is pending, and the config is re-read once the last
 * one settles.
 */
export interface PendingGate {
  /** An operation started. */
  begin(): void;
  /** An operation settled; true when none is pending any more. */
  end(): boolean;
  /** Nothing is pending. */
  idle(): boolean;
}

export function createPendingGate(): PendingGate {
  let n = 0;
  return {
    begin() { n++; },
    end() { n = Math.max(0, n - 1); return n === 0; },
    idle() { return n === 0; },
  };
}
