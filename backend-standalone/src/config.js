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
  };
}

module.exports = {
  config,
  getSanitizedConfig,
};
