// ============================================================
// Night Town API - Roblox and Discord OAuth 2.0 (authorization code + PKCE)
// The backend holds both client secrets. Provider access tokens are used for
// the few calls below and then dropped: nothing here stores them.
// ============================================================

const crypto = require('node:crypto');

const ROBLOX = {
  authorize: 'https://apis.roblox.com/oauth/v1/authorize',
  token: 'https://apis.roblox.com/oauth/v1/token',
  userinfo: 'https://apis.roblox.com/oauth/v1/userinfo',
  scope: 'openid profile',
};

const DISCORD_API = 'https://discord.com/api/v10';
const DISCORD = {
  issuer: 'https://discord.com',
  authorize: 'https://discord.com/oauth2/authorize',
  token: 'https://discord.com/api/oauth2/token',
  user: `${DISCORD_API}/users/@me`,
  scope: 'identify guilds.members.read',
};

const REQUEST_TIMEOUT_MS = 8000;
const SNOWFLAKE = /^\d{5,25}$/;
const ROBLOX_ID = /^\d{1,25}$/;

/** `unavailable`: the provider could not be reached or answered oddly; `refused`: it said no. */
class ProviderError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function pkcePair() {
  const verifier = randomToken(48);
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function authorizeUrl(provider, cfg, { state, challenge }) {
  const isRoblox = provider === 'roblox';
  const settings = isRoblox ? cfg.roblox : cfg.discord;
  const url = new URL(isRoblox ? ROBLOX.authorize : DISCORD.authorize);
  url.search = new URLSearchParams({
    client_id: settings.clientId,
    redirect_uri: settings.redirectUri,
    response_type: 'code',
    scope: isRoblox ? ROBLOX.scope : DISCORD.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
  return url.toString();
}

async function requestJson(url, init, what) {
  let res;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (err) {
    throw new ProviderError('unavailable', `${what}: ${err.message}`);
  }
  const body = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, body };
}

async function exchangeCode(url, params, what) {
  const { ok, status, body } = await requestJson(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(params),
    },
    what
  );
  if (ok && body?.access_token) return body.access_token;
  // 4xx: the code was bad, reused or expired. Anything else is the provider's fault.
  throw new ProviderError(status >= 400 && status < 500 ? 'refused' : 'unavailable', `${what} failed (${status})`);
}

function bearer(token) {
  return { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } };
}

/** Exchanges a Roblox code and returns the player; identity is `sub` only. */
async function robloxIdentity(cfg, { code, verifier }) {
  const accessToken = await exchangeCode(
    ROBLOX.token,
    {
      client_id: cfg.roblox.clientId,
      client_secret: cfg.roblox.clientSecret,
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
    },
    'Roblox token exchange'
  );
  const { ok, status, body } = await requestJson(ROBLOX.userinfo, bearer(accessToken), 'Roblox userinfo');
  const id = String(body?.sub ?? '');
  if (!ok || !ROBLOX_ID.test(id)) throw new ProviderError('unavailable', `Roblox userinfo failed (${status})`);

  const username = String(body.preferred_username || body.nickname || id).slice(0, 40);
  return {
    id,
    username,
    displayName: String(body.name || body.nickname || username).slice(0, 40),
    picture: typeof body.picture === 'string' && body.picture.startsWith('https://') ? body.picture : null,
  };
}

function discordProfile(user) {
  const id = String(user?.id ?? '');
  if (!SNOWFLAKE.test(id)) return null;
  return {
    id,
    username: String(user.username || '').slice(0, 40),
    globalName: user.global_name ? String(user.global_name).slice(0, 40) : null,
    avatar: typeof user.avatar === 'string' && /^(a_)?[0-9a-f]{32}$/.test(user.avatar) ? user.avatar : null,
  };
}

/** `member` is the guild member object, or null when Discord says "not a member" (404). */
async function guildMember(url, init, what) {
  const { ok, status, body } = await requestJson(url, init, what);
  if (status === 404) return null;
  if (!ok || !body || !Array.isArray(body.roles)) throw new ProviderError('unavailable', `${what} failed (${status})`);
  return { roles: body.roles.map(String), joinedAt: body.joined_at ? new Date(body.joined_at) : null };
}

/**
 * Exchanges a Discord code; returns the user and their Night Town server
 * membership, read by the bot when there is one, else with the user's token.
 */
async function discordIdentity(cfg, gate, { code, verifier }) {
  const accessToken = await exchangeCode(
    DISCORD.token,
    {
      client_id: cfg.discord.clientId,
      client_secret: cfg.discord.clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: cfg.discord.redirectUri,
      code_verifier: verifier,
    },
    'Discord token exchange'
  );
  const { ok, status, body } = await requestJson(DISCORD.user, bearer(accessToken), 'Discord user');
  const identity = ok ? discordProfile(body) : null;
  if (!identity) throw new ProviderError('unavailable', `Discord user failed (${status})`);

  const member = cfg.discord.botToken
    ? await memberByBot(cfg.discord.botToken, gate.guildId, identity.id)
    : await guildMember(
        `${DISCORD_API}/users/@me/guilds/${encodeURIComponent(gate.guildId)}/member`,
        bearer(accessToken),
        'Discord guild member'
      );
  return { identity, member };
}

function botHeaders(botToken) {
  return { headers: { Authorization: `Bot ${botToken}`, Accept: 'application/json' } };
}

/** Reads a member with the bot token, without the player present. */
function memberByBot(botToken, guildId, discordId) {
  return guildMember(
    `${DISCORD_API}/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(discordId)}`,
    botHeaders(botToken),
    'Discord bot member check'
  );
}

/** Puts a role on a member or takes it off. The bot needs Manage Roles above it. */
async function setMemberRole(botToken, guildId, discordId, roleId, on) {
  const path = [guildId, 'members', discordId, 'roles', roleId].map(encodeURIComponent).join('/');
  const { ok, status } = await requestJson(
    `${DISCORD_API}/guilds/${path}`,
    { method: on ? 'PUT' : 'DELETE', ...botHeaders(botToken) },
    'Discord role change'
  );
  if (!ok) throw Object.assign(new ProviderError('unavailable', `Discord role change failed (${status})`), { status });
}

/** The server's roles as [{ id, name }]. */
async function guildRoles(botToken, guildId) {
  const { ok, status, body } = await requestJson(
    `${DISCORD_API}/guilds/${encodeURIComponent(guildId)}/roles`,
    botHeaders(botToken),
    'Discord guild roles'
  );
  if (!ok || !Array.isArray(body)) throw new ProviderError('unavailable', `Discord guild roles failed (${status})`);
  return body.map((role) => ({ id: String(role.id), name: String(role.name) }));
}

/**
 * The Night Town server gate. Returns null when the member may play, or the
 * refusal code: not a member, holds a blocked role, or lacks the whitelist role.
 */
function memberRefusal(member, gate) {
  if (!member) return 'not_member';
  const roles = new Set(member.roles);
  if (gate.blockedRoleIds.some((id) => roles.has(id))) return 'blocked_role';
  if (!roles.has(gate.whitelistRoleId)) return 'not_whitelisted';
  return null;
}

module.exports = {
  ROBLOX,
  DISCORD,
  ProviderError,
  randomToken,
  pkcePair,
  authorizeUrl,
  robloxIdentity,
  discordIdentity,
  memberByBot,
  guildRoles,
  setMemberRole,
  memberRefusal,
};
