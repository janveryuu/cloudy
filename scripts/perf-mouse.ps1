<#
  Measures Cloudy's CPU while the mouse moves, which perf-check.ps1 cannot see.

    ./scripts/perf-mouse.ps1 -RootId <main cloudy.exe pid>

  Each phase moves the pointer along a fixed path (no clicks, no keys), then
  the pointer goes back where it was. Touch the mouse and the test stops.
#>
param(
  [Parameter(Mandatory)][int]$RootId,
  [int]$PhaseSec = 9,
  # Wait for this much quiet before taking the pointer, up to WaitSec.
  [int]$IdleSec = 4,
  [int]$WaitSec = 30
)
$ErrorActionPreference = "Stop"
Add-Type @'
using System; using System.Collections.Generic; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class CloudyMouse {
  public struct P { public int x, y; } public struct R { public int l, t, r, b; } struct LII { public uint size, time; }
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LII l);
  [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);
  [DllImport("winmm.dll")] static extern uint timeEndPeriod(uint ms);
  delegate bool E(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(E e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  public static double IdleSeconds() { var l = new LII { size = 8 }; GetLastInputInfo(ref l); return unchecked((uint)Environment.TickCount - l.time) / 1000.0; }
  public static Dictionary<string, R> Windows(uint pid) {
    var o = new Dictionary<string, R>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) { var s = new StringBuilder(200); GetWindowText(h, s, 200); R r; GetWindowRect(h, out r); if (s.Length > 0) o[s.ToString()] = r; } return true; }, IntPtr.Zero);
    return o;
  }
  /// Ellipse at about 120 positions a second. False when someone else moved the pointer.
  public static bool Move(double cx, double cy, double rx, double ry, double seconds) {
    timeBeginPeriod(1);
    try {
      var sw = Stopwatch.StartNew(); P last = new P(), p; bool first = true;
      while (sw.Elapsed.TotalSeconds < seconds) {
        if (!first) { GetCursorPos(out p); if (Math.Abs(p.x - last.x) + Math.Abs(p.y - last.y) > 6) return false; }
        double a = sw.Elapsed.TotalSeconds * Math.PI;
        last.x = (int)(cx + rx * Math.Cos(a)); last.y = (int)(cy + ry * Math.Sin(a));
        SetCursorPos(last.x, last.y); first = false; Thread.Sleep(8);
      }
      return true;
    } finally { timeEndPeriod(1); }
  }
}
'@
[void][CloudyMouse]::SetProcessDpiAwarenessContext([IntPtr]-4)
$cores = [Environment]::ProcessorCount

function Get-Tree {
  $all = Get-CimInstance Win32_Process
  $ids = @($RootId)
  do { $n = $ids.Count; $ids = @($ids + ($all | Where-Object { $_.ParentProcessId -in $ids } | ForEach-Object ProcessId) | Select-Object -Unique) } while ($ids.Count -gt $n)
  $ids
}
function Get-Cpu($ids) {
  $t = @{}
  foreach ($p in Get-Process -Id $ids -ErrorAction SilentlyContinue) { $t[$p.Id] = $p.TotalProcessorTime.TotalMilliseconds }
  $t
}

$wins = [CloudyMouse]::Windows($RootId)
$pet = $wins["Cloudy"]; $island = $wins["Cloudy island"]; $dock = $wins["Cloudy dock"]
if (-not $wins.ContainsKey("Cloudy") -or -not $wins.ContainsKey("Cloudy island")) { throw "Show the pet and the island first." }
$deadline = (Get-Date).AddSeconds($WaitSec)
while ([CloudyMouse]::IdleSeconds() -lt $IdleSec) {
  if ((Get-Date) -gt $deadline) { throw "The PC is in use; try again when nobody is using the mouse." }
  Start-Sleep -Milliseconds 300
}
$home0 = New-Object CloudyMouse+P; [void][CloudyMouse]::GetCursorPos([ref]$home0)
# cx, cy, rx, ry in physical pixels; null = pointer still.
$phases = [ordered]@{
  "still"                 = $null
  "far from everything"   = @(230, 500, 120, 90)
  "empty part of island"  = @((($island.l + $island.r) / 2), ($island.b - 130), 200, 60)
  "empty part of pet"     = @(($pet.l + 90), ($pet.t + 50), 60, 30)
}
if ($wins.ContainsKey("Cloudy dock")) { $phases["above the dock"] = @(500, ($dock.t + 20), 220, 15) }
$ids = Get-Tree
try {
  foreach ($name in $phases.Keys) {
    $q = $phases[$name]
    if ($q) { [void][CloudyMouse]::Move($q[0], $q[1], $q[2], $q[3], 1) } else { Start-Sleep 1 }
    $a = Get-Cpu $ids; $sw = [Diagnostics.Stopwatch]::StartNew()
    if ($q) { if (-not [CloudyMouse]::Move($q[0], $q[1], $q[2], $q[3], $PhaseSec)) { throw "Someone moved the mouse; test stopped." } }
    else { Start-Sleep $PhaseSec }
    $el = $sw.Elapsed.TotalMilliseconds; $b = Get-Cpu $ids
    $sum = 0; foreach ($k in $b.Keys) { if ($a.ContainsKey($k)) { $sum += $b[$k] - $a[$k] } }
    [pscustomobject]@{ phase = $name; cpu_pct = [math]::Round($sum / $el / $cores * 100, 2) }
  }
} finally { [void][CloudyMouse]::SetCursorPos($home0.x, $home0.y) }
