"""
ATMOS original wallpapers — layered landscape illustrations (procedural).

  morning-mist     mountain valley in morning mist, first amber light on far peaks
  midnight-forest  ancient trees against a glowing violet sky, stars, low mist
  winter-lake      frozen lake under a pale winter sky, snowy pines on the shore

Drawn entirely in code (see artlib.py); no external image data is used.
"""
from __future__ import annotations

import numpy as np
from artlib import (W, H, hex_rgb, mix, vertical_gradient, glow, smoothstep, fbm, noise1d, blur,
                    Mask, ridge_mask, comp, add_light, stars, finish)


def ridge(rng, base, amp, octaves=7, ridged=True, base_freq=3, persistence=0.52):
    n = noise1d(rng, W, octaves=octaves, base=base_freq, persistence=persistence, ridged=ridged)
    n = (n - n.mean()) / (np.abs(n).max() + 1e-6)
    return (base - amp * n).astype(np.float32)


def conifer(m: Mask, x, base_y, h, w_ratio=0.30, tiers=None, rng=None, lean=0.0, trunk=True):
    """Pine silhouette: sharp tip, drooping branch tiers with notches, short trunk; base at base_y."""
    tiers = tiers or max(5, int(h / 34))
    half = h * w_ratio
    top = base_y - h
    crown = h * 0.92
    right, left = [], []
    for i in range(1, tiers + 1):
        t = i / tiers
        y = top + crown * (t ** 0.92)
        wv = half * (0.10 + 0.90 * t) * (rng.uniform(0.82, 1.08) if rng is not None else 1.0)
        wl = half * (0.10 + 0.90 * t) * (rng.uniform(0.82, 1.08) if rng is not None else 1.0)
        dy = crown / tiers
        sway = lean * (1 - t) * h
        right += [(x + wv + sway, y), (x + wv * 0.42 + sway, y - dy * 0.38)] if i < tiers else [(x + wv + sway, y)]
        left += [(x - wl + sway, y), (x - wl * 0.42 + sway, y - dy * 0.38)] if i < tiers else [(x - wl + sway, y)]
    tw = max(1.5, h * 0.022)
    foot = (base_y + 6) if trunk else (top + crown + 2)
    poly = [(x + lean * h, top)] + right + [(x + tw, top + crown), (x + tw, foot), (x - tw, foot), (x - tw, top + crown)] + left[::-1]
    m.poly(poly)


def forest_line(rng, ys, scale, spacing, jitter_y=(10, 40), hmin=70, hmax=190):
    tm = Mask()
    x = -60.0
    while x < W + 60:
        th = rng.uniform(hmin, hmax) * scale
        x0, x1 = int(np.clip(x - th * 0.3, 0, W - 1)), int(np.clip(x + th * 0.3, 0, W - 1)) + 1
        yb = float(ys[x0:x1].max()) + rng.uniform(*jitter_y)  # base below the ridge across the whole crown
        conifer(tm, x, yb, th, rng=rng, lean=rng.uniform(-0.015, 0.015))
        x += rng.uniform(*spacing) * scale
    return tm.get()


def hblur(a, r):
    """Horizontal box blur ×3 (≈ gaussian), radius r px."""
    for _ in range(3):
        c = np.cumsum(np.pad(a, ((0, 0), (r + 1, r)), mode='edge'), axis=1, dtype=np.float32)
        a = (c[:, 2 * r + 1:] - c[:, :-2 * r - 1]) / (2 * r + 1)
    return a


def sunlit(ys, sun_x, yy, sunness, reach=240):
    """Soft light on the slopes that face the sun + a fine rim on the crest (painterly first light)."""
    k = np.hanning(241).astype(np.float32); k /= k.sum()
    sm = np.convolve(np.pad(ys, 120, mode='edge'), k, mode='valid')
    slope = np.gradient(sm)
    xs = np.arange(len(ys), dtype=np.float32)
    facing = np.clip(slope * np.sign(sun_x - xs) * 1.2, 0, 1)
    depth = np.clip(yy - ys[None, :], 0, None)
    face = hblur(facing[None, :] * np.exp(-depth / reach), 60)
    rim = np.exp(-depth / 12.0) * 0.7
    return np.clip(face * 0.8 + rim, 0, 1.2) * (0.3 + 0.7 * sunness[None, :])


# ── Morning Mist ────────────────────────────────────────────────────────────

