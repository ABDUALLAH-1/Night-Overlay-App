// ============================================================
// Night Town API - Discord discipline roles
// Fired / Retired From Police, Jail and Priorities Blacklisted, tested
// through the route middleware and the services the routes call.
// ============================================================

process.env.NODE_ENV = 'test';
delete process.env.POLICE_JOB_IDS;

const assert = require('node:assert');
const express = require('express');
const { createMemoryDb } = require('./helpers/memoryDb');

let db = createMemoryDb({});
const dbModule = require('../src/db');
dbModule.getDb = () => db;

// Fake session check: the test names the account in a header.
const ACCOUNTS = {
  free: { accountId: 'acc_free', roblox: { id: '8001' }, discordSync: { deny: [] } },
  // What resolveDiscordRoles stores for "Jail".
  jailed: { accountId: 'acc_jail', roblox: { id: '8002' }, discordSync: { deny: ['phone.call', 'vehicle.spawn'], flags: ['jailed'] } },
};
ACCOUNTS.fired = { accountId: 'acc_fired', roblox: { id: '8003' }, discordSync: { deny: [], removeJobs: ['police', 'sheriff'] } };
const auth = require('../src/middleware/auth');
auth.requireAuth = (req, res, next) => {
  req.account = ACCOUNTS[req.headers['x-test-account']];
  req.robloxUser = { id: req.account.roblox.id };
  next();
};
const { requirePolice } = auth;
const { requirePermission } = require('../src/middleware/permissions');
const { syncDiscordRoles } = require('../src/services/permissions/sync');
const store = require('../src/services/permissions/store');
const players = require('../src/services/adminPlayers');
const characterRoutes = require('../src/routes/characters');
require('../src/services/erlcService').fetchLiveServerData = async () => ({ players: [], vehicles: [], modCalls: [], killLogs: [] });
const erlcRoutes = require('../src/routes/erlc');

/** POSTs to the real character routes as the named account. */
async function post(as, path, body) {
  const app = express();
  app.use(express.json());
  app.use(characterRoutes);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-account': as },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
  }
}

const drivers = () =>
  createMemoryDb({
    characters: [
      { citizenId: '801', robloxId: '8001', bank: 1000, cash: 0 },
      { citizenId: '802', robloxId: '8002', bank: 1000, cash: 0 },
    ],
    vehicles: [
      { _id: 'v1', plate: 'FREE1', ownerCitizenId: '801', state: 'stored' },
      { _id: 'v2', plate: 'JAIL1', ownerCitizenId: '802', state: 'stored' },
    ],
  });

/** Runs a middleware and returns the status it answered, 200 if it passed. */
async function statusOf(middleware, req) {
  let status = 200;
  let nexted = false;
  const res = { status(code) { status = code; return this; }, json() { return this; } };
  await middleware(req, res, () => { nexted = true; });
  return nexted ? 200 : status;
}

// What resolveDiscordRoles stores for "Fired From Police" / "Retired From Police".
const FIRED = { accountId: 'acc_fired', discordSync: { deny: [], removeJobs: ['police', 'sheriff'] } };

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

