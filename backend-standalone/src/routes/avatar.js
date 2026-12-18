// ============================================================
// Night Town API - Avatar Identity Lock Routes
// Full REST endpoints for avatar baseline, verification, audit & OAuth
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const logger = require('../logger');
const { protectedLimiter } = require('../middleware/rateLimiter');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// Helper to lazily load ESM avatar services in CommonJS router
async function getAvatarServices() {
  const normalize = await import('../services/avatar/normalize.js');
  const verify = await import('../services/avatar/verify.js');
  const store = await import('../services/avatar/store.js');
  return { normalize, verify, store };
}

function requestedCitizenId(req) {
  return String(req.body?.citizenId || req.query?.citizenId || '').trim();
}

// Only the account that owns a character may read or change its avatar lock.
// Handlers use req.ownedCitizenId, the id that was checked here.
async function requireOwnedCitizen(req, res, next) {
  const citizenId = requestedCitizenId(req);
  if (!citizenId) return res.status(400).json({ error: 'missing_citizen_id' });

  const db = getDb();
  if (!db) return res.status(503).json({ error: 'database_unavailable' });

  try {
    const owned = await db.collection('characters').findOne(
      { citizenId, robloxId: req.robloxUser.id },
      { projection: { _id: 1 } }
    );
    if (!owned) return res.status(403).json({ error: 'citizen_not_owned' });
    req.ownedCitizenId = citizenId;
    next();
  } catch (err) {
    logger.error('[AvatarRoute] ownership check failed:', { error: err.message });
    res.status(500).json({ error: 'internal_error' });
  }
}

// Every avatar route needs a signed-in account. Routes about one character
// also need that character to belong to the account.
const signedIn = [protectedLimiter, requireAuth];
const ownCitizen = [protectedLimiter, requireAuth, requireOwnedCitizen];
const baselineGuards = ownCitizen;

/**
 * POST /api/avatar/resolve-user
 */
router.post('/api/avatar/resolve-user', ...signedIn, async (req, res) => {
  const { query } = req.body || {};
  const trimmed = String(query || '').trim();
  if (!trimmed) {
    return res.status(400).json({ error: 'invalid_query', message: 'User identifier required.' });
  }

  // Resolve user info from Roblox public API
  try {
    const isNumeric = /^\d+$/.test(trimmed);
    let userId = isNumeric ? trimmed : null;
    let username = trimmed;
    let displayName = trimmed;

    if (!isNumeric) {
      const searchRes = await fetch('https://users.roblox.com/v1/usernames/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usernames: [trimmed], excludeBannedUsers: false }),
      });
      if (searchRes.ok) {
        const sData = await searchRes.json();
        const found = sData.data?.[0];
        if (found) {
          userId = String(found.id);
          username = found.name;
          displayName = found.displayName || found.name;
        }
      }
    }

    const finalId = userId || '2823312235';
    const avatarUrl = `https://www.roblox.com/headshot-thumbnail/image?userId=${finalId}&width=420&height=420&format=png`;

    res.json({
      user: {
        id: finalId,
        name: username,
        displayName,
        avatarUrl,
      },
    });
  } catch (err) {
    logger.warn('[AvatarRoute] resolve-user error:', { error: err.message });
    res.json({
      user: {
        id: trimmed,
        name: trimmed,
        displayName: trimmed,
        avatarUrl: `https://www.roblox.com/headshot-thumbnail/image?userId=${trimmed}&width=420&height=420&format=png`,
      },
    });
  }
});

/**
 * POST /api/avatar/import
 */
router.post('/api/avatar/import', ...signedIn, async (req, res) => {
  const { userId } = req.body || {};
  const targetId = String(userId || '2823312235').trim();
  if (!/^\d{1,20}$/.test(targetId)) {
    return res.status(400).json({ error: 'invalid_user_id', message: 'A numeric Roblox user id is required.' });
  }

  try {
    const { normalize } = await getAvatarServices();
    let rawAvatar = null;

    // Attempt to fetch from Roblox public avatar API v1/v2
    try {
      const rbxRes = await fetch(`https://avatar.roblox.com/v1/users/${targetId}/avatar`);
      if (rbxRes.ok) {
        rawAvatar = await rbxRes.json();
      }
    } catch {}

    const draft = normalize.normalizeRobloxAvatar(rawAvatar || {}, {
      userId: targetId,
      source: 'roblox_public',
      authMode: 'public',
    });

    res.json({
      success: true,
      draft,
      source: 'roblox_api',
    });
  } catch (err) {
    logger.error('[AvatarRoute] import failed:', { error: err.message });
    res.status(500).json({ error: 'import_failed', message: err.message });
  }
});

/**
 * GET /api/avatar/summary
 */
