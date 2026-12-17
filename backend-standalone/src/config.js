// ============================================================
// Night Town API - Environment Configuration & Validation
// Safe defaults, strict validation, zero secret leakage in logs
// ============================================================

require('dotenv').config();

const port = Number(process.env.PORT) || 20025;
const mongoUri = (process.env.MONGO_URI || process.env.MONGODB_URI || '').trim();
const mongoDbName = (process.env.MONGODB_DB || 'night_town_rp').trim();

const livekitUrl = (process.env.LIVEKIT_URL || '').trim();
const livekitApiKey = (process.env.LIVEKIT_API_KEY || '').trim();
const livekitApiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();

const erlcKey = (process.env.ERLC_SERVER_KEY || process.env.ERLC_API_KEY || '').trim();

const redisUrl = (process.env.REDIS_URL || '').trim();

const corsOrigin = (process.env.CORS_ORIGIN || '*').trim();
const nodeEnv = (process.env.NODE_ENV || 'production').trim();

const rateLimitPublicRpm = Math.max(10, Number(process.env.RATE_LIMIT_PUBLIC_RPM) || 120);
const rateLimitProtectedRpm = Math.max(10, Number(process.env.RATE_LIMIT_PROTECTED_RPM) || 300);

const voiceConfigured = Boolean(livekitUrl && livekitApiKey && livekitApiSecret);
const erlcConfigured = Boolean(erlcKey);
const dbConfigured = Boolean(mongoUri);
const redisConfigured = Boolean(redisUrl);

const config = {
  env: nodeEnv,
  port,
  mongo: {
    uri: mongoUri,
    dbName: mongoDbName,
    configured: dbConfigured,
  },
  livekit: {
    url: livekitUrl,
    apiKey: livekitApiKey,
    apiSecret: livekitApiSecret,
    configured: voiceConfigured,
  },
  erlc: {
    key: erlcKey,
    configured: erlcConfigured,
  },
  redis: {
    url: redisUrl,
    configured: redisConfigured,
  },
  cors: {
    origin: corsOrigin,
  },
  rateLimit: {
    publicRpm: rateLimitPublicRpm,
    protectedRpm: rateLimitProtectedRpm,
  },
};

const DEFAULT_PUBLIC_BASE_URL = 'https://nightui.awtadlabs.com';

/**
 * Sign-in settings. Read from the environment on every call so tests and a
 * restart with new values see the current ones. Secrets leave this process
 * only towards the Roblox and Discord token endpoints.
 */
function getAuthConfig() {
  const env = (name) => String(process.env[name] || '').trim();
  const publicBaseUrl = (env('PUBLIC_BASE_URL') || DEFAULT_PUBLIC_BASE_URL).replace(/\/+$/, '');
  const roblox = {
    clientId: env('ROBLOX_CLIENT_ID'),
    clientSecret: env('ROBLOX_CLIENT_SECRET'),
    redirectUri: env('ROBLOX_REDIRECT_URI') || `${publicBaseUrl}/api/auth/roblox/callback`,
  };
  const discord = {
    clientId: env('DISCORD_CLIENT_ID'),
    clientSecret: env('DISCORD_CLIENT_SECRET'),
    redirectUri: env('DISCORD_REDIRECT_URI') || `${publicBaseUrl}/api/auth/discord/callback`,
    guildId: env('DISCORD_GUILD_ID'),
    whitelistRoleId: env('DISCORD_WHITELIST_ROLE_ID'),
    blockedRoleIds: env('DISCORD_BLOCKED_ROLE_IDS').split(',').map((id) => id.trim()).filter(Boolean),
    botToken: env('DISCORD_BOT_TOKEN'),
  };
  const missing = Object.entries({
    ROBLOX_CLIENT_ID: roblox.clientId,
    ROBLOX_CLIENT_SECRET: roblox.clientSecret,
    DISCORD_CLIENT_ID: discord.clientId,
    DISCORD_CLIENT_SECRET: discord.clientSecret,
    DISCORD_GUILD_ID: discord.guildId,
    DISCORD_WHITELIST_ROLE_ID: discord.whitelistRoleId,
    DISCORD_BLOCKED_ROLE_IDS: discord.blockedRoleIds.length > 0,
  })
    .filter(([, value]) => !value)
    .map(([name]) => name);

  return {
    publicBaseUrl,
    roblox,
    discord,
    legacyDeviceTokens: env('LEGACY_DEVICE_TOKENS') === 'true',
    missing,
    configured: missing.length === 0,
  };
}

/**
 * Returns a sanitized copy of configuration safe for logging or public diagnostics.
 * Never prints secret values.
 */
function getSanitizedConfig() {
  return {
    env: config.env,
    port: config.port,
    mongo: {
      dbName: config.mongo.dbName,
      configured: config.mongo.configured,
    },
    livekit: {
      url: config.livekit.url ? `${config.livekit.url.slice(0, 12)}...` : '',
      configured: config.livekit.configured,
    },
    erlc: {
      configured: config.erlc.configured,
    },
    redis: {
      configured: config.redis.configured,
    },
    rateLimit: config.rateLimit,
    auth: sanitizedAuth(getAuthConfig()),
  };
}

function sanitizedAuth(auth) {
  return {
    configured: auth.configured,
    missing: auth.missing,
    memberRecheck: Boolean(auth.discord.botToken),
    legacyDeviceTokens: auth.legacyDeviceTokens,
  };
}

module.exports = {
  config,
  getSanitizedConfig,
  getAuthConfig,
};
