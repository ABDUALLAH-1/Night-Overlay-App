/*
 * Integration test for the NightOS device-token auth flow.
 *
 * Usage:
 *   node scripts/backend-auth-test.mjs http://127.0.0.1:20026
 *
 * Requires a backend instance with a reachable MongoDB.
 */

import assert from 'node:assert/strict';

const base = (process.argv[2] || 'http://127.0.0.1:20026').replace(/\/$/, '');
const hwid = 'nightos-integration-test-hwid';
const robloxId = '2823312235';

async function json(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

async function run() {
  const devLogin = await fetch(`${base}/api/auth/discord/dev-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'TokenTest', deviceHwid: hwid }),
  });

  if (devLogin.status === 404) {
    const check = await fetch(`${base}/api/auth/check-device`, { headers: { 'x-hwid': hwid } });
    assert.equal(check.status, 200);
    const checked = await json(check);
    assert.equal(checked.verified, true, 'device must already be bound for the production test');
    assert.match(checked.token, /^nightos_dt_[0-9a-f]{64}$/);

    const fresh = await fetch(`${base}/api/player/${robloxId}/characters`, {
      headers: { authorization: `Bearer ${checked.token}` },
    });
    assert.notEqual(fresh.status, 401, 'device token must be accepted in production');
    console.log('ok - production check-device issues a working token');

    const anonymous = await fetch(`${base}/api/player/${robloxId}/characters`);
    assert.equal(anonymous.status, 401, 'anonymous access must be rejected in production');
    console.log('ok - anonymous access rejected in production');

    const action = await fetch(`${base}/api/mdt/action`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `nightos_device=${checked.token}`,
      },
      body: JSON.stringify({ event: 'integration_test', data: { ok: true } }),
    });
    assert.equal(action.status, 200);
    console.log('ok - cookie-authenticated MDT action accepted in production');

    console.log('\nAll production device-token tests passed.');
    return;
  }

  assert.equal(devLogin.status, 200);
  const login = await json(devLogin);
  assert.equal(login.success, true);
  assert.match(login.token, /^nightos_dt_[0-9a-f]{64}$/);
  const loginCookies = devLogin.headers.getSetCookie();
  const loginCookie = loginCookies.find((value) => value.startsWith('nightos_device='));
  assert.ok(loginCookie, 'device cookie was not set');
  assert.match(loginCookie, /HttpOnly/i);
  assert.match(loginCookie, /SameSite=Lax/i);
  console.log('ok - dev-login issues a device token + HttpOnly cookie');

  const check = await fetch(`${base}/api/auth/check-device`, { headers: { 'x-hwid': hwid } });
  assert.equal(check.status, 200);
  const checked = await json(check);
  assert.equal(checked.verified, true);
  assert.match(checked.token, /^nightos_dt_[0-9a-f]{64}$/);
  assert.notEqual(checked.token, login.token, 'check-device must rotate the token');
  console.log('ok - check-device rotates the token');

  const stale = await fetch(`${base}/api/player/${robloxId}/characters`, {
    headers: { authorization: `Bearer ${login.token}` },
  });
  assert.equal(stale.status, 401, 'rotated token must be rejected');
  console.log('ok - rotated token is rejected');

  const fresh = await fetch(`${base}/api/player/${robloxId}/characters`, {
    headers: { authorization: `Bearer ${checked.token}` },
  });
  assert.notEqual(fresh.status, 401, 'fresh token must be accepted');
  console.log(`ok - fresh token accepted (HTTP ${fresh.status})`);

  const anonymous = await fetch(`${base}/api/mdt/events`);
  assert.equal(anonymous.status, 401, 'anonymous SSE must be rejected');
  console.log('ok - anonymous SSE rejected');

  const action = await fetch(`${base}/api/mdt/action`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `nightos_device=${checked.token}`,
    },
    body: JSON.stringify({ event: 'integration_test', data: { ok: true } }),
  });
  assert.equal(action.status, 200, 'cookie-authenticated MDT action must be accepted');
  console.log('ok - cookie-authenticated MDT action accepted');

  const controller = new AbortController();
  const stream = await fetch(`${base}/api/mdt/events`, {
    headers: { cookie: `nightos_device=${checked.token}` },
    signal: controller.signal,
  });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get('content-type') || '', /text\/event-stream/);
  const reader = stream.body.getReader();
  const chunk = await reader.read();
  controller.abort();
  assert.match(new TextDecoder().decode(chunk.value || new Uint8Array()), /connected/);
  console.log('ok - cookie-authenticated SSE streams');

  const logout = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: { authorization: `Bearer ${checked.token}`, 'x-hwid': hwid },
  });
  assert.equal(logout.status, 200);
  console.log('ok - logout accepted');

  const afterLogout = await fetch(`${base}/api/auth/check-device`, { headers: { 'x-hwid': hwid } });
  const afterData = await json(afterLogout);
  assert.equal(afterData.verified, false, 'logout must remove the device binding');
  console.log('ok - logout removes the device binding');

  const signedOut = await fetch(`${base}/api/player/${robloxId}/characters`, {
    headers: { authorization: `Bearer ${checked.token}` },
  });
  assert.equal(signedOut.status, 401, 'revoked token must be rejected');
  console.log('ok - revoked token is rejected');

  console.log('\nAll device-token tests passed.');
}

run().catch((error) => {
  console.error('\nDevice-token test failed:', error);
  process.exitCode = 1;
});
