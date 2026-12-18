// ============================================================
// Night Town API - Inventory, item give, PIN and vehicle state tests
// ============================================================

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');
const {
  saveInventory,
  giveItem,
  getPinState,
  setPin,
  verifyAtmPin,
  PIN_MAX_FAILURES,
  PIN_LOCK_MS,
  setVehicleState,
  cleanInventory,
} = require('../src/services/characterData');
const { hashPin, verifyPin, isPinHash } = require('../src/services/pinHash');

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

  // Inventory: a rearrange saves, unknown fields dropped, labels kept from the server
  {
    const db = freshDb();
    const res = await saveInventory(db, {
      citizenId: '101',
      robloxId: 'r1',
      items: slots(phone, { ...card, metadata: {} }, { ...water(2), id: 'w1', label: 'Gold Bar', extra: 'x', $where: 'y' }, { ...water(1), id: 'w2' }),
    });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    const saved = inventoryOf(db, '101');
    assert.deepStrictEqual(Object.keys(saved[2]).sort(), ['count', 'icon', 'id', 'label', 'name', 'weight']);
    assert.strictEqual(saved[2].label, 'Water', 'the stored label, not the client one');
    assert.deepStrictEqual(saved.map((s) => s && s.count).slice(0, 4), [1, 1, 2, 1], 'a stack can be split');
    assert.deepStrictEqual(saved[1].metadata, {}, 'the card PIN never comes back');
    console.log('✓ Inventory saves a rearrange of the stored items');
  }

  // Inventory: adding, removing or changing an item is refused (UI finding A1)
  {
    const db = freshDb();
    const badge = { id: 'b', name: 'police_badge', label: 'Badge', count: 1, icon: '', weight: 0 };
    const forged = [
      slots(water(3), phone, { ...card, metadata: {} }, badge),
      slots(water(4), phone, { ...card, metadata: {} }),
      slots(water(2), phone, { ...card, metadata: {} }),
      slots(water(3), { ...phone, metadata: { imei: '99' } }, { ...card, metadata: {} }),
      slots(water(3), phone),
      slots(),
    ];
    for (const items of forged) {
      const res = await saveInventory(db, { citizenId: '101', robloxId: 'r1', items });
      assert.strictEqual(res.status, 403, JSON.stringify(items.filter(Boolean)));
      assert.strictEqual(res.body.error, 'inventory_items_changed');
      assert.strictEqual(res.body.items[0].count, 3, 'the refusal carries the stored items');
    }
    assert.strictEqual(inventoryOf(db, '101')[0].count, 3, 'nothing was written');
    console.log('✓ Client-made item changes are refused');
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

  // Save with a revision: refused once the server changed the inventory
  {
    const db = freshDb();
    const stale = new Date(1).toISOString();
    const ok = await saveInventory(db, { citizenId: '101', robloxId: 'r1', items: slots(phone, water(3), { ...card, metadata: {} }), revision: stale });
    assert.strictEqual(ok.status, 200);
    const given = await giveItem(db, { citizenId: '202', robloxId: 'r2', slot: 0, targetCitizenId: '101' });
    assert.strictEqual(given.status, 200);
    const late = await saveInventory(db, { citizenId: '101', robloxId: 'r1', items: slots(water(3), phone, { ...card, metadata: {} }), revision: ok.body.revision });
    assert.strictEqual(late.status, 409, 'a client that missed the give cannot overwrite it');
    assert.strictEqual(late.body.items[1].count, 4, 'the 409 carries the stored items');
    const retried = await saveInventory(db, { citizenId: '101', robloxId: 'r1', items: late.body.items, revision: late.body.revision });
    assert.strictEqual(retried.status, 200);
    assert.strictEqual((await saveInventory(db, { citizenId: '101', robloxId: 'r1', items: slots() })).status, 403, 'old clients may only rearrange too');
    console.log('✓ Stale inventory saves are refused');
  }

  // Older inventory documents: `slots` is read; an unreadable one is never overwritten
  {
    const db = createMemoryDb({
      characters: [
        { citizenId: '101', robloxId: 'r1' },
        { citizenId: '303', robloxId: 'r3' },
        { citizenId: '404', robloxId: 'r4' },
      ],
      inventories: [
        { citizenId: '101', items: slots(water(2)), updatedAt: new Date(1) },
        { characterCitizenId: '303', slots: slots(phone) },
        { citizenId: '404', items: [phone] },
      ],
    });
    const toLegacy = await giveItem(db, { citizenId: '101', robloxId: 'r1', slot: 0, amount: 1, targetCitizenId: '303' });
    assert.strictEqual(toLegacy.status, 200);
    const legacy = db.docs('inventories').find((d) => d.characterCitizenId === '303');
    assert.deepStrictEqual(legacy.items.slice(0, 2).map((i) => i?.name), ['phone', 'water'], 'what they had is kept');
    assert.strictEqual(db.docs('inventories').length, 3, 'no second document is created');

    const toBroken = await giveItem(db, { citizenId: '101', robloxId: 'r1', slot: 0, targetCitizenId: '404' });
    assert.strictEqual(toBroken.status, 409);
    assert.strictEqual(inventoryOf(db, '101')[0].count, 1, 'the sender keeps the item');
    assert.deepStrictEqual(inventoryOf(db, '404'), [phone], 'the unreadable inventory is untouched');
    console.log('✓ Older inventory documents are kept');
  }

  // Give: an item that cannot go back to the sender is reported, not lost silently
  {
    const db = freshDb();
    db.docs('inventories')[1].items = Array(24).fill(water(1000));
    const realReplace = db.collection('inventories').updateOne;
    let calls = 0;
    // After the item leaves the sender, fill the sender's free slots too.
    db.collection('inventories').updateOne = async function (filter, update, options) {
      const result = await realReplace.call(this, filter, update, options);
      if (++calls === 1) db.docs('inventories')[0].items = Array(24).fill(water(1000));
      return result;
    };
    await assert.rejects(
      giveItem(db, { citizenId: '101', robloxId: 'r1', slot: 1, targetCitizenId: '202' }),
      /could not return .*phone/
    );
    console.log('✓ A lost hand-back is raised with the item');
  }

  // PIN hashing format
  {
    const stored = await hashPin('4321');
    assert.ok(/^scrypt\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/.test(stored), 'scrypt$<salt>$<hash>');
    assert.notStrictEqual(await hashPin('4321'), stored, 'a fresh salt every time');
    assert.strictEqual(await verifyPin('4321', stored), true);
    assert.strictEqual(await verifyPin('4320', stored), false);
    assert.strictEqual(await verifyPin('4321', '4321'), false, 'a plaintext value is never a match');
    assert.strictEqual(isPinHash(stored), true);
    assert.strictEqual(isPinHash('1234'), false);
    await assert.rejects(hashPin('12345'));
    console.log('✓ PIN hash format');
  }

  // PIN: no default, first set clears every plaintext copy, owner only
  {
    const db = freshDb();
    db.docs('characters')[0].pin = '1234';
    assert.deepStrictEqual((await getPinState(db, { citizenId: '101', robloxId: 'r1' })).body,
      { success: true, pinSet: false, locked: false, lockedUntil: null }, 'a plaintext PIN does not count as set');
    assert.strictEqual((await verifyAtmPin(db, { citizenId: '101', robloxId: 'r1', pin: '1234' })).body.error, 'pin_not_set',
      'the old plaintext or default PIN never opens the ATM');

    assert.strictEqual((await setPin(db, { citizenId: '101', robloxId: 'r1', pin: '12345' })).status, 400);
    assert.strictEqual((await setPin(db, { citizenId: '101', robloxId: 'r1', pin: 1234 })).status, 400);
    assert.strictEqual((await setPin(db, { citizenId: '101', robloxId: 'r2', pin: '4321' })).status, 403);
    const first = await setPin(db, { citizenId: '101', robloxId: 'r1', pin: '4321' });
    assert.strictEqual(first.status, 200);
    assert.ok(!JSON.stringify(first.body).includes('4321') && !('pinHash' in first.body), 'never answers with the PIN or hash');

    const char = db.docs('characters')[0];
    assert.ok(isPinHash(char.pinHash));
    assert.strictEqual(char.pin, undefined);
    assert.strictEqual(char.bankPin, undefined);
    assert.ok(!('cardPin' in inventoryOf(db, '101')[2].metadata), 'the card item loses its plaintext PIN');
    console.log('✓ First PIN is hashed and plaintext copies are cleared');
  }

  // Changing the PIN needs the current one; verify opens an ATM session
  {
    const db = freshDb();
    await setPin(db, { citizenId: '101', robloxId: 'r1', pin: '4321' });
    assert.strictEqual((await setPin(db, { citizenId: '101', robloxId: 'r1', pin: '1111' })).body.error, 'pin_incorrect');
    assert.strictEqual((await setPin(db, { citizenId: '101', robloxId: 'r1', pin: '1111', currentPin: '0000' })).body.error, 'pin_incorrect');
    assert.strictEqual((await setPin(db, { citizenId: '101', robloxId: 'r1', pin: '1111', currentPin: '4321' })).status, 200);

    const ok = await verifyAtmPin(db, { citizenId: '101', robloxId: 'r1', pin: '1111' });
    assert.strictEqual(ok.status, 200);
    assert.ok(Date.parse(ok.body.atmSessionUntil) > Date.now());
    assert.strictEqual(db.docs('characters')[0].pinFailures, 0, 'a match resets the failure count');
    assert.strictEqual((await verifyAtmPin(db, { citizenId: '101', robloxId: 'r2', pin: '1111' })).status, 403, 'owner only');
    console.log('✓ PIN change and ATM verify');
  }

  // Lockout after 5 wrong PINs, also against the right PIN
  {
    const db = freshDb();
    await setPin(db, { citizenId: '101', robloxId: 'r1', pin: '4321' });
    for (let i = 1; i <= 4; i++) {
      const wrong = await verifyAtmPin(db, { citizenId: '101', robloxId: 'r1', pin: '0000' });
      assert.strictEqual(wrong.status, 403);
      assert.strictEqual(wrong.body.attemptsLeft, PIN_MAX_FAILURES - i);
    }
    const locked = await verifyAtmPin(db, { citizenId: '101', robloxId: 'r1', pin: 'abcd' });
    assert.strictEqual(locked.status, 423);
    assert.strictEqual(locked.body.error, 'pin_locked');
    assert.ok(locked.body.retryAfterSeconds > 0 && locked.body.retryAfterSeconds <= PIN_LOCK_MS / 1000);
    assert.strictEqual((await verifyAtmPin(db, { citizenId: '101', robloxId: 'r1', pin: '4321' })).status, 423, 'locked even with the right PIN');
    assert.strictEqual((await setPin(db, { citizenId: '101', robloxId: 'r1', pin: '1111', currentPin: '4321' })).status, 423, 'no change while locked');
    assert.strictEqual((await getPinState(db, { citizenId: '101', robloxId: 'r1' })).body.locked, true);

    db.docs('characters')[0].pinLockedUntil = new Date(Date.now() - 1000);
    assert.strictEqual((await verifyAtmPin(db, { citizenId: '101', robloxId: 'r1', pin: '4321' })).status, 200, 'the lock expires');
    console.log('✓ PIN lockout');
  }

  // Inventory saves cannot put a plaintext PIN back on the card
  {
    const { items } = cleanInventory(slots({ ...card, metadata: { ...card.metadata, cardPin: '9999' } }));
    assert.ok(!('cardPin' in items[0].metadata));
    console.log('✓ cardPin is dropped from saved inventories');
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
