// ============================================================
// Night Town API - Money Transactions
// The client names an operation and an amount; the server checks the balance
// and moves the money. Each balance change is one conditional $inc, so two
// requests racing for the same money cannot both succeed.
// ============================================================

const logger = require('../logger');
const { claimFine, releaseFine, completeFine } = require('./fines');

const MAX_AMOUNT = 1_000_000_000;
const VALET_FEE = 250;

// What GET /characters shows for documents stored without these fields.
const DEFAULT_BALANCES = { cash: 500, bank: 5000 };

// from/to: the balance fields debited and credited for the operation.
const OPERATIONS = {
  deposit: { from: 'cash', to: 'bank' },
  withdraw: { from: 'bank', to: 'cash' },
  transfer: { from: 'bank' },
  // The amount comes from the stored fine, never from the client.
  fine_payment: { from: 'bank', fromFine: true },
  valet_fee: { from: 'bank', fixedAmount: VALET_FEE },
  // Credits money from nowhere, so only development servers accept it.
  dev_grant: { to: 'cash', devOnly: true },
};

const fail = (status, error, message) => ({ status, body: { success: false, error, message } });

function parseAmount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const amount = Math.floor(value);
  return amount > 0 && amount <= MAX_AMOUNT ? amount : null;
}

function balances(doc) {
  return { cash: doc.cash ?? 0, bank: doc.bank ?? 0 };
}

// IBANs are "OK" + the citizen ID padded to six digits. Documents without a
// stored iban show that derived form, so it must find them too.
function citizenIdFromIban(iban) {
  const match = /^OK(\d{1,6})$/.exec(iban);
  return match ? String(Number(match[1])) : null;
}

async function findTransferTarget(characters, target) {
  const key = typeof target === 'string' ? target.trim() : '';
  if (!key) return null;
  const iban = key.toUpperCase();
  const candidates = [{ citizenId: key }, { iban }];
  const derived = citizenIdFromIban(iban);
  if (derived) candidates.push({ citizenId: derived, iban: { $exists: false } });
  return characters.findOne({ $or: candidates });
}

// Older documents may lack cash or bank; give them the balances the app has
// been showing, so the conditional $inc below sees the same numbers.
async function backfillBalances(characters, filter) {
  for (const [field, value] of Object.entries(DEFAULT_BALANCES)) {
    await characters.updateOne({ ...filter, [field]: { $exists: false } }, { $set: { [field]: value } });
  }
}

/**
 * Applies one money operation to a character owned by robloxId.
 * Returns { status, body } for the route to send; body carries the
 * character's balances after the operation.
 */
