// ============================================================
// Night Town API - MDT store
// Answers the compiled MDT bundle's `{ event, data }` actions. Every event
// needs a police character on the caller's account; that character is the
// officer recorded on everything written. Responses use the field names the
// bundle reads. Records are never physically deleted.
// ============================================================

const { currentConfig } = require('./permissions/store');
const { effectivePermissions, hasPermission, covers, jobOf } = require('./permissions/engine');
const crypto = require('node:crypto');
const { isPoliceJob } = require('../middleware/auth');
const { issueFine } = require('./fines');
const roster = require('./mdtRoster');
const dispatch = require('./dispatch');
const impound = require('./mdtImpound');
const court = require('./courtStore');
const charges = require('./mdtCharges');
const jail = require('./jail');

const REPORTS = 'mdt_reports';
const BOLOS = 'mdt_bolos';
const WARRANTS = 'mdt_warrants';
const JAIL_RECORDS = 'mdt_jail_records';

const SEARCH_LIMIT = 20;
const LIST_LIMIT = 100;
const MAX_ITEMS = 50;
const MAX_TITLE = 150;
const MAX_CONTENT = 20000;
const MAX_NOTES = 2000;
const MAX_JAIL_MONTHS = 1000;
const DUPLICATE_KEY_ERROR = 11000;

const REPORT_TYPES = ['Incident Report', 'Traffic Report', 'Investigation Report', 'Arrest Report', 'Evidence Report'];
const VICTIM_TYPES = ['Primary', 'Secondary', 'Witness', 'Complainant', 'Victim'];
const BOLO_TYPES = ['citizen', 'vehicle', 'weapon', 'property', 'other'];
const BOLO_STATUSES = ['active', 'resolved'];
const VEHICLE_STATE = { out: 0, stored: 1, impounded: 2 };

const CITIZEN_ID = /^\d{1,9}$/;
const REPORT_ID = /^\d{1,12}$/;
const BOLO_ID = /^bolo_[a-f0-9]{12}$/;
const WARRANT_ID = /^war_[a-f0-9]{12}$/;
const PLATE = /^[A-Z0-9 -]{1,12}$/i;

// Characters are other players' records: only these fields ever leave the
// database (never PINs, IBAN, robloxId, balances or inventory).
const CITIZEN_PROJECTION = {
  citizenId: 1,
  name: 1,
  firstName: 1,
  lastName: 1,
  dateOfBirth: 1,
  gender: 1,
  phone: 1,
  phoneNumber: 1,
  job: 1,
};

const ok = (body) => ({ status: 200, body });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const badInput = (message) => fail(400, 'invalid_input', message);

class InputError extends Error {}

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const isControl = (ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127;

function replaceControls(text, replacement, keep = '') {
  return Array.from(text, (ch) => (isControl(ch) && !keep.includes(ch) ? replacement : ch)).join('');
}

/** Single-line text: control characters become spaces. */
function cleanText(value, max) {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  if (typeof value !== 'string') return '';
  return replaceControls(value, ' ').trim().slice(0, max);
}

/** Multi-line text keeps tabs and line breaks. */
function cleanMultiline(value) {
  return replaceControls(value, '', '\t\n\r');
}

function requireText(value, max, field) {
  if (value != null && typeof value !== 'string' && typeof value !== 'number') throw new InputError(`${field} must be text.`);
  if (typeof value === 'string' && value.trim().length > max) throw new InputError(`${field} must be at most ${max} characters.`);
  return cleanText(value, max);
}

function requireId(value, pattern, field) {
  const id = cleanText(value, 40);
  if (!pattern.test(id)) throw new InputError(`A valid ${field} is required.`);
  return id;
}

function optionalId(value, pattern, field) {
  if (value == null || value === '') return null;
  return requireId(value, pattern, field);
}

function requireList(value, field) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new InputError(`${field} must be a list.`);
  if (value.length > MAX_ITEMS) throw new InputError(`${field} can hold at most ${MAX_ITEMS} items.`);
  if (!value.every((item) => isPlainObject(item) || typeof item === 'string')) {
    throw new InputError(`${field} contains an invalid item.`);
  }
  return value;
}

function requireInt(value, min, max, field) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new InputError(`${field} must be a whole number from ${min} to ${max}.`);
  }
  return number;
}

const optionalInt = (value, min, max, field, fallback) =>
  (value == null || value === '' ? fallback : requireInt(value, min, max, field));

function randomHex(bytes = 6) {
  return crypto.randomBytes(bytes).toString('hex');
}

// The bundle turns report IDs into numbers (`Number(reportId)`), so they are digits.
function newReportId() {
  return String(100000000 + (crypto.randomBytes(4).readUInt32BE(0) % 900000000));
}

const toMs = (date) => (date instanceof Date ? date.getTime() : date ? new Date(date).getTime() || null : null);

function officerSummary(officer) {
  return {
    robloxId: String(officer.robloxId),
    citizenId: String(officer.citizenId),
    name: displayName(officer) || 'Officer',
  };
}

function nameParts(character) {
  const full = cleanText(character.name, 80);
  const first = cleanText(character.firstName, 40) || full.split(' ')[0] || '';
  const last = cleanText(character.lastName, 40) || full.split(' ').slice(1).join(' ');
  return { first, last };
}

function displayName(character) {
  const { first, last } = nameParts(character);
  return `${first} ${last}`.trim();
}

/** The account's police characters, lowest grade first. */
async function policeCharacters(db, robloxId) {
  const characters = await db
    .collection('characters')
    .find({ robloxId }, { projection: { ...CITIZEN_PROJECTION, robloxId: 1 } })
    .toArray();
  return characters.filter((c) => isPoliceJob(c.job)).sort((a, b) => (Number(a.job?.grade) || 0) - (Number(b.job?.grade) || 0));
}

// ------------------------------------------------------------ citizens

