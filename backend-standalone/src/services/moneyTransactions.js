// ============================================================
// Night Town API - Money Transactions
// The client names an operation and an amount; the server checks the balance
// and moves the money. Each balance change is one conditional $inc, so two
// requests racing for the same money cannot both succeed.
// ============================================================

const logger = require('../logger');

const MAX_AMOUNT = 1_000_000_000;
const VALET_FEE = 250;

// from/to: the balance fields debited and credited for the operation.
const OPERATIONS = {
  deposit: { from: 'cash', to: 'bank' },
  withdraw: { from: 'bank', to: 'cash' },
  transfer: { from: 'bank' },
  fine_payment: { from: 'bank' },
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

async function findTransferTarget(characters, target, senderCitizenId) {
  const key = typeof target === 'string' ? target.trim() : '';
  if (!key || key === senderCitizenId) return null;
  return characters.findOne({ $or: [{ citizenId: key }, { iban: key.toUpperCase() }] });
}

/**
 * Applies one money operation to a character owned by robloxId.
 * Returns { status, body } for the route to send; body carries the
 * character's balances after the operation.
 */
async function applyMoneyTransaction(db, { citizenId, robloxId, type, amount, target, allowDevGrant = false }) {
  const op = Object.prototype.hasOwnProperty.call(OPERATIONS, type) ? OPERATIONS[type] : null;
  if (!op) return fail(400, 'invalid_type', 'Unknown transaction type.');
  if (op.devOnly && !allowDevGrant) return fail(403, 'not_allowed', 'This transaction is not allowed on this server.');

  const value = op.fixedAmount ?? parseAmount(amount);
  if (!value) return fail(400, 'invalid_amount', `Amount must be a whole number from 1 to ${MAX_AMOUNT}.`);

  const characters = db.collection('characters');
  const owner = { citizenId, robloxId };
  if (!(await characters.findOne(owner))) {
    return fail(403, 'citizen_not_owned', 'The requested citizen ID does not belong to this Roblox account.');
  }

  let recipient = null;
  if (type === 'transfer') {
    recipient = await findTransferTarget(characters, target, citizenId);
    if (!recipient) return fail(404, 'recipient_not_found', 'No other citizen has that ID or IBAN.');
  }

  const inc = {};
  if (op.from) inc[op.from] = -value;
  if (op.to) inc[op.to] = (inc[op.to] ?? 0) + value;
  const filter = op.from ? { ...owner, [op.from]: { $gte: value } } : owner;

  const updated = await characters.findOneAndUpdate(
    filter,
    { $inc: inc, $set: { updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!updated) return fail(400, 'insufficient_funds', `Insufficient ${op.from} balance.`);

  if (recipient) {
    try {
      const credited = await characters.updateOne(
        { _id: recipient._id },
        { $inc: { bank: value }, $set: { updatedAt: new Date() } }
      );
      if (credited.matchedCount === 0) throw new Error('recipient disappeared');
    } catch (err) {
      return refundTransfer(characters, owner, value, err);
    }
  }

  return { status: 200, body: { success: true, ...balances(updated) } };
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
};
