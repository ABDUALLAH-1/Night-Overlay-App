// ============================================================
// M4: hash the plaintext bank PINs
// Approved by the owner on 17 December 2026. Runs only after the backend
// that checks PINs on the server (pinHash.js) is deployed.
//
// Bank PINs were stored in plain text in four places. After this migration
// the only copy is characters.pinHash ("scrypt$salt$hash", see
// src/services/pinHash.js), the same shape the PIN endpoint writes:
// - characters.pin / characters.bankPin: hashed into pinHash, then removed.
//   pin wins when the two differ (it is what the app read first); the
//   difference is reported. A PIN that is not 4 digits is not hashed (the
//   API would never accept it); its plaintext is removed and reported, and
//   the player sets a new PIN.
// - characters.inventory[] (stale embedded copy) and inventories.items/slots:
//   the bank_card item's metadata.cardPin is removed. The inventory's
//   updatedAt moves forward, so an app holding the old copy must reload it.
// - bank_accounts.pin (legacy, frozen): removed.
// Phone passcodes are a separate secret and are left alone.
// A character that already has a valid pinHash keeps it; only its plaintext
// copies are removed. A second run changes nothing.
// ============================================================

const { hashPin, isPinHash, isValidPin } = require('../../src/services/pinHash');

const ID = 'm4-hash-bank-pins';
const COLLECTIONS = ['characters', 'inventories', 'bank_accounts'];

const hasValue = (v) => v !== undefined && v !== null && v !== '';

function isCardWithPin(item) {
  return Boolean(item && item.name === 'bank_card' && item.metadata && typeof item.metadata === 'object' && 'cardPin' in item.metadata);
}

function stripCardPins(items) {
  if (!Array.isArray(items) || !items.some(isCardWithPin)) return null;
  return items.map((item) => {
    if (!isCardWithPin(item)) return item;
    const { cardPin: _removed, ...metadata } = item.metadata;
    return { ...item, metadata };
  });
}

function characterChange(doc) {
  const hasPlain = hasValue(doc.pin) || hasValue(doc.bankPin) || 'pin' in doc || 'bankPin' in doc;
  const inventory = stripCardPins(doc.inventory);
  if (!hasPlain && !inventory) return null;
  const plain = hasValue(doc.pin) ? String(doc.pin) : hasValue(doc.bankPin) ? String(doc.bankPin) : null;
  return {
    // A PIN that is not 4 digits cannot be used with the server check, so it
    // is not hashed; its plaintext is still removed and the player sets a new one.
    hash: !isPinHash(doc.pinHash) && isValidPin(plain) ? plain : null,
    inventory,
    mismatch: hasValue(doc.pin) && hasValue(doc.bankPin) && String(doc.pin) !== String(doc.bankPin),
    notFourDigits: plain !== null && !isValidPin(plain),
  };
}

function inventoryChange(doc) {
  const items = stripCardPins(doc.items);
  const slots = stripCardPins(doc.slots);
  return items || slots ? { items, slots } : null;
}

const PLAIN_FILTER = { $or: [{ pin: { $exists: true } }, { bankPin: { $exists: true } }, { 'inventory.metadata.cardPin': { $exists: true } }] };
const CARD_FILTER = { $or: [{ 'items.metadata.cardPin': { $exists: true } }, { 'slots.metadata.cardPin': { $exists: true } }] };
const ACCOUNT_FILTER = { pin: { $exists: true } };

async function plan(db) {
  const characters = await db.collection('characters').find(PLAIN_FILTER).toArray();
  const inventories = await db.collection('inventories').find(CARD_FILTER).toArray();
  const accounts = await db.collection('bank_accounts').find(ACCOUNT_FILTER, { projection: { _id: 1 } }).toArray();

  const result = { characters: [], toHash: 0, alreadyHashed: 0, noPin: 0, mismatch: [], notFourDigits: [], inventories: [], bankAccounts: accounts.map((a) => a._id) };
  for (const doc of characters) {
    const change = characterChange(doc);
    if (!change) continue;
    result.characters.push(doc._id);
    if (change.hash !== null) result.toHash++;
    else if (isPinHash(doc.pinHash)) result.alreadyHashed++;
    else result.noPin++;
    if (change.mismatch) result.mismatch.push(doc.citizenId);
    if (change.notFourDigits) result.notFourDigits.push(doc.citizenId);
  }
  for (const doc of inventories) if (inventoryChange(doc)) result.inventories.push(doc._id);
  return result;
}

