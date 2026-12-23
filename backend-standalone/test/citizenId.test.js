// ============================================================
// Night Town API - A deleted character's ID is not reused
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const { newCitizenId } = require('../src/services/citizenId');
const { createDevice } = require('../src/services/phoneStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const random = Math.random;
/** Makes Math.random yield the given IDs in turn (3-digit range), then repeat the last. */
const roll = (...ids) => {
  let i = 0;
  Math.random = () => (ids[Math.min(i++, ids.length - 1)] - 100 + 0.5) / 900;
};

const LEFTOVERS = {
  bank_accounts: { citizenId: '101' },
  devices: { originalOwnerCitizenId: '102' },
  fines: { citizenId: '103' },
  mdt_warrants: { citizenId: '104' },
  mdt_jail_records: { citizenId: '105' },
  mdt_reports: { suspects: [{ citizenId: '106' }], charges: [{ citizenId: '107' }] },
  mdt_bolos: { type: 'citizen', subjectId: '108' },
};

async function runTests() {
  console.log('--- Running Citizen ID Tests ---');
  const db = createMemoryDb({
    characters: [{ citizenId: '100' }],
    ...Object.fromEntries(Object.entries(LEFTOVERS).map(([name, doc]) => [name, [doc]])),
  });
  roll(100, 101, 102, 103, 104, 105, 106, 107, 108, 109);
  assert.strictEqual(await newCitizenId(db), '109');
  console.log('✓ An ID left behind by a deleted character is skipped');

  // Every roll is the same: the 3-digit one is taken, and so is its 4-digit twin.
  Math.random = () => 0;
  await db.collection('fines').insertOne({ citizenId: '1000' });
  assert.strictEqual(await newCitizenId(db), null);
  console.log('✓ No free ID gives null, and the 4-digit fallback is checked too');

  // New phones never take a number made from the ID, and retry a taken one.
  const phones = createMemoryDb({});
  const insert = phones.collection('devices').insertOne.bind(phones.collection('devices'));
  let refusals = 1;
  const devices = phones.collection('devices');
  devices.insertOne = async (doc) => {
    if (refusals-- > 0) throw Object.assign(new Error('duplicate key'), { code: 11000 });
    return insert(doc);
  };
  phones.collection = () => devices;
  const sim = await createDevice(phones, '109');
  assert.match(sim.phoneNumber, /^555-1\d{5}$/);
  assert.strictEqual(refusals, -1, 'inserted again after the duplicate');
  console.log('✓ New phones get a random number and retry a duplicate');

  Math.random = random;
  assert.match(await newCitizenId(db), /^\d{3}$/);
  console.log('--- All citizen ID tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Citizen ID tests failed:', err);
  process.exit(1);
});
