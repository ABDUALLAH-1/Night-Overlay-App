// ============================================================
// Night Town API - Map regions & interactive points
// Everyone reads; only development servers accept writes from the editor.
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { publicLimiter, protectedLimiter } = require('../middleware/rateLimiter');
const { config } = require('../config');
const logger = require('../logger');
const { kindOf, listItems, saveItem, deleteItem } = require('../services/mapStore');

const router = express.Router();

function withKind(handler) {
  return async (req, res) => {
    const kind = req.params.kind;
    if (!kindOf(kind)) return res.status(404).json({ error: 'not_found' });
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'database_unavailable' });
    try {
      await handler(db, kind, req, res);
    } catch (err) {
      logger.error('[Map] Request failed:', { error: err.message }, req.id);
      res.status(500).json({ error: 'internal_error' });
    }
  };
}

function editorOnly(req, res, next) {
  if (config.env === 'production') {
    return res.status(403).json({ success: false, error: 'editor_disabled', message: 'The map editor is not available on this server.' });
  }
  next();
}

router.get(
  '/api/map/:kind',
  publicLimiter,
  withKind(async (db, kind, req, res) => {
    res.json({ success: true, [kind]: await listItems(db, kind) });
  })
);

router.post(
  '/api/map/:kind',
  protectedLimiter,
  editorOnly,
  requireAuth,
  withKind(async (db, kind, req, res) => {
    const result = await saveItem(db, kind, req.body, req.robloxUser.id);
    res.status(result.status).json(result.body);
  })
);

router.delete(
  '/api/map/:kind',
  protectedLimiter,
  editorOnly,
  requireAuth,
  withKind(async (db, kind, req, res) => {
    const result = await deleteItem(db, kind, req.body?.id);
    res.status(result.status).json(result.body);
  })
);

module.exports = router;
