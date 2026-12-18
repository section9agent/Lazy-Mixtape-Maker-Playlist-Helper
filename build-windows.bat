@echo off
rem Builds the Lazy Mixtape Maker Playlist Helper on this PC: the Windows app and the Android APK.
rem Double-click it. What it makes goes in the "dist" folder. To build one only: build-windows.bat desktop  (or android)
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the "LTS" version from https://nodejs.org, then run this again.
  echo.
  pause
  exit /b 1
)
node scripts\build-local.js %*
set RESULT=%ERRORLEVEL%
echo.
if "%RESULT%"=="0" (
  echo Your apps are in the dist folder.
  start "" "%~dp0dist"
)
pause
exit /b %RESULT%
