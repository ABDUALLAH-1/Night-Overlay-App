// ============================================================
// Night Town API - Accounts and sessions
// An account is one Discord user (the anchor) linked to exactly one Roblox
// user (the in-game person). Session tokens are random and stored hashed.
// ============================================================

const crypto = require('node:crypto');
const logger = require('../logger');
const { ProviderError, memberByBot, memberRefusal } = require('./oauthProviders');
const { syncDiscordRoles } = require('./permissions/sync');
const { isJailed } = require('./jail');

const SESSION_TOKEN_PREFIX = 'nightos_st_';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Sliding expiry is written at most this often, not on every request.
const SESSION_TOUCH_MS = 60 * 60 * 1000;
const MEMBER_CHECK_MS = 6 * 60 * 60 * 1000;
const MEMBER_RETRY_MS = 10 * 60 * 1000;

/** Every reason a sign-in or a session can be refused, in both languages. */
const REFUSALS = {
  not_member: {
    en: 'Your Discord account is not in the Night Town Discord server. Join it, then sign in again.',
    ar: 'حساب الديسكورد غير موجود في سيرفر Night Town. ادخل السيرفر ثم سجّل الدخول من جديد.',
  },
  blocked_role: {
    en: 'Your Discord account has a role that is not allowed to play (banned or not whitelisted).',
    ar: 'حسابك في الديسكورد عليه رتبة تمنعك من اللعب (باند أو غير مفعّل).',
  },
  not_whitelisted: {
    en: 'You are not whitelisted in the Night Town Discord server yet.',
    ar: 'لم يتم تفعيلك (وايت ليست) في سيرفر Night Town بعد.',
  },
  roblox_linked_elsewhere: {
    en: 'This Roblox account is already linked to a different Discord account. Ask staff to change the link.',
    ar: 'حساب روبلوكس هذا مربوط بحساب ديسكورد آخر. تواصل مع الإدارة لتغيير الربط.',
  },
  discord_linked_elsewhere: {
    en: 'This Discord account is already linked to a different Roblox account. Ask staff to change the link.',
    ar: 'حساب الديسكورد هذا مربوط بحساب روبلوكس آخر. تواصل مع الإدارة لتغيير الربط.',
  },
  nightbot_link_missing: {
    en: 'Verify your Roblox account in the Night Town Discord server first, then sign in again.',
    ar: 'وثّق حساب روبلوكس في سيرفر Night Town على الديسكورد أولاً، ثم سجّل الدخول من جديد.',
  },
  nightbot_link_mismatch: {
    en: 'Your Discord is verified in Night Town as {username}. Sign in with that Roblox account.',
    ar: 'حسابك في الديسكورد موثّق في Night Town باسم {username}. سجّل الدخول بحساب روبلوكس هذا.',
  },
  roblox_excluded: {
    en: 'This Roblox account is blacklisted in Night Town.',
    ar: 'حساب روبلوكس هذا في القائمة السوداء لـ Night Town.',
  },
  banned: {
    en: 'This account is banned from NightOS.',
    ar: 'هذا الحساب محظور من NightOS.',
  },
  session_invalid: {
    en: 'Your session has ended. Sign in again.',
    ar: 'انتهت الجلسة. سجّل الدخول من جديد.',
  },
};

function refusal(code, vars = {}) {
  const fill = (text) => text.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? '?'));
  return { error: code, message: fill(REFUSALS[code].en), messageAr: fill(REFUSALS[code].ar) };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function isSessionToken(token) {
  return typeof token === 'string' && token.startsWith(SESSION_TOKEN_PREFIX);
}

function isBanned(account, now = new Date()) {
  if (account.status !== 'banned') return false;
  const until = account.ban?.until;
  return !(until instanceof Date) || until > now;
}

async function audit(db, entry) {
  try {
    await db.collection('account_audit').insertOne({ ...entry, createdAt: new Date() });
  } catch (err) {
    // The audit trail must never block a sign-in or a sign-out.
    logger.warn('[Accounts] Audit write failed:', { type: entry.type, error: err.message });
  }
}

/**
 * Applies the link rules to a finished sign-in. Both ids are new: a new
 * account. Otherwise the stored pair must match both ids exactly.
 */