function citizenSummary(character) {
  const cid = String(character.citizenId);
  const { first, last } = nameParts(character);
  return {
    id: cid,
    cid,
    citizenid: cid,
    firstName: first,
    lastName: last,
    firstname: first,
    lastname: last,
    fullName: `${first} ${last}`.trim(),
    phone: cleanText(character.phoneNumber || character.phone, 20),
    gender: cleanText(character.gender, 20),
    dob: cleanText(character.dateOfBirth, 20),
    image: '',
    fingerprint: '',
    dna: '',
    tags: [],
    flags: [],
  };
}

async function searchCitizens(db, officer, data) {
  const query = requireText(data.query, 60, 'Search');
  if (!query) return ok([]);
  const pattern = { $regex: escapeRegex(query), $options: 'i' };
  const characters = await db
    .collection('characters')
    .find({ $or: [{ name: pattern }, { firstName: pattern }, { lastName: pattern }, { citizenId: pattern }] }, { projection: CITIZEN_PROJECTION })
    .limit(SEARCH_LIMIT)
    .toArray();
  return ok(characters.map(citizenSummary));
}

/** Vehicle, arrest, warrant and BOLO counts for many citizens in four queries. */
async function citizenRecords(db, citizenIds) {
  const [vehicles, jail, warrants, bolos] = await Promise.all([
    db.collection('vehicles').find({ ownerCitizenId: { $in: citizenIds } }, { projection: { ownerCitizenId: 1 } }).toArray(),
    db.collection(JAIL_RECORDS).find({ citizenId: { $in: citizenIds } }, { projection: { citizenId: 1 } }).toArray(),
    db.collection(WARRANTS).find({ citizenId: { $in: citizenIds }, status: 'ACTIVE' }, { projection: { citizenId: 1 } }).toArray(),
    db.collection(BOLOS).find({ type: 'citizen', subjectId: { $in: citizenIds }, status: 'active' }, { projection: { subjectId: 1 } }).toArray(),
  ]);
  const count = (docs, key) => docs.reduce((map, d) => map.set(d[key], (map.get(d[key]) || 0) + 1), new Map());
  return {
    vehicles: count(vehicles, 'ownerCitizenId'),
    arrests: count(jail, 'citizenId'),
    warrants: count(warrants, 'citizenId'),
    bolos: count(bolos, 'subjectId'),
  };
}

function withRecords(summary, records) {
  const id = summary.citizenid;
  const flags = [];
  if (records.warrants.get(id)) flags.push('Active Warrant');
  if (records.bolos.get(id)) flags.push('Active Bolo');
  return {
    ...summary,
    flags,
    properties: 0,
    vehicles: records.vehicles.get(id) || 0,
    arrests: records.arrests.get(id) || 0,
  };
}

async function getCitizens(db) {
  const characters = await db
    .collection('characters')
    .find({}, { projection: CITIZEN_PROJECTION })
    .sort({ citizenId: 1 })
    .limit(LIST_LIMIT)
    .toArray();
  const records = await citizenRecords(db, characters.map((c) => String(c.citizenId)));
  return ok(characters.map((c) => withRecords(citizenSummary(c), records)));
}

async function getCitizen(db, officer, data) {
  const citizenId = requireId(data.citizenid ?? data.citizenId, CITIZEN_ID, 'citizen ID');
  const character = await db.collection('characters').findOne({ citizenId }, { projection: CITIZEN_PROJECTION });
  if (!character) return fail(404, 'citizen_not_found', 'No citizen has that ID.');
  // Kept out of CITIZEN_PROJECTION: only the full profile shows these.
  const extra = await db.collection('characters').findOne({ citizenId }, { projection: { robloxId: 1, mdtNotes: 1, licences: 1 } });
  const account = extra.robloxId ? await db.collection('accounts').findOne({ 'roblox.id': String(extra.robloxId) }) : null;

  const [records, warrants, bolos, vehicles, reports] = await Promise.all([
    citizenRecords(db, [citizenId]),
    db.collection(WARRANTS).find({ citizenId, status: 'ACTIVE' }).sort({ createdAt: -1 }).limit(LIST_LIMIT).toArray(),
    db.collection(BOLOS).find({ type: 'citizen', subjectId: citizenId, status: 'active' }).sort({ createdAt: -1 }).limit(LIST_LIMIT).toArray(),
    db.collection('vehicles').find({ ownerCitizenId: citizenId }).limit(LIST_LIMIT).toArray(),
    db.collection(REPORTS).find({ 'suspects.citizenId': citizenId, status: { $ne: 'deleted' } }).sort({ createdAt: -1 }).limit(LIST_LIMIT).toArray(),
  ]);
  const jobLabel = cleanText(character.job && typeof character.job === 'object' ? character.job.label : character.job, 60);

  return ok({
    success: true,
    profile: {
      ...withRecords(citizenSummary(character), records),
      // Notes are about the citizen, not for them: never shown on your own.
      notes: isOwn(officer, extra) ? '' : extra.mdtNotes?.text || '',
      // A character with no record holds a valid driver licence. The weapon
      // licence is a Discord role, so the MDT only reads it.
      licenses: {
        driver: extra.licences?.driver?.valid !== false,
        weapon: Boolean(account?.discordSync?.licences?.includes('weapon')),
      },
      customLicenses: [],
      occupations: jobLabel ? [jobLabel] : [],
      activeWarrants: warrants.map(warrantView),
      activeBolos: bolos.map((b) => boloView(b)),
      ownedVehicles: vehicles.map((v) => ({ plate: v.plate, vehicle: v.label || v.model || 'Unknown' })),
      propertiesList: [],
      weapons: [],
      evidence: [],
      linkedReports: reports.map((r) => ({ id: r.reportId, title: r.title, type: r.type })),
      gallery: [],
    },
  });
}

/** True when the citizen is one of the officer's own characters. */
const isOwn = (officer, character) => String(character.robloxId) === String(officer.robloxId);

/** Writes one MDT-owned field on a citizen. */
async function setCitizenField(db, citizenId, set) {
  await db.collection('characters').updateOne({ citizenId }, { $set: set });
}

const noCitizen = () => fail(404, 'citizen_not_found', 'No citizen has that ID.');

