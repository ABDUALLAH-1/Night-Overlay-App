// ============================================================
// Night Town API - Boot-time migration request tests
// Nothing runs without the request file; a request runs once; apply backs up
// first; a bad request is reported, never run.
// ============================================================

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMemoryDb } = require('./helpers/memoryDb');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightos-migrate-'));
process.env.MIGRATION_BACKUP_DIR = path.join(dir, 'backups-db');
const { runRequestedMigrations, REQUEST } = require('../scripts/migrations/onBoot');
const { verifyPin } = require('../src/services/pinHash');

const quiet = { info: () => {}, error: () => {} };
const request = (body) => fs.writeFileSync(path.join(dir, REQUEST), typeof body === 'string' ? body : JSON.stringify(body));
const seed = () => createMemoryDb({ characters: [{ citizenId: '101', robloxId: 'r1', pin: '1234', bankPin: '1234' }] });

async function runTests() {
  console.log('--- Running Boot Migration Tests ---');

  {
    assert.strictEqual(await runRequestedMigrations(seed(), { dir, log: quiet }), null);
    console.log('✓ No request file, nothing runs');
  }

  {
    const db = seed();
    request({ run: ['m4'] });
    const result = await runRequestedMigrations(db, { dir, log: quiet });
    assert.strictEqual(result.apply, false);
    assert.match(result.migrations[0].plan, /PINs to hash: 1/);
    assert.strictEqual(db.docs('characters')[0].pin, '1234', 'a dry run changes nothing');
    assert.ok(!fs.existsSync(path.join(dir, REQUEST)), 'the request is taken');
    assert.strictEqual(await runRequestedMigrations(db, { dir, log: quiet }), null, 'and never runs twice');
    console.log('✓ A dry-run request runs once and writes nothing');
  }

  {
    const db = seed();
    request({ run: ['m4'], apply: true });
    const result = await runRequestedMigrations(db, { dir, log: quiet });
    assert.deepStrictEqual(result.migrations[0].outcome, { hashed: 1, cleaned: 0, inventories: 0, bankAccounts: 0, skippedChanged: 0 });
    assert.ok(fs.existsSync(result.migrations[0].backup), 'backup written before apply');
    assert.ok(await verifyPin('1234', db.docs('characters')[0].pinHash));
    assert.ok(fs.readdirSync(dir).some((n) => n.startsWith('migrate.result-')));
    console.log('✓ An apply request backs up, then applies');
  }

  {
    request({ run: ['m9'], apply: true });
    assert.match((await runRequestedMigrations(seed(), { dir, log: quiet })).error, /unknown: m9/);
    request('{not json');
    assert.match((await runRequestedMigrations(seed(), { dir, log: quiet })).error, /unreadable/);
    console.log('✓ A bad request is reported and nothing runs');
  }

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('--- All boot migration tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Boot migration tests failed:', err);
  process.exit(1);
});
