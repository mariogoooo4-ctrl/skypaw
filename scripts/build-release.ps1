<#
.SYNOPSIS
  Reproducible ATMOS Windows release build (1.0.0 Release Candidate 1).

.DESCRIPTION
  Builds the PUBLIC distribution of ATMOS (ATMOS_PUBLIC_BUILD=1: licence-unverified local
  wallpapers are swapped out by vite.config.ts), bundles the NSIS setup and the MSI with the
  Tauri CLI, checks that no local-only wallpaper reached the bundle, copies the artifacts to
  an output folder under their RC names and writes SHA-256 checksums.

  By default the build is OFFLINE: Cargo runs with --offline semantics and the Tauri bundler's
  tool downloads (NSIS, nsis_tauri_utils, WiX) are pointed at a dead local address, so a
  missing tool FAILS the build instead of being downloaded. Pass -AllowToolDownload to permit
  downloads on a fresh build machine.

  Prerequisites (see BUILD.md): Node.js + `npm ci` already run, Rust stable (MSVC) with the
  crates in Cargo.lock already fetched (`cargo fetch` in src-tauri), Tauri's NSIS + WiX 3.14
  tools cached in %LOCALAPPDATA%\tauri, WebView2 runtime for running the app.

.PARAMETER CargoTargetDir
  Cargo target directory. Default: src-tauri\target. Use a separate folder when another copy
  of atmos.exe from src-tauri\target may be running (the file is locked while it runs).

.PARAMETER OutDir
  Where the renamed artifacts, SHA256SUMS.txt and build-manifest.txt are written.
  Default: <CargoTargetDir>\release\atmos-dist\<version>-<RcLabel> (inside the git-ignored
  target folder, so nothing is added to the working tree).

.PARAMETER RcLabel
  Release-candidate label used in the copied artifact names (e.g. rc1). Pass '' for a final
  release. The version inside the installers is always the numeric tauri.conf.json version.

.PARAMETER SkipChecks
  Skip tsc / npm test / cargo test before the build.

.NOTES
  In-app updates: with TAURI_SIGNING_PRIVATE_KEY set (the key itself, or the path of the key
  file, e.g. %USERPROFILE%\.tauri\skypaw-updater.key) the setup is also signed for the
  updater and <setup>.exe.sig is written next to it (bundle.createUpdaterArtifacts). Without it
  the build runs with src-tauri\tauri.no-updater.conf.json: same installers, no .sig, as before.
  The key is never printed.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\build-release.ps1 -CargoTargetDir D:\atmos-target
