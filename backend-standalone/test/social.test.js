// ============================================================
// Night Town API - Picstagram and Feather (in-memory database)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const accounts = require('../src/services/appAccounts');
const social = require('../src/services/socialStore');
const media = require('../src/services/mediaStore');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-media-'));
media.setSettings(() => ({ dir, maxBytes: 1e6 }));
let time = Date.now();
social.setClock(() => time);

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
  console.log('--- Running Social App Tests ---');
  const db = createDb();
  const phones = await Promise.all(
    people.slice(0, 3).map(async ([citizenId]) => (await resolvePhone(db, { citizenId, robloxId: `r${citizenId}` })).phone)
  );
  const [a, b, c] = phones;
  for (const [phone, username] of [[a, 'alpha'], [b, 'bravo'], [c, 'charlie']]) {
    await accounts.register(db, phone, {}, 'picstagram', { username, password: 'secret1' });
    await accounts.register(db, phone, {}, 'feather', { username, password: 'secret1' });
  }
  const pics = social.picstagram;
  const photo = (await media.upload(db, a, { mime: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0]), query: { kind: 'photo', source: 'camera' } })).body.media;
  assert.strictEqual((await pics.publish(db, a, {}, { text: 'no picture' })).status, 400);
  const post = (await pics.publish(db, a, {}, { text: 'Sunset', mediaIds: [photo.mediaId] })).body.post;
  const story = (await pics.publish(db, a, {}, { kind: 'story', mediaIds: [photo.mediaId] })).body.post;
  assert.strictEqual((await pics.feed(db, b, {}, {})).body.items.length, 0);
  assert.strictEqual((await pics.explore(db, b, {}, {})).body.items.length, 1);
  assert.strictEqual((await pics.follow(db, b, {}, { username: 'alpha' })).body.status, 'accepted');
  assert.strictEqual((await pics.feed(db, b, {}, {})).body.items[0].author.username, 'alpha');
  await pics.react(db, b, {}, post.id, { kind: 'like' });
  await pics.react(db, b, {}, post.id, { kind: 'like' });
  await pics.publish(db, b, {}, { kind: 'comment', parentId: post.id, text: 'Nice' });
  const open = (await pics.thread(db, b, {}, post.id)).body;
  assert.deepStrictEqual([open.post.likeCount, open.post.replyCount, open.post.isLiked, open.comments[0].text], [1, 1, true, 'Nice']);
  assert.ok(!JSON.stringify(open).match(/citizen|roblox|Person/i), 'nothing names the character');
  const notes = (await pics.activities(db, a, {})).body.activities.map((n) => n.type).sort();
  assert.deepStrictEqual(notes, ['comment', 'follow', 'like']);
  console.log('✓ Posts, follows, likes, comments and activity');

  await pics.react(db, b, {}, story.id, { kind: 'view' });
  assert.strictEqual((await pics.viewers(db, a, {}, story.id)).body.viewers[0].username, 'bravo');
  assert.strictEqual((await pics.viewers(db, b, {}, story.id)).status, 403);
  assert.strictEqual((await pics.stories(db, b, {})).body.stories.length, 1);
  time += 25 * 60 * 60 * 1000;
  assert.strictEqual((await pics.stories(db, b, {})).body.stories.length, 0);
  console.log('✓ Stories last a day');

  await accounts.updateProfile(db, a, {}, 'picstagram', { private: true });
  assert.strictEqual((await pics.thread(db, c, {}, post.id)).status, 404);
  assert.strictEqual((await pics.follow(db, c, {}, { username: 'alpha' })).body.status, 'pending');
  assert.strictEqual((await pics.connections(db, a, {}, { list: 'requests' })).body.accounts.length, 1);
  await pics.respondFollow(db, a, {}, { username: 'charlie', accepted: true });
  assert.strictEqual((await pics.thread(db, c, {}, post.id)).status, 200);
  await pics.block(db, a, {}, { username: 'charlie' });
  assert.strictEqual((await pics.thread(db, c, {}, post.id)).status, 404);
  assert.strictEqual((await pics.profile(db, c, {}, 'alpha', {})).status, 404);
  console.log('✓ Private accounts and blocks hide posts');

  const feather = social.feather;
  const chirp = (await feather.publish(db, b, {}, { text: 'Hello city' })).body.post;
  assert.strictEqual((await feather.publish(db, b, {}, { kind: 'story', text: 'x' })).status, 400);
  assert.strictEqual((await feather.remove(db, a, {}, chirp.id)).status, 403);
  assert.strictEqual((await feather.remove(db, b, {}, chirp.id)).status, 200);
  assert.strictEqual((await feather.thread(db, a, {}, chirp.id)).status, 404);
  console.log('✓ Feather shares the rules');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('--- All social app tests passed ---');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
