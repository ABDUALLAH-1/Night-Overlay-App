// ============================================================
// Night Town API - Permission checks for routes
// requirePermission('admin.ban') answers 403 unless the signed-in account
// (and its active character, from X-NightOS-Citizen) holds the key.
// Use after requireAuth.
// ============================================================

const { getDb } = require('../db');
const { getAuthConfig } = require('../config');
const logger = require('../logger');
const { getPermissionConfig } = require('../services/permissions/store');
const { effectivePermissions, hasPermission, covers } = require('../services/permissions/engine');

/** Effective permissions for this request, computed once and kept on req. */
async function permissionsOf(req) {
  if (req.permissions) return req.permissions;
  const config = await getPermissionConfig(getDb());
  req.permissions = effectivePermissions(config, {
    account: req.account || null,
    character: req.citizen || null,
    ownerDiscordIds: getAuthConfig().ownerDiscordIds,
  });
  return req.permissions;
}

async function can(req, key) {
  if (!req.account) return false;
  return hasPermission(await permissionsOf(req), key);
}

function requirePermission(key) {
  return async function permissionCheck(req, res, next) {
    try {
      if (await can(req, key)) return next();
    } catch (err) {
      logger.error('[Permissions] Check failed:', { key, error: err.message }, req.id);
      return res.status(500).json({ error: 'internal_error' });
    }
    return res.status(403).json({
      error: 'permission_required',
      permission: key,
      message: 'Your rank does not allow this.',
      messageAr: 'رتبتك لا تسمح بهذا.',
    });
  };
}

/**
 * Refuses the request when a Discord modifier (Jail, a suspension) denies
 * `key`. For things every player may do unless a role takes them away, so no
 * grant is needed. `applies(req)` narrows it to some requests of a route.
 */
function refuseDenied(key, applies = () => true) {
  return async function denyCheck(req, res, next) {
    try {
      if (!req.account || !applies(req)) return next();
      const perms = await permissionsOf(req);
      if (perms.owner || !perms.deny.some((pattern) => covers(pattern, key))) return next();
    } catch (err) {
      logger.error('[Permissions] Check failed:', { key, error: err.message }, req.id);
      return res.status(500).json({ error: 'internal_error' });
    }
    return res.status(403).json({
      error: 'permission_denied',
      permission: key,
      message: 'A role on your Discord account blocks this right now.',
      messageAr: 'رول على حسابك في ديسكورد مانع ده حاليًا.',
    });
  };
}

module.exports = { permissionsOf, can, requirePermission, refuseDenied };
