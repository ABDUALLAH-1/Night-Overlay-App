// ============================================================
// Night Town API - Forged inventory saves and item actions (QA)
// docs/ROLES-PERMISSIONS.md section 7 and step 6: a modified client tries to
// create, copy, relabel or re-badge items through the inventory save, or to
// use, grant and remove items it should not.
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');
const { saveInventory } = require('../src/services/characterData');
const items = require('../src/services/items');
const engine = require('../src/services/permissions/engine');
const store = require('../src/services/permissions/store');

const slots = (...list) => [...list, ...Array(24 - list.length).fill(null)];
const water = (count, id = 'w') => ({ id, name: 'water', label: 'Water', count, icon: '💧', weight: 0.5 });
const phone = { id: 'p', name: 'phone', label: 'Phone', count: 1, icon: '📱', weight: 0.3, metadata: { imei: '35', phoneNumber: '555' } };
const badge = { id: 'b', name: 'police_badge', label: 'Badge', count: 1, icon: '🛡️', weight: 0.2, metadata: { badgeNumber: '7', department: 'LSPD' } };

function freshDb() {
  items.clearCatalogueCache();
  return createMemoryDb({
    characters: [
      { citizenId: '101', robloxId: 'r1', metadata: { health: 50, hunger: 50, thirst: 50 } },
      { citizenId: '202', robloxId: 'r2', metadata: {} },
    ],
    inventories: [
      { citizenId: '101', items: slots(water(3), phone, badge), updatedAt: new Date(1) },
      { citizenId: '202', items: slots(water(1)), updatedAt: new Date(2) },
    ],
  });
}
const inv = (db, id) => db.docs('inventories').find((d) => d.citizenId === id).items;
const save = (db, list, citizenId = '101', robloxId = 'r1') => saveInventory(db, { citizenId, robloxId, items: list });

const config = store.defaultConfig();
const as = (account, character = null) => {
  const perms = engine.effectivePermissions(config, { account, character });
  return async (key) => engine.hasPermission(perms, key);
};

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

