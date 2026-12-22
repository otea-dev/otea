# TEMPORARY, removed before this branch lands. Only for a throwaway CI runner: it installs and
# uninstalls Otea on the computer it runs on.
param([string]$Previous, [string]$Next, [string]$Out)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'for a CI runner only' }
New-Item -ItemType Directory -Force $Out | Out-Null
# The installer as the app starts it: without this step's PowerShell 7 module path, under which the
# installer finds Windows PowerShell unusable and takes its other way (tasklist).
$env:PSModulePath = @([Environment]::GetEnvironmentVariable('PSModulePath', 'User'), [Environment]::GetEnvironmentVariable('PSModulePath', 'Machine') | Where-Object { $_ -and $_ -notmatch '\\PowerShell\\7' }) -join ';'
$dir = "$env:LOCALAPPDATA\Programs\Otea"
$log = Join-Path $Out 'measure.txt'
function Say($line) { Write-Host $line; Add-Content $log $line }

# Every process whose program is under the install folder, as the installer asks for them.
function Under {
  @(Get-CimInstance -ClassName Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($dir, 'CurrentCultureIgnoreCase') })
}
function RunSilent($file, $arguments) {
  $run = Start-Process -FilePath $file -ArgumentList $arguments -PassThru
  if (-not $run.WaitForExit(240000)) { throw "$file did not end" }
}

# The claim itself, in the Windows PowerShell the installer uses.
$probe = @'
$one = Get-CimInstance -ClassName Win32_Process | ? { $_.ProcessId -eq $PID }
"PowerShell $($PSVersionTable.PSVersion): Count of one CIM object = [$($one.Count)], of @() = [$(@($one).Count)]"
'@
Set-Content "$env:RUNNER_TEMP\probe.ps1" $probe
Say (powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:RUNNER_TEMP\probe.ps1")

function Case($label, [string[]]$agents, [string[]]$arguments) {
  Say "== $label : installer $arguments"
  if (Test-Path "$dir\Uninstall Otea.exe") {
    RunSilent "$dir\Uninstall Otea.exe" @('/S')
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while ((Test-Path "$dir\Otea.exe") -and $clock.Elapsed.TotalSeconds -lt 120) { Start-Sleep -Seconds 1 }
    Start-Sleep -Seconds 5
  }
  RunSilent $Previous @('/S')
  $project = (New-Item -ItemType Directory -Force "$env:RUNNER_TEMP\$label").FullName
  Push-Location $project
  & "$dir\resources\bin\otea.cmd" init | Out-Null
  Pop-Location
  $env:OTEA_BIN = "$dir\resources\bin\otea.cmd"
  foreach ($agent in $agents) {
    # `mcp` reads its requests from a pipe that stays open.
    $line = if ($agent -eq 'mcp') { "ping -n 900 127.0.0.1 | `"$env:OTEA_BIN`" mcp" } else { "`"$env:OTEA_BIN`" wait --turn agent --as prober-$label --timeout 30m" }
    Start-Process -FilePath cmd.exe -ArgumentList "/d /s /c `"$line`"" -WorkingDirectory $project -WindowStyle Hidden `
      -RedirectStandardOutput "$Out\$label-$agent.out" -RedirectStandardError "$Out\$label-$agent.err" | Out-Null
  }
  Start-Sleep -Seconds 15
  $before = Under
  Say "under the install folder before: $($before.Count) -> $(($before | ForEach-Object { "$($_.ProcessId) $($_.Name) [$($_.CommandLine)]" }) -join ' | ')"
  $listed = node .github/scripts/tmp-list.mjs "$dir\resources\otea\src\cli\main.ts"
  Say "the window would list: $listed"
  $clock = [Diagnostics.Stopwatch]::StartNew()
  # Each watched process is held by a handle, so its exit code can be read once it is gone.
  $watched = @($before | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($p) { $null = $p.Handle; $p } })
  $run = Start-Process -FilePath $Next -ArgumentList $arguments -PassThru
  $gone = @{}
  $asked = @{}
  while (-not $run.HasExited -and $clock.Elapsed.TotalSeconds -lt 240) {
    foreach ($p in $watched) {
      if ($p.HasExited -and -not $gone.ContainsKey($p.Id)) {
        $gone[$p.Id] = $true
        Say ("  process {0} ended at {1:n1} s with code {2}" -f $p.Id, $clock.Elapsed.TotalSeconds, $p.ExitCode)
      }
    }
    foreach ($c in Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='taskkill.exe' OR Name='cmd.exe' OR Name LIKE '%uninstall%' OR Name LIKE 'Un_%'") {
      $said = "$($c.Name) $($c.CommandLine)"
      if ($said -match 'Otea|Stop-Process|taskkill|Get-CimInstance' -and $said -notmatch 'otea\.cmd' -and -not $asked.ContainsKey($said)) {
        $asked[$said] = $true
        Say ("  at {0:n1} s: {1}" -f $clock.Elapsed.TotalSeconds, $said)
      }
    }
    Start-Sleep -Milliseconds 100
  }
  $ended = $run.HasExited
  $code = if ($ended) { $run.ExitCode } else { 'still running after 240 s' }
  $seconds = [int]$clock.Elapsed.TotalSeconds
  Start-Sleep -Seconds 5
  $alive = @($before | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($p -and $p.ProcessName -eq 'Otea') { $p } })
  Say "installer: $code after $seconds s. Processes from before still alive: $($alive.Count) $(($alive | ForEach-Object Id) -join ',')"
  $exe = Get-Item "$dir\Otea.exe" -ErrorAction SilentlyContinue
  $cli = Get-Content "$dir\resources\otea\package.json" -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
  Say "after: Otea.exe $($exe.VersionInfo.ProductVersion); resources\otea $($cli.version); files under the folder: $(@(Get-ChildItem $dir -Recurse -File -ErrorAction SilentlyContinue).Count)"
  foreach ($one in Under) { Stop-Process -Id $one.ProcessId -Force -ErrorAction SilentlyContinue }
  if (-not $ended) { Stop-Process -Id $run.Id -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 3
}

Case 'one-wait-quit' @('wait') @('--updated', '/S')
Case 'one-wait-restart' @('wait') @('--updated', '/S', '--force-run')
Case 'one-mcp-restart' @('mcp') @('--updated', '/S', '--force-run')
Case 'wait-and-mcp' @('wait', 'mcp') @('--updated', '/S')
Get-Content $log | Add-Content $env:GITHUB_STEP_SUMMARY
