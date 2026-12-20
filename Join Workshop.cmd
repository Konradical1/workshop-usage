@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 (
 echo Install Node.js 22 or newer from https://nodejs.org/ and try again.
 pause
 exit /b 1
)
echo Use the same private Tailscale network as your Mac. Open local T3 Code first.
echo This adds a Windows task to report usage every five minutes while signed in.
echo You can stop it with Disconnect Workshop.cmd. Your T3 sign-in stays unchanged.
node "./workshop.cjs" --join --no-open
if errorlevel 1 (
 echo If already paired, run Repair reporting.cmd to resume.
 pause
 exit /b 1
)
call "Repair reporting.cmd"
