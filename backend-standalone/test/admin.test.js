// ============================================================
// Night Town API - Owner dashboard configuration: escalation guards,
// audit, live effect, role mappings and the routes
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const express = require('express');
const { createMemoryDb } = require('./helpers/memoryDb');

let db;
const dbModule = require('../src/db');
dbModule.getDb = () => db;
dbModule.getNightbotDb = () => null;

const auth = require('../src/middleware/auth');
auth.requireAuth = (req, res, next) => {
  const rank = req.headers['x-test-rank'];
  if (!rank) return res.status(401).json({ error: 'unauthorized' });
  req.account = { accountId: `acc_${rank}`, staffRank: rank, roblox: { id: 'r9' } };
  req.robloxUser = { id: 'r9' };
  next();
};

const engine = require('../src/services/permissions/engine');
const store = require('../src/services/permissions/store');
const { ensureSeeds } = require('../src/seeds');
const admin = require('../src/services/adminConfig');
const adminRoutes = require('../src/routes/admin');

async function freshDb() {
  db = createMemoryDb({ sessions: [{ sessionId: 's1', accountId: 'a1', revokedAt: null, expiresAt: new Date(Date.now() + 1e6) }] });
  await ensureSeeds(db);
  store.clearPermissionCache();
  return db;
}

async function permsOf(staffRank) {
  const config = await store.getPermissionConfig(db, {}, { fresh: true });
  return engine.effectivePermissions(config, { account: { staffRank } });
}
const actor = (rank) => ({ accountId: `acc_${rank}` });

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

