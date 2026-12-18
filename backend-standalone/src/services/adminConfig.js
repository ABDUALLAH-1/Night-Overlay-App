// ============================================================
// Night Town API - Owner dashboard: ranks, jobs, gangs, items, Discord
// role mappings and the audit log (docs/ROLES-PERMISSIONS.md sections 9-10).
//
// Escalation guards, for everyone but the Owner:
// - a staff rank at or above your own level is read only, and a rank can't
//   be moved to or above your level;
// - you can only add a permission key you hold yourself;
// - a Discord mapping can't give a staff rank at or above your level.
// Every change is written to admin_audit (before and after) and applies at
// once: the permission and catalogue caches are cleared.
// ============================================================

const { isValidKey, hasPermission, jobPermissions, gangPermissions } = require('./permissions/engine');
const { clearPermissionCache } = require('./permissions/store');
const { clearCatalogueCache } = require('./items');
const { MAPPING_TYPES } = require('../seeds/rolesData');
const { COMMAND_LEVELS } = require('./serverCommands');

const ID = /^[a-z][a-z0-9_]{0,39}$/;
const JOB_CATEGORIES = ['police', 'doj', 'ems', 'news', 'government', 'business', 'civilian'];
const MAX_KEYS = 200;
const MAX_TARGET_BYTES = 2048;

const fail = (status, error, message, extra = {}) => ({ status, body: { success: false, error, message, ...extra } });
const ok = (body) => ({ status: 200, body: { success: true, ...body } });

function text(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

/** A list of permission keys, or null when any is invalid. */
function keyList(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_KEYS || !value.every(isValidKey)) return null;
  return [...new Set(value)].sort();
}

/** Keys in `next` that `before` did not have and the actor does not hold. */
function unheldKeys(perms, before, next) {
  if (perms.owner) return [];
  const had = new Set(before || []);
  return next.filter((key) => !had.has(key) && !hasPermission(perms, key));
}

function refuseUnheld(keys) {
  return fail(403, 'permission_not_held', 'You can only give permissions you hold yourself.', { permissions: keys });
}

const strip = (row) => {
  if (!row) return row;
  const { _id, ...rest } = row;
  return rest;
};

async function writeAudit(db, actor, action, target, before, after, reason) {
  await db.collection('admin_audit').insertOne({
    action,
    actor: { type: 'account', accountId: actor?.accountId || null },
    target,
    ...(reason ? { reason } : {}),
    before: before ? strip(before) : null,
    after: after ? strip(after) : null,
    createdAt: new Date(),
  });
}

function changed() {
  clearPermissionCache();
  clearCatalogueCache();
}

// ---------- the permission keys the matrix shows ----------

/** Every key the config uses, plus the documented ones, for the matrix columns. */
function knownKeys(config, catalogue) {
  const keys = new Set([
    ...COMMAND_LEVELS,
    'admin.dashboard', 'admin.players.view', 'admin.warn', 'admin.kick', 'admin.ban', 'admin.unban', 'admin.notes',
    'admin.audit.view', 'admin.roles.edit', 'admin.mappings.edit', 'admin.jobs.edit', 'admin.items.edit',
    'characters.edit', 'money.adjust', 'vehicles.grant', 'jobs.assign.any', 'jobs.assign.own', 'items.grant.any', 'items.remove.any',
  ]);
  const add = (list) => (list || []).forEach((k) => isValidKey(k) && k !== '*' && keys.add(k));
  for (const r of config.staffRanks || []) add(r.permissions);
  for (const j of config.jobs || []) {
    for (const g of j.grades || []) add(g.permissions);
    for (const u of j.units || []) {
      add(u.permissions);
      add(u.leadPermissions);
    }
  }
  for (const g of config.gangs || []) for (const grade of g.grades || []) add(grade.permissions);
  for (const m of config.roleMappings || []) {
    add(m.target?.permissions);
    add(m.target?.deny);
  }
  for (const item of catalogue.values()) {
    keys.add(`items.grant.${item.category}`);
    keys.add(`items.remove.${item.category}`);
  }
  return [...keys].sort();
}

// ---------- staff ranks ----------