async function touched(db, result) {
  return {
    characters: await db.collection('characters').find({ _id: { $in: result.characters } }).toArray(),
    inventories: await db.collection('inventories').find({ _id: { $in: result.inventories } }).toArray(),
    bank_accounts: await db.collection('bank_accounts').find({ _id: { $in: result.bankAccounts } }).toArray(),
  };
}

// Each write is conditional on the fields it read, so a document that the
// app changed after it was read is skipped and counted, never overwritten.
const same = (value) => (value === undefined ? { $exists: false } : value);

async function apply(db, result) {
  const outcome = { hashed: 0, cleaned: 0, inventories: 0, bankAccounts: 0, skippedChanged: 0 };

  for (const id of result.characters) {
    const doc = await db.collection('characters').findOne({ _id: id });
    const change = doc && characterChange(doc);
    if (!change) continue;
    const set = {};
    const unset = { pin: '', bankPin: '' };
    if (change.hash !== null) set.pinHash = await hashPin(change.hash);
    if (change.inventory) set.inventory = change.inventory;
    const update = { $unset: unset, ...(Object.keys(set).length ? { $set: set } : {}) };
    const filter = { _id: id, pin: same(doc.pin), bankPin: same(doc.bankPin), pinHash: same(doc.pinHash) };
    const { matchedCount } = await db.collection('characters').updateOne(filter, update);
    if (!matchedCount) outcome.skippedChanged++;
    else if (change.hash !== null) outcome.hashed++;
    else outcome.cleaned++;
  }

  for (const id of result.inventories) {
    const doc = await db.collection('inventories').findOne({ _id: id });
    const change = doc && inventoryChange(doc);
    if (!change) continue;
    const previous = doc.updatedAt instanceof Date ? doc.updatedAt.getTime() : 0;
    const set = { updatedAt: new Date(Math.max(Date.now(), previous + 1)) };
    if (change.items) set.items = change.items;
    if (change.slots) set.slots = change.slots;
    const { matchedCount } = await db.collection('inventories').updateOne({ _id: id, updatedAt: same(doc.updatedAt) }, { $set: set });
    if (matchedCount) outcome.inventories++;
    else outcome.skippedChanged++;
  }

  for (const id of result.bankAccounts) {
    const { matchedCount } = await db.collection('bank_accounts').updateOne({ _id: id, ...ACCOUNT_FILTER }, { $unset: { pin: '' } });
    if (matchedCount) outcome.bankAccounts++;
  }
  return outcome;
}

function describe(result) {
  return [
    `characters to change: ${result.characters.length}`,
    `  PINs to hash: ${result.toHash}`,
    `  already hashed (plaintext copies removed only): ${result.alreadyHashed}`,
    `  no PIN value (empty fields or card copies removed only): ${result.noPin}`,
    `  pin and bankPin differ (pin is kept): ${result.mismatch.length}${result.mismatch.length ? ` [${result.mismatch.join(', ')}]` : ''}`,
    `  PIN not 4 digits (not hashed, plaintext removed; the player sets a new PIN): ${result.notFourDigits.length}${result.notFourDigits.length ? ` [${result.notFourDigits.join(', ')}]` : ''}`,
    `inventories with a card PIN to remove: ${result.inventories.length}`,
    `bank_accounts with a pin to remove: ${result.bankAccounts.length}`,
  ].join('\n');
}

module.exports = { ID, COLLECTIONS, plan, touched, apply, describe, stripCardPins };
