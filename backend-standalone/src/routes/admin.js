// ============================================================
// Night Town API - Owner dashboard configuration routes
// docs/ROLES-PERMISSIONS.md section 9. Every route needs a session and the
// key named beside it; edits are guarded against escalation and audited in
// services/adminConfig.js.
//
// GET  /api/admin/overview                     admin.dashboard
// GET  /api/admin/permissions                  admin.dashboard   (the matrix: keys, ranks, jobs, gangs)
// PUT  /api/admin/staff-ranks/:rankId          admin.roles.edit
// PUT  /api/admin/jobs/:jobId                  admin.jobs.edit
// PUT  /api/admin/gangs/:gangId                admin.jobs.edit
// GET  /api/admin/items                        admin.items.edit
// PUT  /api/admin/items/:itemId                admin.items.edit
// GET  /api/admin/role-mappings                admin.mappings.edit
// PUT  /api/admin/role-mappings/:discordRoleId admin.mappings.edit
// POST /api/admin/role-mappings/resync         admin.mappings.edit
// GET  /api/admin/audit                        admin.audit.view
// ============================================================

const express = require('express');
const { getDb, getNightbotDb } = require('../db');
const { getAuthConfig } = require('../config');
const { requireAuth } = require('../middleware/auth');
const { protectedLimiter } = require('../middleware/rateLimiter');
const { requirePermission, permissionsOf } = require('../middleware/permissions');
const { getPermissionConfig, serverRoles } = require('../services/permissions/store');
const { getCatalogue } = require('../services/items');
const { getGate } = require('../services/discordGate');
const admin = require('../services/adminConfig');
const logger = require('../logger');

const router = express.Router();

/** The Discord server's live roles, or null without a bot or a gate. */
async function liveRoles() {
  const cfg = getAuthConfig();
  try {
    const { gate } = await getGate(cfg, getNightbotDb());
    return gate ? await serverRoles(cfg, gate) : null;
  } catch (err) {
    logger.warn('[Admin] Could not read the Discord roles:', { error: err.message });
    return null;
  }
}

// requireAuth, then the key, then the handler's { status, body }.
function adminRoute(key, label, run) {
  return [
    protectedLimiter,
    requireAuth,
    requirePermission(key),
    async (req, res) => {
      const db = getDb();
      if (!db) return res.status(503).json({ error: 'database_unavailable' });
      try {
        const ctx = { db, req, perms: await permissionsOf(req), actor: req.account, body: req.body || {} };
        const result = await run(ctx);
        res.status(result.status).json(result.body);
      } catch (err) {
        logger.error(`[Admin] ${label} failed:`, { error: err.message }, req.id);
        res.status(500).json({ error: 'internal_error' });
      }
    },
  ];
}

const config = (db) => getPermissionConfig(db, {}, { fresh: true });

router.get('/api/admin/overview', adminRoute('admin.dashboard', 'Overview', async ({ db }) => admin.overview(db, await config(db))));

router.get(
  '/api/admin/permissions',
  adminRoute('admin.dashboard', 'Permission matrix', async ({ db, perms }) => {
    const cfg = await config(db);
    const strip = (rows) => (rows || []).map(admin.strip);
    return {
      status: 200,
      body: {
        success: true,
        keys: admin.knownKeys(cfg, await getCatalogue(db)),
        staffRanks: strip(cfg.staffRanks),
        jobs: strip(cfg.jobs),
        gangs: strip(cfg.gangs),
        // What the caller may change, so the UI can grey out the rest.
        me: { rankId: perms.rankId, level: perms.level, owner: perms.owner },
      },
    };
  })
);

router.put(
  '/api/admin/staff-ranks/:rankId',
  adminRoute('admin.roles.edit', 'Rank edit', ({ db, perms, actor, req, body }) => admin.updateStaffRank(db, { perms, actor, rankId: req.params.rankId, body }))
);

router.put(
  '/api/admin/jobs/:jobId',
  adminRoute('admin.jobs.edit', 'Job edit', ({ db, perms, actor, req, body }) => admin.updateGroup(db, { perms, actor, kind: 'job', id: req.params.jobId, body }))
);

router.put(
  '/api/admin/gangs/:gangId',
  adminRoute('admin.jobs.edit', 'Gang edit', ({ db, perms, actor, req, body }) => admin.updateGroup(db, { perms, actor, kind: 'gang', id: req.params.gangId, body }))
);

router.get(
  '/api/admin/items',
  adminRoute('admin.items.edit', 'Item list', async ({ db }) => {
    const rows = await db.collection('items').find({}).toArray();
    return { status: 200, body: { success: true, items: rows.map(admin.strip) } };
  })
);

router.put(
  '/api/admin/items/:itemId',
  adminRoute('admin.items.edit', 'Item edit', ({ db, actor, req, body }) => admin.upsertItem(db, { actor, itemId: req.params.itemId, body }))
);

router.get(
  '/api/admin/role-mappings',
  adminRoute('admin.mappings.edit', 'Mapping list', async ({ db }) => {
    const view = admin.mappingView(await config(db), await liveRoles());
    return { status: 200, body: { success: true, ...view } };
  })
);

// Registered before /:discordRoleId so "resync" is never read as a role id.
router.post(
  '/api/admin/role-mappings/resync',
  adminRoute('admin.mappings.edit', 'Mapping resync', ({ db, actor }) => admin.resyncMembers(db, { actor }))
);

router.put(
  '/api/admin/role-mappings/:discordRoleId',
  adminRoute('admin.mappings.edit', 'Mapping edit', async ({ db, perms, actor, req, body }) =>
    admin.updateRoleMapping(db, { perms, actor, config: { ...(await config(db)), itemCategories: Object.fromEntries([...(await getCatalogue(db)).values()].map((i) => [i.itemId, i.category])) }, roles: await liveRoles(), discordRoleId: req.params.discordRoleId, body })
  )
);

router.get('/api/admin/audit', adminRoute('admin.audit.view', 'Audit list', ({ db, req }) => admin.listAudit(db, req.query || {})));

module.exports = router;
