// ============================================================
// Night Town API - MDT officer roster tests
// The roster screen's actions follow the "My team" boss rules
// ============================================================

const assert = require('node:assert');
const { handleMdtAction } = require('../src/services/mdtStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const officer = (citizenId, robloxId, grade, job = 'police') => ({
  citizenId,
  robloxId,
  name: `Officer ${citizenId}`,
  job: { name: job, grade },
});

const account = (robloxId) => ({ accountId: `acc_${robloxId}`, discordId: '1000000', roblox: { id: robloxId } });

function createDb() {
  return createMemoryDb({
    characters: [
      officer('1', 'captain', 8),
      officer('2', 'rookie', 1),
      officer('3', 'other', 9),
      { citizenId: '4', robloxId: 'civ', name: 'John Doe', job: { name: 'unemployed' } },
    ],
  });
}

const act = (db, who, event, data = {}) => handleMdtAction(db, who, event, data, { account: account(who) });
const jobOfCitizen = (db, citizenId) => db.docs('characters').find((c) => c.citizenId === citizenId).job;

async function runTests() {
  console.log('--- Running MDT Roster Tests ---');
  const db = createDb();

  const list = await act(db, 'rookie', 'getRoster');
  assert.deepStrictEqual(list.body.roster.map((o) => o.citizenid).sort(), ['1', '2', '3']);
  assert.strictEqual(list.body.roster.find((o) => o.citizenid === '2').status, 'Off Duty');
  assert.strictEqual((await act(db, 'rookie', 'searchOfficers', { query: 'john' })).body.length, 0);
  assert.ok((await act(db, 'rookie', 'getJobGrades', { job: 'police' })).body.length > 1);
  console.log('✓ Roster, search and grades list police only');

  assert.ok((await act(db, 'captain', 'checkAuth')).body.permissions.includes('roster_manage_officers'));
  assert.ok(!(await act(db, 'rookie', 'checkAuth')).body.permissions.includes('roster_manage_officers'));

  const refused = [
    ['rookie', 'promoteOfficer', { citizenid: '1', grade: 0 }],
    ['rookie', 'promoteOfficer', { citizenid: '2', grade: 5 }],
    ['rookie', 'fireOfficer', { citizenid: '3' }],
    ['rookie', 'updateOfficerCallsign', { citizenid: '1', callsign: 'X-1' }],
    ['captain', 'promoteOfficer', { citizenid: '2', grade: 8 }],
    ['captain', 'promoteOfficer', { citizenid: '2', job: 'sheriff', grade: 2 }],
    ['captain', 'promoteOfficer', { citizenid: '4', grade: 1 }],
    ['captain', 'fireOfficer', { citizenid: '3' }],
    ['captain', 'fireOfficer', { citizenid: '1' }],
  ];
  for (const [who, event, data] of refused) {
    const result = await act(db, who, event, data);
    assert.strictEqual(result.body.success, false, `${who} ${event} ${JSON.stringify(data)}`);
  }
  assert.strictEqual(jobOfCitizen(db, '2').grade, 1);
  assert.strictEqual((await handleMdtAction(db, 'captain', 'fireOfficer', { citizenid: '2' })).body.error, 'account_required');
  console.log('✓ Rank rules, departments and sign-in are enforced');

  assert.strictEqual((await act(db, 'captain', 'promoteOfficer', { citizenid: '2', job: 'police', grade: 4 })).status, 200);
  assert.strictEqual(jobOfCitizen(db, '2').grade, 4);
  assert.strictEqual((await act(db, 'captain', 'updateOfficerCallsign', { citizenid: '2', callsign: 'a-12' })).status, 200);
  assert.strictEqual(db.docs('police_officers')[0].callsign, 'A-12');
  db.docs('police_officers')[0].duty = true;
  assert.strictEqual((await act(db, 'captain', 'fireOfficer', { citizenid: '2', deleteData: true })).status, 200);
  assert.strictEqual(jobOfCitizen(db, '2').name, 'unemployed');
  assert.strictEqual(db.docs('police_officers')[0].duty, false);
  assert.ok(db.docs('characters').some((c) => c.citizenId === '2'), 'nothing is deleted');
  console.log('✓ Promote, callsign and fire');
  console.log('--- All MDT roster tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ MDT roster tests failed:', err);
  process.exit(1);
});
