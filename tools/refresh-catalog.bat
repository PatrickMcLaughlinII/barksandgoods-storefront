@echo off
REM Re-download the live Barks & Goods catalog into js\products-data.js
cd /d "%~dp0.."
where py >nul 2>nul && (py tools\build_catalog.py %* & goto :done)
python tools\build_catalog.py %*
:done
pause
