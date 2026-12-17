// ============================================================
// Night Town API - Route security tests
// ER:LC command allowlist and staff check, avatar routes behind a session and
// character ownership, and the CORS origin list. Runs the real routes on a
// local port against the in-memory database; the session check and the ER:LC
// call are replaced by fakes.
// ============================================================

process.env.RATE_LIMIT_PUBLIC_RPM = '100000';
process.env.RATE_LIMIT_PROTECTED_RPM = '100000';
process.env.NODE_ENV = 'production';
delete process.env.ERLC_COMMAND_ALLOWLIST;
delete process.env.POLICE_JOB_IDS;

const assert = require('node:assert');
const express = require('express');
const { createMemoryDb } = require('./helpers/memoryDb');

let db;
const dbModule = require('../src/db');
dbModule.getDb = () => db;

// Fake session check: the test names the account in a header. No header is
// answered like a missing token.
const ACCOUNTS = {
  player: { accountId: 'acc_player', roblox: { id: '5001' }, roles: ['player'] },
  staff: { accountId: 'acc_staff', roblox: { id: '5002' }, roles: ['player', 'staff'] },
  cop: { accountId: 'acc_cop', roblox: { id: '5003' }, roles: ['player'] },
};
const USERNAMES = { 5001: 'Ann', 5002: 'Bob', 5003: 'Carl' };
const auth = require('../src/middleware/auth');
auth.requireAuth = (req, res, next) => {
  const account = ACCOUNTS[req.headers['x-test-account']];
  if (!account) return res.status(401).json({ error: 'unauthorized' });
  req.account = account;
  const username = USERNAMES[account.roblox.id];
  req.robloxUser = { id: account.roblox.id, username, displayName: username, accountId: account.accountId };
  next();
};

// Fake ER:LC: records what would have been sent to the live server.
const sent = [];
const erlcService = require('../src/services/erlcService');
erlcService.runServerCommand = async (command) => {
  sent.push(command);
  return { message: 'ok' };
};
const LIVE = {
  serverName: 'Night Town',
  currentPlayers: 3,
  maxPlayers: 50,
  players: [
    { Player: 'Ann:5001', Team: 'Civilian', Location: { LocationX: 1, LocationZ: 2 } },
    { Player: 'Bob:5002', Team: 'Civilian', Location: { LocationX: 3, LocationZ: 4 } },
    { Player: 'Carl:5003', Team: 'Police', Location: { LocationX: 5, LocationZ: 6 } },
  ],
  vehicles: [{ Name: 'Car', Owner: 'Bob' }],
  modCalls: [{ Caller: 'Bob:5002' }],
  killLogs: [
    { Killed: 'Ann:5001', Killer: 'Bob:5002', Timestamp: 1 },
    { Killed: 'Bob:5002', Killer: 'Carl:5003', Timestamp: 2 },
  ],
};
erlcService.fetchLiveServerData = async () => LIVE;

