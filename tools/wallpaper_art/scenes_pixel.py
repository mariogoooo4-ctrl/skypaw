"""
ATMOS original wallpapers — pixel art (procedural).

  pixel-night-town     a quiet town after the rain: neon on wet cobblestones, a lone figure under a streetlamp
  cherry-blossom-lake  a moonlit lake fringed with blossoming cherry trees, petals drifting on still water

Each picture is drawn on a 480x300 pixel canvas, colour-reduced with an 8x8
ordered (Bayer) dither like hand-made pixel art, then scaled ×8 with nearest
neighbour to the 3840x2400 master. Drawn entirely in code; no external images.
"""
from __future__ import annotations

import numpy as np
from PIL import Image, ImageDraw

PW, PH, SCALE = 480, 300, 8

_B2 = np.array([[0, 2], [3, 1]])
def _bayer(n):
    m = _B2
    while m.shape[0] < n:
        m = np.block([[4 * m + 0, 4 * m + 2], [4 * m + 3, 4 * m + 1]])
    return (m + 0.5) / (m.size)
BAYER = _bayer(8).astype(np.float32)


def hx(h):
    h = h.lstrip('#'); return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)], dtype=np.float32)


class Canvas:
    def __init__(self):
        self.c = np.zeros((PH, PW, 3), dtype=np.float32)
        self.yy, self.xx = np.mgrid[0:PH, 0:PW].astype(np.float32)

    def vgrad(self, stops):
        ys = np.arange(PH, dtype=np.float32) / (PH - 1)
        pos = np.array([p for p, _ in stops]); cols = np.stack([hx(c) for _, c in stops])
        g = np.stack([np.interp(ys, pos, cols[:, k]) for k in range(3)], axis=1)
        self.c[:] = g[:, None, :]

    def fill(self, mask, col, a=1.0):
        m = (mask.astype(np.float32) * a)[..., None]
        self.c = self.c * (1 - m) + hx(col)[None, None, :] * m if isinstance(col, str) else self.c * (1 - m) + col * m

    def add(self, col, amount):
        self.c = self.c + hx(col)[None, None, :] * amount[..., None]


def shape(draw_fn) -> np.ndarray:
    """Hard-edged (non anti-aliased) mask drawn with PIL at canvas resolution."""
    im = Image.new('1', (PW, PH), 0)
    draw_fn(ImageDraw.Draw(im))
    return np.asarray(im, dtype=bool)


def rect(x0, y0, x1, y1):
    return shape(lambda d: d.rectangle([x0, y0, x1 - 1, y1 - 1], fill=1))


def poly(pts):
    return shape(lambda d: d.polygon(pts, fill=1))


def disc(cx, cy, r):
    return shape(lambda d: d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=1))


def glow(cv: Canvas, cx, cy, r):
    d2 = ((cv.xx - cx) ** 2 + (cv.yy - cy) ** 2) / (r * r)
    return np.exp(-d2)


def blur_small(a, r):
    """Box blur ×2 on the small canvas (for neon bloom)."""
    for _ in range(2):
        p = np.pad(a, ((r, r), (r, r)), mode='edge')
        c = np.cumsum(np.cumsum(p, 0), 1)
        c = np.pad(c, ((1, 0), (1, 0)))
        k = 2 * r + 1
        a = (c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]) / (k * k)
    return a


def ridge1d(rng, base, amp, n_pts=12, smooth=6):
    xs = np.linspace(0, PW, n_pts)
    ys = base + rng.uniform(-amp, amp, n_pts)
    r = np.interp(np.arange(PW), xs, ys)
    k = np.ones(smooth) / smooth
    return np.convolve(np.pad(r, smooth, mode='edge'), k, mode='same')[smooth:-smooth]


def below(ys):
    return np.arange(PH)[:, None] >= np.round(ys)[None, :]


