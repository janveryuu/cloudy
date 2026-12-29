# PerfProc raw counters use 100 ns CPU units and an elapsed-time counter
# containing the process start timestamp. Key by both to guard PID reuse.
function Get-CloudyTreeSample($Processes, [int]$RootId, $Started) {
  $selected = @{}
  foreach ($p in $Processes) {
    if ($p.IDProcess -eq $RootId -and $p.ElapsedTime -eq $Started) { $selected[$RootId] = $p }
  }
  if (!$selected.Count) { throw "Cloudy process $RootId exited or restarted." }
  do {
    $before = $selected.Count
    foreach ($p in $Processes) {
      $parent = $selected[[int]$p.CreatingProcessID]
      if ($null -ne $parent -and $p.ElapsedTime -ge $parent.ElapsedTime) {
        $selected[[int]$p.IDProcess] = $p
      }
    }
  } while ($selected.Count -gt $before)
  $times = @{}
  $ws = 0.0
  $commit = 0.0
  foreach ($p in $selected.Values) {
    $times["$($p.IDProcess)/$($p.ElapsedTime)"] = [double]$p.PercentProcessorTime
    $ws += $p.WorkingSetPrivate
    $commit += $p.PrivateBytes
  }
  [pscustomobject]@{ Times=$times; WorkingMiB=$ws/1MB; CommitMiB=$commit/1MB; Stamp=$selected[$RootId].Timestamp_Sys100NS }
}

function Get-CloudyCpuPercent($Previous, $Current, [int]$Cores) {
  $elapsed = [double]$Current.Stamp - [double]$Previous.Stamp
  if ($elapsed -le 0) { throw 'No elapsed counter time. Increase the sampling interval.' }
  $total = 0.0
  foreach ($key in $Current.Times.Keys) {
    # New children contribute their lifetime CPU. Exited processes cannot
    # subtract their previous lifetime totals from this interval.
    $total += [Math]::Max(0.0, $Current.Times[$key] - [double]$Previous.Times[$key])
  }
  100 * $total / $elapsed / $Cores
}
