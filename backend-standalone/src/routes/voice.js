// ============================================================
// Night Town API - Proximity Voice Token Route
// LiveKit WebRTC proximity voice token minting with authentication
// ============================================================

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { protectedLimiter } = require('../middleware/rateLimiter');
const { isLiveKitAvailable, mintToken } = require('../services/livekitService');
const logger = require('../logger');
const { getDb } = require('../db');
const { recordActive } = require('../services/giveRules');

const router = express.Router();

// Proximity voice has one room. The client does not choose it: a free room name
// would let it join password-protected radio rooms (`radio-*`) directly.
const PROXIMITY_ROOM = 'night-town-main';

router.post('/api/voice/token', protectedLimiter, requireAuth, async (req, res) => {
  // The app asks on entering the game and on every character switch, so this
  // is who the account is playing. Kept even when voice is not configured.
  const db = getDb();
  if (db && req.citizen) {
    await recordActive(db, req.robloxUser.id, req.citizen.citizenId).catch((err) => {
      logger.warn('[Voice] Could not record the active character:', { error: err.message }, req.id);
    });
  }

  if (!isLiveKitAvailable()) {
    return res.status(503).json({ error: 'voice_not_configured' });
  }

  try {
    const { name } = req.body ?? {};

    // Bind identity to authenticated citizen or roblox account to prevent spoofing
    const citizenId = req.citizen ? req.citizen.citizenId : null;
    const identity = citizenId ? `citizen-${citizenId}` : `roblox-${req.robloxUser.id}`;
    const displayName = req.citizen ? `${req.citizen.firstName} ${req.citizen.lastName}` : (name || req.robloxUser.username || identity);

    const tokenData = await mintToken({
      identity,
      name: displayName,
      room: PROXIMITY_ROOM,
      ttl: '12h',
    });

    res.json(tokenData);
  } catch (err) {
    logger.error('[Voice] Failed to mint voice token:', { error: err.message }, req.id);
    res.status(500).json({ error: 'failed_to_mint_token' });
  }
});

module.exports = router;
