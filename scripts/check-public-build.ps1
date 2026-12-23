<#
.SYNOPSIS
  Checks that a PUBLIC Skypaw build contains no licence-unverified wallpaper (any platform).

.DESCRIPTION
  The same checks as step 5 of scripts/build-release.ps1 (keep the two lists in sync), as a
  stand-alone script for the macOS release job (.github/workflows/release.yml), which builds
  with `tauri build` directly. Runs on Windows PowerShell 5.1 and on PowerShell 7 (pwsh) on
  macOS / Linux.

  Fails when the built frontend (dist) or the main binary contains:
    - a local-only wallpaper file name, title or the `likeapic` attribution;
    - a byte-identical copy of a file in src/assets/wallpapers/local (when that folder exists);
    - a legacy (unknown-licence) wallpaper file, by SHA-256 or by name;
    - a local-only or legacy asset name in the binary's embedded asset table.
  Bare local-only ids that are still referenced in scene and season maps are only a WARNING
  (references, no image or text), exactly as in build-release.ps1.

.PARAMETER Binary
  The built main executable (e.g. src-tauri/target/universal-apple-darwin/release/atmos).
  Omit to check the frontend only.

.PARAMETER DistDir
  The built frontend. Default: dist (Vite output, built with ATMOS_PUBLIC_BUILD=1).

.EXAMPLE
  pwsh scripts/check-public-build.ps1 -Binary src-tauri/target/universal-apple-darwin/release/atmos
#>
[CmdletBinding()]
param(
  [string]$Binary = "",
  [string]$DistDir = "dist"
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

function Fail([string]$m) { Write-Host "PUBLIC BUILD CHECK FAILED: $m" -ForegroundColor Red; exit 1 }
function Sha([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash }

if (-not (Test-Path $DistDir)) { Fail "no built frontend at '$DistDir'" }
$distFiles = @(Get-ChildItem $DistDir -Recurse -File)
if ($distFiles.Count -eq 0) { Fail "'$DistDir' is empty" }
$exeText = $null
if ($Binary) {
  if (-not (Test-Path $Binary)) { Fail "binary not found: $Binary" }
  $exeText = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes((Resolve-Path $Binary).Path))
}

# ── Local-only wallpapers (TASK 047) ─────────────────────────────────────────
$localOnly = @('island-lighthouse', 'neon-highway', 'rio-sunset', 'christmas-aurora', 'snowy-street', 'winter-village', 'spring-garden-cottage', 'summer-campfire', 'autumn-rain-cottage')
$hits = $distFiles | Where-Object { $n = $_.Name; $localOnly | Where-Object { $n -like "*$_*" } }
if ($hits) { Fail "local-only wallpaper files in dist: $($hits.Name -join ', ')" }
$textFiles = $distFiles | Where-Object { $_.Extension -in '.js', '.html', '.css', '.json' }
$localTitles = @('Spring Garden Cottage', 'Summer Campfire', 'Autumn Rain', 'Island Lighthouse', 'Neon Highway', 'Rio Sunset', 'Christmas Aurora', 'Snowy Street', 'Winter Village', 'likeapic')
$titlePatterns = $localTitles | ForEach-Object { if ($_ -eq 'likeapic') { 'likeapic' } else { "[``""']$([regex]::Escape($_))[``""']" } }
$titleHits = $textFiles | Select-String -Pattern $titlePatterns
if ($titleHits) { Fail "local-only wallpaper metadata in dist: $(($titleHits | ForEach-Object { "$($_.Filename): $($_.Pattern)" }) -join ', ')" }
$idHits = $localOnly | Where-Object { $id = $_; $textFiles | Select-String -Pattern $id -SimpleMatch -Quiet }
if ($idHits) { Write-Host "WARNING: dangling local-only wallpaper ids referenced in JS (no image, title or description): $($idHits -join ', ')" -ForegroundColor Yellow }
$localDir = Join-Path (Join-Path (Join-Path (Join-Path $repo 'src') 'assets') 'wallpapers') 'local'
if (Test-Path $localDir) {
  $localHashes = Get-ChildItem $localDir -File | ForEach-Object { Sha $_.FullName }
  $byteHits = $distFiles | Where-Object { $localHashes -contains (Sha $_.FullName) }
  if ($byteHits) { Fail "dist contains byte-identical copies of local-only files: $($byteHits.Name -join ', ')" }
  Write-Host "checked $($distFiles.Count) dist files against $($localHashes.Count) local-only files (names, ids, SHA-256): clean"
} else {
  Write-Host "checked $($distFiles.Count) dist files by name and id: clean (no local-only folder in this checkout)"
}
if ($exeText) {
  $exeHits = $localOnly | Where-Object { $exeText.Contains($_) }
  if ($exeHits) { Fail "binary embeds local-only names: $($exeHits -join ', ')" }
  Write-Host "binary embedded asset table: no local-only names"
}

# ── Legacy built-ins (unknown provenance, src/data/legacyWallpapers.ts) ──────
$legacyNames = @('rainy-pixel-workspace', 'christmas-pixel-town', 'snowy-moon-cabin', 'golden-sunset', 'autumn-tuscany-farmhouse', 'autumn-rainy-lantern-path', 'autumn-misty-lake', 'budapest-christmas-1', 'budapest-christmas-2', 'budapest-christmas-3', 'budapest-christmas-4', 'budapest-christmas-5', 'budapest-christmas-6')
$wpDir = Join-Path (Join-Path (Join-Path $repo 'src') 'assets') 'wallpapers'
$legacyFiles = Get-ChildItem $wpDir, (Join-Path $wpDir 'previews') -File | Where-Object { $b = $_.BaseName -replace '\.(thumb|preview)$', ''; $legacyNames -contains $b }
$legacyHashes = $legacyFiles | ForEach-Object { Sha $_.FullName }
$legacyByte = $distFiles | Where-Object { $legacyHashes -contains (Sha $_.FullName) }
if ($legacyByte) { Fail "dist contains legacy (unknown-licence) wallpaper files: $($legacyByte.Name -join ', ')" }
$legacyNameHits = $distFiles | Where-Object { $n = $_.Name; $legacyNames | Where-Object { $n -like "$_-*" -or $n -like "$_.*" } }
if ($legacyNameHits) { Fail "dist contains legacy wallpaper file names: $($legacyNameHits.Name -join ', ')" }
if ($exeText) {
  $legacyExe = $legacyNames | Where-Object { $exeText.Contains("/$_-") -or $exeText.Contains("/$_.") }
  if ($legacyExe) { Fail "binary embeds legacy wallpaper assets: $($legacyExe -join ', ')" }
}
Write-Host "checked $($distFiles.Count) dist files against $(@($legacyFiles).Count) legacy files (names, SHA-256)$(if ($exeText) { ' and the binary asset table' }): clean"
Write-Host "PUBLIC BUILD CHECK PASSED" -ForegroundColor Green
