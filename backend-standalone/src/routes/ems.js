// ============================================================
// Night Town API - EMS routes: /api/ems/:citizenId/*
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { protectedLimiter, createRateLimiter } = require('../middleware/rateLimiter');
const logger = require('../logger');
const ems = require('../services/emsStore');

const router = express.Router();

function emsRoute(label, action) {
  return async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'database_unavailable' });
    try {
      const caller = { citizenId: String(req.params.citizenId), robloxId: req.robloxUser.id };
      const result = await action(db, caller, req);
      res.status(result.status).json(result.body);
    } catch (err) {
      logger.error(`[EMS] ${label} failed:`, { error: err.message }, req.id);
      res.status(500).json({ success: false, error: 'internal_error' });
    }
  };
}

const base = '/api/ems/:citizenId';
const guard = [protectedLimiter, requireAuth];
const downLimit = createRateLimiter({ windowMs: 60000, maxRequests: 10, name: 'ems-down' });

router.get(`${base}/calls`, guard, emsRoute('Calls', (db, me) => ems.listCalls(db, me)));
router.post(`${base}/calls/:callId/take`, guard, emsRoute('Take', (db, me, req) => ems.setTaken(db, me, req.params.callId, true)));
router.delete(`${base}/calls/:callId/take`, guard, emsRoute('Drop', (db, me, req) => ems.setTaken(db, me, req.params.callId, false)));
router.post(`${base}/calls/:callId/treated`, guard, emsRoute('Treated', (db, me, req) => ems.treat(db, me, req.params.callId)));
router.post(`${base}/down`, guard, downLimit, emsRoute('Down call', (db, me, req) => ems.callFromDeathScreen(db, me, req.body || {})));
router.get(`${base}/treatment`, guard, emsRoute('Treatment', (db, me, req) => ems.treatment(db, me, req.query.since)));

module.exports = router;
