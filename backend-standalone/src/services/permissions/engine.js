// ============================================================
// Night Town API - Permission engine (pure functions, no I/O)
// Permission keys are `domain.action[.scope]`. A granted `*` or `domain.*`
// covers every key under it. A deny always beats an allow, except for the
// Owner set in OWNER_DISCORD_IDS, who cannot be locked out.
// Design: docs/ROLES-PERMISSIONS.md
// ============================================================

const KEY = /^(\*|[a-z][a-z0-9_]*(\.([a-z0-9_]+|\*))*)$/;

function isValidKey(key) {
  return typeof key === 'string' && key.length <= 80 && KEY.test(key);
}

/** True when the granted pattern covers `key`. */
function covers(pattern, key) {
  if (pattern === '*' || pattern === key) return true;
  if (pattern.endsWith('.*')) return key.startsWith(pattern.slice(0, -1));
  return false;
}

function anyCovers(patterns, key) {
  for (const pattern of patterns) if (covers(pattern, key)) return true;
  return false;
}

/** `perms` is what effectivePermissions returns. */
function hasPermission(perms, key) {
  if (!perms) return false;
  if (perms.owner) return true;
  return anyCovers(perms.allow, key) && !anyCovers(perms.deny, key);
}

function byId(list, idKey) {
  return new Map((list || []).map((row) => [row[idKey], row]));
}

/** A rank holds its own permissions and those of every rank with a lower level. */
function rankPermissions(config, rankId) {
  const ranks = config.staffRanks || [];
  const rank = ranks.find((r) => r.rankId === rankId);
  if (!rank) return { rank: null, permissions: [] };
  const permissions = ranks.filter((r) => r.level <= rank.level).flatMap((r) => r.permissions || []);
  return { rank, permissions };
}

// Legacy accounts.roles values from before staff ranks existed. `staff` keeps
// the server commands it could send, so it maps to `admin`.
const LEGACY_ROLE_RANKS = { admin: 'admin', staff: 'admin' };

/**
 * The staff rank of an account: the Owner from the environment, else the rank
 * Discord gave, else (only until role mappings are active) the legacy roles.
 */
function staffRankOf(config, account, ownerDiscordIds = []) {
  const discordId = account?.discord?.id;
  if (discordId && ownerDiscordIds.includes(String(discordId))) return 'owner';
  const synced = account?.discordSync;
  if (synced?.staffMappingsActive) return synced.staffRank || 'player';
  if (account?.staffRank) return account.staffRank;
  const legacy = (Array.isArray(account?.roles) ? account.roles : [])
    .map((role) => LEGACY_ROLE_RANKS[String(role).toLowerCase()])
    .filter(Boolean);
  if (!legacy.length) return 'player';
  const levels = byId(config.staffRanks, 'rankId');
  return legacy.sort((a, b) => (levels.get(b)?.level ?? 0) - (levels.get(a)?.level ?? 0))[0];
}

/**
 * The grade row of a job for a stored grade number. Grades are cumulative.
 * A number past the ladder counts as the top grade; an unknown job gives nothing.
 */
function jobGrade(job, grade) {
  const grades = [...(job.grades || [])].sort((a, b) => a.grade - b.grade);
  if (!grades.length) return null;
  const n = Number.isFinite(Number(grade)) ? Number(grade) : 0;
  let found = grades[0];
  for (const row of grades) if (row.grade <= n) found = row;
  return found;
}

function jobOf(config, name) {
  const id = String(name ?? '').trim().toLowerCase();
  return id ? (config.jobs || []).find((j) => j.jobId === id) || null : null;
}

/** Permissions a character's job gives: base + every grade up to theirs + units. */
function jobPermissions(config, characterJob) {
  if (!characterJob) return [];
  const name = typeof characterJob === 'string' ? characterJob : characterJob.name;
  const job = jobOf(config, name);
  if (!job) return [];
  const grade = jobGrade(job, typeof characterJob === 'object' ? characterJob.grade : 0);
  const perms = [...(job.basePermissions || [])];
  for (const row of job.grades || []) if (grade && row.grade <= grade.grade) perms.push(...(row.permissions || []));
  const units = typeof characterJob === 'object' && Array.isArray(characterJob.units) ? characterJob.units : [];
  const unitDefs = byId(job.units, 'unitId');
  for (const unit of units) {
    const def = unitDefs.get(typeof unit === 'string' ? unit : unit?.unitId);
    if (!def) continue;
    perms.push(...(def.permissions || []));
    if (typeof unit === 'object' && unit.lead) perms.push(...(def.leadPermissions || []));
  }
  return perms;
}

