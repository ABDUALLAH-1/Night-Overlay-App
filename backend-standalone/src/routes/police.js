// ============================================================
// Night Town API - Police Hub & Live Patrol Events (SSE)
// Per-officer duty state in `police_officers`; token + police character
// required on every route, and each officer changes only their own row.
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const { requireAuth, policeSuspended } = require('../middleware/auth');
const { protectedLimiter } = require('../middleware/rateLimiter');
const logger = require('../logger');
const {
  findPoliceCharacter,
  upsertOfficer,
  listRoster,
  findOfficers,
  stateFor,
  applyOfficerAction,
} = require('../services/policeRoster');
const { onSentence } = require('../services/jail');

const router = express.Router();

// Open SSE streams -> the officer each one belongs to
const sseClients = new Map();

// A jailed officer's open stream ends at once; reconnecting is refused.
onSentence((robloxId) => {
  for (const [res, viewer] of sseClients) {
    if (viewer.robloxId !== robloxId) continue;
    sseClients.delete(res);
    res.end();
  }
});

const sameOfficer = (a, b) => a.robloxId === b.robloxId && a.citizenId === b.citizenId;

function writeEvent(res, event, payload) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  } catch {
    sseClients.delete(res);
  }
}

/**
 * Resolves the caller's police character (the X-NightOS-Citizen one if it is
 * police, else the account's first police character; the SSE stream, which
 * cannot send headers, may name it with ?citizenId=) and loads their row.
 */
async function requireOfficer(req, res, next) {
  const db = getDb();
  if (!db) return res.status(503).json({ ok: false, error: 'database_unavailable' });

  try {
    const requested = req.citizen?.citizenId ?? (typeof req.query.citizenId === 'string' ? req.query.citizenId : null);
    const character = await findPoliceCharacter(db, req.robloxUser.id, requested);
    // A suspended officer (Discord modifier) is refused before anything is written.
    const officer = character && !(await policeSuspended(req)) && (await upsertOfficer(db, character));
    if (!officer) {
      return res.status(403).json({
        ok: false,
        error: 'police_required',
        message: 'Only police officers can use the police hub.',
      });
    }
    req.officer = officer;
    next();
  } catch (err) {
    logger.error('[Police] Officer lookup failed:', { error: err.message }, req.id);
    res.status(500).json({ ok: false, error: 'internal_error' });
  }
}

const guard = [protectedLimiter, requireAuth, requireOfficer];

async function broadcastState(db) {
  if (sseClients.size === 0) return;
  const roster = await listRoster(db);
  const viewers = [...sseClients.values()];
  const missing = viewers.filter((v) => !roster.some((o) => sameOfficer(o, v)));
  const extra = await findOfficers(db, missing);
  const known = [...roster, ...extra];

  for (const [res, viewer] of sseClients) {
    writeEvent(res, 'state', stateFor(roster, known.find((o) => sameOfficer(o, viewer)) || null));
  }
}

function broadcastNotify(message, except) {
  for (const [res, viewer] of sseClients) {
    if (!sameOfficer(viewer, except)) writeEvent(res, 'notify', { message, tone: 'primary' });
  }
}

/**
 * GET /api/police/config
 */
router.get('/api/police/config', ...guard, async (req, res) => {
  try {
    const roster = await listRoster(getDb());
    res.json({ success: true, ...stateFor(roster, req.officer) });
  } catch (err) {
    logger.error('[Police] Roster query failed:', { error: err.message }, req.id);
    res.status(500).json({ ok: false, error: 'internal_error' });
  }
});

/**
 * GET /api/police/events (Server-Sent Events)
 */
router.get('/api/police/events', ...guard, async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const viewer = { robloxId: String(req.officer.robloxId), citizenId: String(req.officer.citizenId) };
  sseClients.set(res, viewer);

  // Registered before the first await: a client that leaves while the roster
  // loads must still be removed.
  const heartbeat = setInterval(() => {
    try {
      res.write(':keepalive\n\n');
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 15000);
  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });

  try {
    const roster = await listRoster(getDb());
    if (sseClients.has(res)) writeEvent(res, 'state', stateFor(roster, req.officer));
  } catch (err) {
    logger.warn('[Police] Initial SSE state failed:', { error: err.message }, req.id);
  }
});

/**
 * POST /api/police/:endpoint
 * duty | callsign | commander | dispatch | break | profile
 */
router.post('/api/police/:endpoint', ...guard, async (req, res) => {
  const db = getDb();
  try {
    const result = await applyOfficerAction(db, req.officer, req.params.endpoint, req.body);
    res.status(result.status).json(result.body);
    if (!result.officer) return;

    if (result.notify) broadcastNotify(result.notify, req.officer);
    broadcastState(db).catch((err) => logger.warn('[Police] Broadcast failed:', { error: err.message }));
  } catch (err) {
    logger.error('[Police] Action failed:', { error: err.message, endpoint: req.params.endpoint }, req.id);
    res.status(500).json({ ok: false, error: 'internal_error' });
  }
});

module.exports = router;
