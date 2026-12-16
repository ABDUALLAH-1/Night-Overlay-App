// ============================================================
// Night Town API - Fines Unit Tests
// Issuing (validation, officer, target) and paying (owner, funds, double pay)
// ============================================================

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');
const { issueFine, listFines } = require('../src/services/fines');
const { applyMoneyTransaction } = require('../src/services/moneyTransactions');

const OFFICER = {
  citizenId: '300',
  robloxId: 'r3',
  name: 'Sam Ward',
  job: { name: 'police', label: 'LCPD' },
  cash: 0,
  bank: 0,
};
const ALICE = { citizenId: '101', robloxId: 'r1', name: 'Alice', cash: 100, bank: 1000 };
const BOB = { citizenId: '202', robloxId: 'r2', name: 'Bob', cash: 0, bank: 50 };

function freshDb() {
  return createMemoryDb({ characters: [OFFICER, ALICE, BOB] });
}

const pay = (db, fineId, citizenId = '101', robloxId = 'r1') =>
  applyMoneyTransaction(db, { citizenId, robloxId, type: 'fine_payment', fineId });

async function issue(db, input) {
  const res = await issueFine(db, OFFICER, { citizenId: '101', amount: 250, reason: 'Speeding', ...input });
  return res;
}

async function runTests() {
  console.log('--- Running Fines Unit Tests ---');

  // Issue: stored with the officer, the target's account and status unpaid
  {
    const db = freshDb();
    const res = await issue(db, { reportId: 'R-12' });
    assert.strictEqual(res.status, 200);
    const [stored] = db.docs('fines');
    assert.strictEqual(stored.citizenId, '101');
    assert.strictEqual(stored.robloxId, 'r1');
    assert.strictEqual(stored.amount, 250);
    assert.strictEqual(stored.status, 'unpaid');
    assert.strictEqual(stored.reportId, 'R-12');
    assert.deepStrictEqual(stored.issuedBy, { robloxId: 'r3', citizenId: '300', name: 'Sam Ward' });
    assert.strictEqual(stored.department, 'LCPD');
    assert.ok(stored.createdAt instanceof Date);
    assert.strictEqual(res.body.fine.id, stored.fineId);
    assert.strictEqual(res.body.fine.paid, false);
    console.log('✓ Issuing stores the fine with officer and owner');
  }

  // Issue: invalid input is refused and nothing is stored
  {
    const db = freshDb();
    const cases = [
      [{ amount: 0 }, 'invalid_amount'],
      [{ amount: -5 }, 'invalid_amount'],
      [{ amount: 12.5 }, 'invalid_amount'],
      [{ amount: 'abc' }, 'invalid_amount'],
      [{ amount: 1_000_001 }, 'invalid_amount'],
      [{ citizenId: '' }, 'invalid_citizen'],
      [{ citizenId: 'abc' }, 'invalid_citizen'],
      [{ citizenId: { $ne: null } }, 'invalid_citizen'],
      [{ citizenId: '999' }, 'citizen_not_found'],
      [{ citizenId: '300' }, 'self_fine'],
    ];
    for (const [input, error] of cases) {
      const res = await issue(db, input);
      assert.strictEqual(res.body.error, error, `${JSON.stringify(input)} should fail with ${error}`);
    }
    assert.strictEqual(db.docs('fines').length, 0);
    console.log('✓ Invalid fines are refused');
  }

  // Issue: reason is trimmed, stripped of control characters and capped
  {
    const db = freshDb();
    await issue(db, { reason: `  Bad\u0000parking${'x'.repeat(400)}  ` });
    await issue(db, { reason: 42 });
    const [first, second] = db.docs('fines');
    assert.ok(first.reason.startsWith('Bad parking'));
    assert.strictEqual(first.reason.length, 200);
    assert.strictEqual(second.reason, 'Citation');
    console.log('✓ Reasons are cleaned');
  }

  // Pay: the stored amount is debited, the fine is marked paid
  {
    const db = freshDb();
    const { body } = await issue(db, { amount: 300 });
    const res = await applyMoneyTransaction(db, {
      citizenId: '101',
      robloxId: 'r1',
      type: 'fine_payment',
      fineId: body.fine.id,
      amount: 1, // ignored: the amount comes from the fine
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.bank, 700);
    assert.strictEqual(res.body.fine.paid, true);
    const [stored] = db.docs('fines');
    assert.strictEqual(stored.status, 'paid');
    assert.strictEqual(stored.paidBy, 'r1');
    assert.ok(stored.paidAt instanceof Date);
    console.log('✓ Paying debits the stored amount');
  }

  // Pay: twice in a row, and two racing requests, debit once
  {
    const db = freshDb();
    const { body } = await issue(db, { amount: 300 });
    const again = await pay(db, body.fine.id);
    assert.strictEqual(again.status, 200);
    const second = await pay(db, body.fine.id);
    assert.strictEqual(second.status, 409);
    assert.strictEqual(second.body.error, 'fine_already_paid');

    const raceDb = freshDb();
    const { body: raceBody } = await issue(raceDb, { amount: 300 });
    const results = await Promise.all([pay(raceDb, raceBody.fine.id), pay(raceDb, raceBody.fine.id), pay(raceDb, raceBody.fine.id)]);
    assert.strictEqual(results.filter((r) => r.status === 200).length, 1);
    assert.strictEqual(raceDb.docs('characters').find((c) => c.citizenId === '101').bank, 700);
    console.log('✓ A fine is paid only once, even when requests race');
  }

  // Pay: someone else's fine, or a fine of another of my characters by another account
  {
    const db = freshDb();
    const { body } = await issue(db);
    const wrongCitizen = await pay(db, body.fine.id, '202', 'r2');
    assert.strictEqual(wrongCitizen.status, 404);
    const wrongOwner = await pay(db, body.fine.id, '101', 'r2');
    assert.strictEqual(wrongOwner.status, 403);
    assert.strictEqual(db.docs('fines')[0].status, 'unpaid');
    console.log('✓ Only the fined citizen owner can pay');
  }

  // Pay: insufficient funds hands the fine back unpaid
  {
    const db = freshDb();
    const { body } = await issueFine(db, OFFICER, { citizenId: '202', amount: 500, reason: 'x' });
    const res = await pay(db, body.fine.id, '202', 'r2');
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error, 'insufficient_funds');
    assert.strictEqual(db.docs('fines')[0].status, 'unpaid');
    assert.strictEqual(db.docs('characters').find((c) => c.citizenId === '202').bank, 50);
    console.log('✓ A failed payment leaves the fine unpaid');
  }

  // Pay: missing, malformed or unknown fine IDs
  {
    const db = freshDb();
    assert.strictEqual((await pay(db, undefined)).body.error, 'invalid_fine');
    assert.strictEqual((await pay(db, { $ne: null })).body.error, 'invalid_fine');
    assert.strictEqual((await pay(db, 'fine_000000000000')).status, 404);
    console.log('✓ Unknown fines are refused');
  }

  // List: newest first, void fines hidden
  {
    const db = freshDb();
    await issue(db, { reason: 'first' });
    await new Promise((r) => setTimeout(r, 5));
    await issue(db, { reason: 'second' });
    db.docs('fines')[0].status = 'void';
    const list = await listFines(db, '101');
    assert.deepStrictEqual(list.map((f) => f.reason), ['second']);
    console.log('✓ Listing hides void fines');
  }

  console.log('--- All fines tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Fines tests failed:', err);
  process.exit(1);
});
