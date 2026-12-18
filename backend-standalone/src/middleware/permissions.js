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
const { effectivePermissions, hasPermission } = require('../services/permissions/engine');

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

module.exports = { permissionsOf, can, requirePermission };
