// ============================================================
// Night Town API - Sign-in routes (Discord + Roblox OAuth, both required)
// See docs/ACCOUNTS.md. The app: POST login/start, open the returned url in
// the browser, POST login/poll until it answers complete or error.
// ============================================================

const express = require('express');
const { getDb, getNightbotDb } = require('../db');
const { getAuthConfig } = require('../config');
const logger = require('../logger');
const { publicLimiter } = require('../middleware/rateLimiter');
const {
  hashToken,
  isDeviceToken,
  extractSessionToken,
  resolveToken,
  requireAuth,
  SESSION_COOKIE,
  DEVICE_COOKIE,
  AUTH_DEVICE_COLLECTION,
} = require('../middleware/auth');
const accounts = require('../services/accounts');
const { getGate } = require('../services/discordGate');
const loginFlow = require('../services/loginFlow');
const { CSP, renderLoginPage, renderInvalidPage } = require('../services/loginPage');
const { getPermissionConfig } = require('../services/permissions/store');
const { effectivePermissions } = require('../services/permissions/engine');
const { characterSlotsFor } = require('../services/permissions/slots');

const CITIZEN_ID = /^[A-Za-z0-9_-]{1,40}$/;

/**
 * What the app shows about the account's rank: the staff rank, the effective
 * permissions (for ?citizenId= when the account owns it), badges and licences.
 * Display only: every route checks permissions itself.
 */
function groupLabel(defs, kind, id, grade) {
  const def = (defs || []).find((d) => (d.jobId || d.gangId) === id);
  const row = def?.grades?.find((g) => g.grade === grade);
  return { kind, id, label: def?.label ?? id, labelAr: def?.labelAr ?? null, grade, gradeLabel: row?.label ?? null, gradeLabelAr: row?.labelAr ?? null };
}

async function accessOf(db, account, citizenId) {
  const config = await getPermissionConfig(db);
  let character = null;
  if (db && typeof citizenId === 'string' && CITIZEN_ID.test(citizenId)) {
    character = await db.collection('characters').findOne({ citizenId, robloxId: String(account.roblox.id) });
  }
  const perms = effectivePermissions(config, { account, character, ownerDiscordIds: getAuthConfig().ownerDiscordIds });
  const rank = config.staffRanks.find((r) => r.rankId === perms.rankId) || { rankId: 'player', label: 'Player', labelAr: 'لاعب', level: 0 };
  const synced = account.discordSync || {};
  return {
    staffRank: { rankId: rank.rankId, label: rank.label, labelAr: rank.labelAr ?? null, level: rank.level },
    permissions: perms.owner ? ['*'] : perms.allow,
    deny: perms.owner ? [] : perms.deny,
    badges: synced.badges || [],
    licences: synced.licences || [],
    records: synced.records || {},
    // Jobs and gangs Discord gives ({ jobId: grade }) and which character holds each
    // ('job:police' -> citizenId), for the job-character picker.
    discordJobs: synced.jobs || {},
    discordGangs: synced.gangs || {},
    roleCharacters: account.roleCharacters || {},
    characterSlots: characterSlotsFor(config, account, getAuthConfig().ownerDiscordIds),
    // The same jobs and gangs with display names, for the picker.
    discordGroups: [
      ...Object.entries(synced.jobs || {}).map(([id, grade]) => groupLabel(config.jobs, 'job', id, grade)),
      ...Object.entries(synced.gangs || {}).map(([id, grade]) => groupLabel(config.gangs, 'gang', id, grade)),
    ],
    citizenId: character ? character.citizenId : null,
  };
}

const router = express.Router();

const UNAVAILABLE = {
  error: 'sign_in_unavailable',
  message: 'Sign-in is not available right now. Try again later.',
  messageAr: 'تسجيل الدخول غير متاح حالياً. حاول لاحقاً.',
};

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    // The desktop shell proxies the backend over loopback HTTP; the Rust
    // proxy rewrites this attribute before the webview sees it.
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: accounts.SESSION_TTL_MS,
  });
}

