// ============================================================
// Night Town API - CrewLink (docs/PHONE.md, part 7b)
// Any player makes a group and adds others by code or by inviting someone next
// to them; members see each other's ER:LC location. A location is shown only
// while that account plays that very character, and is never stored.
// ============================================================

const crypto = require('node:crypto');
const { usable } = require('./cityApps');
const ads = require('./advertStore');
const giveRules = require('./giveRules');
const erlcService = require('./erlcService');

const GROUPS = 'crew_groups';
const MAX_GROUPS = 10; // groups one character can be in
const MAX_MEMBERS = 50;
const MAX_INVITES = 50;
const MAX_PINGS = 20;
const ROLES = { guest: 1, member: 2, moderator: 3, coordinator: 4, owner: 5 };
const PING_TYPES = ['meeting', 'danger', 'help', 'target', 'info'];
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const invalid = (message) => fail(400, 'invalid_request', message);
const NO_GROUP = () => fail(404, 'group_not_found', 'No such group.');
const DENIED = () => fail(403, 'not_authorized', 'Your role in this group does not allow this.');
const NO_PROFILE = () => fail(409, 'profile_required', 'Create your profile first.');
const GROUP_LIMIT = () => fail(409, 'group_limit', `You can be in ${MAX_GROUPS} groups at most.`);

let liveData = erlcService.fetchLiveServerData;
/** Tests only: a stand-in for ER:LC. */
const setLiveData = (fake) => { liveData = fake || erlcService.fetchLiveServerData; };

const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
const newCode = () => Array.from(crypto.randomBytes(8), (byte) => CODE_LETTERS[byte % CODE_LETTERS.length]).join('');
const line = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');

const memberOf = (group, citizenId) => (group?.members || []).find((m) => m.citizenId === citizenId);
const groupsOf = (db, citizenId) => db.collection(GROUPS).find({ 'members.citizenId': citizenId }).limit(MAX_GROUPS).toArray();

/** The profile's name, or null: members are named by their profile, never the character. */
const myProfile = (db, citizenId) => db.collection('app_accounts').findOne({ app: 'crewlink', citizenId });

async function profileNames(db, ids) {
  const docs = await db.collection('app_accounts').find({ app: 'crewlink', citizenId: { $in: ids } }).toArray();
  return new Map(docs.map((d) => [d.citizenId, { name: d.displayName, avatarMediaId: d.avatarMediaId || null }]));
}

/** citizenId -> { x, y } for members who are in the server as that character and share. */
async function locations(db, members) {
  const sharing = members.filter((m) => m.sharing !== false);
  const data = await liveData();
  const at = new Map();
  for (const entry of data?.players || []) {
    const robloxId = typeof entry?.Player === 'string' ? entry.Player.split(':')[1]?.trim() : '';
    const { LocationX: x, LocationZ: y } = entry.Location || {};
    if (robloxId) at.set(robloxId, Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null);
  }
  const accounts = await db
    .collection('accounts')
    .find({ 'roblox.id': { $in: sharing.map((m) => m.robloxId) } }, { projection: { roblox: 1, activeCitizenId: 1 } })
    .toArray();
  const playing = new Map(accounts.map((a) => [String(a.roblox.id), a.activeCitizenId]));
  const found = new Map();
  for (const m of sharing) {
    if (at.has(m.robloxId) && playing.get(m.robloxId) === m.citizenId) found.set(m.citizenId, at.get(m.robloxId));
  }
  return found;
}

async function members(db, group, me) {
  const names = await profileNames(db, group.members.map((m) => m.citizenId));
  const at = await locations(db, group.members);
  return group.members.map((m) => ({
    id: m.citizenId,
    name: names.get(m.citizenId)?.name || '',
    avatarMediaId: names.get(m.citizenId)?.avatarMediaId || null,
    role: m.role,
    isMe: m.citizenId === me.ref.citizenId,
    sharing: m.sharing !== false,
    online: at.has(m.citizenId),
    coords: at.get(m.citizenId) || null,
  }));
}

const pings = (group) => (group.pings || []).map((p) => ({ ...p, createdAt: new Date(p.createdAt).getTime() }));