async function linkAccount(db, { discord, roblox }, retried = false) {
  const accounts = db.collection('accounts');
  const [byDiscord, byRoblox] = await Promise.all([
    accounts.findOne({ 'discord.id': discord.id }),
    accounts.findOne({ 'roblox.id': roblox.id }),
  ]);
  const ids = { discordId: discord.id, robloxId: roblox.id };
  const refuse = async (code, accountId = null) => {
    await audit(db, { type: 'sign_in_refused', reason: code, accountId, ...ids });
    return { refusal: refusal(code) };
  };

  const now = new Date();
  if (!byDiscord && !byRoblox) {
    const account = {
      accountId: `acc_${crypto.randomBytes(12).toString('hex')}`,
      discord,
      roblox,
      roles: ['player'],
      status: 'active',
      ban: null,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };
    try {
      await accounts.insertOne(account);
    } catch (err) {
      // Someone finished the same pair (or one half of it) a moment earlier.
      if (err.code === 11000 && !retried) return linkAccount(db, { discord, roblox }, true);
      throw err;
    }
    delete account._id;
    await audit(db, { type: 'account_created', accountId: account.accountId, ...ids });
    return { account };
  }

  if (byDiscord && byDiscord.roblox?.id !== roblox.id) return refuse('discord_linked_elsewhere', byDiscord.accountId);
  if (byRoblox && byRoblox.discord?.id !== discord.id) return refuse('roblox_linked_elsewhere', byRoblox.accountId);
  if (isBanned(byDiscord, now)) return refuse('banned', byDiscord.accountId);

  // Names and pictures change on the providers; the ids never do.
  const account = await accounts.findOneAndUpdate(
    { accountId: byDiscord.accountId },
    { $set: { discord, roblox, updatedAt: now, lastLoginAt: now } },
    { returnDocument: 'after' }
  );
  return { account };
}

/** Creates a session and returns its token. Only the hash is stored. */
async function createSession(db, account, { deviceLabel = null, memberCheckedAt = new Date() } = {}) {
  const token = `${SESSION_TOKEN_PREFIX}${crypto.randomBytes(32).toString('hex')}`;
  const now = new Date();
  const session = {
    sessionId: `ses_${crypto.randomBytes(12).toString('hex')}`,
    tokenHash: hashToken(token),
    accountId: account.accountId,
    deviceLabel,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    revokedAt: null,
    memberCheck: { checkedAt: memberCheckedAt, result: 'ok', nextCheckAt: new Date(memberCheckedAt.getTime() + MEMBER_CHECK_MS) },
  };
  await db.collection('sessions').insertOne(session);
  await audit(db, {
    type: 'sign_in',
    accountId: account.accountId,
    sessionId: session.sessionId,
    discordId: account.discord.id,
    robloxId: account.roblox.id,
  });
  return { token, session };
}

async function revokeSession(db, session, reason) {
  await db.collection('sessions').updateOne(
    { sessionId: session.sessionId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokeReason: reason } }
  );
  await audit(db, { type: 'session_revoked', accountId: session.accountId, sessionId: session.sessionId, reason });
}

async function revokeAllSessions(db, accountId, reason) {
  const now = new Date();
  const live = await db.collection('sessions').find({ accountId, revokedAt: null, expiresAt: { $gt: now } }).toArray();
  for (const session of live) {
    await db.collection('sessions').updateOne(
      { sessionId: session.sessionId, revokedAt: null },
      { $set: { revokedAt: now, revokeReason: reason } }
    );
  }
  await audit(db, { type: 'sessions_revoked_all', accountId, reason, count: live.length });
  return live.length;
}

/**
 * Re-checks the Night Town server gate with the bot, when one is configured.
 * Claims the check first so parallel requests do not all call Discord.
 * Returns a refusal code, or null when the member may stay.
 */
