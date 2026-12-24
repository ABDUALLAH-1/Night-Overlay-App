// ============================================================
// Night Town API - Dispatch board: phone 911, game calls, MDT actions
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const dispatch = require('../src/services/dispatch');
const { handleMdtAction } = require('../src/services/mdtStore');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

let time = Date.now();
dispatch.setClock(() => time);
dispatch.setLiveData(async () => ({
  players: [{ Player: 'Victim:44', Location: { LocationX: 100, LocationZ: -200, PostalCode: '215', StreetName: 'Main St' } }],
}));

const person = (citizenId, robloxId, job) => ({ citizenId, robloxId, name: `Person ${citizenId}`, job });
const slots = (...items) => [...items, ...Array(24 - items.length).fill(null)];
const createDb = () =>
  createMemoryDb({
    characters: [
      person('1', 'officer', { name: 'police', grade: 1 }),
      person('2', 'other', { name: 'police', grade: 1 }),
      person('3', 'cadet', { name: 'police', grade: 0 }),
      person('4', '44', { name: 'unemployed' }),
    ],
    devices: [{ _id: 'd', deviceId: 'd', phoneNumber: '555-10004', originalOwnerCitizenId: '4' }],
    inventories: [{ citizenId: '4', items: slots({ name: 'phone', count: 1, metadata: { deviceId: 'd' } }) }],
  });

const act = (db, who, event, data = {}) => handleMdtAction(db, who, event, data);
const boardOf = async (db) => (await act(db, 'officer', 'getRecentDispatches')).body;
const call911 = async (db, message) => {
  const { phone } = await resolvePhone(db, { citizenId: '4', robloxId: '44' });
  return dispatch.emergencyFromPhone(db, phone, '44', { message });
};

async function runTests() {
  console.log('--- Running Dispatch Tests ---');
  let db = createDb();
  const first = await call911(db, 'Help\nme');
  assert.strictEqual(first.status, 200);
  let [call] = await boardOf(db);
  assert.strictEqual(call.id, first.body.callId);
  assert.ok(call.id.startsWith('mdt-'));
  assert.deepStrictEqual(
    [call.code, call.priority, call.message, call.coords, call.street, call.postal],
    ['911', 1, 'Person 4 (555-10004): Help me', { x: 100, y: -200 }, 'Main St', '215']
  );
  assert.strictEqual((await call911(db)).status, 200);
  assert.strictEqual((await call911(db)).status, 200);
  assert.strictEqual((await call911(db)).status, 429);
  time += 61_000;
  assert.strictEqual((await call911(db)).status, 200);
  console.log('✓ A 911 call reaches the board with the caller place, limited per phone');

  db = createDb();
  const game = { Team: 'Police', Caller: 44, Position: [5, 6], StartedAt: Math.floor(time / 1000), CallNumber: 7, Description: 'Robbery', PositionDescriptor: 'Bank' };
  const live = [{ Player: 'Victim:44' }];
  assert.strictEqual(await dispatch.ingestEmergencyCalls(db, [game, {}, { ...game, CallNumber: 8, StartedAt: 1 }], live), 1);
  [call] = await boardOf(db);
  assert.deepStrictEqual([call.message, call.coords, call.street, call.units], ['Victim: Robbery', { x: 5, y: 6 }, 'Bank', []]);

  assert.strictEqual((await act(db, 'officer', 'attachToDispatch', { id: call.id, manual: true })).status, 200);
  const assigned = await act(db, 'officer', 'assignToDispatch', { dispatch_id: call.id, citizenids: ['2', '4'], action: 'attach' });
  assert.deepStrictEqual([assigned.body.assigned, assigned.body.offline], [1, 1], 'civilians are not units');
  assert.strictEqual((await act(db, 'officer', 'setDispatchNote', { dispatch_id: call.id, text: 'Armed' })).status, 200);
  assert.strictEqual(await dispatch.ingestEmergencyCalls(db, [game], live), 0);
  [call] = await boardOf(db);
  assert.deepStrictEqual(call.units.map((u) => u.citizenid), ['1', '2']);
  assert.strictEqual(call.note.text, 'Armed');
  await act(db, 'officer', 'detachFromDispatch', { id: call.id, manual: true });
  await act(db, 'officer', 'deleteDispatchNote', { dispatch_id: call.id });
  [call] = await boardOf(db);
  assert.deepStrictEqual([call.units.map((u) => u.citizenid), call.note], [['2'], null]);
  console.log('✓ Game calls are stored once; units and notes survive the next poll');

  assert.strictEqual((await act(db, 'officer', 'dismissDispatch', { dispatch_id: call.id })).status, 200);
  assert.strictEqual((await boardOf(db)).length, 0);
  assert.strictEqual(await dispatch.ingestEmergencyCalls(db, [game], live), 0, 'a closed call does not return');
  assert.strictEqual((await act(db, 'officer', 'attachToDispatch', { id: call.id })).status, 404);

  const manual = { code: '10-31', coords: { x: 1, y: 2 }, note: 'Two suspects' };
  assert.strictEqual((await act(db, 'cadet', 'createManualDispatch', manual)).status, 403);
  assert.strictEqual((await act(db, '44', 'getRecentDispatches')).status, 403);
  assert.strictEqual((await act(db, 'officer', 'createManualDispatch', { ...manual, code: 'x' })).status, 400);
  assert.ok((await act(db, 'officer', 'createManualDispatch', manual)).body.id.startsWith('mdt-'));
  assert.strictEqual((await boardOf(db))[0].note.author, 'Person 1');
  assert.ok((await act(db, 'officer', 'getCallCodes')).body.some((c) => c.code === '10-31'));
  assert.ok((await act(db, 'officer', 'checkAuth')).body.permissions.includes('dispatch_create'));
  assert.ok(!(await act(db, 'cadet', 'checkAuth')).body.permissions.includes('dispatch_create'));
  time += 3 * 60 * 60 * 1000;
  assert.strictEqual((await boardOf(db)).length, 0, 'old calls leave the board');
  console.log('✓ Closing, manual calls and rank permissions');
  console.log('--- All dispatch tests passed ---');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
