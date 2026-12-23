// ============================================================
// Night Town API - MDT citizen notes and licences
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const { handleMdtAction } = require('../src/services/mdtStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const person = (citizenId, robloxId, job) => ({ citizenId, robloxId, name: `Person ${citizenId}`, job });
const createDb = () => createMemoryDb({
  characters: [person('1', 'cop', { name: 'police', grade: 1 }), person('3', 'crook', { name: 'unemployed' })],
  accounts: [{ accountId: 'a', roblox: { id: 'crook' }, discordSync: { licences: ['weapon'] } }],
});
const act = (db, event, data) => handleMdtAction(db, 'cop', event, data);
const profile = async (db, id = '3') => (await act(db, 'getCitizen', { citizenid: id })).body.profile;

async function runTests() {
  console.log('--- Running MDT Citizen Tests ---');
  const db = createDb();
  let p = await profile(db);
  assert.deepStrictEqual([p.notes, p.licenses], ['', { driver: true, weapon: true }]);

  assert.strictEqual((await act(db, 'updateCitizen', { citizenid: '3', notes: 'line one\nline two' })).status, 200);
  assert.strictEqual((await profile(db)).notes, 'line one\nline two');
  assert.strictEqual((await act(db, 'updateCitizen', { citizenid: '3', notes: 'x'.repeat(2001) })).status, 400);
  assert.strictEqual((await act(db, 'updateCitizen', { citizenid: '3', name: 'New' })).status, 400);
  assert.strictEqual((await act(db, 'updateCitizen', { citizenid: '999', notes: 'x' })).status, 404);
  for (const event of ['getCitizens', 'searchCitizens']) {
    assert.ok(!JSON.stringify((await act(db, event, { query: 'Person' })).body).includes('line one'), event);
  }
  console.log('✓ Notes are saved and only the profile shows them');

  // An officer's own characters, the unemployed one included.
  await db.collection('characters').insertOne(person('2', 'cop', { name: 'unemployed' }));
  for (const id of ['1', '2']) {
    await db.collection('characters').updateOne({ citizenId: id }, { $set: { mdtNotes: { text: 'about you' } } });
    assert.strictEqual((await profile(db, id)).notes, '', `own ${id}`);
    assert.strictEqual((await act(db, 'updateCitizen', { citizenid: id, notes: '' })).body.error, 'self_notes');
  }
  assert.strictEqual(db.docs('characters').find((c) => c.citizenId === '2').mdtNotes.text, 'about you');
  console.log('✓ Officers cannot read or erase notes about themselves');

  assert.strictEqual((await act(db, 'updateCitizenLicense', { citizenid: '3', license: 'driver', enabled: false })).status, 200);
  p = await profile(db);
  assert.strictEqual(p.licenses.driver, false);
  assert.strictEqual(db.docs('characters').find((c) => c.citizenId === '3').licences.driver.updatedBy.citizenId, '1');
  await act(db, 'updateCitizenLicense', { citizenid: '3', license: 'driver', enabled: true });
  assert.strictEqual((await profile(db)).licenses.driver, true);
  const refused = async (data) => (await act(db, 'updateCitizenLicense', { citizenid: '3', license: 'driver', enabled: false, ...data })).body.error;
  assert.strictEqual(await refused({ license: 'weapon' }), 'licence_from_discord');
  assert.strictEqual(await refused({ citizenid: '1' }), 'self_licence');
  assert.ok(await refused({ license: 'boat' }));
  assert.ok(await refused({ enabled: 'yes' }));
  const auth = await act(db, 'checkAuth', {});
  assert.ok(auth.body.permissions.includes('citizens_edit_licenses'));
  console.log('✓ Driver licence on and off; weapon stays with Discord');
  console.log('--- All MDT citizen tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ MDT citizen tests failed:', err);
  process.exit(1);
});