/** Saves the profile notes. Nothing else on a citizen can be edited here. */
async function updateCitizen(db, officer, data) {
  const citizenId = requireId(data.citizenid ?? data.citizenId, CITIZEN_ID, 'citizen ID');
  if (typeof data.notes !== 'string') return badInput('Notes must be text.');
  const text = cleanMultiline(data.notes).trim();
  if (text.length > MAX_NOTES) return badInput(`Notes must be at most ${MAX_NOTES} characters.`);
  const mdtNotes = { text, updatedBy: officerSummary(officer), updatedAt: new Date() };
  const citizen = await db.collection('characters').findOne({ citizenId }, { projection: { robloxId: 1 } });
  if (!citizen) return noCitizen();
  if (isOwn(officer, citizen)) return fail(400, 'self_notes', 'Officers cannot edit notes about themselves.');
  await setCitizenField(db, citizenId, { mdtNotes });
  return ok({ success: true, message: 'Notes saved.' });
}

async function updateCitizenLicense(db, officer, data) {
  const citizenId = requireId(data.citizenid ?? data.citizenId, CITIZEN_ID, 'citizen ID');
  if (data.license === 'weapon') return fail(400, 'licence_from_discord', 'The weapon licence comes from Discord roles.');
  if (data.license !== 'driver') return badInput('Unknown licence.');
  if (typeof data.enabled !== 'boolean') return badInput('Choose on or off.');
  const citizen = await db.collection('characters').findOne({ citizenId }, { projection: { robloxId: 1 } });
  if (!citizen) return noCitizen();
  if (isOwn(officer, citizen)) {
    return fail(400, 'self_licence', 'Officers cannot change their own licence.');
  }
  const driver = { valid: data.enabled, updatedBy: officerSummary(officer), updatedAt: new Date() };
  await setCitizenField(db, citizenId, { 'licences.driver': driver });
  return ok({ success: true, message: data.enabled ? 'Licence restored.' : 'Licence revoked.' });
}

// ------------------------------------------------------------ vehicles

function vehicleView(vehicle, owner, bolos = []) {
  const label = cleanText(vehicle.label || vehicle.model, 60) || 'Unknown';
  return {
    plate: vehicle.plate,
    label,
    vehicle: label,
    vehicle_label: label,
    model: vehicle.model || '',
    owner: owner.name,
    owner_name: owner.name,
    ownerCitizenId: owner.citizenId,
    class: vehicle.category || '',
    type: vehicle.category || '',
    brand: '',
    image: '',
    points: 0,
    status: vehicle.state === 'impounded' ? 'impounded' : 'valid',
    flags: [],
    stolen: false,
    boloactive: bolos.length > 0,
    bolos: bolos.map((b) => ({ notes: b.notes, reportId: b.reportId, status: b.status })),
    information: '',
    core_state: VEHICLE_STATE[vehicle.state] ?? VEHICLE_STATE.stored,
  };
}

async function ownerNames(db, citizenIds) {
  const owners = await db
    .collection('characters')
    .find({ citizenId: { $in: [...new Set(citizenIds)] } }, { projection: CITIZEN_PROJECTION })
    .toArray();
  return new Map(owners.map((o) => [String(o.citizenId), displayName(o)]));
}

async function viewVehicles(db, docs) {
  const names = await ownerNames(db, docs.map((v) => String(v.ownerCitizenId)));
  return docs.map((v) => vehicleView(v, { name: names.get(String(v.ownerCitizenId)) || 'Unknown', citizenId: v.ownerCitizenId }));
}

async function searchVehicles(db, officer, data) {
  const query = requireText(data.query, 12, 'Search');
  if (!query) return ok([]);
  const plateFilter = { $regex: escapeRegex(query), $options: 'i' };

  const bought = await db.collection('vehicles').find({ plate: plateFilter }).limit(SEARCH_LIMIT).toArray();
  const found = await viewVehicles(db, bought);

  // Vehicles from before the dealership are embedded in old character documents.
  const legacyOwners = await db
    .collection('characters')
    .find({ 'vehicles.plate': plateFilter }, { projection: { ...CITIZEN_PROJECTION, vehicles: 1 } })
    .limit(SEARCH_LIMIT)
    .toArray();
  const lower = query.toLowerCase();
  for (const character of legacyOwners) {
    for (const v of Array.isArray(character.vehicles) ? character.vehicles : []) {
      if (typeof v?.plate === 'string' && v.plate.toLowerCase().includes(lower) && !found.some((f) => f.plate === v.plate)) {
        found.push(vehicleView(v, { name: displayName(character), citizenId: character.citizenId }));
      }
    }
  }
  return ok(found.slice(0, SEARCH_LIMIT));
}

async function getVehicles(db) {
  const docs = await db.collection('vehicles').find({}).sort({ plate: 1 }).limit(LIST_LIMIT).toArray();
  return ok({ success: true, vehicles: await viewVehicles(db, docs), canEditPoints: false });
}

async function getVehicle(db, officer, data) {
  const plate = cleanText(data.plate, 12);
  if (!PLATE.test(plate)) return badInput('A valid plate is required.');
  const doc = await db.collection('vehicles').findOne({ plate });
  if (!doc) return fail(404, 'vehicle_not_found', 'No vehicle has that plate.');
  const [names, bolos] = await Promise.all([
    ownerNames(db, [String(doc.ownerCitizenId)]),
    db.collection(BOLOS).find({ type: 'vehicle', subjectId: plate, status: 'active' }).limit(LIST_LIMIT).toArray(),
  ]);
  const owner = { name: names.get(String(doc.ownerCitizenId)) || 'Unknown', citizenId: doc.ownerCitizenId };
  return ok({
    success: true,
    vehicle: vehicleView(doc, owner, bolos),
    features: { points: false, insurance: false, registration: false },
    canEditPoints: false,
  });
}

// ------------------------------------------------------------ reports

