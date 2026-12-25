// ============================================================
// Night Town API - EMS (docs/DEPARTMENTS.md, step 1)
// Medical calls are dispatch_calls with service 'medical'. On duty means the
// caller is playing an EMS character, in the server, on the Fire team.
// ============================================================

const { BOARD_MS, BOARD_SIZE, CALLS_PER_MINUTE, clean, insert, players, view } = require('./dispatch');
const { jailed } = require('./giveRules');
const { ownedCharacter } = require('./characterData');
const { hasPermission, effectivePermissions, jobRemoved } = require('./permissions/engine');
const { currentConfig } = require('./permissions/store');
const { getAuthConfig } = require('../config');
const erlcService = require('./erlcService');
const livekitService = require('./livekitService');
const logger = require('../logger');

const CALLS = 'dispatch_calls';
const TEAM = 'Fire';
/** Map units (ER:LC LocationX/Z) a medic may be from a patient; the give radius. */
const radius = () => (Number(process.env.GIVE_RADIUS) > 0 ? Number(process.env.GIVE_RADIUS) : 15);

let now = () => Date.now();
let liveData = erlcService.fetchLiveServerData;
let hint = (citizenId) => livekitService.sendHint('night-town-main', `citizen-${citizenId}`, 'ems', { type: 'treated' });
/** Tests only: stand-ins for the clock, ER:LC and the push channel. */
const setClock = (fake) => { now = fake || (() => Date.now()); };
const setLiveData = (fake) => { liveData = fake || erlcService.fetchLiveServerData; };
const setHint = (fake) => { hint = fake; };

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const NOT_OWNED = () => fail(403, 'citizen_not_found', 'The requested citizen ID does not belong to this Roblox account.');
const NOT_FOUND = () => fail(404, 'call_not_found', 'That call is no longer open.');
const nameOf = (c) => clean(c?.name || `${c?.firstName || ''} ${c?.lastName || ''}`.trim(), 80);

const inServer = async () => {
  const data = await liveData();
  const teams = new Map((data?.players || []).map((e) => [String(e?.Player || '').split(':')[1]?.trim(), e.Team]));
  return { teams, at: new Map(players(data).map((p) => [p.robloxId, p])) };
};

/** The calling medic as an officer reference, or the refusal. */
async function medic(db, { citizenId, robloxId }) {
  const character = await ownedCharacter(db, citizenId, robloxId);
  if (!character) return { error: NOT_OWNED() };
  if (await jailed(db, robloxId)) return { error: fail(403, 'jailed', 'You cannot work while jailed.') };
  const account = await db.collection('accounts').findOne({ 'roblox.id': String(robloxId) });
  const config = currentConfig();
  const perms = effectivePermissions(config, { account, character, ownerDiscordIds: getAuthConfig().ownerDiscordIds });
  if (character.job?.name !== 'ems' || jobRemoved(account, character.job) || !hasPermission(perms, 'ems.powers')) {
    return { error: fail(403, 'not_ems', 'Only EMS members can use this.') };
  }
  const server = await inServer();
  if (account?.activeCitizenId !== character.citizenId || server.teams.get(String(robloxId)) !== TEAM) {
    return { error: fail(403, 'off_duty', 'Join the Fire team in the server to go on duty.') };
  }
  return { me: { robloxId: String(robloxId), citizenId: String(character.citizenId), name: nameOf(character) }, server };
}

const openMedical = () => ({ status: 'open', service: 'medical', createdAt: { $gte: new Date(now() - BOARD_MS) } });

const callView = (call, me) => ({
  ...view(call),
  units: (call.units || []).map((u) => ({ citizenId: u.citizenId, name: u.name })),
  patient: call.caller?.name || '',
  mine: (call.units || []).some((u) => u.citizenId === me.citizenId),
});

/** GET .../calls: open medical calls, newest first. */
async function listCalls(db, caller) {
  const { me, error } = await medic(db, caller);
  if (error) return error;
  const calls = await db.collection(CALLS).find(openMedical()).sort({ createdAt: -1 }).limit(BOARD_SIZE).toArray();
  return ok({ calls: calls.map((call) => callView(call, me)) });
}

/** Takes (or drops) a call. */
async function setTaken(db, caller, callId, taken) {
  const { me, error } = await medic(db, caller);
  if (error) return error;
  const filter = { ...openMedical(), callId: String(callId) };
  const result = await db.collection(CALLS).updateOne(filter, {
    ...(taken ? { $addToSet: { units: me } } : { $pull: { units: { citizenId: me.citizenId } } }),
    $set: { updatedAt: new Date(now()) },
  });
  return result.matchedCount ? ok() : NOT_FOUND();
}

