"""ATMOS wallpaper import (TASK 047). Run: python tools/import_wallpapers.py

For each entry of IMPORTS:
  1. copy the original file byte-for-byte to assets/wallpapers/incoming/<original name>
     (never modified; sha256 recorded) — preserves all embedded source information
     (XMP, C2PA content credentials);
  2. write the display master src/assets/wallpapers/local/<id>.<ext>:
     - an original that already fits (does not exceed what is needed to COVER a
       3840x2400 screen) is copied unchanged (no recompression);
     - a larger original is downscaled with Lanczos to the smallest size that
       still covers 3840x2400 (never upscaled), saved as JPEG q95 4:4:4 with its
       EXIF/XMP kept;
  3. write an 800 px wide thumbnail src/assets/wallpapers/local/<id>.thumb.jpg (q84).
Both output folders are git-ignored (licences unverified; local-only).
"""
import hashlib, json, os, shutil, sys
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DL = os.path.join(os.path.expanduser('~'), 'Downloads')
INCOMING = os.path.join(ROOT, 'assets', 'wallpapers', 'incoming')
LOCAL = os.path.join(ROOT, 'src', 'assets', 'wallpapers', 'local')
COVER = (3840, 2400)
IMPORTS = [
  ('island-lighthouse', 'lighthouse-on-the-island-at-night_5376x3072_likeapic.com.jpg'),
  ('neon-highway', 'city-highway-at-night-top-view_5120x2880_likeapic.com.jpg'),
  ('rio-sunset', 'christ-redeemer-at-sunset-view_3840x2160_likeapic.com.jpg'),
  ('christmas-aurora', 'snowy-christmas-village-under-aurora_8360x4705_likeapic.com.jpg'),
  ('snowy-street', 'a-cozy-snowcovered-street_8000x5474_likeapic.com.jpg'),
  ('winter-village', 'c5aec4be-de77-4bf8-9bef-30cb222faccc.png'),
  ('spring-garden-cottage', '8106a090-ebd8-4ebe-9721-c4b2feab8c4a.png'),
  ('summer-campfire', 'd3e61eff-85c4-4c68-9b6c-9c66fae8ca0e.png'),
  ('autumn-rain-cottage', 'de5f194b-5fef-4a99-94bc-f1678c96eb09.png'),
]

def sha(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''): h.update(b)
    return h.hexdigest()

def main():
    os.makedirs(INCOMING, exist_ok=True); os.makedirs(LOCAL, exist_ok=True)
    out = []
    for wid, name in IMPORTS:
        src = os.path.join(DL, name)
        if not os.path.exists(src):
            print('MISSING (skipped):', name); continue
        orig = os.path.join(INCOMING, name)
        if not os.path.exists(orig) or sha(orig) != sha(src): shutil.copy2(src, orig)
        im = Image.open(orig); w, h = im.size
        s = max(COVER[0] / w, COVER[1] / h)
        ext = os.path.splitext(name)[1].lower().replace('.jpeg', '.jpg')
        disp = os.path.join(LOCAL, wid + ext)
        if s >= 1:
            shutil.copy2(orig, disp); dw, dh, mode = w, h, 'original (unchanged)'
        else:
            dw, dh = max(COVER[0], round(w * s)), max(COVER[1], round(h * s))
            disp = os.path.join(LOCAL, wid + '.jpg')
            r = im.convert('RGB').resize((dw, dh), Image.LANCZOS)
            kw = dict(quality=95, subsampling=0, optimize=True, progressive=True)
            if im.info.get('exif'): kw['exif'] = im.info['exif']
            if im.info.get('xmp'): kw['xmp'] = im.info['xmp']
            if im.info.get('icc_profile'): kw['icc_profile'] = im.info['icc_profile']
            r.save(disp, 'JPEG', **kw); mode = 'downscaled to cover 3840x2400 (Lanczos, JPEG q95 4:4:4)'
        tw = 800; th = round(h * tw / w)
        thumb = os.path.join(LOCAL, wid + '.thumb.jpg')
        im.convert('RGB').resize((tw, th), Image.LANCZOS).save(thumb, 'JPEG', quality=84, optimize=True, progressive=True)
        out.append(dict(id=wid, original=name, originalPath='assets/wallpapers/incoming/' + name, sha256=sha(orig),
                        originalSize=[w, h], originalBytes=os.path.getsize(orig), display=os.path.basename(disp),
                        displaySize=[dw, dh], displayBytes=os.path.getsize(disp), displayMode=mode,
                        thumb=os.path.basename(thumb), thumbBytes=os.path.getsize(thumb)))
        print(wid, (w, h), '->', (dw, dh), mode, os.path.getsize(disp) // 1024, 'KB; thumb', os.path.getsize(thumb) // 1024, 'KB')
    with open(os.path.join(ROOT, 'assets', 'wallpapers', 'import_manifest.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(out, f, indent=2); f.write('\n')

if __name__ == '__main__': main()
