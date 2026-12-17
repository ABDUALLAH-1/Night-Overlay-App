// ============================================================
// Night Town API - Daily backup tests
// A backup holds every document with its exact BSON types, restores into an
// empty database only, keeps the newest N files and never leaves a half file.
// ============================================================

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ObjectId, Long } = require('mongodb');
const { backupConfig, listBackups, runBackup } = require('../src/services/dbBackup');
const { restore, countBackup } = require('../scripts/db-restore');

function fakeDb(store) {
  return {
    store,
    listCollections: () => ({ toArray: async () => Object.keys(store).map((name) => ({ name })) }),
    collection: (name) => ({
      find: () => (async function* () { for (const doc of store[name] || []) yield doc; })(),
      countDocuments: async () => (store[name] || []).length,
      insertMany: async (docs) => { (store[name] ||= []).push(...docs); },
    }),
  };
}

async function runTests() {
  console.log('--- Running Backup Tests ---');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightos-backup-'));

  const id = new ObjectId();
  const created = new Date('2026-12-01T10:00:00Z');
  const source = fakeDb({
    characters: [{ _id: id, citizenId: 'C1', bank: 500, createdAt: created, big: Long.fromNumber(2 ** 40) }],
    fines: [{ _id: new ObjectId(), fineId: 'F1', amount: 100 }, { _id: new ObjectId(), fineId: 'F2', amount: 50 }],
    'system.views': [{ _id: 'x' }],
  });

  {
    assert.strictEqual(backupConfig({}).enabled, false);
    const cfg = backupConfig({ DB_BACKUP_ENABLED: 'true', DB_BACKUP_KEEP: '3', DB_BACKUP_MAX_MB: '50' });
    assert.deepStrictEqual([cfg.enabled, cfg.keep, cfg.maxBytes], [true, 3, 50 * 1024 * 1024]);
    assert.strictEqual(backupConfig({ DB_BACKUP_KEEP: '999' }).keep, 5);
    console.log('✓ Off by default; keep and size limits are bounded');
  }

  let first;
  {
    first = await runBackup(source, { dir, keep: 3, maxBytes: 1e8, dbName: 'night_town_rp', now: new Date('2026-12-10T03:00:00Z') });
    assert.strictEqual(path.basename(first.file), 'nightos-night_town_rp-20261210T030000Z.jsonl.gz');
    assert.deepStrictEqual(first.counts, { characters: 1, fines: 2 });
    assert.deepStrictEqual(await countBackup(first.file), { characters: 1, fines: 2 });
    assert.ok(!fs.readdirSync(dir).some((n) => n.endsWith('.part')));
    console.log('✓ Writes every collection except system ones');
  }

  {
    const target = fakeDb({});
    await restore(target, first.file);
    const char = target.store.characters[0];
    assert.ok(char._id instanceof ObjectId && char._id.equals(id));
    assert.ok(char.createdAt instanceof Date && char.createdAt.getTime() === created.getTime());
    assert.strictEqual(String(char.big), String(2 ** 40));
    assert.strictEqual(target.store.fines.length, 2);
    await assert.rejects(restore(target, first.file), /not empty/);
    console.log('✓ Restores exact types, and only into empty collections');
  }

  {
    for (let day = 11; day <= 14; day++) {
      await runBackup(source, { dir, keep: 3, maxBytes: 1e8, dbName: 'night_town_rp', now: new Date(`2026-12-${day}T03:00:00Z`) });
    }
    const names = listBackups(dir).map((b) => b.name).sort();
    assert.deepStrictEqual(names, [12, 13, 14].map((d) => `nightos-night_town_rp-202612${d}T030000Z.jsonl.gz`));
    console.log('✓ Keeps only the newest files');
  }

  {
    const big = fakeDb({ logs: Array.from({ length: 2000 }, (_, i) => ({ i, noise: require('node:crypto').randomBytes(64).toString('hex') })) });
    const before = fs.readdirSync(dir).length;
    await assert.rejects(runBackup(big, { dir, keep: 3, maxBytes: 10_000, dbName: 'x' }), /larger than/);
    assert.strictEqual(fs.readdirSync(dir).length, before);
    console.log('✓ A backup past the size limit is dropped, not kept');
  }

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('--- All backup tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Backup tests failed:', err);
  process.exit(1);
});
