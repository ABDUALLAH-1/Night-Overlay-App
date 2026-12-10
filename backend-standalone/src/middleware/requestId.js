// ============================================================
// Night Town API - Request ID & Access Log Middleware
// ============================================================

const crypto = require('node:crypto');
const logger = require('../logger');

function requestIdMiddleware(req, res, next) {
  const incomingId = req.headers['x-request-id'];
  const reqId = typeof incomingId === 'string' && incomingId.length <= 64 ? incomingId : crypto.randomBytes(8).toString('hex');
  req.id = reqId;
  res.setHeader('X-Request-Id', reqId);

  const start = Date.now();

  res.on('finish', () => {
    const duration = Date.now() - start;
    const meta = {
      method: req.method,
      url: req.originalUrl || req.url,
      status: res.statusCode,
      durationMs: duration,
      ip: req.ip || req.socket.remoteAddress,
    };

    if (res.statusCode >= 500) {
      logger.error(`HTTP ${req.method} ${req.originalUrl || req.url} ${res.statusCode} (${duration}ms)`, meta, reqId);
    } else if (res.statusCode >= 400) {
      logger.warn(`HTTP ${req.method} ${req.originalUrl || req.url} ${res.statusCode} (${duration}ms)`, meta, reqId);
    } else {
      logger.info(`HTTP ${req.method} ${req.originalUrl || req.url} ${res.statusCode} (${duration}ms)`, meta, reqId);
    }
  });

  next();
}

module.exports = requestIdMiddleware;
