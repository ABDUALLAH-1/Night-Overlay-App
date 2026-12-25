// ============================================================
// Night Town API - DOT routes: /api/dot/:citizenId/*
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { protectedLimiter } = require('../middleware/rateLimiter');
const logger = require('../logger');
const dot = require('../services/dotStore');

const router = express.Router();

function dotRoute(label, action) {
  return async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'database_unavailable' });
    try {
      const caller = { citizenId: String(req.params.citizenId), robloxId: req.robloxUser.id };
      const result = await action(db, caller, req);
      res.status(result.status).json(result.body);
    } catch (err) {
      logger.error(`[DOT] ${label} failed:`, { error: err.message }, req.id);
      res.status(500).json({ success: false, error: 'internal_error' });
    }
  };
}

const base = '/api/dot/:citizenId';
const guard = [protectedLimiter, requireAuth];
const body = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
const work = (action) => dotRoute(action, (db, me, req) => dot.work(db, me, req.params.id, action));

router.get(`${base}/requests`, guard, dotRoute('Requests', (db, me) => dot.listRequests(db, me)));
router.post(`${base}/requests/:id/take`, guard, work('take'));
router.delete(`${base}/requests/:id/take`, guard, work('drop'));
router.post(`${base}/requests/:id/close`, guard, work('close'));
router.get(`${base}/impounds`, guard, dotRoute('Impound lot', (db, me) => dot.impoundLot(db, me)));
router.get(`${base}/impounds/config`, guard, dotRoute('Impound config', (db, me) => dot.impoundConfig(db, me)));
router.get(`${base}/impounds/history`, guard, dotRoute('Impound history', (db, me, req) => dot.impoundHistory(db, me, req.query)));
router.post(`${base}/impounds`, guard, dotRoute('Impound', (db, me, req) => dot.impoundVehicle(db, me, body(req))));
router.post(`${base}/impounds/release`, guard, dotRoute('Release', (db, me, req) => dot.releaseImpound(db, me, body(req))));

module.exports = router;
