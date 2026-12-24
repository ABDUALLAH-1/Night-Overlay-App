// ============================================================
// Night Town API - Picstagram and Feather (docs/PHONE.md, part 7c)
// One set of rules for both apps. Players see accounts, never characters.
// A private account is read by its accepted followers; a block hides both
// accounts from each other. Stories are hidden after 24 hours.
// ============================================================

const crypto = require('node:crypto');
const accounts = require('./appAccounts');
const mediaStore = require('./mediaStore');

const POSTS = 'social_posts';
const REACTIONS = 'social_reactions';
const FOLLOWS = 'social_follows';
const ACTIVITIES = 'app_activities';
const PAGE = 20;
const STORY_MS = 24 * 60 * 60 * 1000;
const APPS = {
  picstagram: { text: 2200, media: 10, needsMedia: true, stories: true },
  feather: { text: 500, media: 4, needsMedia: false, stories: false },
};

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const invalid = (message) => fail(400, 'invalid_request', message);
const NO_POST = () => fail(404, 'post_not_found', 'This post is gone.');
const NO_ACCOUNT = () => fail(404, 'account_not_found', 'No such account.');
const DENIED = () => fail(403, 'not_authorized', 'This is not yours.');

let now = () => Date.now();
/** Tests only: stand-in for the clock. */
const setClock = (fake) => { now = fake || (() => Date.now()); };

const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
const line = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const text = (value, max) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ms = (date) => (date ? new Date(date).getTime() : null);
const skipOf = (offset) => Math.min(Math.max(Math.trunc(Number(offset)) || 0, 0), 1000);

// ------------------------------------------------------------ Who sees whom

/** The viewer's follows and blocks, read once per request. */
async function circle(db, account) {
  const [out, against] = await Promise.all([
    db.collection(FOLLOWS).find({ followerId: account.accountId }).toArray(),
    db.collection(FOLLOWS).find({ targetId: account.accountId, kind: 'block' }).toArray(),
  ]);
  return {
    following: new Set(out.filter((f) => f.kind === 'follow' && f.status === 'accepted').map((f) => f.targetId)),
    requested: new Set(out.filter((f) => f.kind === 'follow' && f.status === 'pending').map((f) => f.targetId)),
    blocked: new Set([...out.filter((f) => f.kind === 'block').map((f) => f.targetId), ...against.map((f) => f.followerId)]),
  };
}

const maySee = (account, mine, author) =>
  Boolean(author) &&
  (author.accountId === account.accountId ||
    (!mine.blocked.has(author.accountId) && (!author.private || mine.following.has(author.accountId))));

/** The documents whose author the viewer may see, with views attached. */
async function visible(db, account, docs) {
  const mine = await circle(db, account);
  const authors = await db.collection('app_accounts').find({ accountId: { $in: [...new Set(docs.map((d) => d.authorId))] } }).toArray();
  const byId = new Map(authors.map((a) => [a.accountId, a]));
  const shown = docs.filter((d) => maySee(account, mine, byId.get(d.authorId)));
  const reactions = await db
    .collection(REACTIONS)
    .find({ accountId: account.accountId, targetId: { $in: shown.map((d) => d.postId) } })
    .toArray();
  const has = (postId, kind) => reactions.some((r) => r.targetId === postId && r.kind === kind);
  return shown.map((doc) => ({
    id: doc.postId,
    kind: doc.kind,
    author: accounts.publicView(byId.get(doc.authorId)),
    text: doc.text || '',
    location: doc.location || '',
    media: (doc.mediaIds || []).map((mediaId) => ({ mediaId })),
    parentId: doc.parentId || null,
    replyToId: doc.replyToId || null,
    commentsEnabled: doc.commentsEnabled !== false,
    status: doc.status,
    likeCount: doc.likeCount || 0,
    replyCount: doc.replyCount || 0,
    isLiked: has(doc.postId, 'like'),
    isSaved: has(doc.postId, 'save'),
    isViewed: has(doc.postId, 'view'),
    isOwner: doc.authorId === account.accountId,
    createdAt: ms(doc.createdAt),
  }));
}

/** One published post the viewer may see (or their own archived one), else null. */
async function seen(db, account, app, postId) {
  const doc = await db.collection(POSTS).findOne({ app, postId: String(postId) });
  if (!doc || doc.status === 'removed') return null;
  if (doc.status !== 'published' && doc.authorId !== account.accountId) return null;
  if (doc.kind === 'story' && ms(doc.createdAt) <= now() - STORY_MS) return null;
  const [view] = await visible(db, account, [doc]);
  return view ? { doc, view } : null;
}

async function activity(db, app, accountId, actorId, type, targetId) {
  if (accountId === actorId) return;
  await db.collection(ACTIVITIES).insertOne({
    activityId: newId('act'), app, accountId, actorId, type, ...(targetId ? { targetId } : {}), read: false, createdAt: new Date(now()),
  });
}

