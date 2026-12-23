// ============================================================
// Night Town API - MDT Store Unit Tests
// Police check, citizen/vehicle search, reports, BOLOs, warrants,
// citations and jail records against the in-memory database
// ============================================================

const assert = require('node:assert');
const { handleMdtAction } = require('../src/services/mdtStore');
const { createMemoryDb } = require('./helpers/memoryDb');

const OFFICER = {
  citizenId: '100',
  robloxId: 'cop',
  name: 'Jane Law',
  firstName: 'Jane',
  lastName: 'Law',
  job: { name: 'police', label: 'Liberty County Police Department' },
};
const CIVILIAN = {
  citizenId: '200',
  robloxId: 'civ',
  name: 'John Doe',
  firstName: 'John',
  lastName: 'Doe',
  dateOfBirth: '1990-01-01',
  gender: 'male',
  phoneNumber: '555-0200',
  job: { name: 'unemployed', label: 'Civilian' },
  pin: '1234',
  bankPin: '1234',
  pinHash: 'scrypt$c2FsdA==$aGFzaA==',
  iban: 'OK000200',
  cash: 500,
  bank: 5000,
  crypto: 3,
  inventory: [{ name: 'phone' }],
};
const SECRET_FIELDS = ['pin', 'bankPin', 'pinHash', 'iban', 'robloxId', 'cash', 'bank', 'crypto', 'inventory'];

async function createDb() {
  const db = createMemoryDb({
    characters: [OFFICER, CIVILIAN],
    vehicles: [{ plate: 'ABC123', model: 'sultan', label: 'Sultan', category: 'sports', state: 'stored', ownerCitizenId: '200' }],
  });
  await db.collection('mdt_reports').createIndex({ reportId: 1 }, { unique: true });
  await db.collection('mdt_bolos').createIndex({ boloId: 1 }, { unique: true });
  await db.collection('mdt_warrants').createIndex({ warrantId: 1 }, { unique: true });
  return db;
}

const act = (db, event, data, robloxId = 'cop') => handleMdtAction(db, robloxId, event, data);

const REPORT = {
  title: 'Speeding on Main St',
  type: 'Traffic Report',
  content: '<p>Clocked at 120.</p>',
  tags: ['traffic'],
  involved: {
    officers: [{ citizenid: '100', fullName: 'Jane Law', badgeId: '12', type: 'Primary' }],
    suspects: [{ citizenid: '200', fullName: 'John Doe', notes: 'Cooperative' }],
    victims: [],
  },
  charges: [{ id: 'CHG-1', citizenid: '200', suspectName: 'John Doe', charge: 'Speeding', count: 1, time: 0, fine: 250 }],
  evidence: [{ id: 'e1', title: 'Radar', type: 'Physical', serial: 'R-1', notes: '', images: [] }],
  restrictions: ['ignored'],
  hacked: { $set: { status: 'x' } },
};

async function saveReport(db, extra = {}) {
  const { body } = await act(db, 'generateReportId', {});
  const saved = await act(db, 'saveReport', { ...REPORT, reportId: body.reportId, ...extra });
  assert.strictEqual(saved.status, 200, JSON.stringify(saved.body));
  return saved.body.reportId;
}

