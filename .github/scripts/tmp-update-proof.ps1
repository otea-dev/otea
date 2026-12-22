# TEMPORARY, removed before this branch lands. Only for a throwaway CI runner: it installs and
# uninstalls Otea on the computer it runs on.
param([string]$Out)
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
$before = (Get-ChildItem "$env:RUNNER_TEMP\before\*.exe").FullName
$fixed = (Get-ChildItem "$env:RUNNER_TEMP\fixed\*.exe").FullName
$later = (Get-ChildItem "$env:RUNNER_TEMP\later\*.exe").FullName

function Under {
  @(Get-CimInstance -ClassName Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith("$dir\", 'CurrentCultureIgnoreCase') })
}
function RunSilent($file, $arguments) {
  $run = Start-Process -FilePath $file -ArgumentList $arguments -PassThru
  if (-not $run.WaitForExit(240000)) { throw "$file did not end" }
}
function Held($id) { $p = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($p) { $null = $p.Handle }; $p }

# The template runs the old uninstaller from the install folder when its copy in %TEMP% cannot be
# started. Here the copy cannot: its name is given a debugger that does not exist.
$block = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options\old-uninstaller.exe'
function Block($on) {
  if ($on) { New-Item -Path $block -Force | Out-Null; Set-ItemProperty -Path $block -Name Debugger -Value 'C:\no-such-program.exe' }
  elseif (Test-Path $block) { Remove-Item -Path $block -Recurse -Force }
}

# A program of a neighbouring folder, whose path starts as the install folder's does.
New-Item -ItemType Directory -Force $sibling | Out-Null
Copy-Item (Get-Command node).Source "$sibling\neighbour.exe"

function Case($label, $first, [string[]]$agents, [bool]$inPlace, $action, [string[]]$arguments) {
  Say "== $label"
  if (Test-Path "$dir\Uninstall Otea.exe") {
    RunSilent "$dir\Uninstall Otea.exe" @('/S')
    $wait = [Diagnostics.Stopwatch]::StartNew()
    while ((Test-Path "$dir\Otea.exe") -and $wait.Elapsed.TotalSeconds -lt 120) { Start-Sleep -Seconds 1 }
    Start-Sleep -Seconds 5
  }
  RunSilent $first @('/S')
  $project = (New-Item -ItemType Directory -Force "$env:RUNNER_TEMP\$label").FullName
  Push-Location $project
  & "$dir\resources\bin\otea.cmd" init | Out-Null
  Pop-Location
  $env:OTEA_BIN = "$dir\resources\bin\otea.cmd"
  foreach ($agent in $agents) {
    $line = if ($agent -eq 'mcp') { "ping -n 900 127.0.0.1 | `"$env:OTEA_BIN`" mcp" } else { "`"$env:OTEA_BIN`" wait --turn agent --as prober-$label --timeout 30m" }
    Start-Process -FilePath cmd.exe -ArgumentList "/d /s /c `"$line`"" -WorkingDirectory $project -WindowStyle Hidden `
      -RedirectStandardOutput "$Out\$label-$agent.out" -RedirectStandardError "$Out\$label-$agent.err" | Out-Null
  }
  $neighbour = Start-Process -FilePath "$sibling\neighbour.exe" -ArgumentList '-e "setTimeout(()=>{},900000)"' -WindowStyle Hidden -PassThru
  Start-Sleep -Seconds 15
  $watched = @(Under | ForEach-Object { Held $_.ProcessId })
  Say "  running before: $($watched.Count) under the install folder, neighbour $($neighbour.Id)"
  Block $inPlace
  $clock = [Diagnostics.Stopwatch]::StartNew()
  if ($action -eq 'uninstall') { $run = Start-Process -FilePath "$dir\Uninstall Otea.exe" -ArgumentList '/S' -PassThru }
  else { $run = Start-Process -FilePath $action -ArgumentList $arguments -PassThru }
  $gone = @{}
  $seen = @{}
  $done = { $run.HasExited -and ($action -ne 'uninstall' -or -not (Test-Path "$dir\Otea.exe")) }
  while (-not (& $done) -and $clock.Elapsed.TotalSeconds -lt 240) {
    foreach ($p in $watched) {
      if ($p.HasExited -and -not $gone.ContainsKey($p.Id)) {
        $gone[$p.Id] = $true
        Say ("  agent process {0} ended at {1:n1} s with code {2}" -f $p.Id, $clock.Elapsed.TotalSeconds, $p.ExitCode)
      }
    }
    foreach ($c in Get-CimInstance Win32_Process -Filter "Name='Uninstall Otea.exe' OR Name='old-uninstaller.exe' OR Name='Un_A.exe'") {
      $said = "$($c.Name) $($c.CommandLine)"
      if (-not $seen.ContainsKey($said)) { $seen[$said] = $true; Say ("  at {0:n1} s: {1}" -f $clock.Elapsed.TotalSeconds, $said) }
    }
    Start-Sleep -Milliseconds 100
  }
  $code = if ($run.HasExited) { $run.ExitCode } else { 'still running after 240 s' }
  $seconds = [int]$clock.Elapsed.TotalSeconds
  Block $false
  Start-Sleep -Seconds 5
  $alive = @($watched | Where-Object { -not $_.HasExited })
  Say "  exit $code after $seconds s; agent processes still alive: $($alive.Count); neighbour alive: $(-not $neighbour.HasExited)"
  $exe = Get-Item "$dir\Otea.exe" -ErrorAction SilentlyContinue
  $cli = Get-Content "$dir\resources\otea\package.json" -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
  Say "  after: Otea.exe [$($exe.VersionInfo.ProductVersion)]; resources\otea [$($cli.version)]; files under the folder: $(@(Get-ChildItem $dir -Recurse -File -ErrorAction SilentlyContinue).Count)"
  foreach ($one in Under) { Stop-Process -Id $one.ProcessId -Force -ErrorAction SilentlyContinue }
  if (-not $run.HasExited) { Stop-Process -Id $run.Id -Force -ErrorAction SilentlyContinue }
  if (-not $neighbour.HasExited) { Stop-Process -Id $neighbour.Id -Force }
  Start-Sleep -Seconds 3
}

# The uninstaller as it was before this fix, run in place: the failure this is about.
Case 'before-in-place' $before @() $true $later @('--updated', '/S')
# This build's, run in place, with one wait running.
Case 'fixed-in-place' $fixed @('wait') $true $later @('--updated', '/S', '--force-run')
# The usual way, with two processes: the template's own search and kill.
Case 'fixed-two' $fixed @('wait', 'mcp') $false $later @('--updated', '/S')
# A plain uninstall with one wait running.
Case 'fixed-uninstall' $fixed @('wait') $false 'uninstall' @()
Get-Content $log | Add-Content $env:GITHUB_STEP_SUMMARY
