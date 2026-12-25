// ============================================================
// Night Town API - EMS: medical calls and marking a patient treated
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const ems = require('../src/services/emsStore');
const dispatch = require('../src/services/dispatch');
const { handleMdtAction } = require('../src/services/mdtStore');
const { createMemoryDb } = require('./helpers/memoryDb');

let time = Date.now();
let where;
const at = (name, id, x, team) => ({ Player: `${name}:${id}`, Team: team, Location: { LocationX: x, LocationZ: 0 } });
const live = async () => ({ players: where });
ems.setClock(() => time);
dispatch.setClock(() => time);
ems.setLiveData(live);
dispatch.setLiveData(live);
const hints = [];
ems.setHint((id) => hints.push(id));

const person = (citizenId, robloxId, job) => ({ citizenId, robloxId, name: `Person ${citizenId}`, job });
const account = (id, activeCitizenId) => ({ accountId: `a${id}`, roblox: { id }, activeCitizenId });
const createDb = () => {
  where = [at('Medic', '11', 0, 'Fire'), at('Victim', '44', 100, 'Civilian'), at('Cop', '22', 0, 'Police')];
  return createMemoryDb({
    characters: [
      person('1', '11', { name: 'ems', grade: 0 }),
      person('2', '22', { name: 'police', grade: 1 }),
      person('4', '44', { name: 'unemployed' }),
    ],
    accounts: [account('11', '1'), account('22', '2'), account('44', '4')],
  });
};
const medic = { citizenId: '1', robloxId: '11' };
const patient = { citizenId: '4', robloxId: '44' };
const police = async (db) => (await handleMdtAction(db, '22', 'getRecentDispatches', {})).body;

async function runTests() {
  console.log('--- Running EMS Tests ---');
  let db = createDb();
  const down = await ems.callFromDeathScreen(db, patient);
  assert.strictEqual(down.status, 200);
  assert.strictEqual((await ems.callFromDeathScreen(db, patient)).body.callId, down.body.callId);
  assert.strictEqual((await ems.callFromDeathScreen(db, { citizenId: '1', robloxId: '44' })).status, 403);
  let [call] = (await ems.listCalls(db, medic)).body.calls;
  assert.deepStrictEqual([call.id, call.patient, call.coords, call.mine], [down.body.callId, 'Person 4', { x: 100, y: 0 }, false]);
  assert.deepStrictEqual(await police(db), []);
  console.log('✓ A death-screen call needs no phone, shows to EMS once and stays off the police board');

  assert.strictEqual((await ems.listCalls(db, { citizenId: '2', robloxId: '22' })).body.error, 'not_ems');
  where[0].Team = 'Police';
  assert.strictEqual((await ems.listCalls(db, medic)).body.error, 'off_duty');
  where[0].Team = 'Fire';
  console.log('✓ Only an EMS member on the Fire team sees medical calls');

  assert.strictEqual((await ems.setTaken(db, medic, call.id, true)).status, 200);
  assert.strictEqual((await ems.listCalls(db, medic)).body.calls[0].mine, true);
  await ems.setTaken(db, medic, call.id, false);
  assert.strictEqual((await ems.listCalls(db, medic)).body.calls[0].mine, false);

  const since = time - 1000;
  assert.strictEqual((await ems.treatment(db, patient, since)).body.treated, false);
  assert.strictEqual((await ems.treat(db, medic, call.id)).body.error, 'not_nearby');
  where[1].Location.LocationX = 5;
  assert.strictEqual((await ems.treat(db, medic, call.id)).status, 200);
  assert.strictEqual((await ems.treat(db, medic, call.id)).status, 404);
  assert.deepStrictEqual((await ems.treatment(db, patient, since)).body, { success: true, treated: true, at: time, by: 'Person 1' });
  assert.strictEqual((await ems.treatment(db, patient, time)).body.treated, false);
  assert.deepStrictEqual(hints, ['4']);
  assert.deepStrictEqual((await ems.listCalls(db, medic)).body.calls, []);
  console.log('✓ Treating needs the medic next to the patient, happens once and tells the patient');

  db = createDb();
  where[1].Location.LocationX = 5;
  const game = { Team: 'Fire', Caller: 44, Position: [5, 0], StartedAt: Math.floor(time / 1000), CallNumber: 9 };
  await dispatch.ingestEmergencyCalls(db, [game], where);
  [call] = (await ems.listCalls(db, medic)).body.calls;
  assert.deepStrictEqual(await police(db), []);
  assert.strictEqual((await ems.treat(db, medic, call.id)).status, 200);
  console.log('✓ An in-game Fire call is a medical call');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
