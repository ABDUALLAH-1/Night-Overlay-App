// ============================================================
// Night Town API - ER:LC Live Data & Shifts Routes
// Cached telemetry, active shifts, event statistics, and queued commands
// ============================================================

const express = require('express');
const { fetchLiveServerData, runServerCommand } = require('../services/erlcService');
const { erlcShiftEngine } = require('../services/erlcShiftEngine');
const { erlcEventWorker } = require('../services/erlcEventWorker');
const { publicLimiter, protectedLimiter } = require('../middleware/rateLimiter');
const { requireAuth, requirePolice } = require('../middleware/auth');

const router = express.Router();

function splitPlayerTag(tag) {
  const raw = String(tag || '');
  const idx = raw.lastIndexOf(':');
  if (idx < 0) return { name: raw.trim(), id: '' };
  return { name: raw.slice(0, idx).trim(), id: raw.slice(idx + 1).trim() };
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
router.get('/api/erlc/player', publicLimiter, async (req, res) => {
  const robloxId = req.query.robloxId;
  const username = req.query.username;
  if (!robloxId && !username) {
    return res.status(400).json({ success: false, error: 'missing_identity' });
  }

  try {
    const data = await fetchLiveServerData();
    const players = Array.isArray(data.players) ? data.players : [];
    const player = players.find((p) => matchPlayer(p, robloxId, username)) || null;

    res.json({
      success: true,
      online: Boolean(data && data.serverName),
      player,
      currentPlayers: data.currentPlayers || 0,
      maxPlayers: data.maxPlayers || 50,
      killLogs: Array.isArray(data.killLogs) ? data.killLogs : [],
    });
  } catch (err) {
    res.status(503).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/erlc/server - Full server telemetry payload for overlay compatibility
 */
router.get('/api/erlc/server', publicLimiter, async (req, res) => {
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
router.get('/api/server/live', publicLimiter, async (req, res) => {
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
router.get('/api/server/shifts', publicLimiter, (req, res) => {
  res.json({
    shifts: erlcShiftEngine.getActiveShifts(),
    count: erlcShiftEngine.getActiveShifts().length,
  });
});

/**
 * GET /api/server/events - Returns statistics from State Diffing engine
 */
router.get('/api/server/events', publicLimiter, (req, res) => {
  res.json(erlcEventWorker.getStats());
});

/**
 * POST /api/server/command - Executes a command via the Mutex queue (Protected)
 */
router.post('/api/server/command', protectedLimiter, requireAuth, requirePolice, async (req, res) => {
  const { command } = req.body || {};
  if (!command || typeof command !== 'string') {
    return res.status(400).json({ error: 'missing_command', message: 'Command string is required' });
  }

  try {
    const result = await runServerCommand(command);
    res.json({ success: true, command, result });
  } catch (err) {
    res.status(500).json({ error: 'command_failed', message: err.message });
  }
});

module.exports = router;
