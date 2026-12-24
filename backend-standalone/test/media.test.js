// ============================================================
// Night Town API - Phone photos and voice notes (temporary folder)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const media = require('../src/services/mediaStore');
const messages = require('../src/services/messageStore');
const { resolvePhone } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-media-'));
let time = Date.now();
let maxBytes = 10_000;
media.setClock(() => time);
media.setSettings(() => ({ dir, maxBytes }));
messages.setClock(() => time);
messages.setHint(async () => {});

const slots = (...items) => [...items, ...Array(24 - items.length).fill(null)];
const people = [['1', '11', 'a'], ['2', '22', 'b'], ['3', '33', 'c']];
const createDb = () =>
  createMemoryDb({
    characters: people.map(([citizenId, robloxId]) => ({ citizenId, robloxId })),
    devices: people.map(([citizenId, , id], i) => ({ _id: id, deviceId: id, phoneNumber: `555-1000${i + 1}`, originalOwnerCitizenId: citizenId })),
    inventories: people.map(([citizenId, , id]) => ({ citizenId, items: slots({ name: 'phone', count: 1, metadata: { deviceId: id } }) })),
  });

const jpeg = (size = 100) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(size - 3)]);
const photo = { mime: 'image/jpeg', data: jpeg(), query: { kind: 'photo', source: 'camera', width: '640', height: '480' } };

async function runTests() {
  console.log('--- Running Media Tests ---');
  const db = createDb();
  const [a, b, c] = await Promise.all(people.map(async ([citizenId, robloxId]) => (await resolvePhone(db, { citizenId, robloxId })).phone));

  for (const bad of [{ data: Buffer.from('<svg/>') }, { mime: 'text/html' }, { query: { kind: 'voice', source: 'memo' } }, { query: { kind: 'photo', source: 'x' } }]) {
    assert.ok((await media.upload(db, a, { ...photo, ...bad })).status >= 400);
  }
  assert.strictEqual(fs.readdirSync(dir).length, 0);
  const saved = (await media.upload(db, a, photo)).body.media;
  assert.ok(/^med_[0-9a-f]{16}$/.test(saved.mediaId));
  assert.deepStrictEqual([saved.width, saved.bytes], [640, 100]);
  assert.strictEqual((await media.list(db, a, { kind: 'photo' })).body.media.length, 1);
  assert.strictEqual((await media.read(db, a, saved.mediaId)).file.length, 100);
  assert.strictEqual((await media.read(db, b, saved.mediaId)).status, 404);
  assert.strictEqual((await media.update(db, a, saved.mediaId, { favorite: true })).status, 200);
  console.log('✓ Upload checks the file itself; only its phone reads it');

  assert.strictEqual((await messages.send(db, b, { number: '555-10001', mediaId: saved.mediaId })).body.error, 'media_not_found');
  const sent = (await messages.send(db, a, { number: '555-10002', mediaId: saved.mediaId })).body;
  assert.deepStrictEqual([sent.message.type, sent.message.text, sent.message.mediaId], ['photo', '', saved.mediaId]);
  assert.strictEqual((await messages.conversations(db, b)).body.conversations[0].lastMessage.type, 'photo');
  assert.strictEqual((await media.read(db, b, saved.mediaId)).status, 200);
  assert.strictEqual((await media.read(db, c, saved.mediaId)).status, 404);
  assert.strictEqual((await media.remove(db, a, saved.mediaId)).status, 200);
  assert.strictEqual((await media.list(db, a, { kind: 'photo' })).body.media.length, 0);
  assert.strictEqual((await media.read(db, a, saved.mediaId)).status, 404);
  assert.strictEqual((await media.read(db, b, saved.mediaId)).status, 200, 'the receiver keeps it');
  const unsent = (await media.upload(db, a, photo)).body.media;
  await media.remove(db, a, unsent.mediaId);
  assert.ok(!fs.existsSync(path.join(dir, `${unsent.mediaId}.jpg`)));
  console.log('✓ A sent photo stays for the receiver; an unsent one is removed');

  const note = { mime: 'audio/ogg', data: Buffer.from('OggS..'), query: { kind: 'voice', source: 'message', durationMs: '1500', waveform: '3,9' } };
  const voice = (await media.upload(db, a, note)).body.media;
  time += 1000;
  const spoken = (await messages.send(db, a, { number: '555-10002', mediaId: voice.mediaId })).body;
  assert.deepStrictEqual([spoken.message.durationMs, spoken.message.waveform], [1500, [3, 9]]);
  const [newest] = (await messages.thread(db, b, spoken.conversationId)).body.messages;
  assert.deepStrictEqual([newest.durationMs, newest.waveform], [1500, [3, 9]]);
  console.log('✓ A voice message carries its length and waveform');

  maxBytes = 250;
  const second = (await media.upload(db, a, photo)).body.media;
  assert.strictEqual((await media.upload(db, a, photo)).status, 507, 'nothing is old enough to remove');
  time += 31 * 24 * 60 * 60 * 1000;
  assert.strictEqual((await media.upload(db, a, photo)).status, 200);
  assert.strictEqual((await media.read(db, b, saved.mediaId)).body.error, 'media_expired');
  assert.strictEqual((await media.read(db, a, second.mediaId)).status, 200, 'only as much as needed goes');
  console.log('✓ At the cap, the oldest files past 30 days make room');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('--- All media tests passed ---');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
