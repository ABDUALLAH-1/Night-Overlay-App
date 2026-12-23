// ============================================================
// Night Town API - Item catalogue and server-side item changes
// Items enter and leave an inventory only here (use, staff grant and
// remove) or through the existing give. The client may only rearrange.
// Design: docs/ROLES-PERMISSIONS.md section 7.
// ============================================================

const crypto = require('crypto');
const logger = require('../logger');
const { ITEMS } = require('../seeds/rolesData');
const {
  INVENTORY_SLOTS,
  ownedCharacter,
  loadInventory,
  replaceInventory,
  inventoryRevision,
  fail,
} = require('./characterData');
const { ensurePhoneIds } = require('./phoneStore');

const CACHE_MS = 60 * 1000;
const MAX_GRANT = 100;
const WRITE_RETRIES = 3;
let cached = null; // { items, loadedAt }

// What using a consumable does. Others (phone, radio, cards) are opened by
// the app and are not used up.
const EFFECTS = {
  water: { thirst: 25 },
  burger: { hunger: 30 },
  medkit: { health: 50 },
};

/** The active catalogue rows by itemId: the `items` collection, else the seed. */
async function getCatalogue(db) {
  if (cached && Date.now() - cached.loadedAt < CACHE_MS) return cached.items;
  let rows = [];
  if (db) {
    try {
      rows = await db.collection('items').find({}).toArray();
    } catch (err) {
      logger.warn('[Items] Could not read the catalogue; using the seed:', { error: err.message });
    }
  }
  if (!rows.length) rows = ITEMS;
  const items = new Map(rows.filter((row) => row.itemId && row.active !== false).map((row) => [row.itemId, row]));
  cached = { items, loadedAt: Date.now() };
  return items;
}

function clearCatalogueCache() {
  cached = null;
}

/** The catalogue as the app sees it (GET /api/items). */
function publicItem(row) {
  return {
    itemId: row.itemId,
    label: row.label,
    labelAr: row.labelAr,
    category: row.category,
    stackable: Boolean(row.stackable),
    maxStack: row.maxStack || 1,
    unique: Boolean(row.unique),
    usable: Boolean(row.usable),
    consumable: Boolean(EFFECTS[row.itemId]),
  };
}

// ---------- the inventory rule ----------

function stableJson(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`)
    .join(',')}}`;
}

const kindOf = (item) => `${item.name}\u0000${stableJson(item.metadata)}`;

function totals(slots) {
  const out = new Map();
  for (const slot of slots) if (slot) out.set(kindOf(slot), (out.get(kindOf(slot)) || 0) + slot.count);
  return out;
}

/**
 * Checks that `next` only rearranges `stored` (move, swap, split, merge):
 * same items, amounts and metadata. Returns the slots to store, each built
 * from the stored copy of its item so labels and icons can't be changed, or
 * null when it is not a rearrange.
 */
function rearrangeOf(stored, next) {
  const before = totals(stored);
  const after = totals(next);
  if (before.size !== after.size) return null;
  for (const [kind, count] of before) if (after.get(kind) !== count) return null;
  const templates = new Map();
  for (const slot of stored) if (slot && !templates.has(kindOf(slot))) templates.set(kindOf(slot), slot);
  return next.map((slot) => (slot ? { ...templates.get(kindOf(slot)), id: slot.id, count: slot.count } : null));
}

// ---------- server actions ----------

async function retry(write) {
  for (let attempt = 0; attempt < WRITE_RETRIES; attempt++) {
    const result = await write();
    if (result) return result;
  }
  return null;
}

const changed = (doc, items) => ({
  status: 409,
  body: { success: false, error: 'inventory_changed', message: 'The inventory changed on the server.', items, revision: inventoryRevision(doc) },
});

/**
 * Uses one of a consumable in `slot`. Body { slot, itemId, revision? }:
 * itemId is the item's name, so a stale client can't use the wrong item.
 * -> { success, items, revision, metadata: { <stat>: value } }.
 */
