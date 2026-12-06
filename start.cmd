@echo off
rem Start ScreenWord. Uses Node from PATH, or the portable copy in ..\.toolchain if there is none.
setlocal
set "ROOT=%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  if exist "%ROOT%..\.toolchain\node-v26.14.0-win-x64\node.exe" (
    set "PATH=%ROOT%..\.toolchain\node-v26.14.0-win-x64;%PATH%"
  ) else (
    echo Node.js was not found. Install Node.js 20 or newer, or add it to PATH.
    exit /b 1
  )
)
if not exist "%ROOT%node_modules\electron\dist\electron.exe" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 exit /b 1
)
cd /d "%ROOT%"
call npm start
