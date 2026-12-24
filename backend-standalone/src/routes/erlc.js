// ============================================================
// Night Town API - ER:LC Live Data & Shifts Routes
// Cached telemetry, active shifts, event statistics, and queued commands
// ============================================================

const express = require('express');
const { fetchLiveServerData, runServerCommand } = require('../services/erlcService');
const { erlcShiftEngine } = require('../services/erlcShiftEngine');
const { erlcEventWorker } = require('../services/erlcEventWorker');
const { protectedLimiter } = require('../middleware/rateLimiter');
const { requireAuth, policeSuspended } = require('../middleware/auth');
const { getDb } = require('../db');
const { checkCommand, auditCommand, commandPermission, COMMAND_LEVELS } = require('../services/serverCommands');
const { can } = require('../middleware/permissions');
const { findPoliceCharacter } = require('../services/policeRoster');
const logger = require('../logger');
const { weather, spawnedVehicles } = require('../services/erlcWorld');

const router = express.Router();

function splitPlayerTag(tag) {
  const raw = String(tag || '');
  const idx = raw.lastIndexOf(':');
  if (idx < 0) return { name: raw.trim(), id: '' };
  return { name: raw.slice(0, idx).trim(), id: raw.slice(idx + 1).trim() };
}

/**
 * True for staff accounts and accounts with a police character. They see the
 * whole live server (every player's position, vehicles, mod calls, kill logs);
 * everyone else sees only themselves.
 */
async function seesWholeServer(req) {
  if (await can(req, 'admin.players.view')) return true;
  const db = getDb();
  if (!db) return false;
  const police = await findPoliceCharacter(db, req.robloxUser.id, req.citizen?.citizenId);
  // Suspended, fired or retired officers see only themselves.
  return Boolean(police) && !(await policeSuspended(req));
}

async function requireStaffOrPolice(req, res, next) {
  try {
    if (await seesWholeServer(req)) return next();
  } catch (err) {
    logger.error('[ERLC] Access check failed:', { error: err.message }, req.id);
    return res.status(500).json({ error: 'internal_error' });
  }
  return res.status(403).json({ error: 'police_or_staff_required', message: 'Only police and staff can see the whole server.' });
}

function involves(entry, field, robloxId, username) {
  return matchPlayer({ Player: entry?.[field] }, robloxId, username);
}

function matchPlayer(entry, robloxId, username) {
  if (!entry) return false;
  const { name, id } = splitPlayerTag(entry.Player);
  const targetId = String(robloxId || '').trim();
  if (targetId && id && id === targetId) return true;
  const targetName = String(username || '').trim().toLowerCase();
  if (!targetName) return false;
  const cleanName = name.toLowerCase();
  return cleanName === targetName || cleanName.replace(/_/g, ' ') === targetName.replace(/_/g, ' ');
}

/**
 * GET /api/erlc/player - Player lookup & coordinate telemetry for coordinateEngine
 */
