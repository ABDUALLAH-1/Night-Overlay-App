// ============================================================
// Night Town API - DarkChat (docs/PHONE.md, part 7c)
// Anonymous to players: only usernames are ever sent. The database records
// which character wrote each message.
// ============================================================

const crypto = require('node:crypto');
const logger = require('../logger');
const accounts = require('./appAccounts');
const mediaStore = require('./mediaStore');
const livekitService = require('./livekitService');

const CONVERSATIONS = 'darkchat_conversations';
const MESSAGES = 'darkchat_messages';
const BLOCKS = 'social_follows';
const PAGE = 50;

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const NOT_FOUND = () => fail(404, 'conversation_not_found', 'No such conversation.');
const BLOCKED = () => fail(403, 'blocked', 'You cannot message this account.');

let hint = (deviceHolder) => livekitService.sendHint('night-town-main', `citizen-${deviceHolder}`, 'phone', { type: 'darkchat' });
/** Tests only: stand-in for the push channel. */
const setHint = (fake) => { hint = fake; };

const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
const text = (value, max) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const ms = (date) => (date ? new Date(date).getTime() : null);

/** Tells whoever holds a phone signed in to the account. */
async function notify(db, accountId) {
  const sessions = await db.collection('app_sessions').find({ app: 'darkchat', accountId }).toArray();
  const inventories = await db
    .collection('inventories')
    .find({ 'items.metadata.deviceId': { $in: sessions.map((s) => s.deviceId) } }, { projection: { citizenId: 1 } })
    .toArray();
  for (const row of inventories) {
    Promise.resolve()
      .then(() => hint(row.citizenId))
      .catch((err) => logger.warn('[DarkChat] Push failed', { error: err.message }));
  }
}

const blockedEither = async (db, a, b) =>
  Boolean(
    (await db.collection(BLOCKS).findOne({ followerId: a, targetId: b, kind: 'block' })) ||
      (await db.collection(BLOCKS).findOne({ followerId: b, targetId: a, kind: 'block' }))
  );

const messageView = (account, doc) => ({
  id: doc.messageId,
  isMine: doc.senderId === account.accountId,
  body: doc.body || '',
  mediaId: doc.mediaId || null,
  replyToId: doc.replyToId || null,
  createdAt: ms(doc.createdAt),
});

async function conversations(db, phone, account) {
  const docs = await db.collection(CONVERSATIONS).find({ members: account.accountId }).sort({ lastMessageAt: -1 }).limit(PAGE).toArray();
  const other = (doc) => doc.members.find((id) => id !== account.accountId) || account.accountId;
  const who = await accounts.publicViews(db, docs.map(other));
  const items = await Promise.all(
    docs.map(async (doc) => {
      const [last] = await db.collection(MESSAGES).find({ conversationId: doc.conversationId }).sort({ createdAt: -1 }).limit(1).toArray();
      return { id: doc.conversationId, with: who(other(doc)), lastMessage: last ? messageView(account, last) : null, lastMessageAt: ms(doc.lastMessageAt) };
    })
  );
  return ok({ conversations: items });
}

async function start(db, phone, account, me, input) {
  const target = await accounts.findByName(db, 'darkchat', input?.username);
  if (!target || target.accountId === account.accountId) return fail(404, 'account_not_found', 'No such username.');
  if (await blockedEither(db, account.accountId, target.accountId)) return BLOCKED();
  const members = [account.accountId, target.accountId].sort();
  const pairKey = members.join(':');
  await db.collection(CONVERSATIONS).updateOne(
    { pairKey },
    { $setOnInsert: { conversationId: newId('dcv'), pairKey, members, createdAt: new Date(), lastMessageAt: new Date() } },
    { upsert: true }
  );
  const doc = await db.collection(CONVERSATIONS).findOne({ pairKey });
  return ok({ conversation: { id: doc.conversationId, with: accounts.publicView(target) } });
}

async function mine(db, account, conversationId) {
  const doc = await db.collection(CONVERSATIONS).findOne({ conversationId: String(conversationId) });
  return doc?.members.includes(account.accountId) ? doc : null;
}

async function thread(db, phone, account, me, conversationId, before) {
  const doc = await mine(db, account, conversationId);
  if (!doc) return NOT_FOUND();
  const older = Number(before) > 0 ? { createdAt: { $lt: new Date(Number(before)) } } : {};
  const found = await db.collection(MESSAGES).find({ conversationId: doc.conversationId, ...older }).sort({ createdAt: -1 }).limit(PAGE).toArray();
  const otherId = doc.members.find((id) => id !== account.accountId);
  const who = await accounts.publicViews(db, [otherId]);
  return ok({ with: who(otherId), messages: found.reverse().map((m) => messageView(account, m)), hasMore: found.length === PAGE });
}

async function send(db, phone, account, me, conversationId, input) {
  const doc = await mine(db, account, conversationId);
  if (!doc) return NOT_FOUND();
  const otherId = doc.members.find((id) => id !== account.accountId);
  if (await blockedEither(db, account.accountId, otherId)) return BLOCKED();
  const body = text(input?.body, 1000);
  let mediaId = null;
  if (input?.mediaId) {
    mediaId = String(input.mediaId);
    if (!(await mediaStore.sendable(db, phone, mediaId))) return fail(400, 'invalid_media', 'Pick a file from this phone.');
    await mediaStore.publish(db, mediaId);
  }
  if (!body && !mediaId) return fail(400, 'invalid_request', 'Write a message.');
  const at = new Date();
  const message = {
    messageId: newId('dmg'), conversationId: doc.conversationId, senderId: account.accountId, actorCitizenId: me.ref.citizenId,
    body, ...(mediaId ? { mediaId } : {}), ...(input?.replyToId ? { replyToId: String(input.replyToId).slice(0, 40) } : {}), createdAt: at,
  };
  await db.collection(MESSAGES).insertOne({ ...message });
  await db.collection(CONVERSATIONS).updateOne({ conversationId: doc.conversationId }, { $set: { lastMessageAt: at } });
  await notify(db, otherId);
  return ok({ message: messageView(account, message) });
}

/** PUT .../block { username, blocked } */
async function block(db, phone, account, me, input) {
  const target = await accounts.findByName(db, 'darkchat', input?.username);
  if (!target || target.accountId === account.accountId) return fail(404, 'account_not_found', 'No such username.');
  const key = { followerId: account.accountId, targetId: target.accountId };
  if (input.blocked === false) await db.collection(BLOCKS).deleteOne({ ...key, kind: 'block' });
  else await db.collection(BLOCKS).updateOne(key, { $set: { kind: 'block', status: 'accepted' }, $setOnInsert: { ...key, createdAt: new Date() } }, { upsert: true });
  return ok({});
}

module.exports = {
  conversations: accounts.asAccount('darkchat', conversations),
  start: accounts.asAccount('darkchat', start),
  thread: accounts.asAccount('darkchat', thread),
  send: accounts.asAccount('darkchat', send),
  block: accounts.asAccount('darkchat', block),
  setHint,
};
