// ============================================================
// Night Town API - Owner dashboard: players, moderation, jobs, gangs and
// money (docs/ROLES-PERMISSIONS.md section 9, second half).
//
// Guards for everyone but the Owner: you can't act on an account whose
// staff rank is at or above yours; a boss sets grades only below their own
// and never below what Discord gives. Every action is audited.
// ============================================================

const crypto = require('crypto');
const { hasPermission, effectivePermissions, jobGrade, jobPermissions, gangPermissions, jobRemoved } = require('./permissions/engine');
const { revokeAllSessions, publicAccount } = require('./accounts');

const fail = (status, error, message, extra = {}) => ({ status, body: { success: false, error, message, ...extra } });
const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const CITIZEN_ID = /^\d{1,9}$/;
const ACCOUNT_ID = /^[\w-]{1,40}$/;
const ID = /^[a-z][a-z0-9_]{0,39}$/;
const MAX_BAN_DAYS = 3650;
const MAX_MONEY = 100_000_000;

function text(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
}

function reasonOf(body) {
  const reason = text(body?.reason, 500);
  return reason.length >= 3 ? reason : null;
}
const NEED_REASON = fail(400, 'reason_required', 'A reason is required.');

async function audit(db, actor, action, target, details, reason, before) {
  await db.collection('admin_audit').insertOne({
    action,
    ...(before ? { before } : {}),
    actor: { type: 'account', accountId: actor?.accountId || null },
    target,
    ...(reason ? { reason } : {}),
    after: details ?? null,
    createdAt: new Date(),
  });
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Staff level of another account, using the same rules as the engine. */
function levelOf(config, account, ownerDiscordIds) {
  return effectivePermissions(config, { account, ownerDiscordIds });
}

/** Refuses acting on an account at or above the caller's staff level. */
function outranks(perms, targetPerms) {
  if (perms.owner) return !targetPerms.owner;
  return !targetPerms.owner && targetPerms.level < perms.level;
}

// ---------- players ----------

function characterSummary(c) {
  return {
    citizenId: c.citizenId,
    name: c.name || [c.firstName, c.lastName].filter(Boolean).join(' '),
    job: c.job ? { name: c.job.name, label: c.job.label, grade: c.job.grade ?? 0, gradeName: c.job.gradeName, units: c.job.units || [], source: c.job.source || 'app' } : null,
    gang: c.gang ? { name: c.gang.name, grade: c.gang.grade ?? 0, source: c.gang.source || 'app' } : null,
    cash: c.cash ?? 0,
    bank: c.bank ?? 0,
  };
}

/** What a boss needs about a member: no cash, bank or other job. */
function rosterEntry(c, kind) {
  const { citizenId, name, [kind]: held } = characterSummary(c);
  return { citizenId, name, [kind]: held };
}

/** Every account with a staff rank (and the Owner ids), highest level first. */
async function listStaff(db, config, ownerDiscordIds = []) {
  const ranks = new Map((config.staffRanks || []).map((r) => [r.rankId, r]));
  const rows = await db
    .collection('accounts')
    .find({ $or: [{ staffRank: { $in: [...ranks.keys()].filter((id) => id !== 'player') } }, { 'discord.id': { $in: ownerDiscordIds.map(String) } }] })
    .limit(500)
    .toArray();
  const items = rows.map((a) => {
    const perms = effectivePermissions(config, { account: a, ownerDiscordIds });
    const rank = ranks.get(perms.rankId);
    const sync = a.discordSync || {};
    return {
      accountId: a.accountId,
      username: a.roblox?.username,
      displayName: a.roblox?.displayName,
      discordUsername: a.discord?.username,
      staffRank: { rankId: perms.rankId, label: rank?.label ?? perms.rankId, labelAr: rank?.labelAr ?? null, level: perms.level },
      // Staff functions (Developer, Hosts) give keys through Discord roles.
      functions: sync.permissions || [],
      onVacation: (sync.deny || []).includes('admin.*') && Boolean(sync.staffRank),
      staffWarnings: sync.records?.staffWarn || 0,
      status: a.status || 'active',
    };
  });
  items.sort((x, y) => y.staffRank.level - x.staffRank.level || String(x.username).localeCompare(String(y.username)));
  return ok({ items });
}

async function searchPlayers(db, q) {
  const query = text(q, 40);
  if (query.length < 2) return fail(400, 'query_too_short', 'Search with at least 2 characters.');
  const rx = { $regex: escapeRegex(query), $options: 'i' };
  const found = new Map();
  const accounts = await db
    .collection('accounts')
    .find({ $or: [{ accountId: query }, { 'roblox.id': query }, { 'discord.id': query }, { 'roblox.username': rx }, { 'roblox.displayName': rx }, { 'discord.username': rx }] })
    .limit(25)
    .toArray();
  for (const a of accounts) found.set(a.accountId, a);
  // Characters by citizen ID or name, then their accounts (by Roblox id).
  const characters = await db.collection('characters').find({ $or: [{ citizenId: query }, { name: rx }] }).limit(25).toArray();
  for (const c of characters) {
    const a = await db.collection('accounts').findOne({ 'roblox.id': String(c.robloxId) });
    if (a) found.set(a.accountId, a);
  }
  return ok({
    items: [...found.values()].slice(0, 25).map((a) => ({
      accountId: a.accountId,
      username: a.roblox?.username,
      displayName: a.roblox?.displayName,
      discordUsername: a.discord?.username,
      staffRank: a.staffRank || null,
      status: a.status || 'active',
    })),
  });
}

async function playerPage(db, accountId) {
  if (!ACCOUNT_ID.test(String(accountId))) return fail(400, 'invalid_account', 'Unknown account.');
  const account = await db.collection('accounts').findOne({ accountId });
  if (!account) return fail(404, 'account_not_found', 'No account has that id.');
  const characters = await db.collection('characters').find({ robloxId: String(account.roblox?.id) }).toArray();
  const history = await db.collection('admin_audit').find({ 'target.id': accountId }).sort({ createdAt: -1 }).limit(50).toArray();
  const sync = account.discordSync || {};
  return ok({
    player: {
      ...publicAccount(account),
      staffRank: account.staffRank || null,
      status: account.status || 'active',
      ban: account.ban || null,
      badges: sync.badges || [],
      licences: sync.licences || [],
      records: sync.records || {},
      discordJobs: sync.jobs || {},
      discordGangs: sync.gangs || {},
      roleCharacters: account.roleCharacters || {},
      warnings: account.warnings || [],
      notes: account.notes || [],
      characters: characters.map(characterSummary),
      history: history.map(({ _id, ...row }) => row),
    },
  });
}

/**
 * warn, kick, ban, unban and notes. `ctx` = { config, perms, actor, ownerDiscordIds }.
 * Each needs its own key (checked by the route); here the rank guard and input.
 */
async function moderate(db, ctx, { accountId, action, body }) {
  if (!ACCOUNT_ID.test(String(accountId))) return fail(400, 'invalid_account', 'Unknown account.');
  const accounts = db.collection('accounts');
  const target = await accounts.findOne({ accountId });
  if (!target) return fail(404, 'account_not_found', 'No account has that id.');
  if (target.accountId === ctx.actor?.accountId && action !== 'notes') return fail(400, 'not_yourself', 'You cannot do this to yourself.');
  if (!outranks(ctx.perms, levelOf(ctx.config, target, ctx.ownerDiscordIds))) {
    return fail(403, 'rank_too_high', 'This player is staff at or above your rank.');
  }
  const reason = reasonOf(body);
  if (!reason) return NEED_REASON;
  const by = ctx.actor?.accountId || null;
  const now = new Date();
  const entry = { id: crypto.randomBytes(6).toString('hex'), by, at: now };

  switch (action) {
    case 'warn':
      await accounts.updateOne({ accountId }, { $push: { warnings: { ...entry, reason } } });
      break;
    case 'notes':
      await accounts.updateOne({ accountId }, { $push: { notes: { ...entry, text: reason } } });
      break;
    case 'kick':
      entry.sessions = await revokeAllSessions(db, accountId, 'staff_kick');
      break;
    case 'ban': {
      let until = null;
      if (body?.days !== undefined && body.days !== null) {
        if (!Number.isInteger(body.days) || body.days < 1 || body.days > MAX_BAN_DAYS) return fail(400, 'invalid_days', `days is 1 to ${MAX_BAN_DAYS}, or left out for a permanent ban.`);
        until = new Date(now.getTime() + body.days * 86_400_000);
      }
      await accounts.updateOne({ accountId }, { $set: { status: 'banned', ban: { reason, by, at: now, until } } });
      entry.sessions = await revokeAllSessions(db, accountId, 'staff_ban');
      entry.until = until;
      break;
    }
    case 'unban':
      if (target.status !== 'banned') return fail(409, 'not_banned', 'This player is not banned.');
      await accounts.updateOne({ accountId }, { $set: { status: 'active', ban: null } });
      break;
    default:
      return fail(400, 'invalid_action', 'Unknown action.');
  }
  await audit(db, ctx.actor, `player_${action}`, { type: 'account', id: accountId }, { ...entry, by: undefined, at: undefined }, reason);
  return playerPage(db, accountId);
}

// ---------- jobs and gangs on characters ----------

function jobRecord(def, grade, extra = {}) {
  const row = jobGrade(def, grade);
  return { name: def.jobId || def.gangId, label: def.label, grade: row?.grade ?? 0, gradeName: row?.label ?? '', ...extra };
}

const UNEMPLOYED = { name: 'unemployed', label: 'Civilian', grade: 0, gradeName: 'Citizen', isDuty: false, source: 'app' };

/** jobs.assign.any: set any character's job (or gang). Body { jobId|gangId, grade, units?, reason }. */
async function assignGroup(db, ctx, { citizenId, kind, body }) {
  if (!CITIZEN_ID.test(String(citizenId))) return fail(400, 'invalid_target', 'A citizen ID is required.');
  const reason = reasonOf(body);
  if (!reason) return NEED_REASON;
  const character = await db.collection('characters').findOne({ citizenId });
  if (!character) return fail(404, 'target_not_found', 'No citizen has that ID.');
  if (ownCharacter(ctx, character)) return NOT_YOURS;
  const id = kind === 'job' ? body?.jobId : body?.gangId;
  let value;
  if (id === null || id === 'unemployed' || id === 'none') {
    value = kind === 'job' ? UNEMPLOYED : null;
  } else {
    const def = (kind === 'job' ? ctx.config.jobs : ctx.config.gangs).find((d) => (d.jobId || d.gangId) === id);
    if (!def) return fail(400, `unknown_${kind}`, `Unknown ${kind}.`);
    if (!Number.isInteger(body?.grade) || !def.grades.some((g) => g.grade === body.grade)) return fail(400, 'invalid_grade', 'That grade does not exist.');
    value = jobRecord(def, body.grade, { source: 'app' });
    if (kind === 'job') {
      const units = Array.isArray(body.units) ? body.units : [];
      if (units.length > 10 || !units.every((u) => ID.test(String(u?.unitId ?? u)) && (def.units || []).some((d) => d.unitId === (u?.unitId ?? u)))) {
        return fail(400, 'invalid_units', 'Units must belong to the job.');
      }
      value.units = units.map((u) => ({ unitId: u?.unitId ?? u, lead: u?.lead === true }));
      value.isDuty = false;
    }
  }
  if (kind === 'job') {
    const owner = await db.collection('accounts').findOne({ 'roblox.id': String(character.robloxId) });
    if (jobRemoved(owner, value)) return JOB_REMOVED;
  }
  const unheld = unheldGrant(ctx, kind, value);
  if (unheld.length) return refuseUnheld(unheld);
  await db.collection('characters').updateOne({ citizenId }, { $set: { [kind]: value } });
  await audit(db, ctx.actor, `${kind}_assigned`, { type: 'character', id: citizenId }, { before: character[kind] ?? null, after: value }, reason);
  return ok({ character: characterSummary({ ...character, [kind]: value }) });
}

/** The caller's boss powers over a job: needs the active character to be its boss, or jobs.assign keys. */
function bossOver(ctx, def) {
  const { perms, character } = ctx;
  if (hasPermission(perms, 'jobs.assign.any')) return { any: true };
  const mine = character?.job?.name === def.jobId ? jobGrade(def, character.job.grade) : null;
  if (mine?.isBoss && hasPermission(perms, 'jobs.assign.own')) return { below: mine.grade };
  // jobs.assign.law_enforcement only widens which jobs: the other police
  // jobs, below their top grade (the Police Chief can't touch the Sheriff).
  if (def.category === 'police' && hasPermission(perms, 'jobs.assign.law_enforcement') && character?.job?.name) {
    const own = ctx.config.jobs.find((j) => j.jobId === character.job.name);
    if (own?.category === 'police') {
      if (own.jobId === def.jobId) return { below: jobGrade(def, character.job.grade)?.grade ?? 0 };
      return { below: Math.max(...def.grades.map((g) => g.grade)) };
    }
  }
  return null;
}

/** Keys a job or gang grade (with units) gives that the actor doesn't hold. */
function unheldGrant(ctx, kind, value) {
  if (ctx.perms.owner || !value || value.name === 'unemployed') return [];
  const keys = kind === 'job' ? jobPermissions(ctx.config, value) : gangPermissions(ctx.config, value);
  return [...new Set(keys)].filter((key) => !hasPermission(ctx.perms, key)).sort();
}
const JOB_REMOVED = fail(409, 'job_removed_by_discord', 'Discord marks this player as fired or retired from this job; change their Discord role first.');
const refuseUnheld = (keys) =>
  fail(403, 'permission_not_held', 'You can only give a grade whose permissions you hold yourself.', { permissions: keys });

/** Staff may not change their own characters' jobs or money; the Owner may. */
const ownCharacter = (ctx, character) => !ctx.perms.owner && String(character.robloxId) === String(ctx.actor?.roblox?.id ?? '');
const NOT_YOURS = fail(403, 'own_character', 'You cannot do this to your own characters.');

/** The caller's boss powers over a gang: its boss with gang.manage, or jobs.assign.any. */
function bossOverGang(ctx, def) {
  const { perms, character } = ctx;
  if (hasPermission(perms, 'jobs.assign.any')) return { any: true };
  const mine = character?.gang?.name === def.gangId ? jobGrade(def, character.gang.grade) : null;
  return mine?.isBoss && hasPermission(perms, 'gang.manage') ? { below: mine.grade } : null;
}

const gradeList = (def) => def.grades.map(({ grade, id, label, labelAr, isBoss }) => ({ grade, id, label, labelAr, isBoss: Boolean(isBoss) }));
const belowOf = (power) => (power.below === undefined ? null : power.below);

/** The jobs and gangs whose rosters the caller may change. */
function managed(ctx) {
  const pick = (defs, idKey, over) =>
    (defs || []).flatMap((def) => {
      const power = def[idKey] === 'unemployed' ? null : over(ctx, def);
      return power ? [{ [idKey]: def[idKey], label: def.label, labelAr: def.labelAr, below: belowOf(power), grades: gradeList(def) }] : [];
    });
  return ok({ jobs: pick(ctx.config.jobs, 'jobId', bossOver), gangs: pick(ctx.config.gangs, 'gangId', bossOverGang) });
}

async function gangRoster(db, ctx, gangId) {
  const def = ctx.config.gangs.find((g) => g.gangId === gangId);
  if (!def) return fail(404, 'unknown_gang', 'Unknown gang.');
  const power = bossOverGang(ctx, def);
  if (!power) return fail(403, 'boss_required', 'Only a boss of this gang can see its roster.');
  const members = await db.collection('characters').find({ 'gang.name': gangId }).limit(500).toArray();
  return ok({ gang: { gangId, label: def.label, below: belowOf(power), grades: gradeList(def) }, items: members.map((c) => rosterEntry(c, 'gang')) });
}

/** Add, promote, demote or remove (grade null), with the same guards as setMember. */
async function setGangMember(db, ctx, { gangId, citizenId, body }) {
  const def = ctx.config.gangs.find((g) => g.gangId === gangId);
  if (!def) return fail(404, 'unknown_gang', 'Unknown gang.');
  const power = bossOverGang(ctx, def);
  if (!power) return fail(403, 'boss_required', 'Only a boss of this gang can change its members.');
  if (!CITIZEN_ID.test(String(citizenId))) return fail(400, 'invalid_target', 'A citizen ID is required.');
  if (citizenId === ctx.character?.citizenId && !power.any) return fail(400, 'not_yourself', 'You cannot change your own grade.');
  const character = await db.collection('characters').findOne({ citizenId });
  if (!character) return fail(404, 'target_not_found', 'No citizen has that ID.');
  if (ownCharacter(ctx, character)) return NOT_YOURS;
  const grade = body?.grade;
  const removing = grade === null;
  if (!removing && (!Number.isInteger(grade) || !def.grades.some((g) => g.grade === grade))) return fail(400, 'invalid_grade', 'That grade does not exist.');
  const current = character.gang?.name === gangId ? character.gang.grade ?? 0 : null;
  if (removing && current === null) return fail(409, 'not_a_member', 'This citizen is not a member.');
  if (!removing && character.gang?.name && character.gang.name !== gangId && !power.any) {
    return fail(409, 'has_other_gang', 'This citizen is already in another gang.');
  }
  if (power.below !== undefined) {
    if (current !== null && current >= power.below) return fail(403, 'rank_too_high', 'This member is at or above your grade.');
    if (!removing && grade >= power.below) return fail(403, 'rank_too_high', 'You can only set grades below your own.');
  }
  const owner = await db.collection('accounts').findOne({ 'roblox.id': String(character.robloxId) });
  const floor = owner?.roleCharacters?.[`gang:${gangId}`] === citizenId ? owner?.discordSync?.gangs?.[gangId] : undefined;
  if (floor !== undefined && (removing || grade < floor)) {
    return fail(403, 'discord_floor', 'Discord gives this player a higher grade; change their Discord role instead.', { floor });
  }
  const value = removing ? null : jobRecord(def, grade, { source: character.gang?.source === 'discord' && current !== null ? 'discord' : 'app' });
  const unheld = removing ? [] : unheldGrant(ctx, 'gang', value);
  if (unheld.length) return refuseUnheld(unheld);
  await db.collection('characters').updateOne({ citizenId }, { $set: { gang: value } });
  await audit(db, ctx.actor, removing ? 'gang_member_removed' : 'gang_member_set', { type: 'character', id: citizenId }, { gangId, before: current, after: removing ? null : grade }, text(body?.reason, 500) || null);
  return ok({ member: rosterEntry({ ...character, gang: value }, 'gang') });
}

async function jobRoster(db, ctx, jobId) {
  const def = ctx.config.jobs.find((j) => j.jobId === jobId);
  if (!def) return fail(404, 'unknown_job', 'Unknown job.');
  if (!bossOver(ctx, def)) return fail(403, 'boss_required', 'Only a boss of this job can see its roster.');
  const members = await db.collection('characters').find({ 'job.name': jobId }).limit(500).toArray();
  return ok({ job: { jobId, label: def.label, grades: def.grades.map(({ grade, id, label, isBoss }) => ({ grade, id, label, isBoss })) }, items: members.map((c) => rosterEntry(c, 'job')) });
}

/**
 * Hire, promote, demote or fire (grade null). A boss sets grades below their
 * own; nobody goes below the grade Discord gives that player.
 */
async function setMember(db, ctx, { jobId, citizenId, body }) {
  const def = ctx.config.jobs.find((j) => j.jobId === jobId);
  if (!def) return fail(404, 'unknown_job', 'Unknown job.');
  const power = bossOver(ctx, def);
  if (!power) return fail(403, 'boss_required', 'Only a boss of this job can change its members.');
  if (!CITIZEN_ID.test(String(citizenId))) return fail(400, 'invalid_target', 'A citizen ID is required.');
  if (citizenId === ctx.character?.citizenId && !power.any) return fail(400, 'not_yourself', 'You cannot change your own grade.');
  const character = await db.collection('characters').findOne({ citizenId });
  if (!character) return fail(404, 'target_not_found', 'No citizen has that ID.');
  if (ownCharacter(ctx, character)) return NOT_YOURS;
  const grade = body?.grade;
  const firing = grade === null;
  if (!firing && (!Number.isInteger(grade) || !def.grades.some((g) => g.grade === grade))) return fail(400, 'invalid_grade', 'That grade does not exist.');
  const current = character.job?.name === jobId ? character.job.grade ?? 0 : null;
  if (firing && current === null) return fail(409, 'not_a_member', 'This citizen does not work this job.');
  if (!firing && character.job?.name && character.job.name !== jobId && character.job.name !== 'unemployed' && !power.any) {
    return fail(409, 'has_other_job', 'This citizen already works another job.');
  }
  if (power.below !== undefined) {
    if (current !== null && current >= power.below) return fail(403, 'rank_too_high', 'This member is at or above your grade.');
    if (!firing && grade >= power.below) return fail(403, 'rank_too_high', 'You can only set grades below your own.');
  }
  // The Discord floor: what the player's roles give this job.
  const owner = await db.collection('accounts').findOne({ 'roblox.id': String(character.robloxId) });
  if (!firing && jobRemoved(owner, jobId)) return JOB_REMOVED;
  const floor = owner?.roleCharacters?.[`job:${jobId}`] === citizenId ? owner?.discordSync?.jobs?.[jobId] : undefined;
  if (floor !== undefined && (firing || grade < floor)) {
    return fail(403, 'discord_floor', 'Discord gives this player a higher grade; change their Discord role instead.', { floor });
  }
  const reason = text(body?.reason, 500) || null;
  const value = firing ? UNEMPLOYED : { ...jobRecord(def, grade, { source: character.job?.source === 'discord' && current !== null ? 'discord' : 'app' }), units: current !== null ? character.job.units || [] : [], isDuty: false };
  const unheld = firing ? [] : unheldGrant(ctx, 'job', value);
  if (unheld.length) return refuseUnheld(unheld);
  await db.collection('characters').updateOne({ citizenId }, { $set: { job: value } });
  await audit(db, ctx.actor, firing ? 'job_member_fired' : 'job_member_set', { type: 'character', id: citizenId }, { jobId, before: current, after: firing ? null : grade }, reason);
  return ok({ member: rosterEntry({ ...character, job: value }, 'job') });
}

// ---------- money ----------

/** money.adjust: one $inc on cash or bank. Body { account, amount, reason }. */
async function adjustMoney(db, ctx, { citizenId, body }) {
  if (!CITIZEN_ID.test(String(citizenId))) return fail(400, 'invalid_target', 'A citizen ID is required.');
  const field = body?.account;
  if (field !== 'cash' && field !== 'bank') return fail(400, 'invalid_account', "account is 'cash' or 'bank'.");
  const amount = body?.amount;
  if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > MAX_MONEY) return fail(400, 'invalid_amount', `amount is a whole number, not 0, up to ${MAX_MONEY}.`);
  const reason = reasonOf(body);
  if (!reason) return NEED_REASON;
  const target = await db.collection('characters').findOne({ citizenId }, { projection: { robloxId: 1 } });
  if (!target) return fail(404, 'target_not_found', 'No citizen has that ID.');
  if (ownCharacter(ctx, target)) return NOT_YOURS;
  const filter = { citizenId, ...(amount < 0 ? { [field]: { $gte: -amount } } : {}) };
  const updated = await db.collection('characters').findOneAndUpdate(filter, { $inc: { [field]: amount } }, { returnDocument: 'after' });
  // The driver (v6+) answers with the document itself.
  const doc = updated;
  if (!doc) {
    const exists = await db.collection('characters').findOne({ citizenId }, { projection: { _id: 1 } });
    return exists ? fail(409, 'insufficient_funds', 'That would take the balance below zero.') : fail(404, 'target_not_found', 'No citizen has that ID.');
  }
  await audit(db, ctx.actor, 'money_adjusted', { type: 'character', id: citizenId }, { account: field, amount, balance: doc[field] }, reason);
  return ok({ cash: doc.cash ?? 0, bank: doc.bank ?? 0 });
}

