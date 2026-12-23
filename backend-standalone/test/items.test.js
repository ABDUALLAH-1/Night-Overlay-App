// ============================================================
// Night Town API - Item catalogue, item use, staff grant and remove
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const express = require('express');

let routeDb;
const dbModule = require('../src/db');
dbModule.getDb = () => routeDb;
// Fake session check: the test names the account's staff rank in a header.
const auth = require('../src/middleware/auth');
auth.requireAuth = (req, res, next) => {
  const rank = req.headers['x-test-rank'];
  if (!rank) return res.status(401).json({ error: 'unauthorized' });
  if (rank !== 'none') req.account = { accountId: `acc_${rank}`, staffRank: rank, roblox: { id: 'r9' } };
  req.robloxUser = { id: 'r9' };
  next();
};
const itemRoutes = require('../src/routes/items');
const { createMemoryDb } = require('./helpers/memoryDb');
const items = require('../src/services/items');
const engine = require('../src/services/permissions/engine');
const store = require('../src/services/permissions/store');

const slots = (...list) => [...list, ...Array(24 - list.length).fill(null)];
const water = (count) => ({ id: 'w', name: 'water', label: 'Water', count, icon: '💧', weight: 0.5 });
const phone = { id: 'p', name: 'phone', label: 'Phone', count: 1, icon: '📱', weight: 0.3, metadata: { imei: '35' } };

function freshDb() {
  items.clearCatalogueCache();
  return createMemoryDb({
    characters: [
      { citizenId: '101', robloxId: 'r1', metadata: { health: 40, hunger: 90, thirst: 50 } },
      { citizenId: '202', robloxId: 'r2', health: 30, metadata: { hunger: 100, thirst: 100 } },
    ],
    inventories: [
      { citizenId: '101', items: slots(water(2), phone), updatedAt: new Date(1) },
      { citizenId: '202', items: slots(), updatedAt: new Date(2) },
    ],
  });
}

const inv = (db, id) => db.docs('inventories').find((d) => d.citizenId === id).items;
const config = store.defaultConfig();
// The permission check of an account with this staff rank (and optional job).
const as = (staffRank, job = null) => {
  const perms = engine.effectivePermissions(config, { account: { staffRank }, character: job ? { job } : null });
  return async (key) => engine.hasPermission(perms, key);
};
const actor = { accountId: 'acc_staff' };

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

