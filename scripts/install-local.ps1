<#
  Builds Cloudy and installs it on this PC, replacing the installed copy.

  Build + install once:
    ./scripts/install-local.ps1
  Rebuild + reinstall every time a new commit lands (Ctrl+C to stop):
    ./scripts/install-local.ps1 -Watch
  Reinstall the last build without rebuilding:
    ./scripts/install-local.ps1 -SkipBuild

  Your data (level, coins, farm, settings) lives in %APPDATA%\app.cloudy.desktop
  and is kept: the installer only replaces the program files.
#>
param(
  [switch]$Watch,
  [switch]$SkipBuild,
  [int]$PollSec = 20
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$desktop = Join-Path $root "apps\desktop"
$bundle = Join-Path $desktop "src-tauri\target\release\bundle\nsis"
$installed = Join-Path $env:LOCALAPPDATA "Cloudy\cloudy.exe"

function Build-Cloudy {
  Write-Host "Building Cloudy (takes a few minutes)..." -ForegroundColor Cyan
  Push-Location $desktop
  try {
    pnpm exec tauri build --bundles nsis
    if ($LASTEXITCODE -ne 0) { throw "Build failed (exit $LASTEXITCODE)." }
  } finally {
    Pop-Location
  }
}

function Install-Cloudy {
  $setup = Get-ChildItem $bundle -Filter "Cloudy_*_x64-setup.exe" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $setup) { throw "No installer in $bundle. Run without -SkipBuild first." }
  Write-Host "Installing $($setup.Name) ($($setup.LastWriteTime))..." -ForegroundColor Cyan
  # Close the running Cloudy so its files can be replaced.
  Get-Process cloudy -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Milliseconds 800
  $p = Start-Process $setup.FullName -ArgumentList "/S" -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "Installer failed (exit $($p.ExitCode))." }
  Start-Process $installed
  Write-Host "Cloudy updated and running: $installed" -ForegroundColor Green
}

function Update-Once {
  if (-not $SkipBuild) { Build-Cloudy }
  Install-Cloudy
}

Update-Once
if (-not $Watch) { return }

$last = git -C $root rev-parse HEAD
Write-Host "Watching for new commits every $PollSec s (Ctrl+C to stop)..." -ForegroundColor Cyan
while ($true) {
  Start-Sleep -Seconds $PollSec
  $head = git -C $root rev-parse HEAD
  if ($head -eq $last) { continue }
  $last = $head
  Write-Host "New commit $($head.Substring(0, 7)): updating Cloudy." -ForegroundColor Cyan
  try { Update-Once } catch { Write-Host $_ -ForegroundColor Red }
}
