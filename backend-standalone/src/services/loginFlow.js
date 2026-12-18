// ============================================================
// Night Town API - Sign-in requests (Discord + Roblox, both required)
// The app starts a request and polls it with a secret only it holds; the
// player finishes both provider steps in the browser. When both are done the
// link rules run once and the request completes; the poll then hands out one
// session token, exactly once.
// ============================================================

const crypto = require('node:crypto');
const logger = require('../logger');
const providers = require('./oauthProviders');
const accounts = require('./accounts');
const { syncDiscordRoles } = require('./permissions/sync');
const nightbot = require('./nightbotLink');

const LOGIN_TTL_MS = 10 * 60 * 1000;
const PROVIDERS = ['discord', 'roblox'];
const LOGIN_ID = /^[A-Za-z0-9_-]{20,64}$/;
const COLLECTION = 'login_requests';

/** Non-final problems shown on the page; the player can try the step again. */
const STEP_ERRORS = {
  provider_denied: {
    en: 'Sign-in was cancelled on the provider page. Try the step again.',
    ar: 'تم إلغاء تسجيل الدخول من صفحة المزوّد. أعد المحاولة.',
  },
  provider_unavailable: {
    en: 'The provider could not be reached. Try the step again in a moment.',
    ar: 'تعذّر الوصول إلى المزوّد. أعد المحاولة بعد لحظات.',
  },
  code_rejected: {
    en: 'The provider rejected the sign-in code. Try the step again.',
    ar: 'رفض المزوّد رمز الدخول. أعد المحاولة.',
  },
};

const fail = (status, error) => ({ status, error });

function hashSecret(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest('hex');
}

function isLive(request, now = new Date()) {
  return request && request.expiresAt instanceof Date && request.expiresAt > now;
}

function cleanLabel(label) {
  return typeof label === 'string' ? label.replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, 60) || null : null;
}

/** Starts a request. The poll secret is returned once and stored hashed. */
async function startLogin(db, cfg, { deviceLabel } = {}) {
  const loginId = providers.randomToken(24);
  const pollSecret = providers.randomToken(32);
  const now = new Date();
  await db.collection(COLLECTION).insertOne({
    loginId,
    pollSecretHash: hashSecret(pollSecret),
    deviceLabel: cleanLabel(deviceLabel),
    status: 'pending',
    discord: {},
    roblox: {},
    lastError: null,
    createdAt: now,
    expiresAt: new Date(now.getTime() + LOGIN_TTL_MS),
  });
  return { loginId, pollSecret, url: `${cfg.publicBaseUrl}/api/auth/login/${loginId}/page`, expiresAt: new Date(now.getTime() + LOGIN_TTL_MS) };
}

async function findPending(db, loginId) {
  if (typeof loginId !== 'string' || !LOGIN_ID.test(loginId)) return null;
  const request = await db.collection(COLLECTION).findOne({ loginId, status: 'pending' });
  return isLive(request) ? request : null;
}

/** For the page: the request, or null when it does not exist or has expired. */
async function loadForPage(db, loginId) {
  if (typeof loginId !== 'string' || !LOGIN_ID.test(loginId)) return null;
  const request = await db.collection(COLLECTION).findOne({ loginId });
  return isLive(request) ? request : null;
}

/** Stores fresh state + PKCE for one step and returns the provider's page. */
async function beginStep(db, cfg, provider, loginId) {
  if (!PROVIDERS.includes(provider)) return fail(404, 'unknown_provider');
  const request = await findPending(db, loginId);
  if (!request) return fail(410, 'login_invalid');

  const state = providers.randomToken(32);
  const { verifier, challenge } = providers.pkcePair();
  await db.collection(COLLECTION).updateOne(
    { loginId, status: 'pending' },
    { $set: { [`${provider}.state`]: state, [`${provider}.verifier`]: verifier, lastError: null } }
  );
  return { redirect: providers.authorizeUrl(provider, cfg, { state, challenge }) };
}

async function setLastError(db, loginId, code) {
  await db.collection(COLLECTION).updateOne({ loginId, status: 'pending' }, { $set: { lastError: code } });
}

async function finishWithRefusal(db, loginId, refusal) {
  await db.collection(COLLECTION).updateOne(
    { loginId, status: 'pending' },
    { $set: { status: 'error', error: refusal, finishedAt: new Date() } }
  );
}

/**
 * Handles a provider's redirect back. Returns { loginId } (send the player to
 * the page) or { status, error } when the state is unknown, used or expired.
 */
