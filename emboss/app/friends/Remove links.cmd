@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0app\make-shortcut.ps1" -RemoveLinks
echo.
pause