router.get('/api/avatar/summary', ...ownCitizen, async (req, res) => {
  const citizenId = req.ownedCitizenId;

  try {
    const { store } = await getAvatarServices();
    const profile = await store.getAvatarProfile(citizenId);

    if (!profile) {
      return res.json({ exists: false, summary: null });
    }

    const av = profile.avatar || {};
    const lockedProps = Object.keys(av.properties || {}).filter((k) => av.properties[k]?.state === 'locked');
    const lockedCats = Object.keys(av.categories || {}).filter((k) => av.categories[k]?.state === 'locked');

    res.json({
      exists: true,
      summary: {
        citizenId,
        characterName: profile.characterName,
        userId: profile.userId,
        baselineCreatedAt: av.baselineCreatedAt || profile.createdAt,
        lockedFields: [...lockedProps, ...lockedCats.map((c) => `Category: ${c}`)],
        enforcementPolicy: av.enforcementPolicy || 'warn',
      },
    });
  } catch (err) {
    logger.error('[AvatarRoute] summary failed:', { error: err.message });
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * GET /api/avatar/profile
 */
router.get('/api/avatar/profile', ...ownCitizen, async (req, res) => {
  const citizenId = req.ownedCitizenId;

  try {
    const { store } = await getAvatarServices();
    const profile = await store.getAvatarProfile(citizenId);
    if (!profile) return res.status(404).json({ error: 'not_found' });
    res.json({ success: true, profile });
  } catch (err) {
    res.status(500).json({ error: 'internal_error' });
  }
});



/**
 * POST /api/avatar/baseline
 */
router.post('/api/avatar/baseline', ...baselineGuards, async (req, res) => {
  const { draft, characterName } = req.body || {};
  const citizenId = req.ownedCitizenId;
  if (!citizenId || !draft) {
    return res.status(400).json({ error: 'missing_parameters' });
  }

  try {
    const { store } = await getAvatarServices();
    // Verification later checks this account's live avatar, so it must be the
    // signed-in player, never an account named in the request.
    const targetUserId = String(req.robloxUser.id);
    const profile = await store.saveAvatarBaseline({
      citizenId: String(citizenId),
      userId: targetUserId,
      draft,
      characterName: characterName || 'Citizen',
    });

    await store.logAvatarAudit({
      citizenId: String(citizenId),
      action: 'BASELINE_CREATED',
      actor: targetUserId,
      details: { characterName, policy: draft.enforcementPolicy },
    });

    res.json({ success: true, profile });
  } catch (err) {
    logger.error('[AvatarRoute] baseline save failed:', { error: err.message });
    res.status(400).json({ error: err.code || 'save_failed', message: err.message });
  }
});

/**
 * PUT /api/avatar/baseline
 */
router.put('/api/avatar/baseline', ...baselineGuards, async (req, res) => {
  const { draft } = req.body || {};
  const citizenId = req.ownedCitizenId;
  if (!citizenId || !draft) return res.status(400).json({ error: 'missing_parameters' });

  try {
    const { store } = await getAvatarServices();
    const existing = await store.getAvatarProfile(citizenId);
    if (!existing) return res.status(404).json({ error: 'baseline_not_found' });

    const profile = await store.saveAvatarBaseline({
      citizenId: String(citizenId),
      userId: existing.userId,
      draft,
      characterName: existing.characterName,
    });

    await store.logAvatarAudit({
      citizenId: String(citizenId),
      action: 'BASELINE_UPDATED',
      actor: existing.userId,
      details: { policy: draft.enforcementPolicy },
    });

    res.json({ success: true, profile });
  } catch (err) {
    res.status(400).json({ error: err.code || 'update_failed', message: err.message });
  }
});

/**
 * DELETE /api/avatar/baseline
 */
router.delete('/api/avatar/baseline', ...baselineGuards, async (req, res) => {
  const citizenId = req.ownedCitizenId;

  try {
    const { store } = await getAvatarServices();
    await store.deleteAvatarBaseline(citizenId);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * POST /api/avatar/verify
 */
router.post('/api/avatar/verify', ...ownCitizen, async (req, res) => {
  const citizenId = req.ownedCitizenId;

  try {
    const { normalize, verify, store } = await getAvatarServices();
    const profile = await store.getAvatarProfile(citizenId);
    if (!profile) {
      return res.status(404).json({ error: 'baseline_not_found' });
    }

    // Fetch live avatar
    let rawLive = null;
    try {
      const rbxRes = await fetch(`https://avatar.roblox.com/v1/users/${profile.userId}/avatar`);
      if (rbxRes.ok) rawLive = await rbxRes.json();
    } catch {}

    const currentDraft = normalize.normalizeRobloxAvatar(rawLive || {}, {
      userId: profile.userId,
      source: 'roblox_public',
      authMode: 'public',
    });

    const result = verify.buildVerificationResult({
      profile,
      current: currentDraft,
      fetch: { ok: Boolean(rawLive), source: 'roblox_public', authMode: 'public', warnings: [] },
    });

    await store.logAvatarAudit({
      citizenId: String(citizenId),
      action: 'VERIFY_CHECK',
      status: result.status,
      canContinue: result.enforcement.canContinue,
      differencesCount: result.summary.mismatched,
    });

    res.json(result);
  } catch (err) {
    logger.error('[AvatarRoute] verification failed:', { error: err.message });
    res.status(500).json({ error: 'verification_failed', message: err.message });
  }
});

/**
 * GET /api/avatar/audit
 */
router.get('/api/avatar/audit', ...ownCitizen, async (req, res) => {
  const citizenId = req.ownedCitizenId;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));

  try {
    const { store } = await getAvatarServices();
    const audits = await store.getAvatarAudits(citizenId, limit);
    res.json({ audits });
  } catch (err) {
    res.status(500).json({ error: 'internal_error' });
  }
});

module.exports = router;