async function updateStaffRank(db, { perms, actor, rankId, body }) {
  if (!ID.test(String(rankId))) return fail(400, 'invalid_rank', 'Unknown rank.');
  if (rankId === 'owner') return fail(403, 'rank_locked', 'The Owner rank always holds every permission.');
  const ranks = db.collection('staff_ranks');
  const before = await ranks.findOne({ rankId });
  if (!plainObject(body)) return fail(400, 'invalid_body', 'Send the rank as an object.');

  const level = body.level === undefined ? before?.level : body.level;
  if (!Number.isInteger(level) || level < 0 || level > 99) return fail(400, 'invalid_level', 'Level is 0 to 99.');
  if (rankId === 'player' && level !== 0) return fail(400, 'invalid_level', 'Player stays at level 0.');
  if (!perms.owner && ((before && before.level >= perms.level) || level >= perms.level)) {
    return fail(403, 'rank_too_high', 'You can only change ranks below your own.');
  }
  const permissions = body.permissions === undefined ? before?.permissions || [] : keyList(body.permissions);
  if (!permissions) return fail(400, 'invalid_permissions', 'Permissions must be valid keys.');
  if (permissions.includes('*')) return fail(400, 'invalid_permissions', 'Only the Owner holds every permission.');
  const unheld = unheldKeys(perms, before?.permissions, permissions);
  if (unheld.length) return refuseUnheld(unheld);

  const label = body.label === undefined ? before?.label : text(body.label, 60);
  if (!label) return fail(400, 'invalid_label', 'A label is required.');
  const next = {
    rankId,
    label,
    labelAr: body.labelAr === undefined ? before?.labelAr || '' : text(body.labelAr, 60),
    level,
    color: body.color === undefined ? before?.color || '#bdc3c7' : /^#[0-9a-f]{6}$/i.test(body.color) ? body.color : null,
    permissions,
    updatedAt: new Date(),
  };
  if (!next.color) return fail(400, 'invalid_color', 'Color is #rrggbb.');
  await ranks.updateOne({ rankId }, { $set: next, $setOnInsert: { createdAt: new Date(), source: 'dashboard' } }, { upsert: true });
  await writeAudit(db, actor, before ? 'staff_rank_updated' : 'staff_rank_created', { type: 'staff_rank', id: rankId }, before, next, text(body.reason, 500));
  changed();
  return ok({ rank: strip(await ranks.findOne({ rankId })) });
}

// ---------- jobs and gangs ----------

function cleanGrades(list, { withSalary }) {
  if (!Array.isArray(list) || !list.length || list.length > 30) return null;
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    if (!plainObject(raw) || !Number.isInteger(raw.grade) || raw.grade < 0 || raw.grade > 100 || seen.has(raw.grade)) return null;
    if (!ID.test(String(raw.id)) || !text(raw.label, 60)) return null;
    const permissions = keyList(raw.permissions);
    if (!permissions || permissions.includes('*')) return null;
    seen.add(raw.grade);
    const grade = { grade: raw.grade, id: raw.id, label: text(raw.label, 60), labelAr: text(raw.labelAr, 60), isBoss: raw.isBoss === true, permissions };
    if (withSalary) {
      const salary = raw.salary === undefined ? 0 : raw.salary;
      if (!Number.isInteger(salary) || salary < 0 || salary > 1e9) return null;
      grade.salary = salary;
    }
    out.push(grade);
  }
  return out.sort((a, b) => a.grade - b.grade);
}

function cleanUnits(list) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > 30) return null;
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    if (!plainObject(raw) || !ID.test(String(raw.unitId)) || seen.has(raw.unitId)) return null;
    const permissions = keyList(raw.permissions);
    const leadPermissions = keyList(raw.leadPermissions);
    if (!permissions || !leadPermissions || [...permissions, ...leadPermissions].includes('*')) return null;
    seen.add(raw.unitId);
    out.push({ unitId: raw.unitId, label: text(raw.label, 60) || raw.unitId, permissions, leadPermissions });
  }
  return out;
}

/**
 * Keys the edit adds that the editor doesn't hold, compared per grade (by
 * number) and per unit (members and leads apart): moving a key from the
 * Chief grade down to Officer is adding it to Officer.
 */
function unheldInGroup(perms, before, next) {
  const out = new Set();
  const grades = new Map((before?.grades || []).map((g) => [g.grade, g.permissions || []]));
  for (const g of next.grades || []) unheldKeys(perms, grades.get(g.grade), g.permissions || []).forEach((k) => out.add(k));
  const units = new Map((before?.units || []).map((u) => [u.unitId, u]));
  for (const u of next.units || []) {
    const old = units.get(u.unitId);
    unheldKeys(perms, old?.permissions, u.permissions || []).forEach((k) => out.add(k));
    unheldKeys(perms, old?.leadPermissions, u.leadPermissions || []).forEach((k) => out.add(k));
  }
  return [...out].sort();
}

