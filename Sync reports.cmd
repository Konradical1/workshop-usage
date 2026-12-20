@echo off
set "WORKSHOP_PROGRAM=%~dp0workshop.cjs"
powershell.exe -NoProfile -STA -Command "Add-Type -AssemblyName System.Windows.Forms; $picker=New-Object System.Windows.Forms.FolderBrowserDialog; $picker.Description='Choose a private synced folder for computer names, usage, account meter summaries and local limits'; if($picker.ShowDialog() -eq 'OK') { node $env:WORKSHOP_PROGRAM --watch --folder $picker.SelectedPath }"
if errorlevel 1 pause
