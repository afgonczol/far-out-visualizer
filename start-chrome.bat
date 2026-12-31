@echo off
rem Far Out (Chrome or Edge): serves the page on localhost and opens it in its own window.
cd /d "%~dp0"
set SERVE=
where node >nul 2>nul && set SERVE=node serve.js
if not defined SERVE where python >nul 2>nul && set SERVE=python -m http.server 5177 --bind 127.0.0.1
if not defined SERVE where py >nul 2>nul && set SERVE=py -m http.server 5177 --bind 127.0.0.1
if not defined SERVE (
  echo Far Out needs Node.js ^(https://nodejs.org^) or Python 3 ^(https://python.org^) to run in the browser.
  pause
  exit /b 1
)
start "Far Out server" /min %SERVE%
timeout /t 1 >nul
set URL=http://localhost:5177/
for %%B in (
  "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
  "%LocalAppData%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
) do if exist %%B (
  start "" %%B --app=%URL%
  exit /b
)
start %URL%
