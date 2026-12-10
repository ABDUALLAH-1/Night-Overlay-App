@echo off
cd /d "%~dp0"
title Night Town API Backend
echo ====================================================
echo   Starting Night Town Standalone API Server (Port 20025)
echo ====================================================
node index.js
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo Backend encountered an error.
    pause
)
