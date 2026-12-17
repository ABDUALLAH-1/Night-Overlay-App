// ============================================================
// Night Town API - Unit Tests
// Tests pure crypto, config sanitization, auth helpers and rate limiting
// ============================================================

const assert = require('node:assert');
const crypto = require('node:crypto');
const { createPasswordRecord, verifyPassword } = require('../src/services/cryptoService');
const { getSanitizedConfig } = require('../src/config');
const { isPoliceJob, extractBearerToken } = require('../src/middleware/auth');
const { createRateLimiter } = require('../src/middleware/rateLimiter');
const { runCacheTests } = require('./cache.test');

async function runTests() {
  console.log('--- Running Night Town API Unit Tests ---');

  // Test 1: Scrypt Password Creation & Verification
  {
    const password = 'TacticalSecurePassword123!';
    const record = createPasswordRecord(password);
    assert.strictEqual(record.algo, 'scrypt', 'Record should have scrypt algorithm');
    assert.strictEqual(typeof record.salt, 'string', 'Salt should be a string');
    assert.ok(Buffer.isBuffer(record.digest), 'Digest should be a Buffer');

    const ok = verifyPassword(password, record);
    assert.strictEqual(ok, true, 'Valid password should verify successfully');

    const bad = verifyPassword('WrongPassword', record);
    assert.strictEqual(bad, false, 'Invalid password should fail verification');

    const empty = verifyPassword('', record);
    assert.strictEqual(empty, false, 'Empty password should fail verification');
    console.log('✓ Scrypt password creation & verification passed');
  }

  // Test 2: Legacy SHA-256 Backward Compatibility
  {
    const password = 'LegacyPassword987';
    const salt = '12345678abcdef';
    const digest = crypto.createHash('sha256').update(salt + password).digest();
    const legacyRecord = { salt, digest };

    const ok = verifyPassword(password, legacyRecord);
    assert.strictEqual(ok, true, 'Legacy SHA-256 password should verify successfully');

    const bad = verifyPassword('BadLegacy', legacyRecord);
    assert.strictEqual(bad, false, 'Incorrect legacy password should fail verification');
    console.log('✓ Legacy SHA-256 backward compatibility passed');
  }

  // Test 3: Config Sanitization (Zero secret leaks)
  {
    const sanitized = getSanitizedConfig();
    assert.strictEqual(typeof sanitized.port, 'number', 'Port should be number');
    assert.strictEqual(sanitized.env, 'production', 'Env should match default production');
    assert.ok(!sanitized.mongo.uri, 'Mongo URI must never be present in sanitized config');
    assert.ok(!sanitized.livekit.apiKey, 'LiveKit API key must never be present in sanitized config');
    assert.ok(!sanitized.livekit.apiSecret, 'LiveKit API secret must never be present in sanitized config');
    assert.ok(!sanitized.erlc.key, 'ERLC key must never be present in sanitized config');
    console.log('✓ Config sanitization passed');
  }

  // Test 4: Police Job Classification
  {
    assert.strictEqual(isPoliceJob('police'), true);
    assert.strictEqual(isPoliceJob({ name: 'sheriff', label: 'Deputy' }), true);
    assert.strictEqual(isPoliceJob({ name: ' Police ' }), true, 'ids match case-insensitively');
    // Exact ids only: no substring matches, and the label never counts
    assert.strictEqual(isPoliceJob({ name: 'lspd_officer' }), false);
    assert.strictEqual(isPoliceJob({ name: 'civilian', label: 'LEO Dispatch' }), false);
    assert.strictEqual(isPoliceJob({ name: 'copilot' }), false);
    assert.strictEqual(isPoliceJob({ name: 'police_cadet_fake' }), false);
    assert.strictEqual(isPoliceJob('unemployed'), false);
    assert.strictEqual(isPoliceJob({ name: 'ems', label: 'Paramedic' }), false);
    assert.strictEqual(isPoliceJob(null), false);
    console.log('✓ Police job classification passed');
  }

  // Test 5: Bearer Token Extraction
  {
    assert.strictEqual(extractBearerToken({ headers: { authorization: 'Bearer test-token-123' } }), 'test-token-123');
    assert.strictEqual(extractBearerToken({ headers: { authorization: 'bearer token_xyz' } }), 'token_xyz');
    assert.strictEqual(extractBearerToken({ headers: { authorization: 'Basic dXNlcjpwYXNz' } }), null);
    assert.strictEqual(extractBearerToken({ headers: {} }), null);
    console.log('✓ Bearer token extraction passed');
  }

  // Test 6: In-Memory Rate Limiter
  {
    const limiter = createRateLimiter({ windowMs: 1000, maxRequests: 2, name: 'test' });
    const req = { headers: {}, ip: '192.168.1.100', socket: {} };
    // Faked forwarding headers must not give the caller a fresh limit
    const spoofed = (n) => ({ headers: { 'x-forwarded-for': `10.0.0.${n}`, 'cf-connecting-ip': `10.1.0.${n}` }, ip: '192.168.1.100', socket: {} });
    let statusSet = 0;
    let jsonSet = null;
    let nextCalled = 0;

    const mockRes = () => ({
      setHeader: () => {},
      status: (s) => {
        statusSet = s;
        return {
          json: (j) => {
            jsonSet = j;
          },
        };
      },
    });

    limiter(req, mockRes(), () => nextCalled++);
    limiter(req, mockRes(), () => nextCalled++);
    limiter(req, mockRes(), () => nextCalled++);

    assert.strictEqual(nextCalled, 2, 'First 2 requests should call next()');
    assert.strictEqual(statusSet, 429, '3rd request should receive 429 status');
    assert.strictEqual(jsonSet.error, 'rate_limited', '3rd request should receive rate_limited error');
    statusSet = 0;
    limiter(spoofed(1), mockRes(), () => nextCalled++);
    limiter(spoofed(2), mockRes(), () => nextCalled++);
    assert.strictEqual(nextCalled, 2, 'changing X-Forwarded-For or CF-Connecting-IP must not reset the limit');
    assert.strictEqual(statusSet, 429);
    console.log('✓ In-memory rate limiter passed');
  }

  console.log('\nAll 6 unit tests passed successfully!\n');

  // Run Cache Service Tests
  await runCacheTests();
}

runTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
