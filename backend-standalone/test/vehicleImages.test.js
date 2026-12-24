// ============================================================
// Night Town API - Dealership car pictures
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'car-images-'));
process.env.VEHICLE_IMAGES_DIR = dir;
fs.writeFileSync(path.join(dir, 'some-car-2020.png'), 'png');
fs.writeFileSync(path.join(dir, 'notes.txt'), 'private');

const app = express();
app.use(require('../src/routes/vehicleImages'));

const server = app.listen(0, async () => {
  try {
    const get = (name) => fetch(`http://127.0.0.1:${server.address().port}/api/vehicle-images/${name}`);
    const found = await get('some-car-2020.png');
    assert.strictEqual(found.status, 200);
    assert.strictEqual(found.headers.get('content-type'), 'image/png');
    for (const bad of ['missing.png', 'notes.txt', '..%2Fpackage.json', '%2e%2e%2fsome-car-2020.png']) {
      assert.strictEqual((await get(bad)).status, 404, bad);
    }
    console.log('✓ Car pictures are served by model name only');
    fs.rmSync(dir, { recursive: true, force: true });
    server.close();
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
});