async function useItem(db, { citizenId, robloxId, slot, itemId, revision }) {
  const character = await ownedCharacter(db, citizenId, robloxId);
  if (!character) return fail(403, 'citizen_not_found', 'The requested citizen ID does not belong to this Roblox account.');
  if (!Number.isInteger(slot) || slot < 0 || slot >= INVENTORY_SLOTS) return fail(400, 'invalid_slot', 'Invalid slot.');
  const name = typeof itemId === 'string' ? itemId.trim().toLowerCase() : '';
  const catalogue = await getCatalogue(db);
  const def = catalogue.get(name);
  if (!def || !def.usable) return fail(400, 'not_usable', 'This item cannot be used.');
  const effect = EFFECTS[name];
  if (!effect) return fail(400, 'not_consumable', 'This item is opened in the app, not used up.');

  let refused = null;
  const done = await retry(async () => {
    const { doc, items, usable } = await loadInventory(db, citizenId);
    if (!usable) {
      refused = fail(409, 'inventory_unavailable', 'This inventory cannot be changed right now.');
      return true;
    }
    if ((revision !== undefined && revision !== inventoryRevision(doc)) || items[slot]?.name !== name) {
      refused = changed(doc, items);
      return true;
    }
    const next = [...items];
    next[slot] = items[slot].count > 1 ? { ...items[slot], count: items[slot].count - 1 } : null;
    return (await replaceInventory(db, citizenId, doc, next)) || null;
  });
  if (refused) return refused;
  if (!done) return fail(409, 'inventory_busy', 'The inventory changed; try again.');

  // Stats live in character.metadata (health also as character.health on older rows).
  const current = { health: character.health ?? character.metadata?.health ?? 100, ...character.metadata };
  const metadata = {};
  const set = {};
  for (const [stat, amount] of Object.entries(effect)) {
    const before = Number.isFinite(Number(current[stat])) ? Number(current[stat]) : 100;
    metadata[stat] = Math.max(0, Math.min(100, before + amount));
    set[`metadata.${stat}`] = metadata[stat];
    if (stat === 'health' && character.health !== undefined) set.health = metadata[stat];
  }
  await db.collection('characters').updateOne({ _id: character._id }, { $set: set });

  const { doc, items } = await loadInventory(db, citizenId);
  return { status: 200, body: { success: true, items, revision: inventoryRevision(doc), metadata } };
}

function grantInput(body, catalogue) {
  const itemId = typeof body?.itemId === 'string' ? body.itemId.trim().toLowerCase() : '';
  const def = catalogue.get(itemId);
  if (!def) return { error: fail(400, 'unknown_item', 'That item is not in the catalogue.') };
  const amount = body?.amount === undefined ? 1 : body.amount;
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_GRANT) return { error: fail(400, 'invalid_amount', `Amount must be 1 to ${MAX_GRANT}.`) };
  const reason = typeof body?.reason === 'string' ? body.reason.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200) : '';
  if (reason.length < 3) return { error: fail(400, 'reason_required', 'A reason is required.') };
  return { def, amount, reason };
}

/** The permission a grant or remove of this item needs (besides `.any`). */
const itemPermission = (action, def) => `items.${action}.${def.category}`;

async function audit(db, actor, action, citizenId, details) {
  await db.collection('admin_audit').insertOne({
    action,
    actor: { type: 'account', accountId: actor?.accountId || null },
    target: { type: 'character', id: citizenId },
    reason: details.reason,
    after: details,
    createdAt: new Date(),
  });
}

/**
 * Staff or a permitted role gives a catalogue item. `allowed(key)` is the
 * caller's permission check. Body { itemId, amount, reason }.
 */
async function grantItem(db, { citizenId, body, actor, allowed, owner = false }) {
  const catalogue = await getCatalogue(db);
  const input = grantInput(body, catalogue);
  if (input.error) return input.error;
  const { def, amount, reason } = input;
  const key = itemPermission('grant', def);
  if (!(await allowed('items.grant.any')) && !(await allowed(key))) {
    return { status: 403, body: { success: false, error: 'permission_required', permission: key, message: 'Your rank does not allow giving this item.' } };
  }
  const target = await db.collection('characters').findOne({ citizenId }, { projection: { robloxId: 1 } });
  if (!target) return fail(404, 'target_not_found', 'No citizen has that ID.');
  // Staff don't give themselves items (the Owner may); officers allowed to
  // issue SWAT equipment may still draw their own.
  if (!owner && def.category !== 'swat_equipment' && String(target.robloxId) === String(actor?.roblox?.id ?? '')) {
    return fail(403, 'own_character', 'You cannot do this to your own characters.');
  }
  // Unique and non-stackable items go one per slot.
  const perSlot = def.stackable ? Math.max(1, def.maxStack || 1) : 1;
  let full = false;
  const done = await retry(async () => {
    const { doc, items, usable } = await loadInventory(db, citizenId);
    if (!usable) {
      full = true;
      return true;
    }
    let next = items;
    for (let left = amount; left > 0; ) {
      const item = {
        id: `item_${def.itemId}_${crypto.randomBytes(4).toString('hex')}`,
        name: def.itemId,
        label: def.label,
        count: Math.min(left, perSlot),
        icon: def.icon || '',
        weight: def.weight || 0,
      };
      next = def.stackable ? stackInto(next, item, perSlot) : placeAlone(next, item);
      if (!next) {
        full = true;
        return true;
      }
      left -= item.count;
    }
    return (await replaceInventory(db, citizenId, doc, next)) || null;
  });
  if (full) return fail(409, 'target_full', 'That inventory has no room for this.');
  if (!done) return fail(409, 'inventory_busy', 'The inventory changed; try again.');
  await audit(db, actor, 'item_granted', citizenId, { itemId: def.itemId, amount, reason });
  // A granted phone gets its number now, not only when first opened.
  if (def.itemId === 'phone') {
    await ensurePhoneIds(db, citizenId).catch((err) => logger.warn('[Items] Could not set up the phone:', { error: err.message }));
  }
  const { doc, items } = await loadInventory(db, citizenId);
  return { status: 200, body: { success: true, items, revision: inventoryRevision(doc) } };
}