#>
[CmdletBinding()]
param(
  [string]$CargoTargetDir = "",
  [string]$OutDir = "",
  [string]$RcLabel = "rc1",
  [switch]$SkipChecks,
  [switch]$AllowToolDownload
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

function Step([string]$m) { Write-Host "`n=== $m" -ForegroundColor Cyan }
function Fail([string]$m) { Write-Host "BUILD FAILED: $m" -ForegroundColor Red; exit 1 }
function Run([string]$exe, [string[]]$argv) {
  # Native tools write progress to stderr; do not let Windows PowerShell 5.1 turn that into errors.
  $ErrorActionPreference = 'Continue'
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { Fail "$exe $($argv -join ' ') exited with $LASTEXITCODE" }
}

# ── 1. Version consistency ───────────────────────────────────────────────────
Step "Version check"
$conf = Get-Content "src-tauri\tauri.conf.json" -Raw | ConvertFrom-Json
$pkg = Get-Content "package.json" -Raw | ConvertFrom-Json
$cargoVer = (Select-String -Path "src-tauri\Cargo.toml" -Pattern '^version\s*=\s*"([^"]+)"' | Select-Object -First 1).Matches[0].Groups[1].Value
$version = $conf.version
Write-Host "tauri.conf.json $version | package.json $($pkg.version) | Cargo.toml $cargoVer | identifier $($conf.identifier)"
if ($version -notmatch '^\d+\.\d+\.\d+$') { Fail "version '$version' must be numeric major.minor.patch (MSI requirement)" }
if ($pkg.version -ne $version -or $cargoVer -ne $version) { Fail "version mismatch between tauri.conf.json, package.json and Cargo.toml" }
if ($conf.identifier -ne 'com.atmos.desktop') { Fail "identifier changed: user data lives in %LOCALAPPDATA%\com.atmos.desktop" }
if (-not (Test-Path "node_modules\.bin\tauri.cmd")) { Fail "node_modules missing: run 'npm ci' first" }

# ── 2. Environment ───────────────────────────────────────────────────────────
Step "Environment"
$env:ATMOS_PUBLIC_BUILD = "1"
if ($CargoTargetDir) {
  New-Item -ItemType Directory -Force $CargoTargetDir | Out-Null
  $env:CARGO_TARGET_DIR = (Resolve-Path $CargoTargetDir).Path
} else {
  Remove-Item Env:CARGO_TARGET_DIR -ErrorAction SilentlyContinue
}
$target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $repo "src-tauri\target" }
if (-not $AllowToolDownload) {
  $env:CARGO_NET_OFFLINE = "true"
  # Any bundler tool download (GitHub-hosted NSIS / nsis_tauri_utils / WiX) goes to a dead port.
  $env:TAURI_BUNDLER_TOOLS_GITHUB_MIRROR = "http://127.0.0.1:9"
  $env:HTTP_PROXY = "http://127.0.0.1:9"; $env:HTTPS_PROXY = "http://127.0.0.1:9"; $env:ALL_PROXY = "http://127.0.0.1:9"
  $env:NO_PROXY = ""
  foreach ($t in "NSIS\makensis.exe", "NSIS\Plugins\x86-unicode\additional\nsis_tauri_utils.dll", "WixTools314\candle.exe", "WixTools314\light.exe") {
    if (-not (Test-Path (Join-Path $env:LOCALAPPDATA "tauri\$t"))) { Fail "bundler tool not cached: %LOCALAPPDATA%\tauri\$t (re-run with -AllowToolDownload on a machine allowed to download)" }
  }
}
# Updater signing (see .NOTES): only whether a key is present is logged, never the key.
$signUpdates = -not [string]::IsNullOrWhiteSpace($env:TAURI_SIGNING_PRIVATE_KEY)
if (-not $signUpdates) { Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue }
Write-Host "ATMOS_PUBLIC_BUILD=1  CARGO_TARGET_DIR=$target  offline=$(-not $AllowToolDownload)  updater-signing=$signUpdates"
Write-Host "node $(node --version) | $(cargo --version) | $(rustc --version) | tauri-cli $(& node_modules\.bin\tauri.cmd --version)"

# ── 3. Checks ────────────────────────────────────────────────────────────────
if (-not $SkipChecks) {
  Step "TypeScript"; Run "npx.cmd" @("tsc", "--noEmit", "-p", "tsconfig.json")
  Step "Unit tests"; Run "npm.cmd" @("test")
  Step "Rust tests"; Push-Location src-tauri; try { Run "cargo" @("test", "--lib") } finally { Pop-Location }
}

# ── 4. Build ─────────────────────────────────────────────────────────────────
Step "tauri build (public frontend, NSIS + MSI)"
$sw = [Diagnostics.Stopwatch]::StartNew()
$tauriArgs = @("tauri", "build")
if (-not $signUpdates) { $tauriArgs += @("--config", "src-tauri\tauri.no-updater.conf.json") }
Run "npx.cmd" $tauriArgs
Write-Host ("build time {0:n1} min" -f $sw.Elapsed.TotalMinutes)

