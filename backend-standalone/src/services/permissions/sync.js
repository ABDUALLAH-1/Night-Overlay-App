// ============================================================
// Night Town API - Discord roles -> account
// Runs at sign-in and at each member re-check with the member's role ids.
// Stores what the roles give on the account (`discordSync`, `staffRank`).
// Characters picked to hold a Discord-given job or gang (PUT
// /api/me/job-character) follow the roles; vehicles and items are given once.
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
    // The characters picked to hold Discord-given jobs and gangs follow the roles.
    try {
      await require('../adminPlayers').applyRoleCharacters(db, config, account, discordSync);
    } catch (err) {
      logger.warn('[Permissions] Could not update the job characters:', { accountId: account.accountId, error: err.message });
    }
    try {
      await require('./entitlements').applyEntitlements(db, account, discordSync.entitlements);
    } catch (err) {
      logger.warn('[Permissions] Could not apply entitlements:', { accountId: account.accountId, error: err.message });
    }
    return discordSync;
  } catch (err) {
    logger.warn('[Permissions] Discord role sync failed:', { accountId: account.accountId, error: err.message });
    return null;
  }
}

module.exports = { syncDiscordRoles };
