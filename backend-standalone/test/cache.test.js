// ============================================================
// Night Town API - Cache Service Unit Tests
// Verifies dual-mode caching (In-Memory fallback & operations)
// ============================================================

const assert = require('node:assert');
const { CacheService } = require('../src/services/cacheService');

async function runCacheTests() {
  console.log('--- Running Cache Service Tests ---');

  // Test 1: In-Memory Mode Initialization & Basic Operations
  {
    const cache = new CacheService({ enabled: true, forceMemory: true });
    assert.strictEqual(cache.isRedis(), false, 'Cache should be in In-Memory mode');

    // Set and Get string
    await cache.set('test:key1', 'hello world', 10);
    const val1 = await cache.get('test:key1');
    assert.strictEqual(val1, 'hello world', 'String value should match');

    // Set and Get complex object
    const complexObj = { id: 123, user: 'JohnDoe', roles: ['admin', 'police'] };
    await cache.set('test:obj', complexObj, 10);
    const retrievedObj = await cache.get('test:obj');
    assert.deepStrictEqual(retrievedObj, complexObj, 'Object structure should match');

    // Delete
    await cache.del('test:key1');
    const afterDel = await cache.get('test:key1');
    assert.strictEqual(afterDel, null, 'Deleted key should return null');

    console.log('✓ In-memory basic get/set/del operations passed');
  }

  // Test 2: TTL Expiration in Memory
  {
    const cache = new CacheService({ enabled: true, forceMemory: true });
    // Set with 1-second TTL
    await cache.set('test:expiring', 'fast-fade', 1);
    const immediate = await cache.get('test:expiring');
    assert.strictEqual(immediate, 'fast-fade', 'Key should exist immediately');

    // Wait 1.1s for expiration
    await new Promise((r) => setTimeout(r, 1100));
    const expired = await cache.get('test:expiring');
    assert.strictEqual(expired, null, 'Expired key must return null');

    console.log('✓ TTL expiration passed');
  }

  // Test 3: Unconfigured or Graceful Fallback
  {
    // Invalid Redis URL with short connection timeout should fallback to memory gracefully
    const cache = new CacheService({
      redisUrl: 'redis://127.0.0.1:54321', // Unreachable port
      connectTimeoutMs: 200,
    });

    // Operations should NOT throw exceptions
    await cache.set('test:fallback', { safe: true }, 5);
    const val = await cache.get('test:fallback');
    assert.deepStrictEqual(val, { safe: true }, 'Operations during fallback should succeed');

    await cache.close();
    console.log('✓ Graceful fallback on unreachable Redis passed');
  }

  console.log('All cache unit tests passed successfully!\n');
}

if (require.main === module) {
  runCacheTests().catch((err) => {
    console.error('Cache unit test failure:', err);
    process.exit(1);
  });
}

module.exports = { runCacheTests };
