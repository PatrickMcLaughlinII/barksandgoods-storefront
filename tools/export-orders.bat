@echo off
REM Saves every order from the LIVE database to logs\orders-log.csv. Double-click to run.
cd /d "%~dp0.."
node tools\export-orders.mjs --remote %*
echo.
pause
