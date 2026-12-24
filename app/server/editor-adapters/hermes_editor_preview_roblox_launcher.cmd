@echo off
setlocal
title Her-Me Editor Preview - Roblox Studio
echo Her-Me Editor Preview for Roblox Studio
echo Keep the Roblox Studio window visible and not covered.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0hermes_editor_preview_roblox.ps1" %*
if errorlevel 1 pause
endlocal
