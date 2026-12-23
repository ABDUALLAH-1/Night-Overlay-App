// ============================================================
// Night Town API - Session & Citizen Ownership Middleware
// Accepts account session tokens (nightos_st_). The old device tokens and
// raw Roblox OAuth tokens work only while LEGACY_DEVICE_TOKENS=true.
// ============================================================

const crypto = require('node:crypto');
const { getDb, getNightbotDb } = require('../db');
const { getAuthConfig } = require('../config');
const logger = require('../logger');
const accounts = require('../services/accounts');
const { getGate } = require('../services/discordGate');

const ROBLOX_USERINFO_URL = 'https://apis.roblox.com/oauth/v1/userinfo';
const TOKEN_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes cache
const tokenCache = new Map(); // tokenHash -> { user, expiresAt }

/**
 * Long-lived desktop device tokens are issued after a device is bound to an
 * account. They are random 256-bit secrets stored only as SHA-256 hashes, so a
 * database leak does not expose working credentials.
 */
const DEVICE_TOKEN_PREFIX = 'nightos_dt_';
// Kept separate from the in-game `devices` collection, which stores phone
// hardware records created by characters.js.
const AUTH_DEVICE_COLLECTION = 'auth_devices';

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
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

// Police powers come from the job (job.name, assigned on the server): the
// built-in police ids below, any job whose grades give `police.powers` in the
// permission config, and the ids in POLICE_JOB_IDS.
// Matched exactly, case-insensitive; the label is display text and never counts.
const DEFAULT_POLICE_JOB_IDS = ['police', 'sheriff', 'state_police', 'highway_patrol', 'swat'];

function extraPoliceJobIds() {
  return String(process.env.POLICE_JOB_IDS || '')
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean);
}

function isPoliceJob(job) {
  if (!job) return false;
  const id = String(typeof job === 'string' ? job : job.name ?? '').trim().toLowerCase();
  if (!id) return false;
  if (DEFAULT_POLICE_JOB_IDS.includes(id) || extraPoliceJobIds().includes(id)) return true;
  // Required here, not at the top: the permission modules load the config module chain.
  const { currentConfig } = require('../services/permissions/store');
  const { jobPermissions, covers } = require('../services/permissions/engine');
  return jobPermissions(currentConfig(), job).some((key) => covers(key, 'police.powers'));
}

function extractBearerToken(req) {
  const authHeader = req.headers['authorization'];
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  return match ? match[1].trim() : null;
}

const SESSION_COOKIE = 'nightos_session';
const DEVICE_COOKIE = 'nightos_device';

/**
 * SSE connections cannot set an Authorization header, so the session token is
 * also mirrored into an HttpOnly, same-site cookie by the auth routes.
 */
function extractCookieToken(req) {
  const raw = req.headers.cookie;
  if (!raw || typeof raw !== 'string') return null;

  const cookies = new Map();
  for (const part of raw.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    cookies.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  const value = cookies.get(SESSION_COOKIE) ?? cookies.get(DEVICE_COOKIE);
  if (value === undefined) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function extractSessionToken(req) {
  return extractBearerToken(req) || extractCookieToken(req);
}

const LEGACY_RETIRED = {
  error: 'legacy_token_retired',
  message: 'This sign-in is no longer accepted. Sign in again with Discord and Roblox.',
  messageAr: 'طريقة الدخول هذه لم تعد مقبولة. سجّل الدخول من جديد بالديسكورد وروبلوكس.',
};
const INVALID_TOKEN = { error: 'invalid_token', message: 'The provided session token is invalid or expired.' };

/**
 * Resolves a bearer or cookie token. Returns { user, account, session } or
 * { status, body } to answer with. `forceMemberCheck` re-reads the Discord
 * membership now instead of on its 6-hour schedule.
 */
async function resolveToken(token, { forceMemberCheck = false } = {}) {
  if (accounts.isSessionToken(token)) {
    const db = getDb();
    if (!db) return { status: 503, body: { error: 'database_unavailable' } };
    const cfg = getAuthConfig();
    const { gate } = await getGate(cfg, getNightbotDb());
    const result = await accounts.verifySession(db, { cfg, gate }, token, { forceMemberCheck });
    if (result.refusal) return { status: result.status, body: result.refusal };
    return { user: accounts.robloxUserOf(result.account), account: result.account, session: result.session };
  }

  if (!getAuthConfig().legacyDeviceTokens) return { status: 401, body: LEGACY_RETIRED };
  const user = isDeviceToken(token) ? await verifyDeviceToken(token) : await verifyRobloxAccessToken(token);
  return user ? { user } : { status: 401, body: INVALID_TOKEN };
}

/**
 * Middleware: Optional authentication.
 * Resolves user if token provided, but does not block if missing.
 */
async function optionalAuth(req, res, next) {
  const token = extractSessionToken(req);
  if (token) {
    try {
      const resolved = await resolveToken(token);
      if (resolved.user) {
        req.robloxUser = resolved.user;
        req.account = resolved.account || null;
      }
    } catch (err) {
      logger.warn('[Auth] Optional token lookup failed:', { error: err.message });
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

  // 1. Check the token (account session; legacy kinds only behind the flag)
  if (token) {
    let resolved;
    try {
      resolved = await resolveToken(token);
    } catch (err) {
      logger.error('[Auth] Session lookup failed:', { error: err.message }, req.id);
      return res.status(500).json({ error: 'internal_error' });
    }
    if (!resolved.user) return res.status(resolved.status).json(resolved.body);
    user = resolved.user;
    req.account = resolved.account || null;
    req.session = resolved.session || null;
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
 * True when the account's Discord modifiers take police powers away:
 * Suspended From Police (a deny), or Fired / Retired From Police (a removed
 * police job, whatever job the character still has stored). Officers whose
 * grade predates the grade ladder keep their access. Every police route
 * checks it.
 */
async function policeSuspended(req) {
  if (!req.account) return false;
  const { permissionsOf } = require('./permissions');
  const { covers } = require('../services/permissions/engine');
  const perms = await permissionsOf(req);
  if (perms.owner) return false;
  const removed = req.account.discordSync?.removeJobs || [];
  return removed.some(isPoliceJob) || perms.deny.some((key) => covers(key, 'police.powers'));
}

/**
 * Middleware: Enforces that the authenticated citizen is a police officer.
 */
async function requirePolice(req, res, next) {
  const refuse = () =>
    res.status(403).json({
      error: 'police_required',
      message: 'Only registered Law Enforcement Officers may access MDT data.',
    });
  if (!req.citizen || !isPoliceJob(req.citizen.job)) return refuse();
  // With an account, its Discord modifiers apply too (Suspended From Police).
  try {
    if (await policeSuspended(req)) return refuse();
  } catch (err) {
    logger.error('[Auth] Police permission check failed:', { error: err.message }, req.id);
    return res.status(500).json({ error: 'internal_error' });
  }
  next();
}

module.exports = {
  verifyRobloxAccessToken,
  verifyDeviceToken,
  isDeviceToken,
  resolveToken,
  SESSION_COOKIE,
  DEVICE_COOKIE,
  hashToken,
  DEVICE_TOKEN_PREFIX,
  AUTH_DEVICE_COLLECTION,
  isPoliceJob,
  DEFAULT_POLICE_JOB_IDS,
  extractBearerToken,
  extractSessionToken,
  optionalAuth,
  requireAuth,
  policeSuspended,
  requireCitizen,
  requirePolice,
};