// ---------- which of my characters holds a Discord-given job or gang ----------

/**
 * PUT /api/me/job-character { kind: 'job'|'gang', id, citizenId }. The
 * character gets the grade Discord gives; another of my characters that held
 * it goes back to civilian.
 */
async function pickRoleCharacter(db, { config, account, robloxId, body }) {
  const kind = body?.kind;
  const id = body?.id;
  if (kind !== 'job' && kind !== 'gang') return fail(400, 'invalid_kind', "kind is 'job' or 'gang'.");
  const given = kind === 'job' ? account.discordSync?.jobs?.[id] : account.discordSync?.gangs?.[id];
  if (!ID.test(String(id)) || given === undefined) return fail(403, 'not_given', 'Your Discord roles do not give this.');
  const citizenId = String(body?.citizenId ?? '');
  const characters = db.collection('characters');
  const character = await characters.findOne({ citizenId, robloxId: String(robloxId) });
  if (!character) return fail(403, 'citizen_not_found', 'The requested citizen ID does not belong to this Roblox account.');
  const def = (kind === 'job' ? config.jobs : config.gangs).find((d) => (d.jobId || d.gangId) === id);
  if (!def) return fail(400, `unknown_${kind}`, `Unknown ${kind}.`);

  const key = `${kind}:${id}`;
  const previous = account.roleCharacters?.[key];
  if (previous && previous !== citizenId) {
    const old = await characters.findOne({ citizenId: previous, robloxId: String(robloxId) });
    if (old?.[kind]?.name === id) await characters.updateOne({ citizenId: previous }, { $set: { [kind]: kind === 'job' ? UNEMPLOYED : null } });
  }
  const units = kind === 'job' ? (account.discordSync?.units || []).filter((u) => (u.jobIds || []).includes(id)).map(({ unitId, lead }) => ({ unitId, lead })) : undefined;
  const keepHigher = character[kind]?.name === id ? Math.max(character[kind].grade ?? 0, given) : given;
  const value = { ...jobRecord(def, keepHigher, { source: 'discord' }), ...(kind === 'job' ? { units, isDuty: false } : {}) };
  await characters.updateOne({ citizenId }, { $set: { [kind]: value } });
  await db.collection('accounts').updateOne({ accountId: account.accountId }, { $set: { [`roleCharacters.${key}`]: citizenId } });
  await audit(db, account, 'role_character_picked', { type: 'character', id: citizenId }, { kind, id, grade: value.grade }, null);
  return ok({ character: characterSummary({ ...character, [kind]: value }) });
}

