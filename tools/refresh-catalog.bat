@echo off
REM Re-download the live Barks & Goods catalog into js\products-data.js,
REM then rebuild the read-only JSON API in api\ (for Jarvis).
cd /d "%~dp0.."
where py >nul 2>nul && (py tools\build_catalog.py %* & goto :api)
python tools\build_catalog.py %*
:api
where node >nul 2>nul && node tools\build_api.mjs
pause