/** The reports that name this vehicle, newest first. */
async function getReportsByPlate(db, officer, data) {
  const plate = cleanText(data.plate, 12);
  if (!PLATE.test(plate)) return badInput('A valid plate is required.');
  const docs = await db
    .collection(REPORTS)
    .find({ 'vehicles.plate': plate, status: { $ne: 'deleted' } })
    .sort({ createdAt: -1 })
    .limit(LIST_LIMIT)
    .toArray();
  return ok({
    success: true,
    reports: docs.map((d) => ({
      id: d.reportId,
      title: d.title,
      type: d.type,
      authorplaintext: d.createdBy?.name || 'Officer',
      datecreated: toMs(d.createdAt),
    })),
  });
}

const person = (item) => (isPlainObject(item) ? item : {});

function parseReport(data) {
  const title = requireText(data.title, MAX_TITLE, 'Title');
  if (!title) throw new InputError('A title is required.');
  const type = data.type == null || data.type === '' ? REPORT_TYPES[0] : String(data.type);
  if (!REPORT_TYPES.includes(type)) throw new InputError('Unknown report type.');
  if (data.content != null && typeof data.content !== 'string') throw new InputError('Content must be text.');
  const content = cleanMultiline(data.content || '');
  if (content.length > MAX_CONTENT) throw new InputError(`Content must be at most ${MAX_CONTENT} characters.`);

  const involved = isPlainObject(data.involved) ? data.involved : data;
  const citizenRef = (value) => optionalId(value, CITIZEN_ID, 'citizen ID');

  return {
    title,
    type,
    content,
    suspects: requireList(involved.suspects, 'Suspects').map(person).map((s) => ({
      citizenId: citizenRef(s.citizenid ?? s.citizenId),
      name: requireText(s.fullName ?? s.name, 80, 'Suspect name'),
      notes: requireText(s.notes, MAX_NOTES, 'Suspect notes'),
      warrantActive: s.warrantActive === true,
    })),
    officers: requireList(involved.officers, 'Officers').map(person).map((o) => ({
      citizenId: citizenRef(o.citizenid ?? o.citizenId),
      name: requireText(o.fullName ?? o.name, 80, 'Officer name'),
      badgeId: requireText(o.badgeId, 20, 'Badge'),
      role: requireText(o.type ?? o.role, 30, 'Officer role'),
      notes: requireText(o.notes, MAX_NOTES, 'Officer notes'),
    })),
    victims: requireList(involved.victims, 'Victims').map(person).map((v) => ({
      citizenId: citizenRef(v.citizenid ?? v.citizenId),
      name: requireText(v.fullName ?? v.name, 80, 'Victim name'),
      type: VICTIM_TYPES.includes(v.type) ? v.type : 'Primary',
      notes: requireText(v.notes, MAX_NOTES, 'Victim notes'),
    })),
    charges: requireList(data.charges, 'Charges').map(person).map((c) => ({
      id: requireText(c.id, 60, 'Charge ID'),
      citizenId: citizenRef(c.citizenid ?? c.citizenId),
      suspectName: requireText(c.suspectName, 80, 'Suspect name'),
      charge: requireText(c.charge, 120, 'Charge'),
      count: optionalInt(c.count, 1, 100, 'Charge count', 1),
      time: optionalInt(c.time, 0, 100000, 'Charge time', 0),
      fine: optionalInt(c.fine, 0, 1_000_000, 'Charge fine', 0),
    })),
    evidence: requireList(data.evidence, 'Evidence').map(person).map((e) => ({
      id: requireText(e.id, 60, 'Evidence ID'),
      title: requireText(e.title, MAX_TITLE, 'Evidence title'),
      type: requireText(e.type, 40, 'Evidence type'),
      serial: requireText(e.serial, 120, 'Evidence serial'),
      notes: requireText(e.notes, MAX_NOTES, 'Evidence notes'),
      images: requireList(e.images, 'Evidence images').slice(0, 10).map((url) => requireText(url, 500, 'Image URL')).filter(Boolean),
    })),
    tags: requireList(data.tags, 'Tags').map((t) => requireText(typeof t === 'string' ? t : t.tag, 40, 'Tag')).filter(Boolean),
    vehicles: requireList(data.vehicles, 'Vehicles').map(person).map((v) => ({
      plate: requireText(v.plate, 12, 'Plate'),
      vehicle_label: requireText(v.vehicle_label ?? v.label, 60, 'Vehicle'),
      owner_name: requireText(v.owner_name ?? v.owner, 80, 'Owner'),
    })),
  };
}

function plainText(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function reportListItem(doc) {
  return {
    id: doc.reportId,
    reportId: doc.reportId,
    title: doc.title,
    type: doc.type,
    author: doc.createdBy?.name || 'Officer',
    datecreated: toMs(doc.createdAt),
    dateupdated: toMs(doc.updatedAt),
    tag: doc.tags?.[0] || '',
    tagCount: doc.tags?.length || 0,
    contentplaintext: plainText(doc.content),
  };
}

/** The flat ps-mdt shape the bundle's report loader converts. */
function reportDetail(doc) {
  const involved = [
    ...doc.officers.map((o) => ({ type: 'officer', citizenid: o.citizenId || '', name: o.name, badgeId: o.badgeId, notes: o.notes })),
    ...doc.suspects.map((s) => ({ type: 'suspect', citizenid: s.citizenId || '', name: s.name, notes: s.notes, warrantActive: s.warrantActive })),
    ...(doc.victims || []).map((v) => ({ type: v.type, citizenid: v.citizenId || '', name: v.name, notes: v.notes })),
  ];
  return {
    ...reportListItem(doc),
    content: doc.content,
    tags: doc.tags,
    involved,
    evidence: doc.evidence,
    charges: doc.charges.map((c) => ({ ...c, citizenid: c.citizenId || '' })),
    vehicles: doc.vehicles || [],
  };
}

async function generateReportId(db) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const reportId = newReportId();
    if (!(await db.collection(REPORTS).findOne({ reportId }, { projection: { _id: 1 } }))) {
      return ok({ success: true, reportId });
    }
  }
  return fail(503, 'id_unavailable', 'Could not allocate a report ID.');
}

