"""
Render the ATMOS original wallpapers (created 2026-12-22, owned by the project).

Usage:
  python tools/wallpaper_art/render.py               # all scenes
  python tools/wallpaper_art/render.py morning-mist  # one scene
  python tools/wallpaper_art/render.py --out DIR …   # write somewhere else (review copies)

Writes, for each scene:
  src/assets/wallpapers/<file>                       3840x2400 master (JPEG q93 4:4:4, or PNG for pixel art)
  src/assets/wallpapers/previews/<base>.thumb.jpg    960 px  (same settings as tools/make_previews.py)
  src/assets/wallpapers/previews/<base>.preview.jpg  1920 px
Every scene is seeded, so a re-run reproduces the same picture.
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))

from make_previews import save_scaled  # noqa: E402  (same preview settings as TASK 050)
import scenes_landscape  # noqa: E402
import scenes_pixel  # noqa: E402

ROOT = HERE.parent.parent
WALL = ROOT / 'src' / 'assets' / 'wallpapers'

# scene id → (master file name, kind)
OUTPUTS = {
    'morning-mist': ('morning-mist.jpg', 'jpg'),
    'midnight-forest': ('midnight-forest.jpg', 'jpg'),
    'winter-lake': ('winter-lake.jpg', 'jpg'),
    'pixel-night-town': ('pixel-night-town.png', 'png'),
    'cherry-blossom-lake': ('cherry-blossom-lake.png', 'png'),
}
SCENES = {**scenes_landscape.SCENES, **scenes_pixel.SCENES}


def main(argv: list[str]) -> None:
    out_dir = WALL
    if '--out' in argv:
        i = argv.index('--out'); out_dir = Path(argv[i + 1]); del argv[i:i + 2]
    names = argv or list(OUTPUTS)
    prev_dir = out_dir / 'previews'
    prev_dir.mkdir(parents=True, exist_ok=True)
    for name in names:
        t0 = time.time()
        im = SCENES[name]()
        fname, kind = OUTPUTS[name]
        dst = out_dir / fname
        if kind == 'jpg':
            im.save(dst, 'JPEG', quality=93, subsampling=0, optimize=True, progressive=True)
        else:
            im.save(dst, 'PNG', optimize=True)
        base = dst.stem
        for k, wpx in (('thumb', 960), ('preview', 1920)):
            save_scaled(dst, prev_dir / f'{base}.{k}.jpg', wpx)
        print(f'{name}: {im.size[0]}x{im.size[1]} -> {dst} ({dst.stat().st_size // 1024} KB) in {time.time() - t0:.1f}s')


if __name__ == '__main__':
    main(sys.argv[1:])