async function handleCallback(ctx, provider, query) {
  const { db, cfg, gate } = ctx;
  if (!PROVIDERS.includes(provider)) return fail(404, 'unknown_provider');
  const state = typeof query.state === 'string' ? query.state : '';
  if (!state || state.length > 100) return fail(400, 'login_invalid');
  // Discord names its issuer on the redirect (RFC 9207); a different one is a mix-up.
  if (provider === 'discord' && query.iss !== undefined && query.iss !== providers.DISCORD.issuer) {
    return fail(400, 'login_invalid');
  }

  // Taking the state off the request makes every state single-use.
  const request = await db.collection(COLLECTION).findOneAndUpdate(
    { [`${provider}.state`]: state, status: 'pending' },
    { $unset: { [`${provider}.state`]: '', [`${provider}.verifier`]: '' } }
  );
  if (!isLive(request)) return fail(400, 'login_invalid');
  const { loginId } = request;
  const verifier = request[provider].verifier;

  const code = typeof query.code === 'string' ? query.code : '';
  if (query.error !== undefined || !code || code.length > 2048) {
    await setLastError(db, loginId, 'provider_denied');
    return { loginId };
  }

  let identity;
  let memberRoles = null;
  try {
    if (provider === 'roblox') {
      identity = await providers.robloxIdentity(cfg, { code, verifier });
    } else {
      const result = await providers.discordIdentity(cfg, gate, { code, verifier });
      identity = result.identity;
      memberRoles = result.member ? result.member.roles : null;
      const refusalCode = providers.memberRefusal(result.member, gate);
      if (refusalCode) {
        await accounts.audit(db, { type: 'sign_in_refused', reason: refusalCode, accountId: null, discordId: identity.id });
        await finishWithRefusal(db, loginId, accounts.refusal(refusalCode));
        return { loginId };
      }
    }
  } catch (err) {
    if (!(err instanceof providers.ProviderError)) throw err;
    logger.warn(`[Login] ${provider} step failed:`, { error: err.message });
    await setLastError(db, loginId, err.code === 'refused' ? 'code_rejected' : 'provider_unavailable');
    return { loginId };
  }

  const updated = await db.collection(COLLECTION).findOneAndUpdate(
    { loginId, status: 'pending' },
    { $set: { [`${provider}.identity`]: identity, ...(memberRoles ? { 'discord.memberRoles': memberRoles } : {}), lastError: null } },
    { returnDocument: 'after' }
  );
  if (updated?.discord?.identity && updated?.roblox?.identity) await finishLogin(ctx, updated);
  return { loginId };
}

/** NightBot's verified link and blacklist. Returns a refusal or null. */
async function nightbotRefusal(ctx, discord, roblox) {
  const link = await nightbot.findLink(ctx.nightbotDb, discord.id);
  if (link && link.robloxId !== roblox.id) {
    return accounts.refusal('nightbot_link_mismatch', { username: link.robloxUsername || link.robloxId });
  }
  if (!link && !ctx.cfg.allowUnlinkedDiscord) return accounts.refusal('nightbot_link_missing');
  if (await nightbot.isExcluded(ctx.nightbotDb, ctx.gate.guildId, roblox.id)) return accounts.refusal('roblox_excluded');
  return null;
}

/** Both steps are done: apply the link rules once and close the request. */
async function finishLogin(ctx, request) {
  const { db } = ctx;
  const discord = request.discord.identity;
  const roblox = request.roblox.identity;

  const blocked = await nightbotRefusal(ctx, discord, roblox);
  if (blocked) {
    await accounts.audit(db, { type: 'sign_in_refused', reason: blocked.error, accountId: null, discordId: discord.id, robloxId: roblox.id });
    return finishWithRefusal(db, request.loginId, blocked);
  }

  const { account, refusal } = await accounts.linkAccount(db, { discord, roblox });
  if (refusal) return finishWithRefusal(db, request.loginId, refusal);
  if (Array.isArray(request.discord.memberRoles)) {
    await syncDiscordRoles(db, { cfg: ctx.cfg, gate: ctx.gate }, account, request.discord.memberRoles);
  }

  await db.collection(COLLECTION).updateOne(
    { loginId: request.loginId, status: 'pending' },
    { $set: { status: 'complete', accountId: account.accountId, finishedAt: new Date() } }
  );
}

/**
 * The app's poll. Needs the secret from startLogin. Answers pending, error,
 * or (once) the session token; later polls get login_collected.
 */
async function pollLogin(db, { loginId, pollSecret }) {
  if (typeof loginId !== 'string' || !LOGIN_ID.test(loginId)) return fail(400, 'invalid_request');
  if (typeof pollSecret !== 'string' || pollSecret.length < 20 || pollSecret.length > 100) return fail(400, 'invalid_request');

  const request = await db.collection(COLLECTION).findOne({ loginId, pollSecretHash: hashSecret(pollSecret) });
  if (!request) return fail(404, 'login_not_found');
  if (request.status === 'collected') return fail(410, 'login_collected');
  if (!isLive(request)) return fail(410, 'login_expired');

  if (request.status === 'pending') {
    return {
      body: {
        status: 'pending',
        steps: { discord: Boolean(request.discord?.identity), roblox: Boolean(request.roblox?.identity) },
        lastError: request.lastError || null,
      },
    };
  }
  if (request.status === 'error') return { body: { status: 'error', ...request.error } };

  const claimed = await db.collection(COLLECTION).findOneAndUpdate(
    { loginId, status: 'complete' },
    { $set: { status: 'collected', collectedAt: new Date() } }
  );
  if (!claimed) return fail(410, 'login_collected');

  const account = await db.collection('accounts').findOne({ accountId: claimed.accountId });
  if (!account) return fail(410, 'login_expired');
  if (accounts.isBanned(account)) return { body: { status: 'error', ...accounts.refusal('banned') } };

  const { token, session } = await accounts.createSession(db, account, { deviceLabel: claimed.deviceLabel });
  return {
    body: { status: 'complete', token, expiresAt: session.expiresAt, account: accounts.publicAccount(account) },
  };
}

module.exports = {
  LOGIN_TTL_MS,
  STEP_ERRORS,
  startLogin,
  loadForPage,
  beginStep,
  handleCallback,
  pollLogin,
};
