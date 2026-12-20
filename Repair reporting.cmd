@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $source=Join-Path (Get-Location) 'reporter.ps1'; & $source"
if errorlevel 1 (
 echo Could not register the background task. Leave this window open for live reporting instead.
 node "./workshop.cjs" --network --watch --no-open
)
pause