(async () => {
  await test('A fired officer has no police powers, even while the character still says police', async () => {
    for (const name of ['police', 'sheriff']) {
      const req = () => ({ account: FIRED, citizen: { job: { name, grade: 10 } } });
      assert.strictEqual(await statusOf(requirePolice, req()), 403, `${name}: MDT`);
      for (const key of ['police.powers', 'mdt.write', 'fines.issue', 'jobs.assign.own', 'server.command.police']) {
        assert.strictEqual(await statusOf(requirePermission(key), req()), 403, `${name}: ${key}`);
      }
    }
  });

  await test('The Discord check strips a removed job from every character, however it was given', async () => {
    const officer = (grade, source) => ({ name: 'police', label: 'LSPD', grade, source });
    db = createMemoryDb({
      // Hired and promoted from the in-app boss menu: nothing picked through Discord.
      accounts: [{ accountId: 'acc_x', roblox: { id: '7001' }, roleCharacters: {} }],
      characters: [
        { citizenId: '11', robloxId: '7001', job: officer(5, 'app') },
        { citizenId: '12', robloxId: '7001', job: { name: 'sheriff', grade: 1 } },
        { citizenId: '13', robloxId: '7002', job: officer(2, 'app') },
      ],
      police_officers: [{ citizenId: '11', robloxId: '7001', duty: true, status: '10-8' }],
      role_mappings: [{ discordRoleId: '555', discordRoleName: 'Fired From Police', type: 'modifier', target: { deny: [], removeJobs: ['police', 'sheriff'] } }],
    });
    store.clearPermissionCache();
    const account = await db.collection('accounts').findOne({ accountId: 'acc_x' });
    await syncDiscordRoles(db, {}, account, ['555']);
    assert.deepStrictEqual(db.docs('characters').map((c) => c.job.name), ['unemployed', 'unemployed', 'police'], 'only this account');
    assert.strictEqual(db.docs('police_officers')[0].duty, false, 'off the on-duty roster');
    assert.strictEqual(db.docs('police_officers')[0].status, '10-7');
    const removed = db.docs('admin_audit').filter((r) => r.action === 'job_removed_by_discord');
    assert.strictEqual(removed.length, 2);
    // A Fired role given by mistake can be undone from the audit log.
    assert.deepStrictEqual(removed[0].before, officer(5, 'app'));
  });

  await test('Neither a boss nor staff can hire a fired account back while it holds the role', async () => {
    db = createMemoryDb({
      accounts: [{ accountId: 'acc_x', roblox: { id: '7001' }, discordSync: { removeJobs: ['police', 'sheriff'] } }],
      characters: [{ citizenId: '11', robloxId: '7001', job: { name: 'unemployed', grade: 0 } }],
    });
    store.clearPermissionCache();
    const ctx = { config: store.defaultConfig(), perms: { owner: true, allow: ['*'], deny: [] }, actor: { accountId: 'acc_boss' } };
    const hired = await players.setMember(db, ctx, { jobId: 'police', citizenId: '11', body: { grade: 1 } });
    const assigned = await players.assignGroup(db, ctx, { citizenId: '11', kind: 'job', body: { jobId: 'sheriff', grade: 1, reason: 'back' } });
    for (const result of [hired, assigned]) {
      assert.strictEqual(result.status, 409);
      assert.strictEqual(result.body.error, 'job_removed_by_discord');
    }
    assert.strictEqual(db.docs('characters')[0].job.name, 'unemployed');
  });

  await test('A jailed player cannot take a vehicle out', async () => {
    db = drivers();
    const refused = await post('jailed', '/api/player/vehicle/JAIL1/state', { state: 'out' });
    assert.strictEqual(refused.status, 403);
    assert.strictEqual(refused.body.permission, 'vehicle.spawn');
    assert.strictEqual(db.docs('vehicles')[1].state, 'stored');
    // Putting a vehicle away is not spawning it.
    assert.strictEqual((await post('jailed', '/api/player/vehicle/JAIL1/state', { state: 'stored' })).status, 200);
    assert.strictEqual((await post('free', '/api/player/vehicle/FREE1/state', { state: 'out' })).status, 200);
  });

  await test('A jailed player is not charged the valet fee for a vehicle they cannot take', async () => {
    db = drivers();
    const refused = await post('jailed', '/api/player/character/802/money/transaction', { type: 'valet_fee' });
    assert.strictEqual(refused.status, 403);
    assert.strictEqual(db.docs('characters')[1].bank, 1000);
    // Other money moves still work from jail.
    assert.strictEqual((await post('jailed', '/api/player/character/802/money/transaction', { type: 'deposit', amount: 0 })).status, 400);
    assert.strictEqual((await post('free', '/api/player/character/801/money/transaction', { type: 'valet_fee' })).status, 200);
  });

  await test('A fired officer does not see the whole live server', async () => {
    db = createMemoryDb({ characters: [{ citizenId: '803', robloxId: '8003', job: { name: 'police', grade: 5 } }] });
    const app = express();
    app.use(erlcRoutes);
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/server/live`, { headers: { 'x-test-account': 'fired' } });
      assert.strictEqual(res.status, 403);
    } finally {
      server.close();
    }
  });

  console.log(`\n${passed} discipline tests passed.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
