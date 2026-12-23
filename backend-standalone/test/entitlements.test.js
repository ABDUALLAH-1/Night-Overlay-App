// Role vehicles and items are given once, and character slots follow the role.
process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');

let db;
require('../src/db').getDb = () => db;

const { applyEntitlements } = require('../src/services/permissions/entitlements');
const { characterSlotsFor } = require('../src/services/permissions/slots');

const account = { accountId: 'acc_a', roblox: { id: '1' }, discord: { id: '5' } };
const roles = [
  { discordRoleId: 'r1', kind: 'vehicle', ref: 'Falcon Stallion 350 2015' },
  { discordRoleId: 'r2', kind: 'item', ref: 'beretta_m9' },
];
const items = () => db.docs('inventories')[0].items.filter((s) => s?.name === 'beretta_m9').length;

(async () => {
  db = createMemoryDb({ characters: [], inventories: [{ citizenId: '10', items: Array(24).fill(null) }] });
  await db.collection('entitlement_grants').createIndex({ accountId: 1, discordRoleId: 1 }, { unique: true });
  await applyEntitlements(db, account, roles);
  assert.strictEqual(db.docs('entitlement_grants').length, 0, 'waits for a character');

  await db.collection('characters').insertOne({ citizenId: '10', robloxId: '1', personaType: 'main' });
  await Promise.all([applyEntitlements(db, account, roles), applyEntitlements(db, account, roles)]);
  await applyEntitlements(db, account, roles);
  assert.strictEqual(db.docs('vehicles').length, 1);
  assert.strictEqual(items(), 1);

  await applyEntitlements(db, account, []);
  assert.ok(db.docs('entitlement_grants').every((g) => g.revokedAt), 'flagged, not deleted');
  await applyEntitlements(db, account, roles);
  assert.strictEqual(db.docs('vehicles').length, 1, 'getting the role back gives nothing new');
  console.log('✓ Entitlements are given once');

  const config = { roleMappings: [{ type: 'character_slots', discordRoleId: '9' }] };
  const synced = (characterSlots) => ({ discord: { id: '5' }, discordSync: { characterSlots } });
  assert.strictEqual(characterSlotsFor(config, synced(null)), 1);
  assert.strictEqual(characterSlotsFor(config, synced(2)), 2);
  assert.strictEqual(characterSlotsFor(config, synced(1), ['5']), 2);
  assert.strictEqual(characterSlotsFor(config, {}), 2);
  assert.strictEqual(characterSlotsFor({ roleMappings: [] }, synced(null)), 2);
  console.log('✓ Character slots follow the role');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
