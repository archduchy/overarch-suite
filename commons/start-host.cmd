@echo off
rem Starts the host without the app window. Ctrl+C stops it. Needs Node.js 22.13 or newer.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is missing. Get version 22 or newer from https://nodejs.org & pause & exit /b 1)
if not exist node_modules\ws (echo First start: fetching one small package... & call npm ci --omit=dev || (pause & exit /b 1))
node host\main.mjs %*
if errorlevel 1 pause