function clearSessionCookies(res) {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.clearCookie(DEVICE_COOKIE, { path: '/' });
}

/** Everything a sign-in step needs, or null (logged) when sign-in is unavailable. */
async function signInContext() {
  const db = getDb();
  const nightbotDb = getNightbotDb();
  if (!db || !nightbotDb) return null;
  const cfg = getAuthConfig();
  const { gate, error } = await getGate(cfg, nightbotDb);
  if (!gate) {
    logger.warn('[AuthRoute] Sign-in unavailable:', { reason: error });
    return null;
  }
  return { db, nightbotDb, cfg, gate };
}

function sendPage(res, status, html) {
  res.status(status);
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Cache-Control', 'no-store');
  res.type('html').send(html);
}

const pageUrl = (loginId) => `/api/auth/login/${encodeURIComponent(loginId)}/page`;

/**
 * POST /api/auth/login/start  { deviceLabel? }
 * -> { loginId, pollSecret, url, expiresAt }
 */
router.post('/api/auth/login/start', publicLimiter, async (req, res) => {
  try {
    const ctx = await signInContext();
    if (!ctx) return res.status(503).json(UNAVAILABLE);
    res.json(await loginFlow.startLogin(ctx.db, ctx.cfg, { deviceLabel: req.body?.deviceLabel }));
  } catch (err) {
    logger.error('[AuthRoute] login start failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/** GET /api/auth/login/:loginId/page  (opened in the player's browser) */
router.get('/api/auth/login/:loginId/page', publicLimiter, async (req, res) => {
  try {
    const db = getDb();
    const request = db ? await loginFlow.loadForPage(db, req.params.loginId) : null;
    if (!request) return sendPage(res, 410, renderInvalidPage());
    sendPage(res, 200, renderLoginPage(request));
  } catch (err) {
    logger.error('[AuthRoute] login page failed:', { error: err.message }, req.id);
    sendPage(res, 500, renderInvalidPage());
  }
});

/** GET /api/auth/:provider/start?login=<loginId>  -> 302 to Discord or Roblox */
router.get('/api/auth/:provider(discord|roblox)/start', publicLimiter, async (req, res) => {
  try {
    const ctx = await signInContext();
    if (!ctx) return sendPage(res, 503, renderInvalidPage());
    const result = await loginFlow.beginStep(ctx.db, ctx.cfg, req.params.provider, req.query.login);
    if (!result.redirect) return sendPage(res, result.status, renderInvalidPage());
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, result.redirect);
  } catch (err) {
    logger.error('[AuthRoute] step start failed:', { error: err.message }, req.id);
    sendPage(res, 500, renderInvalidPage());
  }
});

/** GET /api/auth/:provider/callback?code&state  -> 302 back to the page */
router.get('/api/auth/:provider(discord|roblox)/callback', publicLimiter, async (req, res) => {
  try {
    const ctx = await signInContext();
    if (!ctx) return sendPage(res, 503, renderInvalidPage());
    const result = await loginFlow.handleCallback(ctx, req.params.provider, req.query);
    if (!result.loginId) return sendPage(res, result.status, renderInvalidPage());
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, pageUrl(result.loginId));
  } catch (err) {
    logger.error('[AuthRoute] callback failed:', { error: err.message }, req.id);
    sendPage(res, 500, renderInvalidPage());
  }
});

/**
 * POST /api/auth/login/poll  { loginId, pollSecret }
 * -> { status: 'pending', steps } | { status: 'error', error, message, messageAr }
 *  | { status: 'complete', token, expiresAt, account }  (once)
 */
router.post('/api/auth/login/poll', publicLimiter, async (req, res) => {
  try {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'database_unavailable' });
    const result = await loginFlow.pollLogin(db, { loginId: req.body?.loginId, pollSecret: req.body?.pollSecret });
    if (!result.body) return res.status(result.status).json({ error: result.error });
    if (result.body.token) setSessionCookie(res, result.body.token);
    res.setHeader('Cache-Control', 'no-store');
    res.json(result.body);
  } catch (err) {
    logger.error('[AuthRoute] login poll failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * GET /api/auth/me  (app launch) -> { account, session }
 * Re-checks the Discord whitelist now when the bot is configured, and renews
 * the session cookie: same-origin iframes authenticate with it, not the
 * Bearer header the app sends.
 */
router.get('/api/auth/me', publicLimiter, async (req, res) => {
  const token = extractSessionToken(req);
  if (!accounts.isSessionToken(token)) return res.status(401).json(accounts.refusal('session_invalid'));
  try {
    const resolved = await resolveToken(token, { forceMemberCheck: true });
    if (!resolved.account) {
      if (resolved.status === 401 || resolved.status === 403) clearSessionCookies(res);
      return res.status(resolved.status).json(resolved.body);
    }
    setSessionCookie(res, token);
    const access = await accessOf(getDb(), resolved.account, req.query?.citizenId);
    res.json({
      account: { ...accounts.publicAccount(resolved.account), ...access },
      session: {
        sessionId: resolved.session.sessionId,
        deviceLabel: resolved.session.deviceLabel,
        expiresAt: resolved.session.expiresAt,
      },
    });
  } catch (err) {
    logger.error('[AuthRoute] me failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/** POST /api/auth/sessions/revoke-all  -> signs the account out everywhere */
router.post('/api/auth/sessions/revoke-all', requireAuth, async (req, res) => {
  if (!req.account) return res.status(401).json(accounts.refusal('session_invalid'));
  try {
    const revoked = await accounts.revokeAllSessions(getDb(), req.account.accountId, 'user_revoke_all');
    clearSessionCookies(res);
    res.json({ success: true, revoked });
  } catch (err) {
    logger.error('[AuthRoute] revoke-all failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * POST /api/auth/logout
 * Ends the caller's own session, found by its token only.
 */
router.post('/api/auth/logout', async (req, res) => {
  const token = extractSessionToken(req);
  const db = getDb();

  if (db && token) {
    try {
      if (accounts.isSessionToken(token)) {
        const session = await db.collection('sessions').findOne({ tokenHash: accounts.hashToken(token), revokedAt: null });
        if (session) await accounts.revokeSession(db, session, 'logout');
      } else if (isDeviceToken(token)) {
        await db.collection(AUTH_DEVICE_COLLECTION).deleteMany({ tokenHash: hashToken(token) });
      }
    } catch (err) {
      logger.warn('[AuthRoute] logout failed:', { error: err.message });
    }
  }

  clearSessionCookies(res);
  res.json({ success: true });
});

// The old sign-in handed out tokens for a username or a hardware id without
// proof of who the player is. They answer 410 so old builds can say "update".
const GONE = {
  error: 'gone',
  message: 'This sign-in was replaced. Update NightOS and sign in with Discord and Roblox.',
  messageAr: 'تم استبدال طريقة الدخول هذه. حدّث NightOS وسجّل الدخول بالديسكورد وروبلوكس.',
};
router.get('/api/auth/check-device', (req, res) => res.status(410).json({ verified: false, ...GONE }));
router.post('/api/auth/roblox-verify', (req, res) => res.status(410).json({ success: false, ...GONE }));

/**
 * GET /api/auth/roblox-skin
 */
router.get('/api/auth/roblox-skin', publicLimiter, (req, res) => {
  const robloxId = String(req.query.robloxId || '1').trim();
  res.json({
    robloxId,
    avatarUrl: `https://www.roblox.com/headshot-thumbnail/image?userId=${encodeURIComponent(robloxId)}&width=420&height=420&format=png`,
  });
});

module.exports = router;
