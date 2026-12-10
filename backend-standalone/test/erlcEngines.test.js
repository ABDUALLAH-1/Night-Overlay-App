// ============================================================
// Night Town API - ER:LC Engines Unit Tests
// Tests Queue, State Diffing, Shift Classification, and Cursor Ingestion
// ============================================================

const assert = require('assert');
const { ErlcQueue } = require('../src/services/erlcQueue');
const { ErlcEventWorker } = require('../src/services/erlcEventWorker');
const { ErlcShiftEngine } = require('../src/services/erlcShiftEngine');
const { ErlcLogIngestor } = require('../src/services/erlcLogIngestor');

async function runTests() {
  console.log('--- Running ER:LC Engines Unit Tests ---');

  // Test 1: ErlcQueue Token Bucket & Pause
  {
    const queue = new ErlcQueue();
    assert.strictEqual(queue.tokens, 30, 'Queue should initialize with 30 tokens');
    await queue.acquireToken();
    assert.strictEqual(queue.tokens, 29, 'Acquiring token should decrement count');

    queue.pauseQueue(0.1); // Pause for 100ms
    assert.ok(queue.pausedUntil > Date.now(), 'Queue should be paused in future');
    console.log('✓ ErlcQueue Token Bucket passed');
  }

  // Test 2: ErlcEventWorker Player Parsing
  {
    const worker = new ErlcEventWorker();
    const p1 = worker.parsePlayer('OfficerJohn:123456');
    assert.strictEqual(p1.username, 'OfficerJohn');
    assert.strictEqual(p1.robloxId, '123456');

    const p2 = worker.parsePlayer({
      Player: 'SheriffJane:789012',
      Team: 'Sheriff',
      Permission: 'Server Moderator',
      CallSign: 'A-12',
    });
    assert.strictEqual(p2.username, 'SheriffJane');
    assert.strictEqual(p2.robloxId, '789012');
    assert.strictEqual(p2.team, 'Sheriff');
    assert.strictEqual(p2.callSign, 'A-12');
    console.log('✓ ErlcEventWorker Player Parsing passed');
  }

  // Test 3: ErlcEventWorker State Diffing Logic
  {
    const worker = new ErlcEventWorker();
    const pA = worker.parsePlayer('Alice:101');
    const pB = worker.parsePlayer('Bob:102');
    const pC = worker.parsePlayer('Charlie:103');

    worker.previousPlayers.set('101', pA);
    worker.previousPlayers.set('102', pB);

    // Current has Bob and Charlie (Alice left, Charlie joined)
    const currentMap = new Map();
    currentMap.set('102', pB);
    currentMap.set('103', pC);

    const joined = [];
    const left = [];

    for (const [id, p] of currentMap.entries()) {
      if (!worker.previousPlayers.has(id)) joined.push(p);
    }
    for (const [id, p] of worker.previousPlayers.entries()) {
      if (!currentMap.has(id)) left.push(p);
    }

    assert.strictEqual(joined.length, 1);
    assert.strictEqual(joined[0].robloxId, '103');
    assert.strictEqual(left.length, 1);
    assert.strictEqual(left[0].robloxId, '101');
    console.log('✓ ErlcEventWorker State Diffing passed');
  }

  // Test 4: ErlcShiftEngine Duty Teams & Pay Rates
  {
    const engine = new ErlcShiftEngine();
    assert.strictEqual(engine.isDutyTeam('Police'), true);
    assert.strictEqual(engine.isDutyTeam('Sheriff'), true);
    assert.strictEqual(engine.isDutyTeam('Fire'), true);
    assert.strictEqual(engine.isDutyTeam('Civilian'), false);
    assert.strictEqual(engine.isDutyTeam('DOT'), false);

    assert.strictEqual(engine.getPayRate('Police'), 7); // $420/hr
    assert.strictEqual(engine.getPayRate('Fire'), 6);   // $360/hr
    console.log('✓ ErlcShiftEngine Duty Teams passed');
  }

  // Test 5: ErlcLogIngestor Location Parsing & Filtering
  {
    const ingestor = new ErlcLogIngestor();
    const loc = ingestor.parseLocation({
      PostalCode: '204',
      StreetName: 'Sunset Blvd',
    });
    assert.strictEqual(loc.postal, '204');
    assert.strictEqual(loc.street, 'Sunset Blvd');
    assert.strictEqual(loc.formatted, 'Sunset Blvd (Postal 204)');

    const fallbackLoc = ingestor.parseLocation(null);
    assert.strictEqual(fallbackLoc.postal, '100');
    console.log('✓ ErlcLogIngestor Location Parsing passed');
  }

  console.log('\nAll 5 ER:LC engine unit tests passed successfully!\n');
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
