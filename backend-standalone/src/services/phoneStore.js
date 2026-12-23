// ============================================================
// Night Town API - Phone persistence
// Saved phone state lives in `phone_data`, one document per device and
// namespace, written with an optimistic revision. Contacts and notes are two
// more namespaces holding bounded lists. The passcode stays on the device's
// own `devices` document. Every call works on a phone resolved for a
// character the caller owns (resolvePhone).
// ============================================================

const crypto = require('node:crypto');

const PHONE_DATA = 'phone_data';
const DEVICES = 'devices';

// The namespaces the phone bundle saves through device:save.
const NAMESPACES = ['settings', 'apps', 'notifications', 'alarms', 'games', 'media', 'widgets', 'appAuth', 'citywarn'];
const CONTACTS = 'contacts';
const NOTES = 'notes';

const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_PAYLOAD_DEPTH = 32;
const MAX_CONTACTS = 500;
const MAX_NOTES = 500;
const MAX_LIST_RETRIES = 5;

const PASSCODE_PATTERN = /^\d{4,6}$/;
const MAX_PASSCODE_FAILURES = 5;
const PASSCODE_LOCK_MS = 30_000;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const NUMBER_PATTERN = /^[0-9-]{1,20}$/;

const fail = (status, error, message, extra = {}) => ({ status, body: { success: false, error, message, ...extra } });
const ok = (body = {}) => ({ status: 200, body: { success: true, ...body } });

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const CONTROL_CHARS_KEEP_LINES = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

/** A single-line string, trimmed, or null when it is not a string or too long. */
function lineField(value, max) {
  if (typeof value !== 'string') return null;
  const clean = value.replace(CONTROL_CHARS, ' ').trim();
  return clean.length <= max ? clean : null;
}

/** A multi-line string (newlines kept), or null when it is not a string or too long. */
function textField(value, max) {
  if (typeof value !== 'string') return null;
  const clean = value.replace(CONTROL_CHARS_KEEP_LINES, '');
  return clean.length <= max ? clean : null;
}

// ------------------------------------------------------------
// Ownership
// ------------------------------------------------------------

/** A number no phone has yet. Citizen IDs are reused, so it never comes from one. */
async function freeNumber(db) {
  for (let attempt = 0; attempt < MAX_LIST_RETRIES; attempt += 1) {
    const number = `555-1${crypto.randomInt(10_000, 100_000)}`;
    if (!(await db.collection(DEVICES).findOne({ phoneNumber: number }))) return number;
  }
  throw new Error('no free phone number');
}

/** Stores a new phone's `devices` record; returns { deviceId, imei, phoneNumber }. */
async function createDevice(db, citizenId) {
  for (let attempt = 0; attempt < MAX_LIST_RETRIES; attempt += 1) {
    const sim = {
      deviceId: newId('dev'),
      imei: `35${crypto.randomInt(1e12, 1e13 - 1)}`,
      phoneNumber: await freeNumber(db),
    };
    try {
      await db
        .collection(DEVICES)
        .insertOne({ _id: sim.deviceId, ...sim, originalOwnerCitizenId: citizenId, passcode: null, createdAt: new Date() });
      return sim;
    } catch (err) {
      // Another request took the number between the check and the insert.
      if (err.code !== 11000) throw err;
    }
  }
  throw new Error('could not create a phone record');
}

async function phoneFromInventory(db, citizenId) {
  const inventory = await db.collection('inventories').findOne({
    $or: [{ citizenId }, { characterCitizenId: citizenId }],
  });
  const items = Array.isArray(inventory?.items) ? inventory.items : [];
  const phone = items.find((item) => item?.name === 'phone' && typeof item.metadata?.deviceId === 'string');
  if (!phone) return null;
  return { deviceId: phone.metadata.deviceId, imei: phone.metadata.imei, phoneNumber: phone.metadata.phoneNumber };
}

/**
 * The phone of character `citizenId` when `robloxId` owns that character:
 * its `devices` document (originalOwnerCitizenId), else the phone item in the
 * character's inventory. Returns { phone } or { error }.
 */
