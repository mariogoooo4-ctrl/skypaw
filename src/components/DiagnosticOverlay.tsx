/**
 * DiagnosticOverlay — developer canvas showing Z-order, occlusion regions and
 * the visible accumulation band above each window's top edge.
 *
 * Shown only when the "Overlay Diagnostics" toggle (Settings → Developer) is on.
 * That toggle does not exist in production builds.
 */

import { useEffect, useRef, useState } from 'react';
import type { OccludedWindow } from '../data/occlusion';
import type { TrackedWindow } from '../hooks/useWindowTracker';
import { fitCanvasToDisplay } from './canvasHiDpi';

interface Props {
  windows: OccludedWindow[];
  /** Raw tracker list, used to show occluder-only (ATMOS) windows. */
  allWindows: TrackedWindow[];
}

// Hue rotates with z-order: 0=frontmost (red), deeper = cyan/green
function zOrderColor(z: number, alpha = 0.55): string {
  const hue = (z * 37) % 360;
  return `hsla(${hue}, 90%, 60%, ${alpha})`;
}

export default function DiagnosticOverlay({ windows, allWindows }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [resizeTick, setResizeTick] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const obs = new ResizeObserver(() => setResizeTick(t => t + 1));
    obs.observe(canvas);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const { w: cw, h: ch, dpr } = fitCanvasToDisplay(canvas, ctx);
    ctx.clearRect(0, 0, cw, ch);

    const occluders = allWindows.filter(w => w.occluderOnly);
    for (const o of occluders) {
      ctx.save();
      ctx.strokeStyle = 'rgba(200,200,200,0.8)';
      ctx.setLineDash([2, 6]);
      ctx.strokeRect(o.left / dpr, o.top / dpr, (o.right - o.left) / dpr, (o.bottom - o.top) / dpr);
      ctx.font = 'bold 11px monospace';
      ctx.fillStyle = 'rgba(220,220,220,0.95)';
      ctx.fillText(`[${o.zOrder}] Skypaw (occluder only)`, o.left / dpr + 4, o.top / dpr + 28);
      ctx.restore();
    }

    for (const win of windows) {
      const wl = win.left   / dpr;
      const wt = win.top    / dpr;
      const ww = (win.right  - win.left)  / dpr;
      const wh = (win.bottom - win.top)   / dpr;
      const color = zOrderColor(win.zOrder);

      // Full window rect (dim)
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.globalAlpha = 0.35;
      ctx.strokeRect(wl, wt, ww, wh);
      ctx.restore();

      // Occluded overlay
      if (win.fullyOccluded) {
        ctx.save();
        ctx.fillStyle = 'rgba(255,60,60,0.12)';
        ctx.fillRect(wl, wt, ww, wh);
        ctx.restore();
      }

      // Visible rects (solid, brighter)
      for (const vr of win.visibleRects) {
        ctx.save();
        ctx.strokeStyle = zOrderColor(win.zOrder, 0.9);
        ctx.lineWidth = 1.5;
        ctx.setLineDash([]);
        ctx.fillStyle = zOrderColor(win.zOrder, 0.08);
        ctx.fillRect(vr.x, vr.y, vr.w, vr.h);
        ctx.strokeRect(vr.x, vr.y, vr.w, vr.h);
        ctx.restore();
      }

      // Visible accumulation band above the top edge (where snow / leaves may draw)
      for (const er of win.edgeRects) {
        ctx.save();
        ctx.fillStyle = 'rgba(80,230,140,0.10)';
        ctx.fillRect(er.x, er.y, er.w, er.h);
        ctx.restore();
      }

      // Z-order badge + title
      ctx.save();
      ctx.font = 'bold 11px monospace';
      ctx.fillStyle = zOrderColor(win.zOrder, 1);
      ctx.globalAlpha = 0.95;
      const label = `[${win.zOrder}] ${win.title.slice(0, 32)}${win.title.length > 32 ? '…' : ''}`;
      ctx.fillText(label, wl + 4, wt + 14);
      ctx.restore();
    }

    // Info panel (top, right of the Snow HUD so the two never overlap)
    const px = 300;
    ctx.save();
    ctx.fillStyle = 'rgba(10,15,25,0.72)';
    ctx.fillRect(px, 4, 300, 20 + windows.length * 14);
    ctx.font = '10px monospace';
    ctx.fillStyle = '#8ecfff';
    const occZ = occluders.map(o => `z${o.zOrder}`).join(',') || 'none';
    ctx.fillText(`Skypaw DIAG — ${windows.length} surfaces · occluders ${occZ}`, px + 6, 18);
    for (let i = 0; i < windows.length; i++) {
      const w = windows[i];
      const visCount = w.visibleRects.length;
      const status = w.fullyOccluded
        ? '⬛occluded'
        : `${visCount} vis rect${visCount !== 1 ? 's' : ''}${w.edgeHidden ? ' · edge hidden' : ''}`;
      ctx.fillStyle = zOrderColor(w.zOrder, 1);
      ctx.fillText(`z${w.zOrder} ${w.className.slice(0, 18).padEnd(18)} ${status}`, px + 6, 32 + i * 14);
    }
    ctx.restore();
  }, [windows, allWindows, resizeTick]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute', inset: 0,
        width: '100%', height: '100%',
        pointerEvents: 'none',
        display: 'block',
        zIndex: 99999,
      }}
    />
  );
}
