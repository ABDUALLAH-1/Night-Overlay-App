@echo off
chcp 65001 >nul
title NightUI - Brand Kit Generator
color 0B

echo.
echo ================================================================
echo               NightUI Brand Kit Auto-Processor
echo ================================================================
echo.

if "%~1"=="" (
    echo [i] Auto-detecting logo in project folder...
    node scripts\process-brand.cjs
) else (
    echo [i] Processing your image: "%~1"
    node scripts\process-brand.cjs "%~1"
)

echo.
pause