async function resolvePhone(db, { citizenId, robloxId }) {
  const id = typeof citizenId === 'string' ? citizenId.trim() : '';
  if (!/^\d{1,9}$/.test(id) || !robloxId) {
    return { error: fail(403, 'citizen_not_owned', 'This character does not belong to your account.') };
  }
  const character = await db
    .collection('characters')
    .findOne({ citizenId: id, robloxId: String(robloxId) }, { projection: { citizenId: 1, name: 1 } });
  if (!character) return { error: fail(403, 'citizen_not_owned', 'This character does not belong to your account.') };

  const device = await db.collection(DEVICES).findOne({ originalOwnerCitizenId: id });
  if (device) {
    return {
      phone: {
        citizenId: id,
        deviceId: String(device.deviceId ?? device._id),
        deviceDocId: device._id,
        imei: device.imei ?? null,
        phoneNumber: device.phoneNumber ?? null,
      },
    };
  }

  const fromItem = await phoneFromInventory(db, id);
  if (!fromItem) return { error: fail(404, 'phone_not_found', 'This character has no phone.') };
  return {
    phone: {
      citizenId: id,
      deviceId: fromItem.deviceId,
      deviceDocId: null,
      imei: fromItem.imei ?? null,
      phoneNumber: fromItem.phoneNumber ?? null,
    },
  };
}

// ------------------------------------------------------------
// Namespaces
// ------------------------------------------------------------

/** Rejects keys Mongo treats as operators and nesting deeper than any phone payload uses. */
function payloadShapeError(value, depth = 0) {
  if (depth > MAX_PAYLOAD_DEPTH) return 'The payload is nested too deeply.';
  if (Array.isArray(value)) {
    for (const item of value) {
      const err = payloadShapeError(item, depth + 1);
      if (err) return err;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key.startsWith('$') || key.includes('\u0000')) return 'The payload has an invalid key.';
      const err = payloadShapeError(item, depth + 1);
      if (err) return err;
    }
  }
  return null;
}

function validatePayload(payload) {
  if (payload === null || typeof payload !== 'object') {
    return fail(400, 'invalid_payload', 'The payload must be a JSON object or array.');
  }
  const size = Buffer.byteLength(JSON.stringify(payload), 'utf8');
  if (size > MAX_PAYLOAD_BYTES) {
    return fail(400, 'payload_too_large', `The payload must be at most ${MAX_PAYLOAD_BYTES} bytes.`);
  }
  const shapeError = payloadShapeError(payload);
  return shapeError ? fail(400, 'invalid_payload', shapeError) : null;
}

/**
 * Writes `payload` if the stored revision still equals `revision` (0: no
 * document yet). Returns { revision } on success or { conflict: current }.
 */
