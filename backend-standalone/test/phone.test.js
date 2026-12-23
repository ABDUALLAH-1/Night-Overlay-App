// ============================================================
// Night Town API - Phone Persistence Unit Tests
// Ownership, namespace saves with revisions, contacts, notes and passcode
// ============================================================

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');
const store = require('../src/services/phoneStore');

const ALICE = { citizenId: '101', robloxId: 'r1', name: 'Alice' };
const BOB = { citizenId: '202', robloxId: 'r2', name: 'Bob' };
const CAROL = { citizenId: '303', robloxId: 'r3', name: 'Carol' };
const ALICE_PHONE = {
  _id: 'dev_a',
  deviceId: 'dev_a',
  imei: '350000000000001',
  phoneNumber: '555-0101',
  originalOwnerCitizenId: '101',
  passcode: '1234',
};
const BOB_PHONE = { _id: 'dev_b', deviceId: 'dev_b', imei: '350000000000002', phoneNumber: '555-0202', originalOwnerCitizenId: '202' };
// Carol has no devices record, only the phone item in her inventory.
const CAROL_INVENTORY = {
  citizenId: '303',
  items: [null, { name: 'phone', metadata: { deviceId: 'dev_c', imei: '350000000000003', phoneNumber: '555-0303' } }],
};

const inventoryWith = (citizenId, device) => ({
  citizenId,
  items: [{ name: 'phone', metadata: { deviceId: device.deviceId, imei: device.imei, phoneNumber: device.phoneNumber } }, ...Array(23).fill(null)],
});

function freshDb() {
  return createMemoryDb({
    characters: [ALICE, BOB, CAROL],
    devices: [ALICE_PHONE, BOB_PHONE],
    inventories: [inventoryWith('101', ALICE_PHONE), inventoryWith('202', BOB_PHONE), CAROL_INVENTORY],
  });
}

async function phoneOf(db, citizenId = '101', robloxId = 'r1') {
  const { phone, error } = await store.resolvePhone(db, { citizenId, robloxId });
  assert.ifError(error && new Error(error.body.error));
  return phone;
}

