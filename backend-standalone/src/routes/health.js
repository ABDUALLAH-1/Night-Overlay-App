// ============================================================
// Night Town API - Health & Status Endpoints
// ============================================================

const express = require('express');
const { isDbConnected } = require('../db');
const { isLiveKitAvailable } = require('../services/livekitService');
const { isErlcConfigured, getErlcStatus } = require('../services/erlcService');
const { cacheService } = require('../services/cacheService');
const { erlcEventWorker } = require('../services/erlcEventWorker');
const { erlcShiftEngine } = require('../services/erlcShiftEngine');
const { erlcLogIngestor } = require('../services/erlcLogIngestor');
const { config, getSanitizedConfig } = require('../config');

const router = express.Router();

/**
 * Basic health check (used by Cloudflare / load balancers)
 */
router.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'night-town-api',
    version: '2.0.0',
    uptime: Math.round(process.uptime()),
    time: new Date().toISOString(),
  });
});

/**
 * Deep readiness check (verifies database connectivity)
 */
router.get('/ready', (req, res) => {
  const dbOk = isDbConnected();
  const voiceOk = isLiveKitAvailable();
  const erlcOk = isErlcConfigured();

  const isReady = dbOk; // DB is critical for readiness

  const status = isReady ? 200 : 503;
  res.status(status).json({
    ready: isReady,
    services: {
      database: dbOk ? 'healthy' : 'disconnected',
      cache: cacheService.getMode(),
      voice: voiceOk ? 'available' : 'unavailable',
      erlc: erlcOk ? 'configured' : 'disabled',
    },
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

/**
 * Public diagnostic overview
 */
router.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    version: '2.0.0',
    services: {
      database: isDbConnected(),
      cache: {
        mode: cacheService.getMode(),
        isRedis: cacheService.isRedis(),
      },
      voice: isLiveKitAvailable(),
      erlc: {
        ...getErlcStatus(),
        presenceWorker: erlcEventWorker.getStats(),
        logIngestor: erlcLogIngestor.getStats(),
        activeShiftsCount: erlcShiftEngine.getActiveShifts().length,
      },
    },
    config: getSanitizedConfig(),
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;
