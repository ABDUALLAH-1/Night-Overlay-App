// ============================================================
// Night Town API - CORS Configuration
// Allowlist-aware, supporting the local shell, localhost and custom domains
// ============================================================

const cors = require('cors');
const { config } = require('../config');

// Browsers may call this API only from the NightUi site itself and from the
// desktop app's local origins. CORS_ORIGIN can add more origins (comma list);
// "*" is ignored, so it can never open the API to every site.
const DEFAULT_ALLOWED_ORIGINS = [
  'https://nightui.awtadlabs.com',
  // Tauri v2 webview origins (Windows uses http(s)://tauri.localhost).
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
];

// The desktop shell serves the UI from http://127.0.0.1:<port>; Vite dev uses localhost.
const LOCAL_ORIGIN_REGEX = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

function extraOrigins() {
  return String(config.cors.origin || '')
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/\/+$/, ''))
    .filter((s) => s && s !== '*');
}

function isOriginAllowed(origin) {
  if (!origin) return true; // Server-to-server or non-browser request: CORS does not apply
  const normalized = String(origin).toLowerCase();
  if (DEFAULT_ALLOWED_ORIGINS.includes(normalized)) return true;
  if (LOCAL_ORIGIN_REGEX.test(normalized)) return true;
  return extraOrigins().includes(normalized);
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
module.exports.isOriginAllowed = isOriginAllowed;
module.exports.DEFAULT_ALLOWED_ORIGINS = DEFAULT_ALLOWED_ORIGINS;