router.get('/api/erlc/player', protectedLimiter, requireAuth, async (req, res) => {
  try {
    // Players look up themselves only; police and staff may look up anyone.
    const wholeServer = await seesWholeServer(req);
    const robloxId = wholeServer ? req.query.robloxId : req.robloxUser.id;
    const username = wholeServer ? req.query.username : req.robloxUser.username;
    if (!robloxId && !username) {
      return res.status(400).json({ success: false, error: 'missing_identity' });
    }

    const data = await fetchLiveServerData();
    const players = Array.isArray(data.players) ? data.players : [];
    const player = players.find((p) => matchPlayer(p, robloxId, username)) || null;
    const allKills = Array.isArray(data.killLogs) ? data.killLogs : [];
    const killLogs = wholeServer
      ? allKills
      : allKills.filter((k) => involves(k, 'Killed', robloxId, username) || involves(k, 'Killer', robloxId, username));

    res.json({
      success: true,
      online: Boolean(data && data.serverName),
      player,
      currentPlayers: data.currentPlayers || 0,
      maxPlayers: data.maxPlayers || 50,
      killLogs,
    });
  } catch (err) {
    res.status(503).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/erlc/server - Full server telemetry payload for overlay compatibility
 */
router.get('/api/erlc/server', protectedLimiter, requireAuth, requireStaffOrPolice, async (req, res) => {
  try {
    const data = await fetchLiveServerData();
    res.json({
      success: true,
      Name: data.serverName,
      CurrentPlayers: data.currentPlayers,
      MaxPlayers: data.maxPlayers,
      Players: data.players,
      Vehicles: data.vehicles,
      ModCalls: data.modCalls,
      KillLogs: data.killLogs,
    });
  } catch (err) {
    res.status(503).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/server/live - Returns cached live server telemetry (players, vehicles, counts)
 */
router.get('/api/server/live', protectedLimiter, requireAuth, requireStaffOrPolice, async (req, res) => {
  try {
    const data = await fetchLiveServerData();
    res.json(data);
  } catch (err) {
    res.json({ players: [], vehicles: [], currentPlayers: 0, maxPlayers: 50 });
  }
});

/**
 * GET /api/server/shifts - Returns currently active auto-shifts (Police/EMS)
 */
router.get('/api/server/shifts', protectedLimiter, requireAuth, (req, res) => {
  res.json({
    shifts: erlcShiftEngine.getActiveShifts(),
    count: erlcShiftEngine.getActiveShifts().length,
  });
});

/**
 * GET /api/server/events - Returns statistics from State Diffing engine
 */
router.get('/api/server/events', protectedLimiter, requireAuth, (req, res) => {
  res.json(erlcEventWorker.getStats());
});

/**
 * POST /api/server/command - Sends one allowlisted ER:LC command (staff only).
 * Every refusal and every command sent is written to account_audit.
 */
router.post('/api/server/command', protectedLimiter, requireAuth, async (req, res) => {
  const db = getDb();
  const raw = req.body?.command;

  let mayCommand = false;
  try {
    for (const key of COMMAND_LEVELS) if (await can(req, key)) mayCommand = true;
  } catch (err) {
    logger.error('[ERLC] Permission check failed:', { error: err.message }, req.id);
    return res.status(500).json({ error: 'internal_error' });
  }
  if (!mayCommand) {
    await auditCommand(db, req, { type: 'server_command_refused', reason: 'not_staff', command: String(raw ?? '').slice(0, 200) });
    return res.status(403).json({ error: 'staff_required', message: 'Only Night Town staff may send server commands.' });
  }

  const check = checkCommand(raw);
  if (!check.ok) {
    await auditCommand(db, req, { type: 'server_command_refused', reason: check.reason, command: String(raw ?? '').slice(0, 200) });
    if (check.reason === 'missing_command') {
      return res.status(400).json({ error: 'missing_command', message: 'Command string is required' });
    }
    return res.status(403).json({ error: 'command_not_allowed', reason: check.reason, message: 'This command is not allowed from the overlay.' });
  }

  const needed = commandPermission(check.command);
  if (!(await can(req, needed))) {
    await auditCommand(db, req, { type: 'server_command_refused', reason: 'rank_too_low', command: check.command });
    return res.status(403).json({ error: 'permission_required', permission: needed, message: 'Your rank does not allow this command.' });
  }

  try {
    const result = await runServerCommand(check.command);
    await auditCommand(db, req, { type: 'server_command_run', command: check.command });
    res.json({ success: true, command: check.command, result });
  } catch (err) {
    await auditCommand(db, req, { type: 'server_command_failed', command: check.command, error: err.message });
    res.status(500).json({ error: 'command_failed', message: err.message });
  }
});

/** Runs an erlcWorld read and sends its { status, body }. */
const worldRoute = (label, run) => async (req, res) => {
  try {
    const result = await run(req);
    res.status(result.status).json(result.body);
  } catch (err) {
    logger.error(`[ERLC] ${label} failed:`, { error: err.message }, req.id);
    res.status(500).json({ success: false, error: 'internal_error' });
  }
};

// GET /api/erlc/weather -> { weather, time }: null when no command was seen.
router.get('/api/erlc/weather', protectedLimiter, requireAuth, worldRoute('Weather', () => weather()));

// GET /api/erlc/vehicles/mine -> { vehicles: [{ name, plate, color }] } spawned now.
router.get(
  '/api/erlc/vehicles/mine',
  protectedLimiter,
  requireAuth,
  worldRoute('Spawned vehicles', (req) => spawnedVehicles(req.robloxUser.username))
);

module.exports = router;