function gangPermissions(config, characterGang) {
  if (!characterGang?.name) return [];
  const gang = (config.gangs || []).find((g) => g.gangId === String(characterGang.name).toLowerCase());
  if (!gang) return [];
  const grade = jobGrade(gang, characterGang.grade);
  return (gang.grades || []).filter((row) => grade && row.grade <= grade.grade).flatMap((row) => row.permissions || []);
}

/** True when a Discord role (Fired / Retired From Police) took this job away from the account. */
function jobRemoved(account, job) {
  const name = String((typeof job === 'string' ? job : job?.name) ?? '').trim().toLowerCase();
  return Boolean(name) && (account?.discordSync?.removeJobs || []).includes(name);
}

const clean = (list) => (Array.isArray(list) ? list.filter(isValidKey) : []);

/** What jail takes away, police powers and the MDT included. */
const JAIL_DENY = ['phone.call', 'vehicle.spawn', 'police.*', 'mdt.*', 'fines.issue', 'server.command.police'];

/**
 * Effective permissions of an account, for the active character when given.
 * Returns { rankId, level, owner, allow[], deny[] }.
 */
function effectivePermissions(config, { account, character = null, ownerDiscordIds = [] }) {
  const rankId = staffRankOf(config, account, ownerDiscordIds);
  const { rank, permissions } = rankPermissions(config, rankId);
  const synced = account?.discordSync || {};
  // Jail: an MDT sentence (account.jailed, set with the session) or the role.
  const jailed = Boolean(account?.jailed) || (synced.flags || []).includes('jailed');
  const overrides = account?.permissionOverrides || {};

  const allow = new Set(clean(permissions));
  for (const key of clean(synced.permissions)) allow.add(key);
  const job = jobRemoved(account, character?.job) ? null : character?.job;
  for (const key of clean(jobPermissions(config, job))) allow.add(key);
  for (const key of clean(gangPermissions(config, character?.gang))) allow.add(key);
  for (const key of clean(overrides.grant)) allow.add(key);

  const deny = new Set([...clean(synced.deny), ...clean(overrides.deny), ...(jailed ? JAIL_DENY : [])]);
  return {
    rankId: rank ? rankId : 'player',
    level: rank?.level ?? 0,
    // The Owner holds everything and no deny applies to them.
    owner: Boolean(rank) && rankId === 'owner',
    allow: [...allow].sort(),
    deny: [...deny].sort(),
  };
}

/**
 * Turns a member's Discord role ids into what they give the account. Only
 * mappings with a resolved `discordRoleId` count. Returns the `discordSync`
 * object stored on the account (without the time).
 */
