// ============================================================
// Night Town API - The Discord server gate (which server, which roles)
// Resolved once at startup and kept: the guild id (env, else NightBot's only
// guild_configs entry) and the whitelist and blocked roles, given as names or
// ids. Sign-in answers 503 until it resolves; a failed attempt is retried at
// most once a minute.
// ============================================================

const logger = require('../logger');
const { guildRoles, ProviderError } = require('./oauthProviders');
const { singleGuildId } = require('./nightbotLink');

const SNOWFLAKE = /^\d{5,25}$/;
const RETRY_MS = 60 * 1000;

let resolved = null;
let lastError = 'not_resolved';
let attemptedAt = 0;

class GateError extends Error {}

function matchRole(roles, ref) {
  if (!roles) {
    if (!SNOWFLAKE.test(ref)) throw new GateError(`role "${ref}" is a name; DISCORD_BOT_TOKEN is needed to resolve it`);
    return { id: ref, name: null };
  }
  const byId = roles.find((role) => role.id === ref);
  if (byId) return byId;
  const byName = roles.filter((role) => role.name.toLowerCase() === ref.toLowerCase());
  if (byName.length === 1) return byName[0];
  throw new GateError(byName.length ? `role "${ref}" matches ${byName.length} roles; use its id` : `role "${ref}" was not found in the server`);
}

/** Works out the gate from settings; throws GateError with a readable reason. */
async function resolveGate(cfg, nightbotDb) {
  const guildId = cfg.discord.guildId || (nightbotDb ? await singleGuildId(nightbotDb) : null);
  if (!guildId) throw new GateError('DISCORD_GUILD_ID is not set and NightBot does not hold exactly one server');

  let roles = null;
  if (cfg.discord.botToken) {
    try {
      roles = await guildRoles(cfg.discord.botToken, guildId);
    } catch (err) {
      if (err instanceof ProviderError) throw new GateError(`could not read the server roles: ${err.message}`);
      throw err;
    }
  }
  const whitelist = matchRole(roles, cfg.discord.whitelistRole);
  const blocked = cfg.discord.blockedRoles.map((ref) => matchRole(roles, ref));
  return {
    guildId,
    whitelistRoleId: whitelist.id,
    blockedRoleIds: blocked.map((role) => role.id),
    roleNames: Object.fromEntries([whitelist, ...blocked].map((role) => [role.id, role.name])),
  };
}

/**
 * The resolved gate, or { error } with the reason. Resolves on first use and
 * retries a failure at most once a minute.
 */
async function getGate(cfg, nightbotDb) {
  if (resolved) return { gate: resolved };
  if (!cfg.configured) return { error: `missing settings: ${cfg.missing.join(', ')}` };
  if (Date.now() - attemptedAt < RETRY_MS) return { error: lastError };

  attemptedAt = Date.now();
  try {
    resolved = await resolveGate(cfg, nightbotDb);
    logger.info('[Auth] Discord gate resolved:', {
      guildId: resolved.guildId,
      whitelist: { id: resolved.whitelistRoleId, name: resolved.roleNames[resolved.whitelistRoleId] },
      blocked: resolved.blockedRoleIds.map((id) => ({ id, name: resolved.roleNames[id] })),
      memberRecheck: Boolean(cfg.discord.botToken),
    });
    if (!cfg.discord.botToken) {
      logger.warn('[Auth] DISCORD_BOT_TOKEN is not set: the Discord whitelist is checked at sign-in only.');
    }
    return { gate: resolved };
  } catch (err) {
    if (!(err instanceof GateError)) throw err;
    lastError = err.message;
    logger.error('[Auth] Discord gate not resolved; sign-in is unavailable:', { reason: err.message });
    return { error: lastError };
  }
}

/** Tests only: forget the resolved gate. */
function resetGate() {
  resolved = null;
  lastError = 'not_resolved';
  attemptedAt = 0;
}

module.exports = { getGate, resolveGate, resetGate, GateError };
