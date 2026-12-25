// ============================================================
// Night Town API - Mail and reports (in-memory database)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const accounts = require('../src/services/appAccounts');
const mail = require('../src/services/mailStore');
const reports = require('../src/services/appReports');
const ads = require('../src/services/advertStore');
const media = require('../src/services/mediaStore');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-media-'));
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
  console.log('--- Running Mail and Report Tests ---');
  const db = createDb();
  const [a, b, c] = await Promise.all(
    people.slice(0, 3).map(async ([citizenId]) => (await resolvePhone(db, { citizenId, robloxId: `r${citizenId}` })).phone)
  );
  for (const [phone, username] of [[a, 'alpha'], [b, 'bravo']]) await accounts.register(db, phone, {}, 'mail', { username, password: 'secret1' });
  assert.strictEqual((await mail.list(db, c, {}, {})).status, 401);
  assert.strictEqual((await mail.send(db, a, {}, { to: ['nobody'], body: 'x' })).status, 404);
  const draft = (await mail.saveDraft(db, a, {}, { to: ['bravo'], subject: 'Hi' })).body.id;
  assert.strictEqual((await mail.list(db, a, {}, { folder: 'drafts' })).body.messages[0].to[0], 'bravo');
  assert.strictEqual((await mail.send(db, a, {}, { id: draft, to: ['@Bravo'], subject: 'Hi', body: 'Hello' })).status, 200);
  assert.strictEqual((await mail.list(db, a, {}, { folder: 'drafts' })).body.messages.length, 0);
  assert.strictEqual((await mail.list(db, a, {}, { folder: 'sent' })).body.messages.length, 1);
  const inbox = (await mail.list(db, b, {}, {})).body;
  assert.deepStrictEqual([inbox.unread.inbox, inbox.messages[0].from.username, inbox.messages[0].body], [1, 'alpha', 'Hello']);
  assert.strictEqual((await mail.get(db, b, {}, draft)).body.message.read, true);
  console.log('✓ Draft, send and read');

  const { mailbox } = (await mail.saveMailbox(db, b, {}, { name: 'Work' })).body;
  await mail.move(db, b, {}, { ids: [draft], folder: mailbox.id });
  assert.strictEqual((await mail.list(db, b, {}, { folder: mailbox.id })).body.messages.length, 1);
  await mail.deleteMailbox(db, b, {}, mailbox.id);
  await mail.remove(db, b, {}, { emptyTrash: true });
  assert.strictEqual((await mail.get(db, b, {}, draft)).status, 404);
  assert.strictEqual((await mail.get(db, a, {}, draft)).status, 200, 'the sender keeps their copy');
  console.log('✓ Folders, trash and delete are per account');

  await ads.saveProfile(db, a, {}, 'localpages', { displayName: 'Alpha' });
  const post = (await ads.createPost(db, a, {}, { title: 'Bad', body: 'Bad post.', category: 'event' })).body.post;
  const report = { app: 'localpages', targetType: 'local_post', targetId: post.id, reason: 'spam' };
  assert.strictEqual((await reports.create(db, b, {}, report)).status, 200);
  assert.strictEqual((await reports.create(db, c, {}, report)).status, 200);
  assert.strictEqual((await reports.list(db, b, {})).status, 403);
  const staff = { account: { discord: { id: 'boss' } }, ownerDiscordIds: ['boss'] };
  const open = (await reports.list(db, c, staff)).body.reports;
  assert.deepStrictEqual([open.length, open[0].target.title], [2, 'Bad']);
  assert.strictEqual((await reports.resolve(db, c, staff, open[0].id, { action: 'remove' })).status, 200);
  assert.strictEqual((await reports.list(db, c, staff)).body.reports.length, 0);

  const again = (await ads.createPost(db, a, {}, { title: 'Ok', body: 'Fine post.', category: 'event' })).body.post;
  const second = { ...report, targetId: again.id };
  await reports.create(db, b, {}, second);
  const [first] = (await reports.list(db, c, staff)).body.reports;
  await reports.resolve(db, c, staff, first.id, { action: 'dismiss' });
  assert.strictEqual((await reports.create(db, b, {}, second)).status, 200);
  assert.strictEqual((await reports.list(db, c, staff)).body.reports.length, 1, 'a dismissed report reopens');
  assert.strictEqual(await db.collection('app_reports').countDocuments({ targetId: again.id }), 1);
  assert.strictEqual((await ads.post(db, b, {}, post.id)).status, 404);
  console.log('✓ Players report; staff remove');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('--- All mail and report tests passed ---');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