# ── 5. Public-build content check ────────────────────────────────────────────
Step "Local-only wallpaper exclusion"
$localOnly = @('island-lighthouse', 'neon-highway', 'rio-sunset', 'christmas-aurora', 'snowy-street', 'winter-village', 'spring-garden-cottage', 'summer-campfire', 'autumn-rain-cottage')
$distFiles = Get-ChildItem dist -Recurse -File
$hits = $distFiles | Where-Object { $n = $_.Name; $localOnly | Where-Object { $n -like "*$_*" } }
if ($hits) { Fail "local-only wallpaper files in dist: $($hits.Name -join ', ')" }
$textFiles = $distFiles | Where-Object { $_.Extension -in '.js', '.html', '.css', '.json' }
# Titles / descriptions / attribution of the local-only entries must not ship (they come only
# from src/data/localWallpapers.ts, which the public alias replaces).
$localTitles = @('Spring Garden Cottage', 'Summer Campfire', 'Autumn Rain', 'Island Lighthouse', 'Neon Highway', 'Rio Sunset', 'Christmas Aurora', 'Snowy Street', 'Winter Village', 'likeapic')
$titlePatterns = $localTitles | ForEach-Object { if ($_ -eq 'likeapic') { 'likeapic' } else { "[``""']$([regex]::Escape($_))[``""']" } }
$titleHits = $textFiles | Select-String -Pattern $titlePatterns
if ($titleHits) { Fail "local-only wallpaper metadata in dist: $(($titleHits | ForEach-Object { "$($_.Filename): $($_.Pattern)" }) -join ', ')" }
# Bare ids may remain in scene / season maps (references only, no content): warn, do not fail.
$idHits = $localOnly | Where-Object { $id = $_; $textFiles | Select-String -Pattern $id -SimpleMatch -Quiet }
if ($idHits) { Write-Host "WARNING: dangling local-only wallpaper ids referenced in JS (no image, title or description): $($idHits -join ', ')" -ForegroundColor Yellow }
$localDir = "src\assets\wallpapers\local"
if (Test-Path $localDir) {
  $localHashes = Get-ChildItem $localDir -File | ForEach-Object { (Get-FileHash $_.FullName -Algorithm SHA256).Hash }
  $byteHits = $distFiles | Where-Object { $localHashes -contains (Get-FileHash $_.FullName -Algorithm SHA256).Hash }
  if ($byteHits) { Fail "dist contains byte-identical copies of local-only files: $($byteHits.Name -join ', ')" }
  Write-Host "checked $($distFiles.Count) dist files against $($localHashes.Count) local-only files (names, ids, SHA-256): clean"
} else {
  Write-Host "checked $($distFiles.Count) dist files by name and id: clean (no local-only folder in this checkout)"
}
$exe = Join-Path $target "release\atmos.exe"
$exeText = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes($exe))
$exeHits = $localOnly | Where-Object { $exeText.Contains($_) }
if ($exeHits) { Fail "atmos.exe embeds local-only names: $($exeHits -join ', ')" }
Write-Host "atmos.exe embedded asset table: no local-only names"

