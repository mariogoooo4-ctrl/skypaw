/**
 * FrameScheduler — ONE animation loop per rendering surface (window).
 *
 * Every effect in a window subscribes here instead of running its own
 * requestAnimationFrame chain. The scheduler:
 *   • calls subscribers once per frame with the elapsed time (seconds);
 *   • caps the frame rate (performance mode: 30 / 60 / display rate);
 *   • drops to a low-frequency timer when every subscriber reports 'idle'
 *     (nothing visible changes: e.g. everything suspended and settled), and
 *     returns to full rate on wake() or when any subscriber becomes active;
 *   • stops completely when it has no subscribers (no loop, no timer);
 *   • runs "slow" subscribers (setSlow) at a lower rate (options.slowFps):
 *     slow-moving effects such as fireflies or pollen look the same at 30 fps,
 *     and every skipped draw is a frame the compositor does not have to make;
 *   • pauses completely (setPaused) while the screen is off or locked, and
 *     resumes with a normal first step instead of one huge time jump.
 * Pure TypeScript with injectable timing functions, so it is unit-tested.
 */

export type FrameStatus = 'active' | 'idle';
/** dt in seconds since this subscriber's previous call; now in ms. */
export type FrameCallback = (dt: number, now: number) => FrameStatus;

export interface SchedulerClock {
  now(): number;
  requestFrame(cb: (t: number) => void): number;
  cancelFrame(id: number): void;
  setTimer(cb: () => void, ms: number): number;
  clearTimer(id: number): void;
}

export interface SchedulerOptions {
  /** Max frames per second (0 = display rate). */
  fpsCap: number;
  /** Frequency while every subscriber is idle (Hz). */
  idleHz: number;
  /** Consecutive all-idle frames before entering idle mode. */
  idleAfterFrames: number;
  /** Max frames per second of subscribers marked slow (0 = same as fpsCap). */
  slowFps?: number;
}

export const DEFAULT_SCHEDULER: SchedulerOptions = { fpsCap: 60, idleHz: 4, idleAfterFrames: 30, slowFps: 0 };

interface Sub { cb: FrameCallback; last: number; status: FrameStatus; slow: boolean }

export interface SchedulerStats { frames: number; idleTicks: number; subscribers: number; mode: 'stopped' | 'frame' | 'idle' | 'paused' }

/**
 * Is a capped callback due at time t (ms)? A display frame that arrives up to
 * 2 ms early still counts, so a 30 fps cap on a 60 Hz display runs every second
 * frame instead of every third.
 */
export function frameDue(t: number, last: number, fps: number): boolean {
  return !(fps > 0) || last <= 0 || t - last >= 1000 / fps - 2;
}

export class FrameScheduler {
  private readonly clock: SchedulerClock;
  private opts: SchedulerOptions;
  private readonly subs = new Map<string, Sub>();
  private rafId = 0;
  private timerId = 0;
  private mode: 'stopped' | 'frame' | 'idle' = 'stopped';
  private paused = false;
  private idleRun = 0;
  private lastTick = 0;
  /** Tick counters (diagnostics / tests). */
  readonly stats = { frames: 0, idleTicks: 0 };
  // Bound once: no per-frame closure allocation.
  private readonly onFrame = (t: number) => this.tick(t, false);
  private readonly onTimer = () => this.tick(this.clock.now(), true);

  constructor(clock: SchedulerClock, opts: SchedulerOptions = DEFAULT_SCHEDULER) {
    this.clock = clock;
    this.opts = { ...opts };
  }

  setOptions(p: Partial<SchedulerOptions>): void {
    this.opts = { ...this.opts, ...p };
    if (this.mode !== 'stopped') this.wake();
  }
  get options(): Readonly<SchedulerOptions> { return this.opts; }

  /** Register a frame callback. Returns the unsubscribe function. */
  subscribe(id: string, cb: FrameCallback): () => void {
    this.subs.set(id, { cb, last: -1, status: 'active', slow: false });
    this.wake();
    return () => {
      const s = this.subs.get(id);
      if (s && s.cb === cb) this.subs.delete(id);
      if (this.subs.size === 0) this.stop();
    };
  }

