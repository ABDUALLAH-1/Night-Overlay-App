// ============================================================
// Night Town API - MDT vehicle impound tests
// ============================================================

const assert = require('node:assert');
const { handleMdtAction } = require('../src/services/mdtStore');
const { setVehicleState } = require('../src/services/characterData');
const { createMemoryDb } = require('./helpers/memoryDb');

const person = (citizenId, robloxId, job) => ({ citizenId, robloxId, name: `Person ${citizenId}`, job });

function createDb() {
  return createMemoryDb({
    characters: [
      person('1', 'sgt', { name: 'police', grade: 4 }),
      person('2', 'officer', { name: 'police', grade: 1 }),
      person('3', 'cadet', { name: 'police', grade: 0 }),
      person('4', 'civ', { name: 'unemployed' }),
    ],
    vehicles: [{ plate: 'ABC123', label: 'Sultan', state: 'stored', ownerCitizenId: '4' }],
  });
}

const act = (db, who, event, data = {}) => handleMdtAction(db, who, event, data);
const stateOf = (db) => db.docs('vehicles')[0].state;
const drive = (db) => setVehicleState(db, { robloxId: 'civ', plate: 'ABC123', state: 'out' });
const IMPOUND = { plate: 'abc123', reason: 'Illegal parking', fee: 500, lot: 'police', duration: '1d' };

async function runTests() {
  console.log('--- Running MDT Impound Tests ---');
  const db = createDb();

  assert.strictEqual((await act(db, 'cadet', 'impoundVehicle', IMPOUND)).status, 403);
  assert.strictEqual((await act(db, 'civ', 'impoundVehicle', IMPOUND)).status, 403);
  for (const bad of [{ fee: -1 }, { fee: 1.5 }, { reason: '' }, { duration: 'forever' }, { photo: 'javascript:1' }]) {
    assert.strictEqual((await act(db, 'officer', 'impoundVehicle', { ...IMPOUND, ...bad })).status, 400, JSON.stringify(bad));
  }
  assert.strictEqual(db.docs('vehicle_impounds').length, 0);
  console.log('✓ Who may impound, and what is refused');

  assert.strictEqual((await act(db, 'officer', 'impoundVehicle', IMPOUND)).status, 200);
  assert.strictEqual((await act(db, 'sgt', 'impoundVehicle', IMPOUND)).body.error, 'already_impounded');
  assert.strictEqual(stateOf(db), 'impounded');
  assert.strictEqual(db.docs('fines')[0].amount, 500);
  assert.strictEqual(db.docs('vehicle_impounds')[0].fineId, db.docs('fines')[0].fineId);
  assert.strictEqual((await drive(db)).body.error, 'vehicle_impounded');
  assert.strictEqual(stateOf(db), 'impounded');
  console.log('✓ Impound holds the vehicle and bills the owner once');

  const [entry] = (await act(db, 'officer', 'getImpoundLot')).body.vehicles;
  assert.strictEqual(entry.hold_releasable, false);
  assert.strictEqual(entry.fee_paid, false);
  assert.strictEqual(entry.model, 'Sultan');
  assert.strictEqual((await act(db, 'officer', 'releaseImpound', { plate: 'ABC123' })).body.error, 'held');
  const override = { plate: 'ABC123', override: true, overrideReason: 'Mistake' };
  assert.strictEqual((await act(db, 'officer', 'releaseImpound', override)).status, 403);
  assert.strictEqual((await act(db, 'sgt', 'releaseImpound', { ...override, overrideReason: '' })).status, 400);
  assert.strictEqual((await act(db, 'officer', 'payImpoundFee', { plate: 'ABC123' })).body.success, false);
  assert.strictEqual((await act(db, 'sgt', 'releaseImpound', override)).status, 200);
  assert.strictEqual(stateOf(db), 'stored');
  assert.strictEqual((await drive(db)).status, 200);
  assert.strictEqual(db.docs('fines')[0].status, 'unpaid', 'the fee stays owed');
  console.log('✓ Holds need a supervisor and a reason');

  assert.strictEqual((await act(db, 'officer', 'impoundVehicle', { ...IMPOUND, fee: 0, duration: 'immediate' })).status, 200);
  assert.strictEqual((await act(db, 'officer', 'releaseImpound', { plate: 'ABC123' })).status, 200);
  const { entries } = (await act(db, 'officer', 'getImpoundHistory', { plate: 'ABC123' })).body;
  assert.deepStrictEqual(entries.map((e) => e.status), ['released', 'released']);
  assert.strictEqual((await act(db, 'officer', 'releaseImpound', { plate: 'ABC123' })).body.error, 'not_impounded');
  assert.ok((await act(db, 'sgt', 'checkAuth')).body.permissions.includes('vehicle_impound_override'));
  assert.ok(!(await act(db, 'cadet', 'checkAuth')).body.permissions.includes('vehicle_impound'));
  console.log('✓ Release and history');
  console.log('--- All MDT impound tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ MDT impound tests failed:', err);
  process.exit(1);
});
