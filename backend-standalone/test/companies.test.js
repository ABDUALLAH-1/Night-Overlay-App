// ============================================================
// Night Town API - Companies (in-memory database)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const companies = require('../src/services/companyStore');
const media = require('../src/services/mediaStore');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'company-media-'));
media.setSettings(() => ({ dir, maxBytes: 1e6 }));

const people = [
  ['1', 'a', { name: 'unemployed', grade: 0 }],
  ['2', 'b', { name: 'ems', grade: 4 }],
  ['3', 'c', { name: 'ems', grade: 1 }],
  ['4', 'd', { name: 'dot', grade: 0 }],
];
const createDb = () =>
  createMemoryDb({
    characters: people.map(([citizenId, , job]) => ({ citizenId, robloxId: `r${citizenId}`, name: `Person ${citizenId}`, job })),
    devices: people.map(([citizenId, id]) => ({ _id: id, deviceId: id, phoneNumber: `555-1000${citizenId}`, originalOwnerCitizenId: citizenId })),
    inventories: people.map(([citizenId, id]) => ({ citizenId, items: [{ name: 'phone', count: 1, metadata: { deviceId: id } }] })),
  });

const pushed = [];
companies.setHint((citizenId) => pushed.push(citizenId));
companies.setLiveData(async () => ({ players: [{ Player: 'N:r2', Team: 'Fire' }, { Player: 'N:r3', Team: 'Civilian' }] }));

async function runTests() {
  console.log('--- Running Company Tests ---');
  const db = createDb();
  await db.collection('accounts').insertMany(people.map(([citizenId]) => ({ roblox: { id: `r${citizenId}` }, activeCitizenId: citizenId })));
  const [customer, chief, medic, worker] = await Promise.all(
    people.map(async ([citizenId]) => (await resolvePhone(db, { citizenId, robloxId: `r${citizenId}` })).phone)
  );
  assert.strictEqual((await companies.list(db, customer, {})).body.companies.length, 7);
  assert.strictEqual((await companies.update(db, medic, {}, 'ems', { description: 'x' })).status, 403);
  assert.strictEqual((await companies.update(db, chief, {}, 'police', { description: 'x' })).status, 403);
  assert.strictEqual((await companies.update(db, worker, {}, 'dot', { description: 'Roads' })).status, 200, 'no boss grade: any member');
  const page = (await companies.update(db, chief, {}, 'ems', { description: 'Ambulance', services: [{ title: 'Visit', price: '100' }] })).body.company;
  assert.deepStrictEqual([page.description, page.services[0].title, page.canManage], ['Ambulance', 'Visit', true]);
  console.log('✓ A manager edits the page');

  const input = { companyId: 'ems', serviceId: page.services[0].id, subject: 'Help', description: 'Hurt my leg.' };
  const made = (await companies.create(db, customer, {}, input)).body.request;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(pushed, ['2'], 'only members on duty are told');
  assert.strictEqual((await companies.request(db, worker, {}, made.id)).status, 404);
  assert.strictEqual((await companies.queue(db, medic, {}, {})).body.requests.length, 1);
  assert.strictEqual((await companies.queue(db, customer, {}, {})).status, 403);
  console.log('✓ A request waits for its job; those on duty are told');

  const claim = await companies.act(db, medic, {}, made.id, 'claim', { revision: 1 });
  assert.strictEqual(claim.body.request.status, 'assigned');
  assert.strictEqual((await companies.act(db, chief, {}, made.id, 'claim', { revision: 1 })).status, 403);
  assert.strictEqual((await companies.act(db, customer, {}, made.id, 'message', { revision: 1, body: 'Hi' })).body.error, 'revision_conflict');
  assert.strictEqual((await companies.act(db, customer, {}, made.id, 'message', { revision: 2, body: 'Hi' })).status, 200);
  assert.strictEqual((await companies.callNumber(db, customer, {}, made.id)).body.number, medic.phoneNumber);
  assert.strictEqual((await companies.callNumber(db, medic, {}, made.id)).body.number, customer.phoneNumber);
  assert.strictEqual((await companies.act(db, customer, {}, made.id, 'status', { revision: 3, status: 'completed' })).status, 403);
  assert.strictEqual((await companies.act(db, medic, {}, made.id, 'status', { revision: 3, status: 'completed' })).status, 200);
  assert.strictEqual((await companies.myRequests(db, customer, {}, { list: 'closed' })).body.requests[0].status, 'completed');
  assert.strictEqual((await companies.callNumber(db, customer, {}, made.id)).status, 403);
  console.log('✓ Claim, talk and finish, one revision at a time');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('--- All company tests passed ---');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
