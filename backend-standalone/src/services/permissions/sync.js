// ============================================================
// Night Town API - Discord roles -> account
// Runs at sign-in and at each member re-check with the member's role ids.
// Stores what the roles give on the account (`discordSync`, `staffRank`).
// Writing jobs and gangs onto characters, and granting entitlements, are
// separate steps (docs/ROLES-PERMISSIONS.md, section 13).
// ============================================================

const logger = require('../../logger');
const { getPermissionConfig } = require('./store');
const { resolveDiscordRoles } = require('./engine');

/**
 * Never throws: a failure is logged and the account keeps its last sync.
 * Returns the stored discordSync, or null when nothing was written.
 */
async function syncDiscordRoles(db, ctx, account, roleIds) {
  if (!db || !account?.accountId || !Array.isArray(roleIds)) return null;
  try {
    const config = await getPermissionConfig(db, ctx);
    if (!config.roleMappings.some((row) => row.discordRoleId)) {
      // No mapping resolved yet (no bot, or nothing matched): leave the account as it is.
      return null;
    }
    const discordSync = { ...resolveDiscordRoles(config, roleIds), syncedAt: new Date() };
    const before = account.discordSync?.staffRank ?? null;
    await db.collection('accounts').updateOne(
      { accountId: account.accountId },
      { $set: { discordSync, staffRank: discordSync.staffRank } }
    );
    if (before !== discordSync.staffRank) {
      logger.info('[Permissions] Staff rank changed from Discord:', {
        accountId: account.accountId,
        from: before,
        to: discordSync.staffRank,
      });
      await db.collection('admin_audit').insertOne({
        action: 'staff_rank_synced',
        // No person did this; admin_audit requires actor.accountId.
        actor: { type: 'discord_sync', accountId: 'system' },
        target: { type: 'account', id: account.accountId },
        before: { staffRank: before },
        after: { staffRank: discordSync.staffRank },
        createdAt: new Date(),
      });
    }
    account.discordSync = discordSync;
    account.staffRank = discordSync.staffRank;
    return discordSync;
  } catch (err) {
    logger.warn('[Permissions] Discord role sync failed:', { accountId: account.accountId, error: err.message });
    return null;
  }
}

module.exports = { syncDiscordRoles };