async function runTests() {
  console.log('--- Running MDT Store Unit Tests ---');

  // Test 1: Every event needs a police character on the account
  {
    const db = await createDb();
    for (const event of ['searchCitizens', 'saveReport', 'giveCitation', 'getBolos', 'getSomethingElse', 'createCase']) {
      const result = await act(db, event, { query: 'john' }, 'civ');
      assert.strictEqual(result.status, 403, event);
      assert.deepStrictEqual([result.body.success, result.body.error], [false, 'police_required']);
    }
    assert.strictEqual((await act(db, 'searchCitizens', { query: 'john' }, 'nobody')).status, 403);
    assert.strictEqual(db.docs('mdt_reports').length, 0);
    console.log('✓ Police check passed');
  }

  // Permission keys follow the officer's grade
  {
    const db = await createDb();
    const setGrade = (grade) => db.collection('characters').updateOne({ citizenId: '100' }, { $set: { job: { name: 'police', grade } } });
    const denied = async (event, data) => (await act(db, event, data)).body.error === 'permission_required';
    await setGrade(0); // cadet: reads only
    assert.strictEqual((await act(db, 'getCitizens')).status, 200);
    assert.ok(!(await act(db, 'checkAuth')).body.permissions.includes('reports_create'));
    for (const event of ['saveReport', 'createBolo', 'sendToJail', 'giveCitation', 'issueWarrant', 'closeWarrant']) {
      assert.ok(await denied(event, {}), event);
    }
    await setGrade(1); // officer: writes and fines, no warrants
    assert.ok(!(await denied('saveReport', {})));
    assert.ok(!(await denied('giveCitation', {})));
    assert.ok(await denied('issueWarrant', {}));
    await setGrade(5); // lieutenant
    assert.ok(!(await denied('issueWarrant', {})));
    const held = (await act(db, 'checkAuth')).body.permissions;
    for (const name of ['citizens_search', 'vehicles_search', 'reports_view', 'warrants_issue', 'warrants_close', 'vehicle_impound_override']) {
      assert.ok(held.includes(name), name);
    }
    await setGrade(0); // cadet: reads only
    const cadet = (await act(db, 'checkAuth')).body.permissions;
    assert.ok(cadet.includes('vehicles_search') && !cadet.includes('reports_create') && !cadet.includes('vehicle_impound'));
    await setGrade(5);
    assert.strictEqual(db.docs('mdt_reports').length, 0);
    console.log('✓ Grade permissions passed');
  }

  // Two police characters: the active one decides, never the other's rank
  for (const order of [['chief', 'cadet'], ['cadet', 'chief']]) {
    const grades = { chief: { citizenId: '301', grade: 10 }, cadet: { citizenId: '302', grade: 0 } };
    const db = createMemoryDb({
      characters: order.map((who) => ({ citizenId: grades[who].citizenId, robloxId: 'two', name: who, job: { name: 'police', grade: grades[who].grade } })),
    });
    const bolo = async (citizenId) => (await handleMdtAction(db, 'two', 'createBolo', {}, { citizenId })).body.error;
    assert.strictEqual(await bolo('302'), 'permission_required');
    assert.notStrictEqual(await bolo('301'), 'permission_required');
    assert.strictEqual(await bolo(null), 'permission_required');
    assert.strictEqual(await bolo('999'), 'police_required');
  }
  console.log('✓ Active character decides the rank');

  // Test 2: Citizen search uses the bundle's names and never returns secrets
  {
    const db = await createDb();
    const search = await act(db, 'searchCitizens', { query: 'doe' });
    assert.strictEqual(search.status, 200);
    assert.strictEqual(search.body.length, 1);
    assert.strictEqual(search.body[0].citizenid, '200');
    assert.strictEqual(search.body[0].fullName, 'John Doe');
    const players = await act(db, 'searchPlayers', { query: '20' });
    assert.strictEqual(players.body[0].citizenid, '200');
    const regex = await act(db, 'searchCitizens', { query: '.*' });
    assert.deepStrictEqual(regex.body, []);
    const list = await act(db, 'getCitizens');
    assert.strictEqual(list.body.find((c) => c.cid === '200').vehicles, 1);
    const profile = await act(db, 'getCitizen', { citizenid: '200' });
    assert.strictEqual(profile.body.profile.ownedVehicles[0].plate, 'ABC123');
    for (const doc of [...search.body, ...list.body, profile.body.profile]) {
      for (const field of SECRET_FIELDS) assert.ok(!(field in doc), `leaked ${field}`);
    }
    assert.strictEqual((await act(db, 'getCitizen', { citizenid: '999' })).status, 404);
    assert.strictEqual((await act(db, 'getCitizen', { citizenid: { $ne: 1 } })).status, 400);
    assert.strictEqual((await act(db, 'searchCitizens', { query: 'x'.repeat(61) })).status, 400);
    console.log('✓ Citizen search passed');
  }

  // Test 3: Vehicle search and lookup by plate
  {
    const db = await createDb();
    const search = await act(db, 'searchVehiclesForReport', { query: 'abc' });
    assert.strictEqual(search.body.length, 1);
    assert.deepStrictEqual([search.body[0].plate, search.body[0].vehicle_label, search.body[0].owner_name], ['ABC123', 'Sultan', 'John Doe']);
    const vehicle = await act(db, 'getVehicle', { plate: 'ABC123' });
    assert.strictEqual(vehicle.body.vehicle.owner, 'John Doe');
    assert.strictEqual(vehicle.body.vehicle.core_state, 1);
    assert.strictEqual((await act(db, 'getVehicles')).body.vehicles.length, 1);
    assert.strictEqual((await act(db, 'getVehicle', { plate: 'NOPE1' })).status, 404);
    assert.strictEqual((await act(db, 'getVehicle', { plate: '<script>' })).status, 400);
    console.log('✓ Vehicle search passed');
  }

  // Test 4: Reports are saved, updated, listed and read back in the bundle's shape
  {
    const db = await createDb();
    const reportId = await saveReport(db);
    assert.match(reportId, /^\d{9}$/);
    const stored = db.docs('mdt_reports')[0];
    assert.strictEqual(stored.createdBy.citizenId, '100');
    assert.strictEqual(stored.source, 'mdt');
    assert.ok(stored.createdAt instanceof Date && stored.updatedAt instanceof Date);
    assert.ok(!('restrictions' in stored) && !('hacked' in stored), 'unknown fields stripped');
    assert.strictEqual(stored.suspects[0].citizenId, '200');

    const updated = await act(db, 'saveReport', { ...REPORT, reportId, title: 'Speeding (amended)' });
    assert.strictEqual(updated.body.reportId, reportId);
    assert.strictEqual(db.docs('mdt_reports').length, 1);

    const read = await act(db, 'getReport', { reportId });
    assert.strictEqual(read.body.data.title, 'Speeding (amended)');
    assert.strictEqual(read.body.data.author, 'Jane Law');
    assert.ok(read.body.data.involved.some((p) => p.type === 'officer' && p.citizenid === '100'));
    assert.ok(read.body.data.involved.some((p) => p.type === 'suspect' && p.citizenid === '200'));

    const list = await act(db, 'getReports', { page: 1, limit: 25, filters: { search: 'amended', type: 'Traffic Report' } });
    assert.deepStrictEqual([list.body.total, list.body.reports[0].reportId], [1, reportId]);
    assert.strictEqual((await act(db, 'getReports', { filters: { type: 'Arrest Report' } })).body.total, 0);
    assert.strictEqual((await act(db, 'getRecentReports', { page: 1, limit: 10 })).body.length, 1);
    assert.strictEqual((await act(db, 'searchReports', { query: reportId })).body.length, 1);
    const linked = await act(db, 'getCitizen', { citizenid: '200' });
    assert.strictEqual(linked.body.profile.linkedReports[0].id, reportId);

    const created = await act(db, 'createReport', { ...REPORT, reportId });
    assert.notStrictEqual(created.body.reportId, reportId);
    assert.strictEqual((await act(db, 'updateReport', { ...REPORT, reportId: '123' })).status, 404);
    console.log('✓ Report save and read passed');
  }

  // Test 5: Invalid reports are refused and nothing is written
  {
    const db = await createDb();
    const cases = [
      { ...REPORT, title: '' },
      { ...REPORT, title: 'x'.repeat(151) },
      { ...REPORT, content: 'x'.repeat(20001) },
      { ...REPORT, content: { $gt: '' } },
      { ...REPORT, type: 'Party Report' },
      { ...REPORT, tags: Array.from({ length: 51 }, (_, i) => `t${i}`) },
      { ...REPORT, charges: 'all' },
      { ...REPORT, charges: [{ charge: 'x', count: -1 }] },
      { ...REPORT, involved: { suspects: [{ citizenid: 'abc', fullName: 'X' }] } },
      { ...REPORT, reportId: 'RPT-1' },
    ];
    for (const report of cases) {
      const result = await act(db, 'saveReport', report);
      assert.strictEqual(result.status, 400, JSON.stringify(report).slice(0, 80));
      assert.strictEqual(result.body.success, false);
    }
    assert.strictEqual((await act(db, 'saveReport', 'not an object')).status, 400);
    assert.strictEqual((await act(db, { $ne: 1 }, {})).status, 400);
    assert.strictEqual(db.docs('mdt_reports').length, 0);
    console.log('✓ Report validation passed');
  }

  // Test 6: Deleting a report only marks it deleted
  {
    const db = await createDb();
    const reportId = await saveReport(db);
    const deleted = await act(db, 'deleteReport', { reportId });
    assert.deepStrictEqual(deleted.body, { success: true });
    const stored = db.docs('mdt_reports')[0];
    assert.strictEqual(stored.status, 'deleted');
    assert.strictEqual(stored.deletedBy.citizenId, '100');
    assert.ok(stored.deletedAt instanceof Date);
    assert.strictEqual((await act(db, 'getReport', { reportId })).status, 404);
    assert.strictEqual((await act(db, 'getReports', {})).body.total, 0);
    assert.strictEqual((await act(db, 'deleteReport', { reportId })).status, 404);
    // A deleted report is never brought back by saving to its ID.
    assert.strictEqual((await act(db, 'saveReport', { ...REPORT, reportId })).status, 409);
    assert.strictEqual(db.docs('mdt_reports').length, 1);
    console.log('✓ Report soft delete passed');
  }

  // Test 7: BOLOs are created, filtered, resolved and soft deleted
  {
    const db = await createDb();
    const reportId = await saveReport(db);
    const created = await act(db, 'createBolo', { type: 'vehicle', subjectId: 'ABC123', subjectName: 'ABC123 - Sultan', reportId: Number(reportId), notes: 'Fled' });
    assert.strictEqual(created.status, 200);
    const id = created.body.id;
    assert.match(id, /^bolo_[a-f0-9]{12}$/);
    await act(db, 'createBolo', { type: 'citizen', subjectId: '200', subjectName: 'John Doe' });

    const all = await act(db, 'getBolos', { type: 'all', status: 'all' });
    assert.strictEqual(all.body.length, 2);
    const vehicleBolo = all.body.find((b) => b.id === id);
    assert.deepStrictEqual([vehicleBolo.name, vehicleBolo.status, vehicleBolo.reportName, vehicleBolo.officer], ['ABC123 - Sultan', 'active', REPORT.title, 'Jane Law']);
    assert.strictEqual((await act(db, 'getBolos', { type: 'citizen', status: 'all' })).body.length, 1);
    assert.strictEqual((await act(db, 'getVehicle', { plate: 'ABC123' })).body.vehicle.boloactive, true);
    assert.deepStrictEqual((await act(db, 'getCitizen', { citizenid: '200' })).body.profile.flags, ['Active Bolo']);

    assert.deepStrictEqual((await act(db, 'updateBoloStatus', { id, status: 'resolved' })).body, { success: true });
    assert.strictEqual((await act(db, 'getActiveBolos')).body.length, 1);
    assert.strictEqual((await act(db, 'getBolos', { type: 'all', status: 'resolved' })).body[0].id, id);

    assert.deepStrictEqual((await act(db, 'deleteBolo', { id })).body, { success: true });
    assert.strictEqual(db.docs('mdt_bolos').find((b) => b.boloId === id).status, 'deleted');
    assert.strictEqual(db.docs('mdt_bolos').length, 2);
    assert.strictEqual((await act(db, 'getBolos', { type: 'all', status: 'all' })).body.length, 1);
    assert.strictEqual((await act(db, 'updateBoloStatus', { id, status: 'active' })).status, 404);

    for (const bad of [
      { type: 'spaceship', subjectName: 'X' },
      { type: 'citizen', subjectName: '' },
      { type: 'citizen', subjectName: 'x'.repeat(101) },
      { type: 'citizen', subjectName: 'X', notes: 'x'.repeat(2001) },
      { type: 'citizen', subjectName: 'X', reportId: 'abc' },
    ]) {
      assert.strictEqual((await act(db, 'createBolo', bad)).status, 400, JSON.stringify(bad).slice(0, 60));
    }
    assert.strictEqual((await act(db, 'createBolo', { type: 'citizen', subjectName: 'X', reportId: 42 })).status, 404);
    assert.strictEqual((await act(db, 'updateBoloStatus', { id, status: 'deleted' })).status, 400);
    assert.strictEqual((await act(db, 'getBolos', { status: 'ACTIVE' })).status, 400);
    console.log('✓ BOLOs passed');
  }

  // Test 8: Warrants are issued once per citizen and report, then closed
  {
    const db = await createDb();
    const reportId = await saveReport(db);
    const issued = await act(db, 'issueWarrant', { reportId, citizenid: '200' });
    assert.strictEqual(issued.status, 200);
    assert.match(issued.body.warrantId, /^war_[a-f0-9]{12}$/);
    assert.strictEqual((await act(db, 'issueWarrant', { reportId, citizenid: '200' })).status, 409);

    const active = await act(db, 'getActiveWarrants');
    assert.deepStrictEqual(
      [active.body.length, active.body[0].name, active.body[0].citizenid, active.body[0].reportid],
      [1, 'John Doe', '200', reportId]
    );
    const stored = db.docs('mdt_warrants')[0];
    assert.deepStrictEqual([stored.status, stored.createdBy.citizenId], ['ACTIVE', '100']);
    assert.deepStrictEqual((await act(db, 'getCitizen', { citizenid: '200' })).body.profile.flags, ['Active Warrant']);
    assert.strictEqual((await act(db, 'getDashboard')).body.activeWarrants.length, 1);

    assert.deepStrictEqual((await act(db, 'closeWarrant', { reportId, citizenid: '200' })).body, { success: true });
    assert.strictEqual(db.docs('mdt_warrants')[0].status, 'CLOSED');
    assert.strictEqual(db.docs('mdt_warrants')[0].closedBy.citizenId, '100');
    assert.ok(db.docs('mdt_warrants')[0].closedAt instanceof Date);
    assert.strictEqual((await act(db, 'getActiveWarrants')).body.length, 0);
    assert.strictEqual((await act(db, 'closeWarrant', { reportId, citizenid: '200' })).status, 404);

    // After closing, a new warrant can be issued on the same report.
    assert.strictEqual((await act(db, 'issueWarrant', { reportId, citizenid: '200' })).status, 200);
    assert.strictEqual((await act(db, 'issueWarrant', { reportId: '42', citizenid: '200' })).status, 404);
    assert.strictEqual((await act(db, 'issueWarrant', { reportId, citizenid: '999' })).status, 404);
    assert.strictEqual((await act(db, 'issueWarrant', { reportId, citizenid: 'abc' })).status, 400);
    assert.strictEqual((await act(db, 'closeWarrant', { warrantId: 'war_bad' })).status, 400);
    console.log('✓ Warrants passed');
  }

  // Test 9: A citation creates a fine with the amount from `fine`
  {
    const db = await createDb();
    const reportId = await saveReport(db);
    const result = await act(db, 'giveCitation', { citizenId: '200', fine: 250, reportId });
    assert.strictEqual(result.status, 200);
    assert.strictEqual(result.body.success, true);
    assert.deepStrictEqual(
      [result.body.fine.amount, result.body.fine.reason, result.body.fine.citizenId, result.body.fine.officerName, result.body.fine.paid],
      [250, REPORT.title, '200', 'Jane Law', false]
    );
    const fine = db.docs('fines')[0];
    assert.deepStrictEqual([fine.amount, fine.citizenId, fine.reportId, fine.status], [250, '200', reportId, 'unpaid']);

    const noReport = await act(db, 'giveCitation', { citizenId: '200', fine: '75' });
    assert.deepStrictEqual([noReport.body.fine.amount, noReport.body.fine.reason], [75, 'Citation']);
    console.log('✓ Citation passed');
  }

  // Test 10: Invalid citations create no fine
  {
    const db = await createDb();
    for (const fine of [0, -5, 2.5, 'abc', null, undefined, 1_000_001]) {
      const result = await act(db, 'giveCitation', { citizenId: '200', fine });
      assert.strictEqual(result.status, 400, `fine ${String(fine)}`);
      assert.strictEqual(result.body.error, 'invalid_amount');
    }
    assert.strictEqual((await act(db, 'giveCitation', { citizenId: '999', fine: 10 })).status, 404);
    assert.strictEqual((await act(db, 'giveCitation', { citizenId: '100', fine: 10 })).body.error, 'self_fine');
    assert.strictEqual((await act(db, 'giveCitation', { citizenId: '200', fine: 10, reportId: 'x' })).status, 400);
    assert.strictEqual(db.docs('fines').length, 0);
    console.log('✓ Citation refusals passed');
  }

  // Test 11: Jail sentences are recorded in months
  {
    const db = await createDb();
    const result = await act(db, 'sendToJail', { citizenId: '200', sentence: 30 });
    assert.strictEqual(result.status, 200);
    const record = db.docs('mdt_jail_records')[0];
    assert.deepStrictEqual([record.citizenId, record.months, record.createdBy.citizenId], ['200', 30, '100']);
    assert.match(record.recordId, /^jail_[a-f0-9]{12}$/);
    for (const sentence of [0, 1001, 1.5, 'abc', null]) {
      assert.strictEqual((await act(db, 'sendToJail', { citizenId: '200', sentence })).status, 400, String(sentence));
    }
    assert.strictEqual((await act(db, 'sendToJail', { citizenId: '999', sentence: 5 })).status, 404);
    assert.strictEqual((await act(db, 'getCitizens')).body.find((c) => c.cid === '200').arrests, 1);
    assert.strictEqual(db.docs('mdt_jail_records').length, 1);
    console.log('✓ Jail records passed');
  }

  // Test 12: Unimplemented reads are acknowledged; unimplemented writes are refused
  {
    const db = await createDb();
    const read = await act(db, 'getCharges', {});
    assert.deepStrictEqual([read.status, read.body.success], [200, true]);
    assert.strictEqual((await act(db, 'closeUI')).status, 200);
    for (const event of ['createCase', 'updateCitizen', 'addCharge', 'deleteCase', 'constructor', 'toString']) {
      const result = await act(db, event, {});
      assert.strictEqual(result.status, 501, event);
      assert.deepStrictEqual([result.body.success, result.body.error], [false, 'not_supported']);
    }
    const auth = await act(db, 'checkAuth', {});
    assert.deepStrictEqual([auth.body.authorized, auth.body.playerData.citizenid], [true, '100']);
    console.log('✓ Unimplemented events passed');
  }

  console.log('\nAll 12 MDT store unit tests passed successfully!\n');
}

runTests().catch((err) => {
  console.error('❌ MDT store tests failed:', err);
  process.exit(1);
});