(async () => {
  console.log('--- Running Inventory Forgery Tests ---');

  await test('A save that creates, copies or changes items is refused and nothing is written', async () => {
    const forgeries = {
      'adds a police badge': slots(water(3), phone, badge, { ...badge, id: 'b2' }),
      'adds an item the catalogue does not know': slots(water(3), phone, badge, { id: 'g', name: 'golden_gun', label: 'Gun', count: 1, icon: '', weight: 1 }),
      'raises a stack': slots(water(9), phone, badge),
      'duplicates the phone': slots(water(3), phone, { ...phone, id: 'p2' }, badge),
      'changes the phone number': slots(water(3), { ...phone, metadata: { ...phone.metadata, phoneNumber: '999' } }, badge),
      'changes the badge department': slots(water(3), phone, { ...badge, metadata: { ...badge.metadata, department: 'FBI' } }),
      'turns water into a medkit': slots({ ...water(3), name: 'medkit' }, phone, badge),
      'drops an item': slots(water(3), phone),
      'splits water and adds one': slots(water(2), water(2, 'w2'), phone, badge),
    };
    for (const [name, list] of Object.entries(forgeries)) {
      const db = freshDb();
      const before = JSON.stringify(inv(db, '101'));
      const res = await save(db, list);
      assert.strictEqual(res.status, 403, `${name}: ${res.status} ${JSON.stringify(res.body)}`);
      assert.strictEqual(res.body.error, 'inventory_items_changed', name);
      assert.strictEqual(JSON.stringify(inv(db, '101')), before, `${name}: written`);
    }
  });

  await test('Moving, swapping, splitting and merging still work; labels and icons stay the stored ones', async () => {
    const db = freshDb();
    const moved = slots(null, badge, water(1), phone, water(2, 'w2'));
    moved[5] = null;
    assert.strictEqual((await save(db, moved)).status, 200);
    const relabelled = slots(null, { ...badge, label: 'FBI Director', icon: '👑', weight: 0 }, water(1), phone, water(2, 'w2'));
    assert.strictEqual((await save(db, relabelled)).status, 200, 'display fields are not part of the item');
    const stored = inv(db, '101')[1];
    assert.strictEqual(stored.label, 'Badge', 'the stored label is kept');
    assert.strictEqual(stored.icon, '🛡️');
    const merged = slots(water(3), phone, badge);
    assert.strictEqual((await save(db, merged)).status, 200);
  });

  await test('Another player\'s inventory cannot be saved or used', async () => {
    const db = freshDb();
    assert.strictEqual((await save(db, slots(water(1)), '202', 'r1')).status, 403);
    const use = await items.useItem(db, { citizenId: '202', robloxId: 'r1', slot: 0, itemId: 'water' });
    assert.strictEqual(use.status, 403);
    assert.strictEqual(inv(db, '202')[0].count, 1);
  });

  await test('Use takes exactly one and cannot be pointed at another item', async () => {
    const db = freshDb();
    for (const forged of [
      { slot: 0, itemId: 'medkit' },
      { slot: 1, itemId: 'water' },
      { slot: '0', itemId: 'water' },
      { slot: -1, itemId: 'water' },
      { slot: 24, itemId: 'water' },
      { slot: 0, itemId: { $ne: null } },
      { slot: 2, itemId: 'police_badge' },
      { slot: 1, itemId: 'phone' },
    ]) {
      const res = await items.useItem(db, { citizenId: '101', robloxId: 'r1', ...forged });
      assert.notStrictEqual(res.status, 200, JSON.stringify(forged));
    }
    assert.strictEqual(inv(db, '101')[0].count, 3, 'nothing was used up');
    const ok = await items.useItem(db, { citizenId: '101', robloxId: 'r1', slot: 0, itemId: 'water' });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(inv(db, '101')[0].count, 2);
    assert.strictEqual(ok.body.metadata.thirst, 75);
  });

  await test('Grants need the right key; forged amounts and ids are refused', async () => {
    const db = freshDb();
    const grant = (allowed, body) => items.grantItem(db, { citizenId: '202', body, actor: { accountId: 'a' }, allowed });
    const player = as({ staffRank: 'player' });
    const swat = as({}, { job: { name: 'police', grade: 1, units: ['swat'] } });
    const gang = as({}, { gang: { name: 'grove_street', grade: 2 } });
    for (const allowed of [player, swat, gang]) {
      for (const itemId of ['police_badge', 'water', 'medkit', 'beretta_m9', 'phone']) {
        assert.strictEqual((await grant(allowed, { itemId, amount: 1, reason: 'please' })).status, 403, itemId);
      }
    }
    const supervisor = as({ staffRank: 'supervisor' });
    for (const body of [
      { itemId: 'water', amount: 0, reason: 'x y z' },
      { itemId: 'water', amount: -5, reason: 'x y z' },
      { itemId: 'water', amount: 101, reason: 'x y z' },
      { itemId: 'water', amount: 1.5, reason: 'x y z' },
      { itemId: 'water', amount: '5', reason: 'x y z' },
      { itemId: 'golden_gun', amount: 1, reason: 'x y z' },
      { itemId: { $ne: null }, amount: 1, reason: 'x y z' },
      { itemId: 'water', amount: 1 },
      { itemId: 'water', amount: 1, reason: '  ' },
    ]) {
      assert.strictEqual((await grant(supervisor, body)).status, 400, JSON.stringify(body));
    }
    assert.deepStrictEqual(inv(db, '202').filter(Boolean).map((s) => s.count), [1], 'nothing was granted');
    assert.strictEqual(db.docs('admin_audit').length, 0, 'refusals write no grant');
  });

  await test('Removing needs the right key and never goes below zero', async () => {
    const db = freshDb();
    const remove = (allowed, body) => items.removeItem(db, { citizenId: '101', body, actor: { accountId: 'a' }, allowed });
    assert.strictEqual((await remove(as({ staffRank: 'head_moderator' }), { itemId: 'police_badge', amount: 1, reason: 'abuse' })).status, 403);
    assert.strictEqual((await remove(as({ staffRank: 'supervisor' }), { itemId: 'water', amount: 4, reason: 'abuse' })).status, 409);
    assert.strictEqual(inv(db, '101')[0].count, 3);
    assert.strictEqual((await remove(as({ staffRank: 'supervisor' }), { itemId: 'police_badge', amount: 1, reason: 'left the force' })).status, 200);
  });

  console.log(`\n${passed} inventory forgery tests passed.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