// Tops up stacks of the same plain item to maxStack, then uses empty slots.
function stackInto(items, item, maxStack) {
  const next = [...items];
  let left = item.count;
  for (let i = 0; i < next.length && left > 0; i++) {
    const s = next[i];
    if (!s || s.name !== item.name || s.metadata || s.count >= maxStack) continue;
    const add = Math.min(left, maxStack - s.count);
    next[i] = { ...s, count: s.count + add };
    left -= add;
  }
  while (left > 0) {
    const empty = next.findIndex((s) => s === null);
    if (empty === -1) return null;
    const count = Math.min(left, maxStack);
    next[empty] = { ...item, id: left === item.count ? item.id : `${item.id}_${empty}`, count };
    left -= count;
  }
  return next;
}

function placeAlone(items, item) {
  const empty = items.findIndex((s) => s === null);
  if (empty === -1) return null;
  const next = [...items];
  next[empty] = item;
  return next;
}

/** Removes `amount` of an item (any metadata), last slots first. */
async function removeItem(db, { citizenId, body, actor, allowed }) {
  const catalogue = await getCatalogue(db);
  // An item no longer in the catalogue can still be removed by its name.
  const name = typeof body?.itemId === 'string' ? body.itemId.trim().toLowerCase() : '';
  const def = catalogue.get(name) || (/^[a-z0-9_]{1,32}$/.test(name) ? { itemId: name, category: 'unknown' } : null);
  const input = def ? grantInput(body, new Map([[def.itemId, def]])) : { error: fail(400, 'unknown_item', 'Unknown item.') };
  if (input.error) return input.error;
  const { amount, reason } = input;
  const key = itemPermission('remove', def);
  if (!(await allowed('items.remove.any')) && !(await allowed(key))) {
    return { status: 403, body: { success: false, error: 'permission_required', permission: key, message: 'Your rank does not allow removing this item.' } };
  }
  let short = false;
  const done = await retry(async () => {
    const { doc, items, usable } = await loadInventory(db, citizenId);
    const held = usable ? items.reduce((n, s) => n + (s && s.name === def.itemId ? s.count : 0), 0) : 0;
    if (held < amount) {
      short = true;
      return true;
    }
    const next = [...items];
    let left = amount;
    for (let i = next.length - 1; i >= 0 && left > 0; i--) {
      if (!next[i] || next[i].name !== def.itemId) continue;
      const take = Math.min(left, next[i].count);
      next[i] = next[i].count > take ? { ...next[i], count: next[i].count - take } : null;
      left -= take;
    }
    return (await replaceInventory(db, citizenId, doc, next)) || null;
  });
  if (short) return fail(409, 'not_enough', 'That inventory does not hold that many.');
  if (!done) return fail(409, 'inventory_busy', 'The inventory changed; try again.');
  await audit(db, actor, 'item_removed', citizenId, { itemId: def.itemId, amount, reason });
  const { doc, items } = await loadInventory(db, citizenId);
  return { status: 200, body: { success: true, items, revision: inventoryRevision(doc) } };
}

module.exports = { getCatalogue, clearCatalogueCache, publicItem, rearrangeOf, useItem, grantItem, removeItem, EFFECTS };
