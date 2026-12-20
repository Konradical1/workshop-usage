@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $task=Get-ScheduledTask -TaskName 'Workshop-Network-Usage' -ErrorAction SilentlyContinue; if($task -and $task.Actions.Arguments -like '*workshop.cjs*--network*') {Stop-ScheduledTask -InputObject $task; Unregister-ScheduledTask -InputObject $task -Confirm:$false}"
node "./workshop.cjs" --disconnect
echo This computer has forgotten its pairing. Use Workshop Limits and choose off to remove any local caps.
echo On the Mac, use Workshop Limits, option 3, to forget the saved report.
pause