/**
 * Creates the report or updates it in one write. `mode` is 'save' (either),
 * 'create' (always a new ID) or 'update' (must exist). A deleted report is
 * never brought back.
 */
async function writeReport(db, officer, data, mode) {
  const fields = parseReport(data);
  const now = new Date();
  const by = officerSummary(officer);
  const given = mode === 'create' ? null : optionalId(data.reportId ?? data.id, REPORT_ID, 'report ID');
  if (mode === 'update' && !given) return badInput('A valid report ID is required.');

  const reports = db.collection(REPORTS);
  const filter = { reportId: given || newReportId(), status: { $ne: 'deleted' } };
  const update = { $set: { ...fields, updatedBy: by, updatedAt: now } };
  if (mode === 'update') {
    const result = await reports.updateOne(filter, update);
    if (!result.matchedCount) return fail(404, 'report_not_found', 'Report not found.');
    return ok({ success: true, reportId: given });
  }

  update.$setOnInsert = { status: 'active', source: 'mdt', createdBy: by, createdAt: now };
  try {
    await reports.updateOne(filter, update, { upsert: true });
  } catch (err) {
    // The ID belongs to a deleted report, or a generated ID collided.
    if (err?.code !== DUPLICATE_KEY_ERROR) throw err;
    return fail(409, 'report_id_taken', 'That report ID cannot be used. Create a new report.');
  }
  return ok({ success: true, reportId: filter.reportId });
}

async function getReport(db, officer, data) {
  const reportId = requireId(data.reportId ?? data.id, REPORT_ID, 'report ID');
  const doc = await db.collection(REPORTS).findOne({ reportId, status: { $ne: 'deleted' } });
  if (!doc) return fail(404, 'report_not_found', 'Report not found.');
  return ok({ success: true, data: reportDetail(doc) });
}

function parseDate(value, field) {
  if (value == null || value === '') return null;
  const date = new Date(cleanText(value, 40));
  if (Number.isNaN(date.getTime())) throw new InputError(`${field} is not a valid date.`);
  return date;
}

function reportFilter(filters) {
  const filter = { status: { $ne: 'deleted' } };
  const search = requireText(filters.search, 60, 'Search');
  if (search) {
    const pattern = { $regex: escapeRegex(search), $options: 'i' };
    filter.$or = [{ title: pattern }, { reportId: pattern }];
  }
  if (filters.type) {
    if (!REPORT_TYPES.includes(filters.type)) throw new InputError('Unknown report type.');
    filter.type = filters.type;
  }
  const author = requireText(filters.author, 60, 'Author');
  if (author) filter['createdBy.name'] = { $regex: escapeRegex(author), $options: 'i' };
  const start = parseDate(filters.startDate, 'Start date');
  const end = parseDate(filters.endDate, 'End date');
  if (start || end) {
    filter.createdAt = {};
    if (start) filter.createdAt.$gte = start;
    if (end) filter.createdAt.$lte = new Date(end.getTime() + 24 * 60 * 60 * 1000 - 1);
  }
  return filter;
}

function paging(data, defaultLimit) {
  return {
    page: optionalInt(data.page, 1, 10000, 'Page', 1),
    limit: optionalInt(data.limit, 1, LIST_LIMIT, 'Limit', defaultLimit),
  };
}

async function getReports(db, officer, data) {
  const { page, limit } = paging(data, 25);
  const filter = reportFilter(isPlainObject(data.filters) ? data.filters : {});
  const reports = db.collection(REPORTS);
  const [docs, total] = await Promise.all([
    reports.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    reports.countDocuments(filter),
  ]);
  return ok({ success: true, reports: docs.map(reportListItem), total });
}

async function getRecentReports(db, officer, data) {
  const { page, limit } = paging(data, 10);
  const docs = await db
    .collection(REPORTS)
    .find({ status: { $ne: 'deleted' } })
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .toArray();
  return ok(docs.map(reportListItem));
}

async function searchReports(db, officer, data) {
  const filter = reportFilter({ search: data.query ?? data.search });
  const docs = await db.collection(REPORTS).find(filter).sort({ createdAt: -1 }).limit(SEARCH_LIMIT).toArray();
  return ok(docs.map(reportListItem));
}

async function deleteReport(db, officer, data) {
  const reportId = requireId(data.reportId ?? data.id, REPORT_ID, 'report ID');
  const now = new Date();
  const result = await db.collection(REPORTS).updateOne(
    { reportId, status: { $ne: 'deleted' } },
    { $set: { status: 'deleted', deletedBy: officerSummary(officer), deletedAt: now, updatedAt: now } }
  );
  if (!result.matchedCount) return fail(404, 'report_not_found', 'Report not found.');
  return ok({ success: true });
}

async function findReport(db, reportId) {
  if (!reportId) return null;
  return db.collection(REPORTS).findOne({ reportId, status: { $ne: 'deleted' } }, { projection: { reportId: 1, title: 1 } });
}

// ------------------------------------------------------------ BOLOs

function boloView(doc, reportTitles = new Map()) {
  return {
    id: doc.boloId,
    boloId: doc.boloId,
    type: doc.type,
    name: doc.subjectName,
    subjectName: doc.subjectName,
    subjectId: doc.subjectId || '',
    notes: doc.notes,
    reportId: doc.reportId || 'N/A',
    reportName: reportTitles.get(doc.reportId) || '',
    status: doc.status,
    officer: doc.createdBy?.name || 'Officer',
    createdAt: toMs(doc.createdAt),
  };
}

async function listBolos(db, filter) {
  const docs = await db.collection(BOLOS).find(filter).sort({ createdAt: -1 }).limit(200).toArray();
  const reportIds = [...new Set(docs.map((d) => d.reportId).filter(Boolean))];
  const reports = reportIds.length
    ? await db.collection(REPORTS).find({ reportId: { $in: reportIds } }, { projection: { reportId: 1, title: 1 } }).toArray()
    : [];
  const titles = new Map(reports.map((r) => [r.reportId, r.title]));
  return docs.map((d) => boloView(d, titles));
}

