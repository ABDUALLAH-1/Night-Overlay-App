// ============================================================
// Night Town API - Weazel News and CityWarn (docs/PHONE.md, part 7a)
// Everyone reads. Reporters write news with their news permissions; police
// command (police.supervise) and staff publish alerts.
// ============================================================

const crypto = require('node:crypto');
const logger = require('../logger');
const { jailed } = require('./giveRules');
const mediaStore = require('./mediaStore');
const erlcService = require('./erlcService');
const livekitService = require('./livekitService');
const { currentConfig } = require('./permissions/store');
const { effectivePermissions, hasPermission } = require('./permissions/engine');

const NEWS = 'news_articles';
const ALERTS = 'citywarn_alerts';
const PAGE = 20;
const MAX_IMAGES = 6;
const CATEGORIES = ['news', 'official', 'events', 'jobs', 'business'];
const ALERT_CATEGORIES = ['public_safety', 'police', 'fire', 'medical', 'infrastructure', 'evacuation'];
const SEVERITIES = ['information', 'warning', 'danger', 'extreme'];
const AREAS = ['radius', 'district', 'city'];
const MAX_UPDATES = 50;

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const DENIED = () => fail(403, 'not_authorized', 'Your job does not allow this.');
const invalid = (message) => fail(400, 'invalid_request', message);
const CONFLICT = () => fail(409, 'revision_conflict', 'This changed elsewhere; reload it first.');

let now = () => Date.now();
let liveData = erlcService.fetchLiveServerData;
let broadcast = () => livekitService.sendHint('night-town-main', null, 'phone', { type: 'citywarn' });
/** Tests only: stand-ins for the clock, ER:LC and the push channel. */
const setClock = (fake) => { now = fake || (() => Date.now()); };
const setLiveData = (fake) => { liveData = fake || erlcService.fetchLiveServerData; };
const setBroadcast = (fake) => { broadcast = fake; };

const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
const line = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const text = (value, max) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ms = (date) => (date ? new Date(date).getTime() : null);

/**
 * Refuses a locked phone and a jailed holder, and hands the action who is
 * holding it. `who` carries the signed-in account and the server owners.
 */
const usable = (action) => async (db, phone, who = {}, ...args) => {
  if (phone.locked) return fail(423, 'passcode_required', 'Unlock this phone first.');
  const character = await db
    .collection('characters')
    .findOne({ citizenId: phone.citizenId }, { projection: { citizenId: 1, robloxId: 1, name: 1, firstName: 1, lastName: 1, job: 1, gang: 1 } });
  if (!character || (await jailed(db, character.robloxId))) return fail(403, 'jailed', 'You cannot use a phone while jailed.');
  const perms = effectivePermissions(currentConfig(), { account: who.account, character, ownerDiscordIds: who.ownerDiscordIds });
  const name = line(character.name || `${character.firstName || ''} ${character.lastName || ''}`, 80);
  const me = {
    ref: { robloxId: String(character.robloxId), citizenId: String(character.citizenId), name },
    job: character.job,
    account: who.account,
    perms,
    draft: hasPermission(perms, 'news.draft') || hasPermission(perms, 'news.publish'),
    publish: hasPermission(perms, 'news.publish'),
    warn: hasPermission(perms, 'police.supervise') || perms.level > 0,
  };
  return action(db, phone, me, ...args);
};

// ------------------------------------------------------------ Weazel News

const article = (doc) => ({
  id: doc.articleId,
  title: doc.title,
  body: doc.body || '',
  excerpt: (doc.body || '').replace(/\s+/g, ' ').slice(0, 160),
  category: doc.category,
  status: doc.status,
  authorName: doc.author?.name || '',
  createdAt: ms(doc.createdAt),
  updatedAt: ms(doc.updatedAt),
  publishedAt: ms(doc.publishedAt),
  revision: doc.revision,
  // The app reads each picture from the phone's media route.
  images: (doc.imageMediaIds || []).map((mediaId) => ({ mediaId })),
});

const PUBLISHED = () => ({ status: 'published', deletedAt: { $exists: false } });
const mayEdit = (me, doc) => me.publish || (me.draft && doc.status === 'draft' && doc.author?.citizenId === me.ref.citizenId);

async function newsContext(db, phone, me) {
  const categories = await Promise.all(
    CATEGORIES.map(async (id) => ({ id, count: await db.collection(NEWS).countDocuments({ ...PUBLISHED(), category: id }) }))
  );
  return ok({ context: { canManage: me.draft, canPublish: me.publish, maximumImages: MAX_IMAGES, categories } });
}

async function page(db, filter, sort, { offset, search } = {}) {
  const skip = Math.min(Math.max(Math.trunc(Number(offset)) || 0, 0), 1000);
  const words = line(search, 60);
  const docs = await db
    .collection(NEWS)
    .find(words ? { ...filter, title: { $regex: escapeRegex(words), $options: 'i' } } : filter)
    .sort(sort)
    .skip(skip)
    .limit(PAGE + 1)
    .toArray();
  return ok({ items: docs.slice(0, PAGE).map(article), hasMore: docs.length > PAGE });
}