async function writeNamespace(db, phone, namespace, payload, revision) {
  const collection = db.collection(PHONE_DATA);
  const now = new Date();
  if (revision === 0) {
    try {
      const result = await collection.updateOne(
        { deviceId: phone.deviceId, namespace },
        { $setOnInsert: { citizenId: phone.citizenId, payload, revision: 1, createdAt: now, updatedAt: now } },
        { upsert: true }
      );
      if (result.upsertedCount === 1) return { revision: 1 };
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  } else {
    const updated = await collection.findOneAndUpdate(
      { deviceId: phone.deviceId, namespace, revision },
      { $set: { citizenId: phone.citizenId, payload, updatedAt: now }, $inc: { revision: 1 } },
      { returnDocument: 'after' }
    );
    if (updated) return { revision: updated.revision };
  }
  const current = await collection.findOne({ deviceId: phone.deviceId, namespace });
  return { conflict: current?.revision ?? 0 };
}

const conflictResult = (revision) =>
  fail(409, 'revision_conflict', 'The phone data changed elsewhere; reload it first.', { revision });

async function saveNamespace(db, phone, namespace, { payload, revision } = {}) {
  if (!NAMESPACES.includes(namespace)) return fail(400, 'invalid_namespace', 'Unknown phone data namespace.');
  if (!Number.isInteger(revision) || revision < 0) {
    return fail(400, 'invalid_revision', 'The revision must be a whole number from 0.');
  }
  const invalid = validatePayload(payload);
  if (invalid) return invalid;

  const result = await writeNamespace(db, phone, namespace, payload, revision);
  if (result.conflict !== undefined) return conflictResult(result.conflict);
  return ok({ namespace, revision: result.revision });
}

async function getState(db, phone) {
  const docs = await db.collection(PHONE_DATA).find({ deviceId: phone.deviceId }).toArray();
  const namespaces = {};
  let contacts = [];
  let notes = [];
  for (const doc of docs) {
    if (doc.namespace === CONTACTS) contacts = Array.isArray(doc.payload) ? doc.payload : [];
    else if (doc.namespace === NOTES) notes = Array.isArray(doc.payload) ? doc.payload : [];
    else if (NAMESPACES.includes(doc.namespace)) namespaces[doc.namespace] = { payload: doc.payload, revision: doc.revision };
  }
  const device = phone.deviceDocId == null ? null : await db.collection(DEVICES).findOne({ _id: phone.deviceDocId });
  return ok({
    deviceId: phone.deviceId,
    imei: phone.imei,
    phoneNumber: phone.phoneNumber,
    namespaces,
    contacts,
    notes,
    security: securityOf(device),
  });
}

// ------------------------------------------------------------
// Lists (contacts, notes)
// ------------------------------------------------------------

async function readList(db, phone, namespace) {
  const doc = await db.collection(PHONE_DATA).findOne({ deviceId: phone.deviceId, namespace });
  return { list: Array.isArray(doc?.payload) ? doc.payload : [], revision: doc?.revision ?? 0 };
}

/**
 * Applies `change(list)` with a compare-and-set on the namespace revision,
 * retrying when another request wrote in between. `change` returns
 * { list } or { error }.
 */
async function updateList(db, phone, namespace, change) {
  for (let attempt = 0; attempt < MAX_LIST_RETRIES; attempt += 1) {
    const { list, revision } = await readList(db, phone, namespace);
    const next = change(list.map((item) => ({ ...item })));
    if (next.error) return next.error;
    const result = await writeNamespace(db, phone, namespace, next.list, revision);
    if (result.revision !== undefined) return ok({ [namespace]: next.list });
  }
  return fail(409, 'busy', 'The list is being changed elsewhere; try again.');
}

function validateContact(input, existing) {
  const contact = existing ? { ...existing } : { favorite: false, organization: '', email: '', notes: '' };

  if (input.name !== undefined || !existing) {
    const name = lineField(input.name, 40);
    if (!name) return { error: fail(400, 'invalid_name', 'The name must be 1 to 40 characters.') };
    contact.name = name;
  }
  const rawNumber = input.number ?? input.phoneNumber;
  if (rawNumber !== undefined || !existing) {
    const number = typeof rawNumber === 'string' ? rawNumber.trim() : '';
    if (!NUMBER_PATTERN.test(number) || !/\d/.test(number)) {
      return { error: fail(400, 'invalid_number', 'The number must be up to 20 digits or dashes.') };
    }
    contact.number = number;
  }
  if (input.favorite !== undefined) {
    if (typeof input.favorite !== 'boolean') return { error: fail(400, 'invalid_favorite', 'Favorite must be true or false.') };
    contact.favorite = input.favorite;
  }
  const optional = [
    ['organization', 60, lineField],
    ['email', 100, lineField],
    ['notes', 500, textField],
  ];
  for (const [field, max, read] of optional) {
    if (input[field] === undefined) continue;
    const value = read(input[field], max);
    if (value === null) return { error: fail(400, `invalid_${field}`, `The ${field} must be text of at most ${max} characters.`) };
    contact[field] = value;
  }
  return { contact };
}

async function listContacts(db, phone) {
  const { list } = await readList(db, phone, CONTACTS);
  return ok({ contacts: list });
}

/** Creates a contact (no id) or changes the fields given of an existing one. */
function saveContact(db, phone, input = {}) {
  if (input.id !== undefined && (typeof input.id !== 'string' || !ID_PATTERN.test(input.id))) {
    return fail(400, 'invalid_id', 'Invalid contact ID.');
  }
  return updateList(db, phone, CONTACTS, (list) => {
    const index = input.id === undefined ? -1 : list.findIndex((c) => c.id === input.id);
    if (input.id !== undefined && index === -1) return { error: fail(404, 'contact_not_found', 'Contact not found.') };
    if (index === -1 && list.length >= MAX_CONTACTS) {
      return { error: fail(400, 'too_many_contacts', `A phone holds at most ${MAX_CONTACTS} contacts.`) };
    }
    const { contact, error } = validateContact(input, index === -1 ? null : list[index]);
    if (error) return { error };
    const now = Date.now();
    if (index === -1) list.push({ ...contact, id: newId('contact'), createdAt: now, updatedAt: now });
    else list[index] = { ...contact, updatedAt: now };
    return { list };
  });
}

function deleteFromList(db, phone, namespace, id, notFound) {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return fail(400, 'invalid_id', 'Invalid ID.');
  return updateList(db, phone, namespace, (list) => {
    const next = list.filter((item) => item.id !== id);
    return next.length === list.length ? { error: fail(404, notFound, 'Not found.') } : { list: next };
  });
}

const deleteContact = (db, phone, id) => deleteFromList(db, phone, CONTACTS, id, 'contact_not_found');

function validateNote(input, existing) {
  const note = existing ? { ...existing } : { title: '', body: '', pinned: false };
  if (input.title !== undefined) {
    const title = lineField(input.title, 100);
    if (title === null) return { error: fail(400, 'invalid_title', 'The title must be at most 100 characters.') };
    note.title = title;
  }
  if (input.body !== undefined) {
    const body = textField(input.body, 10_000);
    if (body === null) return { error: fail(400, 'invalid_body', 'The note must be at most 10000 characters.') };
    note.body = body;
  }
  if (input.pinned !== undefined) {
    if (typeof input.pinned !== 'boolean') return { error: fail(400, 'invalid_pinned', 'Pinned must be true or false.') };
    note.pinned = input.pinned;
  }
  return { note };
}

async function listNotes(db, phone) {
  const { list } = await readList(db, phone, NOTES);
  return ok({ notes: list });
}

/** Creates or updates a note; the phone picks the ID of a new note itself. */
function saveNote(db, phone, input = {}) {
  if (input.id !== undefined && (typeof input.id !== 'string' || !ID_PATTERN.test(input.id))) {
    return fail(400, 'invalid_id', 'Invalid note ID.');
  }
  return updateList(db, phone, NOTES, (list) => {
    const index = input.id === undefined ? -1 : list.findIndex((n) => n.id === input.id);
    if (index === -1 && list.length >= MAX_NOTES) {
      return { error: fail(400, 'too_many_notes', `A phone holds at most ${MAX_NOTES} notes.`) };
    }
    const { note, error } = validateNote(input, index === -1 ? null : list[index]);
    if (error) return { error };
    const now = Date.now();
    if (index === -1) {
      list.unshift({ ...note, id: input.id ?? newId('note'), revision: 1, createdAt: now, updatedAt: now });
    } else {
      list[index] = { ...note, revision: (Number(note.revision) || 0) + 1, updatedAt: now };
    }
    return { list };
  });
}

const deleteNote = (db, phone, id) => deleteFromList(db, phone, NOTES, id, 'note_not_found');

// ------------------------------------------------------------
// Passcode (devices.passcode)
// ------------------------------------------------------------

// Characters are created with passcode = bank PIN but no lock, so only
// `passcodeEnabled` turns the lock screen on.
function securityOf(device) {
  const enabled = device?.passcodeEnabled === true && typeof device.passcode === 'string';
  const lockedUntil = device?.passcodeLockedUntil instanceof Date ? device.passcodeLockedUntil.getTime() : 0;
  return {
    enabled,
    length: enabled ? device.passcode.length : null,
    lockedUntil: lockedUntil > Date.now() ? Math.ceil(lockedUntil / 1000) : 0,
  };
}

function samePasscode(stored, given) {
  if (typeof stored !== 'string' || typeof given !== 'string' || stored.length !== given.length) return false;
  return crypto.timingSafeEqual(Buffer.from(stored), Buffer.from(given));
}

async function loadDevice(db, phone) {
  if (phone.deviceDocId == null) return { error: fail(404, 'device_not_found', 'This phone has no device record.') };
  const device = await db.collection(DEVICES).findOne({ _id: phone.deviceDocId });
  return device ? { device } : { error: fail(404, 'device_not_found', 'This phone has no device record.') };
}

/**
 * Checks `passcode` against the enabled passcode, counting failures: after
 * MAX_PASSCODE_FAILURES wrong tries the phone is locked for PASSCODE_LOCK_MS.
 * Returns { device } when it matches, otherwise { error }.
 */
async function checkPasscode(db, device, passcode) {
  if (!securityOf(device).enabled) return { error: fail(409, 'passcode_not_set', 'This phone has no passcode.') };
  const devices = db.collection(DEVICES);
  const lockedUntil = device.passcodeLockedUntil instanceof Date ? device.passcodeLockedUntil.getTime() : 0;
  if (lockedUntil > Date.now()) {
    const retryAfter = Math.ceil((lockedUntil - Date.now()) / 1000);
    return { error: fail(423, 'passcode_locked', 'Too many wrong passcodes; wait and try again.', { retryAfter }) };
  }

  if (samePasscode(device.passcode, passcode)) {
    if (device.passcodeFailures) {
      await devices.updateOne({ _id: device._id }, { $set: { passcodeFailures: 0, updatedAt: new Date() } });
    }
    return { device };
  }

  const counted = await devices.findOneAndUpdate(
    { _id: device._id },
    { $inc: { passcodeFailures: 1 }, $set: { updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if ((counted?.passcodeFailures ?? 0) >= MAX_PASSCODE_FAILURES) {
    const until = new Date(Date.now() + PASSCODE_LOCK_MS);
    await devices.updateOne(
      { _id: device._id },
      { $set: { passcodeFailures: 0, passcodeLockedUntil: until, updatedAt: new Date() } }
    );
    return {
      error: fail(423, 'passcode_locked', 'Too many wrong passcodes; wait and try again.', {
        retryAfter: Math.ceil(PASSCODE_LOCK_MS / 1000),
      }),
    };
  }
  return { error: fail(403, 'incorrect_passcode', 'The passcode is wrong.') };
}

const invalidPasscode = () => fail(400, 'invalid_passcode', 'The passcode must be 4 to 6 digits.');

async function storePasscode(db, device, passcode) {
  await db.collection(DEVICES).updateOne(
    { _id: device._id },
    { $set: { passcode, passcodeEnabled: true, passcodeFailures: 0, updatedAt: new Date() } }
  );
  return ok({ security: securityOf({ ...device, passcode, passcodeEnabled: true }) });
}

async function setPasscode(db, phone, { passcode } = {}) {
  if (typeof passcode !== 'string' || !PASSCODE_PATTERN.test(passcode)) return invalidPasscode();
  const { device, error } = await loadDevice(db, phone);
  if (error) return error;
  if (securityOf(device).enabled) return fail(409, 'passcode_already_set', 'Change the current passcode instead.');
  return storePasscode(db, device, passcode);
}

async function changePasscode(db, phone, { currentPasscode, newPasscode } = {}) {
  if (typeof newPasscode !== 'string' || !PASSCODE_PATTERN.test(newPasscode)) return invalidPasscode();
  if (typeof currentPasscode !== 'string') return invalidPasscode();
  const loaded = await loadDevice(db, phone);
  if (loaded.error) return loaded.error;
  const checked = await checkPasscode(db, loaded.device, currentPasscode);
  if (checked.error) return checked.error;
  return storePasscode(db, checked.device, newPasscode);
}

async function disablePasscode(db, phone, { passcode } = {}) {
  if (typeof passcode !== 'string') return invalidPasscode();
  const loaded = await loadDevice(db, phone);
  if (loaded.error) return loaded.error;
  const checked = await checkPasscode(db, loaded.device, passcode);
  if (checked.error) return checked.error;
  await db.collection(DEVICES).updateOne(
    { _id: checked.device._id },
    { $set: { passcodeEnabled: false, passcodeFailures: 0, updatedAt: new Date() }, $unset: { passcode: '' } }
  );
  return ok({ security: securityOf(null) });
}

/** { valid } for a passcode; a wrong one counts towards the lockout. */
async function verifyPasscode(db, phone, { passcode } = {}) {
  if (typeof passcode !== 'string') return invalidPasscode();
  const loaded = await loadDevice(db, phone);
  if (loaded.error) return loaded.error;
  const checked = await checkPasscode(db, loaded.device, passcode);
  if (!checked.error) return ok({ valid: true, security: securityOf(checked.device) });
  if (checked.error.body.error === 'incorrect_passcode') return ok({ valid: false });
  return checked.error;
}

// ------------------------------------------------------------
// Directory
// ------------------------------------------------------------

/** The citizen ID behind a phone number, for bank transfers by number. */
async function lookupNumber(db, number) {
  const raw = typeof number === 'string' ? number.trim() : '';
  if (!NUMBER_PATTERN.test(raw)) return fail(400, 'invalid_number', 'The number must be up to 20 digits or dashes.');
  const digits = raw.replace(/\D/g, '');
  if (!digits) return fail(400, 'invalid_number', 'The number must be up to 20 digits or dashes.');
  // Numbers are stored as "555-0xxxx"; the phone sends digits only.
  const candidates = [...new Set([raw, digits, `${digits.slice(0, 3)}-${digits.slice(3)}`])];
  const device = await db
    .collection(DEVICES)
    .findOne({ phoneNumber: { $in: candidates }, originalOwnerCitizenId: { $exists: true } });
  if (!device) return fail(404, 'number_not_found', 'No phone has that number.');
  return ok({ citizenId: String(device.originalOwnerCitizenId) });
}

module.exports = {
  createDevice,
  PHONE_DATA,
  NAMESPACES,
  MAX_PAYLOAD_BYTES,
  MAX_CONTACTS,
  MAX_NOTES,
  MAX_PASSCODE_FAILURES,
  resolvePhone,
  getState,
  saveNamespace,
  listContacts,
  saveContact,
  deleteContact,
  listNotes,
  saveNote,
  deleteNote,
  setPasscode,
  changePasscode,
  disablePasscode,
  verifyPasscode,
  lookupNumber,
};
