// ============================================================
// Night Town API - Unified Production Backend
// LiveKit Voice + Tactical Radio + ER:LC Live + Characters + MDT + Auto-Workers
// ============================================================

require('dotenv').config();

const express = require('express');
const { config, getSanitizedConfig, getAuthConfig } = require('./src/config');
const logger = require('./src/logger');
const { connectDb, closeDb, getDb, getNightbotDb } = require('./src/db');
const { getGate } = require('./src/services/discordGate');
const { startDailyBackup } = require('./src/services/dbBackup');
const { startJailSweep } = require('./src/services/jail');
const { startWarrantSweep } = require('./src/services/courtStore');
const { runRequestedMigrations } = require('./scripts/migrations/onBoot');

// Background Workers & Engines
const { erlcEventWorker } = require('./src/services/erlcEventWorker');
const { erlcShiftEngine } = require('./src/services/erlcShiftEngine');
const { erlcLogIngestor } = require('./src/services/erlcLogIngestor');

// Middleware
const requestIdMiddleware = require('./src/middleware/requestId');
const securityHeadersMiddleware = require('./src/middleware/security');
const corsMiddleware = require('./src/middleware/cors');

// Routes
const healthRoutes = require('./src/routes/health');
const vehicleImageRoutes = require('./src/routes/vehicleImages');
const erlcRoutes = require('./src/routes/erlc');
const voiceRoutes = require('./src/routes/voice');
const radioRoutes = require('./src/routes/radio');
const characterRoutes = require('./src/routes/characters');
const mdtRoutes = require('./src/routes/mdt');
const authRoutes = require('./src/routes/auth');
const policeRoutes = require('./src/routes/police');
const avatarRoutes = require('./src/routes/avatar');
const mapRoutes = require('./src/routes/map');
const phoneRoutes = require('./src/routes/phone');
const itemRoutes = require('./src/routes/items');
const adminRoutes = require('./src/routes/admin');
const emsRoutes = require('./src/routes/ems');
const dotRoutes = require('./src/routes/dot');
const courtRoutes = require('./src/routes/court');

const app = express();

// Trust reverse proxy (Cloudflare / Awtad load balancer)
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Core Middlewares
app.use(requestIdMiddleware);
app.use(securityHeadersMiddleware);
app.use(corsMiddleware);

// JSON body parser with strict size limit & syntax error handling
app.use(express.json({ limit: '1mb' }));
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'invalid_json', message: 'Malformed JSON payload' });
  }
  next(err);
});

// Mount Routes
app.use(healthRoutes);
app.use(erlcRoutes);
app.use(voiceRoutes);
app.use(radioRoutes);
app.use(characterRoutes);
app.use(mdtRoutes);
app.use(authRoutes);
app.use(policeRoutes);
app.use(avatarRoutes);
app.use(mapRoutes);
app.use(phoneRoutes);
app.use(itemRoutes);
app.use(vehicleImageRoutes);
app.use(adminRoutes);
app.use(emsRoutes);
app.use(dotRoutes);
app.use(courtRoutes);

// Catch-all 404 for undefined endpoints
app.use((req, res) => {
  res.status(404).json({ error: 'not_found', path: req.originalUrl || req.url });
});

// Central error handler
app.use((err, req, res, next) => {
  logger.error(`[App] Unhandled request error: ${err.message}`, { stack: err.stack }, req.id);
  if (!res.headersSent) {
    res.status(500).json({ error: 'internal_error' });
  }
});

// Process exception guards
process.on('unhandledRejection', (reason) => {
  logger.error('[App] Unhandled Promise Rejection:', { error: reason?.message || String(reason) });
});

process.on('uncaughtException', (err) => {
  logger.error('[App] Uncaught Exception:', { error: err?.message || String(err), stack: err?.stack });
});

let server = null;
let stopBackup = () => {};
let stopJailSweep = () => {};
let stopWarrantSweep = () => {};

async function start() {
  logger.info('[App] Starting Night Town API v2.0.0...', getSanitizedConfig());

  // Initiate MongoDB connection in background (non-blocking server boot)
  connectDb()
    .then(async (db) => {
      // A migration requested with migrate.request.json runs before the
      // workers start (see scripts/migrations/onBoot.js).
      if (db) await runRequestedMigrations(db, { log: logger });

      // Resolve the Discord server gate now so a bad role name shows in the
      // startup log, not at the first sign-in. getGate logs the outcome.
      getGate(getAuthConfig(), getNightbotDb()).catch((err) => {
        logger.error('[App] Discord gate check failed:', { error: err.message });
      });

      logger.info('[App] Starting autonomous background workers...');

      // Connect State Diffing ticks to the Shift & Playtime Engine
      erlcEventWorker.onTick((evt) => {
        erlcShiftEngine.handleTick(evt).catch((err) => {
          logger.warn('[App] ShiftEngine tick error:', { error: err.message });
        });
      });

      // Start State Diffing presence worker (15s interval)
      erlcEventWorker.start();

      // Start 911 / ModCall / KillLog Timestamp Cursor Ingestor (20s interval)
      erlcLogIngestor.start();

      // Releases ended jail sentences, also the ones that ran out while down.
      stopJailSweep = startJailSweep(getDb);
      // Waiting warrants go active once no judge is left in the server.
      stopWarrantSweep = startWarrantSweep(getDb);

      // Daily backup of the NightOS database (off unless DB_BACKUP_ENABLED=true).
      stopBackup = startDailyBackup(getDb, { dbName: config.mongo.dbName });
    })
    .catch((err) => {
      logger.error('[App] Initial MongoDB connection error:', { error: err.message });
    });

  server = app.listen(config.port, () => {
    logger.info(`[App] Night Town API listening on port ${config.port} (env: ${config.env})`);
  });

  server.on('error', (err) => {
    logger.error('[App] HTTP server error:', { error: err.message });
  });
}

// Graceful shutdown
async function gracefulShutdown(signal) {
  logger.info(`[App] Received ${signal}. Starting graceful shutdown...`);

  // Stop background workers
  try {
    erlcEventWorker.stop();
    erlcLogIngestor.stop();
    stopBackup();
    stopJailSweep();
    stopWarrantSweep();
  } catch (_) {}

  if (server) {
    server.close(async () => {
      logger.info('[App] HTTP server closed.');
      await closeDb();
      logger.info('[App] Process exited cleanly.');
      process.exit(0);
    });

    // Force exit if close takes too long
    setTimeout(() => {
      logger.error('[App] Forced exit due to shutdown timeout.');
      process.exit(1);
    }, 5000).unref();
  } else {
    await closeDb();
    process.exit(0);
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

start();