def morning_mist():
    rng = np.random.default_rng(20261222)
    sun = (2420.0, 930.0)
    img = vertical_gradient([(0.0, '#222b4a'), (0.14, '#3c4468'), (0.28, '#76718f'), (0.36, '#b89aa2'),
                             (0.42, '#e9bf98'), (0.50, '#f8dcb6'), (1.0, '#efdcc6')])
    m = Mask(); m.ellipse(*sun, 58); img = comp(img, hex_rgb('#fff3dc'), m.get())
    img = add_light(img, hex_rgb('#ffc98e'), glow(*sun, 1000) * 0.22)
    img = add_light(img, hex_rgb('#ffe2b8'), glow(*sun, 240) * 0.30)
    # thin high cloud streaks catching the light
    cl = fbm(rng, 3, octaves=6, stretch=7.0)
    yy = np.arange(H, dtype=np.float32)[:, None]
    band = smoothstep(0.10 * H, 0.20 * H, yy) * (1 - smoothstep(0.30 * H, 0.38 * H, yy))
    img = add_light(img, hex_rgb('#ffcfae'), np.clip((cl - 0.52) * 3.2, 0, 1) * band * 0.30)

    xs = np.arange(W, dtype=np.float32)
    sunness = np.exp(-((xs - sun[0]) / 1400.0) ** 2)
    warm, cool = hex_rgb('#f6d8b4'), hex_rgb('#c4c3d6')
    haze = (cool[None, :] * (1 - sunness[:, None]) + warm[None, :] * sunness[:, None])[None, :, :]

    layers = [
        # base, amp, colour, rim light, mist below
        (1150, 330, '#a48ca4', 1.00, 0.42),
        (1380, 240, '#8a7f9e', 0.60, 0.55),
        (1590, 210, '#6f6c8e', 0.28, 0.58),
        (1800, 170, '#4d4f70', 0.12, 0.52),
        (2010, 130, '#33374f', 0.04, 0.40),
        (2280, 90, '#1c2034', 0.0, 0.0),
    ]
    for i, (base, amp, col, light, mist) in enumerate(layers):
        ys = ridge(rng, base, amp, octaves=8, ridged=(i < 4), base_freq=2 + i, persistence=0.48 + 0.03 * i)
        msk = ridge_mask(ys)
        c = np.broadcast_to(hex_rgb(col)[None, None, :], (H, W, 3)).copy()
        c = mix(c, haze, (0.06 + 0.16 * sunness[None, :, None]) * (1 - i / 6))
        if light:
            c = add_light(c, hex_rgb('#ffb877'), sunlit(ys, sun[0], yy, sunness, reach=220 + 40 * i) * light * 0.55)
        tex = fbm(rng, 16, octaves=4)
        c = c * (0.95 + 0.09 * tex)[..., None]
        img = comp(img, c, msk)
        if i == 4:
            img = comp(img, hex_rgb(col), forest_line(rng, ys, 1.0, (16, 44)))
        if i == 5:
            img = comp(img, hex_rgb(col), forest_line(rng, ys, 2.1, (18, 40), jitter_y=(30, 90)))
        if mist:
            prof = smoothstep(base + amp * 0.1, base + amp * 1.0, yy) * (1 - smoothstep(base + amp * 1.5, base + amp * 3.0, yy))
            roll = fbm(rng, 4, octaves=5, stretch=5.0)
            a = np.clip(prof * (0.6 + 1.1 * (roll - 0.5)), 0, 1) * mist
            img = comp(img, haze, a)
    roll = fbm(rng, 3, octaves=5, stretch=4.0)
    low = smoothstep(1700, 2150, yy) * (1 - smoothstep(2250, 2400, yy)) * np.clip(0.15 + (roll - 0.5) * 1.3, 0, 1)
    img = comp(img, haze, low * 0.28)
    img = add_light(img, hex_rgb('#ffcf9a'), glow(*sun, 1900) * 0.06)
    return finish(img, rng, grain=0.010, vignette=0.18)


# ── Midnight Forest ─────────────────────────────────────────────────────────

