// ============================================================
// Night Town API - CrewLink (in-memory database)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const crew = require('../src/services/crewStore');
const giveRules = require('../src/services/giveRules');
const media = require('../src/services/mediaStore');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-media-'));
media.setSettings(() => ({ dir, maxBytes: 1e6 }));

const people = [
  ['1', 'a', { name: 'weazel_news', grade: 0 }],
  ['2', 'b', { name: 'weazel_news', grade: 2 }],
  ['3', 'c', { name: 'police', grade: 4 }],
  ['4', 'd', { name: 'police', grade: 1 }],
];
const createDb = () =>
  createMemoryDb({
    characters: people.map(([citizenId, , job]) => ({ citizenId, robloxId: `r${citizenId}`, name: `Person ${citizenId}`, job })),
    devices: people.map(([citizenId, id]) => ({ _id: id, deviceId: id, phoneNumber: `555-1000${citizenId}`, originalOwnerCitizenId: citizenId })),
    inventories: people.map(([citizenId, id]) => ({ citizenId, items: [{ name: 'phone', count: 1, metadata: { deviceId: id } }] })),
  });

const server = async () => ({
  players: [1, 2, 3].map((n) => ({ Player: `Name${n}:r${n}`, Location: { LocationX: n, LocationZ: 2 } })),
});
crew.setLiveData(server);
giveRules.setLiveData(server);

async function runTests() {
  console.log('--- Running CrewLink Tests ---');
  const db = createDb();
  await db.collection('accounts').insertMany(
    people.map(([citizenId]) => ({ roblox: { id: `r${citizenId}` }, activeCitizenId: citizenId }))
  );
  const phones = await Promise.all(
    people.slice(0, 3).map(async ([citizenId]) => (await resolvePhone(db, { citizenId, robloxId: `r${citizenId}` })).phone)
  );
  const [a, b, c] = phones;
  assert.strictEqual((await crew.create(db, a, {}, { name: 'Night' })).body.error, 'profile_required');
  for (const [phone, name] of [[a, 'Alpha'], [b, 'Bravo'], [c, 'Charlie']]) {
    assert.strictEqual((await crew.profile(db, phone, {}, { displayName: name })).status, 200);
  }
  const { groupId } = (await crew.create(db, a, {}, { name: 'Night' })).body;
  let view = (await crew.overview(db, a, {}, {})).body;
  const { code } = view.activeGroup;
  assert.strictEqual((await crew.live(db, b, {}, groupId)).status, 404, 'outsiders see nothing');
  assert.strictEqual((await crew.joinByCode(db, b, {}, { code: 'AAAAAAAA' })).status, 404);
  assert.strictEqual((await crew.joinByCode(db, b, {}, { code: code.toLowerCase() })).status, 200);
  view = (await crew.overview(db, b, {}, {})).body;
  assert.deepStrictEqual([view.activeGroup.code, view.activeGroup.members.map((m) => [m.name, m.coords.x])], [null, [['Alpha', 1], ['Bravo', 2]]]);
  console.log('✓ Join by code; members see each other');

  assert.strictEqual((await crew.invite(db, b, {}, groupId, { citizenId: '3' })).status, 403, 'members cannot invite');
  assert.strictEqual((await crew.invite(db, a, {}, groupId, { citizenId: '9' })).body.error, 'not_nearby');
  assert.strictEqual((await crew.invite(db, a, {}, groupId, { citizenId: '3' })).status, 200);
  assert.strictEqual((await crew.overview(db, c, {}, {})).body.invitations[0].inviterName, 'Alpha');
  assert.strictEqual((await crew.answerInvite(db, c, {}, groupId, { accepted: true })).status, 200);
  assert.strictEqual((await crew.answerInvite(db, c, {}, groupId, { accepted: true })).status, 404);
  console.log('✓ Invite someone standing next to you');

  await crew.setSharing(db, b, {}, { sharing: false });
  await db.collection('accounts').updateOne({ 'roblox.id': 'r3' }, { $set: { activeCitizenId: '99' } });
  view = (await crew.live(db, a, {}, groupId)).body;
  assert.deepStrictEqual(view.members.map((m) => m.online), [true, false, false], 'not sharing, or playing someone else');
  console.log('✓ Locations only while sharing and playing that character');

  assert.strictEqual((await crew.setRole(db, b, {}, groupId, '3', { role: 'guest' })).status, 403);
  assert.strictEqual((await crew.setRole(db, a, {}, groupId, '2', { role: 'owner' })).status, 403);
  assert.strictEqual((await crew.setRole(db, a, {}, groupId, '2', { role: 'moderator' })).status, 200);
  assert.strictEqual((await crew.removeMember(db, b, {}, groupId, '1')).status, 403);
  assert.strictEqual((await crew.leave(db, a, {}, groupId)).body.error, 'owner_must_transfer');
  assert.strictEqual((await crew.addPing(db, a, {}, groupId, { type: 'meeting', label: 'Here', useCurrent: true })).status, 200);
  const [ping] = (await crew.live(db, c, {}, groupId)).body.pings;
  assert.deepStrictEqual([ping.label, ping.coords.x], ['Here', 1]);
  assert.strictEqual((await crew.removePing(db, c, {}, groupId, ping.id)).status, 403);
  assert.strictEqual((await crew.removePing(db, b, {}, groupId, ping.id)).status, 200);
  console.log('✓ Roles and pings');

  await crew.forget(db, '1');
  view = (await crew.overview(db, b, {}, {})).body;
  assert.deepStrictEqual(view.activeGroup.members.map((m) => [m.id, m.role]), [['2', 'owner'], ['3', 'member']]);
  await crew.forget(db, '2');
  await crew.forget(db, '3');
  assert.strictEqual(await db.collection('crew_groups').countDocuments({}), 0);
  console.log('✓ Deleted characters leave their groups');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('--- All CrewLink tests passed ---');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