def finish(cv: Canvas, levels=20) -> Image.Image:
    """Ordered-dither colour reduction (per channel), then ×8 nearest-neighbour."""
    c = np.clip(cv.c, 0, 1)
    th = np.tile(BAYER, (PH // 8 + 1, PW // 8 + 1))[:PH, :PW][..., None]
    q = np.floor(c * (levels - 1) + th) / (levels - 1)
    small = Image.fromarray((np.clip(q, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGB')
    return small.resize((PW * SCALE, PH * SCALE), Image.NEAREST)


# ── Pixel Night Town ────────────────────────────────────────────────────────

def pixel_night_town():
    rng = np.random.default_rng(480300)
    cv = Canvas()
    cv.vgrad([(0, '#070a1c'), (0.30, '#0f1838'), (0.55, '#1d2a56'), (0.70, '#2a3566'), (1, '#0b0f22')])
    # stars between drifting clouds after the rain
    for _ in range(70):
        x, y = rng.integers(0, PW), rng.integers(0, 95)
        cv.c[y, x] = cv.c[y, x] * 0.3 + hx('#c8d4ff') * rng.uniform(0.5, 0.95)
    cl = np.zeros((PH, PW), np.float32)
    for _ in range(9):
        cx, cy, rx = rng.uniform(0, PW), rng.uniform(15, 80), rng.uniform(30, 80)
        cl += np.clip(1 - (((cv.xx - cx) / rx) ** 2 + ((cv.yy - cy) / (rx * 0.16)) ** 2), 0, 1)
    cv.fill(np.clip(cl, 0, 1) > 0.15, '#26325e', 0.55)
    cv.fill(np.clip(cl, 0, 1) > 0.5, '#33407a', 0.45)
    moon = disc(395, 38, 11)
    cv.add('#3a4a8a', glow(cv, 395, 38, 40) * 0.5)
    cv.fill(moon, '#e8ecff'); cv.fill(disc(399, 35, 10) & moon, '#c9d2f2', 0.6)

    # far skyline
    x = 0
    far = np.zeros((PH, PW), bool)
    while x < PW:
        w = int(rng.integers(14, 34)); h = int(rng.integers(40, 95))
        far |= rect(x, 175 - h, x + w, 176)
        if rng.random() < 0.3:
            far |= rect(x + w // 2 - 1, 175 - h - 8, x + w // 2 + 1, 175 - h)
        x += w
    cv.fill(far, '#16204a')
    for _ in range(140):
        wx, wy = int(rng.integers(0, PW)), int(rng.integers(85, 172))
        if far[wy, wx] and far[wy, min(PW - 1, wx + 1)]:
            cv.c[wy, wx:wx + 2] = hx('#f1c46a') * rng.uniform(0.55, 0.9)

    # street-front houses
    ground = 214
    houses = [(-4, 70, 92, '#2a2448', '#3a3060'), (66, 64, 108, '#262d52', '#333d6a'), (130, 74, 84, '#30263f', '#43355a'),
              (204, 58, 118, '#22304f', '#2d3f66'), (262, 80, 96, '#2b2547', '#3b3263'), (342, 66, 112, '#24294d', '#313968'),
              (408, 76, 88, '#2d2440', '#3f3359')]
    lit_windows = []
    neon = []
    for i, (x0, w, h, wall, trim) in enumerate(houses):
        top = ground - h
        body = rect(x0, top, x0 + w, ground)
        cv.fill(body, wall)
        # roof (gabled or flat with cornice)
        if i % 2 == 0:
            roof = poly([(x0 - 3, top), (x0 + w // 2, top - 22), (x0 + w + 3, top)])
            cv.fill(roof, '#141a33'); cv.fill(poly([(x0 - 3, top), (x0 + w // 2, top - 22), (x0 + w // 2, top - 20), (x0, top)]), '#232c52', 0.7)
            cv.fill(rect(x0 + w - 18, top - 20, x0 + w - 12, top - 6), '#141a33')
        else:
            cv.fill(rect(x0 - 2, top - 4, x0 + w + 2, top), trim)
        # rows of windows
        for wy in range(top + 10, ground - 50, 22):
            for wx in range(x0 + 7, x0 + w - 12, 16):
                on = rng.random() < 0.55
                cv.fill(rect(wx - 1, wy - 1, wx + 10, wy + 13), trim)
                cv.fill(rect(wx, wy, wx + 9, wy + 12), '#f3c463' if on else '#121735')
                if on:
                    cv.fill(rect(wx, wy + 8, wx + 9, wy + 12), '#d98f3e', 0.8)
                    cv.fill(rect(wx + 4, wy, wx + 5, wy + 12), '#8a5a2a')
                    lit_windows.append((wx + 4.5, wy + 6))
                else:
                    cv.fill(rect(wx + 4, wy, wx + 5, wy + 12), '#1d2347')
        # shop front at street level
        sx0, sx1 = x0 + 5, x0 + w - 5
        cv.fill(rect(sx0, ground - 28, sx1, ground), '#0e1228')
        shop_on = i in (1, 3, 5)
        if shop_on:
            cv.fill(rect(sx0 + 3, ground - 24, sx1 - 3, ground - 2), '#f0b45a', 0.85)
            cv.fill(rect(sx0 + 3, ground - 10, sx1 - 3, ground - 2), '#c77b35', 0.7)
            lit_windows.append(((sx0 + sx1) / 2, ground - 13))
        # striped awning
        aw = rect(sx0 - 3, ground - 34, sx1 + 3, ground - 28)
        stripes = aw & ((np.arange(PW)[None, :] // 4) % 2 == 0)
        cv.fill(aw, '#7a2b45' if i % 2 else '#2b5a6a'); cv.fill(stripes, '#d9d2e6', 0.55)
    # neon signs (shapes only, no lettering): a heart, a coffee cup, a crescent
    def neon_sign(mask, col):
        cv.fill(mask, col)
        neon.append((mask, col))
    heart = disc(175, 118, 3) | disc(181, 118, 3) | poly([(172, 119), (184, 119), (178, 126)])
    inner = disc(175, 118, 1.6) | disc(181, 118, 1.6) | poly([(174, 119), (182, 119), (178, 123.5)])
    neon_sign(heart & ~inner, '#ff4fa3')
    cup = rect(300, 120, 309, 129) & ~rect(302, 120, 307, 127)
    cup |= rect(309, 122, 312, 123) | rect(311, 122, 312, 127) | rect(309, 126, 312, 127)
    cup |= rect(302, 114, 303, 118) | rect(305, 112, 306, 117)
    neon_sign(cup, '#4ff0ff')
    cres = disc(444, 120, 7) & ~disc(447, 118, 6)
    neon_sign(cres, '#b07dff')
    # brackets for the signs
    for x in (171, 299, 436):
        cv.fill(rect(x - 4, 113, x, 114), '#0d1022')

    # sidewalk + cobblestone road (wet)
    cv.fill(rect(0, ground, PW, ground + 6), '#232847')
    cv.fill(rect(0, ground + 6, PW, ground + 8), '#11152b')
    road = rect(0, ground + 8, PW, PH)
    cv.fill(road, '#141830')
    rows = np.arange(PH)[:, None]; cols = np.arange(PW)[None, :]
    # perspective-ish cobbles: rows get taller toward the viewer
    rel = np.clip(rows - (ground + 8), 0, None).astype(np.float32)
    band = np.floor(np.sqrt(rel * 6.0)).astype(int)
    cw = 6 + band
    off = (band % 2) * (cw // 2)
    edge_v = ((cols + off) % cw) == 0
    edge_h = np.r_[False, np.diff(band, axis=0)[:, 0] != 0][:, None] & np.ones((1, PW), bool)
    cv.fill(road & (edge_v | edge_h), '#0a0d1e', 0.9)
    cv.fill(road & ~(edge_v | edge_h) & (rng.random((PH, PW)) < 0.10), '#1d2240', 0.8)

    # streetlamp + light
    lx, ly = 250, 150
    cv.fill(rect(lx - 1, ly, lx + 1, ground + 4), '#0b0e20')
    cv.fill(rect(lx - 3, ground + 2, lx + 3, ground + 5), '#0b0e20')
    cv.fill(rect(lx - 1, ly - 2, lx + 9, ly), '#0b0e20')
    cv.fill(poly([(lx + 5, ly), (lx + 13, ly), (lx + 11, ly + 5), (lx + 7, ly + 5)]), '#0b0e20')
    cv.fill(rect(lx + 7, ly + 3, lx + 12, ly + 6), '#fff1b0')
    cone = poly([(lx + 8, ly + 6), (lx + 11, ly + 6), (lx + 36, ground + 10), (lx - 17, ground + 10)])
    cv.add('#ffd76a', glow(cv, lx + 9.5, ly + 5, 26) * 0.75)
    cv.add('#ffcf5a', cone.astype(np.float32) * 0.10 * np.clip(1 - (cv.yy - ly) / 90, 0.2, 1))
    cv.add('#ffcf5a', glow(cv, lx + 9, ground + 8, 26) * 0.25)

    # lone figure with an umbrella under the lamp
    fx, fy = 262, ground + 4
    fig = rect(fx - 2, fy - 13, fx + 2, fy - 4) | rect(fx - 2, fy - 4, fx - 1, fy) | rect(fx + 1, fy - 4, fx + 2, fy - 1)
    fig |= rect(fx - 1, fy - 16, fx + 2, fy - 13)
    umb = poly([(fx - 9, fy - 17), (fx - 6, fy - 21), (fx, fy - 23), (fx + 6, fy - 21), (fx + 9, fy - 17)])
    cv.fill(fig, '#06081a'); cv.fill(umb, '#0b0e24'); cv.fill(rect(fx, fy - 17, fx + 1, fy - 12), '#06081a')
    cv.fill(rect(fx - 8, fy - 18, fx + 9, fy - 17) & umb, '#ffd76a', 0.35)

    # neon bloom + light spill on the walls
    for m, col in neon:
        b = blur_small(m.astype(np.float32), 4)
        cv.add(col, b * 1.6)
    for (wx, wy) in lit_windows:
        cv.add('#f0a850', glow(cv, wx, wy, 9) * 0.10)

    # wet reflections: the shop fronts mirror softly near the kerb, every light leaves a broken streak
    src = cv.c.copy()
    rr = np.arange(ground + 8, PH)
    mirror = np.clip(2 * (ground + 7) - rr, 0, PH - 1)
    for j, r in enumerate(rr):
        shift = int(np.round(np.sin(r * 0.45) * 1.0))
        row = np.roll(src[mirror[j]], shift, axis=0)
        fade = 0.45 * np.exp(-(r - ground) / 18.0)
        lum = row.max(axis=1, keepdims=True)
        cv.c[r] = cv.c[r] + row * fade * np.clip((lum - 0.35) * 2.5, 0, 1)
    lights = [(178, '#ff4fa3', 0.55, 3.0), (306, '#4ff0ff', 0.50, 3.0), (444, '#b07dff', 0.45, 3.0), (lx + 9.5, '#ffd76a', 0.75, 4.0)]
    lights += [((x0 + 5 + x0 + w - 5) / 2, '#f0b45a', 0.30, (w - 16) / 2.6) for i, (x0, w, h, wall, trim) in enumerate(houses) if i in (1, 3, 5)]
    for x, col, k, wdt in lights:
        for r in rr:
            dist = (r - ground) / (PH - ground)
            jitter = rng.normal(0, 0.8 + 1.5 * dist)
            br = rng.uniform(0.45, 1.0) * (1 - 0.65 * dist)
            prof = np.exp(-((np.arange(PW) - x - jitter) / (wdt * (1 + 0.6 * dist))) ** 2)
            cv.c[r] = cv.c[r] + hx(col)[None, :] * (prof * br * k)[:, None]
    # a few puddles: bright, still patches of the same light
    for _ in range(7):
        px, py = rng.uniform(20, PW - 20), rng.uniform(ground + 18, PH - 8)
        pw_, ph_ = rng.uniform(16, 38), rng.uniform(2.5, 4.5)
        pm = ((cv.xx - px) / pw_) ** 2 + ((cv.yy - py) / ph_) ** 2 < 1
        cv.c = np.where(pm[..., None], cv.c * 1.35 + hx('#1a2250') * 0.4, cv.c)
    # vignette
    d = np.sqrt(((cv.xx - PW / 2) / (PW * 0.7)) ** 2 + ((cv.yy - PH / 2) / (PH * 0.7)) ** 2)
    cv.c *= (1 - 0.35 * np.clip(d - 0.55, 0, 1))[..., None]
    return finish(cv, levels=18)


# ── Cherry Blossom Lake ─────────────────────────────────────────────────────

def blossom_tree(cv: Canvas, rng, root_x, root_y, height, lean, spread, flip=False):
    """Dark gnarled trunk with limbs, crowned by a dense, softly shaded blossom canopy."""
    trunk = np.zeros((PH, PW), bool)
    tips = []
    def limb(x, y, ang, length, width, depth):
        nonlocal trunk
        steps = max(2, int(length / 2))
        for k in range(steps):
            ang_k = ang + rng.normal(0, 0.07)
            x += np.cos(ang_k) * length / steps; y += np.sin(ang_k) * length / steps
            trunk |= disc(x, y, max(0.6, width * (1 - 0.45 * k / steps)) / 2)
        if depth >= 5 or length < 6:
            tips.append((x, y)); return
        n = 3 if depth < 2 and rng.random() < 0.5 else 2
        for j in range(n):
            d = (-1, 1, 0)[j]
            limb(x, y, ang + d * rng.uniform(0.30, 0.62) + rng.normal(0, 0.08), length * rng.uniform(0.66, 0.82), width * 0.64, depth + 1)
    limb(root_x, root_y, -np.pi / 2 + lean, height * 0.30, 15, 0)
    lit = 1 if not flip else -1  # moon side
    canopy = np.zeros((PH, PW), bool)
    clump = np.zeros((PH, PW), np.float32)
    for x, y in tips:
        for _ in range(4):
            cx, cy, r = x + rng.normal(0, 6), y + rng.normal(0, 4), rng.uniform(7, 12) * spread
            canopy |= disc(cx, cy, r)
            hxc, hyc = cx + 0.35 * r * lit, cy - 0.45 * r  # each clump is lit from the moon side
            d = np.sqrt((cv.xx - hxc) ** 2 + (cv.yy - hyc) ** 2) / (r * 1.25)
            clump = np.maximum(clump, np.clip(1 - d, 0, 1))
    # drooping blossom sprays under the canopy
    for x, y in tips[::2]:
        for k in range(int(rng.integers(3, 8))):
            canopy |= disc(x + rng.normal(0, 3), y + 6 + k * 2.2, rng.uniform(1.5, 3))
    cv.fill(trunk, '#1b1024')
    edge = trunk & ~np.roll(trunk, -lit, axis=1)
    cv.fill(edge, '#40284a', 0.85)
    # shade the canopy: interior toward the moon (up and to the light side) is brightest
    f = canopy.astype(np.float32)
    top = 1 - blur_small(np.roll(f, 7, axis=0), 3)        # nothing above → lit by the moon
    bottom = 1 - blur_small(np.roll(f, -7, axis=0), 3)     # nothing below → shaded underside
    side = 1 - blur_small(np.roll(f, -7 * lit, axis=1), 3)  # edge facing the moon
    sh = 0.40 + 0.26 * top + 0.12 * side - 0.26 * bottom + 0.42 * (clump - 0.45) + rng.uniform(-0.10, 0.10, f.shape)
    ragged = canopy & ~(np.roll(canopy, 1, 0) & np.roll(canopy, -1, 0) & np.roll(canopy, 1, 1) & np.roll(canopy, -1, 1))
    canopy &= ~(ragged & (rng.random((PH, PW)) < 0.45))
    cv.fill(canopy, '#5e2a5e')
    cv.fill(canopy & (sh > 0.42), '#9c4482')
    cv.fill(canopy & (sh > 0.58), '#d06e9f')
    cv.fill(canopy & (sh > 0.72), '#f0a2c6')
    cv.fill(canopy & (sh > 0.84), '#ffd6e8')
    # trunk shows through the canopy here and there
    return canopy


def cherry_blossom_lake():
    rng = np.random.default_rng(3002400)
    cv = Canvas()
    cv.vgrad([(0, '#0a0620'), (0.25, '#1a0e3a'), (0.45, '#33195a'), (0.56, '#4c2a72'), (0.60, '#5c3a80'), (1, '#120a26')])
    moon = (300, 62, 21)
    cv.add('#6a4aa0', glow(cv, moon[0], moon[1], 80) * 0.45)
    cv.add('#c8b8ff', glow(cv, moon[0], moon[1], 34) * 0.35)
    for _ in range(120):
        x, y = rng.integers(0, PW), rng.integers(0, 150)
        if (x - moon[0]) ** 2 + (y - moon[1]) ** 2 < 45 ** 2: continue
        cv.c[y, x] = cv.c[y, x] * 0.3 + hx('#f2e8ff') * rng.uniform(0.45, 1.0)
        if rng.random() < 0.08 and 0 < x < PW - 1 and 0 < y < PH - 1:
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                cv.c[y + dy, x + dx] = cv.c[y + dy, x + dx] * 0.6 + hx('#cfc2ff') * 0.4
    m = disc(*moon)
    cv.fill(m, '#f4f0ff')
    cv.fill(m & disc(moon[0] + 6, moon[1] - 5, 6), '#ddd6f6')
    cv.fill(m & disc(moon[0] - 7, moon[1] + 6, 4), '#ddd6f6')
    cv.fill(m & disc(moon[0] + 3, moon[1] + 9, 3), '#e6e0fa')
    # thin cloud wisps crossing the moon
    for cy, cx, w in ((70, 270, 70), (54, 350, 55), (100, 120, 90)):
        wisp = (((cv.xx - cx) / w) ** 2 + ((cv.yy - cy) / 2.2) ** 2) < 1
        cv.fill(wisp, '#7a62b0', 0.55)

    horizon = 176
    # distant mountains, two ranges
    for base, amp, col in ((150, 22, '#2a1a4c'), (163, 14, '#20143e')):
        ys = ridge1d(rng, base, amp, n_pts=14, smooth=8)
        cv.fill(below(ys) & (cv.yy < horizon), col)
    # far shore with small trees and blossoms
    shore = ridge1d(rng, horizon - 5, 2, n_pts=30, smooth=4)
    cv.fill(below(shore) & (cv.yy < horizon), '#150c2a')
    for _ in range(46):
        x = rng.uniform(0, PW); h = rng.uniform(3, 9)
        col = '#8a3a72' if rng.random() < 0.35 else '#1a0f33'
        cv.fill(disc(x, horizon - 5 - h * 0.6, h * 0.55), col)
    # a small glowing stone lantern on the far right shore
    lx = 232
    cv.fill(rect(lx - 2, horizon - 13, lx + 3, horizon - 5), '#2a2040')
    cv.fill(rect(lx - 4, horizon - 15, lx + 5, horizon - 13), '#3a2c52')
    cv.fill(rect(lx - 1, horizon - 11, lx + 2, horizon - 8), '#ffd08a')
    cv.add('#ffb070', glow(cv, lx + 0.5, horizon - 9.5, 10) * 0.45)
    above = cv.c.copy()

    # still lake: mirror of everything above, darker and cooler; moon path shimmer
    rows = np.arange(horizon, 262)
    for r in rows:
        src_r = 2 * horizon - 1 - r
        if src_r < 0: continue
        shift = int(np.round(np.sin(r * 0.8) * 0.6))
        cv.c[r] = np.roll(above[src_r], shift, axis=0) * 0.62 + hx('#140c30') * 0.25
    cv.c[horizon] = cv.c[horizon] * 0.6 + hx('#a890e0') * 0.3
    for r in rows:
        d = (r - horizon) / (262 - horizon)
        width = 10 + 26 * d
        for _ in range(int(3 + 4 * d)):
            if rng.random() < 0.65:
                x0 = moon[0] + rng.normal(0, width * 0.55); L = rng.uniform(2, 6 + 10 * d)
                seg = (cv.yy[:, 0] == r)[:, None] & (np.abs(cv.xx - x0) < L / 2)
                cv.fill(seg, '#e8e0ff', rng.uniform(0.35, 0.8) * (1 - 0.5 * d))
    # lantern reflection streak
    for r in rows[:40]:
        cv.c[r, lx - 1:lx + 3] += hx('#ffb070') * 0.25 * rng.uniform(0.3, 1)
    # horizontal ripple lines
    for _ in range(40):
        r = int(rng.uniform(horizon + 4, 262)); x0 = rng.uniform(0, PW); L = rng.uniform(6, 30)
        cv.fill((cv.yy == r) & (np.abs(cv.xx - x0) < L / 2), '#5a4690', 0.35)

    # near bank (foreground) with grass and flowers
    bank = ridge1d(rng, 268, 7, n_pts=9, smooth=10)
    bank_m = below(bank)
    cv.fill(bank_m, '#120a22')
    top_edge = bank_m & ~np.roll(bank_m, 1, axis=0)
    cv.fill(top_edge | np.roll(top_edge, 1, axis=0), '#2a1a44')
    for _ in range(220):
        x = int(rng.integers(0, PW)); y0 = int(np.round(bank[x]))
        h = int(rng.integers(2, 6))
        cv.fill(rect(x, y0 - h, x + 1, y0 + 1), '#1e1336')
    for _ in range(70):
        x = int(rng.integers(0, PW)); y = int(rng.integers(int(bank[x]) + 2, PH))
        cv.c[y, x] = hx('#f2a6c8') * rng.uniform(0.5, 0.9)

    # cherry trees fringing the lake: big one left, smaller right
    cl = blossom_tree(cv, rng, 58, 304, 230, 0.16, 1.15)
    cr = blossom_tree(cv, rng, 452, 304, 180, -0.20, 1.0, flip=True)
    cv.add('#ff9fd0', glow(cv, 120, 120, 120) * 0.05)
    # petals drifting across the night and floating on the water
    for _ in range(150):
        x, y = rng.uniform(0, PW), rng.uniform(40, 290)
        c = '#ffc4de' if rng.random() < 0.6 else '#f08ab8'
        cv.c[int(y), int(x)] = hx(c) * rng.uniform(0.6, 1.0)
        if rng.random() < 0.3 and int(x) + 1 < PW:
            cv.c[int(y), int(x) + 1] = hx(c) * 0.6
    for _ in range(60):
        x, y = rng.uniform(0, PW), rng.uniform(horizon + 6, 262)
        cv.c[int(y), int(x)] = hx('#e49ac0') * 0.8
    d = np.sqrt(((cv.xx - PW / 2) / (PW * 0.7)) ** 2 + ((cv.yy - PH / 2) / (PH * 0.7)) ** 2)
    cv.c *= (1 - 0.30 * np.clip(d - 0.55, 0, 1))[..., None]
    return finish(cv, levels=20)


SCENES = {'pixel-night-town': pixel_night_town, 'cherry-blossom-lake': cherry_blossom_lake}