/** GET .../crew?groupId=: everything the app opens with. */
async function overview(db, phone, me, { groupId } = {}) {
  const id = me.ref.citizenId;
  const [profile, groups, invited] = await Promise.all([
    myProfile(db, id),
    groupsOf(db, id),
    db.collection(GROUPS).find({ 'invites.citizenId': id }).limit(MAX_GROUPS).toArray(),
  ]);
  const active = groups.find((g) => g.groupId === groupId) || groups[0] || null;
  const inviters = await profileNames(db, invited.map((g) => g.invites.find((i) => i.citizenId === id)?.invitedBy));
  return ok({
    profile: profile
      ? { exists: true, id, displayName: profile.displayName, avatarMediaId: profile.avatarMediaId || null, sharing: groups.every((g) => memberOf(g, id).sharing !== false) }
      : { exists: false },
    groups: groups.map((g) => ({ id: g.groupId, name: g.name, role: memberOf(g, id).role, memberCount: g.members.length })),
    activeGroup: active
      ? {
          id: active.groupId,
          name: active.name,
          role: memberOf(active, id).role,
          // Only those who may invite see the code.
          code: ROLES[memberOf(active, id).role] >= ROLES.moderator ? active.code : null,
          members: await members(db, active, me),
          pings: pings(active),
        }
      : null,
    invitations: invited.map((g) => ({
      id: g.groupId,
      groupName: g.name,
      inviterName: inviters.get(g.invites.find((i) => i.citizenId === id)?.invitedBy)?.name || '',
    })),
    limits: { groups: MAX_GROUPS, members: MAX_MEMBERS, nearbyDistance: Number(process.env.GIVE_RADIUS) > 0 ? Number(process.env.GIVE_RADIUS) : 15 },
  });
}

/**
 * Applies `edit(group)` (returns { set } or a refusal) against the revision it
 * read, so two changes at once cannot overwrite each other.
 */
async function change(db, groupId, edit) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const group = await db.collection(GROUPS).findOne({ groupId: String(groupId) });
    if (!group) return NO_GROUP();
    const result = edit(group);
    if (!result.set) return result;
    const written = await db
      .collection(GROUPS)
      .updateOne({ groupId: group.groupId, revision: group.revision }, { $set: { ...result.set, revision: group.revision + 1, updatedAt: new Date() } });
    if (written.matchedCount) return ok(result.body || {});
  }
  return fail(409, 'revision_conflict', 'The group changed; try again.');
}

/** A change made by a member whose role is at least `role`. Outsiders see no group. */
const asMember = (db, me, groupId, role, edit) =>
  change(db, groupId, (group) => {
    const mine = memberOf(group, me.ref.citizenId);
    if (!mine) return NO_GROUP();
    return ROLES[mine.role] >= ROLES[role] ? edit(group, mine) : DENIED();
  });

const newMember = (me, role, sharing) => ({
  citizenId: me.ref.citizenId,
  robloxId: me.ref.robloxId,
  name: me.ref.name,
  role,
  sharing,
  joinedAt: new Date(),
});

/** Checks before a character creates or joins a group; { sharing } or { refused }. */
async function joining(db, me) {
  if (!(await myProfile(db, me.ref.citizenId))) return { refused: NO_PROFILE() };
  const groups = await groupsOf(db, me.ref.citizenId);
  if (groups.length >= MAX_GROUPS) return { refused: GROUP_LIMIT() };
  return { sharing: groups.every((g) => memberOf(g, me.ref.citizenId).sharing !== false) };
}

const profile = (db, phone, me, input) => ads.writeProfile(db, phone, me, 'crewlink', input);

async function setSharing(db, phone, me, input) {
  const sharing = input?.sharing !== false;
  for (const group of await groupsOf(db, me.ref.citizenId)) {
    await asMember(db, me, group.groupId, 'guest', (g) => ({
      set: { members: g.members.map((m) => (m.citizenId === me.ref.citizenId ? { ...m, sharing } : m)) },
    }));
  }
  return ok({});
}

async function create(db, phone, me, input) {
  const { sharing, refused } = await joining(db, me);
  if (refused) return refused;
  const name = line(input?.name, 32);
  if (name.length < 2) return invalid('Give the group a name.');
  const at = new Date();
  const group = { groupId: newId('crw'), name, code: newCode(), members: [newMember(me, 'owner', sharing)], invites: [], pings: [], revision: 1, createdAt: at, updatedAt: at };
  await db.collection(GROUPS).insertOne(group);
  return ok({ groupId: group.groupId });
}

async function rename(db, phone, me, groupId, input) {
  const name = line(input?.name, 32);
  if (name.length < 2) return invalid('Give the group a name.');
  return asMember(db, me, groupId, 'coordinator', () => ({ set: { name } }));
}

