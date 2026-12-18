// ============================================================
// Night Town API - Police Hub Roster Unit Tests
// Officer rows from characters, validation, ownership and roster filtering
// ============================================================

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');
const {
  OFFICERS,
  MAX_BREAK_MINUTES,
  findPoliceCharacter,
  upsertOfficer,
  listRoster,
  stateFor,
  applyOfficerAction,
} = require('../src/services/policeRoster');

const POLICE_JOB = { name: 'police', label: 'Liberty County Police', grade: 2, gradeName: 'Sergeant' };
const CIVILIAN = { citizenId: '100', robloxId: 'r1', name: 'Ann Civ', job: { name: 'unemployed', label: 'Civilian' } };
const ANN_COP = { citizenId: '101', robloxId: 'r1', name: 'Ann Cop', job: POLICE_JOB };
const BOB_COP = { citizenId: '202', robloxId: 'r2', name: 'Bob Cop', job: { name: 'sheriff', label: 'Sheriff' } };
const CARL = { citizenId: '303', robloxId: 'r3', name: 'Carl Civ', job: 'unemployed' };

const seeded = () => createMemoryDb({ characters: [CIVILIAN, ANN_COP, BOB_COP, CARL] });

async function officerFor(db, robloxId, citizenId) {
  return upsertOfficer(db, await findPoliceCharacter(db, robloxId, citizenId));
}

async function act(db, officer, endpoint, body) {
  const fresh = await db.collection(OFFICERS).findOne({ robloxId: officer.robloxId, citizenId: officer.citizenId });
  return applyOfficerAction(db, fresh, endpoint, body);
}

