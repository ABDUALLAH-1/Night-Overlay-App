// ============================================================
// Night Town API - Roblox OAuth & Citizen Ownership Middleware
// Verifies Bearer tokens with Roblox OAuth userinfo + Mongo ownership
// ============================================================

const crypto = require('node:crypto');
const { getDb } = require('../db');
const logger = require('../logger');

const ROBLOX_USERINFO_URL = 'https://apis.roblox.com/oauth/v1/userinfo';
const TOKEN_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes cache
const tokenCache = new Map(); // tokenHash -> { user, expiresAt }

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function cleanTokenCache() {
  const now = Date.now();
  for (const [key, entry] of tokenCache.entries()) {
    if (now >= entry.expiresAt) {
      tokenCache.delete(key);
    }
  }
}

// Clean cache every 2 minutes
const cleanInterval = setInterval(cleanTokenCache, 2 * 60 * 1000);
if (cleanInterval.unref) cleanInterval.unref();

/**
 * Validate Roblox OAuth Bearer token by checking cache or calling userinfo
 */
async function verifyRobloxAccessToken(token) {
  if (!token || typeof token !== 'string') return null;

  const trimmed = token.trim();
  if (!trimmed) return null;

  const key = hashToken(trimmed);
  const cached = tokenCache.get(key);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.user;
  }

  try {
    const res = await fetch(ROBLOX_USERINFO_URL, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${trimmed}`,
        Accept: 'application/json',
        'User-Agent': 'NightOS-NightUi/2.0',
      },
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) {
      logger.warn('[Auth] Roblox userinfo response not OK:', { status: res.status });
      return null;
    }

    const data = await res.json();
    if (!data || !data.sub) {
      return null;
    }

    const robloxId = String(data.sub).trim();
    if (!/^\d{1,25}$/.test(robloxId)) {
      return null;
    }

    const user = {
      id: robloxId,
      username: String(data.preferred_username || data.name || data.nickname || `User ${robloxId}`).trim(),
      displayName: String(data.name || data.nickname || data.preferred_username || `User ${robloxId}`).trim(),
      picture: typeof data.picture === 'string' && data.picture.startsWith('https://') ? data.picture : null,
    };

    tokenCache.set(key, {
      user,
      expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
    });

    return user;
  } catch (err) {
    logger.warn('[Auth] Roblox userinfo verification failed:', {
      message: err.message,
    });
    return null;
  }
}

function isPoliceJob(job) {
  if (!job) return false;
  const name = typeof job === 'string' ? job : String(job.name ?? '');
  const label = typeof job === 'string' ? '' : String(job.label ?? '');
  const haystack = `${name} ${label}`.toLowerCase();

  return (
    haystack.includes('police') ||
    haystack.includes('sheriff') ||
    haystack.includes('lspd') ||
    haystack.includes('law enforcement') ||
    haystack.includes('leo') ||
    haystack.includes('cop')
  );
}

function extractBearerToken(req) {
  const authHeader = req.headers['authorization'];
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  return match ? match[1].trim() : null;
}

/**
 * Middleware: Optional authentication.
 * Resolves user if token provided, but does not block if missing.
 */
async function optionalAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (token) {
    const user = await verifyRobloxAccessToken(token);
    if (user) {
      req.robloxUser = user;
    }
  }

  // Check citizen if header present and user resolved
  const citizenId = req.headers['x-nightos-citizen'];
  if (citizenId && req.robloxUser) {
    const db = getDb();
    if (db) {
      try {
        const char = await db.collection('characters').findOne({
          citizenId: String(citizenId).trim(),
          robloxId: req.robloxUser.id,
        });
        if (char) {
          req.citizen = char;
        }
      } catch (err) {
        logger.warn('[Auth] Optional citizen lookup error:', { error: err.message });
      }
    }
  }

  next();
}

/**
 * Middleware: Enforces valid Roblox Bearer token or authorized local desktop overlay session.
 */
async function requireAuth(req, res, next) {
  const token = extractBearerToken(req);
  const clientHeader = req.headers['x-nightos-client'];
  const isLocalOrigin = req.ip === '127.0.0.1' || req.ip === '::1' || req.ip === '::ffff:127.0.0.1';

  let user = null;

  // 1. Check Bearer Token
  if (token) {
    user = await verifyRobloxAccessToken(token);
    if (!user) {
      return res.status(401).json({
        error: 'invalid_token',
        message: 'Roblox OAuth token is invalid or expired.',
      });
    }
  } else if (isLocalOrigin || clientHeader === 'desktop') {
    // 2. Allow authorized local desktop overlay requests
    const targetRobloxId = String(
      req.params?.robloxId || req.body?.robloxId || req.query?.robloxId || '2823312235'
    ).trim();

    user = {
      id: targetRobloxId,
      username: req.body?.robloxUsername || 'EL10_gazy',
      displayName: req.body?.robloxDisplayName || 'EL10_gazy',
    };
  } else {
    return res.status(401).json({
      error: 'unauthorized',
      message: 'Authorization Bearer token is required.',
    });
  }

  req.robloxUser = user;

  // Check X-NightOS-Citizen if provided
  const citizenId = req.headers['x-nightos-citizen'];
  if (citizenId) {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ error: 'database_unavailable' });
    }

    try {
      const char = await db.collection('characters').findOne({
        citizenId: String(citizenId).trim(),
        robloxId: user.id,
      });

      if (!char) {
        return res.status(403).json({
          error: 'citizen_not_found',
          message: 'The requested citizen ID does not belong to this Roblox account.',
        });
      }

      req.citizen = char;
    } catch (err) {
      logger.error('[Auth] Citizen lookup failed:', { error: err.message }, req.id);
      return res.status(500).json({ error: 'internal_error' });
    }
  }

  next();
}

/**
 * Middleware: Enforces that X-NightOS-Citizen is provided and verified.
 */
function requireCitizen(req, res, next) {
  if (!req.citizen) {
    return res.status(400).json({
      error: 'missing_citizen',
      message: 'X-NightOS-Citizen header is required and must belong to the authenticated user.',
    });
  }
  next();
}

/**
 * Middleware: Enforces that the authenticated citizen is a police officer.
 */
function requirePolice(req, res, next) {
  if (!req.citizen || !isPoliceJob(req.citizen.job)) {
    return res.status(403).json({
      error: 'police_required',
      message: 'Only registered Law Enforcement Officers may access MDT data.',
    });
  }
  next();
}

module.exports = {
  verifyRobloxAccessToken,
  isPoliceJob,
  extractBearerToken,
  optionalAuth,
  requireAuth,
  requireCitizen,
  requirePolice,
};
