// ============================================================
// Night Town API - Vehicle Dealership Purchases
// The price comes from the backend catalogue, never from the client.
// vehicleCatalogue.json holds the ER:LC civilian cars with their in-game
// prices, keyed by model; public/vehicleshop/data.js must list the same.
// ============================================================

const catalogue = require('./vehicleCatalogue.json');
const logger = require('../logger');

const PAYMENT_TYPES = new Set(['cash', 'bank']);
const PLATE_ATTEMPTS = 5;
const DUPLICATE_KEY_ERROR = 11000;

function findCatalogueVehicle(model) {
  if (typeof model !== 'string' || !Object.prototype.hasOwnProperty.call(catalogue, model)) {
    return null;
  }
  return { model, ...catalogue[model] };
}

// Same format as the front end's gameStore plates (e.g. "12ABC345").
function generatePlate() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const pick = (chars, count) =>
    Array.from({ length: count }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `${pick('0123456789', 2)}${pick(letters, 3)}${pick('0123456789', 3)}`;
}

function getTargetGarage(category) {
  if (category === 'plane' || category === 'helicopter') return 'Night Town Regional Airfield';
  if (category === 'boat') return 'Night Town Marina Pier';
  return 'Night Town Central Garage';
}

function buildOwnedVehicle(entry, plate) {
  return {
    id: `veh_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    plate,
    model: entry.model,
    label: entry.label,
    price: entry.price,
    category: entry.category,
    color: { r: 12, g: 124, b: 255 },
    garage: getTargetGarage(entry.category),
    state: 'stored',
    fuel: 100,
    engine: 1000,
    body: 1000,
    purchasedAt: new Date().toISOString().split('T')[0],
  };
}

async function insertWithUniquePlate(vehicles, entry, citizenId) {
  for (let attempt = 0; attempt < PLATE_ATTEMPTS; attempt++) {
    const vehicle = buildOwnedVehicle(entry, generatePlate());
    try {
      await vehicles.insertOne({ ...vehicle, ownerCitizenId: citizenId });
      return vehicle;
    } catch (err) {
      if (err?.code !== DUPLICATE_KEY_ERROR) throw err;
    }
  }
  throw new Error('Could not allocate a unique plate');
}

/** A free vehicle from a Discord role. Models outside the shop are cars named after the model. */
async function giveVehicle(db, citizenId, model) {
  const entry = findCatalogueVehicle(model) || { model, label: model, price: 0, category: 'car' };
  return insertWithUniquePlate(db.collection('vehicles'), { ...entry, price: 0 }, citizenId);
}

// Free cars in the making, so two quick requests cannot both claim one.
const claiming = new Set();

/** A $0 car: one of each per character, or the garage could be filled with them. */
async function claimFreeVehicle(db, owner, entry) {
  const owned = () => ({ status: 400, body: { error: 'already_owned', message: 'You already have this free vehicle.' } });
  const key = `${owner.citizenId}:${entry.model}`;
  if (claiming.has(key)) return owned();
  claiming.add(key);
  try {
    const vehicles = db.collection('vehicles');
    if (await vehicles.findOne({ ownerCitizenId: owner.citizenId, model: entry.model })) return owned();
    const vehicle = await insertWithUniquePlate(vehicles, entry, owner.citizenId);
    return { status: 200, body: { success: true, vehicle, cash: owner.cash, bank: owner.bank } };
  } finally {
    claiming.delete(key);
  }
}

/**
 * Buys a catalogue vehicle for a character owned by robloxId.
 * Funds are deducted atomically (only if the balance covers the price) and
 * refunded if the vehicle cannot be saved.
 * Returns { status, body } for the route to send.
 */
async function purchaseVehicle(db, { citizenId, robloxId, model, paymentType }) {
  const entry = findCatalogueVehicle(model);
  if (!entry) {
    return { status: 400, body: { error: 'unknown_vehicle', message: 'This vehicle is not sold here.' } };
  }
  if (!entry.available) {
    return { status: 400, body: { error: 'vehicle_unavailable', message: 'This vehicle is not available.' } };
  }
  if (!PAYMENT_TYPES.has(paymentType)) {
    return { status: 400, body: { error: 'invalid_payment_type', message: 'paymentType must be "cash" or "bank".' } };
  }

  const characters = db.collection('characters');
  const owner = await characters.findOne({ citizenId, robloxId });
  if (!owner) {
    return {
      status: 403,
      body: { error: 'citizen_not_found', message: 'The requested citizen ID does not belong to this Roblox account.' },
    };
  }

  if (entry.price === 0) return claimFreeVehicle(db, owner, entry);

  const updated = await characters.findOneAndUpdate(
    { citizenId, robloxId, [paymentType]: { $gte: entry.price } },
    { $inc: { [paymentType]: -entry.price }, $set: { updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!updated) {
    return {
      status: 400,
      body: { error: 'insufficient_funds', message: `Insufficient ${paymentType} funds.`, price: entry.price },
    };
  }

  let vehicle;
  try {
    vehicle = await insertWithUniquePlate(db.collection('vehicles'), entry, citizenId);
  } catch (err) {
    try {
      await characters.updateOne({ citizenId, robloxId }, { $inc: { [paymentType]: entry.price } });
    } catch (refundErr) {
      // The original error is rethrown below; this record is what lets
      // staff return the money by hand.
      logger.error('[VehiclePurchase] Refund failed after a failed vehicle save:', {
        citizenId,
        amount: entry.price,
        paymentType,
        error: refundErr.message,
      });
    }
    throw err;
  }

  return {
    status: 200,
    body: { success: true, vehicle, cash: updated.cash, bank: updated.bank },
  };
}

module.exports = {
  findCatalogueVehicle,
  purchaseVehicle, giveVehicle,
};
