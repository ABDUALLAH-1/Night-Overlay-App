// ============================================================
// Night Town API - Map and Calendar (docs/PHONE.md, part 7a)
// Both belong to the phone, like notes: whoever holds it sees them.
// ============================================================

const crypto = require('node:crypto');
const phoneStore = require('./phoneStore');
const { jailed } = require('./giveRules');
const erlcService = require('./erlcService');

const MARKERS = 'markers';
const EVENTS = 'calendar';
const MAX_MARKERS = 100;
const MAX_EVENTS = 200;
const COLOR = /^[a-z0-9#]{1,7}$/i;
const REMINDERS = [null, 0, 10, 30, 60, 1440];

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });

let liveData = erlcService.fetchLiveServerData;
/** Tests only: a stand-in for ER:LC. */
const setLiveData = (fake) => { liveData = fake || erlcService.fetchLiveServerData; };

/** Refuses a locked phone and a jailed holder. */
const usable = (action) => async (db, phone, ...args) => {
  if (phone.locked) return fail(423, 'passcode_required', 'Unlock this phone first.');
  const character = await db.collection('characters').findOne({ citizenId: phone.citizenId }, { projection: { robloxId: 1 } });
  if (!character || (await jailed(db, character.robloxId))) return fail(403, 'jailed', 'You cannot use a phone while jailed.');
  return action(db, phone, ...args);
};

const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
const line = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const text = (value, max) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '';

/** Adds `item` to a phone list; answers { [name]: item }. */
async function add(db, phone, namespace, max, name, item) {
  const result = await phoneStore.updateList(db, phone, namespace, (list) =>
    list.length >= max ? { error: fail(400, `too_many_${name}s`, `A phone holds at most ${max}.`) } : { list: [...list, item] }
  );
  return result.status === 200 ? ok({ [name]: item }) : result;
}

async function drop(db, phone, namespace, id) {
  const result = await phoneStore.updateList(db, phone, namespace, (list) => {
    const kept = list.filter((item) => item.id !== String(id));
    return kept.length === list.length ? { error: fail(404, 'not_found', 'Nothing to delete.') } : { list: kept };
  });
  return result.status === 200 ? ok({}) : result;
}

// ------------------------------------------------------------ map

const markers = async (db, phone) => ok({ markers: (await phoneStore.readList(db, phone, MARKERS)).list });

function createMarker(db, phone, { label, color, coords } = {}) {
  const name = line(label, 40);
  const x = Number(coords?.x);
  const y = Number(coords?.y);
  if (!name || !Number.isFinite(x) || !Number.isFinite(y)) return fail(400, 'invalid_marker', 'A marker needs a name and a place.');
  const marker = { id: newId('mrk'), label: name, color: COLOR.test(color) ? color : 'blue', coords: { x, y }, createdAt: Date.now() };
  return add(db, phone, MARKERS, MAX_MARKERS, 'marker', marker);
}

const deleteMarker = (db, phone, id) => drop(db, phone, MARKERS, id);

/** Where the character holding the phone stands in game. */
async function position(db, phone) {
  const character = await db.collection('characters').findOne({ citizenId: phone.citizenId }, { projection: { robloxId: 1 } });
  const data = await liveData();
  const player = (data?.players || []).find((p) => String(p?.Player || '').split(':')[1]?.trim() === String(character?.robloxId));
  const x = player?.Location?.LocationX;
  const y = player?.Location?.LocationZ;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return fail(404, 'not_in_game', 'Join the game to see where you are.');
  return ok({ coords: { x, y, z: 0 } });
}

// ------------------------------------------------------------ calendar (times in seconds)

function validEvent(input) {
  const title = line(input?.title, 120);
  const startsAt = Number(input?.startsAt);
  const endsAt = Number(input?.endsAt);
  const reminderMinutes = input?.reminderMinutes ?? null;
  if (!title || !Number.isInteger(startsAt) || !Number.isInteger(endsAt) || startsAt <= 0 || endsAt <= startsAt
    || !REMINDERS.includes(reminderMinutes)) {
    return null;
  }
  return { title, note: text(input.note, 2000), startsAt, endsAt, reminderMinutes };
}
const INVALID_EVENT = () => fail(400, 'invalid_event', 'An event needs a title, a start and a later end.');

/** Events that touch the asked range; all of them without one. */
async function events(db, phone, { startsAt, endsAt } = {}) {
  const from = Number(startsAt) || 0;
  const to = Number(endsAt) || Number.MAX_SAFE_INTEGER;
  const { list } = await phoneStore.readList(db, phone, EVENTS);
  return ok({ events: list.filter((e) => e.endsAt >= from && e.startsAt <= to).sort((a, b) => a.startsAt - b.startsAt) });
}

function createEvent(db, phone, input) {
  const event = validEvent(input);
  if (!event) return INVALID_EVENT();
  return add(db, phone, EVENTS, MAX_EVENTS, 'event', { id: newId('evt'), ...event, revision: 1, createdAt: Date.now(), updatedAt: Date.now() });
}

async function updateEvent(db, phone, id, input) {
  const event = validEvent(input);
  if (!event) return INVALID_EVENT();
  let saved = null;
  const result = await phoneStore.updateList(db, phone, EVENTS, (list) => {
    const index = list.findIndex((e) => e.id === String(id));
    if (index === -1) return { error: fail(404, 'not_found', 'No such event.') };
    if (list[index].revision !== Number(input.revision)) {
      return { error: fail(409, 'revision_conflict', 'The event changed elsewhere; reload it first.') };
    }
    saved = { ...list[index], ...event, revision: list[index].revision + 1, updatedAt: Date.now() };
    list[index] = saved;
    return { list };
  });
  return result.status === 200 ? ok({ event: saved }) : result;
}

const deleteEvent = (db, phone, id) => drop(db, phone, EVENTS, id);

module.exports = {
  markers: usable(markers),
  createMarker: usable(createMarker),
  deleteMarker: usable(deleteMarker),
  position: usable(position),
  events: usable(events),
  createEvent: usable(createEvent),
  updateEvent: usable(updateEvent),
  deleteEvent: usable(deleteEvent),
  setLiveData,
};
