// ============================================================
// Night Town API - NightBot's records, read only
// NightBot (the Night Town Discord bot) verifies Roblox accounts by bio code
// and keeps the server's Roblox blacklist. NightOS reads them and never
// writes to NightBot's database.
// ============================================================

const DISCORD_ID = /^\d{5,25}$/;
const ROBLOX_ID = /^\d{1,25}$/;

/** The Roblox account NightBot verified for this Discord user, or null. */
async function findLink(nightbotDb, discordId) {
  if (!DISCORD_ID.test(String(discordId))) return null;
  const row = await nightbotDb.collection('roblox_links').findOne({ discordUserId: String(discordId) });
  if (!row || row.robloxUserId == null) return null;
  return { robloxId: String(row.robloxUserId), robloxUsername: row.robloxUsername ? String(row.robloxUsername) : null };
}

/** True when the server blacklisted this Roblox user. NightBot stores the id as a number. */
async function isExcluded(nightbotDb, guildId, robloxId) {
  if (!ROBLOX_ID.test(String(robloxId))) return false;
  const ids = [String(robloxId)];
  if (Number.isSafeInteger(Number(robloxId))) ids.push(Number(robloxId));
  const row = await nightbotDb.collection('roblox_exclusions').findOne({ guildId: String(guildId), robloxUserId: { $in: ids } });
  return Boolean(row);
}

/** The guild id when NightBot is configured for exactly one server, else null. */
async function singleGuildId(nightbotDb) {
  const configs = await nightbotDb.collection('guild_configs').find({}).limit(2).toArray();
  return configs.length === 1 ? String(configs[0]._id) : null;
}

module.exports = { findLink, isExcluded, singleGuildId };