async function getBolos(db, officer, data) {
  const type = data.type == null || data.type === '' ? 'all' : data.type;
  const status = data.status == null || data.status === '' ? 'all' : data.status;
  if (type !== 'all' && !BOLO_TYPES.includes(type)) return badInput('Unknown BOLO type.');
  if (status !== 'all' && !BOLO_STATUSES.includes(status)) return badInput('Unknown BOLO status.');
  const filter = { status: status === 'all' ? { $in: BOLO_STATUSES } : status };
  if (type !== 'all') filter.type = type;
  return ok(await listBolos(db, filter));
}

async function getActiveBolos(db) {
  return ok(await listBolos(db, { status: 'active' }));
}

async function createBolo(db, officer, data) {
  const type = data.type ?? 'citizen';
  if (!BOLO_TYPES.includes(type)) return badInput('Unknown BOLO type.');
  const subjectName = requireText(data.subjectName ?? data.name, 100, 'Name');
  if (!subjectName) return badInput('A name is required.');
  const subjectId = requireText(data.subjectId, 40, 'Subject ID') || null;
  const notes = requireText(data.notes, MAX_NOTES, 'Notes');
  const reportId = optionalId(data.reportId, REPORT_ID, 'report ID');
  if (reportId && !(await findReport(db, reportId))) return fail(404, 'report_not_found', 'Report not found.');

  const now = new Date();
  const bolo = {
    boloId: `bolo_${randomHex()}`,
    type,
    subjectId,
    subjectName,
    notes,
    reportId,
    status: 'active',
    source: 'mdt',
    createdBy: officerSummary(officer),
    createdAt: now,
    updatedAt: now,
  };
  await db.collection(BOLOS).insertOne(bolo);
  return ok({ success: true, id: bolo.boloId, bolo: boloView(bolo) });
}

async function updateBoloStatus(db, officer, data) {
  const boloId = requireId(data.id ?? data.boloId, BOLO_ID, 'BOLO ID');
  if (!BOLO_STATUSES.includes(data.status)) return badInput('Status must be active or resolved.');
  const result = await db.collection(BOLOS).updateOne(
    { boloId, status: { $in: BOLO_STATUSES } },
    { $set: { status: data.status, updatedBy: officerSummary(officer), updatedAt: new Date() } }
  );
  if (!result.matchedCount) return fail(404, 'bolo_not_found', 'BOLO not found.');
  return ok({ success: true });
}

async function deleteBolo(db, officer, data) {
  const boloId = requireId(data.id ?? data.boloId, BOLO_ID, 'BOLO ID');
  const now = new Date();
  const result = await db.collection(BOLOS).updateOne(
    { boloId, status: { $ne: 'deleted' } },
    { $set: { status: 'deleted', deletedBy: officerSummary(officer), deletedAt: now, updatedAt: now } }
  );
  if (!result.matchedCount) return fail(404, 'bolo_not_found', 'BOLO not found.');
  return ok({ success: true });
}

// ------------------------------------------------------------ warrants

function warrantView(doc) {
  return {
    id: doc.warrantId,
    warrantId: doc.warrantId,
    name: doc.name,
    citizenid: doc.citizenId,
    reportid: doc.reportId,
    felonies: 0,
    misdemeanors: 0,
    infractions: 0,
    expirydate: toMs(doc.expiresAt),
  };
}

const OPEN_WARRANT = ['ACTIVE', 'PENDING'];

async function issueWarrant(db, officer, data) {
  const reportId = requireId(data.reportId, REPORT_ID, 'report ID');
  const citizenId = requireId(data.citizenid ?? data.citizenId, CITIZEN_ID, 'citizen ID');
  const [report, citizen] = await Promise.all([
    findReport(db, reportId),
    db.collection('characters').findOne({ citizenId }, { projection: CITIZEN_PROJECTION }),
  ]);
  if (!report) return fail(404, 'report_not_found', 'Save the report before issuing a warrant.');
  if (!citizen) return fail(404, 'citizen_not_found', 'No citizen has that ID.');

  const now = new Date();
  const warrantId = `war_${randomHex()}`;
  const taken = () => fail(409, 'warrant_exists', 'This citizen already has a warrant on this report.');
  if (await db.collection(WARRANTS).findOne({ citizenId, reportId, status: { $in: OPEN_WARRANT } })) return taken();
  // With a judge in the server the warrant waits for them.
  const status = (await court.judgeOnline(db)) ? 'PENDING' : 'ACTIVE';
  const result = await db.collection(WARRANTS).updateOne(
    { citizenId, reportId, status },
    {
      $setOnInsert: {
        warrantId,
        name: displayName(citizen),
        source: 'mdt',
        createdBy: officerSummary(officer),
        createdAt: now,
        updatedAt: now,
      },
    },
    { upsert: true }
  );
  if (!result.upsertedCount) return taken();
  return ok({ success: true, warrantId, pending: status === 'PENDING', ...(status === 'PENDING' ? { message: 'Sent to a judge for approval.' } : {}) });
}

async function closeWarrant(db, officer, data) {
  const filter = { status: { $in: OPEN_WARRANT } };
  if (data.warrantId != null) {
    filter.warrantId = requireId(data.warrantId, WARRANT_ID, 'warrant ID');
  } else {
    filter.reportId = requireId(data.reportId, REPORT_ID, 'report ID');
    filter.citizenId = requireId(data.citizenid ?? data.citizenId, CITIZEN_ID, 'citizen ID');
  }
  const now = new Date();
  const result = await db.collection(WARRANTS).updateOne(filter, {
    $set: { status: 'CLOSED', closedBy: officerSummary(officer), closedAt: now, updatedAt: now },
  });
  if (!result.matchedCount) return fail(404, 'warrant_not_found', 'No active warrant matches.');
  return ok({ success: true });
}

async function listActiveWarrants(db) {
  const docs = await db.collection(WARRANTS).find({ status: 'ACTIVE' }).sort({ createdAt: -1 }).limit(200).toArray();
  return docs.map(warrantView);
}

// ------------------------------------------------------------ sentencing

