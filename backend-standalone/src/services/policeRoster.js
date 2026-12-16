// ============================================================
// Night Town API - Police hub roster
// One `police_officers` row per police character. Officers are created from
// their character on first use and change only their own row.
// ============================================================

const { isPoliceJob } = require('../middleware/auth');

const OFFICERS = 'police_officers';
const STATUSES = ['10-8', '10-7', '10-6'];
const ROSTER_WINDOW_MS = 12 * 60 * 60 * 1000;
const ROSTER_LIMIT = 100;
const MAX_BREAK_MINUTES = 120;

const CALLSIGN_RE = /^[A-Za-z0-9-]{1,12}$/;
const LABEL_RE = /^[A-Za-z0-9 .'-]+$/;
const CHANNEL_RE = /^[A-Za-z0-9.-]{1,10}$/;

const fail = (status, error, message) => ({ status, body: { ok: false, success: false, error, message } });
const done = (message, extra = {}) => ({ status: 200, body: { ok: true, success: true, message }, ...extra });

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function cleanLabel(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text.length >= 1 && text.length <= max && LABEL_RE.test(text) ? text : null;
}

function cleanCallsign(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim().toUpperCase();
  return CALLSIGN_RE.test(text) ? text : null;
}

function cleanChannel(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim().toUpperCase();
  return CHANNEL_RE.test(text) ? text : null;
}

const identity = (officer) => ({ robloxId: String(officer.robloxId), citizenId: String(officer.citizenId) });

/**
 * The police character the caller acts as: the requested one if it belongs to
 * the account and is police, otherwise the account's first police character.
 */
async function findPoliceCharacter(db, robloxId, requestedCitizenId) {
  const owner = String(robloxId || '');
  if (!owner) return null;
  const characters = db.collection('characters');

  if (requestedCitizenId) {
    const requested = await characters.findOne({ citizenId: String(requestedCitizenId), robloxId: owner });
    if (requested && isPoliceJob(requested.job)) return requested;
  }

  const all = await characters.find({ robloxId: owner }).sort({ _id: 1 }).toArray();
  return all.find((c) => isPoliceJob(c.job)) || null;
}

function characterName(character) {
  const full = `${character.firstName || ''} ${character.lastName || ''}`.trim();
  return cleanText(character.name || full, 60) || 'Officer';
}

/** Creates the officer row for `character` on first use and returns it. */
async function upsertOfficer(db, character) {
  if (!character || !isPoliceJob(character.job)) return null;
  const key = identity(character);
  const job = typeof character.job === 'object' && character.job ? character.job : {};
  const now = new Date();

  const upsert = db.collection(OFFICERS).updateOne(
    key,
    {
      $set: {
        name: characterName(character),
        department: cleanText(job.label, 40) || 'Police',
      },
      $setOnInsert: {
        callsign: cleanCallsign(`U-${key.citizenId}`) || 'UNIT',
        rank: cleanLabel(job.gradeName, 30) || 'Officer',
        subdivision: 'Patrol',
        duty: false,
        status: '10-7',
        onBreak: false,
        breakEndsAt: null,
        commander: false,
        dispatch: false,
        channel: 'OFF',
        createdAt: now,
        updatedAt: now,
      },
    },
    { upsert: true }
  );
  // Two first requests can race to insert; the loser finds the winner's row.
  await upsert.catch((err) => {
    if (err.code !== 11000) throw err;
  });
  return db.collection(OFFICERS).findOne(key);
}

function breakActive(officer, now) {
  return Boolean(officer.onBreak && officer.breakEndsAt && new Date(officer.breakEndsAt).getTime() > now);
}

/** The officer shape NightPoliceHub.tsx reads. A break that has run out reads as on duty. */
function toClientOfficer(officer, now = Date.now()) {
  const onBreak = breakActive(officer, now);
  const onDuty = Boolean(officer.duty) && !onBreak;
  return {
    pid: String(officer.citizenId),
    name: officer.name,
    grade: officer.rank,
    callsign: officer.callsign,
    channel: officer.channel,
    department: officer.department,
    subdivision: officer.subdivision,
    status: onBreak ? '10-7' : onDuty ? '10-8' : officer.status,
    commander: Boolean(officer.commander),
    dispatch: Boolean(officer.dispatch),
    onDuty,
    onBreak,
    breakEnd: onBreak ? new Date(officer.breakEndsAt).getTime() : null,
  };
}

/** Officers on duty or active in the last 12 hours, on-duty first. */
function listRoster(db, now = Date.now()) {
  return db
    .collection(OFFICERS)
    .find({ $or: [{ duty: true }, { updatedAt: { $gte: new Date(now - ROSTER_WINDOW_MS) } }] })
    .sort({ duty: -1, callsign: 1 })
    .limit(ROSTER_LIMIT)
    .toArray();
}

/** The rows for several officers in one query (SSE clients missing from the roster). */
function findOfficers(db, identities) {
  if (identities.length === 0) return Promise.resolve([]);
  return db.collection(OFFICERS).find({ $or: identities.map(identity) }).toArray();
}

/** The state one hub shows: the roster, always including the viewer. */
function stateFor(roster, me, now = Date.now()) {
  const officers = roster.map((o) => toClientOfficer(o, now));
  const self = me ? toClientOfficer(me, now) : null;
  if (self && !officers.some((o) => o.pid === self.pid)) officers.push(self);
  return { officers, me: self };
}

/**
 * Applies `changes` to the caller's own row only if `expected` still holds,
 * so two racing toggles cannot both flip the same field.
 */
async function updateOwnRow(db, officer, expected, changes) {
  return db.collection(OFFICERS).findOneAndUpdate(
    { ...identity(officer), ...expected },
    { $set: { ...changes, updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
}

const changed = (row, message, notify) =>
  row ? done(message, { officer: row, ...(notify ? { notify } : {}) }) : fail(409, 'state_changed', 'Your status changed meanwhile. Try again.');

const OFF_DUTY = { duty: false, status: '10-7', onBreak: false, breakEndsAt: null, commander: false, dispatch: false };

async function toggleDuty(db, officer) {
  if (officer.duty) return changed(await updateOwnRow(db, officer, { duty: true }, OFF_DUTY), 'You are now 10-7 (off duty).');
  const row = await updateOwnRow(db, officer, { duty: false }, { duty: true, status: '10-8', onBreak: false, breakEndsAt: null });
  return changed(row, 'You are now 10-8 (on duty).');
}

async function toggleRole(db, officer, field, label) {
  if (!officer.duty) return fail(409, 'off_duty', 'Go on duty first.');
  const next = !officer[field];
  const row = await updateOwnRow(db, officer, { duty: true, [field]: Boolean(officer[field]) }, { [field]: next });
  const message = next ? `${officer.callsign} took ${label}.` : `${officer.callsign} left ${label}.`;
  return changed(row, next ? `You took ${label}.` : `You left ${label}.`, message);
}

async function setBreak(db, officer, body, now) {
  if (body.end === true) {
    if (!officer.onBreak) return fail(409, 'not_on_break', 'You are not on a break.');
    return changed(await updateOwnRow(db, officer, {}, { onBreak: false, breakEndsAt: null, status: '10-8' }), 'Break ended.');
  }
  if (!officer.duty) return fail(409, 'off_duty', 'Go on duty first.');
  const minutes = typeof body.minutes === 'string' && body.minutes.trim() !== '' ? Number(body.minutes) : body.minutes;
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_BREAK_MINUTES) {
    return fail(400, 'invalid_minutes', `A break lasts a whole number of minutes from 1 to ${MAX_BREAK_MINUTES}.`);
  }
  const breakEndsAt = new Date(now + minutes * 60 * 1000);
  const row = await updateOwnRow(db, officer, { duty: true }, { onBreak: true, breakEndsAt, status: '10-7' });
  return changed(row, `Break started (${minutes} min).`);
}

async function setCallsign(db, officer, body) {
  const callsign = cleanCallsign(body.callsign);
  if (!callsign) return fail(400, 'invalid_callsign', 'A callsign is 1 to 12 letters, digits or dashes.');
  return changed(await updateOwnRow(db, officer, {}, { callsign }), `Callsign set to ${callsign}.`);
}

const PROFILE_FIELDS = {
  callsign: [cleanCallsign, 'A callsign is 1 to 12 letters, digits or dashes.'],
  channel: [cleanChannel, 'A radio channel is 1 to 10 letters, digits, dots or dashes.'],
  subdivision: [(v) => cleanLabel(v, 30), 'A subdivision is 1 to 30 letters, digits or spaces.'],
  rank: [(v) => cleanLabel(v, 30), 'A rank is 1 to 30 letters, digits or spaces.'],
};

async function setProfile(db, officer, body) {
  const changes = {};
  for (const [field, [clean, message]] of Object.entries(PROFILE_FIELDS)) {
    if (body[field] === undefined) continue;
    const value = clean(body[field]);
    if (!value) return fail(400, `invalid_${field}`, message);
    changes[field] = value;
  }
  if (Object.keys(changes).length === 0) return fail(400, 'empty_profile', 'Nothing to update.');
  return changed(await updateOwnRow(db, officer, {}, changes), 'Profile updated.');
}

/**
 * Runs one hub action for `officer` (the caller's own row). Returns
 * { status, body, officer?, notify? }; `notify` is a message for the other hubs.
 */
async function applyOfficerAction(db, officer, endpoint, body = {}, now = Date.now()) {
  if (!officer) return fail(403, 'police_required', 'Only police officers can use the police hub.');
  const input = body && typeof body === 'object' ? body : {};
  switch (endpoint) {
    case 'duty': return toggleDuty(db, officer);
    case 'callsign': return setCallsign(db, officer, input);
    case 'commander': return toggleRole(db, officer, 'commander', 'commander');
    case 'dispatch': return toggleRole(db, officer, 'dispatch', 'dispatch');
    case 'break': return setBreak(db, officer, input, now);
    case 'profile': return setProfile(db, officer, input);
    default: return fail(404, 'unknown_action', 'Unknown police hub action.');
  }
}

module.exports = {
  OFFICERS,
  STATUSES,
  MAX_BREAK_MINUTES,
  findPoliceCharacter,
  upsertOfficer,
  toClientOfficer,
  listRoster,
  findOfficers,
  stateFor,
  applyOfficerAction,
};