async function updateGroup(db, { perms, actor, kind, id, body }) {
  const isJob = kind === 'job';
  const idKey = isJob ? 'jobId' : 'gangId';
  if (!ID.test(String(id))) return fail(400, `invalid_${kind}`, `Unknown ${kind}.`);
  if (!plainObject(body)) return fail(400, 'invalid_body', `Send the ${kind} as an object.`);
  const collection = db.collection(isJob ? 'jobs' : 'gangs');
  const before = await collection.findOne({ [idKey]: id });

  const grades = body.grades === undefined ? before?.grades : cleanGrades(body.grades, { withSalary: isJob });
  if (!grades) return fail(400, 'invalid_grades', 'Each grade needs a unique number, an id, a label and valid permission keys.');
  const label = body.label === undefined ? before?.label : text(body.label, 80);
  if (!label) return fail(400, 'invalid_label', 'A label is required.');
  const next = { [idKey]: id, label, labelAr: body.labelAr === undefined ? before?.labelAr || '' : text(body.labelAr, 80), grades, updatedAt: new Date() };
  if (isJob) {
    const units = body.units === undefined ? before?.units || [] : cleanUnits(body.units);
    if (!units) return fail(400, 'invalid_units', 'Each unit needs a unique id and valid permission keys.');
    const category = body.category === undefined ? before?.category : body.category;
    if (!JOB_CATEGORIES.includes(category)) return fail(400, 'invalid_category', `Category is one of ${JOB_CATEGORIES.join(', ')}.`);
    Object.assign(next, { units, category, erlcTeam: body.erlcTeam === undefined ? before?.erlcTeam || 'Civilian' : text(body.erlcTeam, 30) });
  }
  const unheld = unheldInGroup(perms, before, next);
  if (unheld.length) return refuseUnheld(unheld);

  await collection.updateOne({ [idKey]: id }, { $set: next, $setOnInsert: { createdAt: new Date(), source: 'dashboard' } }, { upsert: true });
  await writeAudit(db, actor, `${kind}_${before ? 'updated' : 'created'}`, { type: kind, id }, before, next, text(body.reason, 500));
  changed();
  return ok({ [kind]: strip(await collection.findOne({ [idKey]: id })) });
}

// ---------- items ----------

async function upsertItem(db, { actor, itemId, body }) {
  if (!ID.test(String(itemId))) return fail(400, 'invalid_item', 'Item ids are lowercase letters, digits and _.');
  if (!plainObject(body)) return fail(400, 'invalid_body', 'Send the item as an object.');
  const items = db.collection('items');
  const before = await items.findOne({ itemId });
  const pick = (key, fallback) => (body[key] === undefined ? (before?.[key] ?? fallback) : body[key]);
  const next = {
    itemId,
    label: text(pick('label', ''), 80),
    labelAr: text(pick('labelAr', ''), 80),
    category: pick('category', ''),
    stackable: pick('stackable', false),
    maxStack: pick('maxStack', 1),
    unique: pick('unique', false),
    usable: pick('usable', false),
    starter: pick('starter', false),
    active: pick('active', true),
    updatedAt: new Date(),
  };
  if (!next.label) return fail(400, 'invalid_label', 'A label is required.');
  if (!ID.test(String(next.category))) return fail(400, 'invalid_category', 'A category id is required.');
  if (!Number.isInteger(next.maxStack) || next.maxStack < 1 || next.maxStack > 1000) return fail(400, 'invalid_max_stack', 'maxStack is 1 to 1000.');
  for (const flag of ['stackable', 'unique', 'usable', 'starter', 'active']) {
    if (typeof next[flag] !== 'boolean') return fail(400, 'invalid_flag', `${flag} is true or false.`);
  }
  if (!next.stackable) next.maxStack = 1;
  await items.updateOne({ itemId }, { $set: next, $setOnInsert: { metadataKeys: [], createdAt: new Date(), source: 'dashboard' } }, { upsert: true });
  await writeAudit(db, actor, before ? 'item_updated' : 'item_created', { type: 'item', id: itemId }, before, next, text(body.reason, 500));
  changed();
  return ok({ item: strip(await items.findOne({ itemId })) });
}

