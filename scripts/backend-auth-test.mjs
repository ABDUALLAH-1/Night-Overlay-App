/*
 * Smoke test for the account sign-in contract (docs/ACCOUNTS.md) against a
 * running backend. The Discord and Roblox steps need a browser, so this checks
 * everything around them; backend-standalone/test/accounts.test.js covers the
 * full flow with fake providers.
 *
 * Usage:
 *   node scripts/backend-auth-test.mjs http://127.0.0.1:20026
 */

import assert from 'node:assert/strict';

const base = (process.argv[2] || 'http://127.0.0.1:20026').replace(/\/$/, '');

async function call(method, path, { body, token } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    // Pages answer HTML.
  }
  return { status: res.status, data, headers: res.headers };
}

async function run() {
  for (const path of ['/api/auth/check-device', '/api/auth/roblox-verify']) {
    const method = path.endsWith('check-device') ? 'GET' : 'POST';
    const res = await call(method, path);
    assert.equal(res.status, 410, `${path} must be retired`);
    assert.equal(res.data.error, 'gone');
  }
  const devLogin = await call('POST', '/api/auth/discord/dev-login', { body: { username: 'x' } });
  assert.equal(devLogin.status, 404, 'dev-login must not exist');
  console.log('ok - old token routes are retired');

  const me = await call('GET', '/api/auth/me');
  assert.equal(me.status, 401);
  assert.ok(me.data.message && me.data.messageAr, 'refusals come in English and Arabic');
  const oldToken = await call('GET', '/api/auth/me', { token: `nightos_dt_${'0'.repeat(64)}` });
  assert.equal(oldToken.status, 401);
  console.log('ok - /api/auth/me needs a session token');

  const start = await call('POST', '/api/auth/login/start', { body: { deviceLabel: 'smoke test' } });
  if (start.status === 503) {
    assert.equal(start.data.error, 'sign_in_unavailable');
    console.log('ok - sign-in reports 503 while OAuth or the Discord gate is not configured');
  } else {
    assert.equal(start.status, 200);
    const { loginId, pollSecret, url } = start.data;
    assert.ok(loginId && pollSecret && url.endsWith(`/api/auth/login/${loginId}/page`));

    const page = await call('GET', `/api/auth/login/${loginId}/page`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') || '', /default-src/);

    const wrongSecret = await call('POST', '/api/auth/login/poll', { body: { loginId, pollSecret: 'x'.repeat(43) } });
    assert.equal(wrongSecret.status, 404, 'the poll secret is required');

    const pending = await call('POST', '/api/auth/login/poll', { body: { loginId, pollSecret } });
    assert.equal(pending.status, 200);
    assert.equal(pending.data.status, 'pending');
    assert.deepEqual(pending.data.steps, { discord: false, roblox: false });
    console.log('ok - a login starts, serves its page and polls as pending');
  }

  const logout = await call('POST', '/api/auth/logout');
  assert.equal(logout.status, 200);
  console.log('ok - logout without a session is harmless');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
