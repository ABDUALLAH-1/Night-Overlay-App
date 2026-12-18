// ============================================================
// Night Town API - Seeding roles, jobs, gangs, items and role mappings
// Insert-only: a row the owner edited in the dashboard is never overwritten,
// and a row the owner deleted is not brought back once mappings exist
// (seedRoleMappings) or the key exists (ensureSeeds).
// ============================================================

const { STAFF_RANKS, JOBS, GANGS, ITEMS, ROLE_MAPPINGS } = require('./rolesData');

const KEYED = [
  ['staff_ranks', 'rankId', STAFF_RANKS],
  ['jobs', 'jobId', JOBS],
  ['gangs', 'gangId', GANGS],
  ['items', 'itemId', ITEMS],
];

/** Inserts every missing rank, job, gang and item. Returns the counts added. */
async function ensureSeeds(db, now = new Date()) {
  const added = {};
  for (const [collection, key, rows] of KEYED) {
    added[collection] = 0;
    for (const row of rows) {
      const result = await db.collection(collection).updateOne(
        { [key]: row[key] },
        { $setOnInsert: { ...structuredClone(row), source: 'seed', createdAt: now, updatedAt: now } },
        { upsert: true }
      );
      if (result.upsertedCount || result.upsertedId) added[collection]++;
    }
  }
  return added;
}

// Discord names are matched first exactly, then ignoring case, spaces, the
// emoji variation selector, joiners and skin tones (Discord and copies of
// names often differ in those). A name that matches more than one role, or
// none, is left for the owner to map in the dashboard.
function looseName(name) {
  return String(name || '')
    .normalize('NFKC')
    .replace(/[\s\u200d\ufe0f\u{1F3FB}-\u{1F3FF}]/gu, '')
    .toLowerCase();
}

function matchRoles(seedName, guildRoles) {
  const exact = guildRoles.filter((r) => r.name === seedName);
  if (exact.length) return exact;
  const loose = guildRoles.filter((r) => looseName(r.name) === looseName(seedName));
  return loose.length === 1 ? loose : [];
}

/**
 * Stores the section 5 mapping against the server's live roles
 * (guildRoles: [{ id, name }] from the Discord bot). A seed name already
 * stored (mapped or unmatched) is skipped, except an unmatched row whose role
 * now exists, which gets its id. Returns { mapped, unmatched, skipped }.
 */
async function seedRoleMappings(db, guildRoles, now = new Date()) {
  const roles = (Array.isArray(guildRoles) ? guildRoles : [])
    .filter((r) => r && r.id && typeof r.name === 'string')
    .map((r) => ({ id: String(r.id), name: r.name }));
  const mappings = db.collection('role_mappings');
  const result = { mapped: 0, unmatched: 0, skipped: 0 };

  for (const seed of ROLE_MAPPINGS) {
    const stored = await mappings.findOne({ seedName: seed.discordRoleName });
    if (stored && stored.status !== 'unmatched') {
      result.skipped++;
      continue;
    }
    const matched = matchRoles(seed.discordRoleName, roles);
    const free = [];
    for (const role of matched) {
      if (!(await mappings.findOne({ discordRoleId: role.id }))) free.push(role);
    }
    if (!free.length) {
      if (stored) result.skipped++;
      else {
        await mappings.insertOne({
          discordRoleId: null, discordRoleName: seed.discordRoleName, seedName: seed.discordRoleName,
          type: seed.type, target: structuredClone(seed.target), status: 'unmatched', source: 'seed', updatedBy: null, createdAt: now, updatedAt: now,
        });
        result.unmatched++;
      }
      continue;
    }
    if (stored) await mappings.deleteOne({ _id: stored._id, status: 'unmatched' });
    for (const role of free) {
      await mappings.insertOne({
        discordRoleId: role.id, discordRoleName: role.name, seedName: seed.discordRoleName,
        type: seed.type, target: structuredClone(seed.target), status: 'mapped', source: 'seed', updatedBy: null, createdAt: now, updatedAt: now,
      });
      result.mapped++;
    }
  }
  return result;
}

module.exports = { ensureSeeds, seedRoleMappings, matchRoles, looseName };
