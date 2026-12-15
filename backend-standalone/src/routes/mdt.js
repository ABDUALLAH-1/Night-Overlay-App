// ============================================================
// Night Town API - Police MDT Endpoints (Read-Only & Protected)
// Requires valid Roblox OAuth token + Citizen ownership + Police job
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const { requireAuth, requireCitizen, requirePolice } = require('../middleware/auth');
const { protectedLimiter } = require('../middleware/rateLimiter');
const logger = require('../logger');

const router = express.Router();

/**
 * GET /api/mdt/incidents
 * Read-only police incidents/reports
 */
router.get('/api/mdt/incidents', protectedLimiter, requireAuth, requireCitizen, requirePolice, async (req, res) => {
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
router.get('/api/mdt/warrants', protectedLimiter, requireAuth, requireCitizen, requirePolice, async (req, res) => {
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
router.get('/api/mdt/bolos', protectedLimiter, requireAuth, requireCitizen, requirePolice, async (req, res) => {
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'database_unavailable' });

  try {
    const list = await db.collection('mdt_bolos').find({ status: 'ACTIVE' }).sort({ createdAt: -1 }).limit(100).toArray();
    res.json({ bolos: list });
  } catch (err) {
    logger.error('[MDT] BOLOs query failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * POST /api/mdt/action
 * Handles interactive queries & actions from the MDT terminal
 */
router.post('/api/mdt/action', protectedLimiter, requireAuth, async (req, res) => {
  const { event, data } = req.body || {};
  const db = getDb();

  if (event === 'searchPerson') {
    try {
      if (db) {
        const query = (data?.query || '').trim();
        const chars = await db.collection('characters').find({
          $or: [
            { name: { $regex: query, $options: 'i' } },
            { citizenId: { $regex: query, $options: 'i' } }
          ]
        }).limit(20).toArray();
        return res.json({ success: true, results: chars });
      }
    } catch (e) {
      logger.warn('[MDT] searchPerson error:', { error: e.message });
    }
    return res.json({ success: true, results: [] });
  }

  if (event === 'searchVehicle') {
    try {
      if (db) {
        const query = (data?.query || '').trim();
        const chars = await db.collection('characters').find({
          'vehicles.plate': { $regex: query, $options: 'i' }
        }).toArray();
        const found = [];
        chars.forEach((c) => {
          (c.vehicles || []).forEach((v) => {
            if (v.plate && v.plate.toLowerCase().includes(query.toLowerCase())) {
              found.push({ ...v, owner: c.name, ownerCitizenId: c.citizenId });
            }
          });
        });
        return res.json({ success: true, results: found });
      }
    } catch (e) {
      logger.warn('[MDT] searchVehicle error:', { error: e.message });
    }
    return res.json({ success: true, results: [] });
  }

  res.json({ success: true, event: event || 'action_ack', data: data || {} });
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
