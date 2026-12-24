// ============================================================
// Night Town API - Phone calls (in-memory database, stand-in clock)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const calls = require('../src/services/callStore');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

let time = Date.now();
calls.setClock(() => time);
calls.setHint(async () => {});

const slots = (...items) => [...items, ...Array(24 - items.length).fill(null)];
const phoneItem = (id) => ({ name: 'phone', count: 1, metadata: { deviceId: id } });
const device = (id, number, owner, extra = {}) => ({ _id: id, deviceId: id, phoneNumber: number, originalOwnerCitizenId: owner, ...extra });
const A = { citizenId: '1', robloxId: '11' };
const B = { citizenId: '2', robloxId: '22' };
const C = { citizenId: '3', robloxId: '33' };

const createDb = () =>
  createMemoryDb({
    characters: [A, B, C].map((c) => ({ ...c })),
    devices: [device('a', '555-10001', '1'), device('b', '555-10002', '2'), device('c', '555-10003', '3')],
    inventories: [A, B, C].map((c, i) => ({ citizenId: c.citizenId, items: slots(phoneItem('abc'[i])) })),
  });

const phone = async (db, who) => (await resolvePhone(db, who)).phone;
const dial = async (db, who, number) => (await calls.dial(db, await phone(db, who), { number })).body;
const poll = async (db, who) => (await calls.current(db, who)).body.call;
const recent = async (db, who) => (await calls.recents(db, await phone(db, who))).body.calls;

async function runTests() {
  console.log('--- Running Call Tests ---');
  let db = createDb();
  time += 60_000;
  await poll(db, B);
  let { call } = await dial(db, A, '55510002');
  assert.strictEqual(call.status, 'ringing');
  const incoming = await poll(db, B);
  assert.deepStrictEqual([incoming.direction, incoming.number, incoming.status], ['in', '555-10001', 'ringing']);
  assert.strictEqual((await calls.act(db, A, call.callId, 'answer')).body.error, 'call_not_found');
  assert.strictEqual((await calls.act(db, C, call.callId, 'hangup')).body.error, 'call_not_found');
  await poll(db, C);
  assert.strictEqual((await dial(db, C, '555-10002')).error, 'busy');
  assert.strictEqual((await calls.act(db, B, call.callId, 'answer')).body.call.status, 'active');
  assert.strictEqual((await poll(db, A)).status, 'active');
  assert.strictEqual((await calls.act(db, A, call.callId, 'hangup')).body.call.status, 'ended');
  assert.strictEqual((await poll(db, B)).status, 'ended');
  assert.strictEqual((await calls.act(db, B, call.callId, 'hangup')).body.error, 'call_over');
  console.log('✓ Ring, answer, busy and hang up between the two phones only');

  time += 60_000;
  ({ call } = await dial(db, A, '555-10002')); // B has not polled for a minute
  assert.strictEqual(call.status, 'unavailable');
  assert.strictEqual((await recent(db, B))[0].status, 'unavailable');
  await poll(db, B);
  ({ call } = await dial(db, A, '555-10002'));
  time += 10_000;
  await poll(db, A);
  time += 25_000;
  assert.strictEqual((await poll(db, A)).status, 'missed');
  assert.strictEqual((await dial(db, A, '555-99999')).error, 'number_not_found');
  assert.strictEqual((await dial(db, A, '555-10001')).error, 'own_number');
  console.log('✓ Out of reach and unanswered calls are recorded; unknown numbers are not');

  db = createDb();
  time += 60_000;
  await poll(db, B);
  await calls.changeBlocked(db, await phone(db, B), '555-10001', true);
  await calls.changeBlocked(db, await phone(db, B), '555-10003', true);
  assert.deepStrictEqual((await calls.blockedList(db, await phone(db, B))).body.numbers, ['555-10001', '555-10003']);
  ({ call } = await dial(db, A, '555-10002'));
  assert.strictEqual(call.status, 'unavailable');
  assert.deepStrictEqual(await recent(db, B), []);
  assert.strictEqual(await poll(db, B), null);
  assert.strictEqual((await calls.changeBlocked(db, await phone(db, B), '55510001', false)).body.numbers.length, 1);
  assert.strictEqual((await dial(db, A, '555-10002')).call.status, 'ringing');
  console.log('✓ A blocked caller never rings and leaves no trace');

  db = createDb();
  time += 60_000;
  await poll(db, B);
  ({ call } = await dial(db, A, '555-10002'));
  await calls.act(db, B, call.callId, 'answer');
  await db.collection('mdt_jail_records').insertOne({ robloxId: '22', releaseAt: new Date(Date.now() + 3_600_000) });
  assert.strictEqual((await poll(db, A)).status, 'ended');
  assert.strictEqual(await poll(db, B), null);
  assert.strictEqual((await dial(db, B, '555-10001')).error, 'jailed');
  assert.strictEqual((await dial(db, A, '555-10002')).call.status, 'unavailable');
  console.log('✓ Jail ends a call and keeps the phone out of reach');

  db = createDb();
  time += 60_000;
  await db.collection('devices').updateOne({ _id: 'b' }, { $set: { originalOwnerCitizenId: '9', passcode: 'x', passcodeEnabled: true } });
  await poll(db, B);
  assert.strictEqual((await dial(db, A, '555-10002')).call.status, 'unavailable');
  console.log('✓ A locked phone does not ring');

  db = createDb();
  time += 60_000;
  await poll(db, B);
  ({ call } = await dial(db, A, '555-10002'));
  await calls.act(db, B, call.callId, 'answer');
  time += 120_000;
  calls.restart();
  assert.strictEqual((await poll(db, A)).status, 'active');
  await poll(db, B);
  await calls.changeBlocked(db, await phone(db, B), '555-10003', true);
  assert.strictEqual((await dial(db, C, '555-10002')).call.status, 'unavailable');
  console.log('✓ A restart ends no call; a blocked caller is not told "busy"');
  console.log('--- All call tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Call tests failed:', err);
  process.exit(1);
});
