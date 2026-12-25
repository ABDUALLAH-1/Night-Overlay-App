// ============================================================
// Night Town API - Reports and staff removal (docs/PHONE.md)
// Any player reports a post, a profile or an advert; staff remove it or
// dismiss the report. The reporter is never shown to the reported player.
// ============================================================

const crypto = require('node:crypto');
const logger = require('../logger');
const { usable } = require('./cityApps');

const REPORTS = 'app_reports';
const REASONS = ['prohibited', 'fraud', 'spam', 'offensive', 'harassment', 'other'];
// targetType -> where it lives. Profiles are reviewed, never deleted here.
const TARGETS = {
  post: { collection: 'social_posts', key: 'postId' },
  account: { collection: 'app_accounts', key: 'accountId' },
  listing: { collection: 'market_listings', key: 'listingId' },
  local_post: { collection: 'local_posts', key: 'postId' },
};

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const DENIED = () => fail(403, 'not_authorized', 'Staff only.');
const ms = (date) => (date ? new Date(date).getTime() : null);
const find = (db, type, id) => db.collection(TARGETS[type].collection).findOne({ [TARGETS[type].key]: String(id) });

/** POST .../reports { app, targetType, targetId, reason, details } */
async function create(db, phone, me, input) {
  const type = input?.targetType;
  if (!Object.hasOwn(TARGETS, type) || !REASONS.includes(input?.reason)) return fail(400, 'invalid_request', 'Say what and why.');
  const target = await find(db, type, input.targetId);
  if (!target) return fail(404, 'target_not_found', 'It is already gone.');
  const key = { targetType: type, targetId: String(input.targetId), reporterCitizenId: me.ref.citizenId };
  const report = {
    reason: input.reason,
    details: typeof input.details === 'string' ? input.details.trim().slice(0, 500) : '',
    status: 'open',
    createdAt: new Date(),
  };
  // One row per player and thing: a report staff already handled is reopened.
  const { targetId, reporterCitizenId } = key;
  const existing = await db.collection(REPORTS).findOne({ targetId, reporterCitizenId });
  if (existing) {
    if (existing.status !== 'open') {
      await db.collection(REPORTS).updateOne({ reportId: existing.reportId }, { $set: report, $unset: { handledBy: '', handledAt: '' } });
    }
    return ok({});
  }
  try {
    await db.collection(REPORTS).insertOne({
      reportId: `rep_${crypto.randomBytes(8).toString('hex')}`,
      app: String(input.app || target.app || '').slice(0, 20),
      ...key,
      ...report,
    });
  } catch (err) {
    // The same report sent twice at once.
    if (err?.code !== 11000) throw err;
  }
  return ok({});
}

const summary = (type, doc) => {
  if (!doc) return null;
  if (type === 'account') return { username: doc.username || doc.displayName || '', text: doc.bio || '' };
  return { title: doc.title || '', text: doc.text || doc.body || doc.description || '', mediaIds: doc.mediaIds || doc.imageMediaIds || [] };
};

/** GET .../reports: the open reports, for staff. */
async function list(db, phone, me) {
  if (me.perms.level <= 0) return DENIED();
  const rows = await db.collection(REPORTS).find({ status: 'open' }).sort({ createdAt: -1 }).limit(100).toArray();
  const reports = await Promise.all(
    rows.map(async (r) => ({
      id: r.reportId,
      app: r.app,
      targetType: r.targetType,
      reason: r.reason,
      details: r.details,
      target: summary(r.targetType, await find(db, r.targetType, r.targetId)),
      createdAt: ms(r.createdAt),
    }))
  );
  return ok({ reports });
}

/** POST .../reports/:id { action: remove|dismiss } */
async function resolve(db, phone, me, id, input) {
  if (me.perms.level <= 0) return DENIED();
  const report = await db.collection(REPORTS).findOne({ reportId: String(id), status: 'open' });
  if (!report) return fail(404, 'report_not_found', 'Already handled.');
  const remove = input?.action === 'remove';
  if (!remove && input?.action !== 'dismiss') return fail(400, 'invalid_request', 'Remove or dismiss.');
  if (remove) {
    const where = TARGETS[report.targetType];
    if (report.targetType === 'account') return fail(400, 'invalid_request', 'Accounts are not removed here; remove their posts.');
    if (report.targetType === 'post') {
      await db.collection(where.collection).updateOne({ postId: report.targetId }, { $set: { status: 'removed' } });
    } else {
      await db.collection(where.collection).deleteOne({ [where.key]: report.targetId });
    }
    logger.info('[Reports] Staff removed content', { report: report.reportId, type: report.targetType, by: me.ref.citizenId });
  }
  // One decision closes every open report on the same thing.
  await db.collection(REPORTS).updateMany(
    { targetType: report.targetType, targetId: report.targetId, status: 'open' },
    { $set: { status: remove ? 'removed' : 'dismissed', handledBy: me.ref, handledAt: new Date() } }
  );
  return ok({});
}

module.exports = { create: usable(create), list: usable(list), resolve: usable(resolve) };
