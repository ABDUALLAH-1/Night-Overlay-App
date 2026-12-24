// ============================================================
// Night Town API - Phone calls (docs/PHONE.md, part 2)
// A call runs between two phones; whoever holds a phone item gets its calls.
// A character is reachable while their app polls `calls/current`. Call state
// lives in phone_calls, the audio in the LiveKit room `call-<callId>`.
// ============================================================

const crypto = require('node:crypto');
const logger = require('../logger');
const phoneStore = require('./phoneStore');
const { ownedCharacter } = require('./characterData');
const { jailed } = require('./giveRules');
const livekitService = require('./livekitService');

const CALLS = 'phone_calls';
const BLOCKED = 'blocked';
const RING_MS = 30_000;
/** A character whose app has not polled for this long cannot be rung. */
const SEEN_MS = 15_000;
/** A call ends when one side has not polled for this long. */
const LOST_MS = 30_000;
/** How long `current` still reports a call that just finished. */
const OVER_MS = 10_000;
const MAX_RECENTS = 50;
const MAX_BLOCKED = 100;

const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const ok = (body) => ({ status: 200, body: { success: true, ...body } });

const NOT_OWNED = () => fail(403, 'citizen_not_owned', 'This character does not belong to your account.');
const JAILED = () => fail(403, 'jailed', 'You cannot use a phone while jailed.');
const NOT_FOUND = () => fail(404, 'call_not_found', 'No such call.');
const OVER = () => fail(409, 'call_over', 'The call has already ended.');
const BUSY = () => fail(409, 'busy', 'One of the phones is already in a call.');

/** citizenId -> when their app last polled. */
const seen = new Map();
/** Empty after a restart, so a side not heard from yet counts from the start. */
let bootedAt = Date.now();

let now = () => Date.now();
let hint = (citizenId) => livekitService.sendHint('night-town-main', `citizen-${citizenId}`, 'phone', { type: 'call' });
/** Tests only: a stand-in clock and push channel. */
const setClock = (fake) => { now = fake || (() => Date.now()); };
const restart = () => { seen.clear(); bootedAt = now(); };
const setHint = (fake) => { hint = fake; };

const digitsOf = (number) => String(number ?? '').replace(/\D/g, '');

/** How the directory writes a number: "555-100001". */
const dashed = (digits) => (digits.length > 3 ? `${digits.slice(0, 3)}-${digits.slice(3)}` : digits);

/** The character holding a phone, or null. */
async function holderId(db, deviceId) {
  const inventory = await phoneStore.holderOf(db, deviceId);
  const holder = inventory && (inventory.citizenId ?? inventory.characterCitizenId);
  return holder ? String(holder) : null;
}

async function isJailedCharacter(db, citizenId) {
  const character = await db.collection('characters').findOne({ citizenId }, { projection: { robloxId: 1 } });
  return !character || jailed(db, character.robloxId);
}

function notify(db, deviceId) {
  holderId(db, deviceId)
    .then((citizenId) => citizenId && hint(citizenId))
    .catch((err) => logger.debug?.('[Calls] Push hint failed:', { error: err.message }));
}

/** Moves a call on from `call.status`; false when another request got there first. */
async function move(db, call, status, extra = {}) {
  const live = status === 'ringing' || status === 'active';
  const result = await db.collection(CALLS).updateOne(
    { callId: call.callId, status: call.status },
    {
      $set: { status, ...extra, ...(live ? {} : { endedAt: new Date(now()) }) },
      ...(live ? {} : { $unset: { activeDevices: '' } }),
    }
  );
  return result.modifiedCount > 0;
}

/** Ends a live call that rang out or lost a side; returns the call as it now is. */
async function refresh(db, call) {
  if (call.status !== 'ringing' && call.status !== 'active') return call;
  const gone = async (deviceId, since, allowed) => {
    const citizenId = await holderId(db, deviceId);
    if (!citizenId || (await isJailedCharacter(db, citizenId))) return true;
    return now() - Math.max(seen.get(citizenId) || bootedAt, since) > allowed;
  };
  let next = null;
  if (call.status === 'ringing') {
    const started = new Date(call.startedAt).getTime();
    if (now() - started > RING_MS || (await gone(call.fromDeviceId, started, SEEN_MS))) next = 'missed';
  } else {
    const answered = new Date(call.answeredAt).getTime();
    if ((await gone(call.fromDeviceId, answered, LOST_MS)) || (await gone(call.toDeviceId, answered, LOST_MS))) next = 'ended';
  }
  if (!next) return call;
  if (await move(db, call, next)) {
    notify(db, call.fromDeviceId);
    notify(db, call.toDeviceId);
  }
  return db.collection(CALLS).findOne({ callId: call.callId });
}

