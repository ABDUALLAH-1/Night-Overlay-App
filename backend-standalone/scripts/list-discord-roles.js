// ============================================================
// Prints the Night Town Discord server's role names and ids, to fill in
// DISCORD_WHITELIST_ROLE and DISCORD_BLOCKED_ROLES. Reads DISCORD_BOT_TOKEN
// and DISCORD_GUILD_ID from the environment (.env); the guild id can also be
// passed as the first argument. Talks to Discord only, never the database.
//
//   node scripts/list-discord-roles.js [guildId]
// ============================================================

require('dotenv').config();
const { guildRoles } = require('../src/services/oauthProviders');

async function main() {
  const botToken = String(process.env.DISCORD_BOT_TOKEN || '').trim();
  const guildId = String(process.argv[2] || process.env.DISCORD_GUILD_ID || '').trim();
  if (!botToken || !/^\d{5,25}$/.test(guildId)) {
    console.error('Set DISCORD_BOT_TOKEN, and DISCORD_GUILD_ID or pass the guild id as an argument.');
    process.exit(1);
  }
  const roles = await guildRoles(botToken, guildId);
  const width = Math.max(...roles.map((role) => role.name.length), 4);
  console.log(`${'Name'.padEnd(width)}  Id`);
  for (const role of roles) console.log(`${role.name.padEnd(width)}  ${role.id}`);
}

main().catch((err) => {
  console.error('Could not list roles:', err.message);
  process.exit(1);
});
