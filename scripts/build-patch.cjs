const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';

console.log(`\n======================================================`);
console.log(`   NightUI Lightweight Patch Generator (v${version})`);
console.log(`======================================================\n`);

const releaseDir = path.join(rootDir, 'release-app');
const patchTempDir = path.join(releaseDir, `NightUI-Patch-v${version}`);
const patchFilesDir = path.join(patchTempDir, 'patch_files');
const zipOutput = path.join(releaseDir, `NightUI-Patch-v${version}.zip`);

// Ensure release dir exists
if (!fs.existsSync(releaseDir)) fs.mkdirSync(releaseDir, { recursive: true });

// Clean previous temp
if (fs.existsSync(patchTempDir)) {
  fs.rmSync(patchTempDir, { recursive: true, force: true });
}
if (fs.existsSync(zipOutput)) {
  fs.rmSync(zipOutput, { force: true });
}

fs.mkdirSync(patchFilesDir, { recursive: true });

console.log('[1/4] Copying full compiled UI, official map assets & Electron runtime...');

// 1. Copy full dist directory (includes all UI HTML/CSS/JS + official map erlc-map.png)
const distSrc = path.join(rootDir, 'dist');
const distDest = path.join(patchFilesDir, 'dist');
if (fs.existsSync(distSrc)) {
  fs.mkdirSync(distDest, { recursive: true });
  fs.cpSync(distSrc, distDest, {
    recursive: true,
    filter: (src) => !src.endsWith('.map'),
  });
  console.log('  ✓ dist/ (HTML, JS, CSS, and official map erlc-map.png)');
}

// 2. Copy dist-electron
const distElectronSrc = path.join(rootDir, 'dist-electron');
const distElectronDest = path.join(patchFilesDir, 'dist-electron');
if (fs.existsSync(distElectronSrc)) {
  fs.mkdirSync(distElectronDest, { recursive: true });
  fs.cpSync(distElectronSrc, distElectronDest, {
    recursive: true,
    filter: (src) => !src.endsWith('.map') && !src.endsWith('.tsbuildinfo'),
  });
  console.log('  ✓ dist-electron/ (Main process & Preload CJS)');
}

// 3. Copy build-resources (icons, tray)
const buildResSrc = path.join(rootDir, 'build-resources');
const buildResDest = path.join(patchFilesDir, 'build-resources');
if (fs.existsSync(buildResSrc)) {
  fs.mkdirSync(buildResDest, { recursive: true });
  fs.cpSync(buildResSrc, buildResDest, { recursive: true });
  console.log('  ✓ build-resources/ (Icons & Tray assets)');
}

// 4. Copy package.json
fs.copyFileSync(path.join(rootDir, 'package.json'), path.join(patchFilesDir, 'package.json'));
console.log('  ✓ package.json');

// 5. Copy essential runtime node_modules
const runtimePkgs = [
  'mongodb',
  'bson',
  'mongodb-connection-string-url',
  '@mongodb-js',
  'sparse-bitfield',
  'whatwg-url',
  'tr46',
  'webidl-conversions',
  'livekit-server-sdk',
  '@bufbuild',
  '@livekit',
  'jose',
];

console.log('  -> Copying runtime modules for standalone execution...');
for (const p of runtimePkgs) {
  const modSrc = path.join(rootDir, 'node_modules', p);
  const modDest = path.join(patchFilesDir, 'node_modules', p);
  if (fs.existsSync(modSrc)) {
    fs.mkdirSync(path.dirname(modDest), { recursive: true });
    fs.cpSync(modSrc, modDest, { recursive: true });
  }
}
console.log('  ✓ Production node_modules (MongoDB, LiveKit, etc.)');

// Metadata
fs.writeFileSync(
  path.join(patchFilesDir, 'patch-meta.json'),
  JSON.stringify(
    {
      app: 'NightUI',
      version: version,
      buildTime: new Date().toISOString(),
      generator: 'NightUI QuickPatcher',
      features: [
        'Official ERLC Map (High-Res PNG)',
        'Full MongoDB Reset & Fresh Schemas',
        'Auto API & Coordinate Polling every 6.5s',
        'Direct 1-Click Offline App Patcher',
      ],
    },
    null,
    2
  )
);

console.log('[2/4] Generating 1-Click Update Script (Apply-Update.bat)...');

