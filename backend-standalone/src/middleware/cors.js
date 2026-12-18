// ============================================================
// Night Town API - CORS Configuration
// Allowlist-aware, supporting the local shell, localhost and custom domains
// ============================================================

const cors = require('cors');
const { config } = require('../config');

const DEFAULT_ALLOWED_ORIGINS = [
  'https://nightui.awtadlabs.com',
  'https://nightrp.awtadlabs.com',
];

const LOCAL_ORIGIN_REGEX = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function isOriginAllowed(origin) {
  if (!origin) return true; // Server-to-server or non-browser request
  if (config.cors.origin === '*') return true;
  if (config.cors.origin && config.cors.origin !== '*') {
    const list = config.cors.origin.split(',').map((s) => s.trim().toLowerCase());
    if (list.includes(origin.toLowerCase())) return true;
  }
  if (DEFAULT_ALLOWED_ORIGINS.includes(origin)) return true;
  if (LOCAL_ORIGIN_REGEX.test(origin)) return true;
  return false;
}

const corsMiddleware = cors({
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      callback(null, false);
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-NightOS-Citizen',
    'X-Request-Id',
    'Accept',
  ],
  maxAge: 86400,
});

module.exports = corsMiddleware;
