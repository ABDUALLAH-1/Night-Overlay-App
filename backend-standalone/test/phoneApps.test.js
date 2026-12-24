// ============================================================
// Night Town API - Map markers and calendar (in-memory database)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const apps = require('../src/services/phoneApps');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

let players = [];
apps.setLiveData(async () => ({ players }));

async function runTests() {
  console.log('--- Running Phone App Tests ---');
  const db = createMemoryDb({
    characters: [{ citizenId: '1', robloxId: '11' }],
    devices: [{ _id: 'a', deviceId: 'a', phoneNumber: '555-10001', originalOwnerCitizenId: '1' }],
    inventories: [{ citizenId: '1', items: [{ name: 'phone', count: 1, metadata: { deviceId: 'a' } }] }],
  });
  const { phone } = await resolvePhone(db, { citizenId: '1', robloxId: '11' });

  assert.strictEqual((await apps.createMarker(db, phone, { label: '', coords: { x: 1, y: 2 } })).status, 400);
  const { marker } = (await apps.createMarker(db, phone, { label: 'Home', color: 'red', coords: { x: 1, y: 2 } })).body;
  assert.deepStrictEqual((await apps.markers(db, phone)).body.markers, [marker]);
  assert.strictEqual((await apps.deleteMarker(db, phone, marker.id)).status, 200);
  assert.strictEqual((await apps.deleteMarker(db, phone, marker.id)).status, 404);
  assert.strictEqual((await apps.position(db, phone)).body.error, 'not_in_game');
  players = [{ Player: 'Me:11', Location: { LocationX: 3, LocationZ: 4 } }];
  assert.deepStrictEqual((await apps.position(db, phone)).body.coords, { x: 3, y: 4, z: 0 });
  console.log('✓ Markers belong to the phone; position comes from the game');

  const input = { title: 'Court', note: 'Room 1', startsAt: 1000, endsAt: 2000, reminderMinutes: 10 };
  assert.strictEqual((await apps.createEvent(db, phone, { ...input, endsAt: 1000 })).status, 400);
  const { event } = (await apps.createEvent(db, phone, input)).body;
  assert.strictEqual((await apps.events(db, phone, { startsAt: '1500', endsAt: '9000' })).body.events.length, 1);
  assert.strictEqual((await apps.events(db, phone, { startsAt: '2001' })).body.events.length, 0);
  const changed = (await apps.updateEvent(db, phone, event.id, { ...input, title: 'Trial', revision: 1 })).body.event;
  assert.deepStrictEqual([changed.title, changed.revision], ['Trial', 2]);
  assert.strictEqual((await apps.updateEvent(db, phone, event.id, { ...input, revision: 1 })).body.error, 'revision_conflict');
  assert.strictEqual((await apps.deleteEvent(db, phone, event.id)).status, 200);
  assert.strictEqual((await apps.events(db, { ...phone, locked: true })).status, 423);
  console.log('✓ Calendar events keep a revision');
  console.log('--- All phone app tests passed ---');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
