@echo off
setlocal
if /i "%~1"=="-Check" (
  powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0setup.ps1" -Check
  exit /b
)
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0setup.ps1"
if errorlevel 1 (
  echo Setup is incomplete. See the message above.
  echo If Windows blocked the script, see Windows setup and troubleshooting in README.md.
  pause
  exit /b 1
)
pause