async function page(db, account, filter, offset, sort = { createdAt: -1 }) {
  const docs = await db.collection(POSTS).find(filter).sort(sort).skip(skipOf(offset)).limit(PAGE + 1).toArray();
  return { items: await visible(db, account, docs.slice(0, PAGE)), hasMore: docs.length > PAGE };
}

const published = (app) => ({ app, kind: 'post', status: 'published' });

// ------------------------------------------------------------ Reading

/** Posts of the accounts you follow, and your own. */
async function feed(db, phone, account, me, app, query = {}) {
  const mine = await circle(db, account);
  return ok(await page(db, account, { ...published(app), authorId: { $in: [account.accountId, ...mine.following] } }, query.offset));
}

async function explore(db, phone, account, me, app, query = {}) {
  const words = line(query.search, 60);
  const filter = { ...published(app), ...(words ? { text: { $regex: escapeRegex(words), $options: 'i' } } : {}) };
  const posts = await page(db, account, filter, query.offset);
  const mine = await circle(db, account);
  const people = words
    ? await db.collection('app_accounts').find({ app, username: { $regex: escapeRegex(words.toLowerCase().replace(/^@/, '')) } }).limit(PAGE).toArray()
    : [];
  return ok({ ...posts, accounts: people.filter((p) => !mine.blocked.has(p.accountId)).map(accounts.publicView) });
}

async function saved(db, phone, account, me, app) {
  const marks = await db.collection(REACTIONS).find({ accountId: account.accountId, kind: 'save' }).sort({ createdAt: -1 }).limit(100).toArray();
  return ok(await page(db, account, { app, status: 'published', postId: { $in: marks.map((m) => m.targetId) } }, 0));
}

async function profile(db, phone, account, me, app, username, query = {}) {
  const target = username ? await accounts.findByName(db, app, username) : account;
  if (!target) return NO_ACCOUNT();
  const mine = await circle(db, account);
  if (mine.blocked.has(target.accountId) && !(await db.collection(FOLLOWS).findOne({ followerId: account.accountId, targetId: target.accountId, kind: 'block' }))) {
    return NO_ACCOUNT();
  }
  const own = target.accountId === account.accountId;
  const [followers, following, postCount] = await Promise.all([
    db.collection(FOLLOWS).countDocuments({ targetId: target.accountId, kind: 'follow', status: 'accepted' }),
    db.collection(FOLLOWS).countDocuments({ followerId: target.accountId, kind: 'follow', status: 'accepted' }),
    db.collection(POSTS).countDocuments({ ...published(app), authorId: target.accountId }),
  ]);
  const status = own && query.status === 'archived' ? 'archived' : 'published';
  return ok({
    account: accounts.publicView(target),
    followers,
    following,
    postCount,
    isMe: own,
    isFollowing: mine.following.has(target.accountId),
    isRequested: mine.requested.has(target.accountId),
    isBlocked: mine.blocked.has(target.accountId),
    ...(await page(db, account, { app, kind: 'post', status, authorId: target.accountId }, query.offset)),
  });
}

/** A post with its comments (Feather: its replies), oldest first. */
async function thread(db, phone, account, me, app, postId) {
  const found = await seen(db, account, app, postId);
  if (!found) return NO_POST();
  const replies = await db.collection(POSTS).find({ app, parentId: found.doc.postId, status: 'published' }).sort({ createdAt: 1 }).limit(200).toArray();
  return ok({ post: found.view, comments: await visible(db, account, replies) });
}

async function stories(db, phone, account, me, app) {
  const mine = await circle(db, account);
  const docs = await db
    .collection(POSTS)
    .find({ app, kind: 'story', status: 'published', authorId: { $in: [account.accountId, ...mine.following] }, createdAt: { $gt: new Date(now() - STORY_MS) } })
    .sort({ createdAt: 1 })
    .limit(200)
    .toArray();
  return ok({ stories: await visible(db, account, docs) });
}

async function viewers(db, phone, account, me, app, postId) {
  const doc = await db.collection(POSTS).findOne({ app, postId: String(postId) });
  if (!doc) return NO_POST();
  if (doc.authorId !== account.accountId) return DENIED();
  const views = await db.collection(REACTIONS).find({ targetId: doc.postId, kind: 'view' }).limit(200).toArray();
  const who = await accounts.publicViews(db, views.map((v) => v.accountId));
  return ok({ viewers: views.map((v) => who(v.accountId)) });
}

// ------------------------------------------------------------ Writing