// ---------- Discord role mappings ----------

/** The server's live roles next to their mappings; unmapped and unmatched flagged. */
function mappingView(config, roles) {
  const byRole = new Map();
  for (const m of config.roleMappings || []) if (m.discordRoleId) byRole.set(String(m.discordRoleId), m);
  const live = (roles || []).map((role) => {
    const m = byRole.get(role.id);
    return { discordRoleId: role.id, discordRoleName: role.name, mapped: Boolean(m), type: m?.type ?? null, target: m?.target ?? null };
  });
  const liveIds = new Set((roles || []).map((r) => r.id));
  const missing = (config.roleMappings || [])
    .filter((m) => !m.discordRoleId || (roles && !liveIds.has(String(m.discordRoleId))))
    .filter((m) => m.type !== 'ignore')
    .map((m) => ({ discordRoleId: m.discordRoleId || null, discordRoleName: m.discordRoleName, type: m.type, target: m.target }));
  return { roles: live, unmapped: live.filter((r) => !r.mapped).map((r) => r.discordRoleId), missing, rolesAvailable: Boolean(roles) };
}

function safeTarget(target) {
  if (!plainObject(target)) return null;
  const json = JSON.stringify(target);
  if (json.length > MAX_TARGET_BYTES || /"(\$[^"]*|[^"]*\.[^"]*)":/.test(json)) return null;
  return JSON.parse(json);
}

/** The permission keys a mapping gives (or needs, for entitlements). */
function mappingGrants(config, mapping) {
  if (!mapping) return [];
  const t = mapping.target || {};
  const keys = [...(t.permissions || [])];
  const grade = Number.isInteger(t.grade) ? t.grade : 0;
  switch (mapping.type) {
    case 'job_grade':
      keys.push(...jobPermissions(config, { name: t.jobId, grade }));
      break;
    case 'licence':
      if (t.jobId) keys.push(...jobPermissions(config, { name: t.jobId, grade }));
      break;
    case 'job_unit': {
      const jobs = (config.jobs || []).filter((j) => (t.jobId ? j.jobId === t.jobId : t.jobCategory && j.category === t.jobCategory));
      for (const job of jobs) {
        const unit = (job.units || []).find((u) => u.unitId === t.unitId);
        if (unit) keys.push(...(unit.permissions || []), ...(t.lead ? unit.leadPermissions || [] : []));
      }
      break;
    }
    case 'gang_grade':
      keys.push(...gangPermissions(config, { name: t.gangId, grade }));
      break;
    default:
      break;
  }
  return [...new Set(keys.filter(isValidKey))].sort();
}

