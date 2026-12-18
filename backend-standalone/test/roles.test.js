// ============================================================
// Night Town API - Roles and permissions data tests (database step 1)
// The seed is consistent, seeding never overwrites the owner's edits,
// Discord roles are matched safely, and M5 sets staff ranks once.
// ============================================================

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');
const { STAFF_RANKS, JOBS, GANGS, ITEMS, ROLE_MAPPINGS, MAPPING_TYPES } = require('../src/seeds/rolesData');
const { ensureSeeds, seedRoleMappings, matchRoles } = require('../src/seeds');
const { INDEXES, VALIDATORS } = require('../src/schema');
const m5 = require('../scripts/migrations/m5-staff-ranks-and-checks');

const KEY = /^(\*|[a-z0-9_]+(\.([a-z0-9_]+|\*))*)$/;

async function runTests() {
  console.log('--- Running Roles Data Tests ---');

  {
    const unique = (list, key) => assert.strictEqual(new Set(list.map((x) => x[key])).size, list.length, `${key} is unique`);
    unique(STAFF_RANKS, 'rankId');
    unique(STAFF_RANKS, 'level');
    unique(JOBS, 'jobId');
    unique(GANGS, 'gangId');
    unique(ITEMS, 'itemId');
    unique(ROLE_MAPPINGS, 'discordRoleName');
    const keys = [
      ...STAFF_RANKS.flatMap((r) => r.permissions),
      ...[...JOBS, ...GANGS].flatMap((j) => j.grades.flatMap((g) => g.permissions)),
      ...JOBS.flatMap((j) => j.units.flatMap((u) => [...u.permissions, ...u.leadPermissions])),
      ...ROLE_MAPPINGS.flatMap((r) => [...(r.target.permissions || []), ...(r.target.deny || [])]),
    ];
    for (const key of keys) assert.match(key, KEY, `permission key ${key}`);
    for (const job of [...JOBS, ...GANGS]) {
      job.grades.forEach((g, i) => assert.strictEqual(g.grade, i, `${job.jobId || job.gangId} grades run 0..n`));
    }
    assert.ok(STAFF_RANKS.find((r) => r.rankId === 'owner').permissions.includes('*'));
    console.log('✓ Seed ranks, jobs, gangs and items are consistent');
  }

  {
    const ranks = new Set(STAFF_RANKS.map((r) => r.rankId));
    const jobs = new Map(JOBS.map((j) => [j.jobId, j]));
    const gangs = new Map(GANGS.map((g) => [g.gangId, g]));
    const items = new Set(ITEMS.map((i) => i.itemId));
    for (const { discordRoleName: name, type, target } of ROLE_MAPPINGS) {
      assert.ok(MAPPING_TYPES.includes(type), `${name}: type ${type}`);
      if (type === 'staff_rank') assert.ok(ranks.has(target.rankId), `${name}: rank`);
      if (type === 'job_grade' || (type === 'licence' && target.jobId)) {
        assert.ok(jobs.get(target.jobId)?.grades.some((g) => g.grade === target.grade), `${name}: job grade`);
      }
      if (type === 'job_unit') {
        const holders = target.jobId ? [jobs.get(target.jobId)] : JOBS.filter((j) => j.category === target.jobCategory);
        assert.ok(holders.length && holders.every((j) => j?.units.some((u) => u.unitId === target.unitId)), `${name}: unit`);
      }
      if (type === 'gang_grade') assert.ok(gangs.get(target.gangId)?.grades.some((g) => g.grade === target.grade), `${name}: gang grade`);
      if (type === 'entitlement' && target.kind === 'item') assert.ok(items.has(target.itemId), `${name}: item`);
      if (type === 'modifier') assert.ok(Array.isArray(target.deny), `${name}: deny list`);
    }
    assert.ok(ROLE_MAPPINGS.length >= 140);
    console.log(`✓ All ${ROLE_MAPPINGS.length} role mappings point at a real rank, job, unit, gang or item`);
  }

  {
    for (const name of ['staff_ranks', 'jobs', 'gangs', 'role_mappings', 'entitlement_grants', 'items', 'admin_audit']) {
      assert.ok(INDEXES[name]?.length, `${name} has indexes`);
      assert.ok(VALIDATORS[name], `${name} has a validator`);
    }
    const roleId = INDEXES.role_mappings.find(([k]) => 'discordRoleId' in k)[1];
    assert.deepStrictEqual(roleId.partialFilterExpression, { discordRoleId: { $type: 'string' } }, 'unmatched rows (null id) do not collide');
    console.log('✓ New collections have indexes and validators');
  }

  {
    const db = createMemoryDb({ jobs: [{ jobId: 'police', label: 'Edited by the owner', grades: [] }] });
    const added = await ensureSeeds(db);
    assert.deepStrictEqual(added, { staff_ranks: STAFF_RANKS.length, jobs: JOBS.length - 1, gangs: GANGS.length, items: ITEMS.length });
    assert.strictEqual(db.docs('jobs').find((j) => j.jobId === 'police').label, 'Edited by the owner');
    assert.deepStrictEqual(await ensureSeeds(db), { staff_ranks: 0, jobs: 0, gangs: 0, items: 0 });
    console.log('✓ Seeding inserts only what is missing and keeps the owner’s edits');
  }

  {
    const roles = [
      { id: '1', name: '👮🏻〡Police Chief' },
      { id: '2', name: 'ᴺᵀ admin' },
      { id: '3', name: '👮〡Trainer' },
      { id: '4', name: '🌟〡Trainer' },
      { id: '5', name: 'ᴺᵀ  Head Moderater' },
    ];
    assert.deepStrictEqual(matchRoles('👮🏻〡Police Chief', roles).map((r) => r.id), ['1'], 'exact');
    assert.deepStrictEqual(matchRoles('ᴺᵀ Admin', roles).map((r) => r.id), ['2'], 'case');
    assert.deepStrictEqual(matchRoles('👮🏻〡Trainer', roles).map((r) => r.id), ['3'], 'skin tone ignored, emoji kept');
    assert.deepStrictEqual(matchRoles('ᴺᵀ Head Moderater', roles).map((r) => r.id), ['5'], 'spaces');
    assert.deepStrictEqual(matchRoles('🎖〡Dispatch', roles), [], 'missing');

    const db = createMemoryDb();
    const first = await seedRoleMappings(db, roles);
    assert.strictEqual(first.mapped, 5);
    assert.strictEqual(first.unmatched, ROLE_MAPPINGS.length - 5);
    const chief = db.docs('role_mappings').find((r) => r.discordRoleId === '1');
    assert.deepStrictEqual([chief.type, chief.target, chief.status], ['job_grade', { jobId: 'police', grade: 10 }, 'mapped']);

    // The owner edits a mapping; a re-seed leaves it, and a role created
    // later on Discord gets its id.
    await db.collection('role_mappings').updateOne({ discordRoleId: '1' }, { $set: { target: { jobId: 'police', grade: 9 }, updatedBy: 'owner' } });
    const again = await seedRoleMappings(db, [...roles, { id: '6', name: '🎖〡Dispatch' }]);
    assert.deepStrictEqual([again.mapped, again.unmatched], [1, 0]);
    assert.strictEqual(db.docs('role_mappings').find((r) => r.discordRoleId === '1').target.grade, 9);
    const dispatch = db.docs('role_mappings').filter((r) => r.seedName === '🎖〡Dispatch');
    assert.deepStrictEqual(dispatch.map((r) => [r.discordRoleId, r.status]), [['6', 'mapped']]);
    assert.strictEqual(db.docs('role_mappings').length, ROLE_MAPPINGS.length);
    console.log('✓ Discord roles are matched by name once; edits survive a re-seed');
  }

  {
    assert.deepStrictEqual(
      [m5.rankFromRoles(['player', 'admin', 'staff']), m5.rankFromRoles(['staff']), m5.rankFromRoles(['Staff']), m5.rankFromRoles([' ADMIN ']), m5.rankFromRoles(['player']), m5.rankFromRoles(undefined)],
      ['admin', 'admin', 'admin', 'admin', 'player', 'player']
    );
    const db = createMemoryDb({
      accounts: [
        { accountId: 'a1', roles: ['player', 'admin'] },
        { accountId: 'a2', roles: ['player', 'staff'] },
        { accountId: 'a3', roles: ['player'] },
        { accountId: 'a4', roles: ['player'], staffRank: 'owner' },
      ],
      characters: [
        { citizenId: '101', job: { name: 'police', grade: 1 } },
        { citizenId: '102', job: { name: 'highway_patrol', grade: 1 } },
        { citizenId: '103', job: { name: 'unemployed', grade: 1 } },
        { citizenId: '104' },
      ],
      inventories: [{ citizenId: '101', items: [{ name: 'water', count: 2 }, { name: 'golden_gun', count: 1 }, null] }],
    });
    const result = await m5.plan(db);
    assert.deepStrictEqual(result.ranks.map((r) => [r.accountId, r.staffRank]), [['a1', 'admin'], ['a2', 'admin'], ['a3', 'player']]);
    assert.deepStrictEqual(result.jobIssues.map((i) => i.citizenId), ['102', '103']);
    assert.deepStrictEqual(result.unknownItems, { golden_gun: { count: 1, citizenIds: ['101'] } });
    assert.match(m5.describe(result), /accounts to get a staffRank: 3/);
    assert.strictEqual((await m5.touched(db, result)).accounts.length, 3);
    assert.deepStrictEqual(await m5.apply(db, result), { staffRankSet: 3, jobIssuesReported: 2, unknownItemsReported: 1 });
    assert.strictEqual(db.docs('accounts').find((a) => a.accountId === 'a4').staffRank, 'owner', 'an existing rank is kept');
    assert.deepStrictEqual(db.docs('accounts')[0].roles, ['player', 'admin'], 'roles stays for now');
    assert.strictEqual(db.docs('inventories')[0].items[1].name, 'golden_gun', 'reports change nothing');
    assert.strictEqual((await m5.plan(db)).ranks.length, 0);
    console.log('✓ M5 sets staff ranks once and only reports jobs and items');
  }

  console.log('--- All roles data tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Roles data tests failed:', err);
  process.exit(1);
});
