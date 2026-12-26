# Skypaw on macOS

One download, `Skypaw-Mac.dmg`: a universal `Skypaw.app` (Apple silicon and Intel), macOS 11
Big Sur or later, ad-hoc signed, free. Open the disk image, drag Skypaw into Applications.

**Status: compiles for `aarch64-apple-darwin` and `x86_64-apple-darwin`, not yet run on a Mac.**
Everything below marked *unverified* needs a first run on real hardware (see the checklist at
the end). Windows behaviour is unchanged: every Mac code path sits behind
`#[cfg(target_os = "macos")]`, the Windows strings are the 1.0 strings (`src/data/platform.ts`),
and `tauri.conf.json` still builds NSIS + MSI.

## What works on a Mac, feature by feature

| Feature | Windows | macOS | Code |
|---|---|---|---|
| Animated wallpaper layer (`atmos-desktop`) | WorkerW child | Borderless window at desktop level + 1 (above the system picture, below the icons at +20), all Spaces, stationary, out of Cmd-Tab and Mission Control, ignores the mouse, covers the primary screen | `macos.rs` `make_desktop_layer` |
| Weather overlay (`atmos-overlay`) | top-most layered window | `NSFloatingWindowLevel` (3): above normal windows, below the Dock (20), menu bar (24), menus and alerts. All Spaces, beside full-screen apps (`fullScreenAuxiliary`), transparent, no shadow, click-through | `make_overlay` |
| Quick Controls | top-most | floating + 1, never takes key focus (`orderFrontRegardless`) | `make_quick_controls` |
| Window tracker (snow on windows) | EnumWindows + WinEvent hooks | `CGWindowListCopyWindowInfo(OnScreenOnly, ExcludeDesktopElements)`, layer 0 only, polled (50 ms for 1 s after a change, else 200 ms). Same JSON, `title` always empty | `macos.rs` tracker, `mac_logic.rs` |
| Ground (where snow lands) | taskbar | the Dock when it is at the bottom and visible, as wide as the Dock itself (centred; the width comes from the Dock's settings and the running apps, calibrated in `lab/mac`). A side or auto-hidden Dock gives no ground; snow falls off the bottom | `mac_logic::dock_ground`, `dock_width` |
| Cursor play | GetCursorPos / GetAsyncKeyState | `NSEvent.mouseLocation` (flipped), `pressedMouseButtons`; desk = no window under the cursor | `cursor_physical`, `desktop_at` |
| System wallpaper (read, for the rain layer) | SPI_GETDESKWALLPAPER | `NSWorkspace.desktopImageURLForScreen` + options (fill / fit / stretch / center) | `system_wallpaper.rs` |
| Weather | WinHTTP | `NSURLSession` with the same User-Agent rule (MET Norway) | `weather_http.rs` |
| Pause on lock / display sleep | WTS + power notifications | polled: `CGSessionCopyCurrentDictionary` (locked, fast user switch), `CGDisplayIsAsleep` | `power_state.rs` |
| Start at login | HKCU Run key | LaunchAgent `~/Library/LaunchAgents/com.atmos.desktop.plist` (RunAtLoad, Aqua sessions, no KeepAlive). **Off by default**; refused while Skypaw runs from the disk image or a translocated copy | `autostart.rs` |
| Tray | notification area, left click opens | menu bar icon; a click opens the menu (Mac convention). Clicking the Dock icon reopens the main window | `lib.rs` |
| Wording | unchanged | "Open Skypaw at login", "menu bar", "macOS", "Drag a newer Skypaw into Applications" | `src/data/platform.ts` |

**No permissions are asked for.** The tracker reads only window bounds, owner and layer
(no titles, so no Screen Recording prompt); the cursor is read with `NSEvent` (no Accessibility
prompt); the wallpaper URL is public API.

**System wallpaper is read, never set**, on both systems: the Windows build does not change the
OS wallpaper either. Skypaw draws its looks in its own desktop-level window and "Give the desktop
back" closes that window, so the user's picture is back with nothing to restore.

## Found on a real Mac (GitHub macOS 15 runners, `lab/mac`)

`lab/mac` builds Skypaw on a GitHub macOS runner, measures the Dock through Accessibility (the
runner allows it; Skypaw itself never asks), runs Skypaw with `SKYPAW_LAB=1`, drives the mouse
with synthetic events and takes screenshots. It lives on the public repo's `mac-lab` branch
(results on `mac-lab-results-*`); `lab/` is never exported to `master`.

- **Cursor play did nothing.** WebKit reports `window.screenTop` from the bottom of the primary
  screen: the full-screen overlay reads 768 on a 768-point screen, so every cursor sample landed
  a screen height above the snow. `src/data/screenOrigin.ts` converts it.
- **The Dock's window covers the whole screen** (owner "Dock", layer 20), so the snow lay in a
  full-width band like a Windows taskbar. The width now comes from `com.apple.dock` (tile size,
  pinned apps, folders, recents) and the running apps: pitch = tile size × 17/16 rounded to even,
  a divider 0.45 pitch, 3 points at each end, and a Dock too wide for the screen shrinks to leave
  about 0.79 pitch free at each side. Within 2.5 points of the Accessibility frame at every size
  measured. Minimized windows are not counted (not readable without Accessibility).
- **The snow floated above the Dock and ended in a wall.** The Dock's glass starts 5 points
  below its Accessibility frame, so the ground now sits 1 point below the visible frame. The
  Dock stands free, so its drift thins out toward both ends (`surface::taperEnds`: a
  smoothstep from the full drift to a 2.5-point rounded tip, never steeper than snow holds)
  and the drawn layer follows the glass down its rounded corners.
- **Quick Controls took two clicks.** The first click on a window that is not key only focused
  it; `accept_first_mouse` fixes that. Its panel also closes on a press outside it (Rust watches
  the button in the cursor poll), as a Mac popover does.
- Window titles are readable on the runner because it grants Screen Recording; Skypaw still never
  reads them.

## Deliberate differences

- **Menu bar is not a ground.** Snow falls downwards and the overlay sits under the menu bar,
  so nothing could settle on it.
- **Primary display only**, as on Windows 1.0. Coordinates use the primary screen's scale; a
  secondary screen with a different scale may place windows slightly off (*unverified*).
- **Regular app with a Dock icon** (not an accessory app), so Cmd-Tab and the Dock reopen it.
- **Fill colour** of the system wallpaper is not read (black is used behind "fit").
- **Battery / Low Power Mode** are not read; only lock and display sleep pause effects.
- **HEIC dynamic wallpapers**: the file is passed to the WebView with `image/heic`; WebKit shows
  HEIC on macOS 14+, older systems show no picture behind the rain (*unverified*).

## Building

On a Mac (Xcode Command Line Tools, Rust, Node 22.18+):

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm ci
ATMOS_PUBLIC_BUILD=1 npm run tauri build -- --target universal-apple-darwin --bundles app,dmg
pwsh scripts/check-public-build.ps1 -Binary src-tauri/target/universal-apple-darwin/release/atmos
```

`src-tauri/tauri.macos.conf.json` is merged only on macOS: `app` + `dmg`, minimum 11.0, ad-hoc
signing (`"-"`, required for Apple silicon to run it), hardened runtime, DMG window layout.
`src/assets/wallpapers/local/` is git-ignored (licence-unverified local pictures); public builds
never include it, so a fresh clone builds the public app.

On CI the DMG is built with `CI=true`, so Tauri skips the Finder AppleScript that arranges the
window: the image still has the app and an Applications link, just not the tidy layout.

**Checking from Windows.** `cargo check --target aarch64-apple-darwin` stops at
`objc2-exception-helper` (pulled in by wry's `exception` feature): its build script compiles a
small Objective-C file with `cc` and needs clang plus the macOS SDK. That is expected off a Mac
and is not worked around in the repo. For a type check only, the crate's own docs.rs switch
skips that C file:

```sh
DOCS_RS=1 cargo check --target aarch64-apple-darwin   # also x86_64-apple-darwin, --tests
```

## Gatekeeper (no Apple Developer ID yet)

The app is ad-hoc signed, not notarized. First launch on macOS 15 Sequoia:

1. Open `Skypaw-Mac.dmg`, drag **Skypaw** into **Applications**, open it from Applications.
2. macOS says it cannot verify that Skypaw is free of malware. Click **Done** (not Move to Bin).
3. Open **System Settings → Privacy & Security**, scroll to Security: "Skypaw was blocked…",
   click **Open Anyway**, confirm with your password or Touch ID, then **Open**.
4. From then on it opens normally. (macOS 14 and older: Control-click the app → **Open** → **Open**.)

Terminal alternative: `xattr -dr com.apple.quarantine /Applications/Skypaw.app`.

### With a Developer ID ($99/year Apple Developer Program)

- Set `bundle.macOS.signingIdentity` to the "Developer ID Application: …" certificate (import it
  in CI from a base64 `.p12` secret), keep `hardenedRuntime: true`.
- Notarize: set `APPLE_ID`, `APPLE_PASSWORD` (app-specific) and `APPLE_TEAM_ID` (or an App
  Store Connect API key) in the macOS job; `tauri build` notarizes and staples the app and DMG.
- Result: no Gatekeeper warning, a double-click just opens it, and macOS stops translocating the
  app, so "Open at login" works on the first run even before it is moved to Applications.

## Unverified until run on a Mac

1. The desktop layer stays under the icons and above the picture on every Space and after a
   Space switch; `orderFrontRegardless` does not steal focus.
2. The overlay is click-through while Snow Play reads the cursor; WKWebView in a non-key window
   still receives no clicks.
3. Borderless windows covering the whole screen are not shrunk to the visible frame by AppKit.
4. The Dock window heuristic (owner "Dock", bottom strip) gives the right ground on Sonoma and
   Sequoia, with magnification on and off.
5. `CGSSessionScreenIsLocked` / `kCGSSessionOnConsoleKey` report the lock screen and fast user
   switching on current macOS.
6. The LaunchAgent starts Skypaw at login, and turning it off removes it.
7. Weather loads (App Transport Security allows the HTTPS API without an exception).
8. The DMG opens, the app runs on both Apple silicon and Intel, Gatekeeper steps as above.
9. Mixed-scale multi-display setups.

## Pre-existing, not changed by this port

The Windows toast "Windows didnâ€™t let me give the desktop back. Try again?" carries a
mis-encoded apostrophe in 1.0. It is kept byte for byte (`PLATFORM_TEXT.windows.giveBackFailed`)
so the port changes nothing on Windows; fix it separately.

Releasing both downloads: see [RELEASING.md](../RELEASING.md).