  /**
   * Mark a subscriber slow: it is called at most options.slowFps times per
   * second (when slowFps is 0 or above the frame cap, at the normal rate). Cheap;
   * may be called every frame by the subscriber itself.
   */
  setSlow(id: string, slow: boolean): void {
    const s = this.subs.get(id);
    if (s) s.slow = slow;
  }

  /**
   * Stop every loop and timer (screen off / session locked) and restart on
   * resume. Subscribers stay registered; their first frame after the pause gets
   * a normal dt, so simulations continue where they stopped.
   */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) { this.stop(); return; }
    for (const s of this.subs.values()) { s.last = -1; s.status = 'active'; }
    this.lastTick = 0;
    this.wake();
  }
  get isPaused(): boolean { return this.paused; }

  /** Something changed (settings, windows, cursor…): run at full rate again. */
  wake(): void {
    if (this.subs.size === 0 || this.paused) return;
    this.idleRun = 0;
    if (this.mode === 'frame') return;
    if (this.timerId) { this.clock.clearTimer(this.timerId); this.timerId = 0; }
    this.mode = 'frame';
    this.rafId = this.clock.requestFrame(this.onFrame);
  }

  getStats(): SchedulerStats {
    return { frames: this.stats.frames, idleTicks: this.stats.idleTicks, subscribers: this.subs.size, mode: this.paused ? 'paused' : this.mode };
  }

  private stop(): void {
    if (this.rafId) { this.clock.cancelFrame(this.rafId); this.rafId = 0; }
    if (this.timerId) { this.clock.clearTimer(this.timerId); this.timerId = 0; }
    this.mode = 'stopped';
    this.idleRun = 0;
  }

  private tick(t: number, fromTimer: boolean): void {
    if (fromTimer) this.timerId = 0; else this.rafId = 0;
    if (this.subs.size === 0 || this.paused) { this.stop(); return; }
    // Frame-rate cap: skip display frames that come too early.
    const cap = this.opts.fpsCap;
    if (!fromTimer && !frameDue(t, this.lastTick, cap)) {
      this.rafId = this.clock.requestFrame(this.onFrame);
      return;
    }
    this.lastTick = t;
    if (fromTimer) this.stats.idleTicks++; else this.stats.frames++;
    // Slow subscribers: their own lower cap (never above the window cap).
    const slowFps = this.opts.slowFps ?? 0;
    const slowCap = slowFps > 0 && (cap <= 0 || slowFps < cap) ? slowFps : 0;
    let anyActive = false;
    for (const s of this.subs.values()) {
      if (s.slow && slowCap > 0 && !fromTimer && s.last >= 0 && !frameDue(t, s.last, slowCap)) {
        // Not due yet: its canvas keeps the last frame; an active one keeps the loop running.
        if (s.status === 'active') anyActive = true;
        continue;
      }
      const dt = s.last < 0 ? 1 / 60 : Math.max(0, (t - s.last) / 1000);
      s.last = t;
      s.status = s.cb(dt, t);
      if (s.status === 'active') anyActive = true;
    }
    if (this.subs.size === 0 || this.paused) { this.stop(); return; }   // a callback unsubscribed everything / paused
    if (anyActive) this.idleRun = 0; else this.idleRun++;
    if (this.idleRun >= this.opts.idleAfterFrames) {
      // Nothing visible changes: poll slowly until something wakes us.
      this.mode = 'idle';
      this.timerId = this.clock.setTimer(this.onTimer, 1000 / Math.max(0.5, this.opts.idleHz));
    } else {
      if (this.mode === 'idle') this.idleRun = 0;
      this.mode = 'frame';
      this.rafId = this.clock.requestFrame(this.onFrame);
    }
  }
}

/** Browser clock (requestAnimationFrame + setTimeout). */
export const browserClock: SchedulerClock = {
  now: () => performance.now(),
  requestFrame: cb => requestAnimationFrame(cb),
  cancelFrame: id => cancelAnimationFrame(id),
  setTimer: (cb, ms) => window.setTimeout(cb, ms) as unknown as number,
  clearTimer: id => window.clearTimeout(id),
};

let shared: FrameScheduler | null = null;
/** The window's single scheduler (created on first use). */
export function getScheduler(): FrameScheduler {
  if (!shared) shared = new FrameScheduler(browserClock);
  return shared;
}
