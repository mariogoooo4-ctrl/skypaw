# Skypaw

**Your desktop, in season.** Skypaw is a free app for Windows 11 and macOS (beta) that puts
live weather on your desktop: snow that settles on your windows and the taskbar (sweep it
with the cursor, roll snowballs), rain, autumn leaves, blossom petals, pollen, fireflies and
falling stars, over 46 hand-picked wallpapers in four seasons.

- **Website:** https://mariogoooo4-ctrl.github.io/skypaw/
- **Download:** [latest release](../../releases/latest): `Skypaw-Setup.exe` (Windows 11),
  `Skypaw-Mac.dmg` (macOS 11+, Apple silicon and Intel, beta)

![Skypaw quick controls](website/public/img/app/quick-seasons-800.webp)

## Build

Requirements: Node.js 24, Rust (stable), and on Windows the WebView2 runtime.

```sh
npm ci
npm test              # app unit tests
npm run tauri dev     # run the app
npm run web:dev       # the website, http://127.0.0.1:5190
```

Release builds: see [BUILD.md](BUILD.md) and [RELEASING.md](RELEASING.md).
Public builds (`ATMOS_PUBLIC_BUILD=1`) contain only wallpapers that may be distributed.

## Repository

- `src/`: the interface (React + TypeScript) and the effects engine
- `src-tauri/`: the desktop shell (Rust, Tauri 2), Windows and macOS layers
- `website/`: the website, published with GitHub Pages
- `.github/workflows/`: the website and the release builds

The app and website are © the Skypaw author. No licence is granted to reuse the code,
wallpapers or logo unless stated otherwise. Third-party libraries keep their own licences.
