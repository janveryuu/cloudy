<#
  ./scripts/perf-check.ps1 [-RootId 1234] [-Minutes 10]
  ./scripts/perf-check.ps1 -Minutes 1440 -Soak
  Budgets use private commit. Private working set is resident memory.
#>
param(
  [ValidateRange(0.01, 10080)][double]$Minutes = 10,
  [ValidateRange(1, 3600)][int]$IntervalSec = 5,
  [double]$MaxMB = 220,
  [double]$MaxCpuPct = 5,
  [int]$RootId = 0,
  [switch]$Soak
)
$ErrorActionPreference = "Stop"
. "$PSScriptRoot/perf-samples.ps1"
$roots = @(Get-CimInstance Win32_Process -Filter "Name='cloudy.exe'" | Where-Object {
  $_.CommandLine -and $_.CommandLine -notmatch '--taskbar-watchdog' -and (!$RootId -or $_.ProcessId -eq $RootId)
})
if ($roots.Count -ne 1) { throw 'Start Cloudy or specify one running main process with -RootId.' }
$RootId = $roots[0].ProcessId
$cores = [Environment]::ProcessorCount
$out = Join-Path $PSScriptRoot "../dist/perf-$RootId-$(Get-Date -Format yyyyMMdd-HHmmss).csv"
New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
$raw = Get-CimInstance Win32_PerfRawData_PerfProc_Process
$started = ($raw | Where-Object IDProcess -eq $RootId).ElapsedTime
$prev = Get-CloudyTreeSample $raw $RootId $started
$end = (Get-Date).AddMinutes($Minutes)
$samples = @()
while ((Get-Date) -lt $end) {
  Start-Sleep -Seconds $IntervalSec
  $sample = Get-CloudyTreeSample (Get-CimInstance Win32_PerfRawData_PerfProc_Process) $RootId $started
  $pct = Get-CloudyCpuPercent $prev $sample $cores
  $row = [pscustomobject]@{
    utc=[DateTime]::UtcNow.ToString("o")
    processes=$sample.Times.Count
    mb=[math]::Round($sample.CommitMiB,2)
    working_mib=[math]::Round($sample.WorkingMiB,2)
    cpu_pct=[math]::Round($pct,3)
  }
  $row | Export-Csv -Append -Path $out
  $samples += $row
  $prev = $sample
}
if ($samples.Count -lt 3) { throw "Not enough samples; run longer." }
$avgMb = ($samples | Measure-Object mb -Average).Average
$avgCpu = ($samples | Measure-Object cpu_pct -Average).Average
"Average private commit: {0:N1} MiB (budget {1})" -f $avgMb, $MaxMB
"Average private working set: {0:N1} MiB" -f ($samples | Measure-Object working_mib -Average).Average
"Average CPU: {0:N2}% (budget {1}%)" -f $avgCpu, $MaxCpuPct
"Samples: $($samples.Count) -> $out"
$fail = $avgMb -gt $MaxMB -or $avgCpu -gt $MaxCpuPct
if ($Soak) {
  if ($samples.Count -lt 20) { throw "Soak requires at least 20 samples." }
  $n = [int][math]::Floor($samples.Count / 10)
  $startMb = ($samples[$n..(2*$n-1)] | Measure-Object mb -Average).Average
  $endMb = ($samples[(-$n)..-1] | Measure-Object mb -Average).Average
  $growth = ($endMb - $startMb) / $startMb * 100
  "Commit growth after warm-up: {0:N1}% (limit 10%)" -f $growth
  $fail = $growth -gt 10
}
if ($fail) { Write-Host "FAIL"; exit 1 } else { Write-Host "PASS" }
