// How many characters an account may have (docs/ROLES-PERMISSIONS.md 5:
// "Character" gives 1, "Character 2" gives 2). Until the slot roles are mapped,
// or before an account's first Discord sync, everyone keeps the old limit of 2.
const DEFAULT_SLOTS = 2;

function characterSlotsFor(config, account, ownerDiscordIds = []) {
  const mapped = (config.roleMappings || []).some((row) => row.type === 'character_slots' && row.discordRoleId);
  if (!mapped || !account?.discordSync) return DEFAULT_SLOTS;
  const given = account.discordSync.characterSlots || 1;
  return ownerDiscordIds.includes(String(account.discord?.id)) ? Math.max(given, DEFAULT_SLOTS) : given;
}

module.exports = { characterSlotsFor, DEFAULT_SLOTS };
