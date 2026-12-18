// ============================================================
// Night Town API - Player actions, boss menu and job assignment (QA)
// docs/ROLES-PERMISSIONS.md sections 1 and 2.5: a boss sets grades only
// below their own, nobody changes their own grade or gives themselves a job,
// no one acts on staff at or above their rank, and nobody hands out keys
// (through a job, grade or unit) that they don't hold themselves.
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');
const ap = require('../src/services/adminPlayers');
const engine = require('../src/services/permissions/engine');
const store = require('../src/services/permissions/store');

const config = store.defaultConfig();

function freshDb() {
  return createMemoryDb({
    characters: [
      { citizenId: '1', robloxId: 'r1', job: { name: 'police', grade: 9 }, bank: 100 },
      { citizenId: '2', robloxId: 'r2', job: { name: 'police', grade: 3 }, bank: 100 },
      { citizenId: '3', robloxId: 'r3', job: { name: 'unemployed', grade: 0 }, bank: 100 },
      { citizenId: '4', robloxId: 'r4', job: { name: 'police', grade: 10 }, bank: 100 },
      { citizenId: '5', robloxId: 'r5', job: { name: 'police', grade: 7 }, bank: 100 },
      { citizenId: '6', robloxId: 'r6', job: { name: 'unemployed', grade: 0 }, bank: 100 },
    ],
    accounts: [
      { accountId: 'a1', roblox: { id: 'r1' } },
      { accountId: 'a2', roblox: { id: 'r2' } },
      { accountId: 'a3', roblox: { id: 'r3' }, staffRank: 'supervisor' },
      { accountId: 'a4', roblox: { id: 'r4' } },
      { accountId: 'a5', roblox: { id: 'r5' } },
      { accountId: 'a6', roblox: { id: 'r6' }, staffRank: 'head_management' },
    ],
  });
}
const charOf = (db, id) => db.docs('characters').find((c) => c.citizenId === id);
function ctxFor(db, accountId, citizenId) {
  const account = db.docs('accounts').find((a) => a.accountId === accountId);
  const character = citizenId ? charOf(db, citizenId) : null;
  return { config, perms: engine.effectivePermissions(config, { account, character }), actor: account, character, ownerDiscordIds: [] };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

(async () => {
  console.log('--- Running Player Action Escalation Tests ---');

  await test('A boss sets grades only below their own, and never their own', async () => {
    const db = freshDb();
    const lspdChief = ctxFor(db, 'a5', '5'); // grade 7, boss with jobs.assign.own
    assert.strictEqual((await ap.setMember(db, lspdChief, { jobId: 'police', citizenId: '2', body: { grade: 6 } })).status, 200, 'below their own');
    assert.strictEqual((await ap.setMember(db, lspdChief, { jobId: 'police', citizenId: '2', body: { grade: 7 } })).status, 403, 'their own grade');
    assert.strictEqual((await ap.setMember(db, lspdChief, { jobId: 'police', citizenId: '5', body: { grade: 6 } })).status, 400, 'themselves');
    assert.strictEqual((await ap.setMember(db, lspdChief, { jobId: 'police', citizenId: '1', body: { grade: 1 } })).status, 403, 'someone above them');
  });

  await test('Chiefs with law-enforcement powers still cannot raise themselves or others to their grade', async () => {
    const db = freshDb();
    const deputyChief = ctxFor(db, 'a1', '1'); // grade 9: jobs.assign.law_enforcement
    assert.notStrictEqual((await ap.setMember(db, deputyChief, { jobId: 'police', citizenId: '1', body: { grade: 10 } })).status, 200, 'promoting themselves');
    assert.strictEqual(charOf(db, '1').job.grade, 9);
    assert.notStrictEqual((await ap.setMember(db, deputyChief, { jobId: 'police', citizenId: '2', body: { grade: 10 } })).status, 200, 'promoting someone above themselves');
    assert.notStrictEqual((await ap.setMember(db, deputyChief, { jobId: 'police', citizenId: '2', body: { grade: 9 } })).status, 200, 'promoting someone to their own grade');
    assert.notStrictEqual((await ap.setMember(db, deputyChief, { jobId: 'police', citizenId: '4', body: { grade: null } })).status, 200, 'firing the Chief above them');
    assert.strictEqual(charOf(db, '4').job.grade, 10);
    assert.strictEqual((await ap.setMember(db, deputyChief, { jobId: 'sheriff', citizenId: '6', body: { grade: 1 } })).status, 200, 'hiring into the sheriff below their grade');
  });

  await test('Staff cannot give their own characters a job or gang', async () => {
    const db = freshDb();
    const supervisor = ctxFor(db, 'a3', '3');
    const res = await ap.assignGroup(db, supervisor, { citizenId: '3', kind: 'job', body: { jobId: 'police', grade: 10, reason: 'testing it' } });
    assert.notStrictEqual(res.status, 200, 'a supervisor making themselves Chief of Police');
    assert.strictEqual(charOf(db, '3').job.name, 'unemployed');
    const gang = await ap.assignGroup(db, supervisor, { citizenId: '3', kind: 'gang', body: { gangId: 'mundo', grade: 2, reason: 'testing it' } });
    assert.notStrictEqual(gang.status, 200, 'or a gang boss');
  });

  await test('Job assignment cannot hand out keys the assigner does not hold', async () => {
    const db = freshDb();
    const supervisor = ctxFor(db, 'a3', null);
    const chief = await ap.assignGroup(db, supervisor, { citizenId: '6', kind: 'job', body: { jobId: 'police', grade: 10, reason: 'new chief' } });
    assert.strictEqual(chief.status, 403, 'Chief of Police gives police.powers and jobs.assign.law_enforcement');
    const ia = await ap.assignGroup(db, supervisor, { citizenId: '2', kind: 'job', body: { jobId: 'police', grade: 3, units: [{ unitId: 'internal_affairs', lead: true }], reason: 'ia lead' } });
    assert.strictEqual(ia.status, 403, 'IA lead gives ia.investigate');
    const owner = { ...supervisor, perms: engine.effectivePermissions(config, { account: { staffRank: 'owner' } }) };
    assert.strictEqual((await ap.assignGroup(db, owner, { citizenId: '6', kind: 'job', body: { jobId: 'police', grade: 10, reason: 'new chief' } })).status, 200, 'the Owner can');
  });

  await test('Moderation: never on staff at or above you, never yourself, always with a reason', async () => {
    const db = freshDb();
    const supervisor = ctxFor(db, 'a3', null);
    assert.strictEqual((await ap.moderate(db, supervisor, { accountId: 'a6', action: 'ban', body: { reason: 'abuse of power' } })).status, 403, 'banning Head Management');
    assert.strictEqual((await ap.moderate(db, supervisor, { accountId: 'a3', action: 'ban', body: { reason: 'myself' } })).status, 400, 'banning yourself');
    assert.strictEqual((await ap.moderate(db, supervisor, { accountId: 'a2', action: 'ban', body: { reason: '' } })).status, 400, 'no reason');
    assert.strictEqual((await ap.moderate(db, supervisor, { accountId: 'a2', action: 'ban', body: { reason: 'rdm', days: -1 } })).status, 400, 'negative ban length');
    assert.strictEqual(db.docs('accounts').find((a) => a.accountId === 'a2').status, undefined, 'nothing was written');
  });

  await test('Money: whole amounts only, never below zero, always with a reason', async () => {
    const db = freshDb();
    const hm = ctxFor(db, 'a6', null);
    for (const amount of [0, 1.5, '100', -101, 100_000_001, NaN]) {
      assert.notStrictEqual((await ap.adjustMoney(db, hm, { citizenId: '2', body: { account: 'bank', amount, reason: 'fix' } })).status, 200, `amount ${amount}`);
    }
    assert.strictEqual((await ap.adjustMoney(db, hm, { citizenId: '2', body: { account: 'bank', amount: 5 } })).status, 400, 'no reason');
    assert.strictEqual((await ap.adjustMoney(db, hm, { citizenId: '2', body: { account: '$set', amount: 5, reason: 'fix' } })).status, 400, 'a forged field');
    assert.strictEqual(charOf(db, '2').bank, 100);
  });

  console.log(`\n${passed} player action escalation tests passed.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
