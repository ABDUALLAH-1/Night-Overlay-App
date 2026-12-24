// ============================================================
// Night Town API - Dealership car pictures
// GET /api/vehicle-images/<model>.png from a folder outside the repo
// (the pictures are uploaded at deploy, never committed).
// Public: an <img> cannot send a session token.
// ============================================================

const path = require('node:path');
const express = require('express');

const router = express.Router();
const FILE = /^[a-z0-9-]{1,80}\.png$/;
const imagesDir = () => path.resolve(process.env.VEHICLE_IMAGES_DIR || path.join(process.cwd(), 'vehicle-images'));

router.get('/api/vehicle-images/:file', (req, res) => {
  const missing = () => res.status(404).json({ success: false, error: 'not_found' });
  if (!FILE.test(req.params.file)) return missing();
  res.sendFile(req.params.file, { root: imagesDir(), maxAge: '7d' }, (err) => {
    if (err && !res.headersSent) missing();
  });
});

module.exports = router;