/** The call as the holder of `deviceId` sees it. */
function view(call, deviceId) {
  const out = call.fromDeviceId === deviceId;
  return {
    callId: call.callId,
    deviceId,
    direction: out ? 'out' : 'in',
    number: out ? call.toNumber : call.fromNumber,
    status: call.status,
    startedAt: call.startedAt,
    answeredAt: call.answeredAt ?? null,
    endedAt: call.endedAt ?? null,
  };
}

const hidden = (call, deviceId) => Boolean(call.hiddenFor?.includes(deviceId));

/** POST .../calls: rings `number` from the caller's phone. */
async function dial(db, phone, { number } = {}) {
  if (phone.locked) return fail(423, 'passcode_required', 'Unlock this phone first.');
  if (await isJailedCharacter(db, phone.citizenId)) return JAILED();
  const digits = digitsOf(number);
  if (!digits || digits.length > 20) return fail(400, 'invalid_number', 'The number must be up to 20 digits or dashes.');
  if (digits === digitsOf(phone.phoneNumber)) return fail(400, 'own_number', 'That is this phone.');
  const device = await db
    .collection('devices')
    .findOne({ phoneNumber: { $in: [digits, dashed(digits)] } });
  if (!device) return fail(404, 'number_not_found', 'No phone has that number.');
  const toDeviceId = String(device.deviceId ?? device._id);

  seen.set(phone.citizenId, now());
  const blocked = (await phoneStore.readList(db, { deviceId: toDeviceId }, BLOCKED)).list.some(
    (e) => e.number === digitsOf(phone.phoneNumber)
  );
  // A blocked caller learns nothing about the other phone, not even that it is busy.
  for (const id of blocked ? [phone.deviceId] : [phone.deviceId, toDeviceId]) {
    const live = await db.collection(CALLS).findOne({ activeDevices: id });
    if (live && ['ringing', 'active'].includes((await refresh(db, live)).status)) return BUSY();
  }

  const holder = await holderId(db, toDeviceId);
  const reachable =
    !blocked &&
    holder &&
    now() - (seen.get(holder) || 0) <= SEEN_MS &&
    !(await isJailedCharacter(db, holder)) &&
    (await phoneStore.phonesOf(db, holder)).some((p) => p.deviceId === toDeviceId && !p.locked);

  const call = {
    callId: `call_${crypto.randomBytes(12).toString('hex')}`,
    fromDeviceId: phone.deviceId,
    toDeviceId,
    fromNumber: phone.phoneNumber,
    toNumber: device.phoneNumber,
    status: reachable ? 'ringing' : 'unavailable',
    startedAt: new Date(now()),
    ...(reachable ? { activeDevices: [phone.deviceId, toDeviceId] } : { endedAt: new Date(now()) }),
    // A blocked caller leaves no trace on the phone that blocked them.
    ...(blocked ? { hiddenFor: [toDeviceId] } : {}),
  };
  try {
    await db.collection(CALLS).insertOne({ ...call });
  } catch (err) {
    if (err.code === 11000) return BUSY();
    throw err;
  }
  if (reachable) notify(db, toDeviceId);
  return ok({ call: view(call, phone.deviceId) });
}

/** The character's unlocked phones, or { error }. */
async function usablePhones(db, { citizenId, robloxId }) {
  if (!(await ownedCharacter(db, citizenId, robloxId))) return { error: NOT_OWNED() };
  return { ids: (await phoneStore.phonesOf(db, citizenId)).filter((p) => !p.locked).map((p) => p.deviceId) };
}

/** GET .../calls/current: the poll that also makes the character reachable. */
async function current(db, who) {
  const { ids, error } = await usablePhones(db, who);
  if (error) return error;
  if (await jailed(db, who.robloxId)) return ok({ call: null });
  seen.set(who.citizenId, now());
  const mine = (call) => [call.toDeviceId, call.fromDeviceId].find((id) => ids.includes(id));

  for (const id of ids) {
    const live = await db.collection(CALLS).findOne({ activeDevices: id });
    if (live) {
      const call = await refresh(db, live);
      return ok({ call: view(call, mine(call)) });
    }
  }
  const since = new Date(now() - OVER_MS);
  const over = (
    await db
      .collection(CALLS)
      .find({ $or: [{ fromDeviceId: { $in: ids } }, { toDeviceId: { $in: ids } }], endedAt: { $gte: since } })
      .sort({ endedAt: -1 })
      .limit(5)
      .toArray()
  ).find((call) => !hidden(call, mine(call)));
  return ok({ call: over ? view(over, mine(over)) : null });
}

