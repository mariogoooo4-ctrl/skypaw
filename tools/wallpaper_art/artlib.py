"""
ATMOS original wallpaper art — shared procedural rendering helpers.

Everything here is drawn from scratch with numpy + Pillow (no external images,
fonts, brushes or textures), so the artwork produced by the scene scripts in
this folder is an original work owned by the ATMOS project.

Conventions
  * Images are float32 numpy arrays, shape (H, W, 3), linear-ish 0..1 sRGB values.
  * Masks / alpha are float32 (H, W) arrays in 0..1.
  * All randomness goes through a seeded numpy Generator: re-running a scene
    reproduces the exact same picture.
"""
from __future__ import annotations

import math
import numpy as np
from PIL import Image, ImageDraw

W, H = 3840, 2400  # 16:10 master; covers 3840x2160 and 3840x2400 without upscaling


# ── colour ──────────────────────────────────────────────────────────────────

def hex_rgb(h: str) -> np.ndarray:
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=np.float32)


def mix(a, b, t):
    return a + (b - a) * t


# ── gradients ───────────────────────────────────────────────────────────────

def vertical_gradient(stops: list[tuple[float, str]], h: int = H, w: int = W) -> np.ndarray:
    """stops: [(pos 0..1 top→bottom, '#hex'), …] — smooth (smoothstep) interpolation."""
    ys = np.linspace(0, 1, h, dtype=np.float32)
    pos = np.array([p for p, _ in stops], dtype=np.float32)
    cols = np.stack([hex_rgb(c) for _, c in stops])
    out = np.empty((h, 3), dtype=np.float32)
    for ch in range(3):
        out[:, ch] = np.interp(ys, pos, cols[:, ch])
    return np.broadcast_to(out[:, None, :], (h, w, 3)).copy()


def radial(cx: float, cy: float, rx: float, ry: float | None = None, h: int = H, w: int = W, power: float = 2.0) -> np.ndarray:
    """Soft radial falloff 1 at (cx,cy) → 0 at radius (pixel units)."""
    ry = rx if ry is None else ry
    y, x = np.ogrid[0:h, 0:w]
    d = np.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2).astype(np.float32)
    return np.clip(1 - d, 0, 1) ** power


def glow(cx: float, cy: float, r: float, h: int = H, w: int = W) -> np.ndarray:
    """Exponential bloom, never quite zero (no visible edge)."""
    y, x = np.ogrid[0:h, 0:w]
    d2 = ((x - cx) ** 2 + (y - cy) ** 2).astype(np.float32) / (r * r)
    return np.exp(-d2).astype(np.float32)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


# ── noise ───────────────────────────────────────────────────────────────────

