// ============================================================
// Night Town API - Who an officer may jail (owner, 23 December)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const jail = require('../src/services/jail');
const { handleMdtAction } = require('../src/services/mdtStore');
const { createMemoryDb } = require('./helpers/memoryDb');

jail.setDiscord({ member: async () => null, setRole: async () => {}, resync: async () => {} });

const person = (citizenId, robloxId, job, grade) => ({
  citizenId, robloxId, name: `Person ${citizenId}`, job: job ? { name: job, grade } : { name: 'unemployed' },
});

const createDb = () => createMemoryDb({
  characters: [
    person('1', 'me', 'police', 4),
    person('2', 'low', 'police', 1),
    person('3', 'same', 'police', 4),
    person('4', 'high', 'police', 8),
    person('5', 'high'), // the chief's civilian character
    person('6', 'deputy', 'sheriff', 3), // a sheriff sergeant: same standing
    person('7', 'junior', 'sheriff', 2),
    person('8', 'civ'),
    person('9', 'fired', 'police', 9),
  ],
  accounts: [{ roblox: { id: 'fired' }, discordSync: { removeJobs: ['police'] } }],
});

const jailAs = (db, citizenId) => handleMdtAction(db, 'me', 'sendToJail', { citizenId, sentence: 1 });

async function runTests() {
  console.log('--- Running Jail Rank Tests ---');
  const db = createDb();
  for (const id of ['3', '4', '5', '6']) {
    assert.strictEqual((await jailAs(db, id)).body.error, 'rank_too_high', `citizen ${id}`);
  }
  assert.strictEqual(db.docs('mdt_jail_records').length, 0);
  for (const id of ['2', '7', '8', '9']) assert.strictEqual((await jailAs(db, id)).status, 200, `citizen ${id}`);
  console.log('✓ Equal or higher rank cannot be jailed, on any of their characters');
  console.log('--- All jail rank tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Jail rank tests failed:', err);
  process.exit(1);
});
