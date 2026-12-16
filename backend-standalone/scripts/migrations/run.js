#!/usr/bin/env node
// ============================================================
// Runs one data migration against the database in MONGO_URI / MONGODB_URI.
//
//   node scripts/migrations/run.js <m1|m2>            dry run: prints the plan
//   node scripts/migrations/run.js <m1|m2> --apply    backs up, then applies
//
// Before applying, every document the migration will touch is exported as
// Extended JSON to backups-db/<id>-<timestamp>.json next to the repository
// (outside git). Migrations are idempotent: a second run changes nothing.
// ============================================================

require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const dns = require('node:dns');
const { MongoClient, BSON } = require('mongodb');

const MIGRATIONS = {
  m1: require('./m1-salary-to-character-bank'),
  m2: require('./m2-remove-electron-logins'),
};

const BACKUP_DIR = path.resolve(__dirname, '../../../backups-db');

function backup(migration, docs) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(BACKUP_DIR, `${migration.ID}-${stamp}.json`);
  fs.writeFileSync(file, BSON.EJSON.stringify(docs, null, 2, { relaxed: false }));
  const counts = Object.entries(docs).map(([name, list]) => `${name}: ${list.length}`).join(', ');
  return { file, counts };
}

async function main() {
  const [key, ...flags] = process.argv.slice(2);
  const migration = MIGRATIONS[key];
  if (!migration) {
    console.error(`Usage: node scripts/migrations/run.js <${Object.keys(MIGRATIONS).join('|')}> [--apply]`);
    process.exit(2);
  }
  const applying = flags.includes('--apply');
  const uri = (process.env.MONGO_URI || process.env.MONGODB_URI || '').trim();
  const dbName = (process.env.MONGODB_DB || 'night_town_rp').trim();
  if (!uri) {
    console.error('MONGO_URI (or MONGODB_URI) is not set.');
    process.exit(2);
  }

  try {
    dns.setServers(['8.8.8.8', '1.1.1.1']);
  } catch {}
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  try {
    const db = client.db(dbName);
    console.log(`[${migration.ID}] database ${dbName} — ${applying ? 'APPLY' : 'dry run'}`);
    const result = await migration.plan(db);
    console.log(migration.describe(result));

    if (!applying) {
      console.log('\nDry run only. Nothing was changed. Pass --apply to run it.');
      return;
    }

    const saved = backup(migration, await migration.touched(db, result));
    console.log(`\nBackup written: ${saved.file} (${saved.counts})`);
    const outcome = await migration.apply(db, result);
    console.log(`Applied: ${JSON.stringify(outcome)}`);
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error(`Migration failed: ${err.message}`);
  process.exit(1);
});
