// ============================================================
// Night Town API - Map regions & interactive points tests
// ============================================================

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');
const { listItems, saveItem, deleteItem } = require('../src/services/mapStore');

const zone = { id: 'z1', type: 'safe', name: 'Spawn', label: 'Spawn', minX: 0, maxX: 10, minZ: 0, maxZ: 10 };
const point = { id: 'p1', type: 'atm', category: 'atms', name: 'ATM', label: 'ATM', x: 1, z: 2, radius: 5 };

async function runTests() {
  console.log('--- Running Map Store Tests ---');
  const db = createMemoryDb();

  assert.strictEqual((await saveItem(db, 'regions', { ...zone, extra: 1, polygon: [{ x: 1, z: 1 }] }, 'r1')).status, 200);
  assert.strictEqual((await saveItem(db, 'regions', { ...zone, label: 'Spawn Zone' }, 'r1')).status, 200);
  assert.strictEqual((await saveItem(db, 'interactives', point, 'r1')).status, 200);
  const regions = await listItems(db, 'regions');
  assert.strictEqual(regions.length, 1, 'saving an existing id updates it');
  assert.strictEqual(regions[0].label, 'Spawn Zone');
  assert.strictEqual(regions[0].extra, undefined);
  assert.strictEqual(regions[0].updatedBy, undefined, 'editor accounts are not public');
  assert.deepStrictEqual((await listItems(db, 'interactives')).map((p) => p.id), ['p1']);
  console.log('✓ Regions and points are saved and listed');

  const bad = [
    ['regions', { ...zone, type: 'lava' }],
    ['regions', { ...zone, minX: 20 }],
    ['regions', { ...zone, minX: 'x' }],
    ['regions', { ...zone, id: '' }],
    ['regions', { ...zone, polygon: [{ x: 'a', z: 1 }] }],
    ['interactives', { ...point, radius: 0 }],
    ['interactives', { ...point, category: 'bank' }],
    ['interactives', [point]],
  ];
  for (const [kind, item] of bad) {
    assert.strictEqual((await saveItem(db, kind, item, 'r1')).status, 400, JSON.stringify(item));
  }
  console.log('✓ Invalid map items are refused');

  assert.strictEqual((await deleteItem(db, 'regions', 'z1')).status, 200);
  assert.strictEqual((await deleteItem(db, 'regions', 'z1')).status, 404);
  assert.strictEqual((await deleteItem(db, 'regions', { $ne: 1 })).status, 400);
  console.log('✓ Deleting map items');
  console.log('--- All map store tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Map store tests failed:', err);
  process.exit(1);
});
