// ============================================================
// Night Town API - DOT: tow and road work, impound and release
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const dot = require('../src/services/dotStore');
const dispatch = require('../src/services/dispatch');
const { handleMdtAction } = require('../src/services/mdtStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const time = Date.now();
let where;
const at = (name, id, x, team) => ({ Player: `${name}:${id}`, Team: team, Location: { LocationX: x, LocationZ: 0 } });
const live = async () => ({ players: where });
dot.setClock(() => time);
dispatch.setClock(() => time);
dot.setLiveData(live);
dispatch.setLiveData(live);

const person = (citizenId, robloxId, job) => ({ citizenId, robloxId, name: `Person ${citizenId}`, job });
const account = (id, activeCitizenId) => ({ accountId: `a${id}`, roblox: { id }, activeCitizenId });
const createDb = () => {
  where = [at('Worker', '11', 0, 'DOT'), at('Sgt', '22', 0, 'Police'), at('Civ', '44', 9, 'Civilian')];
  return createMemoryDb({
    characters: [
      person('1', '11', { name: 'dot', grade: 0 }),
      person('2', '22', { name: 'police', grade: 4 }),
      person('4', '44', { name: 'unemployed' }),
    ],
    accounts: [account('11', '1'), account('22', '2'), account('44', '4')],
    vehicles: [
      { plate: 'AAA111', state: 'stored', ownerCitizenId: '4' },
      { plate: 'BBB222', state: 'stored', ownerCitizenId: '4' },
      { plate: 'CCC333', state: 'stored', ownerCitizenId: '4' },
    ],
    company_requests: [
      { requestId: 'req_1', companyId: 'dot', subject: 'Tow', customer: { citizenId: '4', name: 'Person 4' }, status: 'new', revision: 1, createdAt: new Date(time) },
    ],
  });
};
const worker = { citizenId: '1', robloxId: '11' };
const list = async (db) => (await dot.listRequests(db, worker)).body.requests;

async function runTests() {
  console.log('--- Running DOT Tests ---');
  let db = createDb();
  assert.strictEqual((await dot.listRequests(db, { citizenId: '2', robloxId: '22' })).body.error, 'not_dot');
  where[0].Team = 'Civilian';
  assert.strictEqual((await dot.listRequests(db, worker)).body.error, 'off_duty');
  where[0].Team = 'DOT';
  await dispatch.ingestEmergencyCalls(db, [{ Team: 'DOT', Caller: 44, Position: [5, 0], StartedAt: Math.floor(time / 1000), CallNumber: 3 }], where);
  assert.deepStrictEqual((await handleMdtAction(db, '22', 'getRecentDispatches', {})).body, []);
  const items = await list(db);
  assert.deepStrictEqual(items.map((i) => i.source).sort(), ['call', 'request']);
  console.log('✓ On-duty DOT sees its requests and in-game calls, which stay off the police board');

  for (const item of items) {
    assert.strictEqual((await dot.work(db, worker, item.id, 'close')).status, 404);
    assert.strictEqual((await dot.work(db, worker, item.id, 'take')).status, 200);
  }
  assert.ok((await list(db)).every((i) => i.mine));
  await dot.work(db, worker, 'req_1', 'drop');
  assert.strictEqual(db.docs('company_requests')[0].status, 'new');
  await dot.work(db, worker, 'req_1', 'take');
  for (const item of items) assert.strictEqual((await dot.work(db, worker, item.id, 'close')).status, 200);
  assert.deepStrictEqual(await list(db), []);
  console.log('✓ A request is taken, dropped and closed only by its holder');

  const state = (plate) => db.docs('vehicles').find((v) => v.plate === plate).state;
  assert.strictEqual((await dot.impoundVehicle(db, worker, { plate: 'aaa111', reason: 'Illegal parking', fee: 300, duration: '7d' })).status, 200);
  assert.strictEqual(db.docs('vehicle_impounds')[0].department, 'dot');
  assert.strictEqual(db.docs('vehicle_impounds')[0].holdType, 'immediate');
  assert.strictEqual((await dot.releaseImpound(db, worker, { plate: 'AAA111' })).status, 200);
  assert.strictEqual(state('AAA111'), 'stored');

  const police = (data) => handleMdtAction(db, '22', 'impoundVehicle', data);
  await police({ plate: 'BBB222', reason: 'Other', fee: 100, duration: 'immediate' });
  await police({ plate: 'CCC333', reason: 'Other', fee: 0, duration: 'indefinite' });
  assert.strictEqual((await dot.releaseImpound(db, worker, { plate: 'BBB222' })).body.error, 'held');
  db.docs('fines').find((f) => f.reason.endsWith('BBB222')).status = 'paid';
  assert.strictEqual((await dot.releaseImpound(db, worker, { plate: 'BBB222', override: true })).status, 200);
  assert.strictEqual((await dot.releaseImpound(db, worker, { plate: 'CCC333', override: true })).body.error, 'held');
  assert.strictEqual(state('CCC333'), 'impounded');
  console.log('✓ DOT releases its own, police ones once paid, and never a supervisor hold');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
