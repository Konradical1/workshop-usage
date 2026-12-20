@echo off
where node >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22 or newer for this optional report, or use Usage in T3.
  pause
  exit /b 1
)
node "%~dp0workshop.cjs" %*
if errorlevel 1 pause
