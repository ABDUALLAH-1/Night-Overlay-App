// ============================================================
// Night Town API - CityMarkt and LocalPages (in-memory database)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const ads = require('../src/services/advertStore');
const media = require('../src/services/mediaStore');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'advert-media-'));
media.setSettings(() => ({ dir, maxBytes: 1e6 }));
let time = Date.now();
ads.setClock(() => time);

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
  console.log('--- Running Advert Tests ---');
  const db = createDb();
  const [seller, buyer, sergeant] = await Promise.all(
    people.slice(0, 3).map(async ([citizenId]) => (await resolvePhone(db, { citizenId, robloxId: `r${citizenId}` })).phone)
  );
  const photo = (await media.upload(db, seller, { mime: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0]), query: { kind: 'photo', source: 'camera' } })).body.media;
  const car = {
    title: 'Fast car', description: 'A very fast car, barely used at all.', category: 'vehicles', condition: 'used',
    district: 'vinewood', priceType: 'fixed', price: 500, showPhone: true, imageMediaIds: [photo.mediaId],
  };
  assert.strictEqual((await ads.createListing(db, seller, {}, car)).body.error, 'profile_required');
  assert.strictEqual((await ads.saveProfile(db, seller, {}, 'citymarkt', { displayName: 'Dealer' })).body.profile.exists, true);
  assert.strictEqual((await ads.createListing(db, seller, {}, { ...car, price: 0 })).status, 400);
  assert.strictEqual((await ads.createListing(db, seller, {}, { ...car, imageMediaIds: ['med_no'] })).body.error, 'invalid_image');
  const made = (await ads.createListing(db, seller, {}, car)).body.listing;
  const seen = (await ads.listings(db, buyer, {}, { category: 'vehicles', search: 'fast' })).body.items[0];
  assert.deepStrictEqual([seen.seller.name, seen.isOwner, seen.number], ['Dealer', false, seller.phoneNumber]);
  assert.strictEqual((await media.read(db, buyer, photo.mediaId)).status, 200, 'anyone sees the picture');
  assert.strictEqual((await ads.updateListing(db, buyer, {}, made.id, car)).status, 403);
  assert.strictEqual((await ads.deleteListing(db, buyer, {}, made.id)).status, 403);
  const hidden = (await ads.updateListing(db, seller, {}, made.id, { ...car, showPhone: false, priceType: 'free' })).body.listing;
  assert.deepStrictEqual([hidden.number, hidden.price, hidden.expiresAt], [null, null, made.expiresAt]);
  console.log('✓ Listings need a profile and only the seller changes them');

  const note = { title: 'Meet', body: 'Saturday at the park.', category: 'event' };
  assert.strictEqual((await ads.createPost(db, buyer, {}, note)).body.error, 'profile_required');
  await ads.saveProfile(db, buyer, {}, 'localpages', { displayName: 'Buyer' });
  await ads.saveProfile(db, seller, {}, 'localpages', { displayName: 'Dealer' });
  const posted = (await ads.createPost(db, buyer, {}, note)).body.post;
  await ads.likePost(db, seller, {}, posted.id, { active: true });
  await ads.likePost(db, seller, {}, posted.id, { active: true });
  let view = (await ads.post(db, seller, {}, posted.id)).body.post;
  assert.deepStrictEqual([view.likeCount, view.isLiked, view.author.name], [1, true, 'Buyer']);
  await ads.likePost(db, seller, {}, posted.id, { active: false });
  view = (await ads.post(db, seller, {}, posted.id)).body.post;
  assert.strictEqual(view.likeCount, 0);
  assert.strictEqual((await ads.shareListing(db, buyer, {}, { listingId: made.id })).status, 403);
  assert.strictEqual((await ads.shareListing(db, seller, {}, { listingId: made.id })).body.post.category, 'citymarkt');
  assert.strictEqual((await ads.deletePost(db, seller, {}, posted.id)).status, 403);
  const staff = { account: { discord: { id: 'boss' } }, ownerDiscordIds: ['boss'] };
  assert.strictEqual((await ads.deletePost(db, sergeant, staff, posted.id)).status, 200);
  console.log('✓ Posts, likes, sharing and staff removal');

  time += 7 * 24 * 60 * 60 * 1000 + 1;
  assert.strictEqual((await ads.listings(db, buyer, {})).body.items.length, 0);
  assert.strictEqual((await ads.posts(db, buyer, {})).body.items.length, 0);
  assert.strictEqual((await ads.listing(db, buyer, {}, made.id)).status, 404);
  console.log('✓ Adverts are gone after 7 days');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('--- All advert tests passed ---');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