/** POST .../calls/:callId/{answer,decline,hangup} */
async function act(db, who, callId, action) {
  const { ids, error } = await usablePhones(db, who);
  if (error) return error;
  if (await jailed(db, who.robloxId)) return JAILED();
  seen.set(who.citizenId, now());
  let call = await db.collection(CALLS).findOne({ callId: String(callId) });
  const deviceId = call && [call.toDeviceId, call.fromDeviceId].find((id) => ids.includes(id));
  if (!deviceId || hidden(call, deviceId)) return NOT_FOUND();
  const called = call.toDeviceId === deviceId;
  if (!called && action !== 'hangup') return NOT_FOUND();

  call = await refresh(db, call);
  let moved = false;
  if (action === 'answer') {
    moved = call.status === 'ringing' && (await move(db, call, 'active', { answeredAt: new Date(now()) }));
  } else if (action === 'decline') {
    moved = call.status === 'ringing' && (await move(db, call, 'declined'));
  } else if (call.status === 'ringing') {
    moved = await move(db, call, called ? 'declined' : 'missed');
  } else if (call.status === 'active') {
    moved = await move(db, call, 'ended');
  }
  if (!moved) return OVER();
  notify(db, called ? call.fromDeviceId : call.toDeviceId);
  return ok({ call: view(await db.collection(CALLS).findOne({ callId: call.callId }), deviceId) });
}

/** GET .../calls/:callId/voice: a token for the call's own room. */
async function voice(db, who, callId) {
  const { ids, error } = await usablePhones(db, who);
  if (error) return error;
  if (await jailed(db, who.robloxId)) return JAILED();
  let call = await db.collection(CALLS).findOne({ callId: String(callId) });
  const deviceId = call && [call.toDeviceId, call.fromDeviceId].find((id) => ids.includes(id));
  if (!deviceId) return NOT_FOUND();
  seen.set(who.citizenId, now());
  call = await refresh(db, call);
  if (call.status !== 'active') return OVER();
  if (!livekitService.isLiveKitAvailable()) return fail(503, 'voice_not_configured', 'Voice is not available.');
  // Named by the phone, not the character: a call shows a number, not who holds it.
  const token = await livekitService.mintToken({
    identity: `phone-${deviceId}`,
    name: view(call, deviceId).direction === 'out' ? call.fromNumber : call.toNumber,
    room: `call-${call.callId}`,
    ttl: '2h',
  });
  return ok(token);
}

/** GET .../calls: this phone's recent calls, newest first. */
async function recents(db, phone) {
  if (phone.locked) return fail(423, 'passcode_required', 'Unlock this phone first.');
  const calls = await db
    .collection(CALLS)
    .find({ $or: [{ fromDeviceId: phone.deviceId }, { toDeviceId: phone.deviceId }] })
    .sort({ startedAt: -1 })
    .limit(MAX_RECENTS)
    .toArray();
  return ok({ calls: calls.filter((c) => !hidden(c, phone.deviceId)).map((c) => view(c, phone.deviceId)) });
}

async function blockedList(db, phone) {
  if (phone.locked) return fail(423, 'passcode_required', 'Unlock this phone first.');
  return ok({ numbers: (await phoneStore.readList(db, phone, BLOCKED)).list.map((e) => dashed(e.number)) });
}

async function changeBlocked(db, phone, number, add) {
  if (phone.locked) return fail(423, 'passcode_required', 'Unlock this phone first.');
  const digits = digitsOf(number);
  if (!digits || digits.length > 20) return fail(400, 'invalid_number', 'The number must be up to 20 digits or dashes.');
  const result = await phoneStore.updateList(db, phone, BLOCKED, (list) => {
    const rest = list.filter((e) => e.number !== digits);
    if (add && rest.length >= MAX_BLOCKED) return { error: fail(400, 'too_many', 'The block list is full.') };
    return { list: add ? [...rest, { number: digits }] : rest };
  });
  return result.status === 200 ? ok({ numbers: result.body[BLOCKED].map((e) => dashed(e.number)) }) : result;
}

module.exports = { dial, current, act, voice, recents, blockedList, changeBlocked, setClock, setHint, restart };
