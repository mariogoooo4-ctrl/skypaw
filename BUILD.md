# Building ATMOS for Windows

> macOS: see `design/MACOS_PORT.md`. Publishing both downloads from CI: see `RELEASING.md`.

Release: **ATMOS 1.0.0 Release Candidate 1** (`1.0.0-rc1`).

The version inside every binary and installer is the plain number **1.0.0**. The MSI format
only accepts numeric versions, so a `-rc.1` suffix cannot go into `tauri.conf.json` without
splitting the NSIS and MSI version numbers. The RC label is carried **only in the file names**
that `scripts/build-release.ps1` copies the installers to:

| Tauri output (inside the target folder) | Distributed RC file name |
|---|---|
| `bundle\nsis\ATMOS_1.0.0_x64-setup.exe` | `ATMOS_1.0.0-rc1_x64-setup.exe` |
| `bundle\msi\ATMOS_1.0.0_x64_en-US.msi` | `ATMOS_1.0.0-rc1_x64_en-US.msi` |

Installed, the RC shows up in *Settings → Apps* as **ATMOS 1.0.0**, published by **ATMOS**. If
the final release is also numbered 1.0.0, the NSIS setup simply reinstalls over the RC, and the
MSI's `MajorUpgrade AllowDowngrades="yes"` replaces it. Numbering the final release 1.0.1 avoids
any ambiguity.

## 1. Prerequisites

| Tool | Version used for RC1 | Notes |
|---|---|---|
| Windows | 11 Pro 26300 (x64) | Build machine. Windows 10 targets: not tested |
| Node.js / npm | as installed, run `npm ci` | `package-lock.json` pins every JS dependency |
| Rust | stable MSVC toolchain (rustc 1.99 on this machine) | `rustup default stable-x86_64-pc-windows-msvc` |
| MSVC build tools + Windows SDK | VS 2022 Build Tools ("Desktop development with C++") | needed by the `windows` crate and the linker |
| Tauri CLI | 2.12.4 (`@tauri-apps/cli` in devDependencies) | run through `npx`, never globally |
| NSIS 3 + `nsis_tauri_utils.dll` | cached in `%LOCALAPPDATA%\tauri\NSIS` | Tauri downloads these on first bundle |
| WiX Toolset 3.14 | cached in `%LOCALAPPDATA%\tauri\WixTools314` | Tauri downloads it on first bundle |
| WebView2 Runtime | built into Windows 11 | only needed to *run* the app |

On a fresh build machine, run the first build with `-AllowToolDownload` (or `npx tauri build`
by itself) so that Tauri can fetch NSIS and WiX from GitHub, and `cargo fetch` can fetch the
crates. All later builds can run offline, which is the script's default.

## 2. Build the release candidate (one command)

From a clean checkout:

```powershell
git clone <repo> atmos; cd atmos
git checkout <release commit>
npm ci
cd src-tauri; cargo fetch; cd ..
powershell -ExecutionPolicy Bypass -File scripts\build-release.ps1 -CargoTargetDir D:\atmos-target
```

`scripts\build-release.ps1` parameters:

| Parameter | Default | Meaning |
|---|---|---|
| `-CargoTargetDir` | `src-tauri\target` | Cargo target folder. Use a separate folder if an `atmos.exe` from `src-tauri\target` may be running, because Windows locks a running exe. |
| `-OutDir` | `<target>\release\atmos-dist\1.0.0-rc1` | Where the renamed installers, `SHA256SUMS.txt` and `build-manifest.txt` go |
| `-RcLabel` | `rc1` | Label in the copied file names; `''` for a final release |
| `-SkipChecks` | off | Skip `tsc`, `npm test`, `cargo test --lib` |
| `-AllowToolDownload` | off | Allow Cargo and the Tauri bundler to download (first build only) |

What the script does, in order:

1. Checks that the version is identical and numeric in `tauri.conf.json`, `package.json` and
   `Cargo.toml`, that the identifier is still `com.atmos.desktop`, and that `node_modules` exists.
2. Sets `ATMOS_PUBLIC_BUILD=1`. This makes `vite.config.ts` replace `src/data/localWallpapers.ts`
   with the empty `localWallpapers.public.ts`, so no licence-unverified local wallpaper is bundled.
   Offline mode: `CARGO_NET_OFFLINE=true`, and the bundler's GitHub tool downloads and any HTTP(S)
   proxy are pointed at a dead local port, so a missing tool fails the build instead of downloading.
