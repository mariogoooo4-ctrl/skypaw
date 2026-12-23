"""
TASK 050 — pre-rendered wallpaper previews.

The main window and Quick Controls showed wallpapers by their full 4K masters
(PNG/JPEG up to 3840x2400). Chromium decodes an <img> at its natural size, so
every visible card held a ~35 MB bitmap in the renderer. This tool writes two
small JPEGs per wallpaper next to the sources (never upscaled):

  previews/<name>.thumb.jpg    960 px wide   cards, strips, Quick Controls
  previews/<name>.preview.jpg 1920 px wide   Home hero, season cards

Built-in wallpapers: src/assets/wallpapers/*.png|jpg -> src/assets/wallpapers/previews/
Local-only imports:  src/assets/wallpapers/local/*   -> same folder (git-ignored, like the imports)
                     (local imports already have an 800 px .thumb.jpg from import_wallpapers.py)

Usage: python tools/make_previews.py
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BUILTIN = ROOT / 'src' / 'assets' / 'wallpapers'
LOCAL = BUILTIN / 'local'
OUT_BUILTIN = BUILTIN / 'previews'

SIZES = {'thumb': 960, 'preview': 1920}


def save_scaled(src: Path, dst: Path, width: int) -> str:
    with Image.open(src) as im:
        im = im.convert('RGB')
        if im.width > width:
            h = round(im.height * width / im.width)
            im = im.resize((width, h), Image.LANCZOS)
        im.save(dst, 'JPEG', quality=86, optimize=True, progressive=True, subsampling='4:2:0')
        return f'{im.width}x{im.height}'


def run(src_dir: Path, out_dir: Path, kinds: list[str]) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    for src in sorted(src_dir.iterdir()):
        if src.suffix.lower() not in ('.png', '.jpg', '.jpeg') or '.thumb.' in src.name or '.preview.' in src.name:
            continue
        for kind in kinds:
            dst = out_dir / f'{src.stem}.{kind}.jpg'
            dims = save_scaled(src, dst, SIZES[kind])
            print(f'{dst.relative_to(ROOT)}  {dims}  {dst.stat().st_size // 1024} KB  (from {src.stat().st_size // 1024} KB)')


if __name__ == '__main__':
    run(BUILTIN, OUT_BUILTIN, ['thumb', 'preview'])
    if LOCAL.is_dir():
        run(LOCAL, LOCAL, ['preview'])
