@echo off
REM ==============================================================
REM  Barks & Goods - local preview
REM  Double-click this file. It starts a tiny local web server and
REM  opens the store in your browser. Close this window to stop it.
REM ==============================================================
setlocal
cd /d "%~dp0"
set PORT=8080
set URL=http://localhost:%PORT%/index.html

where py >nul 2>nul
if %errorlevel%==0 (
  echo Starting preview with Python at %URL%
  start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process '%URL%'"
  py -m http.server %PORT%
  goto :eof
)

where python >nul 2>nul
if %errorlevel%==0 (
  python -c "import sys; sys.exit(0 if sys.version_info[0]==3 else 1)" >nul 2>nul
  if not errorlevel 1 (
    echo Starting preview with Python at %URL%
    start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process '%URL%'"
    python -m http.server %PORT%
    goto :eof
  )
)

where npx >nul 2>nul
if %errorlevel%==0 (
  echo Starting preview with Node.js at %URL%
  start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process '%URL%'"
  npx --yes http-server -p %PORT% -c-1 .
  goto :eof
)

echo.
echo Python and Node.js were not found, so opening index.html directly.
echo (Everything still works - this is just a plain file preview.)
start "" "%~dp0index.html"
pause