/**
 * Fired / Retired From Police: every character of the account loses the job,
 * whether Discord, a boss or staff gave it, and leaves the on-duty roster.
 */
async function stripRemovedJobs(db, account, discordSync) {
  const removed = discordSync.removeJobs || [];
  const robloxId = String(account.roblox?.id ?? '');
  if (!removed.length || !robloxId) return;
  const characters = db.collection('characters');
  const holders = await characters.find({ robloxId, 'job.name': { $in: removed } }).toArray();
  for (const { citizenId, job } of holders) {
    await characters.updateOne({ citizenId }, { $set: { job: UNEMPLOYED } });
    await db.collection('police_officers').updateOne(
      { robloxId, citizenId },
      { $set: { duty: false, status: '10-7', commander: false, dispatch: false, channel: 'OFF' } }
    );
    await db.collection('accounts').updateOne({ accountId: account.accountId }, { $unset: { [`roleCharacters.job:${job.name}`]: '' } });
    await audit(db, { accountId: 'system' }, 'job_removed_by_discord', { type: 'character', id: citizenId }, { id: job.name }, null, job);
  }
}

/**
 * After a Discord sync: the picked characters follow the roles. A lost role
 * sends the character back to civilian; a new floor lifts the grade.
 */
async function applyRoleCharacters(db, config, account, discordSync) {
  await stripRemovedJobs(db, account, discordSync);
  const picks = account.roleCharacters || {};
  const characters = db.collection('characters');
  for (const [key, citizenId] of Object.entries(picks)) {
    const [kind, id] = key.split(':');
    if (kind !== 'job' && kind !== 'gang') continue;
    const character = await characters.findOne({ citizenId, robloxId: String(account.roblox?.id) });
    if (!character || character[kind]?.name !== id) continue;
    const given = kind === 'job' ? discordSync.jobs?.[id] : discordSync.gangs?.[id];
    if (given === undefined) {
      if (character[kind].source !== 'discord') continue;
      await characters.updateOne({ citizenId }, { $set: { [kind]: kind === 'job' ? UNEMPLOYED : null } });
      await db.collection('accounts').updateOne({ accountId: account.accountId }, { $unset: { [`roleCharacters.${key}`]: '' } });
      await audit(db, { accountId: 'system' }, `${kind}_removed_by_discord`, { type: 'character', id: citizenId }, { id }, null);
      continue;
    }
    const def = (kind === 'job' ? config.jobs : config.gangs).find((d) => (d.jobId || d.gangId) === id);
    if (!def) continue;
    const set = {};
    if ((character[kind].grade ?? 0) < given) Object.assign(set, { [`${kind}.grade`]: given, [`${kind}.gradeName`]: jobGrade(def, given)?.label ?? '' });
    if (kind === 'job') set['job.units'] = (discordSync.units || []).filter((u) => (u.jobIds || []).includes(id)).map(({ unitId, lead }) => ({ unitId, lead }));
    await characters.updateOne({ citizenId }, { $set: set });
  }
}

module.exports = {
  listStaff,
  searchPlayers,
  playerPage,
  moderate,
  assignGroup,
  jobRoster,
  gangRoster,
  setGangMember,
  managed,
  setMember,
  adjustMoney,
  pickRoleCharacter,
  applyRoleCharacters,
  UNEMPLOYED,
};
