// ============================================================
// M1: salary paid into bank_accounts → characters.bank
// Approved by the owner on 16 December 2026.
//
// Until this release the shift engine credited duty pay to
// bank_accounts.balance, which nothing shows or spends. The paycheck
// entries it pushed (source CITY_PAYROLL) are what the player is owed, so
// their sum is added to the matching character's bank once. The account is
// marked migratedAt/migratedTo/migratedAmount and is never deleted.
// Left alone and reported for a manual decision:
// - accounts with no matching character;
// - accounts whose history was cut (the old engine kept the last 50
//   entries), because their payroll sum is less than what was paid;
// - accounts whose citizenId a shift of another Roblox account used (a
//   player with no character got a made-up citizenId at clock-in).
// ============================================================

const ID = 'm1-salary-to-character-bank';
const COLLECTIONS = ['bank_accounts', 'characters'];
const FILTER = { migratedAt: { $exists: false } };
const HISTORY_LIMIT = 50;

function payrollTotal(account) {
  const entries = Array.isArray(account.transactions) ? account.transactions : [];
  return entries
    .filter((t) => t && t.source === 'CITY_PAYROLL' && t.type === 'deposit')
    .map((t) => (Number.isInteger(t.amount) && t.amount > 0 ? t.amount : 0))
    .reduce((sum, amount) => sum + amount, 0);
}

/** Works out what the migration would do, without writing anything. */
async function plan(db) {
  const accounts = await db.collection('bank_accounts').find(FILTER).toArray();
  const items = [];
  for (const account of accounts) {
    const amount = payrollTotal(account);
    const citizenId = account.citizenId == null ? null : String(account.citizenId);
    const character = citizenId
      ? await db.collection('characters').findOne({ citizenId }, { projection: { _id: 1, citizenId: 1, robloxId: 1 } })
      : null;
    const otherOwner =
      character &&
      (await db.collection('police_shifts').findOne(
        { citizenId, robloxId: { $ne: character.robloxId } },
        { projection: { _id: 1 } }
      ));
    const truncated = Array.isArray(account.transactions) && account.transactions.length >= HISTORY_LIMIT;
    let action = 'credit';
    if (amount === 0) action = 'skip_no_salary';
    else if (!character) action = 'skip_unmatched';
    else if (truncated) action = 'review_truncated';
    else if (otherOwner) action = 'review_other_owner';
    items.push({
      accountId: account._id,
      citizenId,
      amount,
      balance: account.balance,
      action,
      characterId: character?._id ?? null,
    });
  }
  return {
    filter: FILTER,
    scanned: accounts.length,
    credit: items.filter((i) => i.action === 'credit'),
    unmatched: items.filter((i) => i.action === 'skip_unmatched'),
    review: items.filter((i) => i.action.startsWith('review_')),
    noSalary: items.filter((i) => i.action === 'skip_no_salary'),
  };
}

/** The documents a run would touch, for the backup taken before it. */
async function touched(db, result) {
  const accountIds = result.credit.map((i) => i.accountId);
  const characterIds = result.credit.map((i) => i.characterId);
  return {
    bank_accounts: await db.collection('bank_accounts').find({ _id: { $in: accountIds } }).toArray(),
    characters: await db.collection('characters').find({ _id: { $in: characterIds } }).toArray(),
  };
}

/**
 * Marks each account before crediting it, so a second run can never credit
 * twice. A crash between the two writes leaves a marked account with
 * `migrationCredited` missing, which the report lists for a manual check.
 */
async function apply(db, result, now = new Date()) {
  const done = [];
  for (const item of result.credit) {
    const marked = await db.collection('bank_accounts').updateOne(
      { _id: item.accountId, ...FILTER },
      { $set: { migratedAt: now, migratedTo: item.citizenId, migratedAmount: item.amount, migration: ID } }
    );
    if (marked.modifiedCount === 0) continue;

    await db.collection('characters').updateOne(
      { _id: item.characterId, bank: { $exists: false } },
      { $set: { bank: 5000 } }
    );
    await db.collection('characters').updateOne(
      { _id: item.characterId },
      { $inc: { bank: item.amount }, $set: { updatedAt: now } }
    );
    await db.collection('bank_accounts').updateOne({ _id: item.accountId }, { $set: { migrationCredited: true } });
    done.push(item);
  }
  return { credited: done.length, amount: done.reduce((s, i) => s + i.amount, 0) };
}

function describe(result) {
  return [
    `filter on bank_accounts: ${JSON.stringify(result.filter)}`,
    `accounts not yet migrated: ${result.scanned}`,
    `to credit: ${result.credit.length} (total $${result.credit.reduce((s, i) => s + i.amount, 0)})`,
    ...result.credit.map((i) => `  citizen ${i.citizenId}: +$${i.amount}`),
    `no salary entries (left alone): ${result.noSalary.length}`,
    `salary but no matching character (left alone): ${result.unmatched.length}`,
    ...result.unmatched.map((i) => `  account ${i.accountId}: citizen ${i.citizenId ?? '(none)'} ${i.amount}`),
    `needs a manual decision (left alone): ${result.review.length}`,
    ...result.review.map(
      (i) => `  account ${i.accountId}: citizen ${i.citizenId} payroll ${i.amount} balance ${i.balance} (${i.action})`
    ),
  ].join('\n');
}

module.exports = { ID, COLLECTIONS, plan, touched, apply, describe, payrollTotal };