async function giveCitation(db, officer, data) {
  const reportId = optionalId(data.reportId, REPORT_ID, 'report ID');
  const report = await findReport(db, reportId);
  const reason = report?.title || (typeof data.reason === 'string' && data.reason) || 'Citation';
  const citizenId = data.citizenId ?? data.citizenid;
  const result = await issueFine(db, officer, { citizenId, amount: Number(data.fine), reason, reportId });
  if (!result.body.success) return result;
  const { fine } = result.body;
  return ok({
    ...result.body,
    message: `Citation issued: $${fine.amount.toLocaleString('en-US')}`,
    fine: { ...fine, citizenId: String(citizenId).trim() },
  });
}

// The sheriff ladder is shorter than the police one. Each sheriff grade as the
// police grade of the same standing: the Sheriff equals the Chief of Police.
const SHERIFF_AS_POLICE = [0, 1, 2, 4, 5, 6, 9, 10];

function standing(character) {
  const grade = Number(character.job?.grade) || 0;
  return character.job?.name === 'sheriff' ? SHERIFF_AS_POLICE[grade] ?? grade : grade;
}

/**
 * True when the citizen's player holds the officer's rank or a higher one on
 * any character: a sentence jails the whole account, civilians included.
 */
async function outranksOrEquals(db, robloxId, officer) {
  if (!robloxId) return false;
  const account = await db.collection('accounts').findOne({ 'roblox.id': String(robloxId) });
  const fired = account?.discordSync?.removeJobs || [];
  const ranks = (await policeCharacters(db, String(robloxId))).filter((c) => !fired.includes(c.job?.name)).map(standing);
  return ranks.length > 0 && Math.max(...ranks) >= standing(officer);
}

async function sendToJail(db, officer, data, session) {
  const citizenId = requireId(data.citizenId ?? data.citizenid, CITIZEN_ID, 'citizen ID');
  const months = requireInt(data.months ?? data.sentence, 1, MAX_JAIL_MONTHS, 'Sentence');
  const reportId = optionalId(data.reportId, REPORT_ID, 'report ID');
  const citizen = await db.collection('characters').findOne({ citizenId }, { projection: { citizenId: 1, robloxId: 1 } });
  if (!citizen) return fail(404, 'citizen_not_found', 'No citizen has that ID.');
  if (String(citizen.robloxId) === String(officer.robloxId)) return fail(400, 'self_sentence', 'Officers cannot jail themselves.');
  // Worded without the rank: it must not tell who plays a civilian.
  if (!isOwner(officer, session) && (await outranksOrEquals(db, citizen.robloxId, officer))) {
    return fail(403, 'rank_too_high', 'Your rank does not allow jailing this person.');
  }

  const record = await jail.sentence(db, { citizen, months, reportId, officer: officerSummary(officer) });
  const minutes = Math.round((months * jail.monthMs()) / 60000);
  const note = record.roleStatus === 'added' ? '' : ' The Discord Jail role is not added yet; it will be retried.';
  return ok({ success: true, recordId: record.recordId, message: `Jailed for ${months} months (${minutes} min).${note}` });
}

// ------------------------------------------------------------ session

function authState(officer) {
  const { first, last } = nameParts(officer);
  const job = officer.job && typeof officer.job === 'object' ? officer.job : { name: String(officer.job || 'police') };
  return {
    success: true,
    authorized: true,
    isLEO: true,
    onDuty: true,
    jobType: 'leo',
    isBoss: false,
    permissions: ['warrants_close'],
    playerData: {
      citizenid: String(officer.citizenId),
      job: {
        name: cleanText(job.name, 40) || 'police',
        label: cleanText(job.label, 80) || 'Police',
        grade: { name: cleanText(job.gradeName, 40) || 'Officer', level: Number.isInteger(job.grade) ? job.grade : 0 },
        onduty: true,
        isboss: false,
      },
      charinfo: { firstname: first, lastname: last },
      metadata: { callsign: '' },
    },
  };
}

async function getDashboard(db) {
  const [activeWarrants, activeBolos] = await Promise.all([listActiveWarrants(db), listBolos(db, { status: 'active' })]);
  return ok({ success: true, activeWarrants, activeBolos });
}

const HANDLERS = {
  checkAuth: async (db, officer) => ok(authState(officer)),
  getMyPermissions: async (db, officer) => ok(authState(officer)),
  getDashboard,

  searchCitizens,
  searchPlayers: searchCitizens,
  updateCitizen,
  updateCitizenLicense,
  getCitizens,
  getCitizen,

  searchVehicles,
  searchVehiclesForReport: searchVehicles,
  getVehicles,
  getVehicle,

  generateReportId,
  saveReport: (db, officer, data) => writeReport(db, officer, data, 'save'),
  createReport: (db, officer, data) => writeReport(db, officer, data, 'create'),
  updateReport: (db, officer, data) => writeReport(db, officer, data, 'update'),
  getReport,
  getReports,
  getRecentReports,
  searchReports,
  deleteReport,

  getBolos,
  getActiveBolos,
  createBolo,
  updateBoloStatus,
  deleteBolo,

  issueWarrant,
  sendCaseToCourt: court.sendCase,
  closeWarrant,
  getActiveWarrants: async (db) => ok(await listActiveWarrants(db)),

  giveCitation,
  sendToJail,

  getRoster: roster.getRoster,
  searchOfficers: roster.searchOfficers,
  getJobGrades: roster.getJobGrades,
  promoteOfficer: roster.promoteOfficer,
  fireOfficer: roster.fireOfficer,
  updateOfficerCallsign: roster.updateOfficerCallsign,

  getReportsByPlate,
  getImpoundConfig: impound.getImpoundConfig,
  getImpoundLot: impound.getImpoundLot,
  getImpoundHistory: impound.getImpoundHistory,
  impoundVehicle: impound.impoundVehicle,
  releaseImpound: impound.releaseImpound,
  payImpoundFee: impound.payImpoundFee,

  getCharges: charges.getCharges,
  getChargeCategories: charges.getChargeCategories,
  addCharge: charges.addCharge,
  updateCharge: charges.updateCharge,
  deleteCharge: charges.deleteCharge,
  getCitizenCharges: charges.getCitizenCharges,

  // The dispatch board (services/dispatch.js).
  ...dispatch.handlers,
};