def midnight_forest():
    rng = np.random.default_rng(1222_2026)
    yy = np.arange(H, dtype=np.float32)[:, None]
    img = vertical_gradient([(0.0, '#05031a'), (0.22, '#110a36'), (0.45, '#2b1764'), (0.58, '#55309a'),
                             (0.66, '#8a5cc4'), (0.72, '#b48ad8'), (0.80, '#5a3a8a'), (1.0, '#120c22')])
    glow_c = (1920.0, 1640.0)
    img = add_light(img, hex_rgb('#b57ee6'), glow(*glow_c, 1700, ) * 0.34)
    img = add_light(img, hex_rgb('#f6dcff'), glow(*glow_c, 560) * 0.30)
    # milky band + stars
    band = fbm(rng, 5, octaves=6)
    xs = np.arange(W, dtype=np.float32)[None, :]
    diag = np.exp(-(((yy - (300 + 0.25 * xs)) / 420.0) ** 2))
    img = add_light(img, hex_rgb('#c9b2ff'), diag * np.clip(band - 0.35, 0, 1) * 0.35 * (1 - smoothstep(900, 1500, yy)))
    st = stars(rng, 2400, 1500, density_fn=lambda x, y: 0.35 + 0.65 * float(np.exp(-(((y - (300 + 0.25 * x)) / 500.0) ** 2))))
    img = add_light(img, hex_rgb('#efe8ff'), st * (1 - smoothstep(800, 1500, yy)))

    haze = hex_rgb('#9a74c8')
    # distant forest layers (conifers), lighter with distance
    for base, amp, col, sc, mist in [(1560, 70, '#4a3480', 0.9, 0.50), (1700, 80, '#2e1f5a', 1.4, 0.42), (1880, 90, '#181033', 2.2, 0.34)]:
        ys = ridge(rng, base, amp, octaves=6, ridged=False, base_freq=3)
        img = comp(img, hex_rgb(col), ridge_mask(ys))
        img = comp(img, hex_rgb(col), forest_line(rng, ys, sc, (14, 40), jitter_y=(10, 40), hmin=110, hmax=300))
        roll = fbm(rng, 3, octaves=5, stretch=5.0)
        prof = smoothstep(base - 40, base + 160, yy) * (1 - smoothstep(base + 260, base + 520, yy))
        img = comp(img, haze, np.clip(prof * (0.5 + (roll - 0.5) * 1.4), 0, 1) * mist)
    # forest floor
    floor = ridge(rng, 2120, 40, octaves=5, ridged=False, base_freq=2)
    img = comp(img, hex_rgb('#0a0716'), ridge_mask(floor))
    # ancient giant conifers framing both sides (they run off the top of the frame)
    giants = Mask()
    for x, h, tiers in [(-140, 2700, 26), (330, 2300, 22), (3560, 2500, 24), (3990, 2800, 27), (3180, 1500, 15)]:
        conifer(giants, x, 2470, h, w_ratio=0.17, tiers=tiers, rng=rng, lean=rng.uniform(-0.01, 0.01))
    tm = giants.get()
    img = comp(img, hex_rgb('#06040e'), tm)
    # starlight / glow catching the needle edges that face the centre
    rim = np.clip(tm - blur(tm, 5), 0, 1)
    img = add_light(img, hex_rgb('#a98ad8'), rim * 0.55 * glow(*glow_c, 2300) * (1 - smoothstep(1500, 1950, yy)))
    # low rolling mist across the floor, glowing toward the centre
    roll = fbm(rng, 3, octaves=6, stretch=6.0)
    low = smoothstep(1900, 2150, yy) * (1 - smoothstep(2300, 2420, yy) * 0.4)
    a = np.clip(low * (0.30 + (roll - 0.5) * 1.3), 0, 1) * (0.45 + 0.55 * glow(*glow_c, 1700))
    img = comp(img, hex_rgb('#b494dc'), a * 0.75)
    # fireflies-free (effects add those); a few floating motes in the mist
    motes = Mask()
    for _ in range(140):
        motes.ellipse(rng.uniform(300, 3540), rng.uniform(1650, 2250), rng.uniform(1.5, 3.5))
    img = add_light(img, hex_rgb('#e8d8ff'), blur(motes.get(), 2.5) * 0.9)
    return finish(img, rng, grain=0.012, vignette=0.28)


# ── Winter Lake ─────────────────────────────────────────────────────────────

