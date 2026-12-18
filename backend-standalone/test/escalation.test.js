// ============================================================
// Night Town API - Escalation and regression tests (QA)
// docs/ROLES-PERMISSIONS.md section 13, step 6. Each test is an attempt to
// get a power that the account should not have: a forged account or
// character field, a badge or gang that gives too much, a modifier that
// fails to bite, a rank that reaches past its level.
// The rank, grade and item routes of steps 3 and 4 get their own cases here
// when they land.
// ============================================================

process.env.NODE_ENV = 'test';
delete process.env.POLICE_JOB_IDS;

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');

let db = createMemoryDb({});
const dbModule = require('../src/db');
dbModule.getDb = () => db;

const engine = require('../src/services/permissions/engine');
const defaults = require('../src/seeds/rolesData');
const store = require('../src/services/permissions/store');
const { requirePermission } = require('../src/middleware/permissions');
const { requirePolice } = require('../src/middleware/auth');
const { checkCommand, commandPermission } = require('../src/services/serverCommands');

const config = store.defaultConfig();
const guild = defaults.ROLE_MAPPINGS.map((row, i) => ({ id: String(800000 + i), name: row.discordRoleName }));
const idOf = (name) => guild.find((r) => r.name === name).id;
const resolved = { ...config, roleMappings: store.resolveNames(config.roleMappings, guild).mappings };

const perms = (account, character = null, owners = []) =>
  engine.effectivePermissions(resolved, { account, character, ownerDiscordIds: owners });
const has = engine.hasPermission;
const fromRoles = (...names) => engine.resolveDiscordRoles(resolved, names.map(idOf));

// Keys only the top of the staff ladder may hold.
const CONFIG_KEYS = ['admin.roles.edit', 'admin.mappings.edit', 'admin.jobs.edit', 'admin.items.edit', 'money.adjust', 'admin.unban'];
const STAFF_KEYS = ['admin.dashboard', 'admin.players.view', 'admin.warn', 'admin.kick', 'admin.ban', 'server.command.basic', 'server.command.admin', 'items.grant.any', 'characters.edit'];
const POLICE_KEYS = ['police.powers', 'mdt.read', 'mdt.write', 'mdt.warrant.issue', 'fines.issue', 'server.command.police'];

