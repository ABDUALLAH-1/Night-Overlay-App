// ============================================================
// Night Town API - Money Transaction Unit Tests
// Balance checks, ownership, transfers and racing requests with a mock DB
// ============================================================

const assert = require('node:assert');
const { applyMoneyTransaction, MAX_AMOUNT, VALET_FEE } = require('../src/services/moneyTransactions');

function createMockDb(characters, { failCredit = false } = {}) {
  const docs = characters.map((c, i) => ({ _id: `id${i}`, ...c }));
  const transfers = [];
  const fieldMatches = (doc, key, cond) => {
    if (cond && typeof cond === 'object' && '$gte' in cond) return doc[key] >= cond.$gte;
    if (cond && typeof cond === 'object' && '$exists' in cond) return (key in doc) === cond.$exists;
    return doc[key] === cond;
  };
  const matches = (doc, filter) =>
    Object.entries(filter).every(([key, cond]) =>
      key === '$or' ? cond.some((sub) => matches(doc, sub)) : fieldMatches(doc, key, cond)
    );
  // Every call yields first, so racing requests interleave as they would
  // against a real server; each update then runs as one step, like Mongo's.
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const apply = (doc, update) => {
    for (const [key, amount] of Object.entries(update.$inc || {})) doc[key] = (doc[key] ?? 0) + amount;
    Object.assign(doc, update.$set);
  };

  const characterCollection = {
    findOne: async (filter) => {
      await tick();
      const doc = docs.find((d) => matches(d, filter));
      return doc ? { ...doc } : null;
    },
    findOneAndUpdate: async (filter, update) => {
      await tick();
      const doc = docs.find((d) => matches(d, filter));
      if (!doc) return null;
      apply(doc, update);
      return { ...doc };
    },
    updateOne: async (filter, update) => {
      await tick();
      if (failCredit && update.$inc) throw new Error('credit failed');
      const doc = docs.find((d) => matches(d, filter));
      if (doc) apply(doc, update);
      return { matchedCount: doc ? 1 : 0 };
    },
  };

  const transferCollection = {
    insertOne: async (doc) => {
      const insertedId = `t${transfers.length}`;
      transfers.push({ _id: insertedId, ...doc });
      return { insertedId };
    },
    updateOne: async (filter, update) => {
      const doc = transfers.find((t) => t._id === filter._id);
      if (doc) Object.assign(doc, update.$set);
      return { matchedCount: doc ? 1 : 0 };
    },
  };

  return {
    docs,
    transfers,
    collection: (name) => (name === 'money_transfers' ? transferCollection : characterCollection),
  };
}

const ALICE = { citizenId: '101', robloxId: 'r1', cash: 1000, bank: 5000, iban: 'OK000101' };
const BOB = { citizenId: '202', robloxId: 'r2', cash: 0, bank: 100, iban: 'OK000202' };
const run = (db, params) => applyMoneyTransaction(db, { citizenId: '101', robloxId: 'r1', ...params });
const total = (doc) => doc.cash + doc.bank;