3. Runs `npx tsc --noEmit -p tsconfig.json`, `npm test` and `cargo test --lib`.
4. Runs `npx tauri build`: Vite production build → Rust release build (`lto`, `codegen-units=1`,
   `opt-level=3`, `panic=abort`, `strip`) → NSIS setup + MSI.
5. Checks the built frontend (`dist\`) and `atmos.exe`:
   - no local-only wallpaper file names;
   - no byte-identical copy of any file in `src\assets\wallpapers\local\` (SHA-256);
   - no local-only titles or the `likeapic` attribution;
   - no local-only names in the exe's embedded asset table.

   Bare ids that are still referenced in scene and season maps are printed as a **WARNING**.
   They are references only, with no image or text.
6. Copies the installers to `-OutDir` under their RC names and writes `SHA256SUMS.txt` and
   `build-manifest.txt`, which records the git commit, whether the tree was dirty, sizes and hashes.

**Updater signing (optional).** `tauri.conf.json` has `bundle.createUpdaterArtifacts: true`, so a
plain `npx tauri build` stops with "A public key has been found, but no private key" unless
`TAURI_SIGNING_PRIVATE_KEY` is set (the key itself or the path of the key file, see RELEASING.md
"Updates"). The script handles both cases: with the key it also writes the setup's updater
signature (`…-setup.exe.sig`, copied to `-OutDir`); without it it builds with
`--config src-tauri\tauri.no-updater.conf.json`, exactly as before. Do the same by hand:
`npx tauri build --config src-tauri\tauri.no-updater.conf.json`.

### Manual equivalent

```powershell
$env:ATMOS_PUBLIC_BUILD = "1"
$env:CARGO_TARGET_DIR = "D:\atmos-target"      # optional
npx tsc --noEmit -p tsconfig.json
npm test
cd src-tauri; cargo test --lib; cd ..
npx tauri build --config src-tauri\tauri.no-updater.conf.json   # NSIS + MSI; drop --config when TAURI_SIGNING_PRIVATE_KEY is set
Get-FileHash "$env:CARGO_TARGET_DIR\release\bundle\nsis\ATMOS_1.0.0_x64-setup.exe" -Algorithm SHA256
```

> **Never distribute a build made without `ATMOS_PUBLIC_BUILD=1`.** A developer build from the main
> checkout bundles the licence-unverified local wallpapers (TASK 047). This includes the
> `atmos_0.1.0_*` bundles in `src-tauri\target\release\bundle` of the main checkout.

## 3. RC1 artifacts (canonical set, commit `e10db28`, clean tree)

| File | Bytes | SHA-256 |
|---|---:|---|
| `ATMOS_1.0.0-rc1_x64-setup.exe` (NSIS, per-user) | 43,128,838 | `7db5da0b28ecd4078881aba04810bd70bc9bd5643975f779290b51f4b180f76a` |
| `ATMOS_1.0.0-rc1_x64_en-US.msi` (WiX, per-machine) | 43,606,016 | `9ffe9bc12dc74c4ecc6bbd9b52c7b19ab70ee35de7feea53f2333c71cc5c82ad` |

Builds are not bit-for-bit reproducible (PE timestamps), so a rebuild gives the same sizes but
different hashes. The authoritative hashes for any build are in the `SHA256SUMS.txt` that the
script writes next to the installers. RELEASE_CHECKLIST.md §Artifacts also lists the first
(pre-commit) RC1 build that the shortcut and upgrade tests ran against.

## 4. Installer configuration (`src-tauri/tauri.conf.json` → `bundle`)

| Setting | Value | Why |
|---|---|---|
| `productName` | `ATMOS` | Window, Start-menu and *Apps* name; NSIS registry key `HKCU\…\Uninstall\ATMOS` |
| `identifier` | `com.atmos.desktop` (**unchanged**) | WebView2 data and settings live in `%LOCALAPPDATA%\com.atmos.desktop`. Changing it orphans every user's settings, favourites and collections |
| main binary | `atmos.exe` (crate name) | Do not rename the crate: the uninstaller and Restart Manager key on `$INSTDIR\atmos.exe` |
| `targets` | `["nsis", "msi"]` | NSIS is the primary download; the MSI is for managed (IT) deployment |
| `nsis.installMode` | `currentUser` | Installs to `%LOCALAPPDATA%\ATMOS`. No admin rights or UAC prompt |
| `nsis.languages` | English, no selector | The UI is English only |
| `webviewInstallMode` | `downloadBootstrapper` (silent) | No build-time download and a smaller installer. Windows 11 and current Windows 10 already have WebView2, so the installer skips this step. Only a machine without WebView2 downloads the ~2 MB Microsoft bootstrapper at install time, which needs internet. Use `offlineInstaller` (adds well over 100 MB) for offline or enterprise media |
| `wix.upgradeCode` | `CDAB690B-D6F0-4BE2-ADAD-67C247B372F1` | **Pinned; never change it.** By default Tauri derives it from the product name, so renaming the product would break MSI upgrades |
| `allowDowngrades` | `true` (Tauri default) | Lets QA reinstall older builds |
| MSI scope | `perMachine` (Tauri's WiX template) | The MSI installs to `Program Files\ATMOS` and needs elevation |
| `publisher` / `copyright` | `ATMOS` / `Copyright © 2026 ATMOS. All rights reserved.` | **Placeholder:** replace with the legal entity that will hold the code-signing certificate |

Behaviour of the generated NSIS script (checked in `target\release\nsis\x64\installer.nsi`):

- `/S` silent, `/P` passive, `/NS` no shortcuts, `/D=<dir>` install folder (must be the last
  argument and unquoted), `/R` relaunch the app after install. The installer never starts the
  app unless `/R` is given.
- A silent install creates `Start Menu\Programs\ATMOS.lnk` **and** `Desktop\ATMOS.lnk`, which
  overwrites any existing `Desktop\ATMOS.lnk`. Pass `/NS` to create neither.
- Before it replaces or removes `$INSTDIR\atmos.exe`, the installer closes any process using that
  **exact file** through Windows Restart Manager. A copy of ATMOS running from another folder,
  such as a developer build, is not touched.
- Uninstall removes `atmos.exe`, `uninstall.exe`, the install folder, the shortcuts that point to
  this install, the `HKCU\…\Uninstall\ATMOS` key and the `HKCU\…\Run\ATMOS` autostart value. The
  app writes that value itself when "Start with Windows" is on.
- Uninstall **keeps** the user's data in `%LOCALAPPDATA%\com.atmos.desktop`. That folder is only
  deleted if the user ticks "Delete the application data" in the interactive uninstaller. A silent
  uninstall never deletes it.
- Uninstall leaves `HKCU\Software\ATMOS\ATMOS`, which holds the last install folder (used as the
  default on reinstall). This is standard Tauri behaviour.

**After the rename to Skypaw** (`productName` Skypaw, publisher Skypaw) Tauri installs to
`%LOCALAPPDATA%\Skypaw` with the Apps key `HKCU\…\Uninstall\Skypaw`, so without help an old
ATMOS install stays beside it, and Tauri's uninstaller now only removes a Run value named
`Skypaw`. `src-tauri/windows/installer-hooks.nsh` (`nsis.installerHooks`) handles this:

- PREINSTALL: an old per-user ATMOS install (`HKCU\…\Uninstall\ATMOS`) is uninstalled silently
  (`/S`, closes a running ATMOS, keeps `%LOCALAPPDATA%\com.atmos.desktop`); a leftover Apps entry
  whose files are gone is removed. An old ATMOS **MSI** (all users) is offered for removal in
  the interactive installer only (UAC).
- POSTINSTALL: `Run\ATMOS` is pointed at the new `atmos.exe` when it started the old install (or a
  file that no longer exists), and turned back on after an upgrade through "uninstall before
  installing". A value that starts another existing copy (a dev build) is left alone.
- POSTUNINSTALL: `Run\ATMOS` is removed when it starts this install (not on `/UPDATE`).

The app runs once per Windows session (`tauri-plugin-single-instance`, lock named after the
identifier): a second launch shows the running copy's main window and exits. Dev and release
builds count as the same app; set `SKYPAW_ALLOW_MULTIPLE_INSTANCES=1` to start a QA build next to
an installed copy. "Start with Windows" reads as on only when `Run\ATMOS` starts the running exe.

## 5. Code signing (required before public distribution, **not done for RC1**)

RC1 is **unsigned**. `Get-AuthenticodeSignature` reports `NotSigned` for `atmos.exe`, the setup
and the MSI. Downloads of unsigned installers show Microsoft Defender SmartScreen's
"Windows protected your PC / Unknown publisher" warning, and some corporate policies block them.

What is needed:

1. **A code-signing certificate from a public CA**, or **Microsoft Trusted Signing** (Azure
   Artifact Signing).
   - OV or EV Authenticode certificates come from CAs such as DigiCert, Sectigo, SSL.com or
     GlobalSign. Since June 2023 the private key must live on a hardware token or cloud HSM, so
     signing runs through the vendor's tool or a `signCommand`. A `.pfx` file on disk is not an
     option.
   - Trusted Signing is a cloud service with a monthly fee. It needs identity validation of the
     publishing organisation (or of an individual, where offered), and signs through
     `signCommand` with Microsoft's signing tooling.
2. **The publisher name must match the certificate subject.** Set `bundle.publisher` and
   `copyright` to the validated legal name before the signed build.
3. **Timestamping (RFC 3161)**, so signatures stay valid after the certificate expires:
   `bundle.windows.timestampUrl` (for example your CA's TSA URL), `"tsp": true`,
   `"digestAlgorithm": "sha256"`.
4. **Tauri configuration.** Use one of:
   - `bundle.windows.certificateThumbprint` for a certificate in the Windows certificate store
     (token-based certificates appear there through the vendor's CSP/KSP);
   - `bundle.windows.signCommand`, for example `"<signing tool> ... %1"`, for cloud HSMs and
     Trusted Signing.

   Tauri then signs `atmos.exe` and the installers during `tauri build`. Check the installed
   `uninstall.exe` separately (step 6).
5. **SmartScreen reputation.** Reputation builds per certificate and per file hash as people
   download and run the installer. Microsoft stopped giving EV certificates instant SmartScreen reputation in 2024.
   Expect warnings for the first releases even when signed. Submitting the signed installer to
   Microsoft (Defender "submit a file" for software developers) helps.
6. **Verify:** `signtool verify /pa /v <file>` and `Get-AuthenticodeSignature <file>` must show
   `Valid` with a timestamp for `atmos.exe`, the setup, the uninstaller (after install) and the MSI.

Do not sign public builds with a self-signed certificate. It does not help with SmartScreen and
it teaches users to trust an arbitrary certificate.

## 6. Icon

The app icon is the **owner's mascot logo** (`Frame 2.png`, supplied 2026-12-22). It is kept byte-exact as `src-tauri/icons/source/atmos-logo-owner.png`. To regenerate everything:

```powershell
python -I tools\brand\make_brand.py "<path to Frame 2.png>"   # masters, in-app marks, favicon
npx tauri icon src-tauri\icons\source\atmos-icon-1024.png       # Tauri icon set (then delete icons\android, icons\ios)
python -I tools\brand\make_brand.py --ico                       # icon.ico: 16–32 px from the face crop, 40–256 px from the full logo
```

Then copy a 32 px render of `atmos-icon-small.png` over `icons\32x32.png`, because the tray uses it. The full logo is not legible at 16–32 px (`design/ux-audit/WINDOWS_PLATFORM_A11Y_REVIEW.md` §3). The small frames therefore use a tight crop of the same artwork centred on the mascot's face. The RC1 placeholder icon (`atmos-icon.svg`) was removed.

## 7. Network services (RC2 weather)

ATMOS makes network requests only for the weather. They go through the Rust command `weather_request` in `src-tauri/src/weather_http.rs`, over WinHTTP with HTTPS only.

| Service | Use | Terms |
|---|---|---|
| `api.met.no` Locationforecast 2.0 `compact` | Forecast for the saved place (latitude and longitude to 4 decimals) | Free, including commercial use. Data CC BY 4.0, credit "MET Norway". An identifying User-Agent with a contact is required. Respect `Expires` and avoid frequent requests. |
| `nominatim.openstreetmap.org` `/search` | Place search, only when the user presses Search | ODbL, credit "© OpenStreetMap contributors". At most 1 request per second and no bulk use. Plan a commercial geocoder or a self-hosted Nominatim for a large user base. |

Before a public release, put the publisher's support URL into `USER_AGENT` in `weather_http.rs` (KNOWN_ISSUES W1). The credit line `WEATHER_ATTRIBUTION` in `src/data/weather.ts` must stay visible wherever weather is shown.
