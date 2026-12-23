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
// GET  /api/admin/players?q= | ?staff=1        admin.players.view
// GET  /api/admin/players/:accountId           admin.players.view
// POST /api/admin/players/:accountId/warn|kick|ban|unban|notes   admin.<action>
// POST /api/admin/characters/:citizenId/job|gang                 jobs.assign.any
// POST /api/admin/characters/:citizenId/money                    money.adjust
// GET  /api/jobs/:jobId/members                boss of the job (or jobs.assign.*)
// POST /api/jobs/:jobId/members/:citizenId     boss of the job (or jobs.assign.*)
// GET  /api/gangs/:gangId/members                boss of the gang (or jobs.assign.any)
// POST /api/gangs/:gangId/members/:citizenId     boss of the gang (or jobs.assign.any)
// GET  /api/me/managed                          session
// PUT  /api/me/job-character                   session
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
const players = require('../services/adminPlayers');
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
        const ctx = {
          db,
          req,
          perms: await permissionsOf(req),
          actor: req.account,
          character: req.citizen || null,
          ownerDiscordIds: getAuthConfig().ownerDiscordIds,
          body: req.body || {},
        };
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

// ---------- players and moderation ----------

// ?staff=1 lists every staff member (the dashboard's Staff tab); ?q= searches.
router.get(
  '/api/admin/players',
  adminRoute('admin.players.view', 'Player search', async ({ db, req, ownerDiscordIds }) =>
    req.query?.staff === '1' ? players.listStaff(db, await config(db), ownerDiscordIds) : players.searchPlayers(db, req.query?.q)
  )
);

router.get('/api/admin/players/:accountId', adminRoute('admin.players.view', 'Player page', ({ db, req }) => players.playerPage(db, req.params.accountId)));

const MODERATION_KEYS = { warn: 'admin.warn', kick: 'admin.kick', ban: 'admin.ban', unban: 'admin.unban', notes: 'admin.notes' };
for (const [action, key] of Object.entries(MODERATION_KEYS)) {
  router.post(
    `/api/admin/players/:accountId/${action}`,
    adminRoute(key, `Player ${action}`, async (ctx) =>
      players.moderate(ctx.db, { ...ctx, config: await config(ctx.db) }, { accountId: ctx.req.params.accountId, action, body: ctx.body })
    )
  );
}

for (const kind of ['job', 'gang']) {
  router.post(
    `/api/admin/characters/:citizenId/${kind}`,
    adminRoute('jobs.assign.any', `Assign ${kind}`, async (ctx) =>
      players.assignGroup(ctx.db, { ...ctx, config: await config(ctx.db) }, { citizenId: ctx.req.params.citizenId, kind, body: ctx.body })
    )
  );
}

router.post(
  '/api/admin/characters/:citizenId/money',
  adminRoute('money.adjust', 'Money adjust', (ctx) => players.adjustMoney(ctx.db, ctx, { citizenId: ctx.req.params.citizenId, body: ctx.body }))
);

// ---------- job bosses (the job's own permission check is in the service) ----------

function sessionRoute(label, run) {
  return [
    protectedLimiter,
    requireAuth,
    async (req, res) => {
      const db = getDb();
      if (!db) return res.status(503).json({ error: 'database_unavailable' });
      if (!req.account) return res.status(403).json({ error: 'account_required', message: 'Sign in with Discord and Roblox first.' });
      try {
        const result = await run({ db, req, perms: await permissionsOf(req), actor: req.account, character: req.citizen || null, config: await config(db), body: req.body || {} });
        res.status(result.status).json(result.body);
      } catch (err) {
        logger.error(`[Admin] ${label} failed:`, { error: err.message }, req.id);
        res.status(500).json({ error: 'internal_error' });
      }
    },
  ];
}

router.get('/api/jobs/:jobId/members', sessionRoute('Job roster', (ctx) => players.jobRoster(ctx.db, ctx, ctx.req.params.jobId)));

router.post(
  '/api/jobs/:jobId/members/:citizenId',
  sessionRoute('Job member', (ctx) => players.setMember(ctx.db, ctx, { jobId: ctx.req.params.jobId, citizenId: ctx.req.params.citizenId, body: ctx.body }))
);

router.get('/api/gangs/:gangId/members', sessionRoute('Gang roster', (ctx) => players.gangRoster(ctx.db, ctx, ctx.req.params.gangId)));

router.post(
  '/api/gangs/:gangId/members/:citizenId',
  sessionRoute('Gang member', (ctx) => players.setGangMember(ctx.db, ctx, { gangId: ctx.req.params.gangId, citizenId: ctx.req.params.citizenId, body: ctx.body }))
);

router.get('/api/me/managed', sessionRoute('Managed rosters', (ctx) => players.managed(ctx)));

router.put(
  '/api/me/job-character',
  sessionRoute('Job character', ({ db, req, config: cfg, body }) =>
    players.pickRoleCharacter(db, { config: cfg, account: req.account, robloxId: req.robloxUser.id, body })
  )
);

module.exports = router;
