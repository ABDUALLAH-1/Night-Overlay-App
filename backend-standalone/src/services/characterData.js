// ============================================================
// Night Town API - Character data writes
// Inventory (checked shape, server-side item give), bank PIN and vehicle
// state. Every function checks that the caller owns the character and
// returns { status, body } for the route to send.
// ============================================================

const { hashPin, verifyPin, isPinHash, isValidPin } = require('./pinHash');

const INVENTORY_SLOTS = 24;
const MAX_STACK = 1000;
const MAX_METADATA_BYTES = 4096;
const VEHICLE_STATES = ['stored', 'out', 'impounded'];
const GIVE_RETRIES = 3;

const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const NOT_OWNED = fail(403, 'citizen_not_found', 'The requested citizen ID does not belong to this Roblox account.');

function text(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

// Metadata is free-form JSON from the item (phone IDs, card details); keep
// it small and free of Mongo operators so it is stored as plain data.
function cleanMetadata(value) {
  if (value === undefined || value === null) return undefined;
  if (!plainObject(value)) return null;
  // The bank PIN is never stored on the card item; only its hash on the character.
  const { cardPin: _cardPin, ...rest } = value;
  value = rest;
  const json = JSON.stringify(value);
  if (json.length > MAX_METADATA_BYTES || /"(\$[^"]*|[^"]*\.[^"]*)":/.test(json)) return null;
  return JSON.parse(json);
}