def value_noise(rng: np.random.Generator, cells_x: int, cells_y: int, h: int = H, w: int = W) -> np.ndarray:
    """Smooth 2D value noise in 0..1 (bicubic upsampling of a random grid)."""
    g = rng.random((cells_y + 3, cells_x + 3)).astype(np.float32)
    im = Image.fromarray(g, 'F').resize((w + 2 * w // cells_x, h + 2 * h // cells_y), Image.BICUBIC)
    a = np.asarray(im, dtype=np.float32)
    ox, oy = w // cells_x, h // cells_y
    return np.clip(a[oy:oy + h, ox:ox + w], 0, 1)


def fbm(rng: np.random.Generator, base_cells: int, octaves: int = 5, h: int = H, w: int = W, stretch: float = 1.0) -> np.ndarray:
    """Fractal value noise; stretch > 1 elongates features horizontally (mist, cloud streaks)."""
    out = np.zeros((h, w), dtype=np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        cx = max(2, int(base_cells * (2 ** o) * (w / h) / stretch))
        cy = max(2, int(base_cells * (2 ** o)))
        out += amp * value_noise(rng, cx, cy, h, w)
        tot += amp
        amp *= 0.5
    return out / tot


def noise1d(rng: np.random.Generator, n: int, w: int = W, octaves: int = 6, base: int = 4, persistence: float = 0.5, ridged: bool = False) -> np.ndarray:
    """1D fractal noise, length n samples over the width, values roughly -1..1."""
    xs = np.linspace(0, 1, n, dtype=np.float32)
    out = np.zeros(n, dtype=np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        k = base * (2 ** o)
        pts = rng.uniform(-1, 1, k + 4).astype(np.float32)
        px = np.linspace(-1.5 / k, 1 + 1.5 / k, k + 4)
        # cubic (Catmull-Rom-ish) via interpolation of a densified spline
        v = np.interp(xs, px, pts)
        if k < n // 8:  # smooth the piecewise-linear octave
            r = max(1, int(n / k / 2))
            ker = np.hanning(2 * r + 1).astype(np.float32); ker /= ker.sum()
            v = np.convolve(np.pad(v, r, mode='edge'), ker, mode='valid')
        if ridged:
            v = 1 - 2 * np.abs(v)
        out += amp * v
        tot += amp
        amp *= persistence
    return out / tot


# ── blur (float, large radius) ──────────────────────────────────────────────

def _gauss_kernel(sigma: float) -> np.ndarray:
    r = max(1, int(math.ceil(sigma * 3)))
    x = np.arange(-r, r + 1, dtype=np.float32)
    k = np.exp(-(x * x) / (2 * sigma * sigma)); return k / k.sum()


def blur(a: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian blur of a float (H,W) array; large sigmas run on a downscaled copy."""
    if sigma <= 0.5:
        return a
    h, w = a.shape
    d = max(1, int(sigma / 3))
    small = np.asarray(Image.fromarray(a.astype(np.float32), 'F').resize((max(1, w // d), max(1, h // d)), Image.BOX), dtype=np.float32) if d > 1 else a
    s = sigma / d
    k = _gauss_kernel(s); r = len(k) // 2
    t = np.pad(small, ((0, 0), (r, r)), mode='edge')
    t = np.apply_along_axis(lambda row: np.convolve(row, k, mode='valid'), 1, t)
    t = np.pad(t, ((r, r), (0, 0)), mode='edge')
    t = np.apply_along_axis(lambda col: np.convolve(col, k, mode='valid'), 0, t)
    if d > 1:
        t = np.asarray(Image.fromarray(t.astype(np.float32), 'F').resize((w, h), Image.BICUBIC), dtype=np.float32)
    return t


# ── shapes (anti-aliased by 2x supersampling) ───────────────────────────────

class Mask:
    """2x supersampled drawing surface → float mask at (H, W)."""

    def __init__(self, h: int = H, w: int = W, ss: int = 2):
        self.ss, self.h, self.w = ss, h, w
        self.im = Image.new('L', (w * ss, h * ss), 0)
        self.d = ImageDraw.Draw(self.im)

    def poly(self, pts, fill=255):
        s = self.ss
        self.d.polygon([(x * s, y * s) for x, y in pts], fill=fill)

    def ellipse(self, cx, cy, rx, ry=None, fill=255):
        ry = rx if ry is None else ry; s = self.ss
        self.d.ellipse([(cx - rx) * s, (cy - ry) * s, (cx + rx) * s, (cy + ry) * s], fill=fill)

    def rect(self, x0, y0, x1, y1, fill=255):
        s = self.ss
        self.d.rectangle([x0 * s, y0 * s, x1 * s - 1, y1 * s - 1], fill=fill)

    def line(self, pts, width, fill=255):
        s = self.ss
        self.d.line([(x * s, y * s) for x, y in pts], fill=fill, width=max(1, int(width * s)), joint='curve')

    def get(self) -> np.ndarray:
        return np.asarray(self.im.resize((self.w, self.h), Image.BOX), dtype=np.float32) / 255.0


def ridge_mask(ys: np.ndarray, h: int = H, w: int = W) -> np.ndarray:
    """Mask that is 1 below the curve y = ys[x] (ys has length w), with a 1-px AA edge."""
    yy = np.arange(h, dtype=np.float32)[:, None]
    return np.clip(yy - ys[None, :] + 0.5, 0, 1)


def comp(img: np.ndarray, color, alpha: np.ndarray) -> np.ndarray:
    """Alpha-composite a flat colour (or an (H,W,3) image) over img."""
    a = alpha[..., None]
    c = color if isinstance(color, np.ndarray) and color.ndim == 3 else np.asarray(color, dtype=np.float32)[None, None, :]
    return img * (1 - a) + c * a


def screen(img: np.ndarray, color, amount: np.ndarray) -> np.ndarray:
    c = np.asarray(color, dtype=np.float32)[None, None, :]
    return 1 - (1 - img) * (1 - c * amount[..., None])


def add_light(img: np.ndarray, color, amount: np.ndarray) -> np.ndarray:
    return img + np.asarray(color, dtype=np.float32)[None, None, :] * amount[..., None]


# ── stars ───────────────────────────────────────────────────────────────────

def stars(rng: np.random.Generator, count: int, region_h: float, h: int = H, w: int = W, bright: float = 1.0, density_fn=None) -> np.ndarray:
    """Luminance layer of soft stars (a few with a faint halo) in the top region_h px."""
    m = Mask(h, w, ss=2)
    halo = Mask(h, w, ss=1)
    for _ in range(count):
        x = rng.uniform(0, w); y = rng.uniform(0, region_h) * rng.uniform(0.15, 1) ** 0.6
        if density_fn is not None and rng.random() > density_fn(x, y):
            continue
        mag = rng.random() ** 3
        r = 0.9 + 2.6 * mag
        m.ellipse(x, y, r, fill=int(90 + 165 * mag))
        if mag > 0.9:
            halo.ellipse(x, y, r * 5, fill=int(50 * mag))
    lum = m.get() * bright
    lum += blur(halo.get(), 6) * 0.6 * bright
    return lum


# ── output ──────────────────────────────────────────────────────────────────

def finish(img: np.ndarray, rng: np.random.Generator, grain: float = 0.012, vignette: float = 0.18) -> Image.Image:
    """Vignette, film grain and triangular dither (no banding), → 8-bit RGB."""
    h, w, _ = img.shape
    if vignette:
        y, x = np.ogrid[0:h, 0:w]
        d = np.sqrt(((x - w / 2) / (w * 0.62)) ** 2 + ((y - h / 2) / (h * 0.62)) ** 2).astype(np.float32)
        img = img * (1 - vignette * smoothstep(0.55, 1.25, d))[..., None]
    if grain:
        g = (rng.standard_normal((h, w), dtype=np.float32) * grain)[..., None]
        img = img + g * (0.35 + 0.65 * np.clip(img, 0, 1))  # less grain in deep shadow
    dither = (rng.random((h, w, 3), dtype=np.float32) - rng.random((h, w, 3), dtype=np.float32)) / 255.0
    out = np.clip(img + dither, 0, 1)
    return Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGB')
