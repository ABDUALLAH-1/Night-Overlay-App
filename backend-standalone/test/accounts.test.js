// ============================================================
// Night Town API - Accounts and sign-in tests
// Runs the real routes on a local port against the in-memory database, with
// Roblox and Discord answered by a fake. Covers: both steps required, state
// and login reuse, the poll secret, one token per login, link rules, NightBot
// links and blacklist, the Discord server gate, bans, sessions and the
// legacy-token switch.
// ============================================================

process.env.RATE_LIMIT_PUBLIC_RPM = '100000';
process.env.RATE_LIMIT_PROTECTED_RPM = '100000';
process.env.NODE_ENV = 'production';
const AUTH_ENV = {
  ROBLOX_CLIENT_ID: 'rbx-client',
  ROBLOX_CLIENT_SECRET: 'rbx-secret',
  DISCORD_CLIENT_ID: 'dc-client',
  DISCORD_CLIENT_SECRET: 'dc-secret',
  DISCORD_WHITELIST_ROLE: 'whitelisted',
  DISCORD_BLOCKED_ROLES: 'Banned, Not Whitelisted',
  DISCORD_BOT_TOKEN: 'bot-token',
  PUBLIC_BASE_URL: 'https://nightui.example',
};

const assert = require('node:assert');
const crypto = require('node:crypto');
const express = require('express');
const { createMemoryDb } = require('./helpers/memoryDb');

// The routes and middleware read the database through src/db; point it at
// the in-memory one before they load.
const dbModule = require('../src/db');
// Loading src/db read .env; these tests choose every sign-in setting themselves.
for (const name of [...Object.keys(AUTH_ENV), 'DISCORD_GUILD_ID', 'DISCORD_REDIRECT_URI', 'ROBLOX_REDIRECT_URI', 'NIGHTBOT_DB_NAME', 'ALLOW_UNLINKED_DISCORD', 'LEGACY_DEVICE_TOKENS']) {
  delete process.env[name];
}
let db;
let nightbotDb;
dbModule.getDb = () => db;
dbModule.getNightbotDb = () => nightbotDb;

const { resetGate } = require('../src/services/discordGate');
const accounts = require('../src/services/accounts');
const { requireAuth } = require('../src/middleware/auth');
const authRoutes = require('../src/routes/auth');

const GUILD = '900000000000000001';
const ROLES = { whitelisted: '700000000000000001', banned: '700000000000000002', notWhitelisted: '700000000000000003' };
const DISCORD_A = '100000000000000001';
const DISCORD_B = '100000000000000002';
const ROBLOX_A = '5001';
const ROBLOX_B = '5002';

// ---- Fake Roblox and Discord ------------------------------------------------
const provider = {
  // code -> identity
  robloxCodes: new Map(),
  discordCodes: new Map(),
  // discord id -> role ids; missing = not a member
  members: new Map(),
  botMemberStatus: null,
  calls: [],
};

const realFetch = global.fetch;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

