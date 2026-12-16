// ============================================================
// Night Town API - Inventory, item give, PIN and vehicle state tests
// ============================================================

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');
const { saveInventory, giveItem, updatePin, setVehicleState, cleanInventory } = require('../src/services/characterData');

const slots = (...items) => [...items, ...Array(24 - items.length).fill(null)];
const water = (count) => ({ id: 'w', name: 'water', label: 'Water', count, icon: '💧', weight: 0.5 });
const phone = { id: 'p', name: 'phone', label: 'Phone', count: 1, icon: '📱', weight: 0.3, metadata: { imei: '35' } };
const card = { id: 'c', name: 'bank_card', label: 'Card', count: 1, icon: '💳', weight: 0.05, metadata: { cardPin: '1234' } };

function freshDb() {
  return createMemoryDb({
    characters: [
      { citizenId: '101', robloxId: 'r1', pin: '1234', bankPin: '1234' },
      { citizenId: '202', robloxId: 'r2' },
    ],
    inventories: [
      { citizenId: '101', items: slots(water(3), phone, card), updatedAt: new Date(1) },
      { citizenId: '202', items: slots(water(1)), updatedAt: new Date(2) },
    ],
    vehicles: [{ plate: '12ABC345', ownerCitizenId: '101', state: 'stored' }],
  });
}

const inventoryOf = (db, citizenId) => db.docs('inventories').find((d) => d.citizenId === citizenId).items;

