# TEMPORARY, removed before this branch lands. Only for a throwaway CI runner: it installs and
# uninstalls Otea on the computer it runs on.
param([string]$Case, [string]$Out)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'for a CI runner only' }
New-Item -ItemType Directory -Force $Out | Out-Null
# The installer as the app starts it: without this step's PowerShell 7 module path, under which the
# installer finds Windows PowerShell unusable and takes its other way (tasklist).
$env:PSModulePath = @([Environment]::GetEnvironmentVariable('PSModulePath', 'User'), [Environment]::GetEnvironmentVariable('PSModulePath', 'Machine') | Where-Object { $_ -and $_ -notmatch '\\PowerShell\\7' }) -join ';'
$dir = "$env:LOCALAPPDATA\Programs\Otea"
$sibling = "$env:LOCALAPPDATA\Programs\OteaBeta"
$log = Join-Path $Out 'measure.txt'
function Say($line) { Write-Host $line; Add-Content $log $line }
function Built($which) { (Get-ChildItem "installers\$which\*.exe").FullName }
function Under {
  @(Get-CimInstance -ClassName Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith("$dir\", 'CurrentCultureIgnoreCase') })
}
function Held($id) { $p = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($p) { $null = $p.Handle }; $p }
function Picture($file) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = New-Object Drawing.Bitmap $area.Width, $area.Height
  [Drawing.Graphics]::FromImage($image).CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size)
  $image.Save($file)
}

$first = Built ($(if ($Case -eq 'before-in-place') { 'before' } else { 'fixed' }))
$later = Built 'later'
$agents = @{ 'before-in-place' = @(); 'fixed-in-place' = @('wait'); 'fixed-two' = @('wait', 'mcp'); 'fixed-uninstall' = @('wait') }[$Case]
$inPlace = $Case -like '*-in-place'

$install = Start-Process -FilePath $first -ArgumentList '/S' -PassThru
if (-not $install.WaitForExit(240000)) { throw 'the first install did not end' }

# A program of a neighbouring folder, whose path starts as the install folder's does.
New-Item -ItemType Directory -Force $sibling | Out-Null
Copy-Item (Get-Command node).Source "$sibling\neighbour.exe"
$neighbour = Start-Process -FilePath "$sibling\neighbour.exe" -ArgumentList '-e "setTimeout(()=>{},900000)"' -WindowStyle Hidden -PassThru
$null = $neighbour.Handle

$project = (New-Item -ItemType Directory -Force "$env:RUNNER_TEMP\project").FullName
Push-Location $project
& "$dir\resources\bin\otea.cmd" init | Out-Null
Pop-Location
foreach ($agent in $agents) {
  $otea = "`"$dir\resources\bin\otea.cmd`""
  $line = if ($agent -eq 'mcp') { "ping -n 900 127.0.0.1 | $otea mcp" } else { "$otea wait --turn agent --as prober --timeout 30m" }
  Start-Process -FilePath cmd.exe -ArgumentList "/d /s /c `"$line`"" -WorkingDirectory $project -WindowStyle Hidden `
    -RedirectStandardOutput "$Out\$agent.out" -RedirectStandardError "$Out\$agent.err" | Out-Null
}
Start-Sleep -Seconds 15

$watched = @(Under | ForEach-Object { Held $_.ProcessId })
Say "== $Case"
Say "  running before: $($watched.Count) under the install folder; neighbour $($neighbour.Id) running: $(-not $neighbour.HasExited)"
# The template runs the old uninstaller from the install folder when its copy in %TEMP% cannot be
# started. Here the copy cannot: its name is given a debugger that does not exist.
if ($inPlace) {
  $block = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options\old-uninstaller.exe'
  New-Item -Path $block -Force | Out-Null
  Set-ItemProperty -Path $block -Name Debugger -Value 'C:\no-such-program.exe'
}
$uninstall = $Case -eq 'fixed-uninstall'
$clock = [Diagnostics.Stopwatch]::StartNew()
if ($uninstall) { $run = Start-Process -FilePath "$dir\Uninstall Otea.exe" -ArgumentList '/S' -PassThru }
else {
  $arguments = if ($Case -eq 'fixed-in-place') { @('--updated', '/S', '--force-run') } else { @('--updated', '/S') }
  $run = Start-Process -FilePath $later -ArgumentList $arguments -PassThru
}
$null = $run.Handle
$gone = @{}
$seen = @{}
$done = { $run.HasExited -and (-not $uninstall -or -not (Test-Path "$dir\Otea.exe")) }
while (-not (& $done) -and $clock.Elapsed.TotalSeconds -lt 180) {
  foreach ($p in @($watched) + $neighbour) {
    if ($p.HasExited -and -not $gone.ContainsKey($p.Id)) {
      $gone[$p.Id] = $true
      $what = if ($p.Id -eq $neighbour.Id) { 'NEIGHBOUR' } else { 'agent process' }
      Say ("  {0} {1} ended at {2:n1} s with code {3}" -f $what, $p.Id, $clock.Elapsed.TotalSeconds, $p.ExitCode)
    }
  }
  foreach ($c in Get-CimInstance Win32_Process -Filter "Name='Uninstall Otea.exe' OR Name='old-uninstaller.exe' OR Name='Un_A.exe' OR Name='powershell.exe' OR Name='taskkill.exe'") {
    $said = "$($c.Name) $($c.CommandLine)"
    if ($said -notmatch 'tmp-update-proof' -and -not $seen.ContainsKey($said)) {
      $seen[$said] = $true
      Say ("  at {0:n1} s: {1}" -f $clock.Elapsed.TotalSeconds, $said)
    }
  }
  Start-Sleep -Milliseconds 100
}
$ended = $run.HasExited
if (-not $ended) {
  Picture (Join-Path $Out 'still-running.png')
  Say "  still running; its children:"
  Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq $run.Id } | ForEach-Object { Say "    $($_.Name) $($_.CommandLine)" }
}
$code = if ($ended) { $run.ExitCode } else { 'still running after 180 s' }
$seconds = [int]$clock.Elapsed.TotalSeconds
Start-Sleep -Seconds 5
$alive = @($watched | Where-Object { -not $_.HasExited })
Say "  exit $code after $seconds s; agent processes still alive: $($alive.Count); neighbour alive: $(-not $neighbour.HasExited)"
$exe = Get-Item "$dir\Otea.exe" -ErrorAction SilentlyContinue
$cli = Get-Content "$dir\resources\otea\package.json" -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
Say "  after: Otea.exe [$($exe.VersionInfo.ProductVersion)]; resources\otea [$($cli.version)]; files under the folder: $(@(Get-ChildItem $dir -Recurse -File -ErrorAction SilentlyContinue).Count)"
foreach ($one in Under) { Stop-Process -Id $one.ProcessId -Force -ErrorAction SilentlyContinue }
if (-not $run.HasExited) { Stop-Process -Id $run.Id -Force -ErrorAction SilentlyContinue }
if (-not $neighbour.HasExited) { Stop-Process -Id $neighbour.Id -Force }
Get-Content $log | Add-Content $env:GITHUB_STEP_SUMMARY
