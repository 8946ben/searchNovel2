@echo off
setlocal
cd /d "%~dp0"

where node.exe >nul 2>nul
if errorlevel 1 (
  echo.
  echo [Miwen] Node.js was not found.
  echo Please install Node.js 22 or newer, then run this file again.
  echo https://nodejs.org/
  echo.
  pause
  exit /b 1
)

where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo [Miwen] npm was not found. Please reinstall Node.js.
  pause
  exit /b 1
)

if /i "%~1"=="--check" (
  if not exist "node_modules\vinext\package.json" (
    echo [Miwen] Ready, but dependencies need to be installed on first launch.
    exit /b 0
  )
  echo [Miwen] Local environment is ready.
  exit /b 0
)

if not exist "node_modules\vinext\package.json" (
  echo.
  echo [Miwen] First launch: preparing local dependencies...
  call npm.cmd install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo [Miwen] Dependency installation failed. Check the network and try again.
    pause
    exit /b 1
  )
)

echo.
echo [Miwen] Starting locally at http://localhost:3000
echo Keep this window open while using the app. Press Ctrl+C to stop.
echo.

start "" /b cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:3000"
call npm.cmd run dev

endlocal
