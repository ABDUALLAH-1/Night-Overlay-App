@echo off
cd /d "%~dp0"
title NightOS Overlay - Build Production Installer (Tauri v2 + Rust)
echo ====================================================
echo   Building NightOS Production Installer (.exe)
echo ====================================================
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
set "NSISDIR=C:\Users\EL10_gazy\w64devkit\share\nsis"
call npm.cmd run tauri:build
if %ERRORLEVEL% EQU 0 (
    if not exist "release" mkdir "release"
    copy /Y "%CARGO_TARGET_DIR%\release\bundle\nsis\NightOS Overlay_1.0.0_x64-setup.exe" "release\NightOS-Setup.exe" >nul
    echo.
    echo ====================================================
    echo   Installer built successfully!
    echo   File: release\NightOS-Setup.exe
    echo   Standalone: %CARGO_TARGET_DIR%\release\nightos-overlay.exe
    echo ====================================================
) else (
    echo.
    echo Build failed. Check the error log above.
)
pause
