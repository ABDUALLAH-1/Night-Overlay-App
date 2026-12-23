// ============================================================
// Night Town API - Police MDT Endpoints
// Every route requires a valid token; data routes also need a police character
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const { requireAuth, requireCitizen, requirePolice, policeSuspended } = require('../middleware/auth');
const { handleMdtAction, officerAllowed } = require('../services/mdtStore');
const { getPermissionConfig } = require('../services/permissions/store');
const { getAuthConfig } = require('../config');
const { protectedLimiter } = require('../middleware/rateLimiter');
const logger = require('../logger');

const router = express.Router();

/** After requirePolice: the officer's rank must still hold mdt.read. */
async function requireMdtRead(req, res, next) {
  try {
    await getPermissionConfig(getDb());
    if (officerAllowed(req.citizen, 'mdt.read', req.account, getAuthConfig().ownerDiscordIds)) return next();
  } catch (err) {
    logger.error('[MDT] Permission check failed:', { error: err.message }, req.id);
    return res.status(500).json({ error: 'internal_error' });
  }
  res.status(403).json({ error: 'permission_required', permission: 'mdt.read', message: 'Your rank does not allow this.' });
}

/**
 * GET /api/mdt/incidents
 * Read-only police incidents/reports
 */
router.get('/api/mdt/incidents', protectedLimiter, requireAuth, requireCitizen, requirePolice, requireMdtRead, async (req, res) => {
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'database_unavailable' });

  try {
    const list = await db.collection('mdt_incidents').find().sort({ createdAt: -1 }).limit(100).toArray();
    res.json({ incidents: list });
  } catch (err) {
    logger.error('[MDT] Incidents query failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * GET /api/mdt/warrants
 * Read-only active arrest warrants
 */
router.get('/api/mdt/warrants', protectedLimiter, requireAuth, requireCitizen, requirePolice, requireMdtRead, async (req, res) => {
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'database_unavailable' });

  try {
    const list = await db.collection('mdt_warrants').find({ status: 'ACTIVE' }).sort({ createdAt: -1 }).limit(100).toArray();
    res.json({ warrants: list });
  } catch (err) {
    logger.error('[MDT] Warrants query failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * GET /api/mdt/bolos
 * Read-only active BOLO notices
 */
router.get('/api/mdt/bolos', protectedLimiter, requireAuth, requireCitizen, requirePolice, requireMdtRead, async (req, res) => {
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'database_unavailable' });

  try {
    const list = await db.collection('mdt_bolos').find({ status: 'active' }).sort({ createdAt: -1 }).limit(100).toArray();
    res.json({ bolos: list });
  } catch (err) {
    logger.error('[MDT] BOLOs query failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * POST /api/mdt/action
 * The MDT terminal's actions. The iframe authenticates with the device cookie
 * only (no citizen header), so the store finds the account's police character.
 */
router.post('/api/mdt/action', protectedLimiter, requireAuth, async (req, res) => {
  const db = getDb();
  if (!db) return res.status(503).json({ success: false, error: 'database_unavailable' });

  const { event, data } = req.body || {};
  try {
    if (await policeSuspended(req)) {
      return res.status(403).json({ success: false, error: 'police_required', message: 'Only registered Law Enforcement Officers may use the MDT.' });
    }
    await getPermissionConfig(db);
    const { status, body } = await handleMdtAction(db, req.robloxUser.id, event, data, {
      account: req.account || null,
      citizenId: req.citizen?.citizenId ?? null,
      ownerDiscordIds: getAuthConfig().ownerDiscordIds,
    });
    res.status(status).json(body);
  } catch (err) {
    logger.error('[MDT] Action failed:', { event: typeof event === 'string' ? event.slice(0, 60) : null, error: err.message }, req.id);
    res.status(500).json({ success: false, error: 'internal_error' });
  }
});

/**
 * GET /api/mdt/events
 * Real-time Server-Sent Events (SSE) stream for police dispatch
 */
router.get('/api/mdt/events', requireAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  if (res.flushHeaders) res.flushHeaders();

  res.write(`data: ${JSON.stringify({ type: 'connected', time: Date.now() })}\n\n`);

  const keepAlive = setInterval(() => {
    try {
      res.write(`data: ${JSON.stringify({ type: 'ping', time: Date.now() })}\n\n`);
    } catch {
      clearInterval(keepAlive);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
  });
});

module.exports = router;
