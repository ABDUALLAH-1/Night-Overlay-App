// ============================================================
// Night Town API - Structured Logging
// JSON or readable formatted output with level, timestamp, reqId
// ============================================================

const SENSITIVE_KEYS = new Set([
  'authorization',
  'token',
  'accesstoken',
  'refreshtoken',
  'secret',
  'key',
  'password',
  'pass',
  'salt',
  'digest',
  'erlc_server_key',
  'livekit_api_secret',
]);

function sanitize(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('Bearer ') && value.length > 15) {
      return `Bearer ${value.slice(7, 11)}...***`;
    }
    return value;
  }
  if (typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    return value.map(sanitize);
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = sanitize(v);
    }
  }
  return out;
}

function formatPrefix(level, reqId) {
  const ts = new Date().toISOString();
  const idPart = reqId ? ` [${reqId}]` : '';
  return `[${ts}] [${level}]${idPart}`;
}

const logger = {
  info(msg, meta, reqId) {
    const metaPart = meta ? ` ${JSON.stringify(sanitize(meta))}` : '';
    console.log(`${formatPrefix('INFO', reqId)} ${msg}${metaPart}`);
  },

  warn(msg, meta, reqId) {
    const metaPart = meta ? ` ${JSON.stringify(sanitize(meta))}` : '';
    console.warn(`${formatPrefix('WARN', reqId)} ${msg}${metaPart}`);
  },

  error(msg, meta, reqId) {
    const metaPart = meta ? ` ${JSON.stringify(sanitize(meta))}` : '';
    console.error(`${formatPrefix('ERROR', reqId)} ${msg}${metaPart}`);
  },

  debug(msg, meta, reqId) {
    if (process.env.DEBUG || process.env.NODE_ENV === 'development') {
      const metaPart = meta ? ` ${JSON.stringify(sanitize(meta))}` : '';
      console.log(`${formatPrefix('DEBUG', reqId)} ${msg}${metaPart}`);
    }
  },
};

module.exports = logger;