# RC2: the 13 legacy built-ins (unknown provenance, src/data/legacyWallpapers.ts) are dev-only too.
# Their image files and previews are compared byte-for-byte against dist and their asset names against atmos.exe.
Step "Legacy (unknown-licence) wallpaper exclusion"
$legacyNames = @('rainy-pixel-workspace', 'christmas-pixel-town', 'snowy-moon-cabin', 'golden-sunset', 'autumn-tuscany-farmhouse', 'autumn-rainy-lantern-path', 'autumn-misty-lake', 'budapest-christmas-1', 'budapest-christmas-2', 'budapest-christmas-3', 'budapest-christmas-4', 'budapest-christmas-5', 'budapest-christmas-6')
$legacyFiles = Get-ChildItem "src\assets\wallpapers", "src\assets\wallpapers\previews" -File | Where-Object { $b = $_.BaseName -replace '\.(thumb|preview)$', ''; $legacyNames -contains $b }
$legacyHashes = $legacyFiles | ForEach-Object { (Get-FileHash $_.FullName -Algorithm SHA256).Hash }
$legacyByte = $distFiles | Where-Object { $legacyHashes -contains (Get-FileHash $_.FullName -Algorithm SHA256).Hash }
if ($legacyByte) { Fail "dist contains legacy (unknown-licence) wallpaper files: $($legacyByte.Name -join ', ')" }
$legacyNameHits = $distFiles | Where-Object { $n = $_.Name; $legacyNames | Where-Object { $n -like "$_-*" -or $n -like "$_.*" } }
if ($legacyNameHits) { Fail "dist contains legacy wallpaper file names: $($legacyNameHits.Name -join ', ')" }
$legacyExe = $legacyNames | Where-Object { $exeText.Contains("/$_-") -or $exeText.Contains("/$_.") }
if ($legacyExe) { Fail "atmos.exe embeds legacy wallpaper assets: $($legacyExe -join ', ')" }
Write-Host "checked $($distFiles.Count) dist files against $($legacyFiles.Count) legacy files (names, SHA-256) and the exe asset table: clean"

# ── 6. Artifacts ─────────────────────────────────────────────────────────────
Step "Artifacts"
$suffix = if ($RcLabel) { "$version-$RcLabel" } else { $version }
if (-not $OutDir) { $OutDir = Join-Path $target "release\atmos-dist\$suffix" }
New-Item -ItemType Directory -Force $OutDir | Out-Null
$product = $conf.productName
$nsis = Join-Path $target "release\bundle\nsis\${product}_${version}_x64-setup.exe"
$msi = Join-Path $target "release\bundle\msi\${product}_${version}_x64_en-US.msi"
foreach ($f in $nsis, $msi, $exe) { if (-not (Test-Path $f)) { Fail "missing artifact $f" } }
$copies = @(
  @{ Src = $nsis; Name = "${product}_${suffix}_x64-setup.exe" },
  @{ Src = $msi;  Name = "${product}_${suffix}_x64_en-US.msi" }
)
if ($signUpdates) {
  # The updater signature of the setup (its content is the same whatever the file is called).
  if (-not (Test-Path "$nsis.sig")) { Fail "updater signing was on but $nsis.sig is missing" }
  $copies += @{ Src = "$nsis.sig"; Name = "${product}_${suffix}_x64-setup.exe.sig" }
} elseif (Test-Path "$nsis.sig") {
  Remove-Item "$nsis.sig" -Force   # left by an earlier signed build: it does not belong to this setup
}
$sums = @(); $manifest = @("ATMOS $suffix build manifest", "built $(Get-Date -Format o) on $env:COMPUTERNAME", "git $(git rev-parse HEAD) dirty=$([bool](git status --porcelain))", "ATMOS_PUBLIC_BUILD=1", "")
foreach ($c in $copies) {
  $dst = Join-Path $OutDir $c.Name
  Copy-Item $c.Src $dst -Force
  $h = (Get-FileHash $dst -Algorithm SHA256).Hash.ToLower()
  $len = (Get-Item $dst).Length
  $sums += "$h  $($c.Name)"
  $manifest += "{0}  {1,12:n0} bytes  sha256 {2}  (from {3})" -f $c.Name, $len, $h, $c.Src
}
$exeHash = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower()
$manifest += "{0}  {1,12:n0} bytes  sha256 {2}  (main binary inside both installers; not distributed alone)" -f "atmos.exe", (Get-Item $exe).Length, $exeHash
$sums | Set-Content -Encoding ascii (Join-Path $OutDir "SHA256SUMS.txt")
$manifest += "", "Authenticode: NOT SIGNED (no certificate configured; see BUILD.md 'Code signing')."
$manifest | Set-Content -Encoding utf8 (Join-Path $OutDir "build-manifest.txt")
$manifest | ForEach-Object { Write-Host $_ }
Write-Host "`nOutput: $OutDir" -ForegroundColor Green
