// ============================================================
// Night Town API - Vehicle Purchase Unit Tests
// Verifies catalogue pricing, ownership and balance checks with a mock DB
// ============================================================

const assert = require('node:assert');
const { findCatalogueVehicle, purchaseVehicle } = require('../src/services/vehiclePurchase');

function createMockDb({ characters = [], failVehicleInsert = false, failRefund = false } = {}) {
  const store = { characters: characters.map((c) => ({ ...c })), vehicles: [] };
  const matches = (doc, filter) =>
    Object.entries(filter).every(([key, cond]) =>
      cond && typeof cond === 'object' && '$gte' in cond ? doc[key] >= cond.$gte : doc[key] === cond
    );
  const applyInc = (doc, inc) => {
    for (const [key, amount] of Object.entries(inc)) doc[key] += amount;
  };

  const collections = {
    characters: {
      findOne: async (filter) => store.characters.find((d) => matches(d, filter)) || null,
      findOneAndUpdate: async (filter, update) => {
        const doc = store.characters.find((d) => matches(d, filter));
        if (!doc) return null;
        applyInc(doc, update.$inc);
        Object.assign(doc, update.$set);
        return { ...doc };
      },
      updateOne: async (filter, update) => {
        if (failRefund) throw new Error('refund failed');
        const doc = store.characters.find((d) => matches(d, filter));
        if (doc) applyInc(doc, update.$inc);
      },
    },
    vehicles: {
      findOne: async (filter) => store.vehicles.find((d) => matches(d, filter)) || null,
      insertOne: async (doc) => {
        if (failVehicleInsert) throw new Error('write failed');
        store.vehicles.push(doc);
      },
    },
  };

  return { store, collection: (name) => collections[name] };
}

const OWNER = { citizenId: '101', robloxId: 'r1', cash: 1000, bank: 20000 };

async function runTests() {
  console.log('--- Running Vehicle Purchase Unit Tests ---');

  // Test 1: Catalogue lookup ignores unknown models and prototype keys
  {
    assert.strictEqual(findCatalogueVehicle('chevlon-captain-ltz-1994').price, 3000);
    assert.strictEqual(findCatalogueVehicle('constructor'), null);
    assert.strictEqual(findCatalogueVehicle(42), null);
    console.log('✓ Catalogue lookup passed');
  }

  // Test 2: Successful bank purchase deducts the catalogue price, not a client value
  {
    const db = createMockDb({ characters: [OWNER] });
    const result = await purchaseVehicle(db, { citizenId: '101', robloxId: 'r1', model: 'chevlon-captain-ltz-1994', paymentType: 'bank', price: 1 });
    assert.strictEqual(result.status, 200);
    assert.strictEqual(result.body.bank, 17000);
    assert.strictEqual(result.body.cash, 1000);
    assert.strictEqual(result.body.vehicle.price, 3000);
    assert.match(result.body.vehicle.plate, /^\d{2}[A-Z]{3}\d{3}$/);
    assert.strictEqual(db.store.vehicles.length, 1);
    assert.strictEqual(db.store.vehicles[0].ownerCitizenId, '101');
    console.log('✓ Bank purchase passed');
  }

  // Test 3: Insufficient funds leaves balance and garage untouched
  {
    const db = createMockDb({ characters: [OWNER] });
    const result = await purchaseVehicle(db, { citizenId: '101', robloxId: 'r1', model: 'chevlon-captain-ltz-1994', paymentType: 'cash' });
    assert.strictEqual(result.status, 400);
    assert.strictEqual(result.body.error, 'insufficient_funds');
    assert.strictEqual(db.store.characters[0].cash, 1000);
    assert.strictEqual(db.store.vehicles.length, 0);
    console.log('✓ Insufficient funds passed');
  }

  // Test 4: Another account's character, unknown model and bad payment type are rejected
  {
    const db = createMockDb({ characters: [OWNER] });
    const foreign = await purchaseVehicle(db, { citizenId: '101', robloxId: 'r2', model: 'chevlon-captain-ltz-1994', paymentType: 'bank' });
    assert.strictEqual(foreign.status, 403);
    const unknown = await purchaseVehicle(db, { citizenId: '101', robloxId: 'r1', model: 'tank', paymentType: 'bank' });
    assert.strictEqual(unknown.body.error, 'unknown_vehicle');
    const payment = await purchaseVehicle(db, { citizenId: '101', robloxId: 'r1', model: 'chevlon-captain-ltz-1994', paymentType: 'crypto' });
    assert.strictEqual(payment.body.error, 'invalid_payment_type');
    assert.strictEqual(db.store.characters[0].bank, 20000);
    console.log('✓ Rejections passed');
  }

  // Test 5: Failed vehicle save refunds the deduction
  {
    const db = createMockDb({ characters: [OWNER], failVehicleInsert: true });
    await assert.rejects(
      purchaseVehicle(db, { citizenId: '101', robloxId: 'r1', model: 'chevlon-captain-ltz-1994', paymentType: 'bank' })
    );
    assert.strictEqual(db.store.characters[0].bank, 20000);
    console.log('✓ Refund on failed save passed');
  }

  // Test 6: A failed refund keeps the original save error and does not crash
  {
    const db = createMockDb({ characters: [OWNER], failVehicleInsert: true, failRefund: true });
    await assert.rejects(
      purchaseVehicle(db, { citizenId: '101', robloxId: 'r1', model: 'chevlon-captain-ltz-1994', paymentType: 'bank' }),
      /write failed/
    );
    console.log('✓ Failed refund keeps original error passed');
  }

  // Test 7: A free car is given once per character, even to two quick requests
  {
    const db = createMockDb({ characters: [OWNER] });
    const claim = () => purchaseVehicle(db, { citizenId: '101', robloxId: 'r1', model: 'chevlon-captain-1992', paymentType: 'cash' });
    const [first, second] = await Promise.all([claim(), claim()]);
    assert.deepStrictEqual([first.status, second.body.error], [200, 'already_owned']);
    assert.strictEqual((await claim()).body.error, 'already_owned');
    assert.deepStrictEqual([db.store.vehicles.length, db.store.characters[0].cash], [1, 1000]);
    console.log('✓ One of each free car passed');
  }

  console.log('\nAll 7 vehicle purchase unit tests passed successfully!\n');
}

runTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
