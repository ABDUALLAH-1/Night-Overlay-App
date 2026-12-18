// ============================================================
// Night Town API - MongoDB Manager
// Reconnection with retry, index creation, safe shutdown
// ============================================================

const dns = require('node:dns');
try {
  dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
} catch {}

const { MongoClient } = require('mongodb');
const { config, getAuthConfig } = require('./config');
const logger = require('./logger');
const { ensureSchema } = require('./schema');

let client = null;
let db = null;
let connecting = false;

async function connectDb(retries = 5, delayMs = 2000) {
  if (db) return db;
  if (!config.mongo.configured) {
    logger.warn('[DB] MONGO_URI is not set. Database features are disabled.');
    return null;
  }

  if (connecting) return null;
  connecting = true;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      logger.info(`[DB] Connecting to MongoDB (attempt ${attempt}/${retries})...`);
      client = new MongoClient(config.mongo.uri, {
        connectTimeoutMS: 10000,
        serverSelectionTimeoutMS: 10000,
      });

      await client.connect();
      db = client.db(config.mongo.dbName);
      logger.info(`[DB] Successfully connected to database: ${config.mongo.dbName}`);

      ensureSchema(db).catch((e) => logger.warn('[DB] Schema setup notice:', { error: e.message }));

      client.on('close', () => {
        logger.warn('[DB] MongoDB connection closed.');
        db = null;
      });

      connecting = false;
      return db;
    } catch (err) {
      logger.error(`[DB] Connection attempt ${attempt} failed: ${err.message}`);
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, delayMs * attempt));
      }
    }
  }

  connecting = false;
  return null;
}

function getDb() {
  return db;
}

/** NightBot's database on the same cluster. NightOS only reads it. */
function getNightbotDb() {
  return db && client ? client.db(getAuthConfig().nightbotDbName) : null;
}

function isDbConnected() {
  return Boolean(db);
}

async function closeDb() {
  if (client) {
    try {
      await client.close();
      logger.info('[DB] MongoDB client closed cleanly.');
    } catch (err) {
      logger.warn('[DB] Error during client close:', { error: err.message });
    }
    client = null;
    db = null;
  }
}

module.exports = {
  connectDb,
  getDb,
  getNightbotDb,
  isDbConnected,
  closeDb,
};
