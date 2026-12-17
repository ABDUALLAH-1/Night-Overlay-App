// ============================================================
// Night Town API - Character data writes
// Inventory (checked shape, server-side item give), bank PIN and vehicle
// state. Every function checks that the caller owns the character and
// returns { status, body } for the route to send.
// ============================================================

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
 * Saves the client's 24 slots. A client that sends the revision it last saw
 * is refused (409, with the stored items) when the server changed the
 * inventory since, e.g. another citizen gave it an item.
 */
async function saveInventory(db, { citizenId, robloxId, items, revision }) {
  if (!(await ownedCharacter(db, citizenId, robloxId))) return NOT_OWNED;
  const { items: cleaned, error } = cleanInventory(items);
  if (error) return error;
  const { doc, items: stored } = await loadInventory(db, citizenId);
  const now = nextRevisionDate(doc);
  const set = { citizenId, characterCitizenId: citizenId, items: cleaned, updatedAt: now };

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
async function giveItem(db, { citizenId, robloxId, slot, amount, targetCitizenId }) {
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
  const taken = await retry(async () => {
    const { doc, items, usable } = await loadInventory(db, citizenId);
    if (!usable) return true;
    const item = items[slot];
    if (!item) return true;
    const count = Number.isInteger(amount) ? Math.max(1, Math.min(amount, item.count)) : 1;
    const next = [...items];
    next[slot] = item.count > count ? { ...item, count: item.count - count } : null;
    if (!(await replaceInventory(db, citizenId, doc, next))) return false;
    moved = { ...item, count };
    return true;
  });
  if (!taken) return fail(409, 'inventory_busy', 'The inventory changed; try again.');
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

/** The bank PIN lives on the character and on its debit card item. */
async function updatePin(db, { citizenId, robloxId, pin }) {
  if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) return fail(400, 'invalid_pin', 'The PIN must be 4 digits.');
  const now = new Date();
  const updated = await db.collection('characters').updateOne(
    { citizenId, robloxId: String(robloxId) },
    { $set: { pin, bankPin: pin, updatedAt: now } }
  );
  if (updated.matchedCount === 0) return NOT_OWNED;

  await retry(async () => {
    const { doc, items, usable } = await loadInventory(db, citizenId);
    if (!doc || !usable || !items.some((s) => s && s.name === 'bank_card')) return true;
    const next = items.map((s) => (s && s.name === 'bank_card' ? { ...s, metadata: { ...(s.metadata || {}), cardPin: pin } } : s));
    return replaceInventory(db, citizenId, doc, next);
  });
  const { doc } = await loadInventory(db, citizenId);
  return { status: 200, body: { success: true, revision: inventoryRevision(doc) } };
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
  await db.collection('vehicles').updateOne({ _id: vehicle._id }, { $set: set });
  return { status: 200, body: { success: true, plate: cleanPlate, state } };
}

module.exports = {
  INVENTORY_SLOTS,
  VEHICLE_STATES,
  cleanInventory,
  findInventoryDoc,
  inventoryRevision,
  saveInventory,
  giveItem,
  updatePin,
  setVehicleState,
};
