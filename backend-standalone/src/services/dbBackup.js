// ============================================================
// Night Town API - Daily database backup
// Atlas's free tier keeps no backups, and NightUi's host can only schedule
// start/stop/restart, so the API backs itself up: once a day it streams
// every collection of the NightOS database into one gzip file of Extended
// JSON lines in backups-db/, and keeps the newest few. It only reads the
// database. Off unless DB_BACKUP_ENABLED=true.
//
// File: nightos-<db>-<UTC stamp>.jsonl.gz, one line per document:
//   {"c":"<collection>","d":<document as canonical Extended JSON>}
// Restore with scripts/db-restore.js.
// ============================================================

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const { BSON } = require('mongodb');
const logger = require('../logger');

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;
const FILE_RE = /^nightos-.+-\d{8}T\d{6}Z\.jsonl\.gz$/;

function backupConfig(env = process.env) {
  const keep = Number.parseInt(env.DB_BACKUP_KEEP, 10);
  const maxMb = Number.parseInt(env.DB_BACKUP_MAX_MB, 10);
  return {
    enabled: String(env.DB_BACKUP_ENABLED || '').toLowerCase() === 'true',
    dir: path.resolve(env.DB_BACKUP_DIR || path.join(process.cwd(), 'backups-db')),
    keep: Number.isInteger(keep) && keep >= 1 && keep <= 30 ? keep : 5,
    maxBytes: (Number.isInteger(maxMb) && maxMb >= 10 ? maxMb : 100) * 1024 * 1024,
  };
}

function stamp(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

/** Backup files in dir, newest first. */
function listBackups(dir) {
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((name) => FILE_RE.test(name))
    .map((name) => {
      const stat = fs.statSync(path.join(dir, name));
      return { name, file: path.join(dir, name), bytes: stat.size, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
}

async function* documentLines(db, counts) {
  const collections = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .filter((name) => !name.startsWith('system.'))
    .sort();
  for (const name of collections) {
    counts[name] = 0;
    for await (const doc of db.collection(name).find({})) {
      counts[name]++;
      yield `${BSON.EJSON.stringify({ c: name, d: doc }, { relaxed: false })}\n`;
    }
  }
}

/**
 * Writes one backup and removes the oldest beyond `keep`. Writes to a .part
 * file first, so a crash never leaves a half file that looks complete.
 * A file that grows past maxBytes is dropped and the run fails.
 */
async function runBackup(db, { dir, keep, maxBytes, dbName = 'db', now = new Date() }) {
  fs.mkdirSync(dir, { recursive: true });
  const name = `nightos-${dbName}-${stamp(now)}.jsonl.gz`;
  const file = path.join(dir, name);
  const part = `${file}.part`;
  const counts = {};
  let written = 0;
  const out = fs.createWriteStream(part);
  const gzip = zlib.createGzip({ level: 9 });
  gzip.on('data', (chunk) => {
    written += chunk.length;
    if (written > maxBytes) gzip.destroy(new Error(`backup is larger than ${Math.round(maxBytes / 1048576)} MB`));
  });
  try {
    await pipeline(Readable.from(documentLines(db, counts)), gzip, out);
    fs.renameSync(part, file);
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
  }
  const removed = listBackups(dir).slice(keep).map((old) => {
    fs.rmSync(old.file, { force: true });
    return old.name;
  });
  const documents = Object.values(counts).reduce((a, b) => a + b, 0);
  return { file, bytes: fs.statSync(file).size, collections: Object.keys(counts).length, documents, counts, removed };
}

/**
 * Checks every hour whether the newest backup is a day old, and takes one if
 * so. Restarts therefore never take extra backups, and a missed day is made
 * up at the next start. Returns a stop function.
 */
function startDailyBackup(getDb, { config = backupConfig(), dbName, firstCheckMs = 2 * 60 * 1000 } = {}) {
  if (!config.enabled) {
    logger.info('[Backup] Daily database backup is off (DB_BACKUP_ENABLED is not true).');
    return () => {};
  }
  let running = false;
  const check = async () => {
    const db = getDb();
    if (running || !db) return;
    const newest = listBackups(config.dir)[0];
    if (newest && Date.now() - newest.mtimeMs < DAY_MS) return;
    running = true;
    try {
      const result = await runBackup(db, { ...config, dbName });
      logger.info('[Backup] Database backup written.', {
        file: path.basename(result.file),
        bytes: result.bytes,
        documents: result.documents,
        removed: result.removed,
      });
    } catch (err) {
      logger.error('[Backup] Database backup failed:', { error: err.message });
    } finally {
      running = false;
    }
  };
  const first = setTimeout(check, firstCheckMs);
  const timer = setInterval(check, CHECK_EVERY_MS);
  first.unref?.();
  timer.unref?.();
  logger.info('[Backup] Daily database backup is on.', { dir: config.dir, keep: config.keep });
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

module.exports = { backupConfig, listBackups, runBackup, startDailyBackup };