async function recheckMember(db, { cfg, gate }, account, session, force) {
  if (!cfg.discord.botToken || !gate) return null;
  const now = new Date();
  const due = session.memberCheck?.nextCheckAt;
  if (!force && due instanceof Date && due > now) return null;

  if (!force) {
    const claimed = await db.collection('sessions').findOneAndUpdate(
      { sessionId: session.sessionId, 'memberCheck.nextCheckAt': due ?? { $exists: false } },
      { $set: { 'memberCheck.nextCheckAt': new Date(now.getTime() + MEMBER_RETRY_MS) } }
    );
    if (!claimed) return null;
  }

  let code;
  let member;
  try {
    member = await memberByBot(cfg.discord.botToken, gate.guildId, account.discord.id);
    code = memberRefusal(member, gate);
  } catch (err) {
    if (!(err instanceof ProviderError)) throw err;
    // Discord being down is not the player's fault: keep the session, retry soon.
    logger.warn('[Accounts] Member re-check failed; retrying later:', { error: err.message });
    await db.collection('sessions').updateOne(
      { sessionId: session.sessionId },
      { $set: { memberCheck: { checkedAt: now, result: 'error', nextCheckAt: new Date(now.getTime() + MEMBER_RETRY_MS) } } }
    );
    return null;
  }

  await db.collection('sessions').updateOne(
    { sessionId: session.sessionId },
    {
      $set: {
        memberCheck: { checkedAt: now, result: code || 'ok', nextCheckAt: new Date(now.getTime() + MEMBER_CHECK_MS) },
      },
    }
  );
  // Ranks, units and modifiers follow the Discord roles at every check.
  if (!code && member) await syncDiscordRoles(db, { cfg, gate }, account, member.roles);
  return code;
}

/**
 * Resolves a session token to its account. `forceMemberCheck` re-reads the
 * Discord membership now (app launch); otherwise at most every 6 hours.
 * `ctx` is { cfg, gate }; without a gate (not resolved yet) no re-check runs.
 * Returns { account, session } or { refusal, status }.
 */
async function verifySession(db, ctx, token, { forceMemberCheck = false } = {}) {
  const invalid = { refusal: refusal('session_invalid'), status: 401 };
  if (!isSessionToken(token)) return invalid;

  const session = await db.collection('sessions').findOne({ tokenHash: hashToken(token), revokedAt: null });
  const now = new Date();
  if (!session || !(session.expiresAt instanceof Date) || session.expiresAt <= now) return invalid;

  const account = await db.collection('accounts').findOne({ accountId: session.accountId });
  if (!account) return invalid;
  if (isBanned(account, now)) return { refusal: refusal('banned'), status: 403 };

  const memberCode = await recheckMember(db, ctx, account, session, forceMemberCheck);
  if (memberCode) {
    await revokeSession(db, session, `member_check:${memberCode}`);
    return { refusal: refusal(memberCode), status: 403 };
  }

  if (now - session.lastSeenAt >= SESSION_TOUCH_MS) {
    await db.collection('sessions').updateOne(
      { sessionId: session.sessionId, revokedAt: null },
      { $set: { lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) } }
    );
  }
  // Read on every request, so access returns by itself at release.
  account.jailed = await isJailed(db, account.roblox.id, now);
  return { account, session };
}

/** What the app may show about an account. Names and picture are the Roblox player's. */
function publicAccount(account) {
  return {
    accountId: account.accountId,
    robloxId: account.roblox.id,
    username: account.roblox.username,
    displayName: account.roblox.displayName,
    picture: account.roblox.picture ?? null,
    discord: { id: account.discord.id, username: account.discord.username, globalName: account.discord.globalName ?? null },
    roles: account.roles,
    createdAt: account.createdAt,
  };
}

/** The user shape existing routes read from req.robloxUser. */
function robloxUserOf(account) {
  return {
    id: String(account.roblox.id),
    username: account.roblox.username,
    displayName: account.roblox.displayName,
    accountId: account.accountId,
  };
}

module.exports = {
  SESSION_TOKEN_PREFIX,
  SESSION_TTL_MS,
  MEMBER_CHECK_MS,
  REFUSALS,
  refusal,
  hashToken,
  isSessionToken,
  isBanned,
  audit,
  linkAccount,
  createSession,
  revokeSession,
  revokeAllSessions,
  verifySession,
  publicAccount,
  robloxUserOf,
};
