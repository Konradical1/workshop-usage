@echo off
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0setup.ps1"
if errorlevel 1 echo Setup is incomplete. See the message above.
pause