async function applyMoneyTransaction(db, { citizenId, robloxId, type, amount, target, fineId, allowDevGrant = false }) {
  const op = Object.prototype.hasOwnProperty.call(OPERATIONS, type) ? OPERATIONS[type] : null;
  if (!op) return fail(400, 'invalid_type', 'Unknown transaction type.');
  if (op.devOnly && !allowDevGrant) return fail(403, 'not_allowed', 'This transaction is not allowed on this server.');

  const value = op.fromFine ? null : op.fixedAmount ?? parseAmount(amount);
  if (!op.fromFine && !value) {
    return fail(400, 'invalid_amount', `Amount must be a whole number from 1 to ${MAX_AMOUNT}.`);
  }

  const characters = db.collection('characters');
  const owner = { citizenId, robloxId };
  if (!(await characters.findOne(owner))) {
    return fail(403, 'citizen_not_owned', 'The requested citizen ID does not belong to this Roblox account.');
  }
  if (op.fromFine) return payFine(db, owner, fineId);

  let recipient = null;
  if (type === 'transfer') {
    recipient = await findTransferTarget(characters, target);
    if (!recipient || recipient.citizenId === citizenId) {
      return fail(404, 'recipient_not_found', 'No other citizen has that ID or IBAN.');
    }
    await backfillBalances(characters, { _id: recipient._id });
  }
  await backfillBalances(characters, owner);

  // A crash between the debit and the credit must leave a trace: the record
  // stays "pending" until the transfer is settled or refunded.
  const transfers = db.collection('money_transfers');
  let transferId = null;
  if (recipient) {
    const record = await transfers.insertOne({
      from: citizenId,
      to: recipient.citizenId,
      amount: value,
      status: 'pending',
      createdAt: new Date(),
    });
    transferId = record.insertedId;
  }
  const settle = (status) =>
    transferId
      ? transfers.updateOne({ _id: transferId }, { $set: { status, settledAt: new Date() } }).catch((err) =>
          logger.error('[Money] Could not settle transfer record:', { transferId, status, error: err.message })
        )
      : null;

  const inc = {};
  if (op.from) inc[op.from] = -value;
  if (op.to) inc[op.to] = (inc[op.to] ?? 0) + value;
  const filter = op.from ? { ...owner, [op.from]: { $gte: value } } : owner;

  const updated = await characters.findOneAndUpdate(
    filter,
    { $inc: inc, $set: { updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!updated) {
    await settle('declined');
    return fail(400, 'insufficient_funds', `Insufficient ${op.from} balance.`);
  }

  if (recipient) {
    try {
      const credited = await characters.updateOne(
        { _id: recipient._id },
        { $inc: { bank: value }, $set: { updatedAt: new Date() } }
      );
      if (credited.matchedCount === 0) throw new Error('recipient disappeared');
    } catch (err) {
      const result = await refundTransfer(characters, owner, value, err);
      await settle('refunded');
      return result;
    }
    await settle('completed');
  }

  return { status: 200, body: { success: true, ...balances(updated) } };
}

/**
 * Claims the fine first, so a second request for the same fine fails before
 * any money moves; a failed debit hands the fine back.
 */
async function payFine(db, owner, fineId) {
  const characters = db.collection('characters');
  const { fine, error } = await claimFine(db, owner.citizenId, fineId);
  if (error) return error;

  let updated;
  try {
    await backfillBalances(characters, owner);
    updated = await characters.findOneAndUpdate(
      { ...owner, bank: { $gte: fine.amount } },
      { $inc: { bank: -fine.amount }, $set: { updatedAt: new Date() } },
      { returnDocument: 'after' }
    );
  } catch (err) {
    await releaseFine(db, fine).catch(() => {});
    throw err;
  }
  if (!updated) {
    await releaseFine(db, fine);
    return fail(400, 'insufficient_funds', 'Insufficient bank balance.');
  }

  try {
    const paid = await completeFine(db, fine, owner.robloxId);
    return { status: 200, body: { success: true, ...balances(updated), fine: paid } };
  } catch (err) {
    // The money is gone but the fine still reads "paying": the log entry is
    // what lets staff settle it by hand.
    logger.error('[Money] Fine debited but not marked paid:', { fineId: fine.fineId, error: err.message });
    throw err;
  }
}

/**
 * Credits money the city pays (salary) to a character's bank and records it
 * in money_transfers. The character must belong to robloxId; returns false
 * when it does not (or no longer exists).
 */
async function creditBank(db, { citizenId, robloxId }, amount, description) {
  const value = parseAmount(amount);
  if (!value || !citizenId || !robloxId) return false;
  const characters = db.collection('characters');
  const owner = { citizenId: String(citizenId), robloxId: String(robloxId) };
  await backfillBalances(characters, owner);
  const credited = await characters.updateOne(
    owner,
    { $inc: { bank: value }, $set: { updatedAt: new Date() } }
  );
  if (credited.matchedCount === 0) return false;
  await db.collection('money_transfers').insertOne({
    from: 'CITY_PAYROLL',
    to: owner.citizenId,
    amount: value,
    kind: 'salary',
    description: String(description || '').slice(0, 120),
    status: 'completed',
    createdAt: new Date(),
  });
  return true;
}

async function refundTransfer(characters, owner, value, cause) {
  try {
    const refunded = await characters.findOneAndUpdate(
      owner,
      { $inc: { bank: value } },
      { returnDocument: 'after' }
    );
    logger.warn('[Money] Transfer credit failed; sender refunded:', { ...owner, amount: value, error: cause.message });
    return {
      status: 502,
      body: { success: false, error: 'transfer_failed', message: 'The transfer could not be completed.', ...balances(refunded || {}) },
    };
  } catch (refundErr) {
    // This record is what lets staff return the money by hand.
    logger.error('[Money] Transfer refund failed:', { ...owner, amount: value, error: refundErr.message });
    throw cause;
  }
}

module.exports = {
  MAX_AMOUNT,
  VALET_FEE,
  applyMoneyTransaction,
  creditBank,
};
