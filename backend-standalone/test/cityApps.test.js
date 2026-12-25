// ============================================================
// Night Town API - Weazel News and CityWarn (in-memory database)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const city = require('../src/services/cityApps');
const media = require('../src/services/mediaStore');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'city-media-'));
media.setSettings(() => ({ dir, maxBytes: 1e6 }));
let time = Date.now();
city.setClock(() => time);
city.setLiveData(async () => ({ players: [{}, {}] }));
let pushed = 0;
city.setBroadcast(() => { pushed += 1; });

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

async function runTests() {
  console.log('--- Running City App Tests ---');
  const db = createDb();
  const [reporter, manager, sergeant, officer] = await Promise.all(
    people.map(async ([citizenId]) => (await resolvePhone(db, { citizenId, robloxId: `r${citizenId}` })).phone)
  );

  const photo = (await media.upload(db, reporter, { mime: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0]), query: { kind: 'photo', source: 'camera' } })).body.media;
  const input = { title: 'Fire', body: 'A fire downtown.', category: 'news', status: 'draft', imageMediaIds: [photo.mediaId] };
  assert.strictEqual((await city.newsCreate(db, officer, {}, input)).status, 403);
  assert.strictEqual((await city.newsCreate(db, reporter, {}, { ...input, status: 'published' })).status, 403);
  const draft = (await city.newsCreate(db, reporter, {}, input)).body.article;
  assert.strictEqual((await city.newsList(db, officer, {})).body.items.length, 0);
  assert.strictEqual((await city.newsGet(db, officer, {}, draft.id)).status, 404);
  assert.strictEqual((await city.newsManage(db, manager, {}, { status: 'draft' })).body.items.length, 1);
  const publish = { ...input, status: 'published', revision: 1 };
  assert.strictEqual((await city.newsUpdate(db, manager, {}, draft.id, publish)).body.article.revision, 2);
  assert.strictEqual((await city.newsUpdate(db, manager, {}, draft.id, publish)).body.error, 'revision_conflict');
  assert.strictEqual((await city.newsList(db, officer, {}, { search: 'fir' })).body.items.length, 1);
  assert.strictEqual((await city.newsContext(db, officer, {})).body.context.categories[0].count, 1);
  assert.strictEqual((await city.newsDelete(db, reporter, {}, draft.id, { revision: 2 })).status, 403, 'published: publishers only');
  await media.remove(db, reporter, photo.mediaId);
  assert.strictEqual((await media.read(db, officer, photo.mediaId)).status, 200, 'the picture stays in the article');
  assert.strictEqual((await city.newsDelete(db, manager, {}, draft.id, { revision: 2 })).status, 200);
  assert.strictEqual((await city.newsList(db, officer, {})).body.items.length, 0);
  console.log('✓ Reporters draft, publishers publish, everyone reads');

  const alert = { title: 'Flood', body: 'Stay away.', category: 'public_safety', severity: 'warning', durationMinutes: 30, area: { type: 'city', label: 'City' } };
  assert.strictEqual((await city.alertPublish(db, officer, {}, alert)).status, 403);
  assert.strictEqual((await city.alertPublish(db, sergeant, {}, { ...alert, area: { type: 'radius', label: 'x' } })).status, 400);
  const sent = (await city.alertPublish(db, sergeant, {}, alert)).body.alert;
  let board = (await city.alerts(db, officer, {})).body;
  assert.deepStrictEqual([board.active.length, board.context.canPublish, board.onlinePlayers], [1, false, 2]);
  assert.strictEqual((await city.alertUpdate(db, sergeant, {}, sent.id, { message: 'Rising', revision: 1 })).body.alert.updates.length, 1);
  assert.strictEqual((await city.alertResolve(db, sergeant, {}, sent.id, { message: 'Over', revision: 1 })).body.error, 'revision_conflict');
  assert.strictEqual((await city.alertResolve(db, sergeant, {}, sent.id, { message: 'Over', revision: 2 })).body.alert.status, 'resolved');
  await city.alertPublish(db, sergeant, {}, alert);
  time += 31 * 60000;
  board = (await city.alerts(db, officer, {})).body;
  assert.deepStrictEqual([board.active.length, board.archive.map((a) => a.status).sort()], [0, ['expired', 'resolved']]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(pushed, 4);
  console.log('✓ Police command publishes alerts; they resolve or expire');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('--- All city app tests passed ---');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
