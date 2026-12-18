// ============================================================
// Night Town API - Where the permission config comes from
// Ranks, jobs, gangs and role mappings are read from their collections
// (staff_ranks, jobs, gangs, role_mappings) and cached for a minute. An empty
// collection means "not seeded yet": the defaults are used instead.
// Mappings that only name a Discord role get its id from the server's role
// list (bot token); names that match no role, or more than one, stay unresolved.
// ============================================================

const logger = require('../../logger');
const defaults = require('../../seeds/rolesData');
const { seedRoleMappings, matchRoles } = require('../../seeds');
const { guildRoles, ProviderError } = require('../oauthProviders');

const CACHE_MS = 60 * 1000;
const COLLECTIONS = { staffRanks: 'staff_ranks', jobs: 'jobs', gangs: 'gangs', roleMappings: 'role_mappings' };

let cached = null; // { config, loadedAt }
let guildRoleCache = null; // { guildId, roles, loadedAt }
let seededFor = null; // the role list last seeded against

function defaultConfig() {
  return {
    staffRanks: defaults.STAFF_RANKS,
    jobs: defaults.JOBS,
    gangs: defaults.GANGS,
    roleMappings: defaults.ROLE_MAPPINGS.map((row) => ({ ...row, discordRoleId: null, status: 'unmatched' })),
    unresolved: [],
    source: 'defaults',
  };
}

async function readCollection(db, name) {
  try {
    return await db.collection(name).find({}).toArray();
  } catch (err) {
    logger.warn('[Permissions] Could not read a config collection; using defaults:', { collection: name, error: err.message });
    return [];
  }
}

/**
 * Fills discordRoleId from the role name (same matching as the seed). Returns
 * the rows and the names left unresolved (no role, or more than one).
 */
function resolveNames(mappings, roles) {
  const unresolved = [];
  const resolved = mappings.map((row) => {
    if (row.discordRoleId) return row;
    const matches = roles ? matchRoles(String(row.discordRoleName || ''), roles) : [];
    if (matches.length !== 1) {
      if (row.type !== 'ignore') unresolved.push(row.discordRoleName);
      return row;
    }
    return { ...row, discordRoleId: String(matches[0].id) };
  });
  return { mappings: resolved, unresolved };
}

async function serverRoles(cfg, gate) {
  if (!cfg?.discord?.botToken || !gate?.guildId) return null;
  if (guildRoleCache && guildRoleCache.guildId === gate.guildId && Date.now() - guildRoleCache.loadedAt < CACHE_MS) {
    return guildRoleCache.roles;
  }
  try {
    const roles = await guildRoles(cfg.discord.botToken, gate.guildId);
    guildRoleCache = { guildId: gate.guildId, roles, loadedAt: Date.now() };
    return roles;
  } catch (err) {
    if (!(err instanceof ProviderError)) throw err;
    logger.warn('[Permissions] Could not read the Discord server roles:', { error: err.message });
    return guildRoleCache?.roles ?? null;
  }
}

/**
 * The permission config. `ctx` ({ cfg, gate }) is only needed to resolve
 * Discord role names; without it, mappings keep the ids they already have.
 */
async function getPermissionConfig(db, ctx = {}, { fresh = false } = {}) {
  const needsRoles = ctx.cfg && ctx.gate;
  if (!fresh && cached && Date.now() - cached.loadedAt < CACHE_MS && (!needsRoles || cached.config.rolesChecked)) {
    return cached.config;
  }

  const config = defaultConfig();
  if (db) {
    const [staffRanks, jobs, gangs, roleMappings] = await Promise.all(Object.values(COLLECTIONS).map((name) => readCollection(db, name)));
    if (staffRanks.length) config.staffRanks = staffRanks;
    if (jobs.length) config.jobs = jobs;
    if (gangs.length) config.gangs = gangs;
    if (roleMappings.length) config.roleMappings = roleMappings;
    if (staffRanks.length || jobs.length || gangs.length || roleMappings.length) config.source = 'database';
  }

  const roles = needsRoles ? await serverRoles(ctx.cfg, ctx.gate) : null;
  // First time the server's roles are known: store the approved mapping
  // against their ids (insert-only, so dashboard edits are kept).
  if (db && roles && seededFor !== roles) {
    seededFor = roles;
    try {
      const result = await seedRoleMappings(db, roles);
      if (result.mapped || result.unmatched) {
        logger.info('[Permissions] Discord role mappings seeded:', result);
        config.roleMappings = await readCollection(db, COLLECTIONS.roleMappings);
        config.source = 'database';
      }
    } catch (err) {
      logger.warn('[Permissions] Could not seed the Discord role mappings:', { error: err.message });
    }
  }
  const { mappings, unresolved } = resolveNames(config.roleMappings, roles);
  config.roleMappings = mappings;
  config.unresolved = unresolved;
  config.rolesChecked = Boolean(roles);

  cached = { config, loadedAt: Date.now() };
  return config;
}

/** The last loaded config, or the defaults. For synchronous callers. */
function currentConfig() {
  return cached?.config || defaultConfig();
}

/** After an edit in the dashboard, and in tests. */
function clearPermissionCache() {
  cached = null;
  guildRoleCache = null;
  seededFor = null;
}

module.exports = { getPermissionConfig, currentConfig, clearPermissionCache, resolveNames, defaultConfig, serverRoles, COLLECTIONS };