async function run(mw, req) {
  let status = 200;
  let body = null;
  let nexted = false;
  const res = {
    status(code) { status = code; return this; },
    json(b) { body = b; return this; },
  };
  await mw(req, res, () => { nexted = true; });
  return { status: nexted ? 200 : status, body };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

(async () => {
  console.log('--- Running Escalation Tests ---');

  await test('Only the Owner holds a wildcard over everything', async () => {
    for (const rank of defaults.STAFF_RANKS) {
      if (rank.rankId === 'owner') continue;
      for (const key of rank.permissions) {
        assert.notStrictEqual(key, '*', `${rank.rankId} must not hold *`);
        assert.ok(!key.startsWith('admin.') || !key.endsWith('.*'), `${rank.rankId} must not hold an admin wildcard (${key})`);
      }
    }
    for (const row of defaults.ROLE_MAPPINGS) {
      for (const key of [...(row.target?.permissions || [])]) {
        assert.ok(!key.includes('*'), `mapping ${row.discordRoleName} grants a wildcard (${key})`);
      }
    }
  });

  await test('Configuration and money keys stop at Head Management', async () => {
    for (const rank of defaults.STAFF_RANKS) {
      const p = perms({ staffRank: rank.rankId });
      for (const key of CONFIG_KEYS) {
        assert.strictEqual(has(p, key), rank.level >= 90, `${rank.rankId} and ${key}`);
      }
    }
  });

  await test('A forged or unknown staff rank gives nothing', async () => {
    for (const forged of ['god', 'OWNER', 'owner ', '', null, { $ne: null }, ['owner'], 100]) {
      const p = perms({ staffRank: forged });
      assert.strictEqual(p.owner, false, `rank ${JSON.stringify(forged)}`);
      for (const key of [...STAFF_KEYS, ...CONFIG_KEYS]) assert.ok(!has(p, key), `rank ${JSON.stringify(forged)} gave ${key}`);
    }
    // Legacy roles cannot claim owner.
    assert.notStrictEqual(perms({ roles: ['owner', 'Owner', '*'] }).rankId, 'owner');
  });

  await test('Owner comes only from an exact Discord id or the owner rank', async () => {
    const owners = ['111222333'];
    assert.ok(perms({ discord: { id: '111222333' } }, null, owners).owner);
    assert.ok(perms({ discord: { id: 111222333 } }, null, owners).owner, 'numeric id is the same id');
    for (const id of ['', ' 111222333', '111222333 ', '11122233', '1112223330', null]) {
      assert.ok(!perms({ discord: { id } }, null, owners).owner, `id ${JSON.stringify(id)}`);
    }
    assert.ok(!perms({ discord: {} }, null, ['', 'undefined']).owner, 'no id, empty owner list entries');
    assert.ok(!perms({ discord: { id: 'undefined' } }, null, []).owner);
  });

  await test('Forged keys in account and Discord data are dropped', async () => {
    const forged = ['Admin.*', 'admin..ban', ' admin.ban', 'admin.ban ', { $ne: 1 }, ['*'], 42, null, 'x'.repeat(81)];
    const p = perms({ permissionOverrides: { grant: forged, deny: [] }, discordSync: { permissions: forged, deny: [] } });
    for (const key of [...STAFF_KEYS, ...CONFIG_KEYS]) assert.ok(!has(p, key), `forged key gave ${key}`);
    assert.ok(p.allow.every(engine.isValidKey));
  });

  await test('A deny always wins over an allow, except for the Owner', async () => {
    const suspendedChief = perms(
      { discordSync: fromRoles('ᴺᵀ Supervisor', '👮🏻〡Police Chief', 'Suspended From Police') },
      { job: { name: 'police', grade: 10 } }
    );
    for (const key of POLICE_KEYS) assert.ok(!has(suspendedChief, key), `suspended chief kept ${key}`);
    assert.ok(has(suspendedChief, 'admin.ban'), 'the staff rank is untouched');

    const overrideDenied = perms({ staffRank: 'head_management', permissionOverrides: { grant: [], deny: ['money.adjust'] } });
    assert.ok(!has(overrideDenied, 'money.adjust'));

    const owner = perms({ staffRank: 'owner', permissionOverrides: { deny: ['*'] }, discordSync: { deny: ['*'] } });
    assert.ok(has(owner, 'admin.roles.edit'), 'the Owner cannot be locked out');
  });

  await test('Vacation and fired staff lose every staff power', async () => {
    const vacation = perms({ discordSync: fromRoles('ᴺᵀ Supervisor', 'ᴺᵀ Vacation From Management') });
    for (const key of STAFF_KEYS) assert.ok(!has(vacation, key), `vacation kept ${key}`);
    const fired = perms({ roles: ['admin'], staffRank: 'supervisor', discordSync: fromRoles('ᴺᵀ Head Of Management', 'ᴺᵀ Developer', 'ᴺᵀ Hosts Manager', 'ᴺᵀ Fired From Management') });
    for (const key of [...STAFF_KEYS, ...CONFIG_KEYS, 'dev.tools', 'events.manage']) assert.ok(!has(fired, key), `fired kept ${key}`);
  });

  await test('Gangs never give police, MDT or staff keys', async () => {
    for (const gang of defaults.GANGS) {
      for (const grade of gang.grades) {
        const p = perms({}, { gang: { name: gang.gangId, grade: grade.grade } });
        for (const key of [...POLICE_KEYS, ...STAFF_KEYS, ...CONFIG_KEYS]) assert.ok(!has(p, key), `${gang.gangId} ${grade.id} gave ${key}`);
      }
    }
  });

  await test('Badges, records, licences and slots give no gameplay power', async () => {
    const tags = defaults.ROLE_MAPPINGS.filter((r) => ['badge', 'record', 'licence', 'character_slots', 'entitlement', 'ignore', 'gate'].includes(r.type));
    const sync = engine.resolveDiscordRoles(resolved, tags.map((r) => idOf(r.discordRoleName)));
    assert.deepStrictEqual(sync.permissions, ['app.beta'], 'only Beta Tester adds a key');
    assert.strictEqual(sync.staffRank, null);
    const p = perms({ discordSync: sync });
    for (const key of [...POLICE_KEYS, ...STAFF_KEYS, ...CONFIG_KEYS]) assert.ok(!has(p, key), `a tag role gave ${key}`);
  });

  await test('Non-police jobs never give police or staff keys', async () => {
    for (const job of defaults.JOBS) {
      if (job.category === 'police') continue;
      for (const grade of job.grades) {
        const p = perms({}, { job: { name: job.jobId, grade: grade.grade } });
        for (const key of ['police.powers', 'mdt.write', 'fines.issue', 'server.command.police', ...STAFF_KEYS, ...CONFIG_KEYS]) {
          assert.ok(!has(p, key), `${job.jobId} ${grade.id} gave ${key}`);
        }
      }
    }
    assert.ok(!has(perms({}, { job: { name: 'bank', grade: 1 } }), 'money.adjust'), 'Bank Manager never adjusts money');
  });

  await test('A cadet or a forged grade does not reach boss powers', async () => {
    const cadet = perms({}, { job: { name: 'police', grade: 0 } });
    assert.ok(has(cadet, 'mdt.read'));
    for (const key of ['police.powers', 'mdt.write', 'server.command.police']) assert.ok(!has(cadet, key), `cadet has ${key}`);
    for (const grade of [-1, '-5', 'chief', null, NaN, { $gt: 0 }]) {
      const p = perms({}, { job: { name: 'police', grade } });
      assert.ok(!has(p, 'jobs.assign.own'), `grade ${JSON.stringify(grade)} reached boss`);
      assert.ok(!has(p, 'police.powers'), `grade ${JSON.stringify(grade)} reached officer`);
    }
    // A unit the job doesn't have, or a lead flag on a unit without lead keys, adds nothing.
    const fakeUnits = perms({}, { job: { name: 'ems', grade: 0, units: ['swat', { unitId: 'internal_affairs', lead: true }] } });
    assert.ok(!has(fakeUnits, 'items.grant.swat_equipment'));
    assert.ok(!has(fakeUnits, 'ia.investigate'));
  });

  await test('Routes: no session, no rank, wrong rank are all refused', async () => {
    db = createMemoryDb({});
    store.clearPermissionCache();
    for (const key of [...CONFIG_KEYS, 'admin.ban', 'admin.dashboard']) {
      assert.strictEqual((await run(requirePermission(key), {})).status, 403, `${key} without a session`);
      assert.strictEqual((await run(requirePermission(key), { account: { staffRank: 'player' } })).status, 403, `${key} as a player`);
    }
    assert.strictEqual((await run(requirePermission('admin.ban'), { account: { staffRank: 'head_moderator' } })).status, 403);
    assert.strictEqual((await run(requirePermission('money.adjust'), { account: { staffRank: 'supervisor' } })).status, 403);
    // The forged X-NightOS-Citizen job only counts through req.citizen, which requireCitizen loads from the database.
    assert.strictEqual((await run(requirePermission('admin.ban'), { account: { staffRank: 'player' }, citizen: { job: { name: 'police', grade: 10 } } })).status, 403);
  });

  await test('Police routes: only a police job, and never while suspended', async () => {
    db = createMemoryDb({});
    store.clearPermissionCache();
    const chief = { job: { name: 'police', grade: 10 } };
    assert.strictEqual((await run(requirePolice, { citizen: chief, account: {} })).status, 200);
    assert.strictEqual((await run(requirePolice, { citizen: { job: { name: 'grove_street' } }, account: {} })).status, 403);
    assert.strictEqual((await run(requirePolice, { citizen: { job: { name: 'civilian', label: 'Police' } }, account: {} })).status, 403, 'a label never counts');
    assert.strictEqual((await run(requirePolice, { citizen: null, account: { staffRank: 'owner' } })).status, 403, 'no character, no MDT');
    const suspended = { discordSync: fromRoles('👮🏻〡Police Chief', 'Suspended From Police') };
    assert.strictEqual((await run(requirePolice, { citizen: chief, account: suspended })).status, 403);
  });

  await test('Server commands: :ban stays off, each command needs its level', async () => {
    assert.ok(!checkCommand(':ban someone').ok, ':ban is not on the allowlist');
    assert.strictEqual(commandPermission(':kick a'), 'server.command.admin');
    assert.strictEqual(commandPermission(':JAIL a'), 'server.command.police');
    assert.strictEqual(commandPermission(':unknowncommand'), 'server.command.admin', 'anything unlisted needs the top level');
    const moderator = perms({ staffRank: 'moderator' });
    assert.ok(!has(moderator, commandPermission(':jail a')));
    const officer = perms({}, { job: { name: 'police', grade: 1 } });
    assert.ok(!has(officer, commandPermission(':h hello')), 'an officer cannot broadcast :h');
    assert.ok(!has(officer, commandPermission(':kick a')));
  });

  await test('ER:LC server commands are staff-only by default', async () => {
    for (const job of defaults.JOBS) {
      for (const grade of job.grades) {
        for (const key of grade.permissions) assert.ok(!key.startsWith('server.command'), `${job.jobId} ${grade.id} sends ${key}`);
      }
      for (const unit of job.units || []) {
        for (const key of [...(unit.permissions || []), ...(unit.leadPermissions || [])]) {
          assert.ok(!key.startsWith('server.command'), `${job.jobId} unit ${unit.unitId} sends ${key}`);
        }
      }
    }
    for (const gang of defaults.GANGS) for (const grade of gang.grades) for (const key of grade.permissions) assert.ok(!key.startsWith('server.command'), `${gang.gangId} sends ${key}`);
    const chief = perms({}, { job: { name: 'police', grade: 10, units: ['swat', 'watch_commander', 'dispatch'] } });
    for (const level of ['server.command.basic', 'server.command.police', 'server.command.admin']) assert.ok(!has(chief, level), `police chief has ${level}`);
    // Only staff ranks and staff functions (Discord roles of the staff team) carry command keys.
    for (const row of defaults.ROLE_MAPPINGS) {
      if (['staff_rank', 'staff_function', 'modifier'].includes(row.type)) continue;
      for (const key of row.target?.permissions || []) assert.ok(!key.startsWith('server.command'), `${row.discordRoleName} sends ${key}`);
    }
  });

  await test('Every permission comes from the editable config, not from code', async () => {
    const edited = structuredClone(resolved);
    const admin = edited.staffRanks.find((r) => r.rankId === 'admin');
    admin.permissions = admin.permissions.filter((k) => k !== 'admin.warn');
    const moderator = edited.staffRanks.find((r) => r.rankId === 'moderator');
    moderator.permissions = [...moderator.permissions, 'server.command.police'];
    const police = edited.jobs.find((j) => j.jobId === 'police');
    police.grades.find((g) => g.grade === 1).permissions.push('server.command.police');
    police.grades.find((g) => g.grade === 5).permissions = [];
    const p = (account, character) => engine.effectivePermissions(edited, { account, character, ownerDiscordIds: [] });
    assert.ok(!has(p({ staffRank: 'admin' }), 'admin.warn'), 'a key taken from a rank is gone');
    assert.ok(has(p({ staffRank: 'moderator' }), 'server.command.police'), 'a key given to a rank applies');
    assert.ok(has(p({ staffRank: 'admin' }), 'server.command.police'), 'and to every rank above it');
    assert.ok(has(p({}, { job: { name: 'police', grade: 1 } }), 'server.command.police'), 'a key given to a grade applies');
    assert.ok(!has(p({}, { job: { name: 'police', grade: 0 } }), 'server.command.police'), 'but not to the grade below');
    assert.ok(!has(perms({}, { job: { name: 'police', grade: 1 } }), 'server.command.police'), 'the defaults are unchanged');
    // Grades are cumulative, so an emptied grade still holds what the grades below give.
    assert.ok(has(p({}, { job: { name: 'police', grade: 5 } }), 'police.powers'));
  });

  console.log(`\n${passed} escalation tests passed.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
