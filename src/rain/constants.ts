/**
 * Rain Physics 2.0 — tunables. Units: CSS px, seconds, and a volume unit
 * where 1 ≈ one raindrop.
 *
 * Layering (see simulation.ts / atmosphere.ts):
 *   • Atmospheric rain falls on the desktop layer, BEHIND icons and windows.
 *   • Window water lives only on the top frame (ledge) of each window and moves
 *     sideways along it; it never runs down the client area.
 *   • The taskbar keeps its impact splashes and thin water strip.
 */

/** Ledge / taskbar column size (CSS px). */
export const CELL = 4;

// ── Falling rain (desktop layer) ───────────────────────────────────────────
export const MAX_STREAKS = 320;
/** Volume of one raindrop at dropletSize 50. */
export const DROP_VOLUME = 1;
/** Share of the rain crossing a visible top frame that stays on it. */
export const LEDGE_CATCH = 0.3;
/** Share of the rain crossing the taskbar line that strikes it (impact + water). */
export const TASKBAR_HIT = 0.65;

// ── Water on top frames (ledges) ───────────────────────────────────────────
export const MAX_LEDGE_BEADS = 240;
/** Radius of a droplet of volume v: 1.25·v^(1/3) + 0.35 px (1 → 1.6 px, 27 → 4.1 px). */
export const BEAD_R0 = 1.25;
export const BEAD_R1 = 0.35;
/**
 * Pinning (contact-line hysteresis): a droplet starts to move along the frame
 * only when |driving acceleration| > PIN_ACCEL / r². Small droplets stay put,
 * merged masses move.
 */
export const PIN_ACCEL = 330;
/** Moving droplets keep moving down to this share of the pinning threshold. */
export const KINETIC_SHARE = 0.45;
/** Acceleration per unit of frame slope (px/s²). */
export const SLOPE_ACCEL = 60;
/** Acceleration per px/s of wind (px/s² per px/s). */
export const WIND_ACCEL = 0.15;
/** Velocity damping on the frame (1/s). */
export const LEDGE_DAMP = 1.6;
/** Terminal sideways speed = LEDGE_VMAX · sqrt(vol / 6), clamped (px/s). */
export const LEDGE_VMAX = 70;
export const LEDGE_VMIN = 14;
export const LEDGE_VCAP = 170;
/** Frame shape: dome strength (water runs toward both corners), random tilt and surface roughness. */
export const DOME_SLOPE = 1.0;
export const TILT_RANGE = 0.35;
export const ROUGHNESS = 1.1;
/** Wavelength of the frame roughness (px) — the pockets where small droplets collect. */
export const ROUGH_WAVELENGTH = 44;
/**
 * Largest puddle a frame holds in one place: beyond this the mass overflows
 * downhill (a wide flat puddle cannot stay put on a narrow frame).
 */
export const MAX_MASS = 60;
/** Water a corner holds before a drop detaches and falls. */
export const DRIP_VOLUME = 3.2;
/** Small resting droplets evaporate slowly (volume/s per px² of footprint). */
export const BEAD_EVAP = 0.0035;
/** Wet trace left along the frame where water moved (decay, 1/s). */
export const WET_DECAY = 0.18;

// ── Drips (falling runoff from corners) ────────────────────────────────────
export const MAX_DRIPS = 360;
export const GRAVITY = 980;

// ── Taskbar water ──────────────────────────────────────────────────────────
/** Water a taskbar column holds before it spills off the bar (lost). */
export const TASKBAR_CAP = 9;
export const TASKBAR_EVAP = 0.03;

// ── Visual effects (no volume) ─────────────────────────────────────────────
export const MAX_FX = 220;

// ── Cursor ─────────────────────────────────────────────────────────────────
export const CURSOR_R = 46;
export const CURSOR_MIN_SPEED = 40;
export const CURSOR_STALE_S = 0.15;