(async () => {
  await test('Ranks: Owner edits any rank; the change applies at once and is audited', async () => {
    await freshDb();
    const perms = await permsOf('owner');
    const res = await admin.updateStaffRank(db, { perms, actor: actor('owner'), rankId: 'moderator', body: { permissions: ['server.command.basic', 'admin.players.view', 'server.command.police'], reason: 'mods run police commands' } });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.ok(engine.hasPermission(await permsOf('moderator'), 'server.command.police'), 'live: the next check sees it');
    const audit = db.docs('admin_audit');
    assert.strictEqual(audit.length, 1);
    assert.strictEqual(audit[0].action, 'staff_rank_updated');
    assert.strictEqual(audit[0].actor.accountId, 'acc_owner');
    assert.strictEqual(audit[0].reason, 'mods run police commands');
    assert.ok(!audit[0].before.permissions.includes('server.command.police'));
    assert.ok(audit[0].after.permissions.includes('server.command.police'));
  });

  await test('Ranks: no editing your own rank or above, no moving a rank up to yours, no keys you lack', async () => {
    await freshDb();
    const hm = await permsOf('head_management');
    const edit = (rankId, body) => admin.updateStaffRank(db, { perms: hm, actor: actor('hm'), rankId, body });
    assert.strictEqual((await edit('moderator', { permissions: ['*'] })).body.error, 'invalid_permissions', 'only the Owner holds *');
    assert.strictEqual((await edit('head_management', { label: 'Boss' })).body.error, 'rank_too_high', 'own rank is read only');
    assert.strictEqual((await edit('owner', { label: 'x' })).body.error, 'rank_locked');
    assert.strictEqual((await edit('supervisor', { level: 95 })).body.error, 'rank_too_high', 'cannot lift a rank to or above yours');
    assert.strictEqual((await edit('new_rank', { label: 'New', level: 90 })).body.error, 'rank_too_high');
    const notHeld = await edit('moderator', { permissions: ['admin.players.view', 'dev.tools'] });
    assert.strictEqual(notHeld.status, 403);
    assert.deepStrictEqual(notHeld.body.permissions, ['dev.tools']);
    assert.strictEqual((await edit('moderator', { permissions: ['Admin.Ban'] })).body.error, 'invalid_permissions');
    // Allowed: a lower rank, with keys Head Management holds.
    const okRes = await edit('moderator', { permissions: ['admin.players.view', 'server.command.basic', 'admin.kick'] });
    assert.strictEqual(okRes.status, 200, JSON.stringify(okRes.body));
    // Keys already on the rank may stay even if the editor lacks them.
    const supervisor = await permsOf('supervisor');
    await admin.updateStaffRank(db, { perms: await permsOf('owner'), actor: actor('owner'), rankId: 'helper', body: { permissions: ['admin.dashboard', 'dev.tools'] } });
    const keep = await admin.updateStaffRank(db, { perms: supervisor, actor: actor('sup'), rankId: 'helper', body: { label: 'Helper+', permissions: ['admin.dashboard', 'dev.tools'] } });
    assert.strictEqual(keep.status, 200, 'keeping a key is not giving it');
  });

  await test('Jobs and gangs: grades and units are checked; keys must be held', async () => {
    await freshDb();
    const owner = await permsOf('owner');
    const res = await admin.updateGroup(db, { perms: owner, actor: actor('owner'), kind: 'job', id: 'police', body: {
      grades: [
        { grade: 0, id: 'cadet', label: 'Cadet', permissions: ['mdt.read'] },
        { grade: 1, id: 'officer', label: 'Officer', salary: 500, permissions: ['police.powers', 'mdt.read', 'mdt.write', 'server.command.police'] },
      ],
    } });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.job.units.length > 0, true, 'units kept when not sent');
    const officer = engine.effectivePermissions(await store.getPermissionConfig(db, {}, { fresh: true }), { account: {}, character: { job: { name: 'police', grade: 1 } } });
    assert.ok(engine.hasPermission(officer, 'server.command.police'), 'the owner can give police commands back per grade');

    const bad = [
      { grades: [] },
      { grades: [{ grade: 1, id: 'a', label: 'A', permissions: [] }, { grade: 1, id: 'b', label: 'B', permissions: [] }] },
      { grades: [{ grade: 0, id: 'Bad Id', label: 'A', permissions: [] }] },
      { grades: [{ grade: 0, id: 'a', label: 'A', permissions: ['*'] }] },
      { category: 'mafia' },
      { units: [{ unitId: 'swat', permissions: ['bad key'] }] },
    ];
    for (const body of bad) {
      const r = await admin.updateGroup(db, { perms: owner, actor: actor('owner'), kind: 'job', id: 'police', body });
      assert.strictEqual(r.status, 400, JSON.stringify(body));
    }
    const sup = await permsOf('supervisor');
    const escalate = await admin.updateGroup(db, { perms: sup, actor: actor('sup'), kind: 'gang', id: 'mundo', body: {
      grades: [{ grade: 0, id: 'member', label: 'Member', permissions: ['gang.stash', 'admin.roles.edit'] }],
    } });
    assert.strictEqual(escalate.status, 403);
    assert.deepStrictEqual(escalate.body.permissions, ['admin.roles.edit']);

    // Moving a key down the ladder is adding it to the lower grade (QA #30).
    await freshDb();
    const hm = await permsOf('head_management');
    const police = (await store.getPermissionConfig(db, {}, { fresh: true })).jobs.find((j) => j.jobId === 'police');
    const moved = structuredClone(police.grades);
    moved.find((g) => g.grade === 1).permissions.push('jobs.assign.law_enforcement', 'police.supervise');
    moved.find((g) => g.grade === 10).permissions = moved.find((g) => g.grade === 10).permissions.filter((k) => k !== 'jobs.assign.law_enforcement');
    const down = await admin.updateGroup(db, { perms: hm, actor: actor('hm'), kind: 'job', id: 'police', body: { grades: moved } });
    assert.strictEqual(down.status, 403, 'moving keys between grades is checked per grade');
    assert.deepStrictEqual(down.body.permissions, ['jobs.assign.law_enforcement', 'police.supervise']);
    const units = structuredClone(police.units);
    units.find((u) => u.unitId === 'trainer').permissions = ['ia.investigate'];
    const unitMove = await admin.updateGroup(db, { perms: hm, actor: actor('hm'), kind: 'job', id: 'police', body: { units } });
    assert.strictEqual(unitMove.status, 403, 'and per unit');
    const kept = await admin.updateGroup(db, { perms: hm, actor: actor('hm'), kind: 'job', id: 'police', body: { label: 'LSPD' } });
    assert.strictEqual(kept.status, 200, 'a rename with every key in place is fine');
  });

  await test('Items: create and edit the catalogue', async () => {
    await freshDb();
    const res = await admin.upsertItem(db, { actor: actor('owner'), itemId: 'bandage', body: { label: 'Bandage', category: 'medical', stackable: true, maxStack: 5, usable: true } });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.item.maxStack, 5);
    const off = await admin.upsertItem(db, { actor: actor('owner'), itemId: 'bandage', body: { active: false } });
    assert.strictEqual(off.body.item.active, false);
    assert.strictEqual(off.body.item.label, 'Bandage', 'other fields kept');
    assert.strictEqual((await admin.upsertItem(db, { actor: actor('owner'), itemId: 'x', body: { label: 'X', category: 'basic', stackable: 'yes' } })).status, 400);
    assert.strictEqual((await admin.upsertItem(db, { actor: actor('owner'), itemId: 'Bad', body: { label: 'X', category: 'basic' } })).status, 400);
  });

  await test('Role mappings: live view, edits guarded by rank, resync', async () => {
    await freshDb();
    const roles = [{ id: '100001', name: 'ᴺᵀ Admin' }, { id: '100002', name: 'Brand New Role' }];
    await db.collection('role_mappings').insertOne({ discordRoleId: '100001', discordRoleName: 'ᴺᵀ Admin', type: 'staff_rank', target: { rankId: 'admin' }, status: 'mapped' });
    let config = await store.getPermissionConfig(db, {}, { fresh: true });
    const view = admin.mappingView(config, roles);
    assert.deepStrictEqual(view.unmapped, ['100002']);
    assert.strictEqual(view.roles[0].type, 'staff_rank');

    const hm = await permsOf('head_management');
    const map = (discordRoleId, body, perms = hm) => admin.updateRoleMapping(db, { perms, actor: actor('hm'), config, roles, discordRoleId, body });
    assert.strictEqual((await map('100002', { type: 'staff_rank', target: { rankId: 'owner' } })).body.error, 'rank_too_high');
    assert.strictEqual((await map('100002', { type: 'staff_rank', target: { rankId: 'head_management' } })).body.error, 'rank_too_high');
    assert.strictEqual((await map('100002', { type: 'badge', target: { badge: 'x', permissions: ['dev.tools'] } })).status, 403);
    assert.strictEqual((await map('999999', { type: 'badge', target: {} })).status, 404);
    assert.strictEqual((await map('100002', { type: 'nope', target: {} })).status, 400);
    assert.strictEqual((await map('100002', { type: 'badge', target: { $where: 1 } })).status, 400);
    // What a role gives through a job, unit, gang or licence counts too (QA #30).
    for (const [type, target] of [
      ['job_grade', { jobId: 'police', grade: 10 }],
      ['job_unit', { jobId: 'police', unitId: 'internal_affairs', lead: true }],
      ['job_unit', { jobId: null, jobCategory: 'police', unitId: 'dispatch', lead: false }],
      ['gang_grade', { gangId: 'mundo', grade: 2 }],
      ['licence', { licence: 'bar', jobId: 'doj', grade: 4 }],
    ]) {
      const r = await map('100002', { type, target });
      assert.strictEqual(r.status, 403, `${type} ${JSON.stringify(target)}`);
      assert.strictEqual(r.body.error, 'permission_not_held');
    }
    const cats = { ...config, itemCategories: { beretta_m9: 'weapon', water: 'basic' } };
    const ent = (target, perms) => admin.updateRoleMapping(db, { perms, actor: actor('x'), config: cats, roles, discordRoleId: '100002', body: { type: 'entitlement', target } });
    assert.strictEqual((await ent({ kind: 'item', itemId: 'beretta_m9' }, await permsOf('head_moderator'))).status, 403, 'items.grant.basic is not weapon');
    assert.strictEqual((await ent({ kind: 'vehicle', model: 'Falcon Stallion 350 2015' }, hm)).status, 403, 'vehicles need vehicles.grant');
    assert.strictEqual((await ent({ kind: 'item', itemId: 'gold' }, hm)).status, 400);
    assert.strictEqual((await ent({ kind: 'item', itemId: 'water' }, await permsOf('head_moderator'))).status, 200);
    assert.strictEqual((await map('100002', { type: 'job_grade', target: { jobId: 'la_mesa', grade: 0 } })).status, 200, 'a grade with no keys is fine');
    const okRes = await map('100002', { type: 'staff_rank', target: { rankId: 'supervisor' } });
    assert.strictEqual(okRes.status, 200, JSON.stringify(okRes.body));
    config = await store.getPermissionConfig(db, {}, { fresh: true });
    assert.strictEqual(engine.resolveDiscordRoles(config, ['100002']).staffRank, 'supervisor', 'applies at once');

    const sup = await permsOf('supervisor');
    const demote = await admin.updateRoleMapping(db, { perms: sup, actor: actor('sup'), config, roles, discordRoleId: '100002', body: { type: 'ignore', target: {} } });
    assert.strictEqual(demote.body.error, 'rank_too_high', 'cannot rewrite a role that gives your own rank');

    const resync = await admin.resyncMembers(db, { actor: actor('hm') });
    assert.strictEqual(resync.body.sessions, 1);
    assert.ok(db.docs('sessions')[0].memberCheck.nextCheckAt instanceof Date);
  });

  await test('Audit log pages newest first and filters', async () => {
    await freshDb();
    for (let i = 0; i < 5; i++) {
      await db.collection('admin_audit').insertOne({ action: i % 2 ? 'item_granted' : 'staff_rank_updated', actor: { accountId: 'a' }, target: { id: `t${i}` }, createdAt: new Date(1000 + i) });
    }
    const first = await admin.listAudit(db, { limit: '2' });
    assert.deepStrictEqual(first.body.items.map((r) => r.target.id), ['t4', 't3']);
    const second = await admin.listAudit(db, { limit: '2', before: first.body.nextCursor });
    assert.deepStrictEqual(second.body.items.map((r) => r.target.id), ['t2', 't1']);
    assert.strictEqual((await admin.listAudit(db, { action: 'item_granted' })).body.items.length, 2);
    assert.strictEqual((await admin.listAudit(db, { action: { $ne: 1 } })).body.items.length, 5, 'an object filter is ignored');
    assert.strictEqual((await admin.listAudit(db, { before: 'x' })).status, 400);
  });

  await test('Routes: each needs its key', async () => {
    await freshDb();
    const app = express();
    app.use(express.json());
    app.use(adminRoutes);
    const server = app.listen(0);
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (method, path, rank, body) =>
      fetch(base + path, {
        method,
        headers: { 'content-type': 'application/json', ...(rank ? { 'x-test-rank': rank } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }).then(async (r) => ({ status: r.status, body: await r.json() }));
    try {
      assert.strictEqual((await call('GET', '/api/admin/overview')).status, 401);
      assert.strictEqual((await call('GET', '/api/admin/overview', 'player')).status, 403);
      const overview = await call('GET', '/api/admin/overview', 'trial');
      assert.strictEqual(overview.status, 200);
      assert.ok('police' in overview.body.overview.jobs);
      const matrix = await call('GET', '/api/admin/permissions', 'helper');
      assert.ok(matrix.body.keys.includes('server.command.admin'));
      assert.ok(matrix.body.keys.includes('items.grant.medical'));
      assert.deepStrictEqual(matrix.body.me, { rankId: 'helper', level: 30, owner: false });
      assert.strictEqual((await call('PUT', '/api/admin/staff-ranks/trial', 'supervisor', { label: 'T' })).body.permission, 'admin.roles.edit');
      assert.strictEqual((await call('PUT', '/api/admin/staff-ranks/trial', 'head_management', { label: 'Trial Staff' })).status, 200);
      assert.strictEqual((await call('GET', '/api/admin/items', 'head_management')).body.items.length > 5, true);
      assert.strictEqual((await call('GET', '/api/admin/audit', 'admin')).status, 403);
      const audit = await call('GET', '/api/admin/audit', 'head_moderator');
      assert.strictEqual(audit.body.items[0].action, 'staff_rank_updated');
      const mappings = await call('GET', '/api/admin/role-mappings', 'owner');
      assert.strictEqual(mappings.body.rolesAvailable, false, 'no bot in tests');
      assert.strictEqual((await call('POST', '/api/admin/role-mappings/resync', 'owner')).body.sessions, 1);
      assert.strictEqual((await call('GET', '/api/admin/players?q=zz', 'helper')).status, 403);
      assert.strictEqual((await call('GET', '/api/admin/players?q=zz', 'moderator')).body.items.length, 0);
      assert.ok(Array.isArray((await call('GET', '/api/admin/players?staff=1', 'moderator')).body.items));
      assert.strictEqual((await call('POST', '/api/admin/players/acc_x/ban', 'admin', { reason: 'x x x' })).body.permission, 'admin.ban');
      assert.strictEqual((await call('POST', '/api/admin/players/acc_x/ban', 'supervisor', { reason: 'x x x' })).status, 404);
      assert.strictEqual((await call('POST', '/api/admin/characters/1/money', 'supervisor', {})).body.permission, 'money.adjust');
      assert.strictEqual((await call('GET', '/api/jobs/police/members', 'player')).body.error, 'boss_required');
      assert.strictEqual((await call('PUT', '/api/me/job-character', 'player', { kind: 'job', id: 'police', citizenId: '1' })).body.error, 'not_given');
    } finally {
      server.close();
    }
  });

  console.log(`\n${passed} admin tests passed.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
