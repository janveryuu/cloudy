$ErrorActionPreference = "Stop"
. "$PSScriptRoot/perf-samples.ps1"
function New-PerfRow($id, $parent, $start, $cpu) {
  [pscustomobject]@{IDProcess=$id;CreatingProcessID=$parent;ElapsedTime=$start;PercentProcessorTime=$cpu;PrivateBytes=2MB;WorkingSetPrivate=1MB;Timestamp_Sys100NS=1000}
}
$a = Get-CloudyTreeSample @(
  (New-PerfRow 1 0 10 100)
  (New-PerfRow 3 2 12 300)
  (New-PerfRow 2 1 11 200)
  (New-PerfRow 4 1 5 800)
) 1 10
if ($a.Times.Count -ne 3 -or $a.CommitMiB -ne 6 -or $a.WorkingMiB -ne 3) { throw 'Invalid process tree or memory totals' }
$b = Get-CloudyTreeSample @(
  (New-PerfRow 1 0 10 200)
  (New-PerfRow 2 1 22 50)
) 1 10
$b.Stamp = 2000
if ((Get-CloudyCpuPercent $a $b 2) -ne 7.5) { throw 'Child exit or PID reuse corrupted CPU' }
$failed = $false
try { Get-CloudyTreeSample @((New-PerfRow 1 0 15 0)) 1 10 } catch { $failed = $true }
if (!$failed) { throw 'Missing root went undetected' }
'PASS - process tree, memory, CPU, child exit, PID reuse and root restart'