def snowy_pines(rng, ys, scale, spacing, jitter_y, hmin, hmax, xs_range=(-60, W + 60), gaps=None):
    """Two masks: pine silhouettes and the snow lying on their branches (+ a snow mound at the foot)."""
    tree, snow, mound = Mask(), Mask(), Mask()
    x = float(xs_range[0])
    while x < xs_range[1]:
        th = rng.uniform(hmin, hmax) * scale
        x0, x1 = int(np.clip(x - th * 0.3, 0, W - 1)), int(np.clip(x + th * 0.3, 0, W - 1)) + 1
        yb = float(ys[x0:x1].max()) + rng.uniform(*jitter_y)
        tiers = max(4, int(th / 70))
        conifer(tree, x, yb, th, rng=rng, tiers=tiers, trunk=False)
        top = yb - th; crown = th * 0.92; half = th * 0.30
        for i in range(1, tiers + 1):
            t = i / tiers
            y = top + crown * (t ** 0.92); dy = crown / tiers
            wv = half * (0.10 + 0.90 * t)
            yt = top + crown * (((i - 1) / tiers) ** 0.92) if i > 1 else top
            lw = wv * rng.uniform(0.55, 0.95); rw = wv * rng.uniform(0.55, 0.95)
            sag = dy * rng.uniform(0.18, 0.30)
            snow.poly([(x - lw, y - dy * 0.12), (x - lw * 0.45, yt + dy * 0.42), (x, yt + dy * 0.12),
                       (x + rw * 0.45, yt + dy * 0.42), (x + rw, y - dy * 0.12),
                       (x + rw * 0.5, y - dy * 0.12 - sag), (x, y - dy * 0.35 - sag), (x - lw * 0.5, y - dy * 0.12 - sag)])
        mound.ellipse(x, yb + 4, th * 0.20, th * 0.05)
        x += rng.uniform(*spacing) * scale
    tm = tree.get()
    return tm, snow.get() * tm, mound.get()


