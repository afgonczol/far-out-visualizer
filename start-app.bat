@echo off
rem Far Out (desktop app): hears everything your PC plays, no picker needed.
cd /d "%~dp0"
if not exist node_modules\electron\dist\electron.exe (
  where npm >nul 2>nul || (
    echo Far Out needs Node.js. Install it from https://nodejs.org and run this again.
    pause
    exit /b 1
  )
  echo First run: downloading Electron, about 100 MB. This only happens once...
  call npm install || (
    echo The download failed. Check your internet connection and run this again.
    pause
    exit /b 1
  )
)
start "" node_modules\electron\dist\electron.exe .
