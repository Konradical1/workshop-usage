param([switch]$Check)
$ErrorActionPreference='Stop'
$local = Join-Path $HOME 'Workshop Usage'
$root = Join-Path $env:LOCALAPPDATA 'WorkshopReporter'
$bundle = Join-Path $root 'workshop.cjs'
$node = (Get-Command node.exe).Source
$taskName = 'Workshop-Network-Usage'
$current = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($current -and $current.Actions.Arguments -notlike "*$bundle*--network*") { throw 'A different scheduled task has the same name.' }
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument ('--headless "'+$node+'" "'+$bundle+'" --network --no-open') -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(5)) -RepetitionInterval (New-TimeSpan -Minutes 5)
$user=[Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 4)
if ($Check) { Write-Host 'Task definition valid.'; return }
if (!(Test-Path (Join-Path $local 'reporter.json'))) {throw 'Pair with the Mac first.'}
New-Item -ItemType Directory -Force -Path $root | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'workshop.cjs') -Destination $bundle -Force
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Host 'Reporting enabled. Keep local T3 running with internet access. Reports and limit changes sync every five minutes.'
Write-Host 'If you add limits, review /hooks in Codex and accept Claude hooks if prompted. Start new sessions.'