const erlcRoutes = require('../src/routes/erlc');
const avatarRoutes = require('../src/routes/avatar');
const { isOriginAllowed } = require('../src/middleware/cors');
const { checkCommand } = require('../src/services/serverCommands');

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use(erlcRoutes);
  app.use(avatarRoutes);
  app.use((req, res) => res.status(404).json({ error: 'not_found' }));
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function runTests() {
  console.log('--- Running Route Security Tests ---');
  db = createMemoryDb({
    characters: [
      { citizenId: '101', robloxId: '5001', name: 'Ann' },
      { citizenId: '202', robloxId: '5002', name: 'Bob' },
      { citizenId: '303', robloxId: '5003', name: 'Carl', job: { name: 'police', label: 'Police' } },
    ],
  });

  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { as, body } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (as) headers['x-test-account'] = as;
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null;
    try { json = await res.json(); } catch { json = null; }
    return { status: res.status, body: json };
  };

  try {
    // Test 1: Command check rules
    {
      assert.deepStrictEqual(checkCommand(':h Server restart in 5'), { ok: true, command: ':h Server restart in 5' });
      assert.strictEqual(checkCommand('  :M hello ').ok, true, 'command names are case-insensitive');
      assert.strictEqual(checkCommand(':ban someone').reason, 'command_not_allowed');
      assert.strictEqual(checkCommand(':kick someone').reason, 'command_not_allowed');
      assert.strictEqual(checkCommand(':admin someone').reason, 'command_not_allowed');
      assert.strictEqual(checkCommand(':hint').reason, 'command_not_allowed', 'only exact command names');
      assert.strictEqual(checkCommand(':h hi\n:ban x').reason, 'invalid_characters');
      assert.strictEqual(checkCommand(`:m ${'x'.repeat(300)}`).reason, 'command_too_long');
      assert.strictEqual(checkCommand('').reason, 'missing_command');
      assert.strictEqual(checkCommand(42).reason, 'missing_command');
      process.env.ERLC_COMMAND_ALLOWLIST = ':h';
      assert.strictEqual(checkCommand(':m hi').reason, 'command_not_allowed', 'the env list replaces the default');
      delete process.env.ERLC_COMMAND_ALLOWLIST;
      console.log('✓ Command allowlist rules passed');
    }

    // Test 2: /api/server/command needs a session, a staff role and an allowed command
    {
      assert.strictEqual((await call('POST', '/api/server/command', { body: { command: ':h hi' } })).status, 401);

      const player = await call('POST', '/api/server/command', { as: 'player', body: { command: ':h hi' } });
      assert.strictEqual(player.status, 403);
      assert.strictEqual(player.body.error, 'staff_required');

      const banned = await call('POST', '/api/server/command', { as: 'staff', body: { command: ':ban 1' } });
      assert.strictEqual(banned.status, 403);
      assert.strictEqual(banned.body.error, 'command_not_allowed');

      const empty = await call('POST', '/api/server/command', { as: 'staff', body: {} });
      assert.strictEqual(empty.status, 400);

      assert.deepStrictEqual(sent, [], 'nothing refused reaches ER:LC');

      const ok = await call('POST', '/api/server/command', { as: 'staff', body: { command: ' :h Welcome ' } });
      assert.strictEqual(ok.status, 200);
      assert.strictEqual(ok.body.command, ':h Welcome');
      assert.deepStrictEqual(sent, [':h Welcome']);

      const audit = db.docs('account_audit');
      const refused = audit.filter((e) => e.type === 'server_command_refused');
      assert.deepStrictEqual(refused.map((e) => e.reason).sort(), ['command_not_allowed', 'missing_command', 'not_staff']);
      assert.ok(refused.find((e) => e.reason === 'not_staff').accountId === 'acc_player');
      const run = audit.filter((e) => e.type === 'server_command_run');
      assert.strictEqual(run.length, 1);
      assert.strictEqual(run[0].accountId, 'acc_staff');
      assert.strictEqual(run[0].command, ':h Welcome');
      console.log('✓ Server command route passed');
    }

    // Test 3: Avatar routes need a session; character routes need ownership
    {
      const anonymous = [
        ['POST', '/api/avatar/resolve-user', { query: 'someone' }],
        ['POST', '/api/avatar/import', { userId: '1' }],
        ['GET', '/api/avatar/summary?citizenId=101'],
        ['GET', '/api/avatar/profile?citizenId=101'],
        ['GET', '/api/avatar/audit?citizenId=101'],
        ['POST', '/api/avatar/verify', { citizenId: '101' }],
      ];
      for (const [method, path, body] of anonymous) {
        assert.strictEqual((await call(method, path, { body })).status, 401, `${method} ${path} without a session`);
      }

      for (const path of ['/api/avatar/summary?citizenId=202', '/api/avatar/profile?citizenId=202', '/api/avatar/audit?citizenId=202']) {
        const res = await call('GET', path, { as: 'player' });
        assert.strictEqual(res.status, 403, `${path} for another player's character`);
        assert.strictEqual(res.body.error, 'citizen_not_owned');
      }
      assert.strictEqual((await call('POST', '/api/avatar/verify', { as: 'player', body: { citizenId: '202' } })).status, 403);

      const everyone = await call('GET', '/api/avatar/audit', { as: 'player' });
      assert.strictEqual(everyone.status, 400, 'audit without citizenId no longer lists every player');
      assert.strictEqual(everyone.body.error, 'missing_citizen_id');

      const badId = await call('POST', '/api/avatar/import', { as: 'player', body: { userId: '1/../../x' } });
      assert.strictEqual(badId.status, 400);
      assert.strictEqual(badId.body.error, 'invalid_user_id');

      for (const path of ['/api/avatar/oauth/status', '/api/avatar/oauth/start', '/api/avatar/oauth/disconnect']) {
        const method = path.endsWith('status') ? 'GET' : 'POST';
        assert.strictEqual((await call(method, path, { as: 'player' })).status, 404, `${path} is removed`);
      }
      console.log('✓ Avatar route guards passed');
    }

    // Test 4: Live server data needs a session; the whole server is police and staff only
    {
      for (const path of ['/api/erlc/player?robloxId=5002', '/api/erlc/server', '/api/server/live', '/api/server/shifts', '/api/server/events']) {
        assert.strictEqual((await call('GET', path)).status, 401, `${path} without a session`);
      }
      for (const path of ['/api/erlc/server', '/api/server/live']) {
        const res = await call('GET', path, { as: 'player' });
        assert.strictEqual(res.status, 403, `${path} for a player`);
        assert.strictEqual(res.body.error, 'police_or_staff_required');
        assert.strictEqual((await call('GET', path, { as: 'cop' })).status, 200, `${path} for police`);
        assert.strictEqual((await call('GET', path, { as: 'staff' })).status, 200, `${path} for staff`);
      }
      assert.strictEqual((await call('GET', '/api/server/shifts', { as: 'player' })).status, 200);

      // A player asking for someone else gets themselves, and only their own kill logs
      const self = await call('GET', '/api/erlc/player?robloxId=5002&username=Bob', { as: 'player' });
      assert.strictEqual(self.status, 200);
      assert.strictEqual(self.body.player.Player, 'Ann:5001');
      assert.deepStrictEqual(self.body.killLogs.map((k) => k.Timestamp), [1]);

      const lookup = await call('GET', '/api/erlc/player?robloxId=5002', { as: 'cop' });
      assert.strictEqual(lookup.body.player.Player, 'Bob:5002', 'police may look up anyone');
      assert.strictEqual(lookup.body.killLogs.length, 2);
      console.log('✓ Live server data guards passed');
    }

    // Test 5: CORS allows NightUi and the app's local origins only
    {
      for (const origin of [
        'https://nightui.awtadlabs.com',
        'http://127.0.0.1:37373',
        'http://localhost:5173',
        'http://tauri.localhost',
        'https://tauri.localhost',
        'tauri://localhost',
        undefined,
      ]) {
        assert.strictEqual(isOriginAllowed(origin), true, `allowed: ${origin}`);
      }
      for (const origin of [
        'https://evil.example',
        'https://nightui.awtadlabs.com.evil.example',
        'http://127.0.0.1.evil.example',
        'http://localhost.evil.example:80',
        'https://nightrp.awtadlabs.com',
      ]) {
        assert.strictEqual(isOriginAllowed(origin), false, `refused: ${origin}`);
      }
      console.log('✓ CORS origin list passed');
    }
  } finally {
    server.close();
  }
  console.log('--- All route security tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Route security tests failed:', err);
  process.exit(1);
});
