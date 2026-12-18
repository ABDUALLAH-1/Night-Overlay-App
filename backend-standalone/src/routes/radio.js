// ============================================================
// Night Town API - Tactical Radio Routes
// Persistent channels in MongoDB, scrypt passwords, LiveKit token minting
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const { optionalAuth, requireAuth } = require('../middleware/auth');
const { publicLimiter, protectedLimiter } = require('../middleware/rateLimiter');
const { isLiveKitAvailable, mintToken } = require('../services/livekitService');
const { createPasswordRecord, verifyPassword } = require('../services/cryptoService');
const logger = require('../logger');

const router = express.Router();

const FREQ_MIN = 1.0;
const FREQ_MAX = 999.99;
const MAX_OWNED_CHANNELS = 4;
const PASSWORD_MAX = 32;

// Default configured police and EMS channels
const CONFIGURED_CHANNELS = [
  ...[1, 2, 3, 4, 5].map((n) => ({
    id: `police-${n}`,
    channelId: `police-${n}`,
    frequency: Math.round((1 + n / 100) * 100) / 100,
    name: `PD ${n}`,
    kind: 'configured',
    badge: { text: 'PD', tone: 'police' },
    owner: null,
    pass: null,
  })),
  ...[1, 2, 3, 4, 5].map((n) => ({
    id: `ems-${n}`,
    channelId: `ems-${n}`,
    frequency: Math.round((2 + n / 100) * 100) / 100,
    name: `EMS ${n}`,
    kind: 'configured',
    badge: { text: 'EMS', tone: 'ems' },
    owner: null,
    pass: null,
  })),
];

const inMemoryChannels = new Map();

function parseFrequency(value) {
  const f = Number(String(value ?? '').replace(',', '.'));
  if (!Number.isFinite(f) || f < FREQ_MIN || f > FREQ_MAX) return null;
  return Math.round(f * 100) / 100;
}

function roomOf(ch) {
  return `radio-${ch.id || ch.channelId || ch._id}`;
}

function publicChannel(ch, currentOwnerKey) {
  const hasPass = Boolean(ch.pass);
  const id = ch.id || ch.channelId || String(ch._id);
  const isOwner = Boolean(currentOwnerKey && ch.owner === currentOwnerKey);

  return {
    id,
    channelId: id,
    frequency: ch.frequency,
    name: ch.name || `${ch.frequency.toFixed(2)} MHz`,
    kind: ch.kind || 'custom',
    badge: ch.badge || null,
    protected: hasPass,
    hasPassword: hasPass,
    canDelete: ch.kind === 'custom' && isOwner,
  };
}

/**
 * GET /api/channels - Tactical radio directory
 */
router.get('/api/channels', publicLimiter, optionalAuth, async (req, res) => {
  const db = getDb();
  const ownerKey = req.citizen ? `citizen-${req.citizen.citizenId}` : (req.robloxUser ? `roblox-${req.robloxUser.id}` : null);

  let dbChannels = [];
  if (db) {
    try {
      dbChannels = await db.collection('radio_channels').find().toArray();
    } catch (err) {
      logger.warn('[Radio] Failed to query radio_channels from DB:', { error: err.message }, req.id);
    }
  }

  // Combine configured + DB + in-memory (deduped by ID)
  const channelMap = new Map();
  for (const ch of CONFIGURED_CHANNELS) channelMap.set(ch.id, ch);
  for (const ch of dbChannels) {
    const id = ch.id || ch.channelId || String(ch._id);
    channelMap.set(id, ch);
  }
  for (const ch of inMemoryChannels.values()) channelMap.set(ch.id, ch);

  const channels = Array.from(channelMap.values()).map((ch) => publicChannel(ch, ownerKey));
  res.json({ channels });
});

/**
 * POST /api/channels - Create a custom channel
 */
router.post('/api/channels', protectedLimiter, requireAuth, async (req, res) => {
  const { frequency, password, name } = req.body ?? {};
  const freq = parseFrequency(frequency);

  if (freq === null) {
    return res.status(400).json({ error: 'invalid_frequency', message: 'Frequency must be between 1.00 and 999.99' });
  }

  const pw = typeof password === 'string' ? password.trim() : '';
  if (pw.length > PASSWORD_MAX) {
    return res.status(400).json({ error: 'invalid_payload', message: 'Password is too long' });
  }

  const ownerKey = req.citizen ? `citizen-${req.citizen.citizenId}` : `roblox-${req.robloxUser.id}`;
  const db = getDb();

  // Check collision with configured channels
  if (CONFIGURED_CHANNELS.some((c) => c.frequency === freq)) {
    return res.status(409).json({ error: 'frequency_exists', message: 'Frequency is reserved by emergency services' });
  }

  // Check collision in DB / memory
  if (db) {
    const existing = await db.collection('radio_channels').findOne({ frequency: freq });
    if (existing) {
      return res.status(409).json({ error: 'frequency_exists', message: 'Frequency is already in use' });
    }

    const ownedCount = await db.collection('radio_channels').countDocuments({ owner: ownerKey });
    if (ownedCount >= MAX_OWNED_CHANNELS) {
      return res.status(403).json({ error: 'max_channels_reached', message: `Maximum ${MAX_OWNED_CHANNELS} channels allowed.` });
    }
  }

  const channelId = `custom:${freq.toFixed(2)}`;
  const channelDoc = {
    id: channelId,
    channelId,
    frequency: freq,
    name: name ? String(name).slice(0, 32) : `Private ${freq.toFixed(2)}`,
    kind: 'custom',
    badge: null,
    owner: ownerKey,
    pass: pw ? createPasswordRecord(pw) : null,
    createdAt: new Date(),
  };

  if (db) {
    try {
      await db.collection('radio_channels').updateOne(
        { channelId },
        { $set: channelDoc },
        { upsert: true }
      );
    } catch (err) {
      logger.error('[Radio] DB channel save failed, falling back to memory:', { error: err.message }, req.id);
      inMemoryChannels.set(channelId, channelDoc);
    }
  } else {
    inMemoryChannels.set(channelId, channelDoc);
  }

  res.json({ ok: true, success: true, channel: publicChannel(channelDoc, ownerKey) });
});