async function runTests() {
  console.log('--- Running Police Hub Unit Tests ---');

  // Test 1: The officer row is created from the account's police character
  {
    const db = seeded();
    const character = await findPoliceCharacter(db, 'r1', null);
    assert.strictEqual(character.citizenId, '101');
    // A requested character that is not police falls back to the police one
    assert.strictEqual((await findPoliceCharacter(db, 'r1', '100')).citizenId, '101');
    // Another account's character cannot be requested
    assert.strictEqual((await findPoliceCharacter(db, 'r1', '202')).citizenId, '101');

    const officer = await upsertOfficer(db, character);
    assert.strictEqual(officer.robloxId, 'r1');
    assert.strictEqual(officer.citizenId, '101');
    assert.strictEqual(officer.name, 'Ann Cop');
    assert.strictEqual(officer.rank, 'Sergeant');
    assert.strictEqual(officer.department, 'Liberty County Police');
    assert.strictEqual(officer.duty, false);
    assert.strictEqual(officer.status, '10-7');
    assert.ok(officer.createdAt instanceof Date);

    await act(db, officer, 'callsign', { callsign: '1-A-12' });
    const again = await upsertOfficer(db, character);
    assert.strictEqual(again.callsign, '1-A-12', 'a second upsert keeps the officer state');
    assert.strictEqual(db.docs(OFFICERS).length, 1);
    console.log('✓ Upsert from character passed');
  }

  // Test 2: Accounts without a police character are refused
  {
    const db = seeded();
    assert.strictEqual(await findPoliceCharacter(db, 'r3', null), null);
    assert.strictEqual(await findPoliceCharacter(db, 'unknown', null), null);
    assert.strictEqual(await upsertOfficer(db, CARL), null);
    const refused = await applyOfficerAction(db, null, 'duty');
    assert.strictEqual(refused.status, 403);
    assert.strictEqual(db.docs(OFFICERS).length, 0);
    console.log('✓ Non-police refused passed');
  }

  // Test 3: Callsigns are 1-12 letters, digits or dashes
  {
    const db = seeded();
    const officer = await officerFor(db, 'r1');
    for (const bad of ['', '   ', 'TOO-LONG-CALLSIGN', '1 A 12', '<b>', 42, null, undefined]) {
      const result = await act(db, officer, 'callsign', { callsign: bad });
      assert.strictEqual(result.status, 400, `callsign ${JSON.stringify(bad)} must be refused`);
    }
    const ok = await act(db, officer, 'callsign', { callsign: ' 2-b-07 ' });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.officer.callsign, '2-B-07');
    console.log('✓ Callsign validation passed');
  }

  // Test 4: Breaks need duty and 1..120 whole minutes
  {
    const db = seeded();
    const officer = await officerFor(db, 'r1');
    assert.strictEqual((await act(db, officer, 'break', { minutes: 10 })).status, 409, 'off duty cannot break');
    assert.strictEqual((await act(db, officer, 'duty')).status, 200);
    for (const bad of [0, -5, MAX_BREAK_MINUTES + 1, 2.5, 'abc', '', null, undefined, [5]]) {
      const result = await act(db, officer, 'break', { minutes: bad });
      assert.strictEqual(result.status, 400, `minutes ${JSON.stringify(bad)} must be refused`);
    }
    const started = await act(db, officer, 'break', { minutes: '15' });
    assert.strictEqual(started.status, 200);
    assert.strictEqual(started.officer.onBreak, true);
    assert.ok(started.officer.breakEndsAt.getTime() > Date.now() + 14 * 60 * 1000);

    const ended = await act(db, officer, 'break', { end: true });
    assert.strictEqual(ended.officer.onBreak, false);
    assert.strictEqual(ended.officer.status, '10-8');
    assert.strictEqual((await act(db, officer, 'break', { end: true })).status, 409);
    console.log('✓ Break validation passed');
  }

  // Test 5: Duty, commander, dispatch and profile change only the caller's row
  {
    const db = seeded();
    const ann = await officerFor(db, 'r1');
    const bob = await officerFor(db, 'r2');
    const bobBefore = structuredClone(db.docs(OFFICERS).find((o) => o.citizenId === '202'));

    assert.strictEqual((await act(db, ann, 'commander')).status, 409, 'off duty cannot take commander');
    await act(db, ann, 'duty');
    const commander = await act(db, ann, 'commander', { robloxId: 'r2', citizenId: '202' });
    assert.strictEqual(commander.officer.commander, true);
    assert.ok(commander.notify.includes('took commander'));
    assert.strictEqual((await act(db, ann, 'dispatch')).officer.dispatch, true);
    const profile = await act(db, ann, 'profile', {
      citizenId: '202',
      robloxId: 'r2',
      subdivision: 'Traffic',
      rank: 'Lieutenant',
      channel: '2',
      duty: false,
    });
    assert.strictEqual(profile.status, 200);
    assert.strictEqual(profile.officer.citizenId, '101');
    assert.strictEqual(profile.officer.subdivision, 'Traffic');
    assert.strictEqual(profile.officer.rank, 'Lieutenant');
    assert.strictEqual(profile.officer.channel, '2');
    assert.strictEqual(profile.officer.duty, true, 'unknown profile fields are dropped');

    assert.strictEqual((await act(db, ann, 'profile', { rank: 'x'.repeat(31) })).status, 400);
    assert.strictEqual((await act(db, ann, 'profile', { subdivision: '<script>' })).status, 400);
    assert.strictEqual((await act(db, ann, 'profile', {})).status, 400);
    assert.strictEqual((await act(db, ann, 'nonsense')).status, 404);

    const offDuty = await act(db, ann, 'duty');
    assert.strictEqual(offDuty.officer.duty, false);
    assert.strictEqual(offDuty.officer.commander, false, 'going off duty drops commander');
    assert.strictEqual(offDuty.officer.dispatch, false);

    const bobAfter = db.docs(OFFICERS).find((o) => o.citizenId === '202');
    assert.deepStrictEqual(bobAfter, bobBefore, "Bob's row is untouched");
    assert.strictEqual(bob.citizenId, '202');
    console.log('✓ Own row only passed');
  }

  // Test 6: Two racing duty toggles flip the state once
  {
    const db = seeded();
    const officer = await officerFor(db, 'r1');
    const [a, b] = await Promise.all([applyOfficerAction(db, officer, 'duty'), applyOfficerAction(db, officer, 'duty')]);
    assert.deepStrictEqual([a.status, b.status].sort(), [200, 409]);
    assert.strictEqual(db.docs(OFFICERS)[0].duty, true);
    console.log('✓ Racing toggles passed');
  }

  // Test 7: The roster lists officers on duty or active in the last 12 hours, plus the viewer
  {
    const hour = 60 * 60 * 1000;
    const now = Date.now();
    const row = (citizenId, duty, ageHours) => ({
      robloxId: `r${citizenId}`,
      citizenId,
      name: `Officer ${citizenId}`,
      callsign: `C-${citizenId}`,
      rank: 'Officer',
      subdivision: 'Patrol',
      department: 'Police',
      duty,
      status: duty ? '10-8' : '10-7',
      onBreak: false,
      breakEndsAt: null,
      commander: false,
      dispatch: false,
      channel: 'OFF',
      createdAt: new Date(now - 48 * hour),
      updatedAt: new Date(now - ageHours * hour),
    });
    const expiredBreak = { ...row('5', true, 1), onBreak: true, breakEndsAt: new Date(now - 1000), status: '10-7' };
    const db = createMemoryDb({
      [OFFICERS]: [row('1', true, 30), row('2', false, 2), row('3', false, 13), row('4', true, 0), expiredBreak],
    });

    const roster = await listRoster(db, now);
    assert.deepStrictEqual(roster.map((o) => o.citizenId).sort(), ['1', '2', '4', '5']);
    assert.ok(roster.slice(0, 3).every((o) => o.duty), 'on-duty officers come first');

    const stale = db.docs(OFFICERS).find((o) => o.citizenId === '3');
    const state = stateFor(roster, stale, now);
    assert.strictEqual(state.me.pid, '3');
    assert.ok(state.officers.some((o) => o.pid === '3'), 'the viewer always sees themselves');
    assert.ok(!('robloxId' in state.me), 'account IDs are not sent');

    const afterBreak = state.officers.find((o) => o.pid === '5');
    assert.strictEqual(afterBreak.onBreak, false, 'an expired break reads as on duty');
    assert.strictEqual(afterBreak.onDuty, true);
    assert.strictEqual(afterBreak.breakEnd, null);

    const many = createMemoryDb({ [OFFICERS]: Array.from({ length: 120 }, (_, i) => row(String(i + 10), true, 0)) });
    assert.strictEqual((await listRoster(many, now)).length, 100);
    console.log('✓ Roster filtering passed');
  }

  console.log('\nAll 7 police hub unit tests passed successfully!\n');
}

runTests().catch((err) => {
  console.error('❌ Police hub tests failed:', err);
  process.exit(1);
});
