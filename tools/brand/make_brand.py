"""
ATMOS brand assets from the owner's logo (Frame 2.png, supplied 2026-12-22).

    python -I tools/brand/make_brand.py <path to Frame 2.png>
    python -I tools/brand/make_brand.py --ico        (after `npx tauri icon`)

Writes:
  src-tauri/icons/source/atmos-logo-owner.png   the supplied logo, unchanged (byte-exact copy)
  src-tauri/icons/source/atmos-icon-1024.png    square 1024 px master (transparent padding to square)
  src-tauri/icons/source/atmos-icon-small.png   small-size master: a tight crop of the SAME artwork on the
                                                mascot's face, for 16–32 px where the full logo is illegible
  src/assets/brand/atmos-logo-128.png / -64.png in-app brand mark (sidebar, Quick Controls)
  public/atmos-icon.png                         favicon (128 px)
The Tauri icon set is generated from atmos-icon-1024.png with `npx tauri icon`; `--ico` then rebuilds
icons/icon.ico with the small frames from the small master and the large ones from the full logo.
"""
import io, struct, sys, shutil
from pathlib import Path
from PIL import Image, ImageDraw, ImageEnhance

ROOT = Path(__file__).resolve().parents[2]
SRC_DIR = ROOT / 'src-tauri' / 'icons' / 'source'


def square(im: Image.Image) -> Image.Image:
    s = max(im.size)
    sq = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    sq.paste(im, ((s - im.width) // 2, (s - im.height) // 2), im)
    return sq


def small_master(sq: Image.Image) -> Image.Image:
    s = sq.width
    crop = sq.crop((int(s * 0.27), int(s * 0.29), int(s * 0.79), int(s * 0.81)))
    mask = Image.new('L', crop.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, crop.width - 1, crop.height - 1), radius=crop.width // 5, fill=255)
    out = Image.new('RGBA', crop.size, (0, 0, 0, 0))
    out.paste(ImageEnhance.Contrast(crop.convert('RGB')).enhance(1.35).convert('RGBA'), (0, 0), mask)
    return out.resize((512, 512), Image.LANCZOS)


def write_ico(path: Path, frames: list) -> None:
    """ICO with PNG-compressed entries (Windows Vista+), one per frame."""
    blobs = []
    for im in frames:
        b = io.BytesIO(); im.save(b, 'PNG'); blobs.append((im.width, im.height, b.getvalue()))
    header = struct.pack('<HHH', 0, 1, len(blobs))
    offset = 6 + 16 * len(blobs)
    entries, data = b'', b''
    for w, h, png in blobs:
        entries += struct.pack('<BBBBHHII', w % 256, h % 256, 0, 0, 1, 32, len(png), offset + len(data))
        data += png
    path.write_bytes(header + entries + data)


def main(argv: list) -> None:
    if argv[0] == '--ico':
        full = Image.open(SRC_DIR / 'atmos-icon-1024.png').convert('RGBA')
        small = Image.open(SRC_DIR / 'atmos-icon-small.png').convert('RGBA')
        frames = [(small if n <= 32 else full).resize((n, n), Image.LANCZOS) for n in (16, 20, 24, 32, 40, 48, 64, 256)]
        write_ico(ROOT / 'src-tauri' / 'icons' / 'icon.ico', frames)
        print('icon.ico frames', [f.size[0] for f in frames])
        return
    src = Path(argv[0])
    SRC_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, SRC_DIR / 'atmos-logo-owner.png')
    sq = square(Image.open(src).convert('RGBA'))
    sq.resize((1024, 1024), Image.LANCZOS).save(SRC_DIR / 'atmos-icon-1024.png')
    small_master(sq).save(SRC_DIR / 'atmos-icon-small.png')
    brand = ROOT / 'src' / 'assets' / 'brand'
    brand.mkdir(parents=True, exist_ok=True)
    for n in (128, 64):
        sq.resize((n, n), Image.LANCZOS).save(brand / f'atmos-logo-{n}.png', optimize=True)
    sq.resize((128, 128), Image.LANCZOS).save(ROOT / 'public' / 'atmos-icon.png', optimize=True)
    print('brand assets written')


if __name__ == '__main__':
    main(sys.argv[1:])
