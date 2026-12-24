// ============================================================
// Night Town API - Spawned cars and weather (a stand-in ER:LC)
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const { weather, spawnedVehicles, setSource } = require('../src/services/erlcWorld');

let logs = [];
let live = { players: [], vehicles: [] };
const source = { fetchCommandLogs: async () => logs, fetchLiveServerData: async () => live };
const command = (Command, Timestamp) => ({ Player: 'staff:1', Command, Timestamp });

async function runTests() {
  console.log('--- Running ER:LC World Tests ---');
  setSource(source);
  assert.deepStrictEqual((await weather(1e6)).body, { success: true, weather: null, time: null });
  logs = [command(':weather rain', 20), command(':weather Fog', 30), command(':time 14', 10), command(':h weather snow', 40)];
  assert.deepStrictEqual((await weather(2e6)).body, { success: true, weather: 'fog', time: '14' });
  logs = [];
  assert.strictEqual((await weather(3e6)).body.weather, 'fog', 'kept after it leaves the logs');
  console.log('✓ Weather and time come from the last command');

  assert.strictEqual((await spawnedVehicles('Ali')).body.error, 'erlc_unavailable');
  live = {
    players: [{ Player: 'Ali:1' }],
    vehicles: [{ Owner: 'ali', Name: 'Sedan', Plate: 'AB1', ColorName: 'Black' }, { Owner: 'Sam', Name: 'Van', Plate: 'CD2' }],
  };
  assert.deepStrictEqual((await spawnedVehicles('Ali')).body.vehicles, [{ name: 'Sedan', plate: 'AB1', color: 'Black' }]);
  assert.deepStrictEqual((await spawnedVehicles('')).body.vehicles, []);
  console.log("✓ Only the account's own spawned cars are listed");
  setSource();
  console.log('--- All ER:LC world tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ ER:LC world tests failed:', err);
  process.exit(1);
});
