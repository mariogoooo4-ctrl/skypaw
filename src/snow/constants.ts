// Shared constants of the ATMOS snow simulation. All lengths are CSS px,
// all heights are "h-units" (px of snow above the surface base), times in s.

export const COLUMN = 2;                 // heightfield column width
export const FIXED_DT = 1 / 60;          // physics step
export const MAX_SUBSTEPS = 5;           // per rendered frame (spiral-of-death guard)

export const MAX_FLAKES = 500;
export const MAX_LOOSE  = 900;           // grains + powder (mass-carrying loose snow)
export const MAX_BALLS  = 48;            // snowballs + chunks

// Accumulation (values preserved from the original engine)
export const REPOSE      = 0.8;          // angle of repose, as slope per column width
export const ROUNDING    = 0.15;
export const DEPOSITION  = 1.1;
export const DEPO_W      = [0.0625, 0.25, 0.375, 0.25, 0.0625] as const;
export const MELT_BASE   = 0.012;        // per 1/60 s
export const MELT_EXCESS = 0.08;
export const WIN_MAX_FRAC    = 0.03;
export const GROUND_MAX_FRAC = 0.09;
export const LAND_SLACK      = 0.98;     // a column filled to cap × this accepts no new snow (surplus blows off)

// Corners / cornices
export const OVERHANG_COLS   = 5;        // cornice columns beyond each window end (10 px)
export const CORNER_RADIUS   = 8;        // Windows 11 top-corner radius (CSS px, scales with DPI)
export const CORNER_AMP      = 0.55;     // corner mound height boost
export const CORNER_WIND_ASYM = 0.6;     // leeward/windward asymmetry at full wind

// Snow ageing and wind transport
export const COMPACTION_TAU  = 18;       // s for fresh snow to compact
export const SALTATION_RATE  = 0.22;     // fraction of fresh snow moved downwind per s at full wind
export const FINE_PRECIP     = 0.05;     // h-units/s of sub-pixel snowfall at intensity 100 (× exposure)
// Reach of swaying/turbulent flakes under a sheltering ledge (e-folding length,
// px along the ledge). Turbulent lateral dispersion is ~10 % of the fall
// distance; for typical window gaps (100–400 px) that is 10–40 px, so ≈25 px
// at full wind. Straight-line wind transport is handled by the exposure map.
export const DRIFT_BASE_PX   = 10;       // calm
export const DRIFT_WIND_PX   = 15;       // additional reach at full wind

// Particles
export const GRAVITY        = 420;       // snowballs (original value)
export const AIR_DRAG       = 0.998;     // per 1/60 s (original value)
export const LOOSE_GRAVITY  = 900;
export const POWDER_GRAVITY = 120;

// Interaction
export const SETTLE_SPEED   = 140;       // px/s: slower ball contacts settle instead of breaking
export const CHUNK_BREAK_SPEED = 260;
export const AVALANCHE_T    = 0.9;       // relax transfer (h-units) that triggers avalanche spray

export const SURFACE_ID_TASKBAR = -1;
export const SURFACE_ID_GROUND  = -2;
