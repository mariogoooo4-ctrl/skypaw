/**
 * Large-foreground-window detection for automatic Snow suspension.
 *
 * Input: tracked windows (physical px, from the Native Surface Engine; ATMOS's
 * own windows, the overlay, Quick Controls, tooltips and transient shell windows
 * are already excluded or flagged by Rust) and the display layout.
 * A display is suspended while its foreground application window is maximized,
 * fullscreen, or covers ≥ ENTER of its work area; it resumes below EXIT.
 * Hysteresis + debounce stop flicker during drags and focus transitions.
 * Pure logic — the overlay feeds it and turns the result into screen regions.
 */

export type Rect4 = [number, number, number, number];   // left, top, right, bottom

export interface DisplayInfo { rect: Rect4; work: Rect4; primary: boolean }

export interface WindowSample {
  hwnd: number;
  left: number; top: number; right: number; bottom: number;
  isMinimized: boolean; isMaximized: boolean;
  occluderOnly: boolean;
  isForeground?: boolean;
  /** On another virtual desktop / Space: never the active large window. */
  parked?: boolean;
}

export const ENTER_COVERAGE = 0.80;
export const EXIT_COVERAGE = 0.72;
export const ENTER_DELAY_MS = 350;
export const EXIT_DELAY_MS = 300;

const area = (l: number, t: number, r: number, b: number) => Math.max(0, r - l) * Math.max(0, b - t);

function overlap(w: WindowSample, r: Rect4): number {
  return area(Math.max(w.left, r[0]), Math.max(w.top, r[1]), Math.min(w.right, r[2]), Math.min(w.bottom, r[3]));
}

/** Display the window is (mostly) on, -1 if none. */
export function displayOf(w: WindowSample, displays: readonly DisplayInfo[]): number {
  let best = -1, bestA = 0;
  displays.forEach((d, i) => { const a = overlap(w, d.rect); if (a > bestA) { bestA = a; best = i; } });
  return best;
}

/** Share of the display's work area covered by the window (0–1); fullscreen/maximized count as 1. */
export function coverage(w: WindowSample, d: DisplayInfo): number {
  const work = area(...d.work);
  if (work <= 0) return 0;
  const tol = 4;
  const fullscreen = w.left <= d.rect[0] + tol && w.top <= d.rect[1] + tol && w.right >= d.rect[2] - tol && w.bottom >= d.rect[3] - tol;
  if (fullscreen || w.isMaximized) return 1;
  return Math.min(1, overlap(w, d.work) / work);
}

/** The foreground application window that qualifies for detection (or null). */
export function foregroundApp(windows: readonly WindowSample[]): WindowSample | null {
  return windows.find(w => w.isForeground && !w.parked && !w.occluderOnly && !w.isMinimized && w.right > w.left && w.bottom > w.top) ?? null;
}

interface DisplayState { suspended: boolean; pendingSince: number | null; hwnd: number }

export interface SuspensionResult {
  /** Indices (into displays) that are suspended now. */
  suspended: number[];
  /** When to call update() again to resolve a pending transition (ms timestamp), or null. */
  recheckAt: number | null;
}

export class LargeWindowDetector {
  private state = new Map<string, DisplayState>();
  private readonly enterDelay: number;
  private readonly exitDelay: number;

  constructor(enterDelay = ENTER_DELAY_MS, exitDelay = EXIT_DELAY_MS) {
    this.enterDelay = enterDelay;
    this.exitDelay = exitDelay;
  }

  reset(): void { this.state.clear(); }

  update(windows: readonly WindowSample[], displays: readonly DisplayInfo[], nowMs: number, enabled = true): SuspensionResult {
    const fg = enabled ? foregroundApp(windows) : null;
    const fgDisplay = fg ? displayOf(fg, displays) : -1;
    const out: number[] = [];
    let recheckAt: number | null = null;
    const keys = new Set<string>();
    displays.forEach((d, i) => {
      const key = d.rect.join(',');
      keys.add(key);
      const st = this.state.get(key) ?? { suspended: false, pendingSince: null, hwnd: 0 };
      const c = fg && fgDisplay === i ? coverage(fg, d) : 0;
      const want = st.suspended ? c >= EXIT_COVERAGE : c >= ENTER_COVERAGE;
      if (!enabled) { st.suspended = false; st.pendingSince = null; }
      else if (want === st.suspended) st.pendingSince = null;
      else {
        st.pendingSince ??= nowMs;
        const delay = st.suspended ? this.exitDelay : this.enterDelay;
        if (nowMs - st.pendingSince >= delay) { st.suspended = want; st.pendingSince = null; }
        else recheckAt = Math.min(recheckAt ?? Infinity, st.pendingSince + delay);
      }
      st.hwnd = st.suspended && fg ? fg.hwnd : 0;
      this.state.set(key, st);
      if (st.suspended) out.push(i);
    });
    for (const k of [...this.state.keys()]) if (!keys.has(k)) this.state.delete(k);   // display removed
    return { suspended: out, recheckAt };
  }
}

/** Suspended displays → regions in the overlay's CSS px (overlay origin / dpr). */
export function regionsFor(indices: readonly number[], displays: readonly DisplayInfo[], origin: { x: number; y: number }, dpr: number) {
  return indices.map(i => {
    const r = displays[i].rect;
    return { x: (r[0] - origin.x) / dpr, y: (r[1] - origin.y) / dpr, w: (r[2] - r[0]) / dpr, h: (r[3] - r[1]) / dpr };
  });
}
