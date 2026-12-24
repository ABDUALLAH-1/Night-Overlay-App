// ============================================================
// Night Town API - Item give rules (a stand-in ER:LC, no live server)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const { giveNearby, nearbyPlayers, recordActive, setLiveData } = require('../src/services/giveRules');
const { createMemoryDb } = require('./helpers/memoryDb');

const person = (citizenId, robloxId) => ({ citizenId, robloxId, name: `Person ${citizenId}` });
const player = (robloxId, x, z = 0) => ({ Player: `n${robloxId}:${robloxId}`, Location: { LocationX: x, LocationZ: z } });
const slots = (...items) => [...items, ...Array(24 - items.length).fill(null)];
const water = { name: 'water', count: 3 };

let players = [];
setLiveData(async () => ({ players }));

function createDb() {
  players = [player('11', 0), player('22', 10), player('33', 100)];
  return createMemoryDb({
    characters: [person('1', '11'), person('2', '22'), person('3', '33')],
    accounts: [{ roblox: { id: '11' }, activeCitizenId: '1' }, { roblox: { id: '22' }, activeCitizenId: '2' }],
    inventories: [{ citizenId: '1', items: slots(water, { name: 'handcuffs', count: 1 }, { name: 'phone', count: 1, metadata: { deviceId: 'd' } }) }],
  });
}

const give = (db, extra = {}) => giveNearby(db, { citizenId: '1', robloxId: '11', slot: 0, amount: 1, targetCitizenId: '2', ...extra });
const code = async (promise) => (await promise).body.error;
const held = (db, id) => (db.docs('inventories').find((i) => i.citizenId === id)?.items || []).filter(Boolean).map((i) => i.name);

async function runTests() {
  console.log('--- Running Give Rule Tests ---');
  let db = createDb();
  assert.strictEqual((await give(db)).status, 200);
  assert.strictEqual((await give(db, { slot: 2 })).status, 200);
  assert.deepStrictEqual(held(db, '2'), ['water', 'phone']);
  assert.strictEqual(await code(give(db, { slot: 1 })), 'not_giveable');
  assert.deepStrictEqual(held(db, '1'), ['water', 'handcuffs']);
  assert.strictEqual(await code(give(db, { robloxId: '22' })), 'citizen_not_found');
  console.log('✓ Ordinary items and phones move; job equipment stays');

  db = createDb();
  assert.strictEqual(await code(give(db, { targetCitizenId: '3' })), 'not_nearby');
  players = [player('11', 0)];
  assert.strictEqual(await code(give(db)), 'not_nearby');
  players = [player('11', 0), { Player: 'b:22' }];
  assert.strictEqual(await code(give(db)), 'position_unavailable');
  players = [];
  assert.strictEqual(await code(give(db)), 'position_unavailable');
  assert.deepStrictEqual(held(db, '2'), []);
  console.log('✓ Both players must be in the server and close');

  db = createDb();
  await db.collection('mdt_jail_records').insertOne({ robloxId: '22', releaseAt: new Date(Date.now() + 60_000) });
  assert.strictEqual(await code(give(db)), 'target_jailed');
  players = [player('11', 0), player('22', 100)];
  assert.strictEqual(await code(give(db)), 'not_nearby'); // from afar, jail is not told
  players = [player('11', 0), player('22', 10)];
  assert.strictEqual(await code(give(db, { citizenId: '2', robloxId: '22', targetCitizenId: '1' })), 'jailed');
  db = createDb();
  await db.collection('accounts').updateOne({ 'roblox.id': '11' }, { $set: { discordSync: { flags: ['jailed'] } } });
  assert.strictEqual(await code(give(db)), 'jailed');
  assert.strictEqual(await code(nearbyPlayers(db, { citizenId: '1', robloxId: '11' })), 'jailed');
  console.log('✓ Nothing is given to or from a jailed player');

  db = createDb();
  await db.collection('characters').insertOne(person('4', '22')); // an alt
  assert.strictEqual(await code(give(db, { targetCitizenId: '4' })), 'not_nearby');
  await recordActive(db, '22', '4');
  assert.deepStrictEqual((await nearbyPlayers(db, { citizenId: '1', robloxId: '11' })).body.players.map((p) => p.citizenId), ['4']);
  await db.collection('accounts').updateOne({ 'roblox.id': '22' }, { $unset: { activeCitizenId: '' } });
  assert.deepStrictEqual((await nearbyPlayers(db, { citizenId: '1', robloxId: '11' })).body.players, []);
  console.log('✓ Only the character being played is named or can take an item');

  db = createDb();
  const list = await nearbyPlayers(db, { citizenId: '1', robloxId: '11' });
  assert.deepStrictEqual(list.body.players, [{ citizenId: '2', name: 'Person 2', distance: 10 }]);
  console.log('✓ Nearby lists the players within reach');
  console.log('--- All give rule tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Give rule tests failed:', err);
  process.exit(1);
});