global.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  provider.calls.push(url);
  const auth = init.headers?.Authorization || '';
  const form = init.body instanceof URLSearchParams ? init.body : null;

  if (url === 'https://apis.roblox.com/oauth/v1/token') {
    const code = form.get('code');
    if (form.get('client_secret') !== 'rbx-secret' || !form.get('code_verifier')) return json(401, { error: 'invalid_client' });
    return provider.robloxCodes.has(code) ? json(200, { access_token: `rat_${code}` }) : json(400, { error: 'invalid_grant' });
  }
  if (url === 'https://apis.roblox.com/oauth/v1/userinfo') {
    const user = provider.robloxCodes.get(auth.replace('Bearer rat_', ''));
    return user ? json(200, user) : json(401, {});
  }
  if (url === 'https://discord.com/api/oauth2/token') {
    const code = form.get('code');
    if (form.get('client_secret') !== 'dc-secret' || !form.get('code_verifier')) return json(401, { error: 'invalid_client' });
    return provider.discordCodes.has(code) ? json(200, { access_token: `dat_${code}` }) : json(400, { error: 'invalid_grant' });
  }
  if (url === 'https://discord.com/api/v10/users/@me') {
    const user = provider.discordCodes.get(auth.replace('Bearer dat_', ''));
    return user ? json(200, user) : json(401, {});
  }
  if (url === `https://discord.com/api/v10/guilds/${GUILD}/roles`) {
    return json(200, [
      { id: ROLES.whitelisted, name: 'Whitelisted' },
      { id: ROLES.banned, name: 'Banned' },
      { id: ROLES.notWhitelisted, name: 'Not Whitelisted' },
      { id: GUILD, name: '@everyone' },
    ]);
  }
  const botMember = url.match(new RegExp(`^https://discord.com/api/v10/guilds/${GUILD}/members/(\\d+)$`));
  if (botMember) {
    assert.strictEqual(auth, 'Bot bot-token');
    if (provider.botMemberStatus) return json(provider.botMemberStatus, {});
    const roles = provider.members.get(botMember[1]);
    return roles ? json(200, { roles }) : json(404, { code: 10007 });
  }
  if (url === `https://discord.com/api/v10/users/@me/guilds/${GUILD}/member`) {
    const user = provider.discordCodes.get(auth.replace('Bearer dat_', ''));
    const roles = user && provider.members.get(user.id);
    return roles ? json(200, { roles }) : json(404, { code: 10004 });
  }
  throw new Error(`unexpected fetch ${url}`);
};

let codeCounter = 0;
function robloxCode(id, name = `player${id}`) {
  const code = `rc${++codeCounter}`;
  provider.robloxCodes.set(code, { sub: id, preferred_username: name, name: `${name} display`, picture: 'https://tr.rbxcdn.com/x.png' });
  return code;
}
function discordCode(id, name = `user${id.slice(-2)}`) {
  const code = `dc${++codeCounter}`;
  provider.discordCodes.set(code, { id, username: name, global_name: null, avatar: null });
  return code;
}