async function remove(db, phone, me, groupId) {
  const group = await db.collection(GROUPS).findOne({ groupId: String(groupId) });
  if (!memberOf(group, me.ref.citizenId)) return NO_GROUP();
  if (memberOf(group, me.ref.citizenId).role !== 'owner') return DENIED();
  await db.collection(GROUPS).deleteOne({ groupId: group.groupId });
  return ok({});
}

const rotateCode = (db, phone, me, groupId) =>
  asMember(db, me, groupId, 'moderator', () => {
    const code = newCode();
    return { set: { code }, body: { code } };
  });

/** Adds the caller, dropping any invite. Used by a code and by accepting one. */
async function join(db, me, groupId, check) {
  const { sharing, refused } = await joining(db, me);
  if (refused) return refused;
  return change(db, groupId, (group) => {
    const no = check(group);
    if (no) return no;
    const invites = (group.invites || []).filter((i) => i.citizenId !== me.ref.citizenId);
    if (memberOf(group, me.ref.citizenId)) return { set: { invites }, body: { groupId: group.groupId } };
    if (group.members.length >= MAX_MEMBERS) return fail(409, 'group_full', 'This group is full.');
    return { set: { invites, members: [...group.members, newMember(me, 'member', sharing)] }, body: { groupId: group.groupId } };
  });
}

async function joinByCode(db, phone, me, input) {
  const code = line(input?.code, 8).toUpperCase();
  const group = code.length === 8 ? await db.collection(GROUPS).findOne({ code }) : null;
  if (!group) return fail(404, 'code_not_found', 'No group has this code.');
  // The code may have been replaced while joining.
  return join(db, me, group.groupId, (g) => (g.code === code ? null : fail(404, 'code_not_found', 'No group has this code.')));
}

/** GET .../crew/nearby: who is standing next to the caller, as Give sees it. */
function nearby(db, phone, me) {
  return giveRules.nearbyPlayers(db, { citizenId: me.ref.citizenId, robloxId: me.ref.robloxId });
}

async function invite(db, phone, me, groupId, input) {
  const near = await nearby(db, phone, me);
  if (near.status !== 200) return near;
  const citizenId = String(input?.citizenId || '');
  if (!near.body.players.some((p) => p.citizenId === citizenId)) return fail(403, 'not_nearby', 'You have to be next to them in the server.');
  return asMember(db, me, groupId, 'moderator', (group) => {
    if (memberOf(group, citizenId)) return fail(409, 'already_member', 'They are already in the group.');
    const invites = (group.invites || []).filter((i) => i.citizenId !== citizenId);
    if (invites.length >= MAX_INVITES) return fail(409, 'invite_limit', 'Too many invitations are waiting.');
    return { set: { invites: [...invites, { citizenId, invitedBy: me.ref.citizenId, createdAt: new Date() }] } };
  });
}

async function answerInvite(db, phone, me, groupId, input) {
  const invited = (group) => (group.invites || []).some((i) => i.citizenId === me.ref.citizenId);
  const gone = () => fail(404, 'invite_not_found', 'This invitation is gone.');
  if (input?.accepted === true) return join(db, me, groupId, (group) => (invited(group) ? null : gone()));
  return change(db, groupId, (group) =>
    invited(group) ? { set: { invites: group.invites.filter((i) => i.citizenId !== me.ref.citizenId) } } : gone()
  );
}

/** A role can be changed, or a member removed, only from below your own. */
const overMember = (db, me, groupId, citizenId, role, edit) =>
  asMember(db, me, groupId, role, (group, mine) => {
    const target = memberOf(group, String(citizenId));
    if (!target) return fail(404, 'member_not_found', 'They are not in this group.');
    return ROLES[target.role] < ROLES[mine.role] ? edit(group, target, mine) : DENIED();
  });

const setRole = (db, phone, me, groupId, citizenId, input) =>
  overMember(db, me, groupId, citizenId, 'coordinator', (group, target, mine) => {
    const role = input?.role;
    if (!Object.hasOwn(ROLES, role) || ROLES[role] >= ROLES[mine.role]) return DENIED();
    return { set: { members: group.members.map((m) => (m === target ? { ...m, role } : m)) } };
  });

const removeMember = (db, phone, me, groupId, citizenId) =>
  overMember(db, me, groupId, citizenId, 'moderator', (group, target) => ({
    set: { members: group.members.filter((m) => m !== target) },
  }));