async function runTests() {
  console.log('--- Running Phone Persistence Unit Tests ---');

  // Ownership: only the account owning the character gets its phone
  {
    const db = freshDb();
    const phone = await phoneOf(db);
    assert.strictEqual(phone.deviceId, 'dev_a');
    assert.strictEqual(phone.imei, ALICE_PHONE.imei);

    const wrongOwner = await store.resolvePhone(db, { citizenId: '101', robloxId: 'r2' });
    assert.strictEqual(wrongOwner.error.status, 403);
    const unknown = await store.resolvePhone(db, { citizenId: '999', robloxId: 'r1' });
    assert.strictEqual(unknown.error.status, 403);
    const injected = await store.resolvePhone(db, { citizenId: { $ne: null }, robloxId: 'r1' });
    assert.strictEqual(injected.error.status, 403);

    const carol = await phoneOf(db, '303', 'r3');
    assert.strictEqual(carol.deviceId, 'dev_c');
    assert.strictEqual(carol.deviceDocId, null);
    console.log('✓ Phones resolve only for the owning account (by the phone item held)');
  }

  // Namespace save: create at revision 0, then update with the returned revision
  {
    const db = freshDb();
    const phone = await phoneOf(db);
    const first = await store.saveNamespace(db, phone, 'settings', { payload: { version: 1, settings: { a: 1 } }, revision: 0 });
    assert.strictEqual(first.status, 200);
    assert.strictEqual(first.body.revision, 1);
    const second = await store.saveNamespace(db, phone, 'settings', { payload: { version: 1, settings: { a: 2 } }, revision: 1 });
    assert.strictEqual(second.body.revision, 2);

    const [doc] = db.docs('phone_data');
    assert.strictEqual(doc.deviceId, 'dev_a');
    assert.strictEqual(doc.citizenId, '101');
    assert.strictEqual(doc.namespace, 'settings');
    assert.strictEqual(doc.revision, 2);
    assert.deepStrictEqual(doc.payload, { version: 1, settings: { a: 2 } });
    assert.ok(doc.createdAt instanceof Date && doc.updatedAt instanceof Date);

    const state = await store.getState(db, phone);
    assert.deepStrictEqual(state.body.namespaces.settings, { payload: { version: 1, settings: { a: 2 } }, revision: 2 });
    assert.deepStrictEqual(state.body.security, { enabled: false, length: null, lockedUntil: 0 });
    console.log('✓ Namespace saves create and update with revisions');
  }

  // Stale revision: 409 with the current revision, nothing overwritten
  {
    const db = freshDb();
    const phone = await phoneOf(db);
    await store.saveNamespace(db, phone, 'apps', { payload: { claimedApps: ['a'] }, revision: 0 });
    const staleCreate = await store.saveNamespace(db, phone, 'apps', { payload: { claimedApps: ['b'] }, revision: 0 });
    assert.strictEqual(staleCreate.status, 409);
    assert.strictEqual(staleCreate.body.revision, 1);
    const staleUpdate = await store.saveNamespace(db, phone, 'apps', { payload: { claimedApps: ['c'] }, revision: 5 });
    assert.strictEqual(staleUpdate.status, 409);
    assert.strictEqual(staleUpdate.body.error, 'revision_conflict');

    const racing = await Promise.all([
      store.saveNamespace(db, phone, 'apps', { payload: { claimedApps: ['x'] }, revision: 1 }),
      store.saveNamespace(db, phone, 'apps', { payload: { claimedApps: ['y'] }, revision: 1 }),
    ]);
    assert.deepStrictEqual(racing.map((r) => r.status).sort(), [200, 409]);
    assert.strictEqual(db.docs('phone_data')[0].revision, 2);
    console.log('✓ Stale revisions are refused with 409');
  }

  // Payload and namespace validation
  {
    const db = freshDb();
    const phone = await phoneOf(db);
    const big = { blob: 'x'.repeat(store.MAX_PAYLOAD_BYTES) };
    const cases = [
      [['settings', { payload: big, revision: 0 }], 'payload_too_large'],
      [['bogus', { payload: {}, revision: 0 }], 'invalid_namespace'],
      [['__proto__', { payload: {}, revision: 0 }], 'invalid_namespace'],
      [['settings', { payload: 'text', revision: 0 }], 'invalid_payload'],
      [['settings', { payload: null, revision: 0 }], 'invalid_payload'],
      [['settings', { payload: { $where: 1 }, revision: 0 }], 'invalid_payload'],
      [['settings', { payload: {}, revision: -1 }], 'invalid_revision'],
      [['settings', { payload: {}, revision: '1' }], 'invalid_revision'],
    ];
    for (const [[namespace, input], error] of cases) {
      const res = await store.saveNamespace(db, phone, namespace, input);
      assert.strictEqual(res.status, 400, `${namespace} should be refused`);
      assert.strictEqual(res.body.error, error);
      assert.strictEqual(res.body.success, false);
    }
    assert.strictEqual(db.docs('phone_data').length, 0);
    console.log('✓ Oversize payloads, bad namespaces and bad revisions are refused');
  }

  // Wrong owner: another account's phone data stays separate
  {
    const db = freshDb();
    const alice = await phoneOf(db);
    const bob = await phoneOf(db, '202', 'r2');
    await store.saveNamespace(db, alice, 'widgets', { payload: { a: 1 }, revision: 0 });
    await store.saveContact(db, alice, { name: 'Mom', number: '555-0001' });
    const bobState = await store.getState(db, bob);
    assert.deepStrictEqual(bobState.body.namespaces, {});
    assert.deepStrictEqual(bobState.body.contacts, []);
    console.log('✓ Each phone sees only its own data');
  }

  // Contacts: create, partial update, favorite, delete, validation, limit
  {
    const db = freshDb();
    const phone = await phoneOf(db);
    const created = await store.saveContact(db, phone, { name: '  Mom ', phoneNumber: '5550001', organization: 'Home' });
    assert.strictEqual(created.status, 200);
    const [mom] = created.body.contacts;
    assert.strictEqual(mom.name, 'Mom');
    assert.strictEqual(mom.number, '5550001');
    assert.strictEqual(mom.favorite, false);
    assert.match(mom.id, /^contact_/);

    const fav = await store.saveContact(db, phone, { id: mom.id, favorite: true });
    assert.strictEqual(fav.body.contacts[0].favorite, true);
    assert.strictEqual(fav.body.contacts[0].name, 'Mom');

    const bad = [
      [{ name: '', number: '1' }, 'invalid_name'],
      [{ name: 'x'.repeat(41), number: '1' }, 'invalid_name'],
      [{ name: 'A', number: 'abc' }, 'invalid_number'],
      [{ name: 'A', number: '1'.repeat(21) }, 'invalid_number'],
      [{ name: 'A', number: '---' }, 'invalid_number'],
      [{ name: 'A', number: '1', favorite: 'yes' }, 'invalid_favorite'],
      [{ name: 'A', number: '1', email: 'e'.repeat(101) }, 'invalid_email'],
      [{ id: 'nope', name: 'A' }, 'contact_not_found'],
      [{ id: { $ne: null }, name: 'A' }, 'invalid_id'],
    ];
    for (const [input, error] of bad) {
      const res = await store.saveContact(db, phone, input);
      assert.strictEqual(res.body.error, error, JSON.stringify(input));
    }

    const deleted = await store.deleteContact(db, phone, mom.id);
    assert.deepStrictEqual(deleted.body.contacts, []);
    assert.strictEqual((await store.deleteContact(db, phone, mom.id)).status, 404);

    const full = Array.from({ length: store.MAX_CONTACTS }, (_, i) => ({ id: `c${i}`, name: 'N', number: '1' }));
    db.docs('phone_data').find((d) => d.namespace === 'contacts').payload = full;
    const over = await store.saveContact(db, phone, { name: 'One more', number: '2' });
    assert.strictEqual(over.body.error, 'too_many_contacts');
    console.log('✓ Contacts validate every field and stay within the limit');
  }

  // Contacts: racing creates both land
  {
    const db = freshDb();
    const phone = await phoneOf(db);
    await Promise.all([
      store.saveContact(db, phone, { name: 'A', number: '1' }),
      store.saveContact(db, phone, { name: 'B', number: '2' }),
    ]);
    const list = await store.listContacts(db, phone);
    assert.deepStrictEqual(list.body.contacts.map((c) => c.name).sort(), ['A', 'B']);
    console.log('✓ Racing contact saves are both kept');
  }

  // Notes: create with the phone's ID, update, delete, validation
  {
    const db = freshDb();
    const phone = await phoneOf(db);
    const created = await store.saveNote(db, phone, { id: 'note-1-abc', title: 'Shopping', body: 'milk\neggs', pinned: false });
    assert.strictEqual(created.status, 200);
    assert.strictEqual(created.body.notes[0].id, 'note-1-abc');
    assert.strictEqual(created.body.notes[0].body, 'milk\neggs');
    assert.strictEqual(created.body.notes[0].revision, 1);

    const updated = await store.saveNote(db, phone, { id: 'note-1-abc', pinned: true });
    assert.strictEqual(updated.body.notes[0].pinned, true);
    assert.strictEqual(updated.body.notes[0].title, 'Shopping');
    assert.strictEqual(updated.body.notes[0].revision, 2);

    assert.strictEqual((await store.saveNote(db, phone, { title: 't'.repeat(101) })).body.error, 'invalid_title');
    assert.strictEqual((await store.saveNote(db, phone, { body: 'b'.repeat(10_001) })).body.error, 'invalid_body');
    assert.strictEqual((await store.saveNote(db, phone, { pinned: 1 })).body.error, 'invalid_pinned');
    assert.strictEqual((await store.saveNote(db, phone, { id: 'bad id!' })).body.error, 'invalid_id');

    const deleted = await store.deleteNote(db, phone, 'note-1-abc');
    assert.deepStrictEqual(deleted.body.notes, []);
    const state = await store.getState(db, phone);
    assert.deepStrictEqual(state.body.notes, []);
    console.log('✓ Notes are created, updated, deleted and validated');
  }

  // Passcode: the creation PIN does not lock; set, verify, change, disable
  {
    const db = freshDb();
    const phone = await phoneOf(db);
    assert.strictEqual((await store.verifyPasscode(db, phone, { passcode: '1234' })).body.error, 'passcode_not_set');
    assert.strictEqual((await store.setPasscode(db, phone, { passcode: '12' })).body.error, 'invalid_passcode');
    assert.strictEqual((await store.setPasscode(db, phone, { passcode: '1234567' })).body.error, 'invalid_passcode');
    assert.strictEqual((await store.setPasscode(db, phone, { passcode: 1234 })).body.error, 'invalid_passcode');

    const set = await store.setPasscode(db, phone, { passcode: '4321' });
    assert.deepStrictEqual(set.body.security, { enabled: true, length: 4, lockedUntil: 0 });
    assert.strictEqual(db.docs('devices')[0].passcode, '4321');
    assert.ok(db.docs('devices')[0].updatedAt instanceof Date);
    assert.strictEqual((await store.setPasscode(db, phone, { passcode: '1111' })).status, 409);

    assert.strictEqual((await store.verifyPasscode(db, phone, { passcode: '4321' })).body.valid, true);
    assert.strictEqual((await store.verifyPasscode(db, phone, { passcode: '0000' })).body.valid, false);

    const wrongChange = await store.changePasscode(db, phone, { currentPasscode: '0000', newPasscode: '999999' });
    assert.strictEqual(wrongChange.body.error, 'incorrect_passcode');
    const changed = await store.changePasscode(db, phone, { currentPasscode: '4321', newPasscode: '999999' });
    assert.strictEqual(changed.body.security.length, 6);

    const disabled = await store.disablePasscode(db, phone, { passcode: '999999' });
    assert.strictEqual(disabled.body.security.enabled, false);
    assert.strictEqual(db.docs('devices')[0].passcode, undefined);
    assert.strictEqual(db.docs('devices')[1].passcode, undefined, 'other devices untouched');

    const carol = await phoneOf(db, '303', 'r3');
    assert.strictEqual((await store.setPasscode(db, carol, { passcode: '1234' })).body.error, 'device_not_found');
    console.log('✓ Passcodes are set, verified, changed and disabled on the own device only');
  }

  // Passcode: repeated wrong tries lock the phone
  {
    const db = freshDb();
    const phone = await phoneOf(db);
    await store.setPasscode(db, phone, { passcode: '4321' });
    for (let i = 1; i < store.MAX_PASSCODE_FAILURES; i += 1) {
      assert.strictEqual((await store.verifyPasscode(db, phone, { passcode: '0000' })).body.valid, false);
    }
    const locked = await store.verifyPasscode(db, phone, { passcode: '0000' });
    assert.strictEqual(locked.status, 423);
    assert.strictEqual(locked.body.error, 'passcode_locked');
    assert.ok(locked.body.retryAfter > 0);
    const stillLocked = await store.verifyPasscode(db, phone, { passcode: '4321' });
    assert.strictEqual(stillLocked.body.error, 'passcode_locked');
    const state = await store.getState(db, phone);
    assert.ok(state.body.security.lockedUntil > 0);
    console.log('✓ Too many wrong passcodes lock the phone');
  }

  // Directory: phone numbers resolve to their owner for transfers
  {
    const db = freshDb();
    assert.strictEqual((await store.lookupNumber(db, '5550202')).body.citizenId, '202');
    assert.strictEqual((await store.lookupNumber(db, '555-0202')).body.citizenId, '202');
    assert.strictEqual((await store.lookupNumber(db, '5559999')).status, 404);
    assert.strictEqual((await store.lookupNumber(db, 'abc')).status, 400);
    console.log('✓ Phone numbers resolve to citizens');
  }

  // The phone item moves: number and data go with it, behind the passcode
  {
    const db = freshDb();
    const alice = await phoneOf(db);
    await store.saveContact(db, alice, { name: 'Mom', number: '555-0001' });
    await store.setPasscode(db, alice, { passcode: '4321' });
    const items = (id) => db.docs('inventories').find((i) => i.citizenId === id).items;
    const [phoneItem] = items('101').splice(0, 1, null);
    items('202').splice(1, 1, phoneItem);

    const gone = await store.resolvePhone(db, { citizenId: '101', robloxId: 'r1', deviceId: 'dev_a' });
    assert.strictEqual(gone.error.body.error, 'phone_not_found');
    assert.strictEqual((await phoneOf(db, '202', 'r2')).deviceId, 'dev_b', 'the first phone without ?device=');
    const taken = async () => (await store.resolvePhone(db, { citizenId: '202', robloxId: 'r2', deviceId: 'dev_a' })).phone;
    let bob = await taken();
    assert.strictEqual(bob.locked, true);
    const state = (await store.getState(db, bob)).body;
    assert.deepStrictEqual([state.locked, state.contacts, state.phoneNumber], [true, [], '555-0101']);
    assert.strictEqual((await store.listContacts(db, bob)).body.error, 'passcode_required');
    assert.strictEqual((await store.setPasscode(db, bob, { passcode: '1111' })).status, 423);
    assert.strictEqual((await store.lookupNumber(db, '555-0101')).body.citizenId, '202');

    assert.strictEqual((await store.verifyPasscode(db, bob, { passcode: '0000' })).body.valid, false);
    assert.strictEqual((await taken()).locked, true);
    await store.verifyPasscode(db, bob, { passcode: '4321' });
    bob = await taken();
    assert.strictEqual(bob.locked, false);
    assert.strictEqual((await store.listContacts(db, bob)).body.contacts[0].name, 'Mom');

    // A new code locks everyone else out again; the first owner stays in.
    await store.changePasscode(db, bob, { currentPasscode: '4321', newPasscode: '5555' });
    assert.deepStrictEqual(db.docs('devices')[0].unlockedBy, { 202: true });
    await store.disablePasscode(db, bob, { passcode: '5555' });
    assert.strictEqual((await taken()).locked, false);
    console.log('✓ A phone follows its item and stays locked until the code is entered');
  }

  // A phone item with no SIM (given by staff or a role) gets its own number
  {
    const db = freshDb();
    db.docs('inventories').find((i) => i.citizenId === '101').items[1] = { name: 'phone', count: 1 };
    const first = await phoneOf(db);
    assert.strictEqual(first.deviceId, 'dev_a');
    const made = db.docs('devices')[2];
    assert.match(made.phoneNumber, /^555-1\d{5}$/);
    assert.strictEqual(made.originalOwnerCitizenId, '101');
    const second = await store.resolvePhone(db, { citizenId: '101', robloxId: 'r1', deviceId: made.deviceId });
    assert.strictEqual(second.phone.phoneNumber, made.phoneNumber);
    assert.strictEqual(db.docs('devices').length, 3, 'made once');
    assert.strictEqual((await store.lookupNumber(db, made.phoneNumber)).body.citizenId, '101');
    console.log('✓ A blank phone gets a number once');
  }

  // An old phone whose item lost its ID keeps the number and data
  {
    const db = freshDb();
    db.docs('inventories').find((i) => i.citizenId === '101').items[0] = { name: 'phone', count: 1 };
    const adopted = await phoneOf(db);
    assert.deepStrictEqual([adopted.deviceId, adopted.phoneNumber], ['dev_a', '555-0101']);
    assert.strictEqual(db.docs('devices').length, 2);
    console.log('✓ A phone item without an ID takes the unclaimed record');
  }

  // A deleted character's unlocks are dropped; what it owned stays on record
  {
    const db = freshDb();
    db.docs('devices')[1].unlockedBy = { 101: true, 303: true };
    await store.forgetCitizen(db, '101');
    assert.strictEqual(db.docs('devices')[0].originalOwnerCitizenId, '101');
    assert.deepStrictEqual(db.docs('devices')[1].unlockedBy, { 303: true });
    const sim = await store.createDevice(db, '101');
    assert.match(sim.phoneNumber, /^555-1\d{5}$/);
    console.log('✓ Deleting a character clears its unlocks');
  }

  // A granted phone can be named by the app straight away
  {
    const db = freshDb();
    const { grantItem } = require('../src/services/items');
    const granted = await grantItem(db, {
      citizenId: '101',
      body: { itemId: 'phone', amount: 1, reason: 'test' },
      actor: { accountId: 'staff', roblox: { id: 'r9' } },
      allowed: async () => true,
    });
    assert.strictEqual(granted.status, 200, JSON.stringify(granted.body));
    const phones = granted.body.items.filter((i) => i?.name === 'phone');
    assert.strictEqual(phones.length, 2);
    assert.ok(phones.every((i) => i.metadata.deviceId), 'every phone item has an ID');
    console.log('✓ A granted phone gets its ID at once');
  }

  // An old `slots` document keeps a stale copy after the phone is given away
  {
    const db = freshDb();
    const old = db.docs('inventories').find((i) => i.citizenId === '101');
    const slots = old.items;
    old.items = Array(24).fill(null);
    old.slots = slots;
    db.docs('inventories').find((i) => i.citizenId === '202').items[1] = slots[0];
    assert.strictEqual((await store.lookupNumber(db, '555-0101')).body.citizenId, '202');
    console.log('✓ A stale slots copy is not a holder');
  }

  console.log('--- All phone tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Phone tests failed:', err);
  process.exit(1);
});
