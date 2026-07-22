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
echo [Miwen] Starting locally at http://127.0.0.1:41757
echo Keep this window open while using the app. Press Ctrl+C to stop.
echo.

powershell.exe -NoProfile -Command "$client = New-Object Net.Sockets.TcpClient; try { $client.Connect('127.0.0.1', 41757); exit 1 } catch { exit 0 } finally { $client.Dispose() }"
if errorlevel 1 (
  echo [Miwen] The app is already running. Opening it now...
  start "" http://127.0.0.1:41757
  exit /b 0
)

start "" /b powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0scripts\open-local-when-ready.ps1"
call npm.cmd run local

endlocal
