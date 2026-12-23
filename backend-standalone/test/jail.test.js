// ============================================================
// Night Town API - Timed jail tests (a stand-in Discord, no live server)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const jail = require('../src/services/jail');
const { effectivePermissions, hasPermission } = require('../src/services/permissions/engine');
const { handleMdtAction } = require('../src/services/mdtStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const members = new Map();
const joined = new Map();
let refuse = false;
let loseReply = false;
let resyncFails = false;
let hang = null;
const discord = {
  member: async (id) => {
    if (hang) await hang;
    return members.has(id) ? { hasRole: members.get(id), joinedAt: joined.get(id) || new Date(0) } : null;
  },
  setRole: async (id, on) => {
    if (refuse) throw Object.assign(new Error('Discord role change failed (403)'), { status: 403 });
    members.set(id, on);
    if (loseReply) throw new Error('Discord role change: timeout');
  },
  resync: async () => { if (resyncFails) throw new Error('resync failed'); },
};
jail.setDiscord(discord);

const person = (citizenId, robloxId, job) => ({ citizenId, robloxId, name: `Person ${citizenId}`, job });
const account = (robloxId) => ({ accountId: `acc_${robloxId}`, roblox: { id: robloxId }, discord: { id: `d_${robloxId}` } });

function createDb() {
  refuse = false;
  loseReply = false;
  resyncFails = false;
  joined.clear();
  members.clear();
  members.set('d_crook', false);
  members.set('d_cop', false);
  return createMemoryDb({
    characters: [person('1', 'chief', { name: 'police', grade: 8 }), person('2', 'cop', { name: 'police', grade: 1 }), person('3', 'crook', { name: 'unemployed' })],
    accounts: [account('crook'), account('cop'), account('chief')],
  });
}

const act = (db, event, data, who = 'chief') => handleMdtAction(db, who, event, data, { account: account(who) });
const jailIt = async (db, citizenId, months) => {
  const result = await act(db, 'sendToJail', { citizenId, sentence: months });
  assert.strictEqual(result.status, 200, JSON.stringify(result.body));
  return result.body;
};
const later = (minutes) => new Date(Date.now() + minutes * 60_000);
const records = (db) => db.docs('mdt_jail_records');

async function runTests() {
  console.log('--- Running Jail Tests ---');
  let db = createDb();
  await jailIt(db, '3', 20);
  assert.strictEqual(members.get('d_crook'), true);
  assert.ok(records(db)[0].releaseAt - records(db)[0].createdAt === 20 * 60_000, 'a month is a minute');
  assert.ok(await jail.isJailed(db, 'crook'));
  assert.ok(!(await jail.isJailed(db, 'crook', later(21))));
  await jail.sweep(db, later(10));
  assert.strictEqual(members.get('d_crook'), true);
  await jail.sweep(db, later(21));
  assert.strictEqual(members.get('d_crook'), false);
  assert.strictEqual(records(db)[0].roleStatus, 'removed');
  console.log('✓ Jail, then release on time');

  db = createDb();
  refuse = true;
  assert.match((await jailIt(db, '3', 20)).message, /not added/);
  await jail.sweep(db, later(1));
  assert.ok(await jail.isJailed(db, 'crook'), 'a refused role is not a release');
  refuse = false;
  await jail.sweep(db, later(2));
  assert.strictEqual(members.get('d_crook'), true);
  refuse = true;
  await jail.sweep(db, later(21));
  assert.strictEqual(records(db)[0].roleStatus, 'failed');
  refuse = false;
  await jail.sweep(db, later(22));
  assert.strictEqual(members.get('d_crook'), false);
  console.log('✓ Discord refusals are retried');

  db = createDb();
  await jailIt(db, '3', 20);
  members.set('d_crook', false);
  await jail.sweep(db, later(1));
  assert.ok(!(await jail.isJailed(db, 'crook')));
  assert.strictEqual(members.get('d_crook'), false);
  console.log('✓ Removing the role ends the sentence early');

  db = createDb();
  members.set('d_crook', true); // given by hand
  await jailIt(db, '3', 5);
  await jail.sweep(db, later(6));
  assert.strictEqual(members.get('d_crook'), true);
  console.log('✓ A hand-given role is never taken off');

  db = createDb();
  await jailIt(db, '3', 5);
  await jailIt(db, '3', 30);
  await jail.sweep(db, later(6));
  assert.strictEqual(members.get('d_crook'), true);
  await jail.sweep(db, later(31));
  assert.strictEqual(members.get('d_crook'), false);
  console.log('✓ Overlapping sentences share one role');

  db = createDb();
  assert.strictEqual((await act(db, 'sendToJail', { citizenId: '1', sentence: 5 })).body.error, 'self_sentence');
  await jailIt(db, '2', 5);
  const officer = db.docs('characters')[1];
  const who = { account: { ...account('cop'), jailed: await jail.isJailed(db, 'cop') } };
  const refused = await handleMdtAction(db, 'cop', 'getCitizens', {}, who);
  assert.strictEqual(refused.status, 403);
  const { getPermissionConfig } = require('../src/services/permissions/store');
  const config = await getPermissionConfig(db);
  for (const acc of [{ jailed: true }, { discordSync: { flags: ['jailed'] } }]) {
    const perms = effectivePermissions(config, { account: acc, character: officer });
    for (const key of ['mdt.read', 'police.powers', 'fines.issue', 'phone.call']) assert.ok(!hasPermission(perms, key), key);
  }
  const free = await handleMdtAction(db, 'cop', 'getCitizens', {}, { account: account('cop') });
  assert.strictEqual(free.status, 200);
  console.log('✓ A jailed officer loses the MDT');

  db = createDb();
  const charge = { code: 'P-1', label: 'Theft', type: 'felony', category: 'Property', fine: 100, time: 5 };
  assert.strictEqual((await act(db, 'addCharge', charge, 'cop')).status, 403);
  assert.strictEqual((await act(db, 'addCharge', charge)).status, 200);
  assert.strictEqual((await act(db, 'addCharge', charge)).body.error, 'code_taken');
  assert.strictEqual((await act(db, 'addCharge', { ...charge, code: 'P-2', type: 'x' })).status, 400);
  assert.strictEqual((await act(db, 'updateCharge', { ...charge, newCode: 'P-9', fine: 200 })).status, 200);
  assert.deepStrictEqual((await act(db, 'getCharges', {}, 'cop')).body.map((c) => [c.code, c.fine]), [['P-9', 200]]);
  assert.deepStrictEqual((await act(db, 'getChargeCategories', {})).body, ['Property']);
  await db.collection('mdt_reports').insertOne({ reportId: '7', createdAt: new Date(), charges: [{ citizenId: '3', charge: 'Theft', count: 2, fine: 200, time: 5 }] });
  const [row] = (await act(db, 'getCitizenCharges', { citizenid: '3' })).body.charges;
  assert.deepStrictEqual([row.charge, row.count, row.total_fine, row.total_time, row.charge_class], ['Theft', 2, 400, 10, 'felony']);
  assert.strictEqual((await act(db, 'deleteCharge', { code: 'P-9' })).body.inUse, true);
  assert.strictEqual((await act(db, 'deleteCharge', { code: 'P-9', force: true })).status, 200);
  assert.deepStrictEqual((await act(db, 'getCharges', {})).body, []);
  console.log('✓ Penal code and citizen charges');

  db = createDb();
  loseReply = true;
  await jailIt(db, '3', 5);
  loseReply = false;
  await jail.sweep(db, later(1));
  await jail.sweep(db, later(6));
  assert.strictEqual(members.get('d_crook'), false, 'a role added with a lost reply is still ours');
  console.log('✓ A lost reply on add is still removed at release');

  for (const seenGone of [true, false]) {
    db = createDb();
    await jailIt(db, '3', 20);
    members.delete('d_crook');
    if (seenGone) await jail.sweep(db, later(1));
    members.set('d_crook', false);
    joined.set('d_crook', later(2));
    await jail.sweep(db, later(3));
    assert.ok(await jail.isJailed(db, 'crook'), 'leaving is not a release');
    assert.strictEqual(members.get('d_crook'), true);
    members.set('d_crook', false); // and staff can still release afterwards
    await jail.sweep(db, later(4));
    assert.ok(!(await jail.isJailed(db, 'crook', later(4))));
  }
  console.log('✓ Leaving and rejoining does not end a sentence');

  db = createDb();
  await jailIt(db, '3', 5);
  resyncFails = true;
  await jail.sweep(db, later(6));
  members.set('d_crook', true); // given by hand after the removal
  resyncFails = false;
  await jail.sweep(db, later(7));
  assert.strictEqual(members.get('d_crook'), true);
  assert.strictEqual(records(db)[0].roleStatus, 'removed');
  console.log('✓ A retry after release leaves a hand-given role alone');

  db = createDb();
  let release;
  hang = new Promise((resolve) => { release = resolve; });
  const ended = [];
  jail.onSentence((id) => ended.push(id));
  const slow = jail.sentence(db, { citizen: person('3', 'crook'), months: 5, reportId: '1', officer: 'x' });
  const second = jail.sentence(db, { citizen: person('2', 'cop'), months: 5, reportId: '2', officer: 'x' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok((await jail.isJailed(db, 'crook')) && (await jail.isJailed(db, 'cop')), 'blocked before Discord answers');
  assert.deepStrictEqual(ended, ['crook', 'cop']);
  assert.strictEqual((await slow).roleStatus, 'pending');
  await second;
  release();
  hang = null;
  await jail.sweep(db, later(1));
  assert.ok(members.get('d_crook') && members.get('d_cop'));
  console.log('✓ A hanging Discord does not delay the app block');
  console.log('--- All jail tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Jail tests failed:', err);
  process.exit(1);
});
