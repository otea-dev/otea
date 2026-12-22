# TEMPORARY, removed before this branch lands. Only for a throwaway CI runner: it installs and
# uninstalls Otea on the computer it runs on.
param([string]$Previous, [string]$Next, [string]$Out)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'for a CI runner only' }
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Wins {
  delegate bool Each(IntPtr window, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
  [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr window, out uint key, out byte alpha, out uint flags);
  public class Seen { public int Pid; public string Title; public int Width; public int Height; }
  // The windows a person would see: shown, with a size, and not see-through.
  public static List<Seen> Shown() {
    var all = new List<Seen>();
    EnumWindows((window, data) => {
      if (!IsWindowVisible(window)) return true;
      Rect r; GetWindowRect(window, out r);
      if (r.Right - r.Left < 100 || r.Bottom - r.Top < 60) return true;
      if ((GetWindowLong(window, -20) & 0x80000) != 0) {
        uint key, flags; byte alpha;
        if (GetLayeredWindowAttributes(window, out key, out alpha, out flags) && (flags & 2) != 0 && alpha == 0) return true;
      }
      uint pid; GetWindowThreadProcessId(window, out pid);
      var text = new StringBuilder(256); GetWindowText(window, text, 256);
      all.Add(new Seen { Pid = (int)pid, Title = text.ToString(), Width = r.Right - r.Left, Height = r.Bottom - r.Top });
      return true;
    }, IntPtr.Zero);
    return all;
  }
}
'@

$dir = "$env:LOCALAPPDATA\Programs\Otea"
$log = Join-Path $Out 'timeline.txt'
$summary = [Collections.Generic.List[string]]::new()
function Say($line) { Write-Host $line; Add-Content $log $line }
function Result($line) { Say $line; $summary.Add($line) }

function Shot($name) {
  $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $picture = [System.Drawing.Bitmap]::new($bounds.Width, $bounds.Height)
  $on = [System.Drawing.Graphics]::FromImage($picture)
  $on.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $picture.Save((Join-Path $Out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $on.Dispose(); $picture.Dispose()
}

function AppProcesses { @(Get-Process Otea -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$dir\*" }) }
function AppWindow {
  $pids = @(AppProcesses | ForEach-Object Id)
  [Wins]::Shown() | Where-Object { $pids -contains $_.Pid -and $_.Width -ge 400 -and $_.Height -ge 300 } | Select-Object -First 1
}
function StopApp {
  foreach ($one in AppProcesses) { Stop-Process -Id $one.Id -Force -ErrorAction SilentlyContinue }
}
function RunSilent($file, $arguments) {
  $run = Start-Process -FilePath $file -ArgumentList $arguments -PassThru
  if (-not $run.WaitForExit(240000)) { throw "$file did not end" }
}
function OpenApp($project) {
  Start-Process -FilePath "$dir\Otea.exe" -ArgumentList '--project', "`"$project`""
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while (-not (AppWindow)) {
    if ($clock.Elapsed.TotalSeconds -gt 90) { Shot 'app-did-not-open'; throw 'the app did not open' }
    Start-Sleep -Milliseconds 200
  }
  Start-Sleep -Seconds 8
}

# Runs the installer with `arguments` and watches the desktop until it ends and, when the app is
# expected back, until its window is there. `quits`: the app that was open closes right after the
# installer starts, as quitAndInstall does it.
function Watch($label, $arguments, [bool]$appExpected) {
  $old = @(AppProcesses)
  $oldIds = @($old | ForEach-Object Id)
  Shot "$label-00000ms-before"
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $start = @{ FilePath = $Next; PassThru = $true }
  if ($arguments) { $start.ArgumentList = $arguments }
  $run = Start-Process @start
  foreach ($one in $old) { Stop-Process -Id $one.Id -Force -ErrorAction SilentlyContinue }
  $first = $null; $last = $null; $app = $null; $ended = $null; $next = 0; $titles = @{}
  while ($clock.Elapsed.TotalSeconds -lt 240) {
    $now = $clock.ElapsedMilliseconds
    $shown = [Wins]::Shown()
    $mine = @($shown | Where-Object { $_.Pid -eq $run.Id })
    if ($mine.Count -gt 0) {
      if ($null -eq $first) { $first = $now; Shot "$label-$('{0:00000}' -f $now)ms-window" }
      $last = $now
      foreach ($w in $mine) { $titles["$($w.Title) $($w.Width)x$($w.Height)"] = $true }
    }
    if ($null -eq $app) {
      $ids = @(AppProcesses | ForEach-Object Id | Where-Object { $oldIds -notcontains $_ })
      if ($shown | Where-Object { $ids -contains $_.Pid -and $_.Width -ge 400 -and $_.Height -ge 300 }) {
        $app = $now; Shot "$label-$('{0:00000}' -f $now)ms-app"
      }
    }
    if ($now -ge $next) { Shot "$label-$('{0:00000}' -f $now)ms"; $next += 1000 }
    if ($null -eq $ended -and $run.HasExited) { $ended = $now }
    if ($null -ne $ended -and ((-not $appExpected) -or $null -ne $app) -and $now - $ended -gt 4000) { break }
    if ($null -ne $ended -and $now - $ended -gt 90000) { break }
    Start-Sleep -Milliseconds 50
  }
  $s = { param($ms) if ($null -eq $ms) { 'never' } else { '{0:0.0} s' -f ($ms / 1000) } }
  Result "$label [$arguments]: window at $(& $s $first), last seen at $(& $s $last), installer ended at $(& $s $ended), app window at $(& $s $app). Windows of the installer: $($titles.Keys -join '; ')"
  $gap = if ($null -ne $last -and $null -ne $app) { '{0:0.0} s' -f (($app - $last) / 1000) } else { 'n/a' }
  Say "$label : between the installer's window going and the app's appearing: $gap"
  if ($mine.Count -gt 0) { throw "$label : the installer's window is still there" }
  if (-not $run.HasExited) { throw "$label : the installer did not end" }
  return @{ Window = $first; App = $app }
}

$failed = [Collections.Generic.List[string]]::new()
function Check($ok, $what) { if (-not $ok) { $failed.Add($what); Result "FAILED: $what" } }

# The previous version, installed and used.
RunSilent $Previous @('/S')
$before = (Get-Item "$dir\Otea.exe").VersionInfo.ProductVersion
$project = (New-Item -ItemType Directory -Force "$env:RUNNER_TEMP\proof-project").FullName
Push-Location $project
& "$dir\resources\bin\otea.cmd" init
$id = & "$dir\resources\bin\otea.cmd" projects current --json
Pop-Location
New-Item -ItemType Directory -Force "$env:APPDATA\Otea" | Out-Null
Set-Content "$env:APPDATA\Otea\proof-marker.txt" 'kept'
function DataStays($label) {
  Push-Location $project
  $now = & "$dir\resources\bin\otea.cmd" projects current --json
  Pop-Location
  Check ("$now" -eq "$id") "$label : the project is not the same"
  Check ((Get-Content "$env:APPDATA\Otea\proof-marker.txt" -ErrorAction SilentlyContinue) -eq 'kept') "$label : the app's data folder lost a file"
  Check (-not (Test-Path "$env:APPDATA\Otea\installing")) "$label : the installing flag stayed"
}

OpenApp $project
$r = Watch 'update-from-previous' @('--updated', '/S', '--force-run') $true
Check ($null -ne $r.Window) 'update from the previous version: no window'
Check ($null -ne $r.App) 'update from the previous version: the app did not reopen'
$after = (Get-Item "$dir\Otea.exe").VersionInfo.ProductVersion
Result "version $before -> $after"
DataStays 'update-from-previous'

Start-Sleep -Seconds 8
$r = Watch 'update-from-this' @('--updated', '--force-run') $true
Check ($null -ne $r.Window) 'update from this version: no window'
Check ($null -ne $r.App) 'update from this version: the app did not reopen'
DataStays 'update-from-this'

Start-Sleep -Seconds 8
$r = Watch 'install-on-quit' @('--updated', '/S') $false
Check ($null -eq $r.Window) 'an install on quit showed a window'
Check ($null -eq $r.App) 'an install on quit opened the app'
DataStays 'install-on-quit'

# A first install: nothing of Otea's on the computer but the person's data.
StopApp
RunSilent "$dir\Uninstall Otea.exe" @('/S')
$clock = [Diagnostics.Stopwatch]::StartNew()
while ((Test-Path "$dir\Otea.exe") -and $clock.Elapsed.TotalSeconds -lt 120) { Start-Sleep -Seconds 1 }
Start-Sleep -Seconds 5
$r = Watch 'first-install' $null $true
Check ($null -ne $r.Window) 'first install: no window'
Check ($null -ne $r.App) 'first install: the app did not open'
StopApp

$summary | ForEach-Object { "- $_" } | Add-Content $env:GITHUB_STEP_SUMMARY
if ($failed.Count) { throw ($failed -join '; ') }