// ---- Local server -------------------------------------------------------
let base;
async function startServer() {
  const app = express();
  app.use(express.json());
  app.use(authRoutes);
  app.get('/test/protected', requireAuth, (req, res) => res.json({ user: req.robloxUser, accountId: req.account?.accountId ?? null }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return server;
}

async function call(method, path, { body, token, redirect = 'manual' } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, location: res.headers.get('location'), setCookie: res.headers.get('set-cookie') };
}

function freshDbs({ link = true, extraLinks = [], exclusions = [] } = {}) {
  db = createMemoryDb();
  for (const [name, specs] of Object.entries(require('../src/schema').INDEXES)) {
    for (const [key, options = {}] of specs) db.collection(name).createIndex(key, options);
  }
  nightbotDb = createMemoryDb({
    guild_configs: [{ _id: GUILD, roblox: {} }],
    roblox_links: [
      ...(link ? [{ discordUserId: DISCORD_A, robloxUserId: Number(ROBLOX_A), robloxUsername: 'playerA' }] : []),
      ...extraLinks,
    ],
    roblox_exclusions: exclusions,
  });
  provider.members = new Map([[DISCORD_A, [ROLES.whitelisted]], [DISCORD_B, [ROLES.whitelisted]]]);
  provider.botMemberStatus = null;
}

async function startLogin() {
  const res = await call('POST', '/api/auth/login/start', { body: { deviceLabel: 'Test PC <b>' } });
  assert.strictEqual(res.status, 200, JSON.stringify(res.data));
  return res.data;
}

/** Runs one provider step: start (302 to the provider), then the callback. Returns the callback response. */
async function doStep(loginId, which, code, { iss } = {}) {
  const start = await call('GET', `/api/auth/${which}/start?login=${loginId}`);
  assert.strictEqual(start.status, 302, `start ${which}: ${start.status}`);
  const authorize = new URL(start.location);
  assert.strictEqual(authorize.searchParams.get('code_challenge_method'), 'S256');
  const state = authorize.searchParams.get('state');
  const params = new URLSearchParams({ code, state });
  if (iss) params.set('iss', iss);
  const callback = await call('GET', `/api/auth/${which}/callback?${params}`);
  return { callback, state };
}

const poll = (login) => call('POST', '/api/auth/login/poll', { body: { loginId: login.loginId, pollSecret: login.pollSecret } });

async function signIn(discordId = DISCORD_A, robloxId = ROBLOX_A) {
  const login = await startLogin();
  await doStep(login.loginId, 'discord', discordCode(discordId));
  await doStep(login.loginId, 'roblox', robloxCode(robloxId, robloxId === ROBLOX_A ? 'playerA' : 'playerB'));
  return { login, result: await poll(login) };
}

async function runTests() {
  console.log('--- Running Accounts & Sign-in Tests ---');
  const server = await startServer();
  try {
    // Missing settings: sign-in refuses to start
    {
      freshDbs();
      const res = await call('POST', '/api/auth/login/start', {});
      assert.strictEqual(res.status, 503);
      assert.strictEqual(res.data.error, 'sign_in_unavailable');
      Object.assign(process.env, AUTH_ENV);
      resetGate();
      console.log('✓ Missing settings refuse sign-in with 503');
    }

    // A role name that does not exist keeps sign-in closed
    {
      process.env.DISCORD_BLOCKED_ROLES = 'Banned, Nope';
      resetGate();
      assert.strictEqual((await call('POST', '/api/auth/login/start', {})).status, 503);
      process.env.DISCORD_BLOCKED_ROLES = AUTH_ENV.DISCORD_BLOCKED_ROLES;
      resetGate();
      console.log('✓ An unknown role name keeps sign-in closed');
    }

    // Happy path: guild from NightBot, roles by name, account from both ids, token once
    {
      freshDbs();
      const login = await startLogin();
      assert.ok(login.url.startsWith('https://nightui.example/api/auth/login/'));
      assert.ok(!JSON.stringify(db.docs('login_requests')).includes(login.pollSecret), 'poll secret is stored hashed');

      const page = await call('GET', `/api/auth/login/${login.loginId}/page`);
      assert.strictEqual(page.status, 200);
      assert.ok(page.data.includes('Sign in with Discord') && page.data.includes('تسجيل الدخول'));

      await doStep(login.loginId, 'discord', discordCode(DISCORD_A));
      assert.deepStrictEqual((await poll(login)).data.steps, { discord: true, roblox: false }, 'Roblox is still required');
      const { callback } = await doStep(login.loginId, 'roblox', robloxCode(ROBLOX_A, 'playerA'));
      assert.strictEqual(callback.location, `/api/auth/login/${login.loginId}/page`);

      const done = await poll(login);
      assert.strictEqual(done.data.status, 'complete');
      assert.ok(done.data.token.startsWith('nightos_st_'));
      assert.strictEqual(done.data.account.robloxId, ROBLOX_A);
      assert.strictEqual(done.data.account.username, 'playerA', 'names come from Roblox');
      assert.strictEqual(done.data.account.discord.id, DISCORD_A);
      assert.strictEqual((await poll(login)).status, 410, 'the token is handed out once');

      const [account] = db.docs('accounts');
      assert.strictEqual(account.discord.id, DISCORD_A);
      assert.deepStrictEqual(account.roles, ['player']);
      const [session] = db.docs('sessions');
      assert.strictEqual(session.tokenHash, accounts.hashToken(done.data.token));
      assert.ok(!JSON.stringify(db.docs('sessions')).includes(done.data.token), 'only the hash is stored');
      assert.strictEqual(session.deviceLabel, 'Test PC b');
      assert.ok(!JSON.stringify(db.docs('login_requests')).includes('dat_'), 'no provider token is kept');

      const me = await call('GET', '/api/auth/me', { token: done.data.token });
      assert.strictEqual(me.status, 200);
      assert.strictEqual(me.data.account.accountId, account.accountId);
      assert.deepStrictEqual(me.data.account.discordGroups, [], 'no Discord-given jobs yet');
      assert.ok(me.setCookie?.startsWith(`nightos_session=${done.data.token};`), 'launch check renews the iframe cookie');
      assert.ok(/HttpOnly/i.test(me.setCookie));
      const protectedRes = await call('GET', '/test/protected', { token: done.data.token });
      assert.strictEqual(protectedRes.data.user.id, ROBLOX_A);
      assert.strictEqual(protectedRes.data.accountId, account.accountId);
      console.log('✓ Discord + Roblox create one account; the token comes once and works');

      // Same pair again: same account, new session
      const again = await signIn();
      assert.strictEqual(again.result.data.account.accountId, account.accountId);
      assert.strictEqual(db.docs('accounts').length, 1);
      console.log('✓ Signing in again reuses the account');
    }

    // Roblox only is not enough either
    {
      freshDbs();
      const login = await startLogin();
      await doStep(login.loginId, 'roblox', robloxCode(ROBLOX_A));
      const res = await poll(login);
      assert.strictEqual(res.data.status, 'pending');
      assert.deepStrictEqual(res.data.steps, { discord: false, roblox: true });
      console.log('✓ Both steps are required');
    }

    // State: unknown and reused states are refused; Discord issuer is checked
    {
      freshDbs();
      const login = await startLogin();
      const bad = await call('GET', `/api/auth/discord/callback?code=${discordCode(DISCORD_A)}&state=forged`);
      assert.strictEqual(bad.status, 400);
      const { state } = await doStep(login.loginId, 'discord', discordCode(DISCORD_A));
      const reused = await call('GET', `/api/auth/discord/callback?code=${discordCode(DISCORD_A)}&state=${state}`);
      assert.strictEqual(reused.status, 400, 'a state works once');

      const other = await startLogin();
      const mixUp = await doStep(other.loginId, 'discord', discordCode(DISCORD_A), { iss: 'https://evil.example' });
      assert.strictEqual(mixUp.callback.status, 400);
      const goodIss = await doStep(other.loginId, 'discord', discordCode(DISCORD_A), { iss: 'https://discord.com' });
      assert.strictEqual(goodIss.callback.status, 302);
      console.log('✓ Forged, reused and wrong-issuer callbacks are refused');
    }

    // Provider cancel and bad codes leave the request open with a message
    {
      freshDbs();
      const login = await startLogin();
      const start = await call('GET', `/api/auth/roblox/start?login=${login.loginId}`);
      const state = new URL(start.location).searchParams.get('state');
      const denied = await call('GET', `/api/auth/roblox/callback?error=access_denied&state=${state}`);
      assert.strictEqual(denied.status, 302);
      assert.strictEqual((await poll(login)).data.lastError, 'provider_denied');
      await doStep(login.loginId, 'roblox', 'unknown-code');
      assert.strictEqual((await poll(login)).data.lastError, 'code_rejected');
      const page = await call('GET', `/api/auth/login/${login.loginId}/page`);
      assert.ok(page.data.includes('rejected the sign-in code'));
      console.log('✓ Cancelled or bad codes can be retried');
    }

    // Poll secret
    {
      freshDbs();
      const login = await startLogin();
      assert.strictEqual((await call('POST', '/api/auth/login/poll', { body: { loginId: login.loginId } })).status, 400);
      const wrong = await call('POST', '/api/auth/login/poll', { body: { loginId: login.loginId, pollSecret: 'x'.repeat(43) } });
      assert.strictEqual(wrong.status, 404);
      console.log('✓ The poll secret is required');
    }

    // Expired login
    {
      freshDbs();
      const login = await startLogin();
      db.docs('login_requests')[0].expiresAt = new Date(Date.now() - 1000);
      assert.strictEqual((await call('GET', `/api/auth/discord/start?login=${login.loginId}`)).status, 410);
      assert.strictEqual((await call('GET', `/api/auth/login/${login.loginId}/page`)).status, 410);
      assert.strictEqual((await poll(login)).status, 410);
      console.log('✓ Expired logins are refused');
    }

    // Discord server gate
    {
      const refusedWith = async (roles, code) => {
        freshDbs();
        if (roles) provider.members.set(DISCORD_A, roles);
        else provider.members.delete(DISCORD_A);
        const login = await startLogin();
        await doStep(login.loginId, 'discord', discordCode(DISCORD_A));
        const res = await poll(login);
        assert.strictEqual(res.data.status, 'error');
        assert.strictEqual(res.data.error, code);
        assert.ok(res.data.messageAr, 'Arabic reason');
        assert.strictEqual((await call('GET', `/api/auth/roblox/start?login=${login.loginId}`)).status, 410, 'a refused login is closed');
        const page = await call('GET', `/api/auth/login/${login.loginId}/page`);
        assert.ok(page.data.includes(res.data.message.split('.')[0]));
      };
      await refusedWith(null, 'not_member');
      await refusedWith([ROLES.whitelisted, ROLES.banned], 'blocked_role');
      await refusedWith([ROLES.whitelisted, ROLES.notWhitelisted], 'blocked_role');
      await refusedWith([], 'not_whitelisted');
      console.log('✓ Not a member, blocked role and missing whitelist are refused');

      // Without a bot the user's own token reads the membership
      delete process.env.DISCORD_BOT_TOKEN;
      process.env.DISCORD_WHITELIST_ROLE = ROLES.whitelisted;
      process.env.DISCORD_BLOCKED_ROLES = `${ROLES.banned},${ROLES.notWhitelisted}`;
      resetGate();
      freshDbs();
      provider.calls = [];
      const { result } = await signIn();
      assert.strictEqual(result.data.status, 'complete');
      assert.ok(provider.calls.includes(`https://discord.com/api/v10/users/@me/guilds/${GUILD}/member`));
      assert.ok(!provider.calls.some((url) => url.includes('/members/')), 'no bot call without a bot token');
      process.env.DISCORD_BLOCKED_ROLES = 'Banned';
      resetGate();
      assert.strictEqual((await call('POST', '/api/auth/login/start', {})).status, 503, 'role names need the bot');
      Object.assign(process.env, AUTH_ENV);
      resetGate();
      console.log('✓ Without a bot: ids only, membership read with the player token');
    }

    // NightBot: verified link must match, unlinked needs the switch, blacklist
    {
      freshDbs({ extraLinks: [{ discordUserId: DISCORD_B, robloxUserId: Number(ROBLOX_A), robloxUsername: 'playerA' }] });
      const mismatch = (await signIn(DISCORD_B, ROBLOX_B)).result.data;
      assert.strictEqual(mismatch.error, 'nightbot_link_mismatch');
      assert.ok(mismatch.message.includes('playerA') && mismatch.messageAr.includes('playerA'));

      freshDbs({ link: false });
      assert.strictEqual((await signIn()).result.data.error, 'nightbot_link_missing');
      process.env.ALLOW_UNLINKED_DISCORD = 'true';
      assert.strictEqual((await signIn()).result.data.status, 'complete');
      delete process.env.ALLOW_UNLINKED_DISCORD;

      freshDbs({ exclusions: [{ guildId: GUILD, robloxUserId: Number(ROBLOX_A), reason: 'alt' }] });
      assert.strictEqual((await signIn()).result.data.error, 'roblox_excluded');
      assert.strictEqual(db.docs('accounts').length, 0);
      assert.ok(db.docs('account_audit').some((a) => a.type === 'sign_in_refused' && a.reason === 'roblox_excluded'));
      console.log('✓ NightBot link must match; unlinked and blacklisted are refused');
    }

    // Link rules, both ways
    {
      freshDbs();
      const discordA = { id: DISCORD_A, username: 'a' };
      const discordB = { id: DISCORD_B, username: 'b' };
      const robloxA = { id: ROBLOX_A, username: 'playerA', displayName: 'A' };
      const robloxB = { id: ROBLOX_B, username: 'playerB', displayName: 'B' };
      assert.ok((await accounts.linkAccount(db, { discord: discordA, roblox: robloxA })).account);
      assert.strictEqual((await accounts.linkAccount(db, { discord: discordA, roblox: robloxB })).refusal.error, 'discord_linked_elsewhere');
      assert.strictEqual((await accounts.linkAccount(db, { discord: discordB, roblox: robloxA })).refusal.error, 'roblox_linked_elsewhere');
      assert.strictEqual(db.docs('accounts').length, 1);

      const racing = await Promise.all([
        accounts.linkAccount(db, { discord: discordB, roblox: robloxB }),
        accounts.linkAccount(db, { discord: discordB, roblox: robloxB }),
      ]);
      assert.ok(racing.every((r) => r.account));
      assert.strictEqual(racing[0].account.accountId, racing[1].account.accountId);
      assert.strictEqual(db.docs('accounts').length, 2);
      console.log('✓ A mismatched link is refused either way; racing first sign-ins make one account');
    }

    // Bans
    {
      freshDbs();
      const first = await signIn();
      const token = first.result.data.token;
      db.docs('accounts')[0].status = 'banned';
      db.docs('accounts')[0].ban = { reason: 'test', by: 'staff', until: null };
      assert.strictEqual((await call('GET', '/test/protected', { token })).status, 403);
      assert.strictEqual((await signIn()).result.data.error, 'banned');
      db.docs('accounts')[0].ban.until = new Date(Date.now() - 1000);
      assert.strictEqual((await call('GET', '/test/protected', { token })).status, 200, 'an ended ban lets the player back');
      console.log('✓ Banned accounts cannot sign in or use a session');
    }

    // Sessions: expiry, logout, revoke-all
    {
      freshDbs();
      const one = (await signIn()).result.data.token;
      const two = (await signIn()).result.data.token;
      db.docs('sessions')[0].expiresAt = new Date(Date.now() - 1000);
      assert.strictEqual((await call('GET', '/test/protected', { token: one })).status, 401, 'expired');
      assert.strictEqual((await call('GET', '/test/protected', { token: two })).status, 200);

      const three = (await signIn()).result.data.token;
      await call('POST', '/api/auth/logout', { token: two });
      assert.strictEqual((await call('GET', '/test/protected', { token: two })).status, 401, 'logged out');
      assert.strictEqual((await call('GET', '/test/protected', { token: three })).status, 200, 'logout ends only its own session');

      const four = (await signIn()).result.data.token;
      const all = await call('POST', '/api/auth/sessions/revoke-all', { token: three });
      assert.strictEqual(all.data.revoked, 2);
      assert.strictEqual((await call('GET', '/test/protected', { token: four })).status, 401);
      console.log('✓ Sessions expire, log out alone and can all be revoked');

      // Sliding expiry
      const five = (await signIn()).result.data.token;
      const session = db.docs('sessions').find((s) => s.tokenHash === accounts.hashToken(five));
      session.lastSeenAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
      session.expiresAt = new Date(Date.now() + 60 * 1000);
      await call('GET', '/test/protected', { token: five });
      assert.ok(session.expiresAt > new Date(Date.now() + accounts.SESSION_TTL_MS - 60 * 1000), 'use extends the session');
      console.log('✓ Sessions slide forward when used');
    }

    // Bot re-check: every 6 hours, on /me now; failure revokes, Discord down does not
    {
      freshDbs();
      const token = (await signIn()).result.data.token;
      const session = db.docs('sessions')[0];
      provider.members.set(DISCORD_A, [ROLES.whitelisted, ROLES.banned]);
      assert.strictEqual((await call('GET', '/test/protected', { token })).status, 200, 'not due yet');

      provider.botMemberStatus = 500;
      const meDown = await call('GET', '/api/auth/me', { token });
      assert.strictEqual(meDown.status, 200, 'Discord down keeps the session');
      assert.strictEqual(session.memberCheck.result, 'error');
      provider.botMemberStatus = null;

      session.memberCheck.nextCheckAt = new Date(Date.now() - 1000);
      const revoked = await call('GET', '/test/protected', { token });
      assert.strictEqual(revoked.status, 403);
      assert.strictEqual(revoked.data.error, 'blocked_role');
      assert.ok(session.revokedAt instanceof Date);
      assert.strictEqual((await call('GET', '/test/protected', { token })).status, 401);

      const token2 = (await signIn(DISCORD_B, ROBLOX_B)).result;
      assert.strictEqual(token2.data.error, 'nightbot_link_missing');
      process.env.ALLOW_UNLINKED_DISCORD = 'true';
      const tokenB = (await signIn(DISCORD_B, ROBLOX_B)).result.data.token;
      provider.members.delete(DISCORD_B);
      const me = await call('GET', '/api/auth/me', { token: tokenB });
      assert.strictEqual(me.status, 403, '/me re-checks now');
      assert.strictEqual(me.data.error, 'not_member');
      delete process.env.ALLOW_UNLINKED_DISCORD;
      console.log('✓ The bot re-check signs out players who lost the whitelist');
    }

    // Legacy tokens and retired routes
    {
      freshDbs();
      const legacy = `nightos_dt_${crypto.randomBytes(32).toString('hex')}`;
      db.collection('auth_devices').insertRaw({ hwid: 'H1', tokenHash: accounts.hashToken(legacy), user: { robloxId: ROBLOX_A, robloxUsername: 'playerA' } });
      const off = await call('GET', '/test/protected', { token: legacy });
      assert.strictEqual(off.status, 401);
      assert.strictEqual(off.data.error, 'legacy_token_retired');
      process.env.LEGACY_DEVICE_TOKENS = 'true';
      const on = await call('GET', '/test/protected', { token: legacy });
      assert.strictEqual(on.status, 200);
      assert.strictEqual(on.data.user.id, ROBLOX_A);
      delete process.env.LEGACY_DEVICE_TOKENS;

      assert.strictEqual((await call('GET', '/api/auth/check-device')).status, 410);
      assert.strictEqual((await call('POST', '/api/auth/roblox-verify', { body: { robloxUsername: 'x', deviceHwid: 'H1' } })).status, 410);
      assert.strictEqual((await call('POST', '/api/auth/discord/dev-login', { body: {} })).status, 404);
      console.log('✓ Old device tokens only behind the switch; old routes are gone');
    }

    // The page escapes provider names
    {
      freshDbs();
      process.env.ALLOW_UNLINKED_DISCORD = 'true';
      const login = await startLogin();
      const code = `dc${++codeCounter}`;
      provider.discordCodes.set(code, { id: DISCORD_B, username: '<script>alert(1)</script>', global_name: '"><img src=x>', avatar: null });
      await doStep(login.loginId, 'discord', code);
      const page = await call('GET', `/api/auth/login/${login.loginId}/page`);
      assert.ok(!page.data.includes('<script>alert'), 'escaped');
      assert.ok(!page.data.includes('<img src=x>'));
      assert.ok(page.data.includes('&lt;script&gt;'));
      delete process.env.ALLOW_UNLINKED_DISCORD;
      console.log('✓ The sign-in page escapes names');
    }
  } finally {
    server.close();
  }
  console.log('--- All accounts tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Accounts tests failed:', err);
  process.exit(1);
});
