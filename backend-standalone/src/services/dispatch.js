// ============================================================
// Night Town API - Dispatch board (docs/PHONE.md, part 5)
// One board (dispatch_calls) for 911 from the phone, in-game emergency calls
// and calls officers create. The MDT map reads it as `getRecentDispatches`.
// ============================================================

const crypto = require('node:crypto');
const { jailed } = require('./giveRules');
const { findOfficers } = require('./policeRoster');
const { isPoliceJob } = require('../middleware/auth');
const erlcService = require('./erlcService');

const CALLS = 'dispatch_calls';
/** Open calls older than this leave the board; they stay in the database. */
const BOARD_MS = 2 * 60 * 60 * 1000;
const BOARD_SIZE = 50;
/** 911 calls one phone may make in a minute. */
const CALLS_PER_MINUTE = 3;
const MAX_UNITS = 50;

const ok = (body) => ({ status: 200, body });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const badInput = (message) => fail(400, 'invalid_input', message);

/** Manual call codes. A starting list: change it to the server's own codes. */
const CALL_CODES = [
  { code: '10-31', label: 'Crime in progress', priority: 1 },
  { code: '10-71', label: 'Shots fired', priority: 1 },
  { code: '10-80', label: 'Pursuit', priority: 1 },
  { code: '10-78', label: 'Officer needs backup', priority: 1 },
  { code: '10-50', label: 'Traffic accident', priority: 2 },
  { code: '10-52', label: 'Ambulance needed', priority: 2 },
  { code: '10-66', label: 'Suspicious activity', priority: 3 },
];

let now = () => Date.now();
let liveData = erlcService.fetchLiveServerData;
/** Tests only: stand-ins for the clock and ER:LC. */
const setClock = (fake) => { now = fake || (() => Date.now()); };
const setLiveData = (fake) => { liveData = fake || erlcService.fetchLiveServerData; };

// The "mdt-" prefix makes the terminal send the call as an object, not a bare id.
const newCallId = () => `mdt-${crypto.randomBytes(8).toString('hex')}`;
const clean = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const point = (x, y) => (Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null);
const nameOf = (c) => c?.name || `${c?.firstName || ''} ${c?.lastName || ''}`.trim();
/** An officer as the schema keeps one. */
const officerRef = (c) => ({ robloxId: String(c.robloxId), citizenId: String(c.citizenId), name: clean(nameOf(c), 80) });
/** A stored unit as the map reads it. */
const unitView = (u) => ({
  citizenid: u.citizenId,
  charinfo: { firstname: u.firstName || '', lastname: u.lastName || '' },
  metadata: { callsign: u.callsign || '' },
});

function view(call) {
  return {
    id: call.callId,
    source: call.source,
    code: call.code || '911',
    codename: call.title || '',
    message: call.message || '',
    priority: call.priority || 2,
    ...(call.coords ? { coords: call.coords } : {}),
    street: call.street || '',
    postal: call.postal || '',
    time: new Date(call.createdAt).getTime(),
    units: (call.units || []).map(unitView),
    note: call.note || null,
  };
}

/** `getRecentDispatches`: the open calls, newest first, as the map reads them. */
async function board(db) {
  const calls = await db
    .collection(CALLS)
    .find({ status: 'open', service: { $nin: ['medical', 'dot'] }, createdAt: { $gte: new Date(now() - BOARD_MS) } })
    .sort({ createdAt: -1 })
    .limit(BOARD_SIZE)
    .toArray();
  return calls.map(view);
}

async function insert(db, fields) {
  const at = new Date(now());
  const call = { callId: newCallId(), units: [], status: 'open', createdAt: at, updatedAt: at, ...fields };
  if (!call.coords) delete call.coords;
  await db.collection(CALLS).insertOne({ ...call });
  return call;
}

/** ER:LC players as { robloxId, name, coords, street, postal }. */
function players(data) {
  return (data?.players || []).map((entry) => {
    const [name, id] = String(entry?.Player || '').split(':');
    const at = entry?.Location || {};
    return {
      robloxId: (id || '').trim(),
      name,
      coords: point(at.LocationX, at.LocationZ),
      street: clean(at.StreetName, 100),
      postal: clean(String(at.PostalCode ?? ''), 10),
    };
  });
}

