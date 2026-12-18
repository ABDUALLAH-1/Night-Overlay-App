// ============================================================
// Night Town API - Dashboard edit guards (QA escalation suite)
// docs/ROLES-PERMISSIONS.md sections 2.5 and 11: no one but the Owner can
// give a key they don't hold, edit a rank at or above their level, or reach
// those powers another way (a Discord mapping, moving keys between grades).
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');
const admin = require('../src/services/adminConfig');
const engine = require('../src/services/permissions/engine');
const store = require('../src/services/permissions/store');
const defaults = require('../src/seeds/rolesData');

const config = store.defaultConfig();
const permsOf = (staffRank, character = null) => engine.effectivePermissions(config, { account: { staffRank }, character });
const HM = permsOf('head_management');
const OWNER = permsOf('owner');
const actor = { accountId: 'acc_actor' };
const roles = [{ id: '700001', name: 'Role A' }, { id: '700002', name: 'Role B' }];

function freshDb() {
  return createMemoryDb({
    staff_ranks: structuredClone(defaults.STAFF_RANKS),
    jobs: structuredClone(defaults.JOBS),
    gangs: structuredClone(defaults.GANGS),
    role_mappings: [{ discordRoleId: '700002', discordRoleName: 'Role B', type: 'staff_rank', target: { rankId: 'owner' }, status: 'mapped' }],
  });
}
const rank = (db, perms, rankId, body) => admin.updateStaffRank(db, { perms, actor, rankId, body });
const job = (db, perms, id, body) => admin.updateGroup(db, { perms, actor, kind: 'job', id, body });
const gang = (db, perms, id, body) => admin.updateGroup(db, { perms, actor, kind: 'gang', id, body });
const map = (db, perms, discordRoleId, body) => admin.updateRoleMapping(db, { perms, actor, config, roles, discordRoleId, body });
const policeGrades = () => structuredClone(defaults.JOBS.find((j) => j.jobId === 'police').grades);

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

(async () => {
  console.log('--- Running Dashboard Escalation Tests ---');

  await test('Ranks: nothing at or above your level, nothing you do not hold, never *', async () => {
    const db = freshDb();
    assert.strictEqual((await rank(db, HM, 'head_management', { permissions: ['admin.roles.edit'] })).status, 403, 'own rank');
    assert.strictEqual((await rank(db, HM, 'owner', { label: 'Me' })).status, 403, 'the Owner rank');
    assert.strictEqual((await rank(db, HM, 'supervisor', { level: 90 })).status, 403, 'raise a rank to your level');
    assert.strictEqual((await rank(db, HM, 'supervisor', { level: 95 })).status, 403, 'raise a rank above you');
    assert.strictEqual((await rank(db, HM, 'new_rank', { label: 'X', level: 99 })).status, 403, 'create a rank above you');
    assert.strictEqual((await rank(db, HM, 'supervisor', { permissions: ['*'] })).status, 400);
    assert.strictEqual((await rank(db, HM, 'helper', { permissions: ['police.powers'] })).status, 403, 'a key HM does not hold');
    assert.strictEqual((await rank(db, HM, 'helper', { permissions: ['admin.*'] })).status, 403, 'a wildcard HM does not hold');
    assert.strictEqual((await rank(db, HM, 'helper', { permissions: ['admin.dashboard', 'money.adjust'] })).status, 200, 'a key HM holds');
    assert.strictEqual((await rank(db, permsOf('supervisor'), 'helper', { permissions: ['admin.dashboard'] })).status, 200, 'below your level');
    assert.strictEqual((await rank(db, OWNER, 'head_management', { permissions: ['police.powers'] })).status, 200, 'the Owner can change anything');
    assert.ok(db.docs('admin_audit').length >= 3, 'changes are audited');
  });

  await test('Jobs and gangs: no key you do not hold, added or moved', async () => {
    const db = freshDb();
    const added = policeGrades();
    added[1].permissions.push('money.adjust', 'admin.ban');
    assert.strictEqual((await job(db, permsOf('supervisor'), 'police', { grades: added })).status, 403, 'adding money.adjust');
    // Moving keys that already exist in the job to a lower grade gives them to
    // every officer at that grade, including the editor's own character.
    const moved = policeGrades();
    moved[1].permissions.push('jobs.assign.law_enforcement', 'police.supervise', 'mdt.warrant.issue');
    assert.strictEqual((await job(db, HM, 'police', { grades: moved })).status, 403, 'moving boss keys down to Officer');
    const units = structuredClone(defaults.JOBS.find((j) => j.jobId === 'police').units);
    units.find((u) => u.unitId === 'dispatch').permissions.push('ia.investigate');
    assert.strictEqual((await job(db, HM, 'police', { units })).status, 403, 'moving a lead key into a plain unit');
    const gangGrades = structuredClone(defaults.GANGS[0].grades);
    gangGrades[0].permissions.push('gang.manage');
    assert.strictEqual((await gang(db, HM, 'grove_street', { grades: gangGrades })).status, 403, 'moving gang.manage to members');
    const removed = policeGrades();
    removed[1].permissions = removed[1].permissions.filter((k) => k !== 'fines.issue');
    assert.strictEqual((await job(db, HM, 'police', { grades: removed })).status, 200, 'taking keys away is allowed');
    assert.strictEqual((await job(db, OWNER, 'police', { grades: moved })).status, 200, 'the Owner can');
  });

  await test('Discord mappings: no rank, job, unit, gang, item or key above what you hold', async () => {
    const db = freshDb();
    const refuse = async (body, why) => assert.strictEqual((await map(db, HM, '700001', body)).status, 403, why);
    await refuse({ type: 'staff_rank', target: { rankId: 'head_management' } }, 'your own rank');
    await refuse({ type: 'staff_rank', target: { rankId: 'owner' } }, 'the Owner rank');
    await refuse({ type: 'staff_function', target: { permissions: ['police.powers'] } }, 'a key you do not hold');
    await refuse({ type: 'badge', target: { badge: 'x', permissions: ['police.powers'] } }, 'a badge with a key you do not hold');
    await refuse({ type: 'job_grade', target: { jobId: 'police', grade: 10 } }, 'Chief of Police gives keys HM does not hold');
    await refuse({ type: 'job_unit', target: { jobId: 'police', unitId: 'internal_affairs', lead: true } }, 'IA lead gives ia.investigate');
    await refuse({ type: 'licence', target: { licence: 'bar', jobId: 'police', grade: 10 } }, 'a licence that also gives a police job');
    assert.strictEqual((await map(db, HM, '700002', { type: 'badge', target: { badge: 'x' } })).status, 403, 'taking a role off the Owner rank');
    assert.strictEqual((await map(db, HM, '700001', { type: 'staff_rank', target: { rankId: 'supervisor' } })).status, 200, 'a rank below yours');
    assert.strictEqual((await map(db, OWNER, '700001', { type: 'job_grade', target: { jobId: 'police', grade: 10 } })).status, 200, 'the Owner can');
  });

  await test('Discord mappings: a modifier cannot strike ranks at or above yours', async () => {
    const db = freshDb();
    db.docs('role_mappings').push({ discordRoleId: '700001', discordRoleName: 'Role A', type: 'staff_rank', target: { rankId: 'head_management' }, status: 'mapped' });
    // Turning a role that HM's peers hold into "Fired From Management" drops their rank.
    const res = await map(db, HM, '700001', { type: 'modifier', target: { dropStaffRank: true, deny: ['admin.*'] } });
    assert.strictEqual(res.status, 403, 'repurposing a peer rank role');
  });

  console.log(`\n${passed} dashboard escalation tests passed.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
