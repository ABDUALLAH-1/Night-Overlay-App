// ============================================================
// Night Town API - Characters & Inventory Routes
// Authenticated character loading & creation
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const { requireAuth, isPoliceJob } = require('../middleware/auth');
const { protectedLimiter } = require('../middleware/rateLimiter');
const logger = require('../logger');
const { config, getAuthConfig } = require('../config');
const { getPermissionConfig } = require('../services/permissions/store');
const { characterSlotsFor } = require('../services/permissions/slots');
const { applyEntitlements } = require('../services/permissions/entitlements');
const { purchaseVehicle } = require('../services/vehiclePurchase');
const { applyMoneyTransaction } = require('../services/moneyTransactions');
const { listFines } = require('../services/fines');
const {
  findInventoryDoc,
  inventoryRevision,
  saveInventory,
  pinStateOf,
  getPinState,
  setPin,
  verifyAtmPin,
  setVehicleState,
} = require('../services/characterData');
const { newCitizenId } = require('../services/citizenId');
const { createDevice, forgetCitizen, ensurePhoneIds } = require('../services/phoneStore');
const { giveNearby, nearbyPlayers } = require('../services/giveRules');
const { hashPin, isValidPin } = require('../services/pinHash');
const { useItem } = require('../services/items');
const { refuseDenied } = require('../middleware/permissions');
const { createRateLimiter } = require('../middleware/rateLimiter');

// PIN guesses are also capped per IP, on top of the per-character lock.
const pinLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 20, name: 'pin' });

// The job grants police powers (MDT data, ER:LC server commands), so players
// cannot set it themselves in production; there it is assigned in the database.
// Development keeps the dev bar's team switcher working.
const clientMaySetJob = config.env !== 'production';

// Fields PUT /api/player/character/:citizenId may change.
const CLIENT_EDITABLE_FIELDS = ['metadata', 'job'];

const router = express.Router();

/**
 * Builds the standard starter inventory (24 slots)
 */
function buildStarterInventory(citizenId, characterName, dateOfBirth, gender, deviceId, imei, phoneNumber, iban, isPolice = false) {
  const items = [
    {
      id: `item_phone_${citizenId}`,
      name: 'phone',
      label: 'NightPhone 15 Pro',
      count: 1,
      icon: '📱',
      weight: 0.3,
      description: 'Smart personal communication device with live GPS & Secure OS',
      useTime: 500,
      metadata: {
        deviceId,
        imei,
        phoneNumber,
        ownerCitizenId: citizenId,
        label: `${characterName}'s Phone`,
      },
    },
    {
      id: `item_radio_${citizenId}`,
      name: 'radio',
      label: 'NightRadio',
      count: 1,
      icon: '📻',
      weight: 0.8,
      description: 'Secure tactical comms frequency tuner',
      useTime: 1000,
      metadata: {
        frequency: '100.0',
        channel: '1',
      },
    },
    {
      id: `item_card_${citizenId}`,
      name: 'bank_card',
      label: 'NightTown Visa Debit',
      count: 1,
      icon: '💳',
      weight: 0.05,
      description: 'Personal Debit Card for ATM and Point of Sale transactions',
      useTime: 300,
      metadata: {
        cardNumber: `4532-8819-${Math.floor(1000 + Math.random() * 9000)}-${citizenId.padStart(4, '0')}`,
        iban,
        accountHolder: characterName,
      },
    },
    {
      id: isPolice ? `item_badge_${citizenId}` : `item_id_${citizenId}`,
      name: isPolice ? 'police_badge' : 'id_card',
      label: isPolice ? 'Official Police Badge' : 'Night Town ID Card',
      count: 1,
      icon: isPolice ? '🛡️' : '🪪',
      weight: 0.1,
      description: isPolice ? 'Law Enforcement Officer Badge & Warrant Card' : 'Department of Motor Vehicles ID',
      useTime: 400,
      metadata: isPolice
        ? {
            badgeNumber: citizenId,
            officerName: characterName,
            department: 'Liberty County Police Department',
            rank: 'Officer',
            callsign: `1-A-${citizenId}`,
            issueDate: new Date().toISOString().split('T')[0],
          }
        : {
            citizenId,
            holderName: characterName,
            dateOfBirth,
            gender,
          },
    },
    {
      id: `item_water_${citizenId}`,
      name: 'water',
      label: 'Water Bottle',
      count: 3,
      icon: '💧',
      weight: 0.5,
      description: 'Restores hydration (+25%)',
      useTime: 2000,
    },
    {
      id: `item_burger_${citizenId}`,
      name: 'burger',
      label: 'Burger',
      count: 2,
      icon: '🍔',
      weight: 0.3,
      description: 'Restores hunger (+30%)',
      useTime: 2500,
    },
    ...Array(18).fill(null),
  ];

  return items;
}

