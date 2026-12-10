@echo off
cd /d "%~dp0"
title NightOS Overlay - Dev Mode (Tauri v2 + Rust)
echo ====================================================
echo   Starting NightOS Overlay in Dev Mode (Tauri v2)
echo ====================================================

rem Start Standalone API Backend on port 20025 if not already running
netstat -ano | findstr :20025 >nul
if %ERRORLEVEL% NEQ 0 (
    echo [NightOS] Auto-starting API Backend on port 20025...
    start "Night Town API (Port 20025)" /min cmd /c "cd /d %~dp0\backend-standalone && node index.js"
)

set "PATH=C:\Users\EL10_gazy\.cargo\bin;C:\Users\EL10_gazy\w64devkit\bin;%PATH%"
call npm.cmd run tauri:dev
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo An error occurred while launching. Press any key to exit.
    pause >nul
)