async function runTests() {
  console.log('--- Running Money Transaction Unit Tests ---');

  // Test 1: Deposit and withdraw move money between cash and bank, total kept
  {
    const db = createMockDb([ALICE]);
    const deposit = await run(db, { type: 'deposit', amount: 400 });
    assert.deepStrictEqual(deposit.body, { success: true, cash: 600, bank: 5400 });
    const withdraw = await run(db, { type: 'withdraw', amount: 2400.9 });
    assert.deepStrictEqual(withdraw.body, { success: true, cash: 3000, bank: 3000 });
    assert.strictEqual(total(db.docs[0]), 6000);
    console.log('✓ Deposit and withdraw passed');
  }

  // Test 2: Overdraft is refused and nothing changes
  {
    const db = createMockDb([ALICE]);
    const deposit = await run(db, { type: 'deposit', amount: 1001 });
    assert.strictEqual(deposit.status, 400);
    assert.strictEqual(deposit.body.error, 'insufficient_funds');
    const withdraw = await run(db, { type: 'withdraw', amount: 5001 });
    assert.strictEqual(withdraw.body.error, 'insufficient_funds');
    assert.deepStrictEqual([db.docs[0].cash, db.docs[0].bank], [1000, 5000]);
    console.log('✓ Overdraft refused passed');
  }

  // Test 3: Negative, zero, fractional-below-one, huge and non-number amounts are refused
  {
    const db = createMockDb([ALICE]);
    for (const amount of [-500, 0, 0.5, MAX_AMOUNT + 1, Infinity, NaN, '100', null, undefined]) {
      const result = await run(db, { type: 'withdraw', amount });
      assert.strictEqual(result.status, 400, `amount ${String(amount)}`);
      assert.strictEqual(result.body.error, 'invalid_amount');
    }
    assert.deepStrictEqual([db.docs[0].cash, db.docs[0].bank], [1000, 5000]);
    console.log('✓ Invalid amounts refused passed');
  }

  // Test 4: Unknown types (including prototype keys) and another account's character are refused
  {
    const db = createMockDb([ALICE]);
    for (const type of ['set_balance', 'constructor', 'toString', undefined]) {
      assert.strictEqual((await run(db, { type, amount: 10 })).body.error, 'invalid_type');
    }
    const foreign = await applyMoneyTransaction(db, { citizenId: '101', robloxId: 'r2', type: 'withdraw', amount: 10 });
    assert.strictEqual(foreign.status, 403);
    assert.strictEqual(db.docs[0].bank, 5000);
    console.log('✓ Unknown type and wrong owner refused passed');
  }

  // Test 5: Transfer moves bank money to another citizen by citizen ID or IBAN
  {
    const db = createMockDb([ALICE, BOB]);
    const byId = await run(db, { type: 'transfer', amount: 1500, target: '202' });
    assert.deepStrictEqual(byId.body, { success: true, cash: 1000, bank: 3500 });
    const byIban = await run(db, { type: 'transfer', amount: 500, target: 'ok000202' });
    assert.strictEqual(byIban.status, 200);
    assert.strictEqual(db.docs[1].bank, 2100);
    assert.deepStrictEqual(db.transfers.map((t) => t.status), ['completed', 'completed']);
    assert.strictEqual(total(db.docs[0]) + total(db.docs[1]), 6100);
    console.log('✓ Transfer passed');
  }

  // Test 6: Transfer to self, to nobody, or beyond the balance changes nothing
  {
    const db = createMockDb([ALICE, BOB]);
    assert.strictEqual((await run(db, { type: 'transfer', amount: 10, target: '101' })).body.error, 'recipient_not_found');
    assert.strictEqual((await run(db, { type: 'transfer', amount: 10, target: '999' })).body.error, 'recipient_not_found');
    assert.strictEqual((await run(db, { type: 'transfer', amount: 10 })).body.error, 'recipient_not_found');
    assert.strictEqual((await run(db, { type: 'transfer', amount: 10, target: 'ok000101' })).body.error, 'recipient_not_found');
    assert.strictEqual((await run(db, { type: 'transfer', amount: 5001, target: '202' })).body.error, 'insufficient_funds');
    assert.deepStrictEqual([db.docs[0].bank, db.docs[1].bank], [5000, 100]);
    console.log('✓ Transfer refusals passed');
  }

  // Test 7: A failed credit refunds the sender
  {
    const db = createMockDb([ALICE, BOB], { failCredit: true });
    const result = await run(db, { type: 'transfer', amount: 1000, target: '202' });
    assert.strictEqual(result.status, 502);
    assert.strictEqual(result.body.bank, 5000);
    assert.deepStrictEqual([db.docs[0].bank, db.docs[1].bank], [5000, 100]);
    assert.strictEqual(db.transfers[0].status, 'refunded');
    console.log('✓ Refund on failed credit passed');
  }

  // Test 8: A fine payment needs a stored fine (see fines.test.js); the
  // valet fee is the server's price
  {
    const db = createMockDb([ALICE]);
    const fine = await run(db, { type: 'fine_payment', amount: 750 });
    assert.strictEqual(fine.body.error, 'invalid_fine');
    assert.strictEqual(db.docs[0].bank, 5000);
    const valet = await run(db, { type: 'valet_fee', amount: 1 });
    assert.strictEqual(valet.body.bank, 5000 - VALET_FEE);
    assert.strictEqual(db.docs[0].cash, 1000);
    console.log('✓ Fine payment without a fine and valet fee passed');
  }

  // Test 9: Dev grants only work on a development server
  {
    const db = createMockDb([ALICE]);
    const refused = await run(db, { type: 'dev_grant', amount: 10000 });
    assert.strictEqual(refused.status, 403);
    assert.strictEqual(db.docs[0].cash, 1000);
    const granted = await run(db, { type: 'dev_grant', amount: 10000, allowDevGrant: true });
    assert.deepStrictEqual(granted.body, { success: true, cash: 11000, bank: 5000 });
    console.log('✓ Dev grant gating passed');
  }

  // Test 10: Racing requests cannot spend the same money twice
  {
    const db = createMockDb([ALICE, BOB]);
    const results = await Promise.all([
      run(db, { type: 'withdraw', amount: 3000 }),
      run(db, { type: 'withdraw', amount: 3000 }),
      run(db, { type: 'transfer', amount: 3000, target: '202' }),
    ]);
    assert.strictEqual(results.filter((r) => r.status === 200).length, 1);
    assert.strictEqual(db.docs[0].bank, 2000);
    assert.ok(db.docs[0].bank >= 0);
    assert.strictEqual(total(db.docs[0]) + total(db.docs[1]), 6100);
    console.log('✓ Concurrent spending passed');
  }

  // Test 11: Documents stored without balances or an IBAN use the defaults the app shows
  {
    const legacyAlice = { citizenId: '101', robloxId: 'r1' };
    const legacyBob = { citizenId: '202', robloxId: 'r2' };
    const db = createMockDb([legacyAlice, legacyBob]);
    const withdraw = await run(db, { type: 'withdraw', amount: 100 });
    assert.deepStrictEqual(withdraw.body, { success: true, cash: 600, bank: 4900 });
    const toDerivedIban = await run(db, { type: 'transfer', amount: 400, target: 'OK000202' });
    assert.strictEqual(toDerivedIban.status, 200);
    assert.deepStrictEqual([db.docs[1].cash, db.docs[1].bank], [500, 5400]);
    console.log('✓ Legacy documents passed');
  }

  console.log('\nAll 11 money transaction unit tests passed successfully!\n');
}

runTests().catch((err) => {
  console.error('❌ Money transaction tests failed:', err);
  process.exit(1);
});