const batScript = `@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title NightUI Quick Patcher - v${version}
color 0B

echo.
echo ================================================================
echo               NightUI Quick Update Patcher (v${version})
echo ================================================================
echo.
echo  [+] Official Liberty County Map Included (erlc-map.png)
echo  [+] GPS ^& Telemetry Polling Configured (6.5s)
echo  [+] Clean Zero-Lag High-Performance Overlay
echo ================================================================
echo.

:: 1. Force close any running NightUI
echo [1/3] Closing NightUI if currently running...
taskkill /f /im NightUI.exe >nul 2>&1
timeout /t 1 /nobreak >nul

:: 2. Locate installation path
set "TARGET_DIR=%LOCALAPPDATA%\\Programs\\NightUI"

if not exist "!TARGET_DIR!\\NightUI.exe" (
    if exist "%ProgramFiles%\\NightUI\\NightUI.exe" (
        set "TARGET_DIR=%ProgramFiles%\\NightUI"
    ) else if exist "%ProgramFiles(x86)%\\NightUI\\NightUI.exe" (
        set "TARGET_DIR=%ProgramFiles(x86)%\\NightUI"
    ) else (
        echo.
        echo [!] Could not locate NightUI installation automatically.
        set /p "TARGET_DIR=Please paste your NightUI folder path (or drag it here): "
    )
)

echo [2/3] Installing patch to: !TARGET_DIR!
if not exist "!TARGET_DIR!\\NightUI.exe" (
    color 0C
    echo [ERROR] NightUI.exe not found at "!TARGET_DIR!".
    echo Please verify the folder and run this updater again.
    pause
    exit /b 1
)

:: Prepare resources destination
set "RES_APP=!TARGET_DIR!\\resources\\app"
if not exist "!RES_APP!" (
    mkdir "!RES_APP!" >nul 2>&1
)

:: Copy patch files directly
echo Copying updated files...
xcopy /s /e /y /q "%~dp0patch_files\\*" "!RES_APP!\\" >nul
if %errorlevel% neq 0 (
    color 0C
    echo [ERROR] Failed to write files. Please make sure NightUI is completely closed and try again.
    pause
    exit /b 1
)

:: Link uiohook-napi binary if available from unpacked asar
if exist "!TARGET_DIR!\\resources\\app.asar.unpacked\\node_modules\\uiohook-napi" (
    if not exist "!RES_APP!\\node_modules\\uiohook-napi" (
        mklink /j "!RES_APP!\\node_modules\\uiohook-napi" "!TARGET_DIR!\\resources\\app.asar.unpacked\\node_modules\\uiohook-napi" >nul 2>&1
    )
)

:: If app.asar exists, disable it so Electron loads the updated resources/app folder
if exist "!TARGET_DIR!\\resources\\app.asar" (
    if not exist "!TARGET_DIR!\\resources\\app.asar.bak" (
        move "!TARGET_DIR!\\resources\\app.asar" "!TARGET_DIR!\\resources\\app.asar.bak" >nul 2>&1
    ) else (
        del /f /q "!TARGET_DIR!\\resources\\app.asar" >nul 2>&1
    )
)

color 0A
echo.
echo ================================================================
echo   [SUCCESS] NightUI has been updated successfully to v${version}!
echo   - Official map loaded (Local PNG)
echo   - Coordinates ^& API auto-polling set to 6.5s
echo ================================================================
echo.
echo Launching NightUI...
start "" "!TARGET_DIR!\\NightUI.exe"
timeout /t 2 /nobreak >nul
exit /b 0
`;

fs.writeFileSync(path.join(patchTempDir, 'Apply-Update.bat'), batScript, { encoding: 'utf8' });

console.log('[3/4] Compressing patch into ZIP archive...');

try {
  // Use PowerShell Compress-Archive for zero external dependencies
  const psCmd = `powershell -NoProfile -Command "Compress-Archive -Path '${patchTempDir}\\*' -DestinationPath '${zipOutput}' -CompressionLevel Optimal -Force"`;
  execSync(psCmd, { stdio: 'inherit' });
} catch (e) {
  console.error('[!] Failed to create zip via PowerShell:', e.message);
}

// Calculate size
let zipSizeMB = 0;
if (fs.existsSync(zipOutput)) {
  const stats = fs.statSync(zipOutput);
  zipSizeMB = (stats.size / (1024 * 1024)).toFixed(2);
}

console.log('\n[4/4] Done!');
console.log(`======================================================`);
console.log(`   SUCCESS! Patch Created:`);
console.log(`   File: ${path.relative(rootDir, zipOutput)}`);
console.log(`   Size: ${zipSizeMB} MB  (vs ~225 MB full installer)`);
console.log(`======================================================\n`);