const newsList = (db, phone, me, query = {}) =>
  page(db, { ...PUBLISHED(), ...(CATEGORIES.includes(query.category) ? { category: query.category } : {}) }, { publishedAt: -1 }, query);

/** Drafts or published for the editorial tab: publishers see all, reporters their own. */
function newsManage(db, phone, me, query = {}) {
  if (!me.draft) return DENIED();
  const filter = {
    status: query.status === 'published' ? 'published' : 'draft',
    deletedAt: { $exists: false },
    ...(me.publish ? {} : { 'author.citizenId': me.ref.citizenId }),
  };
  return page(db, filter, { updatedAt: -1 }, query);
}

const findArticle = (db, id) => db.collection(NEWS).findOne({ articleId: String(id), deletedAt: { $exists: false } });
const NO_ARTICLE = () => fail(404, 'article_not_found', 'No such article.');

async function newsGet(db, phone, me, id) {
  const doc = await findArticle(db, id);
  if (!doc || (doc.status !== 'published' && !mayEdit(me, doc))) return NO_ARTICLE();
  return ok({ article: article(doc) });
}

/** Checks the composer's fields and pictures; { fields } or { error }. */
async function articleFields(db, phone, me, input, existing) {
  const title = line(input?.title, 160);
  const body = text(input?.body, 12000);
  const status = input?.status === 'published' ? 'published' : 'draft';
  if (!title || !body || !CATEGORIES.includes(input?.category)) return { error: invalid('An article needs a title, a text and a category.') };
  if (status === 'published' && !me.publish) return { error: DENIED() };
  const ids = Array.isArray(input.imageMediaIds) ? [...new Set(input.imageMediaIds.map(String))] : [];
  if (ids.length > MAX_IMAGES) return { error: invalid(`At most ${MAX_IMAGES} pictures.`) };
  // New pictures must be photos on this phone; ones already there may stay.
  for (const mediaId of ids.filter((m) => !existing?.imageMediaIds?.includes(m))) {
    const media = await mediaStore.sendable(db, phone, mediaId);
    if (media?.kind !== 'photo') return { error: fail(400, 'invalid_image', 'Pick a photo from this phone.') };
  }
  for (const mediaId of ids) await mediaStore.publish(db, mediaId);
  return { fields: { title, body, category: input.category, status, imageMediaIds: ids } };
}

async function newsCreate(db, phone, me, input) {
  if (!me.draft) return DENIED();
  const { fields, error } = await articleFields(db, phone, me, input);
  if (error) return error;
  const at = new Date(now());
  const doc = {
    articleId: newId('art'), ...fields, author: me.ref, revision: 1, createdAt: at, updatedAt: at,
    ...(fields.status === 'published' ? { publishedAt: at } : {}),
  };
  await db.collection(NEWS).insertOne({ ...doc });
  return ok({ article: article(doc) });
}

async function newsUpdate(db, phone, me, id, input) {
  const doc = await findArticle(db, id);
  if (!doc) return NO_ARTICLE();
  if (!mayEdit(me, doc)) return DENIED();
  const { fields, error } = await articleFields(db, phone, me, input, doc);
  if (error) return error;
  const at = new Date(now());
  const set = { ...fields, revision: doc.revision + 1, updatedAt: at, ...(fields.status === 'published' && !doc.publishedAt ? { publishedAt: at } : {}) };
  const result = await db.collection(NEWS).updateOne({ articleId: doc.articleId, revision: Number(input.revision) }, { $set: set });
  return result.matchedCount ? ok({ article: article({ ...doc, ...set }) }) : CONFLICT();
}

async function newsDelete(db, phone, me, id, input) {
  const doc = await findArticle(db, id);
  if (!doc) return NO_ARTICLE();
  if (!mayEdit(me, doc)) return DENIED();
  const result = await db
    .collection(NEWS)
    .updateOne({ articleId: doc.articleId, revision: Number(input?.revision) }, { $set: { deletedAt: new Date(now()) } });
  return result.matchedCount ? ok({}) : CONFLICT();
}

// ------------------------------------------------------------ CityWarn

const alertView = (doc) => ({
  id: doc.alertId,
  title: doc.title,
  body: doc.body || '',
  instructions: doc.instructions || '',
  category: doc.category,
  severity: doc.severity,
  area: doc.area,
  status: doc.status === 'active' && ms(doc.expiresAt) <= now() ? 'expired' : doc.status,
  sourceLabel: doc.sourceLabel || '',
  createdAt: ms(doc.createdAt),
  updatedAt: ms(doc.updatedAt || doc.createdAt),
  expiresAt: ms(doc.expiresAt),
  revision: doc.revision,
  updates: (doc.updates || []).map((u) => ({ ...u, createdAt: ms(u.createdAt) })),
});

function jobLabels(job) {
  const def = (currentConfig().jobs || []).find((j) => j.jobId === job?.name);
  const grade = def?.grades?.find((g) => g.grade === Number(job?.grade));
  return { jobLabel: def?.label || null, gradeLabel: grade?.label || null };
}