/**
 * DELETE /api/channels/:id - Delete custom channel
 */
router.delete('/api/channels/:id', protectedLimiter, requireAuth, async (req, res) => {
  const targetId = decodeURIComponent(req.params.id);
  const ownerKey = req.citizen ? `citizen-${req.citizen.citizenId}` : `roblox-${req.robloxUser.id}`;
  const db = getDb();

  let ch = inMemoryChannels.get(targetId);
  if (db) {
    ch = await db.collection('radio_channels').findOne({
      $or: [{ id: targetId }, { channelId: targetId }],
    });
  }

  if (!ch) {
    return res.status(404).json({ error: 'channel_not_found' });
  }

  if (ch.owner !== ownerKey) {
    return res.status(403).json({ error: 'not_owner', message: 'You do not own this channel.' });
  }

  if (db) {
    await db.collection('radio_channels').deleteOne({
      $or: [{ id: targetId }, { channelId: targetId }],
    });
  }
  inMemoryChannels.delete(targetId);

  res.json({ ok: true, success: true });
});

/**
 * POST /api/join - Verify credentials and mint LiveKit radio token
 */
// Joining mints a LiveKit token that can publish audio, so it needs a signed-in
// player (the radio iframe sends the device cookie).
router.post('/api/join', protectedLimiter, requireAuth, async (req, res) => {
  if (!isLiveKitAvailable()) {
    return res.status(503).json({ error: 'voice_not_configured' });
  }

  try {
    const { channelId, frequency, password, name, tab = 'r' } = req.body ?? {};
    let ch = null;
    const db = getDb();

    // 1. Check configured channels
    if (channelId) {
      ch = CONFIGURED_CHANNELS.find((c) => c.id === channelId || c.channelId === channelId);
    } else if (frequency !== undefined) {
      const f = parseFrequency(frequency);
      if (f !== null) {
        ch = CONFIGURED_CHANNELS.find((c) => c.frequency === f);
      }
    }

    // 2. Check DB
    if (!ch && db) {
      const or = [];
      if (channelId) or.push({ id: channelId }, { channelId });
      const f = parseFrequency(frequency);
      if (f !== null) or.push({ frequency: f });

      if (or.length) {
        ch = await db.collection('radio_channels').findOne({ $or: or });
      }
    }

    // 3. Check memory
    if (!ch && channelId) {
      ch = inMemoryChannels.get(channelId);
    }

    // 4. Ad-hoc public frequency fallback
    if (!ch && frequency !== undefined) {
      const f = parseFrequency(frequency);
      if (!f) return res.status(400).json({ error: 'invalid_frequency' });
      ch = {
        id: `f-${f.toFixed(2)}`,
        channelId: `f-${f.toFixed(2)}`,
        frequency: f,
        name: `${f.toFixed(2)} MHz`,
        kind: 'public',
        pass: null,
      };
    }

    if (!ch) {
      return res.status(404).json({ error: 'channel_not_found' });
    }

    // Password verification
    if (ch.pass) {
      const pw = typeof password === 'string' ? password : '';
      if (!pw) {
        return res.status(401).json({ error: 'password_required', message: 'Password is required for this channel.' });
      }

      const valid = verifyPassword(pw, ch.pass);
      if (!valid) {
        return res.status(401).json({ error: 'invalid_password', message: 'Incorrect channel password.' });
      }
    }

    // Determine participant identity
    const baseIdentity = req.citizen ? `citizen-${req.citizen.citizenId}` : `roblox-${req.robloxUser.id}`;
    const cleanTab = typeof tab === 'string' && /^[a-z0-9]{1,16}$/i.test(tab) ? tab : 'x';
    const participantIdentity = `${baseIdentity}-${cleanTab}`;

    const displayName = req.citizen
      ? `${req.citizen.firstName} ${req.citizen.lastName}`
      : (name || req.robloxUser?.username || participantIdentity);

    const tokenData = await mintToken({
      identity: participantIdentity,
      name: displayName,
      room: roomOf(ch),
      ttl: '6h',
    });

    res.json({
      token: tokenData.token,
      url: tokenData.url,
      channel: publicChannel(ch, req.citizen ? `citizen-${req.citizen.citizenId}` : null),
    });
  } catch (err) {
    logger.error('[Radio] Join error:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

module.exports = router;
