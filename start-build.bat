@echo off
cd /d "%~dp0"
title NightOS Overlay - Build Production Installer (Tauri v2 + Rust)
echo ====================================================
echo   Building NightOS Production Installer (.exe)
echo ====================================================
set "PATH=C:\Users\EL10_gazy\.cargo\bin;C:\Users\EL10_gazy\w64devkit\bin;%PATH%"
set "NSISDIR=C:\Users\EL10_gazy\w64devkit\share\nsis"
call npm.cmd run tauri:build
if %ERRORLEVEL% EQU 0 (
    if not exist "release" mkdir "release"
    copy /Y "src-tauri\target\release\bundle\nsis\NightOS Overlay_1.0.0_x64-setup.exe" "release\NightOS-Setup.exe" >nul
    echo.
    echo ====================================================
    echo   Installer built successfully!
    echo   File: release\NightOS-Setup.exe
    echo   Standalone: src-tauri\target\release\nightos-overlay.exe
    echo ====================================================
) else (
    echo.
    echo Build failed. Check the error log above.
)
pause
