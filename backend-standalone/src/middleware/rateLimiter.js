// ============================================================
// Night Town API - In-Memory Sliding Window Rate Limiter
// Zero external dependency, auto-cleaning, IP-keyed
// ============================================================

const { config } = require('../config');

function createRateLimiter({ windowMs = 60000, maxRequests = 100, name = 'rate-limit' } = {}) {
  const hits = new Map(); // key -> { count, resetAt }

  // Periodic cleanup
  const interval = setInterval(() => {
    const now = Date.now();
    for (const [key, data] of hits.entries()) {
      if (now >= data.resetAt) {
        hits.delete(key);
      }
    }
  }, 30000);

  if (interval.unref) interval.unref();

  return function rateLimiterMiddleware(req, res, next) {
    // req.ip honours `trust proxy` (one hop: the Awtad proxy). Headers the
    // caller sends, like X-Forwarded-For, are never trusted on their own.
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();

    let record = hits.get(clientIp);
    if (!record || now >= record.resetAt) {
      record = { count: 1, resetAt: now + windowMs };
      hits.set(clientIp, record);
    } else {
      record.count += 1;
    }

    const remaining = Math.max(0, maxRequests - record.count);
    const resetSeconds = Math.ceil((record.resetAt - now) / 1000);

    res.setHeader('RateLimit-Limit', maxRequests);
    res.setHeader('RateLimit-Remaining', remaining);
    res.setHeader('RateLimit-Reset', resetSeconds);

    if (record.count > maxRequests) {
      res.setHeader('Retry-After', resetSeconds);
      return res.status(429).json({
        error: 'rate_limited',
        message: `Too many requests on ${name}. Please slow down.`,
        retryAfter: resetSeconds,
      });
    }

    next();
  };
}

const publicLimiter = createRateLimiter({
  windowMs: 60000,
  maxRequests: config.rateLimit.publicRpm,
  name: 'public',
});

const protectedLimiter = createRateLimiter({
  windowMs: 60000,
  maxRequests: config.rateLimit.protectedRpm,
  name: 'protected',
});

module.exports = {
  createRateLimiter,
  publicLimiter,
  protectedLimiter,
};
