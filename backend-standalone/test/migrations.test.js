// ============================================================
// Night Town API - Salary and data migration tests (M1, M2)
// ============================================================

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');
const { creditBank } = require('../src/services/moneyTransactions');
const m1 = require('../scripts/migrations/m1-salary-to-character-bank');
const m2 = require('../scripts/migrations/m2-remove-electron-logins');

const payroll = (amount) => ({ type: 'deposit', source: 'CITY_PAYROLL', amount, timestamp: new Date() });

async function runTests() {
  console.log('--- Running Salary & Migration Tests ---');

  // Salary is credited to characters.bank and recorded
  {
    const db = createMemoryDb({ characters: [{ citizenId: '101', robloxId: 'r1', bank: 100 }, { citizenId: '202', robloxId: 'r2' }] });
    assert.strictEqual(await creditBank(db, { citizenId: '101', robloxId: 'r1' }, 250, 'Duty Paycheck'), true);
    assert.strictEqual(await creditBank(db, { citizenId: '202', robloxId: 'r2' }, 50, 'Duty Paycheck'), true);
    assert.strictEqual(await creditBank(db, { citizenId: '999', robloxId: 'r1' }, 50, 'Duty Paycheck'), false);
    assert.strictEqual(await creditBank(db, { citizenId: '101', robloxId: 'r1' }, -5, 'x'), false);
    assert.strictEqual(await creditBank(db, { citizenId: '202', robloxId: 'r1' }, 50, 'x'), false, 'another account’s character is never paid');
    const [a, b] = db.docs('characters');
    assert.strictEqual(a.bank, 350);
    assert.strictEqual(b.bank, 5050, 'a character stored without bank keeps the balance the app showed');
    const records = db.docs('money_transfers');
    assert.strictEqual(records.length, 2);
    assert.deepStrictEqual(
      [records[0].from, records[0].to, records[0].amount, records[0].kind, records[0].status],
      ['CITY_PAYROLL', '101', 250, 'salary', 'completed']
    );
    console.log('✓ Salary goes to characters.bank');
  }

  // M1: credits payroll once, leaves unmatched and salary-less accounts alone
  {
    const db = createMemoryDb({
      characters: [
        { citizenId: '101', robloxId: 'r1', bank: 1000 },
        { citizenId: '303', robloxId: 'r3' },
        { citizenId: '404', robloxId: 'r4' },
        { citizenId: '505', robloxId: 'r5' },
      ],
      police_shifts: [{ citizenId: '505', robloxId: 'r9' }, { citizenId: '101', robloxId: 'r1' }],
      bank_accounts: [
        { _id: 'OK000101', citizenId: '101', balance: 5400, transactions: [payroll(300), payroll(100), { type: 'deposit', source: 'OTHER', amount: 999 }] },
        { _id: 'OK000202', citizenId: '202', balance: 5100, transactions: [payroll(100)] },
        { _id: 'OK000303', citizenId: '303', balance: 5000 },
        { _id: 'OK000404', citizenId: '404', balance: 21000, transactions: Array.from({ length: 50 }, () => payroll(420)) },
        { _id: 'OK000505', citizenId: '505', balance: 420, transactions: [payroll(420)] },
        { _id: 'OLD', citizenId: '101', balance: 7000, transactions: [payroll(50)], migratedAt: new Date() },
      ],
    });
    const result = await m1.plan(db);
    assert.strictEqual(result.scanned, 5);
    assert.deepStrictEqual(result.credit.map((i) => [i.citizenId, i.amount]), [['101', 400]]);
    assert.deepStrictEqual(result.unmatched.map((i) => i.citizenId), ['202']);
    assert.deepStrictEqual(result.noSalary.map((i) => i.citizenId), ['303']);
    assert.deepStrictEqual(
      result.review.map((i) => [i.citizenId, i.action]),
      [['404', 'review_truncated'], ['505', 'review_other_owner']]
    );
    assert.ok(m1.describe(result).includes('+$400'));

    const backup = await m1.touched(db, result);
    assert.strictEqual(backup.bank_accounts.length, 1);
    assert.strictEqual(backup.characters.length, 1);

    assert.deepStrictEqual(await m1.apply(db, result), { credited: 1, amount: 400 });
    assert.strictEqual(db.docs('characters')[0].bank, 1400);
    const account = db.docs('bank_accounts')[0];
    assert.strictEqual(account.migratedTo, '101');
    assert.strictEqual(account.migratedAmount, 400);
    assert.strictEqual(account.migrationCredited, true);
    assert.strictEqual(account.balance, 5400, 'the account itself is not changed');
    assert.strictEqual(db.docs('bank_accounts')[1].migratedAt, undefined, 'unmatched accounts are left alone');

    // A second run, and an old plan replayed, credit nothing.
    const again = await m1.plan(db);
    assert.strictEqual(again.credit.length, 0);
    assert.deepStrictEqual(await m1.apply(db, result), { credited: 0, amount: 0 });
    assert.strictEqual(db.docs('characters')[0].bank, 1400);
    console.log('✓ M1 credits salary once and leaves the rest alone');
  }

  // M2: deletes pure login records only; refuses on mixed documents
  {
    const login = (id) => ({
      _id: id,
      hwid: `hw-${id}`,
      tokenHash: 'h',
      user: { robloxId: '1', robloxUsername: 'x' },
      revoked: false,
    });
    const phone = { _id: 'dev_1', deviceId: 'dev_1', imei: '35', phoneNumber: '555', originalOwnerCitizenId: '101' };
    const other = { _id: 'odd', note: 'nothing known' };
    const db = createMemoryDb({ devices: [login('a'), login('b'), phone, other] });

    const result = await m2.plan(db);
    assert.deepStrictEqual(result.login, ['a', 'b']);
    assert.deepStrictEqual(result.phone, ['dev_1']);
    assert.deepStrictEqual(result.other, ['odd']);
    assert.strictEqual(result.ambiguous.length, 0);
    assert.strictEqual((await m2.touched(db, result)).devices.length, 2);
    assert.deepStrictEqual(await m2.apply(db, result), { deleted: 2 });
    assert.deepStrictEqual(db.docs('devices').map((d) => d._id), ['dev_1', 'odd']);
    assert.deepStrictEqual(await m2.apply(db, await m2.plan(db)), { deleted: 0 });

    // A document that gained a phone field after planning is not deleted.
    const raced = createMemoryDb({ devices: [login('c')] });
    const stale = await m2.plan(raced);
    raced.docs('devices')[0].imei = '35';
    assert.deepStrictEqual(await m2.apply(raced, stale), { deleted: 0 });

    const mixed = createMemoryDb({ devices: [login('d'), { ...login('e'), imei: '35' }] });
    const mixedPlan = await m2.plan(mixed);
    assert.deepStrictEqual(mixedPlan.ambiguous, ['e']);
    await assert.rejects(() => m2.apply(mixed, mixedPlan), /Refusing to run/);
    assert.strictEqual(mixed.docs('devices').length, 2);

    // Missing user.robloxId is not a login record.
    assert.strictEqual(m2.classify({ hwid: 'x', tokenHash: 'y', user: {} }), 'other');
    console.log('✓ M2 deletes only pure login records');
  }

  console.log('--- All salary & migration tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Salary & migration tests failed:', err);
  process.exit(1);
});