/** POST .../calls/:callId/treated: only next to the patient in the server. */
async function treat(db, caller, callId) {
  const { me, server, error } = await medic(db, caller);
  if (error) return error;
  const call = await db.collection(CALLS).findOne({ ...openMedical(), callId: String(callId) });
  if (!call) return NOT_FOUND();
  const robloxId = String(call.caller?.robloxId || '');
  if (robloxId === me.robloxId) return fail(403, 'self', 'You cannot treat yourself.');
  const account = robloxId ? await db.collection('accounts').findOne({ 'roblox.id': robloxId }) : null;
  const citizenId = call.caller?.citizenId || account?.activeCitizenId;
  const here = server.at.get(me.robloxId)?.coords;
  const there = server.at.get(robloxId)?.coords;
  if (!here || (server.at.has(robloxId) && !there)) return fail(503, 'position_unavailable', 'Player positions are not available right now.');
  if (!there || !citizenId || account?.activeCitizenId !== citizenId || Math.hypot(here.x - there.x, here.y - there.y) > radius()) {
    return fail(403, 'not_nearby', 'You have to be next to the patient in the server.');
  }
  const character = await db.collection('characters').findOne({ citizenId: String(citizenId), robloxId });
  if (!character) return fail(403, 'not_nearby', 'You have to be next to the patient in the server.');
  const at = new Date(now());
  const result = await db.collection(CALLS).updateOne(
    { callId: call.callId, status: 'open', treatedAt: { $exists: false } },
    {
      $set: {
        status: 'closed',
        closedBy: me,
        closedAt: at,
        updatedAt: at,
        treatedAt: at,
        treatedBy: me,
        patient: { robloxId, citizenId: String(citizenId), name: nameOf(character) },
      },
    }
  );
  if (!result.matchedCount) return NOT_FOUND();
  Promise.resolve()
    .then(() => hint(String(citizenId)))
    .catch((err) => logger.warn('[EMS] Push failed', { error: err.message }));
  return ok();
}

/** POST .../down: the death screen's emergency button; no phone needed. */
async function callFromDeathScreen(db, { citizenId, robloxId }, { message } = {}) {
  const character = await ownedCharacter(db, citizenId, robloxId);
  if (!character) return NOT_OWNED();
  if (await jailed(db, robloxId)) return fail(403, 'jailed', 'You cannot call 911 while jailed.');
  const mine = { 'caller.robloxId': String(robloxId) };
  const open = await db.collection(CALLS).findOne({ ...openMedical(), ...mine, 'caller.citizenId': character.citizenId });
  if (open) return ok({ callId: open.callId });
  const recent = await db.collection(CALLS).countDocuments({ ...mine, createdAt: { $gte: new Date(now() - 60000) } });
  if (recent >= CALLS_PER_MINUTE) return fail(429, 'too_many_calls', 'Wait a minute before calling 911 again.');
  const here = (await inServer()).at.get(String(robloxId));
  const name = nameOf(character);
  const text = clean(message, 300);
  const call = await insert(db, {
    source: 'phone',
    team: TEAM,
    service: 'medical',
    code: '911',
    title: 'Medical emergency',
    message: `${name}${text ? `: ${text}` : ''}`.slice(0, 500),
    priority: 1,
    coords: here?.coords,
    street: here?.street || '',
    postal: here?.postal || '',
    caller: { robloxId: String(robloxId), citizenId: character.citizenId, name },
  });
  return ok({ callId: call.callId });
}

/** GET .../treatment?since=: whether this character was treated after `since` (ms). */
async function treatment(db, { citizenId, robloxId }, since) {
  if (!(await ownedCharacter(db, citizenId, robloxId))) return NOT_OWNED();
  const from = Number(since);
  if (!(from > 0)) return fail(400, 'invalid_input', 'Send since, the time the character went down.');
  const call = await db
    .collection(CALLS)
    .findOne({ 'patient.citizenId': String(citizenId), treatedAt: { $gt: new Date(Math.max(from, now() - BOARD_MS)) } });
  return ok(call ? { treated: true, at: new Date(call.treatedAt).getTime(), by: call.treatedBy?.name || '' } : { treated: false });
}

module.exports = { listCalls, setTaken, treat, callFromDeathScreen, treatment, setClock, setLiveData, setHint };