/** POST a post, a story or a comment: { kind, text, location, mediaIds, parentId, replyToId, commentsEnabled } */
async function publish(db, phone, account, me, app, input) {
  const rules = APPS[app];
  const kind = ['story', 'comment'].includes(input?.kind) ? input.kind : 'post';
  if (kind === 'story' && !rules.stories) return invalid('This app has no stories.');
  const body = text(input?.text, kind === 'comment' && app === 'picstagram' ? 500 : rules.text);
  const ids = Array.isArray(input?.mediaIds) ? [...new Set(input.mediaIds.map(String))] : [];
  if (ids.length > (kind === 'story' ? 1 : rules.media)) return invalid('Too many pictures.');
  if ((kind === 'story' || (kind === 'post' && rules.needsMedia)) && !ids.length) return invalid('Pick a picture.');
  if (!body && !ids.length) return invalid('Write something.');
  let parent = null;
  if (kind === 'comment') {
    parent = await seen(db, account, app, input.parentId);
    if (!parent || parent.doc.status !== 'published') return NO_POST();
    if (parent.doc.commentsEnabled === false) return fail(403, 'comments_off', 'Comments are off.');
  }
  for (const mediaId of ids) {
    if ((await mediaStore.sendable(db, phone, mediaId))?.kind !== 'photo') return fail(400, 'invalid_image', 'Pick a photo from this phone.');
  }
  for (const mediaId of ids) await mediaStore.publish(db, mediaId);
  const doc = {
    postId: newId('soc'), app, kind, authorId: account.accountId, actorCitizenId: me.ref.citizenId, text: body,
    location: line(input?.location, 80), mediaIds: ids, commentsEnabled: input?.commentsEnabled !== false,
    ...(parent ? { parentId: parent.doc.postId } : {}),
    ...(parent && input.replyToId ? { replyToId: String(input.replyToId).slice(0, 40) } : {}),
    status: 'published', likeCount: 0, replyCount: 0, createdAt: new Date(now()),
  };
  await db.collection(POSTS).insertOne({ ...doc });
  if (parent) {
    await db.collection(POSTS).updateOne({ postId: parent.doc.postId }, { $inc: { replyCount: 1 } });
    await activity(db, app, parent.doc.authorId, account.accountId, 'comment', parent.doc.postId);
  }
  return ok({ post: (await visible(db, account, [doc]))[0] });
}

/** PUT .../posts/:id/react { kind: like|save|view, active } */
async function react(db, phone, account, me, app, postId, input) {
  const kind = input?.kind;
  if (!['like', 'save', 'view'].includes(kind)) return invalid('Unknown reaction.');
  const found = await seen(db, account, app, postId);
  if (!found) return NO_POST();
  const key = { targetId: found.doc.postId, accountId: account.accountId, kind };
  const existing = await db.collection(REACTIONS).findOne(key);
  const active = input.active !== false;
  if (active === Boolean(existing)) return ok({});
  if (active) {
    await db.collection(REACTIONS).insertOne({ ...key, createdAt: new Date(now()) });
  } else {
    await db.collection(REACTIONS).deleteOne(key);
  }
  if (kind === 'like') {
    await db.collection(POSTS).updateOne({ postId: found.doc.postId }, { $inc: { likeCount: active ? 1 : -1 } });
    if (active) await activity(db, app, found.doc.authorId, account.accountId, 'like', found.doc.postId);
  }
  return ok({});
}

/** The author archives or restores a post. */
async function setStatus(db, phone, account, me, app, postId, input) {
  const doc = await db.collection(POSTS).findOne({ app, postId: String(postId) });
  if (!doc || doc.status === 'removed') return NO_POST();
  if (doc.authorId !== account.accountId) return DENIED();
  if (!['published', 'archived'].includes(input?.status)) return invalid('Unknown status.');
  await db.collection(POSTS).updateOne({ postId: doc.postId }, { $set: { status: input.status } });
  return ok({});
}

/** Removes your own post or comment; a post's author may also remove a comment on it. */
async function remove(db, phone, account, me, app, postId) {
  const doc = await db.collection(POSTS).findOne({ app, postId: String(postId) });
  if (!doc || doc.status === 'removed') return NO_POST();
  const parent = doc.parentId ? await db.collection(POSTS).findOne({ postId: doc.parentId }) : null;
  if (doc.authorId !== account.accountId && parent?.authorId !== account.accountId) return DENIED();
  await db.collection(POSTS).updateOne({ postId: doc.postId }, { $set: { status: 'removed' } });
  if (parent) await db.collection(POSTS).updateOne({ postId: parent.postId }, { $inc: { replyCount: -1 } });
  return ok({});
}

// ------------------------------------------------------------ People

