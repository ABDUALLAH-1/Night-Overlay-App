const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const pngToIcoRaw = require('png-to-ico');
const pngToIco = pngToIcoRaw.default || pngToIcoRaw;

const rootDir = path.resolve(__dirname, '..');

// Helper: Convert raw RGB buffer to standard 24-bit uncompressed BMP buffer
function createBmpFromRgb(rgbBuffer, width, height) {
  const rowSize = Math.floor((24 * width + 31) / 32) * 4;
  const pixelArraySize = rowSize * height;
  const fileSize = 54 + pixelArraySize;
  const buffer = Buffer.alloc(fileSize);

  // BMP Header (14 bytes)
  buffer.write('BM', 0);
  buffer.writeUInt32LE(fileSize, 2);
  buffer.writeUInt32LE(54, 10);

  // DIB Header (BITMAPINFOHEADER - 40 bytes)
  buffer.writeUInt32LE(40, 14);
  buffer.writeInt32LE(width, 18);
  buffer.writeInt32LE(height, 22);
  buffer.writeUInt16LE(1, 26);
  buffer.writeUInt16LE(24, 28);
  buffer.writeUInt32LE(0, 30);
  buffer.writeUInt32LE(pixelArraySize, 34);

  // Pixel data: bottom-to-top BGR
  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y;
    const destRowOffset = 54 + y * rowSize;
    for (let x = 0; x < width; x++) {
      const srcIdx = (srcY * width + x) * 3;
      const r = rgbBuffer[srcIdx];
      const g = rgbBuffer[srcIdx + 1];
      const b = rgbBuffer[srcIdx + 2];

      const destIdx = destRowOffset + x * 3;
      buffer[destIdx] = b;
      buffer[destIdx + 1] = g;
      buffer[destIdx + 2] = r;
    }
  }

  return buffer;
}

async function applyBrandKit() {
  console.log(`\n================================================================`);
  console.log(`   🚀 Applying NightUI Brand Kit from SVG Sources`);
  console.log(`================================================================\n`);

  const svgIcon = path.join(rootDir, '1_20261023_232024_0000.svg');
  // File #4 is the official Main Logo requested by user for Splash, Phone & Systems
  const svgMainLogo = path.join(rootDir, '4_20261023_232024_0003.svg');

  if (!fs.existsSync(svgIcon) || !fs.existsSync(svgMainLogo)) {
    console.error('[ERROR] Required SVG brand files not found in root directory!');
    process.exit(1);
  }

  const buildResDir = path.join(rootDir, 'build-resources');
  const publicDir = path.join(rootDir, 'public');
  const loadingDir = path.join(publicDir, 'loading', 'assets');
  const phoneDir = path.join(publicDir, 'phone', 'assets');
  const atmDir = path.join(publicDir, 'atm', 'assets', 'okok');

  [buildResDir, publicDir, loadingDir, phoneDir, atmDir].forEach((d) => {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  });

  const iconBuffer = fs.readFileSync(svgIcon);
  const mainLogoBuffer = fs.readFileSync(svgMainLogo);

  // 1. Windows Multi-Resolution Icon (.ico)
  console.log('[1/5] Building Windows Multi-Res App Icon (.ico: 16 to 256px)...');
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const tempPngs = [];

  for (const s of icoSizes) {
    const tmp = path.join(buildResDir, `_temp_ico_${s}.png`);
    await sharp(iconBuffer)
      .resize(s, s, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(tmp);
    tempPngs.push(tmp);
  }

  const icoData = await pngToIco(tempPngs);
  fs.writeFileSync(path.join(buildResDir, 'icon.ico'), icoData);
  fs.writeFileSync(path.join(publicDir, 'icon.ico'), icoData);
  tempPngs.forEach((t) => {
    try { fs.unlinkSync(t); } catch (_) {}
  });
  console.log('      ✓ Created: build-resources/icon.ico & public/icon.ico (7 embedded resolutions)');

  // 2. Tray Icon (32x32 PNG)
  console.log('[2/5] Building System Tray Notification Icon (32x32 PNG)...');
  const trayPath = path.join(buildResDir, 'tray-icon.png');
  const trayPublicPath = path.join(publicDir, 'tray-icon.png');
  await sharp(iconBuffer)
    .resize(32, 32, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(trayPath);
  fs.copyFileSync(trayPath, trayPublicPath);
  console.log('      ✓ Created: build-resources/tray-icon.png & public/tray-icon.png');

  // 3. Loading Screen Splash Logo (512x512 PNG) from File #4
  console.log('[3/5] Building Loading Splash Screen Logo (512x512 PNG) from File #4...');
  const splashPath = path.join(loadingDir, 'logo.png');
  await sharp(mainLogoBuffer)
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(splashPath);
  console.log('      ✓ Created: public/loading/assets/logo.png');

  // 4. Phone OS System Logo & Squircle App Icon from File #4
  console.log('[4/5] Generating In-Game Phone OS Brand Assets from File #4...');
  await sharp(mainLogoBuffer)
    .resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(path.join(phoneDir, 'phone-logo.png'));

  await sharp(iconBuffer)
    .resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(path.join(phoneDir, 'app-icon.png'));
  console.log('      ✓ Created: public/phone/assets/phone-logo.png & app-icon.png');

  // 5. ATM & Banking System Logo from File #4
  console.log('[5/5] Generating ATM & Banking Brand Assets from File #4...');
  const atmLogoPath = path.join(atmDir, 'logo.png');
  await sharp(mainLogoBuffer)
    .resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(atmLogoPath);
  fs.copyFileSync(atmLogoPath, path.join(publicDir, 'atm', 'logo.png'));
  console.log('      ✓ Created: public/atm/assets/okok/logo.png & public/atm/logo.png');

  // Favicons
  fs.copyFileSync(svgIcon, path.join(publicDir, 'favicon.svg'));
  await sharp(iconBuffer)
    .resize(64, 64, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(path.join(publicDir, 'favicon.png'));
  console.log('      ✓ Created: public/favicon.svg & public/favicon.png');

  // Ensure installer BMPs are deleted if they existed
  const oldHeaderBmp = path.join(buildResDir, 'installerHeader.bmp');
  const oldSidebarBmp = path.join(buildResDir, 'installerSidebar.bmp');
  if (fs.existsSync(oldHeaderBmp)) fs.unlinkSync(oldHeaderBmp);
  if (fs.existsSync(oldSidebarBmp)) fs.unlinkSync(oldSidebarBmp);

  console.log(`\n================================================================`);
  console.log(`   ✨ ALL BRAND KIT ASSETS APPLIED AND INTEGRATED SUCCESSFULLY!`);
  console.log(`================================================================\n`);
}

applyBrandKit().catch((err) => {
  console.error('[!] Error applying brand kit:', err);
  process.exit(1);
});
