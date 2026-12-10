const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const pngToIcoRaw = require('png-to-ico');
const pngToIco = pngToIcoRaw.default || pngToIcoRaw;

const rootDir = path.resolve(__dirname, '..');

// Helper: Convert raw RGB buffer to 24-bit uncompressed BMP buffer
function createBmpFromRgb(rgbBuffer, width, height) {
  const rowSize = Math.floor((24 * width + 31) / 32) * 4;
  const pixelArraySize = rowSize * height;
  const fileSize = 54 + pixelArraySize;
  const buffer = Buffer.alloc(fileSize);

  // BMP Header (14 bytes)
  buffer.write('BM', 0);
  buffer.writeUInt32LE(fileSize, 2);
  buffer.writeUInt32LE(54, 10); // offset to pixel data

  // DIB Header (BITMAPINFOHEADER - 40 bytes)
  buffer.writeUInt32LE(40, 14); // header size
  buffer.writeInt32LE(width, 18);
  buffer.writeInt32LE(height, 22); // positive for bottom-to-top
  buffer.writeUInt16LE(1, 26); // color planes
  buffer.writeUInt16LE(24, 28); // 24 bits per pixel
  buffer.writeUInt32LE(0, 30); // BI_RGB (no compression)
  buffer.writeUInt32LE(pixelArraySize, 34);

  // Write pixels (BGR bottom-to-top)
  for (let y = 0; y < height; y++) {
    // In BMP, row 0 is bottom
    const srcY = height - 1 - y;
    const destRowOffset = 54 + y * rowSize;
    for (let x = 0; x < width; x++) {
      const srcIdx = (srcY * width + x) * 3;
      const r = rgbBuffer[srcIdx];
      const g = rgbBuffer[srcIdx + 1];
      const b = rgbBuffer[srcIdx + 2];

      const destIdx = destRowOffset + x * 3;
      buffer[destIdx] = b;     // Blue
      buffer[destIdx + 1] = g; // Green
      buffer[destIdx + 2] = r; // Red
    }
  }

  return buffer;
}

async function processBrand(inputPath) {
  let sourceFile = inputPath;

  if (!sourceFile) {
    const candidates = [
      path.join(rootDir, 'logo.png'),
      path.join(rootDir, 'logo.svg'),
      path.join(rootDir, 'brand.png'),
      path.join(rootDir, 'icon.png'),
      path.join(rootDir, 'public', 'loading', 'assets', 'logo.png'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        sourceFile = c;
        break;
      }
    }
  }

  if (!sourceFile || !fs.existsSync(sourceFile)) {
    console.error(`[ERROR] File not found: ${sourceFile || 'No input logo found'}`);
    console.error(`Please provide the path to your logo image: node scripts/process-brand.cjs "path/to/logo.png"`);
    process.exit(1);
  }

  console.log(`\n================================================================`);
  console.log(`   🎨 NightUI Brand Kit & Logo Auto-Processor`);
  console.log(`   Source Image: ${sourceFile}`);
  console.log(`================================================================\n`);

  const sourceBuffer = fs.readFileSync(sourceFile);
  const img = sharp(sourceBuffer);
  const metadata = await img.metadata();
  console.log(`✓ Source image detected: ${metadata.width}x${metadata.height} (${metadata.format})`);

  // Ensure directories exist
  const buildResDir = path.join(rootDir, 'build-resources');
  const publicDir = path.join(rootDir, 'public');
  const loadingDir = path.join(publicDir, 'loading', 'assets');
  const phoneDir = path.join(publicDir, 'phone', 'assets');

  [buildResDir, publicDir, loadingDir, phoneDir].forEach((d) => {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  });

  // 1. Splash / Loading Screen Logo (512x512 PNG transparent)
  console.log('[1/6] Generating Loading Splash Logo (512x512 PNG)...');
  const splashPath = path.join(loadingDir, 'logo.png');
  await sharp(sourceBuffer)
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(splashPath);
  console.log(`      ✓ Saved: public/loading/assets/logo.png`);

  // 2. Tray Icon (32x32 and 24x24 PNG transparent)
  console.log('[2/6] Generating System Tray Icon (32x32 PNG)...');
  const trayBuildPath = path.join(buildResDir, 'tray-icon.png');
  const trayPublicPath = path.join(publicDir, 'tray-icon.png');
  await sharp(sourceBuffer)
    .resize(32, 32, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(trayBuildPath);
  fs.copyFileSync(trayBuildPath, trayPublicPath);
  console.log(`      ✓ Saved: build-resources/tray-icon.png & public/tray-icon.png`);

  // 3. Multi-resolution Windows App Icon (.ico)
  console.log('[3/6] Generating Windows Multi-Res App Icon (.ico: 16 to 256px)...');
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const tempPngs = [];

  for (const s of icoSizes) {
    const tmp = path.join(buildResDir, `_temp_icon_${s}.png`);
    await sharp(sourceBuffer)
      .resize(s, s, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(tmp);
    tempPngs.push(tmp);
  }

  const icoBuffer = await pngToIco(tempPngs);
  const icoPath = path.join(buildResDir, 'icon.ico');
  const icoPublicPath = path.join(publicDir, 'icon.ico');
  fs.writeFileSync(icoPath, icoBuffer);
  fs.writeFileSync(icoPublicPath, icoBuffer);

  // Clean temp pngs
  tempPngs.forEach((t) => {
    try { fs.unlinkSync(t); } catch (_) {}
  });
  console.log(`      ✓ Saved: build-resources/icon.ico & public/icon.ico (7 resolutions embedded)`);

  // 4. Phone OS Branding & Favicon
  console.log('[4/5] Generating Phone Branding & Favicon...');
  await sharp(sourceBuffer)
    .resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(path.join(phoneDir, 'phone-logo.png'));

  await sharp(sourceBuffer)
    .resize(64, 64, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(path.join(publicDir, 'favicon.png'));
  console.log(`      ✓ Saved: public/phone/assets/phone-logo.png & public/favicon.png`);

  // 5. ATM & Banking System Logo
  console.log('[5/5] Generating ATM & Banking Brand Assets...');
  const atmDir = path.join(publicDir, 'atm', 'assets', 'okok');
  if (fs.existsSync(atmDir)) {
    const atmLogoPath = path.join(atmDir, 'logo.png');
    await sharp(sourceBuffer)
      .resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(atmLogoPath);
    fs.copyFileSync(atmLogoPath, path.join(publicDir, 'atm', 'logo.png'));
    console.log(`      ✓ Saved: public/atm/assets/okok/logo.png & public/atm/logo.png`);
  }

  // Ensure installer BMPs are deleted if they existed
  const oldHeaderBmp = path.join(buildResDir, 'installerHeader.bmp');
  const oldSidebarBmp = path.join(buildResDir, 'installerSidebar.bmp');
  if (fs.existsSync(oldHeaderBmp)) fs.unlinkSync(oldHeaderBmp);
  if (fs.existsSync(oldSidebarBmp)) fs.unlinkSync(oldSidebarBmp);

  console.log(`\n================================================================`);
  console.log(`   ✨ ALL BRAND KIT ASSETS GENERATED & APPLIED SUCCESSFULLY!`);
  console.log(`================================================================\n`);
}

const inputArg = process.argv[2];
processBrand(inputArg).catch((err) => {
  console.error('[!] Error processing brand images:', err);
  process.exit(1);
});