async function runTests() {
  console.log('--- Running Character Data Tests ---');

  // Inventory: valid save, unknown fields dropped
  {
    const db = freshDb();
    const res = await saveInventory(db, {
      citizenId: '101',
      robloxId: 'r1',
      items: slots({ ...water(2), extra: 'x', $where: 'y' }),
    });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(Object.keys(inventoryOf(db, '101')[0]).sort(), ['count', 'icon', 'id', 'label', 'name', 'weight']);
    console.log('✓ Inventory saves cleaned items');
  }

  // Inventory: invalid shapes and wrong owner
  {
    const db = freshDb();
    const bad = [
      [Array(23).fill(null), 'invalid_inventory'],
      ['nope', 'invalid_inventory'],
      [slots({ ...water(0) }), 'invalid_item'],
      [slots({ ...water(1.5) }), 'invalid_item'],
      [slots({ ...water(5000) }), 'invalid_item'],
      [slots({ ...water(1), name: 'Bad Name!' }), 'invalid_item'],
      [slots({ ...water(1), weight: -1 }), 'invalid_item'],
      [slots({ ...water(1), metadata: { $set: 1 } }), 'invalid_item'],
      [slots({ ...water(1), metadata: { 'a.b': 1 } }), 'invalid_item'],
      [slots({ ...water(1), metadata: { big: 'x'.repeat(5000) } }), 'invalid_item'],
      [slots('string'), 'invalid_item'],
    ];
    for (const [items, error] of bad) {
      const res = await saveInventory(db, { citizenId: '101', robloxId: 'r1', items });
      assert.strictEqual(res.body.error, error, JSON.stringify(items).slice(0, 80));
    }
    assert.strictEqual((await saveInventory(db, { citizenId: '101', robloxId: 'r2', items: slots() })).status, 403);
    assert.strictEqual(inventoryOf(db, '101')[0].count, 3, 'nothing was written');
    // Metadata values may contain dots and dollar signs; only keys may not.
    assert.ok(cleanInventory(slots({ ...water(1), metadata: { note: '$250 at v1.2' } })).items);
    console.log('✓ Invalid inventories are refused');
  }

  // Give: moves the stored item, stacks, and refuses bad requests
  {
    const db = freshDb();
    const res = await giveItem(db, { citizenId: '101', robloxId: 'r1', slot: 0, amount: 2, targetCitizenId: '202' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(inventoryOf(db, '101')[0].count, 1);
    assert.strictEqual(inventoryOf(db, '202')[0].count, 3, 'stacked onto the existing water');

    const unique = await giveItem(db, { citizenId: '101', robloxId: 'r1', slot: 1, targetCitizenId: '202' });
    assert.strictEqual(unique.status, 200);
    assert.strictEqual(inventoryOf(db, '101')[1], null);
    assert.strictEqual(inventoryOf(db, '202')[1].name, 'phone');

    const cases = [
      [{ robloxId: 'r2' }, 403],
      [{ targetCitizenId: '101' }, 400],
      [{ targetCitizenId: 'x' }, 400],
      [{ targetCitizenId: '999' }, 404],
      [{ slot: 24 }, 400],
      [{ slot: 1 }, 400],
    ];
    for (const [override, status] of cases) {
      const r = await giveItem(db, { citizenId: '101', robloxId: 'r1', slot: 0, amount: 1, targetCitizenId: '202', ...override });
      assert.strictEqual(r.status, status, JSON.stringify(override));
    }
    console.log('✓ Items are given from the stored inventory');
  }

  // Give: a full target gets nothing and the sender keeps the item
  {
    const full = Array(24).fill(null).map((_, i) => ({ ...water(1), id: `x${i}`, name: `junk_${i}` }));
    const db = createMemoryDb({
      characters: [{ citizenId: '101', robloxId: 'r1' }, { citizenId: '202', robloxId: 'r2' }],
      inventories: [
        { citizenId: '101', items: slots(phone), updatedAt: new Date(1) },
        { citizenId: '202', items: full, updatedAt: new Date(2) },
      ],
    });
    const res = await giveItem(db, { citizenId: '101', robloxId: 'r1', slot: 0, targetCitizenId: '202' });
    assert.strictEqual(res.body.error, 'target_full');
    assert.strictEqual(inventoryOf(db, '101').filter(Boolean).length, 1);
    console.log('✓ A full inventory hands the item back');
  }

  // Give: two racing gives of a single item move it once
  {
    const db = freshDb();
    const give = () => giveItem(db, { citizenId: '101', robloxId: 'r1', slot: 1, targetCitizenId: '202' });
    const results = await Promise.all([give(), give()]);
    assert.strictEqual(results.filter((r) => r.status === 200).length, 1);
    assert.strictEqual(inventoryOf(db, '202').filter((s) => s && s.name === 'phone').length, 1);
    console.log('✓ Racing gives move an item once');
  }

  // PIN: 4 digits, owner only, card updated
  {
    const db = freshDb();
    assert.strictEqual((await updatePin(db, { citizenId: '101', robloxId: 'r1', pin: '12345' })).status, 400);
    assert.strictEqual((await updatePin(db, { citizenId: '101', robloxId: 'r1', pin: 1234 })).status, 400);
    assert.strictEqual((await updatePin(db, { citizenId: '101', robloxId: 'r2', pin: '4321' })).status, 403);
    assert.strictEqual((await updatePin(db, { citizenId: '101', robloxId: 'r1', pin: '4321' })).status, 200);
    const char = db.docs('characters')[0];
    assert.deepStrictEqual([char.pin, char.bankPin], ['4321', '4321']);
    assert.strictEqual(inventoryOf(db, '101')[2].metadata.cardPin, '4321');
    console.log('✓ PIN changes are saved');
  }

  // Vehicle state: owner only, enum checked
  {
    const db = freshDb();
    assert.strictEqual((await setVehicleState(db, { robloxId: 'r1', plate: '12abc345', state: 'out', garage: 'Pier' })).status, 200);
    assert.deepStrictEqual([db.docs('vehicles')[0].state, db.docs('vehicles')[0].garage], ['out', 'Pier']);
    assert.strictEqual((await setVehicleState(db, { robloxId: 'r2', plate: '12ABC345', state: 'stored' })).status, 403);
    assert.strictEqual((await setVehicleState(db, { robloxId: 'r1', plate: '12ABC345', state: 'flying' })).status, 400);
    assert.strictEqual((await setVehicleState(db, { robloxId: 'r1', plate: 'NOPE1', state: 'out' })).status, 404);
    assert.strictEqual((await setVehicleState(db, { robloxId: 'r1', plate: { $ne: 1 }, state: 'out' })).status, 400);
    console.log('✓ Vehicle state is owner-only');
  }

  console.log('--- All character data tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Character data tests failed:', err);
  process.exit(1);
});