(async () => {
  await test('Catalogue comes from the seed until the items collection has rows', async () => {
    const db = freshDb();
    const seeded = await items.getCatalogue(db);
    assert.ok(seeded.has('police_badge') && seeded.has('water'));
    assert.strictEqual(items.publicItem(seeded.get('water')).consumable, true);
    assert.strictEqual(items.publicItem(seeded.get('phone')).consumable, false);
    items.clearCatalogueCache();
    await db.collection('items').insertOne({ itemId: 'water', label: 'Water', category: 'basic', usable: true, stackable: true, maxStack: 10 });
    await db.collection('items').insertOne({ itemId: 'old', label: 'Old', category: 'basic', active: false });
    const fromDb = await items.getCatalogue(db);
    assert.deepStrictEqual([...fromDb.keys()], ['water'], 'inactive rows are left out');
    items.clearCatalogueCache();
  });

  await test('Using a consumable takes one and applies its effect', async () => {
    const db = freshDb();
    const res = await items.useItem(db, { citizenId: '101', robloxId: 'r1', slot: 0, itemId: 'water', revision: new Date(1).toISOString() });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body.metadata, { thirst: 75 });
    assert.strictEqual(inv(db, '101')[0].count, 1);
    assert.strictEqual(res.body.items.length, 24);
    assert.ok(res.body.revision);
    const again = await items.useItem(db, { citizenId: '101', robloxId: 'r1', slot: 0, itemId: 'water' });
    assert.deepStrictEqual(again.body.metadata, { thirst: 100 }, 'capped at 100');
    assert.strictEqual(inv(db, '101')[0], null, 'the last one empties the slot');
    assert.strictEqual(db.docs('characters')[0].metadata.thirst, 100);
  });

  await test('Health on older rows is updated in both places', async () => {
    const db = freshDb();
    await items.grantItem(db, { citizenId: '202', body: { itemId: 'medkit', amount: 1, reason: 'test kit' }, actor, allowed: as('supervisor') });
    const res = await items.useItem(db, { citizenId: '202', robloxId: 'r2', slot: 0, itemId: 'medkit' });
    assert.deepStrictEqual(res.body.metadata, { health: 80 });
    const char = db.docs('characters')[1];
    assert.strictEqual(char.health, 80);
    assert.strictEqual(char.metadata.health, 80);
  });

  await test('Use refuses the wrong owner, a stale slot and non-consumables', async () => {
    const db = freshDb();
    const use = (o) => items.useItem(db, { citizenId: '101', robloxId: 'r1', slot: 0, itemId: 'water', ...o });
    assert.strictEqual((await use({ robloxId: 'r2' })).status, 403);
    assert.strictEqual((await use({ slot: 30 })).body.error, 'invalid_slot');
    assert.strictEqual((await use({ slot: 1, itemId: 'phone' })).body.error, 'not_consumable');
    assert.strictEqual((await use({ itemId: 'gold_bar' })).body.error, 'not_usable');
    const stale = await use({ itemId: 'burger' });
    assert.strictEqual(stale.status, 409, 'slot 0 holds water, not a burger');
    assert.strictEqual(stale.body.error, 'inventory_changed');
    assert.strictEqual(stale.body.items[0].name, 'water');
    assert.strictEqual((await use({ revision: 'old' })).status, 409);
    assert.strictEqual(inv(db, '101')[0].count, 2, 'nothing was used');
  });

  await test('Staff cannot give to their own character; the Owner and SWAT equipment can', async () => {
    const db = freshDb();
    const me = { accountId: 'acc_staff', roblox: { id: 'r1' } };
    const give = async (itemId, owner = false) =>
      (await items.grantItem(db, { citizenId: '101', body: { itemId, reason: 'self test' }, actor: me, allowed: async () => true, owner })).body.error;
    assert.strictEqual(await give('medkit'), 'own_character');
    assert.strictEqual(await give('medkit', true), undefined);
    await db.collection('items').insertOne({ itemId: 'flashbang', label: 'Flashbang', category: 'swat_equipment', stackable: false, maxStack: 1, active: true });
    items.clearCatalogueCache();
    assert.strictEqual(await give('flashbang'), undefined);
  });

  await test('Grant needs items.grant.<category> or .any, and is audited', async () => {
    const db = freshDb();
    const grant = (allowed, body) => items.grantItem(db, { citizenId: '202', body, actor, allowed });
    const refused = await grant(as('moderator'), { itemId: 'water', amount: 2, reason: 'event prize' });
    assert.strictEqual(refused.status, 403);
    assert.strictEqual(refused.body.permission, 'items.grant.basic');

    const ok = await grant(as('head_moderator'), { itemId: 'water', amount: 12, reason: 'event prize' });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    assert.deepStrictEqual(inv(db, '202').filter(Boolean).map((s) => s.count), [10, 2], 'stacks up to maxStack');
    assert.strictEqual((await grant(as('head_moderator'), { itemId: 'police_badge', reason: 'new officer' })).status, 403, 'basic only');

    const badge = await grant(as('supervisor'), { itemId: 'police_badge', amount: 2, reason: 'new officers' });
    assert.strictEqual(badge.status, 200);
    assert.strictEqual(inv(db, '202').filter((s) => s && s.name === 'police_badge').length, 2, 'one per slot');

    const doctor = as('player', { name: 'ems', grade: 2 });
    assert.strictEqual((await grant(doctor, { itemId: 'medkit', amount: 1, reason: 'restock' })).status, 200, 'Doctors grant medical items');
    assert.strictEqual((await grant(doctor, { itemId: 'water', amount: 1, reason: 'restock' })).status, 403);

    const audit = db.docs('admin_audit');
    assert.strictEqual(audit.length, 3);
    assert.deepStrictEqual(audit[0].after, { itemId: 'water', amount: 12, reason: 'event prize' });
    assert.deepStrictEqual(audit[0].actor, { type: 'account', accountId: 'acc_staff' });
    assert.strictEqual(audit[0].reason, 'event prize');
    assert.deepStrictEqual(audit[0].target, { type: 'character', id: '202' });
  });

  await test('Grant input is checked', async () => {
    const db = freshDb();
    const grant = (body) => items.grantItem(db, { citizenId: '202', body, actor, allowed: as('owner') });
    assert.strictEqual((await grant({ itemId: 'gold_bar', reason: 'xxx' })).body.error, 'unknown_item');
    assert.strictEqual((await grant({ itemId: 'water', amount: 0, reason: 'xxx' })).body.error, 'invalid_amount');
    assert.strictEqual((await grant({ itemId: 'water', amount: 1.5, reason: 'xxx' })).body.error, 'invalid_amount');
    assert.strictEqual((await grant({ itemId: 'water', amount: 101, reason: 'xxx' })).body.error, 'invalid_amount');
    assert.strictEqual((await grant({ itemId: 'water' })).body.error, 'reason_required');
    assert.strictEqual((await grant({ itemId: { $ne: 1 }, reason: 'xxx' })).body.error, 'unknown_item');
    const missing = await items.grantItem(db, { citizenId: '999', body: { itemId: 'water', reason: 'xxx' }, actor, allowed: as('owner') });
    assert.strictEqual(missing.status, 404);
    db.docs('inventories')[1].items = Array(24).fill(null).map((_, i) => ({ ...water(1), id: `x${i}`, name: `junk_${i}` }));
    assert.strictEqual((await grant({ itemId: 'police_badge', reason: 'xxx' })).body.error, 'target_full');
    assert.strictEqual(db.docs('admin_audit').length, 0, 'refusals write no audit row');
  });

  await test('Remove takes from the last stacks and never goes below zero', async () => {
    const db = freshDb();
    const remove = (allowed, body) => items.removeItem(db, { citizenId: '101', body, actor, allowed });
    assert.strictEqual((await remove(as('admin'), { itemId: 'water', amount: 1, reason: 'abuse' })).status, 403);
    assert.strictEqual((await remove(as('supervisor'), { itemId: 'water', amount: 3, reason: 'abuse' })).body.error, 'not_enough');
    const ok = await remove(as('supervisor'), { itemId: 'water', amount: 2, reason: 'abuse' });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(inv(db, '101')[0], null);
    assert.strictEqual(inv(db, '101')[1].name, 'phone');
    // An item that is no longer in the catalogue can still be removed.
    db.docs('inventories')[0].items[5] = { id: 'g', name: 'gold_bar', label: 'Gold', count: 4, icon: '', weight: 0 };
    assert.strictEqual((await remove(as('supervisor'), { itemId: 'gold_bar', amount: 4, reason: 'not real' })).status, 200);
    assert.strictEqual(db.docs('admin_audit').length, 2);
  });

  await test('Routes: catalogue, staff grant and remove', async () => {
    routeDb = freshDb();
    store.clearPermissionCache();
    const app = express();
    app.use(express.json());
    app.use(itemRoutes);
    const server = app.listen(0);
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (path, rank, body) =>
      fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', ...(rank ? { 'x-test-rank': rank } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }).then(async (r) => ({ status: r.status, body: await r.json() }));
    try {
      assert.strictEqual((await call('/api/items')).status, 401);
      const list = await call('/api/items', 'player');
      assert.ok(list.body.items.some((i) => i.itemId === 'medkit' && i.consumable));
      const grant = { itemId: 'water', amount: 1, reason: 'event prize' };
      assert.strictEqual((await call('/api/admin/characters/202/items/grant', 'player', grant)).status, 403);
      assert.strictEqual((await call('/api/admin/characters/202/items/grant', 'none', grant)).body.error, 'account_required');
      assert.strictEqual((await call('/api/admin/characters/x/items/grant', 'supervisor', grant)).body.error, 'invalid_target');
      const ok = await call('/api/admin/characters/202/items/grant', 'supervisor', grant);
      assert.strictEqual(ok.status, 200);
      assert.strictEqual(ok.body.items.length, 24);
      const removed = await call('/api/admin/characters/202/items/remove', 'supervisor', grant);
      assert.strictEqual(removed.status, 200);
      assert.strictEqual(removed.body.items.filter(Boolean).length, 0);
    } finally {
      server.close();
    }
  });

  console.log(`\n${passed} item tests passed.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
