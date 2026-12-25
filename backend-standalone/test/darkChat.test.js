// ============================================================
// Night Town API - App accounts and DarkChat (in-memory database)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const accounts = require('../src/services/appAccounts');
const dark = require('../src/services/darkChat');
const media = require('../src/services/mediaStore');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-media-'));
media.setSettings(() => ({ dir, maxBytes: 1e6 }));
let time = Date.now();
accounts.setClock(() => time);
dark.setHint((citizenId) => pushed.push(citizenId));
const pushed = [];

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
  console.log('--- Running App Account and DarkChat Tests ---');
  const db = createDb();
  const [a, b, c] = await Promise.all(
    people.slice(0, 3).map(async ([citizenId]) => (await resolvePhone(db, { citizenId, robloxId: `r${citizenId}` })).phone)
  );
  const app = 'darkchat';
  assert.strictEqual((await dark.conversations(db, a, {})).status, 401);
  assert.strictEqual((await accounts.register(db, a, {}, app, { username: 'Shadow', password: '123' })).status, 400);
  assert.strictEqual((await accounts.register(db, a, {}, app, { username: '@Shadow', password: 'secret1' })).body.account.username, 'shadow');
  assert.strictEqual((await accounts.register(db, a, {}, app, { username: 'other', password: 'secret1' })).body.error, 'account_exists');
  assert.strictEqual((await accounts.register(db, b, {}, app, { username: 'shadow', password: 'secret1' })).body.error, 'username_taken');
  await accounts.register(db, b, {}, app, { username: 'ghost', password: 'secret2' });
  for (let i = 0; i < 5; i += 1) assert.strictEqual((await accounts.login(db, c, {}, app, { username: 'ghost', password: 'nope00' })).status, 403);
  assert.strictEqual((await accounts.login(db, c, {}, app, { username: 'ghost', password: 'secret2' })).body.error, 'account_locked');
  time += 16 * 60000;
  assert.strictEqual((await accounts.login(db, c, {}, app, { username: 'ghost', password: 'secret2' })).status, 200);
  const burst = await Promise.all(Array.from({ length: 8 }, () => accounts.login(db, c, {}, app, { username: 'ghost', password: 'nope00' })));
  assert.deepStrictEqual(burst.map((r) => r.status).filter((s) => s === 403).length, 5, 'only five guesses are checked');
  time += 16 * 60000;
  assert.strictEqual((await accounts.login(db, c, {}, app, { username: 'ghost', password: 'secret2' })).status, 200);
  console.log('✓ One account per character; wrong passwords lock it');

  assert.strictEqual((await accounts.resetPassword(db, b, {}, app, { password: 'newpass' })).status, 200);
  assert.strictEqual((await dark.conversations(db, c, {})).status, 401, 'a new password signs other phones out');
  console.log('✓ The creator resets the password from their phone');

  const { conversation } = (await dark.start(db, a, {}, { username: 'ghost' })).body;
  assert.strictEqual((await dark.start(db, b, {}, { username: 'shadow' })).body.conversation.id, conversation.id);
  assert.strictEqual((await dark.send(db, a, {}, conversation.id, { body: 'psst' })).status, 200);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(pushed, ['2']);
  const seen = await dark.thread(db, b, {}, conversation.id);
  assert.deepStrictEqual([seen.body.with.username, seen.body.messages[0].isMine], ['shadow', false]);
  assert.ok(!JSON.stringify([seen.body, (await dark.conversations(db, b, {})).body]).match(/citizen|roblox|Person/i), 'nothing names the character');
  await accounts.register(db, c, {}, app, { username: 'third', password: 'secret3' });
  assert.strictEqual((await dark.thread(db, c, {}, conversation.id)).status, 404);
  await dark.block(db, b, {}, { username: 'shadow' });
  assert.strictEqual((await dark.send(db, a, {}, conversation.id, { body: 'hello' })).body.error, 'blocked');
  console.log('✓ Messages stay anonymous and private; blocking stops them');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('--- All app account and DarkChat tests passed ---');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
