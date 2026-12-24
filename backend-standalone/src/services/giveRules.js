// ============================================================
// Night Town API - Who may give an item to whom (docs/PHONE.md, part 1b)
// On top of the inventory move in characterData.giveItem: neither side is
// jailed, job-issued equipment stays put, and both players are close
// together in the ER:LC server. ER:LC knows the Roblox account only; which
// character it plays is the last one the app asked a voice token for (on
// entering the game and on every switch). No other character of an account is
// ever named, so nobody learns whose alts are whose.
// ============================================================

const { giveItem, ownedCharacter, fail } = require('./characterData');
const { getCatalogue } = require('./items');
const { isJailed } = require('./jail');
const { fetchLiveServerData } = require('./erlcService');

const NOT_OWNED = () => fail(403, 'citizen_not_found', 'The requested citizen ID does not belong to this Roblox account.');
const NO_POSITION = () => fail(503, 'position_unavailable', 'Player positions are not available right now.');

/** Map units (ER:LC LocationX/Z). Tune with GIVE_RADIUS after trying it in game. */
const radius = () => (Number(process.env.GIVE_RADIUS) > 0 ? Number(process.env.GIVE_RADIUS) : 15);

let liveData = fetchLiveServerData;
/** Tests only: a stand-in for ER:LC; no argument restores it. */
const setLiveData = (fake) => { liveData = fake || fetchLiveServerData; };

/** robloxId -> { x, z } (or null without a location) for everyone in the server. */
async function positions() {
  const data = await liveData();
  const found = new Map();
  for (const entry of data?.players || []) {
    const robloxId = typeof entry?.Player === 'string' ? entry.Player.split(':')[1]?.trim() : '';
    if (!robloxId) continue;
    const { LocationX: x, LocationZ: z } = entry.Location || {};
    found.set(robloxId, Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null);
  }
  return found;
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Remembers the character an account is playing. */
async function recordActive(db, robloxId, citizenId) {
  await db.collection('accounts').updateOne(
    { 'roblox.id': String(robloxId) },
    { $set: { activeCitizenId: String(citizenId), activeCitizenAt: new Date() } }
  );
}

/** An MDT sentence, or a Jail role given by hand. */
async function jailed(db, robloxId) {
  if (await isJailed(db, robloxId)) return true;
  const account = await db.collection('accounts').findOne({ 'roblox.id': String(robloxId) });
  return Boolean(account?.discordSync?.flags?.includes('jailed'));
}

const senderJailed = () => fail(403, 'jailed', 'You cannot give items while jailed.');

/**
 * GET .../inventory/nearby: the character each account close to the caller is
 * playing, nearest first. An account that has named none is left out.
 */
async function nearbyPlayers(db, { citizenId, robloxId }) {
  if (!(await ownedCharacter(db, citizenId, robloxId))) return NOT_OWNED();
  if (await jailed(db, robloxId)) return senderJailed();
  const at = await positions();
  if (at.size === 0 || at.get(String(robloxId)) === null) return NO_POSITION();
  const here = at.get(String(robloxId));
  if (!here) return { status: 200, body: { success: true, players: [] } };

  const close = new Map();
  for (const [id, there] of at) {
    if (id !== String(robloxId) && there && distance(here, there) <= radius()) {
      close.set(id, Math.round(distance(here, there)));
    }
  }
  const accounts = await db
    .collection('accounts')
    .find({ 'roblox.id': { $in: [...close.keys()] } }, { projection: { roblox: 1, activeCitizenId: 1 } })
    .toArray();
  const players = [];
  for (const account of accounts) {
    if (!account.activeCitizenId) continue;
    const character = await db
      .collection('characters')
      .findOne(
        { citizenId: account.activeCitizenId, robloxId: String(account.roblox.id) },
        { projection: { citizenId: 1, name: 1, firstName: 1, lastName: 1 } }
      );
    if (!character) continue;
    players.push({
      citizenId: character.citizenId,
      name: character.name || `${character.firstName || ''} ${character.lastName || ''}`.trim(),
      distance: close.get(String(account.roblox.id)),
    });
  }
  players.sort((x, y) => x.distance - y.distance);
  return { status: 200, body: { success: true, players } };
}

/** POST .../inventory/give, with the rules applied before anything moves. */
async function giveNearby(db, args) {
  const { citizenId, robloxId, targetCitizenId } = args;
  if (!(await ownedCharacter(db, citizenId, robloxId))) return NOT_OWNED();
  if (await jailed(db, robloxId)) return senderJailed();

  const targetId = typeof targetCitizenId === 'string' ? targetCitizenId.trim() : '';
  const target = /^\d{1,9}$/.test(targetId) && targetId !== citizenId
    ? await db.collection('characters').findOne({ citizenId: targetId }, { projection: { robloxId: 1 } })
    : null;
  // A bad or unknown target gets giveItem's own answer.
  if (!target) return giveItem(db, args);

  const at = await positions();
  const here = at.get(String(robloxId));
  const there = at.get(String(target.robloxId));
  if (at.size === 0 || here === null || there === null) return NO_POSITION();
  // A character its account is not playing is not there to take anything.
  const owner = await db.collection('accounts').findOne({ 'roblox.id': String(target.robloxId) }, { projection: { activeCitizenId: 1 } });
  if (!here || !there || distance(here, there) > radius() || owner?.activeCitizenId !== targetId) {
    return fail(403, 'not_nearby', 'You have to be next to them in the server.');
  }
  // Only said to someone next to them: from afar it would tell who is jailed,
  // and so which citizen IDs share an account.
  if (await jailed(db, target.robloxId)) return fail(409, 'target_jailed', 'That citizen is jailed.');

  const catalogue = await getCatalogue(db);
  return giveItem(db, {
    ...args,
    canGive: (item) => !/_equipment$/.test(catalogue.get(item.name)?.category || ''),
  });
}

module.exports = { jailed, giveNearby, nearbyPlayers, recordActive, setLiveData };