const transfer = (db, phone, me, groupId, input) =>
  overMember(db, me, groupId, input?.citizenId, 'owner', (group, target) => ({
    set: {
      members: group.members.map((m) =>
        m === target ? { ...m, role: 'owner' } : m.citizenId === me.ref.citizenId ? { ...m, role: 'coordinator' } : m
      ),
    },
  }));

async function leave(db, phone, me, groupId) {
  const group = await db.collection(GROUPS).findOne({ groupId: String(groupId) });
  const mine = memberOf(group, me.ref.citizenId);
  if (!mine) return NO_GROUP();
  if (mine.role === 'owner' && group.members.length > 1) return fail(409, 'owner_must_transfer', 'Hand the group to someone first.');
  if (group.members.length === 1) {
    await db.collection(GROUPS).deleteOne({ groupId: group.groupId });
    return ok({});
  }
  return asMember(db, me, groupId, 'guest', (g) => ({ set: { members: g.members.filter((m) => m.citizenId !== me.ref.citizenId) } }));
}

async function addPing(db, phone, me, groupId, input) {
  if (!PING_TYPES.includes(input?.type)) return invalid('Unknown ping type.');
  let coords = { x: Number(input.coords?.x), y: Number(input.coords?.y) };
  if (input.useCurrent) {
    const group = await db.collection(GROUPS).findOne({ groupId: String(groupId) });
    const mine = memberOf(group, me.ref.citizenId);
    coords = mine ? (await locations(db, [{ ...mine, sharing: true }])).get(me.ref.citizenId) : null;
    if (mine && !coords) return fail(404, 'not_in_game', 'You are not in the server right now.');
  }
  if (coords && !(Number.isFinite(coords.x) && Number.isFinite(coords.y))) return invalid('A ping needs a position.');
  return asMember(db, me, groupId, 'member', (group) => {
    const ping = { id: newId('png'), type: input.type, label: line(input.label, 48), coords, createdBy: me.ref.citizenId, createdAt: new Date() };
    return { set: { pings: [...(group.pings || []), ping].slice(-MAX_PINGS) } };
  });
}

const removePing = (db, phone, me, groupId, pingId) =>
  asMember(db, me, groupId, 'guest', (group, mine) => {
    const ping = (group.pings || []).find((p) => p.id === String(pingId));
    if (!ping) return fail(404, 'ping_not_found', 'No such ping.');
    if (ping.createdBy !== mine.citizenId && ROLES[mine.role] < ROLES.moderator) return DENIED();
    return { set: { pings: group.pings.filter((p) => p !== ping) } };
  });

/** GET .../crew/groups/:groupId/live: the map refresh. */
async function live(db, phone, me, groupId) {
  const group = await db.collection(GROUPS).findOne({ groupId: String(groupId) });
  if (!memberOf(group, me.ref.citizenId)) return NO_GROUP();
  return ok({ members: await members(db, group, me), pings: pings(group) });
}

/** A deleted character leaves every group; an ownerless group passes on. */
async function forget(db, citizenId) {
  const groups = await db.collection(GROUPS).find({ $or: [{ 'members.citizenId': citizenId }, { 'invites.citizenId': citizenId }] }).toArray();
  for (const found of groups) {
    let empty = false;
    await change(db, found.groupId, (group) => {
      const members = group.members.filter((m) => m.citizenId !== citizenId);
      if (members.length && !members.some((m) => m.role === 'owner')) {
        const heir = members.reduce((best, m) => (ROLES[m.role] > ROLES[best.role] ? m : best));
        members[members.indexOf(heir)] = { ...heir, role: 'owner' };
      }
      empty = members.length === 0;
      return { set: { members, invites: (group.invites || []).filter((i) => i.citizenId !== citizenId) } };
    });
    if (empty) await db.collection(GROUPS).deleteOne({ groupId: found.groupId });
  }
}

module.exports = {
  overview: usable(overview),
  profile: usable(profile),
  setSharing: usable(setSharing),
  create: usable(create),
  rename: usable(rename),
  remove: usable(remove),
  rotateCode: usable(rotateCode),
  joinByCode: usable(joinByCode),
  nearby: usable(nearby),
  invite: usable(invite),
  answerInvite: usable(answerInvite),
  setRole: usable(setRole),
  removeMember: usable(removeMember),
  transfer: usable(transfer),
  leave: usable(leave),
  addPing: usable(addPing),
  removePing: usable(removePing),
  live: usable(live),
  forget,
  setLiveData,
};