/** PUT .../follow { username, active }. A private account gets a request. */
async function follow(db, phone, account, me, app, input) {
  const target = await accounts.findByName(db, app, input?.username);
  const mine = await circle(db, account);
  if (!target || target.accountId === account.accountId || mine.blocked.has(target.accountId)) return NO_ACCOUNT();
  const key = { followerId: account.accountId, targetId: target.accountId };
  if (input.active === false) {
    await db.collection(FOLLOWS).deleteOne({ ...key, kind: 'follow' });
    return ok({ status: 'none' });
  }
  const existing = await db.collection(FOLLOWS).findOne({ ...key, kind: 'follow' });
  if (existing) return ok({ status: existing.status });
  const status = target.private ? 'pending' : 'accepted';
  await db.collection(FOLLOWS).insertOne({ ...key, kind: 'follow', status, createdAt: new Date(now()) });
  await activity(db, app, target.accountId, account.accountId, status === 'pending' ? 'follow_request' : 'follow');
  return ok({ status });
}

async function respondFollow(db, phone, account, me, app, input) {
  const from = await accounts.findByName(db, app, input?.username);
  const key = from ? { followerId: from.accountId, targetId: account.accountId, kind: 'follow', status: 'pending' } : null;
  if (!key || !(await db.collection(FOLLOWS).findOne(key))) return NO_ACCOUNT();
  if (input.accepted === true) await db.collection(FOLLOWS).updateOne(key, { $set: { status: 'accepted' } });
  else await db.collection(FOLLOWS).deleteOne(key);
  return ok({});
}

/** Removes someone from your followers. */
async function removeFollower(db, phone, account, me, app, username) {
  const from = await accounts.findByName(db, app, username);
  if (!from) return NO_ACCOUNT();
  await db.collection(FOLLOWS).deleteOne({ followerId: from.accountId, targetId: account.accountId, kind: 'follow' });
  return ok({});
}

/** PUT .../block { username, blocked }. Blocking ends follows both ways. */
async function block(db, phone, account, me, app, input) {
  const target = await accounts.findByName(db, app, input?.username);
  if (!target || target.accountId === account.accountId) return NO_ACCOUNT();
  const key = { followerId: account.accountId, targetId: target.accountId };
  if (input.blocked === false) {
    await db.collection(FOLLOWS).deleteOne({ ...key, kind: 'block' });
    return ok({});
  }
  await db.collection(FOLLOWS).deleteOne(key);
  await db.collection(FOLLOWS).deleteOne({ followerId: target.accountId, targetId: account.accountId, kind: 'follow' });
  await db.collection(FOLLOWS).insertOne({ ...key, kind: 'block', status: 'accepted', createdAt: new Date(now()) });
  return ok({});
}

/** ?list=followers|following|requests of an account (requests: your own only). */
async function connections(db, phone, account, me, app, query = {}) {
  const target = query.username ? await accounts.findByName(db, app, query.username) : account;
  const mine = await circle(db, account);
  if (!target || (query.list !== 'requests' && !maySee(account, mine, target))) return NO_ACCOUNT();
  const filter =
    query.list === 'requests'
      ? { targetId: account.accountId, kind: 'follow', status: 'pending' }
      : query.list === 'following'
        ? { followerId: target.accountId, kind: 'follow', status: 'accepted' }
        : { targetId: target.accountId, kind: 'follow', status: 'accepted' };
  const rows = await db.collection(FOLLOWS).find(filter).limit(200).toArray();
  const ids = rows.map((r) => (query.list === 'following' ? r.targetId : r.followerId));
  const who = await accounts.publicViews(db, ids);
  return ok({ accounts: ids.filter((id) => !mine.blocked.has(id)).map(who) });
}

async function activities(db, phone, account, me, app) {
  const rows = await db.collection(ACTIVITIES).find({ app, accountId: account.accountId }).sort({ createdAt: -1 }).limit(50).toArray();
  const mine = await circle(db, account);
  const who = await accounts.publicViews(db, rows.map((r) => r.actorId));
  return ok({
    activities: rows
      .filter((r) => !mine.blocked.has(r.actorId))
      .map((r) => ({ id: r.activityId, type: r.type, actor: who(r.actorId), targetId: r.targetId || null, read: r.read === true, createdAt: ms(r.createdAt) })),
  });
}

async function markActivities(db, phone, account, me, app) {
  await db.collection(ACTIVITIES).updateMany({ app, accountId: account.accountId, read: false }, { $set: { read: true } });
  return ok({});
}

const actions = {
  feed, explore, saved, profile, thread, stories, viewers, publish, react, setStatus, remove,
  follow, respondFollow, removeFollower, block, connections, activities, markActivities,
};

/** social[app].action(db, phone, who, ...args), run as that app's signed-in account. */
const forApp = (app) =>
  Object.fromEntries(
    Object.entries(actions).map(([name, action]) => [
      name,
      accounts.asAccount(app, (db, phone, account, me, ...args) => action(db, phone, account, me, app, ...args)),
    ])
  );

module.exports = { picstagram: forApp('picstagram'), feather: forApp('feather'), setClock };
