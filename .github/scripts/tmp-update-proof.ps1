# TEMPORARY, removed before this branch lands. Only for a throwaway CI runner: it installs and
# updates Otea on the computer it runs on.
param([string]$Out)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'for a CI runner only' }
New-Item -ItemType Directory -Force $Out | Out-Null
# The installer as the app starts it: without this step's PowerShell 7 module path, under which the
# installer finds Windows PowerShell unusable and takes its other way (tasklist).
$env:PSModulePath = @([Environment]::GetEnvironmentVariable('PSModulePath', 'User'), [Environment]::GetEnvironmentVariable('PSModulePath', 'Machine') | Where-Object { $_ -and $_ -notmatch '\\PowerShell\\7' }) -join ';'
$dir = "$env:LOCALAPPDATA\Programs\Otea"
$sibling = "$env:LOCALAPPDATA\Programs\OteaBeta"
$flag = "$env:APPDATA\Otea\installing"
$log = Join-Path $Out 'measure.txt'
$script:failed = @()
function Say($line) { Write-Host $line; Add-Content $log $line }
function Expect($ok, $what) {
  if ($ok) { Say "  ok: $what" } else { Say "  FAILED: $what"; $script:failed += $what }
}
function Under {
  @(Get-CimInstance -ClassName Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith("$dir\", 'OrdinalIgnoreCase') })
}
function Version { (Get-Item "$dir\Otea.exe").VersionInfo.ProductVersion }
# Runs an installer and says whether its flag was there while it ran.
function Install($file, $arguments) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $run = Start-Process -FilePath $file -ArgumentList $arguments -PassThru
  $null = $run.Handle
  $flagged = $false
  while (-not $run.HasExited -and $clock.Elapsed.TotalSeconds -lt 240) {
    if (Test-Path $flag) { $flagged = $true }
    Start-Sleep -Milliseconds 50
  }
  if (-not $run.HasExited) { Stop-Process -Id $run.Id -Force; throw "$file did not end in 240 s" }
  Say ("  installer [{0}] ended with code {1} after {2:n1} s" -f ($arguments -join ' '), $run.ExitCode, $clock.Elapsed.TotalSeconds)
  $flagged
}

$first = (Get-ChildItem 'installers\published\*.exe').FullName
$later = (Get-ChildItem 'installers\later\*.exe').FullName
$null = Install $first @('/S')
$was = Version
Say "installed $was"

# A program of a neighbouring folder, whose path starts as the install folder's does.
New-Item -ItemType Directory -Force $sibling | Out-Null
Copy-Item (Get-Command node).Source "$sibling\neighbour.exe"
$neighbour = Start-Process -FilePath "$sibling\neighbour.exe" -ArgumentList '-e "setTimeout(()=>{},900000)"' -WindowStyle Hidden -PassThru
$null = $neighbour.Handle

Say '== what cannot be ended: the installer gives up (both its questions, silent)'
Copy-Item (Get-Command node).Source "$dir\respawned.exe"
$starts = Join-Path $Out 'starts.txt'
$again = Join-Path $env:RUNNER_TEMP 'again.ps1'
Set-Content $again @'
param($Program, $Starts)
while ($true) {
  $p = Start-Process -FilePath $Program -ArgumentList '-e "setTimeout(()=>{},900000)"' -WindowStyle Hidden -PassThru
  Add-Content $Starts $p.Id
  $p.WaitForExit()
}
'@
$keeper = Start-Process -FilePath powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$again`" -Program `"$dir\respawned.exe`" -Starts `"$starts`"" -WindowStyle Hidden -PassThru
$null = $keeper.Handle
Start-Sleep -Seconds 5
$flagged = Install $later @('/S')
$count = @(Get-Content $starts).Count
Expect $flagged 'the flag was there while it ran'
Expect (-not (Test-Path $flag)) 'the flag is gone once it gave up'
Expect ($count -ge 4) "it tried to end it three times (started $count times)"
Expect ((Version) -eq $was) "the installed version is still $was"
Expect (-not $neighbour.HasExited) 'the neighbour is alive'
Stop-Process -Id $keeper.Id -Force
$keeper.WaitForExit()
foreach ($one in Under) { Stop-Process -Id $one.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
Remove-Item "$dir\respawned.exe"

Say '== an update with one `otea wait` running'
$project = (New-Item -ItemType Directory -Force "$env:RUNNER_TEMP\project").FullName
Push-Location $project
& "$dir\resources\bin\otea.cmd" init | Out-Null
Pop-Location
$line = "`"$dir\resources\bin\otea.cmd`" wait --turn agent --as prober --timeout 30m"
Start-Process -FilePath cmd.exe -ArgumentList "/d /s /c `"$line`"" -WorkingDirectory $project -WindowStyle Hidden `
  -RedirectStandardOutput "$Out\wait.out" -RedirectStandardError "$Out\wait.err" | Out-Null
Start-Sleep -Seconds 15
$running = @(Under)
Expect ($running.Count -eq 1) "one process runs from the install folder ($($running.Count))"
$waiting = Get-Process -Id $running[0].ProcessId
$null = $waiting.Handle
$flagged = Install $later @('--updated', '/S')
Start-Sleep -Seconds 5
Expect $waiting.HasExited 'the lone otea wait was ended'
Expect (-not $neighbour.HasExited) 'the neighbour is alive'
Expect ($flagged) 'the flag was there while it ran'
Expect (-not (Test-Path $flag)) 'the flag is gone'
Expect ((Version) -like '0.27.0*') "updated: Otea.exe $(Version)"
$cli = Get-Content "$dir\resources\otea\package.json" -Raw | ConvertFrom-Json
Expect ($cli.version -eq '0.27.0') "updated: resources\otea $($cli.version)"

foreach ($one in Under) { Stop-Process -Id $one.ProcessId -Force -ErrorAction SilentlyContinue }
if (-not $neighbour.HasExited) { Stop-Process -Id $neighbour.Id -Force }
Get-Content $log | Add-Content $env:GITHUB_STEP_SUMMARY
if ($script:failed.Count -gt 0) { throw "failed: $($script:failed -join '; ')" }
