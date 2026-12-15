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

/**
 * Long-lived desktop device tokens are issued after a device is bound to an
 * account. They are random 256-bit secrets stored only as SHA-256 hashes, so a
 * database leak does not expose working credentials.
 */
const DEVICE_TOKEN_PREFIX = 'nightos_dt_';
const DEVICE_TOKEN_BYTES = 32;
// Kept separate from the in-game `devices` collection, which stores phone
// hardware records created by characters.js.
const AUTH_DEVICE_COLLECTION = 'auth_devices';

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function newDeviceToken() {
  return `${DEVICE_TOKEN_PREFIX}${crypto.randomBytes(DEVICE_TOKEN_BYTES).toString('hex')}`;
}

function isDeviceToken(token) {
  return typeof token === 'string' && token.startsWith(DEVICE_TOKEN_PREFIX);
}

async function verifyDeviceToken(token) {
  if (!isDeviceToken(token)) return null;

  const db = getDb();
  if (!db) return null;

  try {
    const record = await db.collection(AUTH_DEVICE_COLLECTION).findOne({
      tokenHash: hashToken(token),
      revoked: { $ne: true },
    });

    if (!record || !record.user || !record.user.robloxId) return null;
    if (record.tokenExpiresAt && Date.parse(record.tokenExpiresAt) < Date.now()) return null;

    return {
      id: String(record.user.robloxId),
      username: String(record.user.robloxUsername || 'NightOS User'),
      displayName: String(
        record.user.robloxDisplayName || record.user.robloxUsername || 'NightOS User'
      ),
      deviceHwid: record.hwid || null,
    };
  } catch (err) {
    logger.warn('[Auth] Device token lookup failed:', { error: err.message });
    return null;
  }
}

/**
 * Rotate and persist a device token for an already-authorized device record.
 * `record` must originate from the `devices` collection.
 */
async function issueDeviceToken(db, hwid, user) {
  const token = newDeviceToken();

  await db.collection(AUTH_DEVICE_COLLECTION).updateOne(
    { hwid: String(hwid) },
    {
      $set: {
        hwid: String(hwid),
        user,
        tokenHash: hashToken(token),
        tokenIssuedAt: new Date().toISOString(),
        tokenExpiresAt: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString(),
        lastSeenAt: new Date().toISOString(),
        revoked: false,
      },
    },
    { upsert: true }
  );

  return token;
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

const DEVICE_COOKIE = 'nightos_device';

/**
 * SSE connections cannot set an Authorization header, so the device token is
 * also mirrored into an HttpOnly, same-site cookie by the auth routes.
 */
function extractCookieToken(req) {
  const raw = req.headers.cookie;
  if (!raw || typeof raw !== 'string') return null;

  for (const part of raw.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    if (name !== DEVICE_COOKIE) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }

  return null;
}

function extractSessionToken(req) {
  return extractBearerToken(req) || extractCookieToken(req);
}

/**
 * Middleware: Optional authentication.
 * Resolves user if token provided, but does not block if missing.
 */
async function optionalAuth(req, res, next) {
  const token = extractSessionToken(req);
  if (token) {
    const user = isDeviceToken(token)
      ? await verifyDeviceToken(token)
      : await verifyRobloxAccessToken(token);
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
  const token = extractSessionToken(req);
  const clientHeader = req.headers['x-nightos-client'];
  const isLocalOrigin = req.ip === '127.0.0.1' || req.ip === '::1' || req.ip === '::ffff:127.0.0.1';

  let user = null;

  // 1. Check Bearer Token (device token or Roblox OAuth access token)
  if (token) {
    user = isDeviceToken(token)
      ? await verifyDeviceToken(token)
      : await verifyRobloxAccessToken(token);
    if (!user) {
      return res.status(401).json({
        error: 'invalid_token',
        message: 'The provided session token is invalid or expired.',
      });
    }
  } else if (process.env.NODE_ENV !== 'production' && (isLocalOrigin || clientHeader === 'desktop')) {
    // Development-only compatibility path for the local overlay. It is
    // disabled in production: there, every request must present a device or
    // Roblox OAuth token.
    const targetRobloxId = String(
      req.params?.robloxId || req.body?.robloxId || req.query?.robloxId || ''
    ).trim();

    if (!targetRobloxId) {
      return res.status(401).json({
        error: 'unauthorized',
        message: 'Authorization Bearer token is required.',
      });
    }

    user = {
      id: targetRobloxId,
      username: req.body?.robloxUsername || 'Developer',
      displayName: req.body?.robloxDisplayName || 'Developer',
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
  verifyDeviceToken,
  issueDeviceToken,
  isDeviceToken,
  hashToken,
  DEVICE_TOKEN_PREFIX,
  AUTH_DEVICE_COLLECTION,
  isPoliceJob,
  extractBearerToken,
  extractSessionToken,
  optionalAuth,
  requireAuth,
  requireCitizen,
  requirePolice,
};