// The permission each event needs; every other handled event reads (mdt.read).
const EVENT_KEYS = {
  saveReport: 'mdt.write',
  createReport: 'mdt.write',
  updateReport: 'mdt.write',
  deleteReport: 'mdt.write',
  createBolo: 'mdt.write',
  updateBoloStatus: 'mdt.write',
  deleteBolo: 'mdt.write',
  sendToJail: 'mdt.write',
  sendCaseToCourt: 'mdt.write',
  issueWarrant: 'mdt.warrant.issue',
  closeWarrant: 'mdt.warrant.issue',
  giveCitation: 'fines.issue',
  // The boss rules of "My team" apply on top of this.
  promoteOfficer: 'mdt.write',
  fireOfficer: 'mdt.write',
  updateOfficerCallsign: 'mdt.write',
  impoundVehicle: 'mdt.write',
  releaseImpound: 'mdt.write',
  payImpoundFee: 'mdt.write',
  updateCitizen: 'mdt.write',
  updateCitizenLicense: 'mdt.write',
  addCharge: 'mdt.write',
  updateCharge: 'mdt.write',
  deleteCharge: 'mdt.write',
  createManualDispatch: 'mdt.write',
  assignToDispatch: 'mdt.write',
  attachToDispatch: 'mdt.write',
  detachFromDispatch: 'mdt.write',
  dismissDispatch: 'mdt.write',
  setDispatchNote: 'mdt.write',
  deleteDispatchNote: 'mdt.write',
};

/** The terminal's permission names behind each of ours. */
const TERMINAL_PERMISSIONS = {
  'mdt.read': ['citizens_search', 'vehicles_search', 'reports_view', 'bolos_view', 'warrants_view', 'charges_view', 'dispatch_route'],
  'mdt.write': ['citizens_edit_licenses', 'reports_create', 'bolos_create', 'vehicle_impound', 'vehicle_impound_release',
    'dispatch_attach', 'dispatch_assign', 'dispatch_notes', 'dispatch_create'],
  'mdt.warrant.issue': ['warrants_issue', 'warrants_close'],
  'police.supervise': ['vehicle_impound_override'],
};

/** The server Owner is above every rank. */
const isOwner = (character, { account, ownerDiscordIds }) =>
  effectivePermissions(currentConfig(), { account, character, ownerDiscordIds }).owner;

/**
 * True when this officer character may use `key`. Officers whose job isn't in
 * the permission config, or who were saved without a grade, predate the grade
 * ladder: they keep their access unless a Discord role denies the key.
 */
function officerAllowed(character, key, account = null, ownerDiscordIds = []) {
  const config = currentConfig();
  const perms = effectivePermissions(config, { account, character, ownerDiscordIds });
  const graded = jobOf(config, character?.job?.name) && character?.job?.grade !== undefined && character?.job?.grade !== null;
  if (graded || perms.owner) return hasPermission(perms, key);
  return !perms.deny.some((pattern) => covers(pattern, key));
}

// Events that read or only drive the bundle's own UI; unimplemented ones are
// acknowledged. Every other unimplemented event would be a write, and is
// refused so the terminal never shows unsaved work as saved.
const READ_EVENT = /^(get|search|check|poll|view)/;
const UI_EVENTS = new Set([
  'closeUI', 'setVisible', 'setTopBarHover', 'toggleDuty', 'login', 'logout', 'signOut',
  'radioPTT', 'radioConfig', 'syncAwareness', 'setWaypoint', 'routeToDispatch',
]);

/**
 * Runs one MDT action for the account `robloxId`. Returns { status, body }
 * for the route to send.
 */
async function handleMdtAction(db, robloxId, event, data, { account = null, ownerDiscordIds = [], citizenId = null } = {}) {
  if (typeof event !== 'string' || !/^[A-Za-z]{1,60}$/.test(event)) return badInput('Unknown event.');
  if (data != null && !isPlainObject(data)) return badInput('Event data must be an object.');
  const input = data || {};

  // The active character (verified by requireAuth) acts alone. When the caller
  // names none, only what every police character on the account may do is
  // allowed, so a cadet can't borrow a chief's rank.
  const police = await policeCharacters(db, robloxId);
  const acting = citizenId ? police.filter((c) => String(c.citizenId) === String(citizenId)) : police;
  const officer = acting[0];
  if (!officer) return fail(403, 'police_required', 'Only law enforcement officers may use the MDT.');

  const handler = Object.hasOwn(HANDLERS, event) ? HANDLERS[event] : null;
  if (!handler) {
    if (READ_EVENT.test(event) || UI_EVENTS.has(event)) return ok({ success: true, event, data: input });
    return fail(501, 'not_supported', 'This MDT action is not available yet.');
  }

  const allowed = (key) => acting.every((c) => officerAllowed(c, key, account, ownerDiscordIds));
  const session = { account, ownerDiscordIds, allowed };
  const needed = EVENT_KEYS[event] || 'mdt.read';
  if (!allowed(needed)) return fail(403, 'permission_required', 'Your rank does not allow this.');

  try {
    // The terminal shows its "close warrant" button only with this entry.
    if (handler === HANDLERS.checkAuth || handler === HANDLERS.getMyPermissions) {
      // The terminal opens a section, or shows a button, only when its name is
      // listed here. Sections with nothing behind them are left out.
      const permissions = Object.entries(TERMINAL_PERMISSIONS)
        .filter(([key]) => allowed(key))
        .flatMap(([, names]) => names);
      if (allowed('mdt.write') && roster.bossedJobs(officer, session).size) permissions.push('roster_manage_officers', 'charges_edit');
      return ok({ ...authState(officer), permissions });
    }
    return await handler(db, officer, input, session);
  } catch (err) {
    if (err instanceof InputError) return badInput(err.message);
    throw err;
  }
}

module.exports = { handleMdtAction, officerAllowed };