def winter_lake():
    rng = np.random.default_rng(2026_12_22)
    yy = np.arange(H, dtype=np.float32)[:, None]
    xs = np.arange(W, dtype=np.float32)
    shore = 1380.0
    sun = (2700.0, 1040.0)
    sky = vertical_gradient([(0.0, '#5d7394'), (0.18, '#8197b3'), (0.36, '#b7c2d2'), (0.50, '#e6dcd6'),
                             (0.575, '#f3e3d4'), (1.0, '#f3e3d4')])
    sky = add_light(sky, hex_rgb('#fff0dc'), glow(*sun, 650) * 0.20)
    sky = add_light(sky, hex_rgb('#fff8ee'), glow(*sun, 110) * 0.35)
    cl = fbm(rng, 3, octaves=6, stretch=5.0)
    sky = comp(sky, hex_rgb('#eef0f6'), np.clip((cl - 0.55) * 2.5, 0, 1) * (1 - smoothstep(500, 1100, yy)) * 0.35)
    img = sky
    # distant snowy mountains (soft, blue-white) with shaded faces
    for base, amp, col, snowcol, f in [(1150, 260, '#a9b6cb', '#eef2f8', 2), (1270, 170, '#8e9db6', '#dfe6f0', 3)]:
        ys = ridge(rng, base, amp, octaves=8, ridged=True, base_freq=f)
        k = np.hanning(121).astype(np.float32); k /= k.sum()
        slope = np.gradient(np.convolve(np.pad(ys, 60, mode='edge'), k, mode='valid'))
        facing = np.clip(slope * np.sign(sun[0] - xs) * 1.3 + 0.35, 0, 1)
        depth = np.clip(yy - ys[None, :], 0, None)
        snow_amt = hblur(facing[None, :] * np.exp(-depth / 260), 40)
        c = np.broadcast_to(hex_rgb(col)[None, None, :], (H, W, 3)).copy()
        c = mix(c, np.broadcast_to(hex_rgb(snowcol), (H, W, 3)), snow_amt[..., None])
        c = mix(c, np.broadcast_to(hex_rgb('#e9e2e0'), (H, W, 3)), smoothstep(base - amp * 0.2, base + amp * 0.9, yy)[..., None] * 0.55)
        img = comp(img, c, ridge_mask(ys))
    # far shore: forest band
    far = ridge(rng, shore - 70, 26, octaves=6, ridged=False, base_freq=4)
    img = comp(img, hex_rgb('#5f6f80'), ridge_mask(far))
    # snow-covered slope between the far forest and the shore
    img = comp(img, hex_rgb('#e4e9f1'), ridge_mask(far + 30) * smoothstep(shore - 60, shore - 5, yy) * 0.9)
    tm, sn, _ = snowy_pines(rng, far, 0.8, (10, 30), (0, 20), 90, 220)
    img = comp(img, hex_rgb('#4f6070'), tm); img = comp(img, hex_rgb('#d5dde9'), sn * 0.6)
    # mist on the far shore
    img = comp(img, hex_rgb('#e2e2e6'), smoothstep(shore - 200, shore, yy) * (1 - smoothstep(shore, shore + 1, yy)) * 0.35)
    # snowy bank line at the far shore
    bank = ridge(rng, shore, 8, octaves=5, ridged=False, base_freq=6)
    img = comp(img, hex_rgb('#eef2f8'), ridge_mask(bank) * (1 - smoothstep(shore + 14, shore + 26, yy)))
    above = img.copy()

    # frozen lake: mirrored sky + shore, softened, with ice streaks and snow drifts
    lake_rows = np.arange(int(shore) + 10, H)
    src = np.clip((2 * (shore + 10) - lake_rows).astype(int), 0, H - 1)
    refl = above[src].copy()
    for ch in range(3):
        refl[..., ch] = blur(refl[..., ch], 5)
    refl = mix(refl, np.broadcast_to(hex_rgb('#b9c8da'), refl.shape), 0.35)
    lake = img.copy()
    lake[lake_rows] = refl
    ry = yy[lake_rows - 0] if False else np.arange(len(lake_rows), dtype=np.float32)[:, None]
    streak = fbm(rng, 6, octaves=6, stretch=14.0)[lake_rows]
    lake[lake_rows] = add_light(lake[lake_rows], hex_rgb('#ffffff'), np.clip((streak - 0.5) * 1.6, 0, 1) * 0.18)
    drift = fbm(rng, 4, octaves=6, stretch=6.0)[lake_rows]
    persp = smoothstep(0, len(lake_rows), ry)  # more snow on the ice nearer the viewer
    lake[lake_rows] = comp(lake[lake_rows], hex_rgb('#f1f4f9'), np.clip((drift - 0.56 + 0.10 * persp) * 4.0, 0, 1) * 0.85)
    # faint cracks
    cracks = Mask()
    for _ in range(12):
        x0 = rng.uniform(0, W); y0 = rng.uniform(shore + 60, H - 300)
        pts = [(x0, y0)]
        a = rng.uniform(-0.4, 0.4)
        for _ in range(int(rng.integers(5, 12))):
            a += rng.normal(0, 0.5)
            pts.append((pts[-1][0] + np.cos(a) * rng.uniform(40, 160), pts[-1][1] + np.sin(a) * rng.uniform(4, 22)))
        cracks.line(pts, rng.uniform(1.0, 2.2))
    lake = add_light(lake, hex_rgb('#ffffff'), cracks.get() * 0.16)
    # sun glint on the ice
    lake = add_light(lake, hex_rgb('#fff4e4'), glow(sun[0], 2 * shore - sun[1] + 120, 340) * 0.14 * (yy > shore))
    img = lake

    # foreground: snowbank sweeping in from the left, pines left and right
    fg = (2120 + 90 * np.sin(xs / 700.0 + 1.0) + 120 * smoothstep(1200, 2600, xs) - 260 * (1 - smoothstep(0, 1300, xs))).astype(np.float32)
    snowbank = np.broadcast_to(hex_rgb('#f4f6fb'), (H, W, 3)).copy()
    shade = np.clip((yy - fg[None, :]) / 300.0, 0, 1)
    snowbank = mix(snowbank, np.broadcast_to(hex_rgb('#c3cee0'), (H, W, 3)), (fbm(rng, 6, octaves=5) * 0.6 + shade * 0.4)[..., None] * 0.7)
    img = comp(img, snowbank, ridge_mask(fg))
    # soft blue shadow along the top of the bank
    img = comp(img, hex_rgb('#aebcd2'), np.clip(ridge_mask(fg) - ridge_mask(fg + 26), 0, 1) * 0.45)
    lt, ls, lm = snowy_pines(rng, fg, 3.2, (60, 140), (30, 80), 190, 330, xs_range=(-80, 900))
    rt, rs, rm = snowy_pines(rng, fg, 2.6, (70, 150), (40, 90), 170, 300, xs_range=(3150, W + 80))
    for t, sn_, md in ((lt, ls, lm), (rt, rs, rm)):
        img = comp(img, hex_rgb('#1b2d38'), t)
        img = comp(img, hex_rgb('#eef2f8'), sn_ * 0.95)
        pass
    return finish(img, rng, grain=0.009, vignette=0.14)


SCENES = {'morning-mist': morning_mist, 'midnight-forest': midnight_forest, 'winter-lake': winter_lake}
