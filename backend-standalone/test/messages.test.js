// ============================================================
// Night Town API - Text messages (in-memory database)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const messages = require('../src/services/messageStore');
const calls = require('../src/services/callStore');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

let time = Date.now();
messages.setClock(() => time);
const hints = [];
messages.setHint(async (citizenId) => hints.push(citizenId));

const slots = (...items) => [...items, ...Array(24 - items.length).fill(null)];
const device = (id, number, owner) => ({ _id: id, deviceId: id, phoneNumber: number, originalOwnerCitizenId: owner });
const A = { citizenId: '1', robloxId: '11' };
const B = { citizenId: '2', robloxId: '22' };

const createDb = () =>
  createMemoryDb({
    characters: [A, B].map((c) => ({ ...c })),
    devices: [device('a', '555-10001', '1'), device('b', '555-10002', '2')],
    inventories: [A, B].map((c, i) => ({ citizenId: c.citizenId, items: slots({ name: 'phone', count: 1, metadata: { deviceId: 'ab'[i] } }) })),
  });

const phone = async (db, who) => (await resolvePhone(db, who)).phone;
const send = async (db, who, number, text) => {
  time += 1000;
  return (await messages.send(db, await phone(db, who), { number, text })).body;
};
const list = async (db, who) => (await messages.conversations(db, await phone(db, who))).body.conversations;
const thread = async (db, who, id) => (await messages.thread(db, await phone(db, who), id)).body.messages.map((m) => m.text);

async function runTests() {
  console.log('--- Running Message Tests ---');
  let db = createDb();
  const { conversationId } = await send(db, A, '55510002', 'hello');
  await send(db, A, '555-10002', 'again');
  await new Promise((resolve) => setImmediate(resolve));
  let [mine] = await list(db, B);
  assert.deepStrictEqual([mine.number, mine.unread, mine.lastMessage.text, mine.lastMessage.mine], ['555-10001', 2, 'again', false]);
  assert.deepStrictEqual(await thread(db, B, conversationId), ['again', 'hello']);
  assert.strictEqual((await list(db, B))[0].unread, 0);
  await send(db, B, '555-10001', 'hi');
  assert.strictEqual((await list(db, A))[0].unread, 1);
  assert.strictEqual((await send(db, A, '555-99999', 'x')).error, 'number_not_found');
  assert.strictEqual((await send(db, A, '555-10002', '  ')).error, 'invalid_text');
  assert.ok(hints.includes('2'));
  console.log('✓ One conversation per pair, unread counts and reading');

  const first = (await messages.thread(db, await phone(db, B), conversationId)).body.messages[0];
  await messages.deleteMessage(db, await phone(db, B), conversationId, first.messageId);
  assert.deepStrictEqual(await thread(db, B, conversationId), ['again', 'hello']);
  assert.deepStrictEqual(await thread(db, A, conversationId), ['hi', 'again', 'hello']);
  time += 1000;
  await messages.deleteConversation(db, await phone(db, B), conversationId);
  assert.deepStrictEqual(await list(db, B), []);
  await send(db, A, '555-10002', 'new');
  assert.deepStrictEqual(await thread(db, B, conversationId), ['new']);
  assert.strictEqual((await thread(db, A, conversationId)).length, 4);
  assert.strictEqual(db.docs('phone_messages').length, 4);
  console.log('✓ Deleting hides from that phone only');

  db = createDb();
  await calls.changeBlocked(db, await phone(db, B), '555-10001', true);
  const sent = await send(db, A, '555-10002', 'spam');
  assert.strictEqual(sent.success, true);
  assert.deepStrictEqual(await list(db, B), []);
  assert.deepStrictEqual(await thread(db, B, sent.conversationId), []);
  assert.deepStrictEqual(await thread(db, A, sent.conversationId), ['spam']);
  assert.strictEqual((await list(db, A))[0].lastMessage.text, 'spam');
  assert.strictEqual((await messages.deleteConversation(db, await phone(db, A), sent.conversationId)).status, 200);
  time += 1000;
  await send(db, A, '555-10002', 'again');
  assert.strictEqual((await list(db, A))[0].lastMessage.text, 'again');
  assert.deepStrictEqual(await list(db, B), []);
  console.log('✓ A blocked sender reaches nobody');

  await db.collection('mdt_jail_records').insertOne({ robloxId: '22', releaseAt: new Date(Date.now() + 3_600_000) });
  assert.strictEqual((await send(db, B, '555-10001', 'x')).error, 'jailed');
  console.log('✓ A jailed character cannot use messages');
  console.log('--- All message tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Message tests failed:', err);
  process.exit(1);
});
