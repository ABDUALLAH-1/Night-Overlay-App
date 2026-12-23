// ============================================================
// Night Town API - Vehicles and items given by Discord roles
// docs/ROLES-PERMISSIONS.md 5.12: each role gives its vehicle or item once,
// on the account's main character. entitlement_grants (unique per account and
// role) is written first, so two sign-ins at once cannot give it twice. A role
// that goes away only marks its grant revokedAt; nothing is deleted.
// ============================================================

const logger = require('../../logger');
const { grantItem } = require('../items');
const { giveVehicle } = require('../vehiclePurchase');

const DUPLICATE_KEY_ERROR = 11000;

async function mainCharacter(db, account) {
  const rows = await db.collection('characters').find({ robloxId: String(account.roblox?.id) }).toArray();
  return rows.find((c) => c.personaType === 'main') || rows[0] || null;
}

/** Creates the thing unless the character already has it. False = try again later. */
async function deliver(db, citizenId, { kind, ref }) {
  if (kind === 'vehicle') {
    if (!(await db.collection('vehicles').findOne({ ownerCitizenId: citizenId, model: ref }))) await giveVehicle(db, citizenId, ref);
    return true;
  }
  const doc = await db.collection('inventories').findOne({ $or: [{ citizenId }, { characterCitizenId: citizenId }] });
  if ((doc?.items || doc?.slots || []).some((slot) => slot?.name === ref)) return true;
  const result = await grantItem(db, {
    citizenId,
    body: { itemId: ref, amount: 1, reason: 'Discord role entitlement' },
    actor: { accountId: 'system' },
    allowed: () => true,
  });

  return result.status === 200;
}

/** `entitlements` is discordSync.entitlements. Errors are logged, not thrown. */
async function applyEntitlements(db, account, entitlements = []) {
  const grants = db.collection('entitlement_grants');
  const { accountId } = account;
  const existing = await grants.find({ accountId }).toArray();
  const held = new Set(entitlements.map((e) => e.discordRoleId));
  for (const grant of existing) {
    if (!held.has(grant.discordRoleId) && !grant.revokedAt) {
      await grants.updateOne({ accountId, discordRoleId: grant.discordRoleId }, { $set: { revokedAt: new Date() } });
    } else if (held.has(grant.discordRoleId) && grant.revokedAt) {
      await grants.updateOne({ accountId, discordRoleId: grant.discordRoleId }, { $unset: { revokedAt: '' } });
    }
  }
  const done = new Set(existing.map((g) => g.discordRoleId));
  const pending = entitlements.filter((e) => !done.has(e.discordRoleId));
  if (!pending.length) return;
  const character = await mainCharacter(db, account);
  if (!character) return; // applied once a character exists

  for (const { discordRoleId, kind, ref } of pending) {
    const key = { accountId, discordRoleId };
    try {
      await grants.insertOne({ ...key, citizenId: character.citizenId, kind, ref, grantedAt: new Date() });
    } catch (err) {
      if (err?.code !== DUPLICATE_KEY_ERROR) logger.warn('[Entitlements] Could not record a grant:', { accountId, ref, error: err.message });
      continue;
    }
    let delivered = false;
    try {
      delivered = await deliver(db, character.citizenId, { kind, ref });
    } catch (err) {
      logger.warn('[Entitlements] Could not give an entitlement:', { accountId, ref, error: err.message });
    }
    if (!delivered) await grants.deleteOne(key);
  }
}

module.exports = { applyEntitlements };
