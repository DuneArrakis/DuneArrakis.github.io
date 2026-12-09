@echo off
setlocal DisableDelayedExpansion
title Write a diary entry
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0_tools\write-diary.ps1"
if not errorlevel 1 exit /b 0
pause
exit /b 1