/**
 * GET /api/player/:robloxId/characters
 * Protected: only the owning Roblox account may fetch its characters
 */
router.get('/api/player/:robloxId/characters', protectedLimiter, requireAuth, async (req, res) => {
  const db = getDb();
  if (!db) {
    return res.status(503).json({ error: 'database_unavailable' });
  }

  const requestedRobloxId = String(req.params.robloxId).trim();
  if (req.robloxUser.id !== requestedRobloxId) {
    return res.status(403).json({
      error: 'forbidden',
      message: 'You are not authorized to view another player\'s characters.',
    });
  }

  try {
    const chars = await db
      .collection('characters')
      .find({ robloxId: requestedRobloxId })
      .sort({ personaType: 1, createdAt: 1 })
      .toArray();

    const fullCharacters = await Promise.all(
      chars.map(async (char) => {
        // A phone without an ID cannot be picked in the app: give it one first.
        await ensurePhoneIds(db, char.citizenId).catch((err) =>
          logger.warn('[Characters] Could not set up a phone:', { error: err.message }, req.id)
        );
        // Query inventory with backwards-compatible fallback (citizenId OR characterCitizenId)
        const invDoc = await findInventoryDoc(db, char.citizenId);

        const vehDocs = await db.collection('vehicles').find({ ownerCitizenId: char.citizenId }).toArray();
        const fines = await listFines(db, char.citizenId);

        return {
          id: char._id ? char._id.toString() : char.id,
          name: char.name || `${char.firstName} ${char.lastName}`,
          firstName: char.firstName || char.name?.split(' ')[0] || '',
          lastName: char.lastName || char.name?.split(' ').slice(1).join(' ') || '',
          citizenId: char.citizenId,
          personaType: char.personaType || (char.slot === 1 ? 'main' : 'secondary'),
          dateOfBirth: char.dateOfBirth || '2000-01-01',
          gender: char.gender || 'male',
          phone: char.phoneNumber || char.phone || `555-0${char.citizenId}`,
          cash: char.cash ?? 500,
          bank: char.bank ?? 5000,
          crypto: char.crypto ?? 0,
          iban: char.iban || `OK${String(char.citizenId).padStart(6, '0')}`,
          // The PIN and its hash never leave the server; only whether one is set.
          pinSet: pinStateOf(char).pinSet,
          job: char.job || {
            name: char.jobName || 'unemployed',
            label: char.jobLabel || 'Civilian',
            grade: char.jobGrade ?? 1,
            gradeName: char.jobGradeName || 'Citizen',
            isDuty: false,
          },
          inventory: invDoc?.items || invDoc?.slots || [],
          inventoryRevision: inventoryRevision(invDoc),
          vehicles: vehDocs || [],
          fines,
          metadata: {
            health: char.health ?? char.metadata?.health ?? 100,
            armor: char.armor ?? char.metadata?.armor ?? 0,
            hunger: char.metadata?.hunger ?? 100,
            thirst: char.metadata?.thirst ?? 100,
          },
        };
      })
    );

    res.json({ characters: fullCharacters });
  } catch (err) {
    logger.error('[Characters] Fetch failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * POST /api/player/:robloxId/characters
 * Protected: creates new character with full schema setup
 */
router.post('/api/player/:robloxId/characters', protectedLimiter, requireAuth, async (req, res) => {
  const db = getDb();
  if (!db) {
    return res.status(503).json({ error: 'database_unavailable' });
  }

  const requestedRobloxId = String(req.params.robloxId).trim();
  if (req.robloxUser.id !== requestedRobloxId) {
    return res.status(403).json({
      error: 'forbidden',
      message: 'You are not authorized to create characters for another player.',
    });
  }

  try {
    const existing = await db.collection('characters').find({ robloxId: requestedRobloxId }).toArray();
    const authConfig = getAuthConfig();
    const slots = characterSlotsFor(await getPermissionConfig(db), req.account, authConfig.ownerDiscordIds);
    if (existing.length >= slots) {
      return res.status(403).json({
        error: 'max_characters_reached',
        message: `Maximum ${slots} characters allowed per Roblox account.`,
        max: slots,
      });
    }

    const {
      name,
      firstName: rawFirst,
      lastName: rawLast,
      dateOfBirth = '2000-01-01',
      gender = 'male',
      personaType: requestedPersona,
      job: requestedJob,
      pin: requestedPin,
    } = req.body ?? {};

    const firstName = String(rawFirst || (name ? name.split(' ')[0] : 'John')).trim();
    const lastName = String(rawLast || (name ? name.split(' ').slice(1).join(' ') : 'Doe')).trim();
    const fullName = name ? String(name).trim() : `${firstName} ${lastName}`;

    const existingPersonaTypes = existing.map((c) => c.personaType);
    let personaType = requestedPersona === 'secondary' ? 'secondary' : 'main';
    if (existingPersonaTypes.includes('main')) {
      personaType = 'secondary';
    }

    const citizenId = await newCitizenId(db);
    if (!citizenId) {
      return res.status(503).json({ error: 'no_citizen_id', message: 'No citizen ID is free. Ask staff.' });
    }

    // No default PIN: without a valid one the character must set it before using an ATM.
    const pinHash = isValidPin(requestedPin) ? await hashPin(requestedPin) : null;
    const iban = `OK${citizenId.padStart(6, '0')}`;
    // The record is stored here; its number is random, never made from the ID.
    const { deviceId, imei, phoneNumber } = await createDevice(db, citizenId);

    const job = clientMaySetJob ? requestedJob : undefined;
    const isPolice = isPoliceJob(job);

    const starterInventory = buildStarterInventory(
      citizenId,
      fullName,
      dateOfBirth,
      gender,
      deviceId,
      imei,
      phoneNumber,
      iban,
      isPolice
    );

    const newChar = {
      id: `char_${Date.now()}`,
      name: fullName,
      firstName,
      lastName,
      citizenId,
      personaType,
      dateOfBirth,
      gender,
      phone: phoneNumber,
      phoneNumber,
      cash: 500,
      bank: 5000,
      crypto: 0,
      iban,
      ...(pinHash ? { pinHash, pinChangedAt: new Date() } : {}),
      shirtId: '',
      pantsId: '',
      headId: '',
      hairId: '',
      acc1: '',
      job: job || {
        name: 'unemployed',
        label: 'Civilian',
        grade: 0,
        gradeName: 'Citizen',
        isDuty: false,
      },
      metadata: {
        health: 100,
        armor: 0,
        hunger: 100,
        thirst: 100,
      },
      inventory: starterInventory,
      vehicles: [],
      robloxId: requestedRobloxId,
      createdAt: new Date(),
    };

    // 1. Insert character
    await db.collection('characters').insertOne(newChar);

    // 2. Initialize inventory in inventories collection with BOTH citizenId and characterCitizenId
    await db.collection('inventories').updateOne(
      { citizenId },
      {
        $set: {
          citizenId,
          characterCitizenId: citizenId,
          items: starterInventory,
          updatedAt: new Date(),
        },
      },
      { upsert: true }
    );

    // 4. Initialize bank account in bank_accounts
    await db.collection('bank_accounts').updateOne(
      { _id: iban },
      {
        $setOnInsert: {
          _id: iban,
          iban,
          citizenId,
          balance: 5000,
          createdAt: new Date(),
        },
      },
      { upsert: true }
    );

    // Role vehicles and items waiting for a first character.
    if (req.account?.discordSync?.entitlements?.length) {
      await applyEntitlements(db, req.account, req.account.discordSync.entitlements).catch((err) =>
        logger.warn('[Characters] Could not apply entitlements:', { error: err.message }, req.id)
      );
    }

    logger.info(`[Characters] Created new character #${citizenId} for roblox:${requestedRobloxId}`, {}, req.id);
    const { pinHash: _pinHash, _id, ...publicChar } = newChar;
    res.json({ success: true, character: { ...publicChar, pinSet: Boolean(pinHash) } });
  } catch (err) {
    logger.error('[Characters] Create failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

const CITIZEN_NOT_OWNED = {
  error: 'citizen_not_found',
  message: 'The requested citizen ID does not belong to this Roblox account.',
};

// Writes by citizen ID must only reach characters owned by the caller.
function ownedCitizenFilter(req) {
  return { citizenId: String(req.params.citizenId).trim(), robloxId: req.robloxUser.id };
}

/**
 * DELETE /api/player/character/:citizenId
 */
router.delete('/api/player/character/:citizenId', protectedLimiter, requireAuth, async (req, res) => {
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'database_unavailable' });

  const citizenId = String(req.params.citizenId).trim();
  try {
    const removed = await db.collection('characters').deleteOne(ownedCitizenFilter(req));
    if (removed.deletedCount === 0) return res.status(403).json(CITIZEN_NOT_OWNED);
    await db.collection('inventories').deleteOne({ $or: [{ citizenId }, { characterCitizenId: citizenId }] });
    await db.collection('vehicles').deleteMany({ ownerCitizenId: citizenId });
    // The history stays; a held record would block the plate if it is reused.
    await db.collection('vehicle_impounds').updateMany(
      { ownerCitizenId: citizenId, status: 'held' },
      { $set: { status: 'released', releasedAt: new Date(), releaseReason: 'Character deleted' } }
    );
    await db.collection('avatar_baselines').deleteOne({ citizenId });
    await forgetCitizen(db, citizenId);

    logger.info(`[Characters] Deleted character #${citizenId}`, {}, req.id);
    res.json({ success: true });
  } catch (err) {
    logger.error('[Characters] Delete failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * PUT /api/player/character/:citizenId
 */
router.put('/api/player/character/:citizenId', protectedLimiter, requireAuth, async (req, res) => {
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'database_unavailable' });

  const body = req.body || {};
  if (!clientMaySetJob && Object.prototype.hasOwnProperty.call(body, 'job')) {
    return res.status(403).json({ error: 'job_not_editable', message: 'Jobs are assigned by staff.' });
  }

  // Only fields the client is meant to edit reach $set. Anything else
  // (balances, IBAN, PIN, identity, dotted paths like "job.name") is ignored.
  const updates = {};
  for (const key of CLIENT_EDITABLE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, key)) updates[key] = body[key];
  }
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'no_editable_fields' });
  }

  try {
    const result = await db.collection('characters').updateOne(
      ownedCitizenFilter(req),
      { $set: { ...updates, updatedAt: new Date() } }
    );
    if (result.matchedCount === 0) return res.status(403).json(CITIZEN_NOT_OWNED);

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * POST /api/player/character/:citizenId/money/transaction
 * Body: { type, amount, target? }. The server checks and moves the money and
 * answers with the character's balances afterwards.
 */
// Jail: the valet fee pays for taking a vehicle out, so it is refused with it.
const valetDenied = refuseDenied('vehicle.spawn', (req) => req.body?.type === 'valet_fee');

router.post('/api/player/character/:citizenId/money/transaction', protectedLimiter, requireAuth, valetDenied, async (req, res) => {
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'database_unavailable' });

  const citizenId = String(req.params.citizenId).trim();
  const { type, amount, target, fineId } = req.body || {};

  try {
    const result = await applyMoneyTransaction(db, {
      citizenId,
      robloxId: req.robloxUser.id,
      type,
      amount,
      target,
      fineId,
      allowDevGrant: config.env !== 'production',
    });
    if (result.status === 200) {
      logger.info(`[Characters] #${citizenId} money ${type}`, { amount, target }, req.id);
    }
    res.status(result.status).json(result.body);
  } catch (err) {
    logger.error('[Characters] Money transaction failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * GET /api/player/character/:citizenId/fines
 * The owner's fines, newest first.
 */
router.get('/api/player/character/:citizenId/fines', protectedLimiter, requireAuth, async (req, res) => {
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'database_unavailable' });

  try {
    const owner = await db.collection('characters').findOne(ownedCitizenFilter(req), { projection: { citizenId: 1 } });
    if (!owner) return res.status(403).json(CITIZEN_NOT_OWNED);
    res.json({ success: true, fines: await listFines(db, owner.citizenId) });
  } catch (err) {
    logger.error('[Characters] Fines query failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

/**
 * POST /api/player/character/:citizenId/vehicle/purchase
 * Protected: price comes from the backend catalogue; funds are checked and
 * deducted server-side for a character owned by the caller.
 */
router.post('/api/player/character/:citizenId/vehicle/purchase', protectedLimiter, requireAuth, async (req, res) => {
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'database_unavailable' });

  const citizenId = String(req.params.citizenId).trim();
  const { model, paymentType } = req.body || {};

  try {
    const result = await purchaseVehicle(db, { citizenId, robloxId: req.robloxUser.id, model, paymentType });
    if (result.status === 200) {
      logger.info(`[Characters] #${citizenId} bought ${model} [${result.body.vehicle.plate}]`, {}, req.id);
    }
    res.status(result.status).json(result.body);
  } catch (err) {
    logger.error('[Characters] Vehicle purchase failed:', { error: err.message }, req.id);
    res.status(500).json({ error: 'internal_error' });
  }
});

// Runs a characterData operation for the caller and sends its result.
function characterDataRoute(label, run) {
  return async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'database_unavailable' });
    try {
      const result = await run(db, req);
      res.status(result.status).json(result.body);
    } catch (err) {
      logger.error(`[Characters] ${label} failed:`, { error: err.message }, req.id);
      res.status(500).json({ error: 'internal_error' });
    }
  };
}

const citizenOf = (req) => String(req.params.citizenId).trim();

/**
 * POST /api/player/character/:citizenId/inventory
 * Body: { items, revision? } — exactly 24 slots, each an item or null;
 * revision is the one the client last saw (409 if the server has a newer one).
 */
router.post(
  '/api/player/character/:citizenId/inventory',
  protectedLimiter,
  requireAuth,
  characterDataRoute('Inventory save', (db, req) =>
    saveInventory(db, {
      citizenId: citizenOf(req),
      robloxId: req.robloxUser.id,
      items: req.body?.items,
      revision: req.body?.revision,
    })
  )
);

/**
 * POST /api/player/character/:citizenId/inventory/give
 * Body: { slot, amount, targetCitizenId } — the item is read from the
 * stored inventory and moved to the target's.
 */
router.post(
  '/api/player/character/:citizenId/inventory/give',
  protectedLimiter,
  requireAuth,
  characterDataRoute('Item give', (db, req) => {
    const { slot, amount, targetCitizenId } = req.body || {};
    return giveNearby(db, { citizenId: citizenOf(req), robloxId: req.robloxUser.id, slot, amount, targetCitizenId });
  })
);

/**
 * GET /api/player/character/:citizenId/inventory/nearby
 * -> { players: [{ citizenId, name, distance }] } close enough to give to.
 */
router.get(
  '/api/player/character/:citizenId/inventory/nearby',
  protectedLimiter,
  requireAuth,
  characterDataRoute('Nearby players', (db, req) => nearbyPlayers(db, { citizenId: citizenOf(req), robloxId: req.robloxUser.id }))
);

/**
 * POST /api/player/character/:citizenId/inventory/use
 * Body: { slot, itemId, revision? } — itemId is the item's name. Uses one of
 * a consumable (water, burger, medkit) and applies its effect.
 * -> { success, items, revision, metadata: { thirst | hunger | health } };
 * 409 inventory_changed with items when the slot no longer holds that item.
 */
router.post(
  '/api/player/character/:citizenId/inventory/use',
  protectedLimiter,
  requireAuth,
  characterDataRoute('Item use', (db, req) => {
    const { slot, itemId, revision } = req.body || {};
    return useItem(db, { citizenId: citizenOf(req), robloxId: req.robloxUser.id, slot, itemId, revision });
  })
);

/**
 * GET /api/player/character/:citizenId/pin
 * -> { pinSet, locked, lockedUntil }. Never the PIN or its hash.
 */
router.get(
  '/api/player/character/:citizenId/pin',
  protectedLimiter,
  requireAuth,
  characterDataRoute('PIN state', (db, req) => getPinState(db, { citizenId: citizenOf(req), robloxId: req.robloxUser.id }))
);

/**
 * POST /api/player/character/:citizenId/pin
 * Body: { pin, currentPin? } — 4 digits. currentPin is required once a PIN is
 * set; a wrong one counts towards the lock.
 */
router.post(
  '/api/player/character/:citizenId/pin',
  protectedLimiter,
  pinLimiter,
  requireAuth,
  characterDataRoute('PIN set', (db, req) =>
    setPin(db, {
      citizenId: citizenOf(req),
      robloxId: req.robloxUser.id,
      pin: req.body?.pin,
      currentPin: req.body?.currentPin,
    })
  )
);

/**
 * POST /api/player/character/:citizenId/pin/verify
 * Body: { pin }. -> { atmSessionUntil } on a match; 403 pin_incorrect with
 * attemptsLeft; 423 pin_locked after 5 wrong PINs (15 minutes); 409 pin_not_set.
 */
router.post(
  '/api/player/character/:citizenId/pin/verify',
  protectedLimiter,
  pinLimiter,
  requireAuth,
  characterDataRoute('PIN verify', (db, req) =>
    verifyAtmPin(db, { citizenId: citizenOf(req), robloxId: req.robloxUser.id, pin: req.body?.pin })
  )
);

/**
 * POST /api/player/vehicle/:plate/state
 * Body: { state: stored|out|impounded, garage? } — owner of the vehicle only.
 */
router.post(
  '/api/player/vehicle/:plate/state',
  protectedLimiter,
  requireAuth,
  // Jail: no taking a vehicle out. Storing or impounding stays possible.
  refuseDenied('vehicle.spawn', (req) => req.body?.state === 'out'),
  characterDataRoute('Vehicle state', (db, req) =>
    setVehicleState(db, {
      robloxId: req.robloxUser.id,
      plate: req.params.plate,
      state: req.body?.state,
      garage: req.body?.garage,
    })
  )
);

module.exports = router;
