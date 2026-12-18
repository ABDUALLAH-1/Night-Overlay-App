/*
 * End-to-end smoke test for the NightOS single-origin shell.
 *
 * It starts a mock backend, launches the compiled app with `--headless-shell`
 * and verifies that the Rust proxy preserves:
 *   - methods, query strings and JSON bodies
 *   - SSE chunks without buffering
 *   - Set-Cookie attributes rewritten for http://127.0.0.1
 *   - static assets and SPA fallback from `dist/`
 *
 * Usage:
 *   cargo build --manifest-path src-tauri/Cargo.toml
 *   node scripts/proxy-smoke.mjs
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targetDir = process.env.CARGO_TARGET_DIR
  ? path.resolve(process.env.CARGO_TARGET_DIR)
  : path.join(root, 'src-tauri', 'target');
const exe = path.join(targetDir, 'debug', process.platform === 'win32' ? 'nightos-overlay.exe' : 'nightos-overlay');
const mockPort = 39999;

const mock = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${mockPort}`);

  if (url.pathname === '/api/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'mock-online', query: url.searchParams.get('q') }));
    return;
  }

  if (url.pathname === '/api/echo') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          method: req.method,
          body,
          forwardedFor: req.headers['x-forwarded-for'] ?? null,
          forwardedProto: req.headers['x-forwarded-proto'] ?? null,
          origin: req.headers.origin ?? null,
          host: req.headers.host ?? null,
        })
      );
    });
    return;
  }

  if (url.pathname === '/api/cookie') {
    res.writeHead(200, {
      'content-type': 'application/json',
      'set-cookie': [
        'nightos_session=abc123; Domain=nightrp.awtadlabs.com; Path=/; Secure; HttpOnly; SameSite=None',
        'nightos_guest=guest1; Path=/',
      ],
    });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/events') {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    res.write('data: one\n\n');
    setTimeout(() => res.write('data: two\n\n'), 250);
    setTimeout(() => {
      res.write('data: three\n\n');
      res.end();
    }, 500);
    return;
  }

  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'mock_not_found', path: url.pathname }));
});

function waitForShell(child) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('shell did not start in 20s')), 20_000);

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`shell exited early with code ${code}`));
    });
  });
}

async function waitForHealth(base) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`${base}/__nightos/health`);
      if (response.ok) return response.json();
    } catch {
      // not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('health endpoint never became ready');
}

function pass(name) {
  console.log(`ok - ${name}`);
}

async function run() {
  await new Promise((resolve) => mock.listen(mockPort, '127.0.0.1', resolve));

  const child = spawn(exe, ['--headless-shell'], {
    cwd: root,
    env: { ...process.env, NIGHTOS_BACKEND_URL: `http://127.0.0.1:${mockPort}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    const port = await waitForShell(child);
    const base = `http://127.0.0.1:${port}`;
    const health = await waitForHealth(base);
    assert.equal(health.proxy, true);
    pass('local health endpoint');

    const blocked = await fetch(`${base}/api/status`, {
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(blocked.status, 403);
    pass('cross-origin requests rejected');

    const allowedOrigin = await fetch(`${base}/api/status`, {
      headers: { origin: base },
    });
    assert.equal(allowedOrigin.status, 200);
    pass('same-origin requests allowed');

    const status = await fetch(`${base}/api/status?q=hello`);
    assert.equal(status.status, 200);
    assert.equal(status.headers.get('content-type')?.includes('application/json'), true);
    const statusBody = await status.json();
    assert.equal(statusBody.status, 'mock-online');
    assert.equal(statusBody.query, 'hello');
    pass('GET /api passthrough with query string');

    const echo = await fetch(`${base}/api/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hello: 'world' }),
    });
    assert.equal(echo.status, 201);
    const echoBody = await echo.json();
    assert.equal(echoBody.method, 'POST');
    assert.equal(echoBody.body, '{"hello":"world"}');
    assert.equal(echoBody.origin, null);
    assert.ok(echoBody.forwardedFor);
    assert.equal(echoBody.forwardedProto, 'http');
    pass('POST body + methods + forwarded headers');

    const cookie = await fetch(`${base}/api/cookie`);
    const cookies = cookie.headers.getSetCookie();
    const session = cookies.find((value) => value.startsWith('nightos_session='));
    const guest = cookies.find((value) => value.startsWith('nightos_guest='));
    assert.ok(session);
    assert.ok(guest);
    assert.equal(/domain=/i.test(session), false);
    assert.equal(/;\s*secure/i.test(session), false);
    assert.match(session, /SameSite=Lax/);
    assert.match(guest, /SameSite=Lax/);
    pass('Set-Cookie rewrite');

    const startedAt = Date.now();
    const stream = await fetch(`${base}/api/events`, {
      headers: { accept: 'text/event-stream' },
    });
    assert.equal(stream.headers.get('content-type')?.includes('text/event-stream'), true);

    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let firstChunkAt = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (firstChunkAt === null) firstChunkAt = Date.now();
      text += decoder.decode(value, { stream: true });
    }
    const finishedAt = Date.now();
    assert.match(text, /data: one/);
    assert.match(text, /data: three/);
    assert.ok(firstChunkAt !== null && firstChunkAt - startedAt < 400);
    assert.ok(finishedAt - firstChunkAt >= 350, 'SSE was buffered by the proxy');
    pass('SSE streaming without buffering');

    const index = await fetch(`${base}/`);
    assert.equal(index.status, 200);
    assert.equal(index.headers.get('content-type')?.includes('text/html'), true);
    const html = await index.text();
    assert.match(html, /<div id="root"><\/div>/i);
    pass('embedded index.html');

    const phone = await fetch(`${base}/phone/index.html`);
    assert.equal(phone.status, 200);
    assert.equal(phone.headers.get('content-type')?.includes('text/html'), true);
    pass('public iframe assets');

    const missing = await fetch(`${base}/assets/definitely-missing.js`);
    assert.equal(missing.status, 404);
    pass('missing asset returns 404 (no SPA fallback for files)');

    const spa = await fetch(`${base}/characters`, { headers: { accept: 'text/html' } });
    assert.equal(spa.status, 200);
    assert.match(await spa.text(), /<div id="root"><\/div>/i);
    pass('SPA fallback');

    console.log('\nAll proxy smoke tests passed.');
  } finally {
    child.kill();
    mock.close();
  }
}

run().catch((error) => {
  console.error('\nProxy smoke test failed:', error);
  process.exitCode = 1;
});
