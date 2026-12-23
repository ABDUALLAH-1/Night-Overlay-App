// ============================================================
// Night Town API - Item catalogue and staff item changes
// GET  /api/items                                        the catalogue (session)
// GET  /api/admin/characters/:citizenId/items           admin.players.view
// POST /api/admin/characters/:citizenId/items/grant     items.grant.<category> or items.grant.any
// POST /api/admin/characters/:citizenId/items/remove    items.remove.<category> or items.remove.any
// Grants and removals are written to admin_audit with the reason.
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { protectedLimiter } = require('../middleware/rateLimiter');
const { can, permissionsOf, requirePermission } = require('../middleware/permissions');
const { loadInventory, inventoryRevision } = require('../services/characterData');
const { getCatalogue, publicItem, grantItem, removeItem } = require('../services/items');
const logger = require('../logger');

const router = express.Router();
const CITIZEN_ID = /^\d{1,9}$/;

router.get('/api/items', protectedLimiter, requireAuth, async (req, res) => {
  try {
    const catalogue = await getCatalogue(getDb());
    res.json({ success: true, items: [...catalogue.values()].map(publicItem) });
  } catch (err) {
    logger.error('[Items] Catalogue read failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

function staffItemRoute(label, run) {
  return async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'database_unavailable' });
    if (!req.account) return res.status(403).json({ error: 'account_required', message: 'Sign in with Discord and Roblox first.' });
    const citizenId = String(req.params.citizenId).trim();
    if (!CITIZEN_ID.test(citizenId)) return res.status(400).json({ success: false, error: 'invalid_target', message: 'A citizen ID is required.' });
    try {
      const result = await run(db, {
        citizenId,
        body: req.body || {},
        actor: req.account,
        owner: (await permissionsOf(req)).owner,
        allowed: (key) => can(req, key),
      });
      res.status(result.status).json(result.body);
    } catch (err) {
      logger.error(`[Items] ${label} failed:`, { error: err.message }, req.id);
      res.status(500).json({ error: 'internal_error' });
    }
  };
}

router.get('/api/admin/characters/:citizenId/items', protectedLimiter, requireAuth, requirePermission('admin.players.view'), async (req, res) => {
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'database_unavailable' });
  const citizenId = String(req.params.citizenId).trim();
  if (!CITIZEN_ID.test(citizenId)) return res.status(400).json({ success: false, error: 'invalid_target', message: 'A citizen ID is required.' });
  try {
    if (!(await db.collection('characters').findOne({ citizenId }, { projection: { _id: 1 } }))) {
      return res.status(404).json({ success: false, error: 'target_not_found', message: 'No citizen has that ID.' });
    }
    const { doc, items } = await loadInventory(db, citizenId);
    res.json({ success: true, items, revision: inventoryRevision(doc) });
  } catch (err) {
    logger.error('[Items] Inventory view failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

router.post('/api/admin/characters/:citizenId/items/grant', protectedLimiter, requireAuth, staffItemRoute('Grant', grantItem));
router.post('/api/admin/characters/:citizenId/items/remove', protectedLimiter, requireAuth, staffItemRoute('Remove', removeItem));

module.exports = router;