async function updateRoleMapping(db, { perms, actor, config, roles, discordRoleId, body }) {
  const roleId = String(discordRoleId);
  if (!/^\d{5,25}$/.test(roleId)) return fail(400, 'invalid_role', 'A Discord role id is required.');
  const role = (roles || []).find((r) => r.id === roleId);
  if (!role) return fail(404, 'role_not_found', 'The Discord server has no role with that id (or the bot cannot read the roles).');
  if (!plainObject(body) || !MAPPING_TYPES.includes(body.type)) return fail(400, 'invalid_type', `Type is one of ${MAPPING_TYPES.join(', ')}.`);
  const target = safeTarget(body.target ?? {});
  if (!target) return fail(400, 'invalid_target', 'The target is a small JSON object.');

  for (const field of ['permissions', 'deny']) {
    if (target[field] === undefined) continue;
    const keys = keyList(target[field]);
    if (!keys || keys.includes('*')) return fail(400, 'invalid_permissions', 'Permissions must be valid keys.');
    target[field] = keys;
  }
  const mappings = db.collection('role_mappings');
  const before = await mappings.findOne({ discordRoleId: roleId });
  if (body.type === 'staff_rank') {
    const rank = (config.staffRanks || []).find((r) => r.rankId === target.rankId);
    if (!rank) return fail(400, 'invalid_target', 'Unknown staff rank.');
    if (!perms.owner && rank.level >= perms.level) return fail(403, 'rank_too_high', 'You can only map ranks below your own.');
  }
  // Moving a role off a staff rank at or above yours is also an escalation path.
  if (before?.type === 'staff_rank' && !perms.owner) {
    const old = (config.staffRanks || []).find((r) => r.rankId === before.target?.rankId);
    if (old && old.level >= perms.level) return fail(403, 'rank_too_high', 'This role gives a rank at or above yours.');
  }
  // An item through a role is a grant of that item; a vehicle needs vehicles.grant.
  if (body.type === 'entitlement' && !perms.owner) {
    if (target.kind === 'item') {
      const category = (config.itemCategories || {})[target.itemId];
      if (!category) return fail(400, 'invalid_target', 'Unknown item.');
      if (!hasPermission(perms, 'items.grant.any') && !hasPermission(perms, `items.grant.${category}`)) return refuseUnheld([`items.grant.${category}`]);
    } else if (!hasPermission(perms, 'vehicles.grant')) {
      return refuseUnheld(['vehicles.grant']);
    }
  }
  // Everything the role would give must be held by the editor: its own keys,
  // and the keys of the job grade, unit, gang grade or item it gives.
  const unheld = unheldKeys(perms, mappingGrants(config, before), mappingGrants(config, { type: body.type, target }));
  if (unheld.length) return refuseUnheld(unheld);

  const next = { discordRoleId: roleId, discordRoleName: role.name, type: body.type, target, status: 'mapped', updatedBy: actor?.accountId || null, updatedAt: new Date() };
  await mappings.updateOne({ discordRoleId: roleId }, { $set: next, $setOnInsert: { createdAt: new Date(), source: 'dashboard' } }, { upsert: true });
  await writeAudit(db, actor, before ? 'role_mapping_updated' : 'role_mapping_created', { type: 'discord_role', id: roleId }, before, next, text(body.reason, 500));
  changed();
  return ok({ mapping: strip(await mappings.findOne({ discordRoleId: roleId })) });
}

/** Every live session re-reads its Discord roles on its next request. */
async function resyncMembers(db, { actor }) {
  const now = new Date();
  const result = await db.collection('sessions').updateMany({ revokedAt: null, expiresAt: { $gt: now } }, { $set: { 'memberCheck.nextCheckAt': now } });
  await writeAudit(db, actor, 'role_mappings_resync', { type: 'sessions', id: 'all' }, null, { sessions: result.matchedCount }, null);
  changed();
  return ok({ sessions: result.matchedCount });
}

// ---------- audit log and overview ----------

async function listAudit(db, query) {
  const filter = {};
  if (typeof query.action === 'string' && /^[a-z_]{1,80}$/.test(query.action)) filter.action = query.action;
  if (typeof query.actor === 'string' && /^[\w:-]{1,64}$/.test(query.actor)) filter['actor.accountId'] = query.actor;
  if (typeof query.target === 'string' && /^[\w:-]{1,64}$/.test(query.target)) filter['target.id'] = query.target;
  if (typeof query.before === 'string') {
    const before = new Date(query.before);
    if (Number.isNaN(before.getTime())) return fail(400, 'invalid_cursor', 'before is a date.');
    filter.createdAt = { $lt: before };
  }
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 50));
  const rows = await db.collection('admin_audit').find(filter).sort({ createdAt: -1 }).limit(limit + 1).toArray();
  const page = rows.slice(0, limit).map(strip);
  return ok({ items: page, nextCursor: rows.length > limit ? page[page.length - 1].createdAt.toISOString() : null });
}

async function overview(db, config) {
  const accounts = db.collection('accounts');
  const characters = db.collection('characters');
  const staff = {};
  for (const rank of config.staffRanks || []) {
    if (rank.rankId !== 'player') staff[rank.rankId] = await accounts.countDocuments({ staffRank: rank.rankId });
  }
  const jobs = {};
  for (const job of config.jobs || []) jobs[job.jobId] = await characters.countDocuments({ 'job.name': job.jobId });
  const gangs = {};
  for (const gang of config.gangs || []) gangs[gang.gangId] = await characters.countDocuments({ 'gang.name': gang.gangId });
  return ok({
    overview: {
      accounts: await accounts.countDocuments({}),
      characters: await characters.countDocuments({}),
      staff,
      jobs,
      gangs,
    },
  });
}

module.exports = {
  knownKeys,
  updateStaffRank,
  updateGroup,
  upsertItem,
  mappingView,
  updateRoleMapping,
  resyncMembers,
  listAudit,
  overview,
  strip,
};
