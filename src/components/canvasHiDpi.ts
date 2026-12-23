export interface CanvasViewport {
  /** CSS pixel size — all physics and drawing use this coordinate space. */
  w: number;
  h: number;
  dpr: number;
}

/**
 * Render scale of every canvas in this window (performance mode): the backing
 * store is CSS size × devicePixelRatio × renderScale. 1 = full resolution.
 */
let renderScale = 1;
export function setRenderScale(s: number): void { renderScale = Math.min(1, Math.max(0.5, s)); }
export function getRenderScale(): number { return renderScale; }

/**
 * Size the backing store to CSS size × devicePixelRatio and map CSS pixels to
 * it. Idempotent and cheap: call at the start of every frame. setTransform
 * (not scale) is used, so repeated calls can never compound, and resizes or
 * DPI changes (monitor switch, scaling change) are picked up on the next frame.
 */
export function fitCanvasToDisplay(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
): CanvasViewport {
  const dpr = (window.devicePixelRatio || 1) * renderScale;
  const rect = canvas.getBoundingClientRect();
  const pw = Math.max(1, Math.round(rect.width  * dpr));
  const ph = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width  = pw;
    canvas.height = ph;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w: rect.width, h: rect.height, dpr };
}

/** Drop the (potentially 4K-sized) backing store of a disabled effect canvas. */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width  = 1;
  canvas.height = 1;
}