function resolveDiscordRoles(config, roleIds) {
  const held = new Set((roleIds || []).map(String));
  const ranks = byId(config.staffRanks, 'rankId');
  const jobs = byId(config.jobs, 'jobId');
  const gangs = byId(config.gangs, 'gangId');
  const mappings = (config.roleMappings || []).filter((row) => row.discordRoleId);

  const out = {
    roles: [...held].sort(),
    staffMappingsActive: mappings.some((row) => row.type === 'staff_rank'),
    staffRank: null,
    permissions: new Set(),
    deny: new Set(),
    badges: new Set(),
    licences: new Set(),
    records: {},
    characterSlots: null,
    jobs: {},
    units: [],
    gangs: {},
    removeJobs: new Set(),
    entitlements: [],
    flags: new Set(),
  };
  let dropStaffRank = false;
  // Grades are stored as numbers ({ grade: 3 }); a grade id ({ gradeId: 'sergeant' }) also works.
  const gradeNumber = (def, t) => {
    if (!def) return undefined;
    if (Number.isInteger(t.grade)) return def.grades?.some((g) => g.grade === t.grade) ? t.grade : undefined;
    return def.grades?.find((g) => g.id === t.gradeId)?.grade;
  };
  const giveJob = (jobId, grade) => {
    if (grade === undefined) return;
    if (out.jobs[jobId] === undefined || grade > out.jobs[jobId]) out.jobs[jobId] = grade;
  };

  for (const row of mappings) {
    if (!held.has(String(row.discordRoleId))) continue;
    const t = row.target || {};
    switch (row.type) {
      case 'staff_rank': {
        const level = ranks.get(t.rankId)?.level;
        if (level === undefined || t.rankId === 'player') break;
        if (!out.staffRank || level > ranks.get(out.staffRank).level) out.staffRank = t.rankId;
        break;
      }
      case 'staff_function':
        clean(t.permissions).forEach((k) => out.permissions.add(k));
        break;
      case 'job_grade':
        giveJob(t.jobId, gradeNumber(jobs.get(t.jobId), t));
        break;
      case 'job_unit': {
        if (!t.unitId) break;
        // A unit of one job, or (jobId null + jobCategory) of every job in that category.
        const jobIds = t.jobId
          ? [String(t.jobId)]
          : t.jobCategory
            ? (config.jobs || []).filter((j) => j.category === t.jobCategory).map((j) => j.jobId)
            : [];
        out.units.push({ unitId: String(t.unitId), lead: Boolean(t.lead), jobIds });
        break;
      }
      case 'gang_grade': {
        const grade = gradeNumber(gangs.get(t.gangId), t);
        if (grade === undefined) break;
        if (out.gangs[t.gangId] === undefined || grade > out.gangs[t.gangId]) out.gangs[t.gangId] = grade;
        break;
      }
      case 'modifier':
        clean(t.deny).forEach((k) => out.deny.add(k));
        (t.removeJobs || []).forEach((j) => out.removeJobs.add(String(j)));
        if (t.dropStaffRank) dropStaffRank = true;
        if (t.flag) out.flags.add(String(t.flag));
        break;
      case 'record':
        if (t.record && Number.isInteger(t.level)) out.records[t.record] = Math.max(out.records[t.record] || 0, t.level);
        break;
      case 'licence':
        if (t.licence) out.licences.add(String(t.licence));
        // A licence can also give a job (the Lawyer role gives the lawyer job).
        if (t.jobId) giveJob(t.jobId, gradeNumber(jobs.get(t.jobId), { grade: Number.isInteger(t.grade) ? t.grade : 0 }));
        break;
      case 'entitlement': {
        const ref = t.kind === 'item' ? t.itemId : t.kind === 'vehicle' ? t.model : null;
        if (ref) out.entitlements.push({ discordRoleId: String(row.discordRoleId), kind: t.kind, ref: String(ref) });
        break;
      }
      case 'character_slots':
        if (Number.isInteger(t.slots)) out.characterSlots = Math.max(out.characterSlots || 0, t.slots);
        break;
      case 'badge':
        if (t.badge) out.badges.add(String(t.badge));
        clean(t.permissions).forEach((k) => out.permissions.add(k));
        break;
      default:
        break; // gate (handled at sign-in) and ignore
    }
  }

  if (dropStaffRank) out.staffRank = null;
  for (const jobId of out.removeJobs) delete out.jobs[jobId];
  // Merge units of the same id, lead if any role gives lead.
  const units = new Map();
  for (const u of out.units) {
    const prev = units.get(u.unitId);
    units.set(u.unitId, { unitId: u.unitId, lead: Boolean(prev?.lead || u.lead), jobIds: [...new Set([...(prev?.jobIds || []), ...u.jobIds])] });
  }

  return {
    roles: out.roles,
    staffMappingsActive: out.staffMappingsActive,
    staffRank: out.staffRank,
    permissions: [...out.permissions].sort(),
    deny: [...out.deny].sort(),
    badges: [...out.badges].sort(),
    licences: [...out.licences].sort(),
    records: out.records,
    characterSlots: out.characterSlots,
    jobs: out.jobs,
    units: [...units.values()],
    gangs: out.gangs,
    removeJobs: [...out.removeJobs].sort(),
    entitlements: out.entitlements,
    flags: [...out.flags].sort(),
  };
}

module.exports = {
  isValidKey,
  covers,
  hasPermission,
  rankPermissions,
  staffRankOf,
  jobGrade,
  jobOf,
  jobPermissions,
  jobRemoved,
  gangPermissions,
  effectivePermissions,
  resolveDiscordRoles,
  LEGACY_ROLE_RANKS,
};