/** POST /api/phone/:citizenId/911?device= : any phone the character holds, even a locked one. */
async function emergencyFromPhone(db, phone, robloxId, { message, service } = {}) {
  if (service !== undefined && !['police', 'medical'].includes(service)) return badInput('Pick police or ambulance.');
  const medical = service === 'medical';
  if (await jailed(db, robloxId)) return fail(403, 'jailed', 'You cannot use a phone while jailed.');
  const recent = await db
    .collection(CALLS)
    .countDocuments({ 'caller.deviceId': phone.deviceId, createdAt: { $gte: new Date(now() - 60000) } });
  if (recent >= CALLS_PER_MINUTE) return fail(429, 'too_many_calls', 'Wait a minute before calling 911 again.');

  const { citizenId } = phone;
  const character = await db.collection('characters').findOne({ citizenId }, { projection: { name: 1, firstName: 1, lastName: 1 } });
  const name = clean(nameOf(character), 80);
  const here = players(await liveData()).find((p) => p.robloxId === String(robloxId));
  const text = clean(message, 300);
  const call = await insert(db, {
    source: 'phone',
    team: medical ? 'Fire' : 'Police',
    service: medical ? 'medical' : 'police',
    code: '911',
    title: 'Emergency call',
    message: `${name} (${phone.phoneNumber})${text ? `: ${text}` : ''}`.slice(0, 500),
    priority: 1,
    coords: here?.coords,
    street: here?.street || '',
    postal: here?.postal || '',
    caller: { robloxId: String(robloxId), citizenId, name, number: phone.phoneNumber, deviceId: phone.deviceId },
  });
  return ok({ success: true, callId: call.callId });
}

