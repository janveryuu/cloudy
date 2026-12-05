<#
  Measures Cloudy's memory and CPU (cloudy.exe plus its WebView2 processes).

  Idle budget check (10 min, fails over budget):
    ./scripts/perf-check.ps1
  24-hour soak (fails if memory grows more than 10% after warm-up):
    ./scripts/perf-check.ps1 -Minutes 1440 -Soak
  Results are written to dist/perf-<time>.csv.
#>
param(
  [int]$Minutes = 10,
  [int]$IntervalSec = 5,
  [double]$MaxMB = 80,
  [double]$MaxCpuPct = 0.5,
  [switch]$Soak
)
$ErrorActionPreference = "Stop"

function Get-Tree([int]$rootId) {
  # Windows reuses PIDs, so a "child" must also have started after its parent.
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, CreationDate
  $born = @{}
  foreach ($p in $all) { $born[[int]$p.ProcessId] = $p.CreationDate }
  $ids = [System.Collections.Generic.HashSet[int]]::new()
  [void]$ids.Add($rootId)
  do {
    $added = $false
    foreach ($p in $all) {
      $parent = [int]$p.ParentProcessId
      if ($ids.Contains($parent) -and $p.CreationDate -ge $born[$parent] -and $ids.Add([int]$p.ProcessId)) { $added = $true }
    }
  } while ($added)
  return $ids
}

$root = Get-Process cloudy -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $root) { throw "Cloudy isn't running. Start it first." }
$cores = [Environment]::ProcessorCount
$out = Join-Path $PSScriptRoot "..\dist\perf-$(Get-Date -Format yyyyMMdd-HHmmss).csv"
New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
"utc,mb,cpu_pct" | Set-Content $out

$samples = @()
$prevCpu = $null; $prevAt = $null
$end = (Get-Date).AddMinutes($Minutes)
while ((Get-Date) -lt $end) {
  $procs = (Get-Tree $root.Id) | ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }
  $mb = ($procs | Measure-Object -Property PrivateMemorySize64 -Sum).Sum / 1MB
  $cpu = [TimeSpan]::FromSeconds((($procs | ForEach-Object { $_.TotalProcessorTime.TotalSeconds }) | Measure-Object -Sum).Sum)
  $now = Get-Date
  if ($prevCpu) {
    $pct = (($cpu - $prevCpu).TotalSeconds / ($now - $prevAt).TotalSeconds) / $cores * 100
    $samples += [pscustomobject]@{ mb = $mb; cpu = $pct }
    "{0},{1:N1},{2:N3}" -f $now.ToUniversalTime().ToString("o"), $mb, $pct | Add-Content $out
  }
  $prevCpu = $cpu; $prevAt = $now
  Start-Sleep -Seconds $IntervalSec
}

if ($samples.Count -lt 2) { throw "Not enough samples; run longer." }
$avgMb = ($samples | Measure-Object mb -Average).Average
$avgCpu = ($samples | Measure-Object cpu -Average).Average
"Average memory: {0:N1} MB (budget {1})" -f $avgMb, $MaxMB
"Average CPU:    {0:N2}% (budget {1}%)" -f $avgCpu, $MaxCpuPct
"Samples: $($samples.Count) -> $out"

$fail = $false
if ($Soak) {
  $warm = [math]::Max(1, [int]($samples.Count * 0.1))
  $startMb = ($samples[0..($warm - 1)] | Measure-Object mb -Average).Average
  $endMb = ($samples[-$warm..-1] | Measure-Object mb -Average).Average
  $growth = ($endMb - $startMb) / $startMb * 100
  "Memory growth after warm-up: {0:N1}% (limit 10%)" -f $growth
  if ($growth -gt 10) { $fail = $true }
} else {
  if ($avgMb -gt $MaxMB -or $avgCpu -gt $MaxCpuPct) { $fail = $true }
}
if ($fail) { Write-Host "FAIL" -ForegroundColor Red; exit 1 } else { Write-Host "PASS" -ForegroundColor Green }