/** GET .../alerts: active alerts, then the last ones that are over. */
async function alerts(db, phone, me) {
  const [active, latest, data] = await Promise.all([
    db.collection(ALERTS).find({ status: 'active', expiresAt: { $gt: new Date(now()) } }).sort({ createdAt: -1 }).limit(50).toArray(),
    db.collection(ALERTS).find({}).sort({ createdAt: -1 }).limit(80).toArray(),
    liveData(),
  ]);
  const running = new Set(active.map((a) => a.alertId));
  return ok({
    active: active.map(alertView),
    archive: latest.filter((a) => !running.has(a.alertId)).slice(0, 30).map(alertView),
    context: {
      canPublish: me.warn,
      allowedCategories: ALERT_CATEGORIES,
      maximumSeverity: 'extreme',
      ...jobLabels(me.job),
      requiresDuty: false,
      onDuty: false,
    },
    onlinePlayers: (data?.players || []).length,
  });
}

function areaOf(input) {
  const type = input?.type;
  const label = line(input?.label, 100);
  if (!AREAS.includes(type) || !label) return null;
  const centerX = type === 'city' || input.centerX === null ? null : Number(input.centerX);
  const centerY = type === 'city' || input.centerY === null ? null : Number(input.centerY);
  const radius = type === 'radius' ? Number(input.radius) : null;
  if ([centerX, centerY].some((v) => v !== null && !Number.isFinite(v))) return null;
  if (type === 'radius' && (centerX === null || centerY === null || !(radius > 0 && radius <= 100000))) return null;
  return { type, label, centerX, centerY, radius };
}

function announce() {
  Promise.resolve()
    .then(broadcast)
    .catch((err) => logger.debug?.('[CityWarn] Push failed:', { error: err.message }));
}

async function alertPublish(db, phone, me, input) {
  if (!me.warn) return DENIED();
  const title = line(input?.title, 120);
  const body = text(input?.body, 2000);
  const minutes = Math.round(Number(input?.durationMinutes));
  const area = areaOf(input?.area);
  if (!title || !body || !area || !ALERT_CATEGORIES.includes(input?.category) || !SEVERITIES.includes(input?.severity)
    || !(minutes >= 5 && minutes <= 10080)) {
    return invalid('Fill in the title, text, area, kind and duration.');
  }
  const at = new Date(now());
  const { jobLabel } = jobLabels(me.job);
  const doc = {
    alertId: newId('cw'), title, body, instructions: text(input.instructions, 2000),
    category: input.category, severity: input.severity, area, status: 'active', updates: [],
    // Staff without police command speak for the city, not for their character's job.
    sourceLabel: (hasPermission(me.perms, 'police.supervise') && jobLabel) || 'City Management',
    createdBy: me.ref, revision: 1, expiresAt: new Date(at.getTime() + minutes * 60000), createdAt: at, updatedAt: at,
  };
  await db.collection(ALERTS).insertOne({ ...doc });
  announce();
  return ok({ alert: alertView(doc) });
}

/** Adds a line to a running alert; `resolve` also ends it. */
async function addLine(db, me, id, input, resolve) {
  if (!me.warn) return DENIED();
  const message = text(input?.message, 2000);
  if (!message) return invalid('Write the message first.');
  const doc = await db.collection(ALERTS).findOne({ alertId: String(id) });
  if (!doc || doc.status !== 'active') return fail(404, 'alert_not_found', 'That alert is not active.');
  if ((doc.updates || []).length >= MAX_UPDATES) return invalid('This alert has too many updates.');
  const at = new Date(now());
  const entry = { id: newId('upd'), kind: resolve ? 'resolved' : 'update', message, actorName: me.ref.name, createdAt: at };
  const set = {
    updates: [...(doc.updates || []), entry],
    revision: doc.revision + 1,
    updatedAt: at,
    ...(resolve ? { status: 'resolved', resolvedAt: at } : {}),
  };
  const result = await db.collection(ALERTS).updateOne({ alertId: doc.alertId, revision: Number(input.revision) }, { $set: set });
  if (!result.matchedCount) return CONFLICT();
  announce();
  return ok({ alert: alertView({ ...doc, ...set }) });
}

const alertUpdate = (db, phone, me, id, input) => addLine(db, me, id, input, false);
const alertResolve = (db, phone, me, id, input) => addLine(db, me, id, input, true);

module.exports = {
  usable,
  newsContext: usable(newsContext),
  newsList: usable(newsList),
  newsManage: usable(newsManage),
  newsGet: usable(newsGet),
  newsCreate: usable(newsCreate),
  newsUpdate: usable(newsUpdate),
  newsDelete: usable(newsDelete),
  alerts: usable(alerts),
  alertPublish: usable(alertPublish),
  alertUpdate: usable(alertUpdate),
  alertResolve: usable(alertResolve),
  setClock,
  setLiveData,
  setBroadcast,
};
