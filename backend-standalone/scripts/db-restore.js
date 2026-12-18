#!/usr/bin/env node
// ============================================================
// Restores a backup written by src/services/dbBackup.js.
//
//   node scripts/db-restore.js <file.jsonl.gz>                      dry run: counts only
//   node scripts/db-restore.js <file.jsonl.gz> --apply --db <name>  inserts into <name>
//
// It only inserts, and only into collections that are empty in the target,
// so it can never overwrite data. The live database (MONGODB_DB) is refused:
// restore into a new database, check it, then decide how to switch over.
// ============================================================

require('dotenv').config();
const fs = require('node:fs');
const zlib = require('node:zlib');
const readline = require('node:readline');
const { MongoClient, BSON } = require('mongodb');

const BATCH = 500;

async function* readBackup(file) {
  const lines = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    const { c, d } = BSON.EJSON.parse(line, { relaxed: false });
    yield { collection: c, doc: d };
  }
}

async function countBackup(file) {
  const counts = {};
  for await (const { collection } of readBackup(file)) counts[collection] = (counts[collection] || 0) + 1;
  return counts;
}

async function restore(db, file) {
  const counts = await countBackup(file);
  for (const name of Object.keys(counts)) {
    if (await db.collection(name).countDocuments({}, { limit: 1 })) {
      throw new Error(`target collection ${name} is not empty; restore into a new database`);
    }
  }
  const batches = {};
  const flush = async (name) => {
    if (batches[name]?.length) await db.collection(name).insertMany(batches[name], { ordered: true });
    batches[name] = [];
  };
  for await (const { collection, doc } of readBackup(file)) {
    (batches[collection] ||= []).push(doc);
    if (batches[collection].length >= BATCH) await flush(collection);
  }
  for (const name of Object.keys(batches)) await flush(name);
  return counts;
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--db');
  const applying = args.includes('--apply');
  const target = args.includes('--db') ? args[args.indexOf('--db') + 1] : null;
  if (!file || !fs.existsSync(file)) {
    console.error('Usage: node scripts/db-restore.js <file.jsonl.gz> [--apply --db <new database>]');
    process.exit(2);
  }

  const counts = await countBackup(file);
  console.log(`Backup ${file}:`);
  for (const [name, n] of Object.entries(counts)) console.log(`  ${name}: ${n}`);
  if (!applying) {
    console.log('\nDry run only. Nothing was written. Pass --apply --db <new database> to restore.');
    return;
  }

  const live = (process.env.MONGODB_DB || 'night_town_rp').trim();
  const uri = (process.env.MONGO_URI || process.env.MONGODB_URI || '').trim();
  if (!target) throw new Error('--apply needs --db <new database>');
  if (target === live) throw new Error(`refusing to restore into the live database ${live}`);
  if (!uri) throw new Error('MONGO_URI (or MONGODB_URI) is not set.');

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  try {
    await restore(client.db(target), file);
    console.log(`\nRestored into ${target}.`);
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`Restore failed: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { readBackup, countBackup, restore };
