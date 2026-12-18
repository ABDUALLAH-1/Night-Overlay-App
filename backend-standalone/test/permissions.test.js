// ============================================================
// Night Town API - Permission engine tests
// Keys and wildcards, deny beating allow, the Owner, rank inheritance, job
// grades and units, Discord role mapping, name resolution, the account sync,
// the route middleware, police powers and server command levels.
// ============================================================

process.env.NODE_ENV = 'test';
delete process.env.POLICE_JOB_IDS;

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');

let db;
const dbModule = require('../src/db');
dbModule.getDb = () => db;

const engine = require('../src/services/permissions/engine');
const defaults = require('../src/seeds/rolesData');
const store = require('../src/services/permissions/store');
const { syncDiscordRoles } = require('../src/services/permissions/sync');
const { requirePermission } = require('../src/middleware/permissions');
const { isPoliceJob, requirePolice, policeSuspended } = require('../src/middleware/auth');
const { commandPermission } = require('../src/services/serverCommands');

const config = store.defaultConfig();
const perms = (account, character = null, owners = []) =>
  engine.effectivePermissions(config, { account, character, ownerDiscordIds: owners });
const has = (p, key) => engine.hasPermission(p, key);

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

(async () => {
  await test('Keys, wildcards and deny', async () => {
    assert.ok(engine.covers('*', 'admin.ban'));
    assert.ok(engine.covers('admin.*', 'admin.ban'));
    assert.ok(engine.covers('admin.*', 'admin.players.view'));
    assert.ok(!engine.covers('admin.*', 'administrator.x'));
    assert.ok(!engine.covers('admin.ban', 'admin.bans'));
    assert.ok(!engine.isValidKey('Admin.Ban'));
    assert.ok(!engine.isValidKey('admin..ban'));
    assert.ok(!engine.isValidKey({ $ne: 1 }));
    const p = { allow: ['admin.*'], deny: ['admin.ban'], owner: false };
    assert.ok(has(p, 'admin.kick'));
    assert.ok(!has(p, 'admin.ban'), 'deny beats allow');
    assert.ok(!has(null, 'admin.kick'));
  });

  await test('Staff ranks inherit the ranks below', async () => {
    const admin = perms({ staffRank: 'admin' });
    assert.strictEqual(admin.rankId, 'admin');
    assert.ok(has(admin, 'admin.warn'));
    assert.ok(has(admin, 'server.command.police'));
    assert.ok(has(admin, 'server.command.basic'), 'from moderator');
    assert.ok(has(admin, 'admin.dashboard'), 'from trial');
    assert.ok(!has(admin, 'admin.ban'), 'supervisor only');
    assert.ok(!has(admin, 'admin.roles.edit'));
    const player = perms({ staffRank: 'player' });
    assert.ok(!has(player, 'admin.dashboard'));
    assert.strictEqual(perms({ staffRank: 'made_up' }).rankId, 'player');
  });

  await test('Owner: from the Discord role or OWNER_DISCORD_IDS; no deny applies', async () => {
    const fromEnv = perms({ discord: { id: '111111' }, discordSync: { staffMappingsActive: true, staffRank: null, deny: ['admin.*'] } }, null, ['111111']);
    assert.ok(fromEnv.owner);
    assert.ok(has(fromEnv, 'admin.roles.edit'));
    assert.ok(has(fromEnv, 'anything.at.all'));
    const fromRole = perms({ discordSync: { staffMappingsActive: true, staffRank: 'owner' } });
    assert.ok(fromRole.owner);
    assert.ok(!perms({ discord: { id: '222222' } }, null, ['111111']).owner);
  });

  await test('Legacy roles count only until Discord staff mappings are active', async () => {
    assert.strictEqual(perms({ roles: ['player', 'staff'] }).rankId, 'admin', 'staff keeps its commands');
    assert.strictEqual(perms({ roles: ['player', 'admin'] }).rankId, 'admin');
    assert.strictEqual(perms({ roles: ['player'] }).rankId, 'player');
    const synced = perms({ roles: ['admin'], discordSync: { staffMappingsActive: true, staffRank: null } });
    assert.strictEqual(synced.rankId, 'player', 'losing the Discord role removes the legacy power');
  });

  await test('Job grades are cumulative; units and gangs add keys', async () => {
    const cadet = perms({}, { job: { name: 'police', grade: 0 } });
    assert.ok(!has(cadet, 'police.powers'), 'cadets read the MDT only');
    assert.ok(has(cadet, 'mdt.read'));
    assert.ok(!has(cadet, 'mdt.write'));
    const officer = perms({}, { job: { name: 'police', grade: 1 } });
    assert.ok(has(officer, 'police.powers') && has(officer, 'mdt.write'));
    assert.ok(!has(officer, 'server.command.police'), 'ER:LC commands are staff-only');
    assert.ok(!has(perms({}, { job: { name: 'police', grade: 10 } }), 'server.command.police'), 'even for the chief');
    const lieutenant = perms({}, { job: { name: 'police', grade: 5 } });
    assert.ok(has(lieutenant, 'mdt.write'), 'from officer');
    assert.ok(has(lieutenant, 'mdt.warrant.issue'));
    assert.ok(!has(lieutenant, 'jobs.assign.own'));
    const chief = perms({}, { job: { name: 'police', grade: 10 } });
    assert.ok(has(chief, 'jobs.assign.own'));
    assert.ok(has(chief, 'jobs.assign.law_enforcement'));
    const pastTop = perms({}, { job: { name: 'police', grade: 99 } });
    assert.ok(has(pastTop, 'jobs.assign.law_enforcement'), 'a number past the ladder is the top grade');
    const dispatcher = perms({}, { job: { name: 'sheriff', grade: 1, units: ['dispatch', { unitId: 'internal_affairs', lead: true }] } });
    assert.ok(has(dispatcher, 'dispatch.console'));
    assert.ok(has(dispatcher, 'ia.investigate'), 'lead keys');
    const iaMember = perms({}, { job: { name: 'police', grade: 1, units: [{ unitId: 'internal_affairs', lead: false }] } });
    assert.ok(!has(iaMember, 'ia.investigate'));
    const boss = perms({}, { gang: { name: 'grove_street', grade: 2 } });
    assert.ok(has(boss, 'gang.manage') && has(boss, 'gang.stash'));
    assert.ok(!has(perms({}, { gang: { name: 'grove_street', grade: 0 } }), 'gang.manage'));
    assert.ok(!has(boss, 'police.powers'));
    assert.ok(!has(perms({}, { job: { name: 'unknown_job', grade: 5 } }), 'police.powers'));
  });

  await test('isPoliceJob follows the config (exact ids, case-insensitive)', async () => {
    for (const id of ['police', 'sheriff', 'state_police', 'highway_patrol', 'swat']) assert.ok(isPoliceJob({ name: id }), id);
    assert.ok(isPoliceJob(' Police '));
    assert.ok(!isPoliceJob({ name: 'ems' }));
    assert.ok(!isPoliceJob({ name: 'civilian', label: 'Police' }));
    assert.ok(!isPoliceJob(null));
    process.env.POLICE_JOB_IDS = 'rangers';
    assert.ok(isPoliceJob({ name: 'rangers' }), 'POLICE_JOB_IDS adds ids');
    delete process.env.POLICE_JOB_IDS;
  });

  // Fake Discord server: every default mapping name gets an id.
  const guild = defaults.ROLE_MAPPINGS.map((row, i) => ({ id: String(900000 + i), name: row.discordRoleName }));
  const idOf = (name) => guild.find((r) => r.name === name).id;
  const named = store.resolveNames(config.roleMappings, guild);
  const resolved = { ...config, roleMappings: named.mappings, unresolved: named.unresolved };

  await test('Role names resolve to ids; missing and duplicate names stay unresolved', async () => {
    assert.strictEqual(resolved.unresolved.length, 0);
    const partial = store.resolveNames(
      [
        { discordRoleName: 'ᴺᵀ Admin', type: 'staff_rank', target: { rankId: 'admin' } },
        { discordRoleName: 'Gone', type: 'badge', target: { badge: 'x' } },
        { discordRoleName: 'Twice', type: 'badge', target: { badge: 'y' } },
        { discordRoleName: 'Kept', discordRoleId: '42', type: 'badge', target: { badge: 'z' } },
      ],
      [
        { id: '1', name: 'ᴺᵀ admin' },
        { id: '2', name: 'Twice' },
        { id: '3', name: 'Twice' },
      ]
    );
    assert.strictEqual(partial.mappings[0].discordRoleId, '1', 'loose match: case');
    assert.deepStrictEqual(partial.unresolved, ['Gone', 'Twice']);
    assert.strictEqual(partial.mappings[3].discordRoleId, '42');
    const notIgnored = config.roleMappings.filter((row) => row.type !== 'ignore').length;
    assert.strictEqual(store.resolveNames(config.roleMappings, null).unresolved.length, notIgnored);
  });

  await test('Discord roles: highest staff rank, jobs, units, gangs, records, licences, slots, badges', async () => {
    const sync = engine.resolveDiscordRoles(resolved, [
      idOf('ᴺᵀ Moderator'),
      idOf('ᴺᵀ Head Moderater'),
      idOf('ᴺᵀ Developer'),
      idOf('👮🏻〡Los Santos Poilce Department'),
      idOf('👮🏻〡LSPD D.Chief'),
      idOf('🎖〡Dispatch'),
      idOf('👮🏻〡Head Of I.A'),
      idOf('ᴺᵀ Mundo Member'),
      idOf('PD Warn [ 2 ]'),
      idOf('PD Warn [ 1 ]'),
      idOf('ᴺᵀ Gun Holder'),
      idOf('ᴺᵀ Character 2'),
      idOf('ᴺᵀ VIP'),
      idOf('Beta Tester'),
      idOf('Falcon Stallion 350 2015'),
      '1234567', // unmapped
    ]);
    assert.strictEqual(sync.staffRank, 'head_moderator');
    assert.ok(sync.staffMappingsActive);
    assert.ok(sync.permissions.includes('dev.tools'));
    assert.ok(sync.permissions.includes('app.beta'));
    assert.strictEqual(sync.jobs.police, 7, 'the highest police grade');
    assert.deepStrictEqual(sync.units.map((u) => [u.unitId, u.lead]).sort(), [['dispatch', false], ['internal_affairs', true]]);
    assert.deepStrictEqual(sync.units.find((u) => u.unitId === 'dispatch').jobIds, ['police', 'sheriff'], 'shared unit: every police-category job');
    assert.strictEqual(sync.gangs.mundo, 0);
    assert.strictEqual(sync.records.pdWarn, 2);
    assert.deepStrictEqual(sync.licences, ['weapon']);
    assert.strictEqual(sync.characterSlots, 2);
    assert.deepStrictEqual(sync.badges, ['beta_tester', 'supporter']);
    assert.deepStrictEqual(sync.entitlements, [{ discordRoleId: idOf('Falcon Stallion 350 2015'), kind: 'vehicle', ref: 'Falcon Stallion 350 2015' }]);
  });

  await test('Modifiers: suspended, vacation, fired', async () => {
    const suspended = engine.resolveDiscordRoles(resolved, [idOf('👮🏻〡Los Santos Poilce Department'), idOf('Suspended From Police')]);
    assert.strictEqual(suspended.jobs.police, 1, 'the job stays');
    const cop = perms({ discordSync: suspended }, { job: { name: 'police', grade: 1 } });
    assert.ok(!has(cop, 'police.powers'), 'the powers stop');
    assert.ok(!has(cop, 'mdt.write'));
    assert.ok(!has(cop, 'fines.issue'));
    assert.ok(!has(cop, 'server.command.police'));
    const fired = engine.resolveDiscordRoles(resolved, [idOf('👮🏻〡Los Santos Poilce Department'), idOf('Fired From Police')]);
    assert.strictEqual(fired.jobs.police, undefined);
    assert.deepStrictEqual(fired.removeJobs, ['police', 'sheriff']);
    const vacation = engine.resolveDiscordRoles(resolved, [idOf('ᴺᵀ Admin'), idOf('ᴺᵀ Vacation From Management')]);
    assert.strictEqual(vacation.staffRank, 'admin', 'rank kept');
    const onVacation = perms({ discordSync: vacation });
    assert.ok(!has(onVacation, 'admin.warn'));
    assert.ok(!has(onVacation, 'server.command.basic'));
    const supervisorAway = perms({ discordSync: engine.resolveDiscordRoles(resolved, [idOf('ᴺᵀ Supervisor'), idOf('ᴺᵀ Vacation From Management')]) });
    for (const key of ['items.grant.any', 'characters.edit', 'jobs.assign.any', 'admin.ban']) assert.ok(!has(supervisorAway, key), `vacation stops ${key}`);
    const headAway = perms({ discordSync: engine.resolveDiscordRoles(resolved, [idOf('ᴺᵀ Head Of Management'), idOf('ᴺᵀ Vacation From Management')]) });
    assert.strictEqual(headAway.rankId, 'head_management', 'the rank is kept');
    assert.ok(!has(headAway, 'money.adjust'));
    const firedStaff = engine.resolveDiscordRoles(resolved, [idOf('ᴺᵀ Supervisor'), idOf('ᴺᵀ Fired From Management')]);
    assert.strictEqual(firedStaff.staffRank, null);
    assert.strictEqual(perms({ roles: ['admin'], discordSync: firedStaff }).rankId, 'player');
    const jailed = engine.resolveDiscordRoles(resolved, [idOf('Jail')]);
    assert.deepStrictEqual(jailed.flags, ['jailed']);
    assert.ok(jailed.deny.includes('vehicle.spawn'));
    const lawyer = engine.resolveDiscordRoles(resolved, [idOf('ᴺᵀ Lawyer')]);
    assert.deepStrictEqual(lawyer.licences, ['bar']);
    assert.strictEqual(lawyer.jobs.lawyer, 0, 'the Lawyer role also gives the lawyer job');
    const fullAccess = engine.resolveDiscordRoles(resolved, [idOf('ᴺᵀ -(Full) Access')]);
    assert.strictEqual(fullAccess.staffRank, 'admin', '(Full) Access is Admin, not Owner');
  });

  await test('Sync writes the account, audits rank changes, and skips with no resolved mapping', async () => {
    db = createMemoryDb({ accounts: [{ accountId: 'acc_1', discord: { id: '555555' }, roles: ['player'] }] });
    store.clearPermissionCache();
    // Nothing resolved (no bot): the account is left alone.
    assert.strictEqual(await syncDiscordRoles(db, {}, { accountId: 'acc_1' }, ['1']), null);
    assert.strictEqual((await db.collection('accounts').findOne({ accountId: 'acc_1' })).discordSync, undefined);

    // Resolved mappings stored in the database.
    store.clearPermissionCache();
    await db.collection('role_mappings').insertOne({ discordRoleId: '700', discordRoleName: 'ᴺᵀ Admin', type: 'staff_rank', target: { rankId: 'admin' } });
    const account = { accountId: 'acc_1', discord: { id: '555555' } };
    const out = await syncDiscordRoles(db, {}, account, ['700']);
    assert.strictEqual(out.staffRank, 'admin');
    const stored = await db.collection('accounts').findOne({ accountId: 'acc_1' });
    assert.strictEqual(stored.staffRank, 'admin');
    assert.ok(stored.discordSync.syncedAt instanceof Date);
    const audit = await db.collection('admin_audit').find({}).toArray();
    assert.strictEqual(audit.length, 1);
    assert.deepStrictEqual(audit[0].after, { staffRank: 'admin' });
    assert.strictEqual(audit[0].actor.accountId, 'system', 'admin_audit requires actor.accountId');
    // Same rank again: no new audit row.
    await syncDiscordRoles(db, {}, account, ['700']);
    assert.strictEqual((await db.collection('admin_audit').find({}).toArray()).length, 1);
    // Role removed.
    await syncDiscordRoles(db, {}, account, []);
    assert.strictEqual((await db.collection('accounts').findOne({ accountId: 'acc_1' })).staffRank, null);
    store.clearPermissionCache();
  });

  await test('requirePermission and requirePolice', async () => {
    db = createMemoryDb({});
    store.clearPermissionCache();
    const run = async (mw, req) => {
      let status = 200;
      let body = null;
      let nexted = false;
      const res = { status(code) { status = code; return this; }, json(b) { body = b; return this; } };
      await mw(req, res, () => { nexted = true; });
      return { status: nexted ? 200 : status, body };
    };
    assert.strictEqual((await run(requirePermission('admin.warn'), { account: { staffRank: 'admin' } })).status, 200);
    const refused = await run(requirePermission('admin.ban'), { account: { staffRank: 'admin' } });
    assert.strictEqual(refused.status, 403);
    assert.strictEqual(refused.body.permission, 'admin.ban');
    assert.strictEqual((await run(requirePermission('admin.warn'), {})).status, 403, 'no account, no permission');

    const cop = { job: { name: 'police', grade: 1 } };
    assert.strictEqual((await run(requirePolice, { citizen: cop })).status, 200);
    assert.strictEqual((await run(requirePolice, { citizen: cop, account: { discordSync: { deny: ['police.*'] } } })).status, 403, 'suspended');
    assert.strictEqual((await run(requirePolice, { citizen: { job: { name: 'ems' } }, account: {} })).status, 403);
    assert.strictEqual(await policeSuspended({ account: { discordSync: { deny: ['police.*'] } } }), true);
    assert.strictEqual(await policeSuspended({ account: { discordSync: { deny: [] } } }), false);
    assert.strictEqual(await policeSuspended({}), false, 'no account: the job check alone decides');
  });

  await test('Server command levels', async () => {
    assert.strictEqual(commandPermission(':h hello'), 'server.command.basic');
    assert.strictEqual(commandPermission(':WANTED bob'), 'server.command.police');
    assert.strictEqual(commandPermission(':kick bob'), 'server.command.admin');
    assert.ok(has(perms({ staffRank: 'moderator' }), 'server.command.basic'));
    assert.ok(!has(perms({ staffRank: 'moderator' }), 'server.command.police'));
    assert.ok(has(perms({ staffRank: 'admin' }), 'server.command.police'));
    assert.ok(!has(perms({ staffRank: 'admin' }), 'server.command.admin'));
  });

  await test('Defaults are consistent', async () => {
    const ranks = new Set(defaults.STAFF_RANKS.map((r) => r.rankId));
    const jobs = new Map(defaults.JOBS.map((j) => [j.jobId, j]));
    const gangs = new Map(defaults.GANGS.map((g) => [g.gangId, g]));
    const names = new Set();
    for (const row of defaults.ROLE_MAPPINGS) {
      assert.ok(defaults.MAPPING_TYPES.includes(row.type), row.discordRoleName);
      assert.ok(!names.has(row.discordRoleName), `duplicate mapping ${row.discordRoleName}`);
      names.add(row.discordRoleName);
      const t = row.target;
      if (row.type === 'staff_rank') assert.ok(ranks.has(t.rankId), row.discordRoleName);
      if (row.type === 'job_grade') assert.ok(jobs.get(t.jobId)?.grades.some((g) => g.grade === t.grade), row.discordRoleName);
      if (row.type === 'gang_grade') assert.ok(gangs.get(t.gangId)?.grades.some((g) => g.grade === t.grade), row.discordRoleName);
      if (row.type === 'job_unit') {
        const owners = t.jobId ? [jobs.get(t.jobId)] : defaults.JOBS.filter((j) => j.category === t.jobCategory);
        assert.ok(owners.length, row.discordRoleName);
        for (const j of owners) assert.ok(j.units.some((u) => u.unitId === t.unitId), row.discordRoleName);
      }
    }
    for (const r of defaults.STAFF_RANKS) for (const k of r.permissions) assert.ok(engine.isValidKey(k), k);
    for (const j of defaults.JOBS) for (const g of j.grades) for (const k of g.permissions) assert.ok(engine.isValidKey(k), k);
  });

  console.log(`\n${passed} permission tests passed.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
