const path = require('path');
const dns = require('dns');

try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {}

const root = process.cwd();
const { MongoClient } = require(path.join(root, 'node_modules', 'mongodb'));

if (!process.env.MONGODB_URI) {
  try {
    const fs = require('fs');
    const envPath = path.join(root, '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      const match = content.match(/^MONGODB_URI=(.+)$/m);
      if (match) process.env.MONGODB_URI = match[1].trim();
      const dbMatch = content.match(/^MONGODB_DB=(.+)$/m);
      if (dbMatch) process.env.MONGODB_DB = dbMatch[1].trim();
    }
  } catch {}
}

const URI = process.env.MONGODB_URI;
if (!URI) {
  console.error('[Error] MONGODB_URI environment variable is required.');
  process.exit(1);
}
const DB_NAME = process.env.MONGODB_DB || 'night_town_rp';

// This drops every collection, including ones other services share. Only a
// local database may be reset unless the caller says otherwise explicitly.
function isLocalUri(uri) {
  return /^mongodb:\/\/(?:[^@/]*@)?(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(uri);
}
const forced = process.argv.includes('--i-know');
if (!forced && (process.env.NODE_ENV === 'production' || !isLocalUri(URI))) {
  console.error('[Refused] This script drops every collection in the database.');
  console.error('It only runs against a local MongoDB (localhost) outside production.');
  console.error('Pass --i-know to reset another database on purpose.');
  process.exit(1);
}

async function resetAll() {
  console.log('========================================================');
  console.log('   NIGHT TOWN RP - FULL ZERO-STATE DATABASE RESET       ');
  console.log('========================================================\n');

  console.log(`[1/3] Connecting to MongoDB Atlas: ${DB_NAME}...`);
  const client = new MongoClient(URI, {
    connectTimeoutMS: 20000,
    serverSelectionTimeoutMS: 20000,
  });

  try {
    await client.connect();
    console.log('✓ Connected successfully.\n');

    const db = client.db(DB_NAME);
    const collections = await db.listCollections().toArray();
    console.log(`[2/3] Found ${collections.length} collections. Dropping all collections to ZERO...`);

    const dropped = [];
    const errors = [];

    for (const col of collections) {
      try {
        const count = await db.collection(col.name).countDocuments();
        await db.collection(col.name).drop();
        dropped.push(`${col.name} (${count} docs removed)`);
        console.log(`  ✓ Dropped collection: ${col.name} [was ${count} documents]`);
      } catch (err) {
        errors.push(`${col.name}: ${err.message}`);
        console.warn(`  ⚠️ Failed to drop ${col.name}:`, err.message);
      }
    }

    console.log('\n[3/3] Re-creating core indexes for clean zero-state initialization...');
    try {
      await db.collection('users').createIndex({ robloxUsername: 1 }, { background: true });
      await db.collection('characters').createIndex({ citizenId: 1 }, { unique: true, background: true });
      await db.collection('characters').createIndex({ robloxId: 1, personaType: 1 }, { background: true });
      await db.collection('devices').createIndex({ imei: 1 }, { sparse: true, background: true });
      await db.collection('devices').createIndex({ originalOwnerCitizenId: 1 }, { background: true });
      await db.collection('inventories').createIndex({ citizenId: 1 }, { unique: true, background: true });
      await db.collection('bank_accounts').createIndex({ iban: 1 }, { sparse: true, background: true });
      await db.collection('banking_transactions').createIndex({ citizenId: 1, createdAt: -1 }, { background: true });
      await db.collection('vehicles').createIndex({ plate: 1 }, { unique: true, background: true });
      await db.collection('avatar_profiles').createIndex({ citizenId: 1 }, { unique: true, background: true });
      await db.collection('avatar_profiles').createIndex({ userId: 1 }, { background: true });
      await db.collection('avatar_profile_audit').createIndex({ citizenId: 1, createdAt: -1 }, { background: true });
      console.log('✓ Core indexes successfully configured on clean database.');
    } catch (e) {
      console.warn('Index note:', e.message);
    }

    console.log('\n========================================================');
    console.log('✅ DATABASE RESET TO COMPLETE ZERO SUCCEEDED!');
    console.log(`Total collections dropped: ${dropped.length}`);
    console.log('========================================================');
  } catch (err) {
    console.error('❌ FATAL ERROR during database reset:', err);
    process.exit(1);
  } finally {
    await client.close();
  }
}

resetAll();