/** Returns the cleaned item, or null when the slot content is invalid. */
function cleanItem(raw) {
  if (!plainObject(raw)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().toLowerCase() : '';
  if (!/^[a-z0-9_]{1,32}$/.test(name)) return null;
  if (!Number.isInteger(raw.count) || raw.count < 1 || raw.count > MAX_STACK) return null;
  const weight = typeof raw.weight === 'number' && Number.isFinite(raw.weight) ? raw.weight : 0;
  if (weight < 0 || weight > 100) return null;
  const metadata = cleanMetadata(raw.metadata);
  if (metadata === null) return null;

  const item = {
    id: text(raw.id, 64) || `item_${name}`,
    name,
    label: text(raw.label, 64) || name,
    count: raw.count,
    icon: text(raw.icon, 16),
    weight,
  };
  const description = text(raw.description, 200);
  if (description) item.description = description;
  if (Number.isInteger(raw.useTime) && raw.useTime >= 0 && raw.useTime <= 60000) item.useTime = raw.useTime;
  if (metadata) item.metadata = metadata;
  return item;
}

/** Validates a whole inventory: exactly 24 slots of items or null. */
function cleanInventory(items) {
  if (!Array.isArray(items) || items.length !== INVENTORY_SLOTS) {
    return { error: fail(400, 'invalid_inventory', `An inventory has exactly ${INVENTORY_SLOTS} slots.`) };
  }
  const cleaned = [];
  for (let i = 0; i < items.length; i++) {
    if (items[i] === null) {
      cleaned.push(null);
      continue;
    }
    const item = cleanItem(items[i]);
    if (!item) return { error: fail(400, 'invalid_item', `Slot ${i + 1} holds an invalid item.`) };
    cleaned.push(item);
  }
  return { items: cleaned };
}

async function ownedCharacter(db, citizenId, robloxId) {
  return db.collection('characters').findOne({ citizenId: String(citizenId), robloxId: String(robloxId) });
}

const emptyInventory = () => Array(INVENTORY_SLOTS).fill(null);

// Older documents are keyed by characterCitizenId or keep their items in
// `slots`; read them the same way GET /characters does.
function findInventoryDoc(db, citizenId) {
  return db.collection('inventories').findOne({ $or: [{ citizenId }, { characterCitizenId: citizenId }] });
}

/** The client's copy of an inventory is current only if it saw this revision. */
function inventoryRevision(doc) {
  return doc?.updatedAt instanceof Date ? doc.updatedAt.toISOString() : null;
}

// Two writes in the same millisecond would share a revision, and a client
// holding the older one would pass the check; each write moves it forward.
function nextRevisionDate(doc) {
  const previous = doc?.updatedAt instanceof Date ? doc.updatedAt.getTime() : 0;
  return new Date(Math.max(Date.now(), previous + 1));
}

/**
 * `usable` is false when a stored inventory exists but is not 24 slots: it
 * must not be overwritten by a server-side write that would start from empty.
 */
async function loadInventory(db, citizenId) {
  const doc = await findInventoryDoc(db, citizenId);
  if (!doc) return { doc, items: emptyInventory(), usable: true };
  const stored = [doc.items, doc.slots].find((v) => Array.isArray(v) && v.length === INVENTORY_SLOTS);
  return stored ? { doc, items: stored, usable: true } : { doc, items: emptyInventory(), usable: false };
}

/**
 * Saves the client's 24 slots, which may only rearrange the stored items
 * (move, swap, split, merge): anything else is refused with 403
 * inventory_items_changed and the stored items. A client that sends the
 * revision it last saw is refused (409, with the stored items) when the
 * server changed the inventory since, e.g. another citizen gave it an item.
 */
async function saveInventory(db, { citizenId, robloxId, items, revision }) {
  if (!(await ownedCharacter(db, citizenId, robloxId))) return NOT_OWNED;
  const { items: cleaned, error } = cleanInventory(items);
  if (error) return error;
  const { doc, items: stored, usable } = await loadInventory(db, citizenId);
  // Required here: items.js builds on this module.
  const { rearrangeOf } = require('./items');
  // Stored items are compared as they would be saved (e.g. no card PIN in metadata).
  const comparable = stored.map((slot) => (slot ? cleanItem(slot) || slot : null));
  const rearranged = usable ? rearrangeOf(comparable, cleaned) : null;
  if (!rearranged) {
    // A stale client sees the conflict first, so it adopts the newer items.
    if (revision !== undefined && inventoryRevision(doc) !== revision) {
      return {
        status: 409,
        body: { success: false, error: 'inventory_changed', message: 'The inventory changed on the server.', items: stored, revision: inventoryRevision(doc) },
      };
    }
    return {
      status: 403,
      body: {
        success: false,
        error: 'inventory_items_changed',
        message: 'Items can only be moved here; they are added and removed by the server.',
        items: stored,
        revision: inventoryRevision(doc),
      },
    };
  }
  const now = nextRevisionDate(doc);
  const set = { citizenId, characterCitizenId: citizenId, items: rearranged, updatedAt: now };

  if (revision === undefined) {
    await db.collection('inventories').updateOne({ citizenId }, { $set: set }, { upsert: true });
    return { status: 200, body: { success: true, revision: now.toISOString() } };
  }

  const changed = () => ({
    status: 409,
    body: { success: false, error: 'inventory_changed', message: 'The inventory changed on the server.', items: stored, revision: inventoryRevision(doc) },
  });
  if (inventoryRevision(doc) !== revision) return changed();
  if (!doc) {
    try {
      await db.collection('inventories').insertOne(set);
    } catch (err) {
      if (err.code === 11000) return changed();
      throw err;
    }
  } else {
    const written = await db.collection('inventories').updateOne({ _id: doc._id, updatedAt: doc.updatedAt ?? { $exists: false } }, { $set: set });
    if (written.matchedCount !== 1) return changed();
  }
  return { status: 200, body: { success: true, revision: now.toISOString() } };
}

// Writes `items` only if the stored inventory has not changed since it was
// read (same updatedAt), so two gives racing for one item cannot both win.
async function replaceInventory(db, citizenId, doc, items) {
  const now = nextRevisionDate(doc);
  if (!doc) {
    try {
      await db.collection('inventories').insertOne({ citizenId, characterCitizenId: citizenId, items, updatedAt: now });
      return true;
    } catch (err) {
      if (err.code === 11000) return false;
      throw err;
    }
  }
  const result = await db.collection('inventories').updateOne(
    { _id: doc._id, updatedAt: doc.updatedAt ?? { $exists: false } },
    { $set: { items, updatedAt: now } }
  );
  return result.matchedCount === 1;
}

function addToSlots(items, item) {
  const next = [...items];
  // Items with metadata (phones, cards, badges) are unique and never stacked.
  if (!item.metadata) {
    const stack = next.findIndex((s) => s && s.name === item.name && !s.metadata && s.count + item.count <= MAX_STACK);
    if (stack !== -1) {
      next[stack] = { ...next[stack], count: next[stack].count + item.count };
      return next;
    }
  }
  const empty = next.findIndex((s) => s === null);
  if (empty === -1) return null;
  next[empty] = item;
  return next;
}

async function retry(write) {
  for (let attempt = 0; attempt < GIVE_RETRIES; attempt++) {
    if (await write()) return true;
  }
  return false;
}

/**
 * Moves `amount` of the item in the sender's `slot` to another citizen. The
 * item is read from the stored inventory, never from the request.
 */
async function giveItem(db, { citizenId, robloxId, slot, amount, targetCitizenId, canGive }) {
  if (!(await ownedCharacter(db, citizenId, robloxId))) return NOT_OWNED;
  const target = typeof targetCitizenId === 'string' ? targetCitizenId.trim() : '';
  if (!/^\d{1,9}$/.test(target)) return fail(400, 'invalid_target', 'A citizen ID is required.');
  if (target === citizenId) return fail(400, 'invalid_target', 'You cannot give an item to yourself.');
  if (!Number.isInteger(slot) || slot < 0 || slot >= INVENTORY_SLOTS) return fail(400, 'invalid_slot', 'Invalid slot.');
  if (!(await db.collection('characters').findOne({ citizenId: target }, { projection: { _id: 1 } }))) {
    return fail(404, 'target_not_found', 'No citizen has that ID.');
  }

  if (!(await loadInventory(db, target)).usable) {
    return fail(409, 'target_unavailable', "The other citizen's inventory cannot take items right now.");
  }

  let moved = null;
  let blocked = false;
  const taken = await retry(async () => {
    const { doc, items, usable } = await loadInventory(db, citizenId);
    if (!usable) return true;
    const item = items[slot];
    if (!item) return true;
    // Checked on the item actually read, not on what an earlier read saw.
    if (canGive && !canGive(item)) {
      blocked = true;
      return true;
    }
    const count = Number.isInteger(amount) ? Math.max(1, Math.min(amount, item.count)) : 1;
    const next = [...items];
    next[slot] = item.count > count ? { ...item, count: item.count - count } : null;
    if (!(await replaceInventory(db, citizenId, doc, next))) return false;
    moved = { ...item, count };
    return true;
  });
  if (!taken) return fail(409, 'inventory_busy', 'The inventory changed; try again.');
  if (blocked) return fail(400, 'not_giveable', 'Job equipment cannot be given away.');
  if (!moved) return fail(400, 'empty_slot', 'That slot is empty.');

  let full = false;
  const given = await retry(async () => {
    const { doc, items, usable } = await loadInventory(db, target);
    const next = usable ? addToSlots(items, moved) : null;
    if (!next) {
      full = true;
      return true;
    }
    return replaceInventory(db, target, doc, next);
  });

  if (!given || full) {
    // Hand the item back to the sender. If that fails too the error names the
    // item, so the route's log is enough for staff to restore it.
    const returned = await retry(async () => {
      const { doc, items } = await loadInventory(db, citizenId);
      const next = addToSlots(items, moved);
      return next ? replaceInventory(db, citizenId, doc, next) : false;
    });
    if (!returned) throw new Error(`item give: could not return ${JSON.stringify(moved)} to ${citizenId}`);
    return full
      ? fail(409, 'target_full', "The other citizen's inventory is full.")
      : fail(409, 'inventory_busy', 'The inventory changed; try again.');
  }

  const { doc, items } = await loadInventory(db, citizenId);
  return { status: 200, body: { success: true, items, revision: inventoryRevision(doc) } };
}

// ------------------------------------------------------------
// Bank PIN. Only a scrypt hash is stored (characters.pinHash, see pinHash.js).
// The PIN and its hash are never sent back. A character without a hash has
// no PIN yet and must set one; there is no default.
// ------------------------------------------------------------

const PIN_MAX_FAILURES = 5;
const PIN_LOCK_MS = 15 * 60 * 1000;
const ATM_SESSION_MS = 5 * 60 * 1000;

function pinLockedUntil(character, now = Date.now()) {
  const until = character?.pinLockedUntil instanceof Date ? character.pinLockedUntil.getTime() : 0;
  return until > now ? until : 0;
}

function pinStateOf(character) {
  const lockedUntil = pinLockedUntil(character);
  return {
    pinSet: isPinHash(character?.pinHash),
    locked: lockedUntil > 0,
    lockedUntil: lockedUntil ? new Date(lockedUntil).toISOString() : null,
  };
}

const pinLocked = (until) => ({
  status: 423,
  body: {
    success: false,
    error: 'pin_locked',
    message: 'Too many wrong PINs. Try again later.',
    lockedUntil: new Date(until).toISOString(),
    retryAfterSeconds: Math.ceil((until - Date.now()) / 1000),
  },
});

/**
 * Counts a wrong PIN. The count is one atomic $inc, so parallel guesses
 * cannot skip the lock; the 5th failure locks the PIN for 15 minutes.
 */
async function recordPinFailure(db, character) {
  const after = await db.collection('characters').findOneAndUpdate(
    { _id: character._id },
    { $inc: { pinFailures: 1 } },
    { returnDocument: 'after' }
  );
  const failures = after?.pinFailures ?? PIN_MAX_FAILURES;
  if (failures >= PIN_MAX_FAILURES) {
    const until = Date.now() + PIN_LOCK_MS;
    await db.collection('characters').updateOne(
      { _id: character._id },
      { $set: { pinLockedUntil: new Date(until), pinFailures: 0 } }
    );
    return pinLocked(until);
  }
  return {
    status: 403,
    body: { success: false, error: 'pin_incorrect', message: 'Wrong PIN.', attemptsLeft: PIN_MAX_FAILURES - failures },
  };
}

/**
 * Checks `pin` for an owned character, with the lock and failure count.
 * Returns { character } when it matches, or a { status, body } refusal.
 */
async function checkPin(db, character, pin) {
  const until = pinLockedUntil(character);
  if (until) return pinLocked(until);
  if (!isPinHash(character.pinHash)) {
    return fail(409, 'pin_not_set', 'This character has no bank PIN yet. Set one first.');
  }
  if (!isValidPin(pin) || !(await verifyPin(pin, character.pinHash))) return recordPinFailure(db, character);
  if (character.pinFailures) {
    await db.collection('characters').updateOne({ _id: character._id }, { $set: { pinFailures: 0 } });
  }
  return { character };
}

/** GET .../pin: whether a PIN is set and whether it is locked. */
async function getPinState(db, { citizenId, robloxId }) {
  const character = await ownedCharacter(db, citizenId, robloxId);
  if (!character) return NOT_OWNED;
  return { status: 200, body: { success: true, ...pinStateOf(character) } };
}

/**
 * POST .../pin: sets the first PIN, or changes it with { currentPin }.
 * Clears every plaintext copy left from before hashing.
 */
async function setPin(db, { citizenId, robloxId, pin, currentPin }) {
  const character = await ownedCharacter(db, citizenId, robloxId);
  if (!character) return NOT_OWNED;
  if (!isValidPin(pin)) return fail(400, 'invalid_pin', 'The PIN must be 4 digits.');

  if (isPinHash(character.pinHash)) {
    const checked = await checkPin(db, character, currentPin);
    if (!checked.character) return checked;
  }

  const pinHash = await hashPin(pin);
  const now = new Date();
  await db.collection('characters').updateOne(
    { _id: character._id },
    {
      $set: { pinHash, pinFailures: 0, pinChangedAt: now, updatedAt: now },
      $unset: { pin: '', bankPin: '', pinLockedUntil: '', atmSessionUntil: '' },
    }
  );
  await db.collection('bank_accounts').updateOne({ citizenId: String(citizenId) }, { $unset: { pin: '' } });

  await retry(async () => {
    const { doc, items, usable } = await loadInventory(db, citizenId);
    const hasPin = (s) => s && s.name === 'bank_card' && s.metadata && 'cardPin' in s.metadata;
    if (!doc || !usable || !items.some(hasPin)) return true;
    const next = items.map((s) => {
      if (!hasPin(s)) return s;
      const { cardPin: _cardPin, ...metadata } = s.metadata;
      return { ...s, metadata };
    });
    return replaceInventory(db, citizenId, doc, next);
  });
  const { doc } = await loadInventory(db, citizenId);
  return { status: 200, body: { success: true, pinSet: true, revision: inventoryRevision(doc) } };
}

/**
 * POST .../pin/verify: checks the PIN at an ATM and opens a short ATM
 * session on the server (atmSessionUntil), 5 minutes.
 */
async function verifyAtmPin(db, { citizenId, robloxId, pin }) {
  const character = await ownedCharacter(db, citizenId, robloxId);
  if (!character) return NOT_OWNED;
  const checked = await checkPin(db, character, pin);
  if (!checked.character) return checked;
  const until = new Date(Date.now() + ATM_SESSION_MS);
  await db.collection('characters').updateOne({ _id: character._id }, { $set: { atmSessionUntil: until } });
  return { status: 200, body: { success: true, atmSessionUntil: until.toISOString() } };
}

/** Vehicles are owned by a character; the caller must own that character. */
async function setVehicleState(db, { robloxId, plate, state, garage }) {
  const cleanPlate = typeof plate === 'string' ? plate.trim().toUpperCase() : '';
  if (!/^[A-Z0-9 -]{1,12}$/.test(cleanPlate)) return fail(400, 'invalid_plate', 'Invalid plate.');
  if (!VEHICLE_STATES.includes(state)) return fail(400, 'invalid_state', `State must be one of ${VEHICLE_STATES.join(', ')}.`);
  const garageName = garage === undefined || garage === null ? null : text(garage, 40);

  const vehicle = await db.collection('vehicles').findOne({ plate: cleanPlate });
  if (!vehicle) return fail(404, 'vehicle_not_found', 'No vehicle has that plate.');
  if (!(await ownedCharacter(db, vehicle.ownerCitizenId, robloxId))) {
    return fail(403, 'vehicle_not_owned', 'That vehicle does not belong to you.');
  }

  const set = { state, updatedAt: new Date() };
  if (garageName) set.garage = garageName;
  // Only the police release an impounded vehicle. The state is part of the
  // filter, so an impound that lands between the read and this write holds.
  const held = state === 'impounded' ? {} : { state: { $ne: 'impounded' } };
  const written = await db.collection('vehicles').updateOne({ _id: vehicle._id, ...held }, { $set: set });
  if (!written.matchedCount) return fail(403, 'vehicle_impounded', 'This vehicle is impounded. The police have to release it.');
  return { status: 200, body: { success: true, plate: cleanPlate, state } };
}

module.exports = {
  INVENTORY_SLOTS,
  VEHICLE_STATES,
  fail,
  ownedCharacter,
  loadInventory,
  replaceInventory,
  addToSlots,
  cleanInventory,
  findInventoryDoc,
  inventoryRevision,
  saveInventory,
  giveItem,
  PIN_MAX_FAILURES,
  PIN_LOCK_MS,
  ATM_SESSION_MS,
  pinStateOf,
  getPinState,
  setPin,
  verifyAtmPin,
  setVehicleState,
};