/** Stores in-game emergency calls once each; units, note and status are never overwritten. */
async function ingestEmergencyCalls(db, calls, livePlayers = []) {
  const byId = new Map(players({ players: livePlayers }).map((p) => [p.robloxId, p.name]));
  let stored = 0;
  for (const raw of Array.isArray(calls) ? calls : []) {
    const number = Number(raw?.CallNumber);
    const started = Number(raw?.StartedAt);
    if (!Number.isFinite(number) || !(started > 0)) continue;
    const createdAt = new Date(started * 1000);
    if (now() - createdAt.getTime() > BOARD_MS) continue;
    const robloxId = String(raw.Caller ?? '');
    const coords = point(raw.Position?.[0], raw.Position?.[1]);
    const name = clean(byId.get(robloxId), 80);
    const text = clean(raw.Description, 400);
    try {
      const result = await db.collection(CALLS).updateOne(
        { erlcKey: `${number}:${started}` },
        {
          $setOnInsert: {
            callId: newCallId(),
            source: 'erlc',
            team: clean(raw.Team, 40),
            service: { fire: 'medical', dot: 'dot' }[String(raw.Team).toLowerCase()] || 'police',
            code: '911',
            title: clean(`${raw.Team || 'Emergency'} call #${number}`, 100),
            message: [name, text].filter(Boolean).join(': ').slice(0, 500),
            priority: 1,
            ...(coords ? { coords } : {}),
            street: clean(raw.PositionDescriptor, 100),
            caller: { robloxId, ...(name ? { name } : {}) },
            units: [],
            status: 'open',
            createdAt,
            updatedAt: new Date(now()),
          },
        },
        { upsert: true }
      );
      stored += result.upsertedCount || 0;
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
  return stored;
}

// ------------------------------------------------------------ the MDT

const findOpen = (db, id) => db.collection(CALLS).findOne({ callId: String(id ?? ''), status: 'open', service: { $nin: ['medical', 'dot'] } });
const NOT_FOUND = () => fail(404, 'call_not_found', 'That call is no longer open.');

async function change(db, id, set, unset) {
  const result = await db.collection(CALLS).updateOne(
    { callId: String(id ?? ''), status: 'open', service: { $nin: ['medical', 'dot'] } },
    { $set: { ...set, updatedAt: new Date(now()) }, ...(unset ? { $unset: unset } : {}) }
  );
  return result.matchedCount ? ok({ success: true }) : NOT_FOUND();
}

/** Adds or removes officers (by citizen id) on a call. */
async function setUnits(db, id, citizenIds, attach) {
  const wanted = [...new Set(citizenIds.map(String))].slice(0, MAX_UNITS);
  const characters = attach
    ? (await db.collection('characters').find({ citizenId: { $in: wanted } }).toArray()).filter((c) => isPoliceJob(c.job))
    : [];
  const rows = await findOfficers(db, characters.map((c) => ({ robloxId: c.robloxId, citizenId: c.citizenId })));
  const added = characters.map((c) => {
    const [first, ...rest] = nameOf(c).split(' ');
    const row = rows.find((r) => String(r.citizenId) === String(c.citizenId));
    return {
      ...officerRef(c),
      firstName: c.firstName || first || '',
      lastName: c.lastName || rest.join(' '),
      callsign: row?.callsign || '',
    };
  });

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const call = await findOpen(db, id);
    if (!call) return NOT_FOUND();
    const kept = (call.units || []).filter((u) => !wanted.includes(u.citizenId));
    const units = [...kept, ...added].slice(0, MAX_UNITS);
    const result = await db.collection(CALLS).updateOne(
      { callId: call.callId, status: 'open', updatedAt: call.updatedAt },
      { $set: { units, updatedAt: new Date(Math.max(now(), new Date(call.updatedAt).getTime() + 1)) } }
    );
    if (result.matchedCount) {
      return ok({ success: true, assigned: attach ? added.length : wanted.length, offline: attach ? wanted.length - added.length : 0 });
    }
  }
  return fail(409, 'busy', 'The call is being changed; try again.');
}

const callRef = (data) => data.dispatch_id ?? data.id;

async function assignToDispatch(db, officer, data) {
  if (!Array.isArray(data.citizenids) || !['attach', 'detach'].includes(data.action)) return badInput('Pick units for the call.');
  return setUnits(db, callRef(data), data.citizenids, data.action === 'attach');
}
const attachToDispatch = (db, officer, data) => setUnits(db, callRef(data), [officer.citizenId], true);
const detachFromDispatch = (db, officer, data) => setUnits(db, callRef(data), [officer.citizenId], false);

const dismissDispatch = (db, officer, data) =>
  change(db, callRef(data), { status: 'closed', closedBy: officerRef(officer), closedAt: new Date(now()) });

async function setDispatchNote(db, officer, data) {
  const text = clean(data.text, 500);
  if (!text) return badInput('Write the note first.');
  return change(db, callRef(data), { note: { text, author: nameOf(officer), updatedAt: new Date(now()) } });
}
const deleteDispatchNote = (db, officer, data) => change(db, callRef(data), {}, { note: '' });

async function createManualDispatch(db, officer, data) {
  const code = CALL_CODES.find((c) => c.code === data.code);
  if (!code) return badInput('Pick a 10-code.');
  const coords = data.coords && typeof data.coords === 'object' ? point(data.coords.x, data.coords.y) : null;
  if (!coords) return badInput('Pick a location on the map.');
  const title = clean(data.title, 100) || code.label;
  const note = clean(data.note, 500);
  const call = await insert(db, {
    source: 'mdt',
    team: 'Police',
    code: code.code,
    title,
    message: title,
    priority: code.priority,
    coords,
    street: clean(data.street, 100),
    createdBy: officerRef(officer),
    ...(note ? { note: { text: note, author: nameOf(officer), updatedAt: new Date(now()) } } : {}),
  });
  return ok({ success: true, id: call.callId });
}

const handlers = {
  getRecentDispatches: async (db) => ok(await board(db)),
  getCallCodes: async () => ok(CALL_CODES),
  // The game API has no street lookup.
  resolveDispatchStreet: async () => ok({ street: '' }),
  createManualDispatch,
  assignToDispatch,
  attachToDispatch,
  detachFromDispatch,
  dismissDispatch,
  setDispatchNote,
  deleteDispatchNote,
};

module.exports = { BOARD_MS, BOARD_SIZE, CALLS_PER_MINUTE, clean, insert, players, view, handlers, emergencyFromPhone, ingestEmergencyCalls, setClock, setLiveData, CALL_CODES };
