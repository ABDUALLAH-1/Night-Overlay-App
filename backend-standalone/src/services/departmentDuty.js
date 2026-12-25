// ============================================================
// Night Town API - Who is on duty for a department screen (docs/DEPARTMENTS.md)
// The caller is playing a character of that job, in the server, on its team.
// ============================================================

const { players, clean } = require('./dispatch');
const { jailed } = require('./giveRules');
const { ownedCharacter } = require('./characterData');
const { hasPermission, effectivePermissions, jobRemoved } = require('./permissions/engine');
const { currentConfig } = require('./permissions/store');
const { getAuthConfig } = require('../config');

const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const nameOf = (c) => clean(c?.name || `${c?.firstName || ''} ${c?.lastName || ''}`.trim(), 80);

/** ER:LC teams and places by Roblox ID. */
async function inServer(liveData) {
  const data = await liveData();
  const teams = new Map((data?.players || []).map((e) => [String(e?.Player || '').split(':')[1]?.trim(), e.Team]));
  return { teams, at: new Map(players(data).map((p) => [p.robloxId, p])) };
}

/** The worker as an officer reference and their character, or the refusal. */
async function onDutyAs(db, { citizenId, robloxId }, { jobId, permission, team, label }, liveData) {
  const character = await ownedCharacter(db, citizenId, robloxId);
  if (!character) return { error: fail(403, 'citizen_not_found', 'The requested citizen ID does not belong to this Roblox account.') };
  if (await jailed(db, robloxId)) return { error: fail(403, 'jailed', 'You cannot work while jailed.') };
  const account = await db.collection('accounts').findOne({ 'roblox.id': String(robloxId) });
  const perms = effectivePermissions(currentConfig(), { account, character, ownerDiscordIds: getAuthConfig().ownerDiscordIds });
  if (character.job?.name !== jobId || jobRemoved(account, character.job) || !hasPermission(perms, permission)) {
    return { error: fail(403, `not_${jobId}`, `Only ${label} members can use this.`) };
  }
  const server = await inServer(liveData);
  if (account?.activeCitizenId !== character.citizenId || server.teams.get(String(robloxId)) !== team) {
    return { error: fail(403, 'off_duty', `Join the ${team} team in the server to go on duty.`) };
  }
  return { me: { robloxId: String(robloxId), citizenId: String(character.citizenId), name: nameOf(character) }, character, server };
}

module.exports = { onDutyAs, inServer, nameOf };
