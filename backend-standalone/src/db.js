// ============================================================
// Night Town API - MongoDB Manager
// Reconnection with retry, index creation, safe shutdown
// ============================================================

const dns = require('node:dns');
try {
  dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
} catch {}

const { MongoClient } = require('mongodb');
const { config } = require('./config');
const logger = require('./logger');

let client = null;
let db = null;
let connecting = false;

async function ensureIndexes(database) {
  try {
    const chars = database.collection('characters');
    await chars.createIndex({ citizenId: 1 }, { unique: true, background: true });
    await chars.createIndex({ robloxId: 1, personaType: 1 }, { background: true });
    await chars.createIndex({ robloxId: 1 }, { background: true });
    // Transfers find their recipient by IBAN, so one IBAN must name one citizen.
    // Kept apart: existing duplicate IBANs must not stop the indexes below.
    await chars
      .createIndex({ iban: 1 }, { unique: true, sparse: true, background: true })
      .catch((err) => logger.warn('[DB] IBAN index not created (duplicate IBANs?):', { error: err.message }));

    const transfers = database.collection('money_transfers');
    await transfers.createIndex({ status: 1, createdAt: -1 }, { background: true });

    const inv = database.collection('inventories');
    await inv.createIndex({ citizenId: 1 }, { unique: true, background: true });
    await inv.createIndex({ characterCitizenId: 1 }, { sparse: true, background: true });

    const dev = database.collection('devices');
    await dev.createIndex({ imei: 1 }, { sparse: true, background: true });
    await dev.createIndex({ originalOwnerCitizenId: 1 }, { background: true });

    const veh = database.collection('vehicles');
    await veh.createIndex({ plate: 1 }, { unique: true, background: true });
    await veh.createIndex({ ownerCitizenId: 1 }, { background: true });

    const radio = database.collection('radio_channels');
    await radio.createIndex({ channelId: 1 }, { sparse: true, background: true });
    await radio.createIndex({ frequency: 1 }, { background: true });

    const bank = database.collection('bank_accounts');
    await bank.createIndex({ citizenId: 1 }, { unique: true, background: true });

    const shifts = database.collection('police_shifts');
    await shifts.createIndex({ robloxId: 1, status: 1 }, { background: true });
    await shifts.createIndex({ citizenId: 1 }, { background: true });
    await shifts.createIndex({ clockIn: -1 }, { background: true });

    const mdt = database.collection('mdt_incidents');
    await mdt.createIndex({ incidentId: 1 }, { unique: true, sparse: true, background: true });
    await mdt.createIndex({ createdAt: -1 }, { background: true });
    await mdt.createIndex({ source: 1 }, { background: true });

    const warrants = database.collection('mdt_warrants');
    await warrants.createIndex({ status: 1, createdAt: -1 }, { background: true });
    await warrants.createIndex({ citizenId: 1 }, { sparse: true, background: true });

    const bolos = database.collection('mdt_bolos');
    await bolos.createIndex({ status: 1, createdAt: -1 }, { background: true });
    await bolos.createIndex({ plate: 1 }, { sparse: true, background: true });

    const baselines = database.collection('avatar_baselines');
    await baselines.createIndex({ citizenId: 1 }, { unique: true, background: true });
    await baselines.createIndex({ robloxId: 1 }, { background: true });

    const audit = database.collection('avatar_audit_logs');
    await audit.createIndex({ robloxId: 1, timestamp: -1 }, { background: true });

    logger.info('[DB] Indexes verified successfully.');
  } catch (err) {
    logger.warn('[DB] Index creation notice:', { error: err.message });
  }
}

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

      ensureIndexes(db).catch((e) => logger.warn('[DB] Index setup background notice:', { error: e.message }));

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
  isDbConnected,
  closeDb,
};
