// ============================================================
// Night Town API - Court routes: /api/court/:citizenId/*
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { protectedLimiter } = require('../middleware/rateLimiter');
const logger = require('../logger');
const court = require('../services/courtStore');

const router = express.Router();

function courtRoute(label, action) {
  return async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'database_unavailable' });
    try {
      const caller = { citizenId: String(req.params.citizenId), robloxId: req.robloxUser.id };
      const result = await action(db, caller, req);
      res.status(result.status).json(result.body);
    } catch (err) {
      logger.error(`[Court] ${label} failed:`, { error: err.message }, req.id);
      res.status(500).json({ success: false, error: 'internal_error' });
    }
  };
}

const base = '/api/court/:citizenId';
const guard = [protectedLimiter, requireAuth];
const body = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
const id = (req) => req.params.caseId;

router.get(`${base}/me`, guard, courtRoute('Me', (db, me) => court.getMe(db, me)));
router.get(`${base}/cases`, guard, courtRoute('Cases', (db, me) => court.listCases(db, me)));
router.get(`${base}/cases/:caseId`, guard, courtRoute('Case', (db, me, req) => court.getCase(db, me, id(req))));
router.get(`${base}/lawyers`, guard, courtRoute('Lawyers', (db, me) => court.listLawyers(db, me)));
router.post(`${base}/cases/:caseId/lawyer`, guard, courtRoute('Lawyer', (db, me, req) => court.pickLawyer(db, me, id(req), body(req))));
router.post(`${base}/cases/:caseId/sentence`, guard, courtRoute('Sentence', (db, me, req) => court.sentence(db, me, id(req), body(req))));
router.post(`${base}/cases/:caseId/sentences/:recordId`, guard, courtRoute('Sentence change', (db, me, req) => court.changeSentence(db, me, id(req), req.params.recordId, body(req))));
router.post(`${base}/cases/:caseId/fines/:fineId`, guard, courtRoute('Fine change', (db, me, req) => court.changeFine(db, me, id(req), req.params.fineId, body(req))));
router.post(`${base}/cases/:caseId/close`, guard, courtRoute('Close', (db, me, req) => court.closeCase(db, me, id(req))));
router.get(`${base}/warrants`, guard, courtRoute('Warrants', (db, me) => court.pendingWarrants(db, me)));
router.post(`${base}/warrants/:warrantId`, guard, courtRoute('Warrant', (db, me, req) => court.decideWarrant(db, me, req.params.warrantId, body(req))));

module.exports = router;
