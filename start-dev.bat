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
rem The GNU toolchain (w64devkit) is what is installed here; MSVC is not.
set "RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu"
rem windres cannot handle the space in this folder's path, so build elsewhere.
rem C: is nearly full on the build PC, so build output and temp go on D: when it exists.
if not defined CARGO_TARGET_DIR (
    if exist D:\ (set "CARGO_TARGET_DIR=D:\nightos-target") else (set "CARGO_TARGET_DIR=%SystemDrive%\nightos-target")
)
if exist D:\ (
    if not exist "D:\nightos-build-tmp" mkdir "D:\nightos-build-tmp"
    set "TEMP=D:\nightos-build-tmp"
    set "TMP=D:\nightos-build-tmp"
)
rem The build PC has 4 GB RAM: one compile job at a time.
if not defined CARGO_BUILD_JOBS set "CARGO_BUILD_JOBS=1"
call npm.cmd run tauri:dev
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo An error occurred while launching. Press any key to exit.
    pause >nul
)
