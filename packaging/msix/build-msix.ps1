<#
  Builds dist\Cloudy_<ver>_x64.msix from the Tauri release build.

  Store upload (unsigned is fine, the Store signs it):
    ./packaging/msix/build-msix.ps1 -IdentityName "12345Name.Cloudy" -Publisher "CN=XXXXXXXX-..." -PublisherDisplayName "Your Name"
  Local test install (self-signed, trusted only on this PC):
    ./packaging/msix/build-msix.ps1 -SelfSign
#>
param(
  [string]$IdentityName = "Cloudy.Desktop.Dev",
  [string]$Publisher = "CN=Cloudy Dev",
  [string]$PublisherDisplayName = "Cloudy",
  [switch]$SelfSign
)
$ErrorActionPreference = "Stop"
$root = Resolve-Path "$PSScriptRoot\..\.."
$tauri = "$root\apps\desktop\src-tauri"
$conf = Get-Content "$tauri\tauri.conf.json" -Raw | ConvertFrom-Json
$version = "$($conf.version).0"   # MSIX needs four parts
$sdk = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\makeappx.exe" | Sort-Object FullName | Select-Object -Last 1
if (-not $sdk) { throw "Windows SDK (makeappx.exe) not found. Install it: winget install Microsoft.WindowsSDK.10.0.26100" }
$bin = $sdk.DirectoryName

$exe = "$tauri\target\release\Cloudy.exe"
if (-not (Test-Path $exe)) { $exe = "$tauri\target\release\cloudy.exe" }
if (-not (Test-Path $exe)) { throw "Release build missing. Run: cd apps\desktop; npx tauri build" }
$hook = "$root\crates\cloudy-hook\target\release\cloudy-hook.exe"
if (-not (Test-Path $hook)) { throw "Hook helper missing. Run: cd crates\cloudy-hook; cargo build --release" }

$stage = "$root\dist\msix-stage"
Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory "$stage\Assets" -Force | Out-Null
Copy-Item $exe "$stage\Cloudy.exe"
Copy-Item $hook "$stage\cloudy-hook.exe"
foreach ($n in "StoreLogo","Square44x44Logo","Square71x71Logo","Square150x150Logo","Square310x310Logo") {
  Copy-Item "$tauri\icons\$n.png" "$stage\Assets\$n.png"
}
Copy-Item "$PSScriptRoot\Assets\Wide310x150Logo.png" "$stage\Assets\Wide310x150Logo.png"
(Get-Content "$PSScriptRoot\AppxManifest.xml" -Raw).
  Replace("__IDENTITY_NAME__", $IdentityName).
  Replace("__PUBLISHER__", [System.Security.SecurityElement]::Escape($Publisher)).
  Replace("__PUBLISHER_DISPLAY__", [System.Security.SecurityElement]::Escape($PublisherDisplayName)).
  Replace("__VERSION__", $version) | Set-Content "$stage\AppxManifest.xml" -Encoding utf8

$out = "$root\dist\Cloudy_$($conf.version)_x64.msix"
& "$bin\makeappx.exe" pack /o /d $stage /p $out | Out-Host
if ($LASTEXITCODE -ne 0) { throw "makeappx failed" }

if ($SelfSign) {
  $pfx = "$root\dist\cloudy-dev.pfx"
  $pw = ConvertTo-SecureString "cloudy-dev" -AsPlainText -Force
  if (-not (Test-Path $pfx)) {
    $cert = New-SelfSignedCertificate -Type Custom -Subject $Publisher -KeyUsage DigitalSignature -FriendlyName "Cloudy dev" `
      -CertStoreLocation "Cert:\CurrentUser\My" -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
    Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $pw | Out-Null
    Write-Host "To install locally, trust it once (admin): Import-PfxCertificate -FilePath `"$pfx`" -CertStoreLocation Cert:\LocalMachine\TrustedPeople -Password (ConvertTo-SecureString cloudy-dev -AsPlainText -Force)"
  }
  & "$bin\signtool.exe" sign /fd SHA256 /f $pfx /p "cloudy-dev" $out | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "signtool failed" }
}
Write-Host "Built $out"
