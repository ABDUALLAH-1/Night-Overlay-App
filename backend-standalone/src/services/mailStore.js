// ============================================================
// Night Town API - Mail (docs/PHONE.md, part 7c)
// Messages between app usernames. Each account has its own copy (an entry) in
// a folder, so deleting mine leaves yours.
// ============================================================

const crypto = require('node:crypto');
const accounts = require('./appAccounts');

const MESSAGES = 'mail_messages';
const ENTRIES = 'mail_entries';
const FOLDERS = ['inbox', 'sent', 'drafts', 'trash'];
const MAX_RECIPIENTS = 10;
const MAX_MAILBOXES = 20;
const PAGE = 30;

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const invalid = (message) => fail(400, 'invalid_request', message);
const NOT_FOUND = () => fail(404, 'mail_not_found', 'No such message.');

const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
const line = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const text = (value, max) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const ms = (date) => (date ? new Date(date).getTime() : null);

async function view(db, account, entries) {
  const docs = await db.collection(MESSAGES).find({ messageId: { $in: entries.map((e) => e.messageId) } }).toArray();
  const byId = new Map(docs.map((d) => [d.messageId, d]));
  const who = await accounts.publicViews(db, docs.flatMap((d) => [d.fromId, ...(d.recipients || [])]));
  return entries
    .filter((e) => byId.has(e.messageId))
    .map((entry) => {
      const doc = byId.get(entry.messageId);
      return {
        id: doc.messageId,
        folder: entry.folder,
        read: entry.read === true,
        from: who(doc.fromId),
        to: doc.draft ? doc.to || [] : (doc.recipients || []).map((id) => who(id).username),
        subject: doc.subject || '',
        body: doc.body || '',
        isDraft: doc.draft === true,
        createdAt: ms(doc.createdAt),
      };
    });
}

const myEntry = (db, account, messageId) => db.collection(ENTRIES).findOne({ accountId: account.accountId, messageId: String(messageId) });

async function counts(db, account) {
  const rows = await db.collection(ENTRIES).find({ accountId: account.accountId, read: false }).limit(500).toArray();
  return rows.reduce((all, e) => ({ ...all, [e.folder]: (all[e.folder] || 0) + 1 }), {});
}

async function list(db, phone, account, me, { folder = 'inbox', offset } = {}) {
  const skip = Math.min(Math.max(Math.trunc(Number(offset)) || 0, 0), 1000);
  const entries = await db
    .collection(ENTRIES)
    .find({ accountId: account.accountId, folder: String(folder) })
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(PAGE + 1)
    .toArray();
  return ok({
    messages: await view(db, account, entries.slice(0, PAGE)),
    hasMore: entries.length > PAGE,
    unread: await counts(db, account),
    mailboxes: account.mailboxes || [],
  });
}

/** Opening a message marks it read. */
async function get(db, phone, account, me, id) {
  const entry = await myEntry(db, account, id);
  if (!entry) return NOT_FOUND();
  if (!entry.read) await db.collection(ENTRIES).updateOne({ accountId: account.accountId, messageId: entry.messageId }, { $set: { read: true } });
  return ok({ message: (await view(db, account, [{ ...entry, read: true }]))[0] });
}

const namesOf = (input) =>
  [...new Set((Array.isArray(input?.to) ? input.to : []).map((name) => String(name).trim().toLowerCase().replace(/^@/, '').slice(0, 40)).filter(Boolean))].slice(0, MAX_RECIPIENTS);

/** The draft being written, if the id is one of this account's drafts. */
async function draftOf(db, account, id) {
  if (!id) return null;
  const doc = await db.collection(MESSAGES).findOne({ messageId: String(id), fromId: account.accountId, draft: true });
  return doc && (await myEntry(db, account, doc.messageId)) ? doc : null;
}

/** POST .../drafts { id?, to, subject, body } */
async function saveDraft(db, phone, account, me, input) {
  const existing = await draftOf(db, account, input?.id);
  const fields = { to: namesOf(input), subject: line(input?.subject, 120), body: text(input?.body, 5000) };
  if (existing) {
    await db.collection(MESSAGES).updateOne({ messageId: existing.messageId }, { $set: fields });
    return ok({ id: existing.messageId });
  }
  const at = new Date();
  const messageId = newId('mal');
  await db.collection(MESSAGES).insertOne({ messageId, fromId: account.accountId, actorCitizenId: me.ref.citizenId, recipients: [], ...fields, draft: true, createdAt: at });
  await db.collection(ENTRIES).insertOne({ accountId: account.accountId, messageId, folder: 'drafts', read: true, createdAt: at });
  return ok({ id: messageId });
}

/** POST .../send { id?, to: [username], subject, body } */
async function send(db, phone, account, me, input) {
  const names = namesOf(input);
  if (!names.length) return invalid('Say who it is for.');
  const found = await Promise.all(names.map((name) => accounts.findByName(db, 'mail', name)));
  const missing = names.filter((name, i) => !found[i]);
  if (missing.length) return fail(404, 'account_not_found', `No such address: ${missing.join(', ')}`);
  const subject = line(input.subject, 120);
  const body = text(input.body, 5000);
  if (!subject && !body) return invalid('Write something.');
  const draft = await draftOf(db, account, input.id);
  const at = new Date();
  const messageId = draft?.messageId || newId('mal');
  const recipients = found.map((f) => f.accountId);
  const doc = { messageId, fromId: account.accountId, actorCitizenId: me.ref.citizenId, recipients, to: names, subject, body, draft: false, createdAt: at };
  if (draft) {
    await db.collection(MESSAGES).updateOne({ messageId }, { $set: doc });
    await db.collection(ENTRIES).deleteOne({ accountId: account.accountId, messageId });
  } else {
    await db.collection(MESSAGES).insertOne(doc);
  }
  // Writing to yourself leaves one copy, in the inbox.
  if (!recipients.includes(account.accountId)) {
    await db.collection(ENTRIES).insertOne({ accountId: account.accountId, messageId, folder: 'sent', read: true, createdAt: at });
  }
  for (const accountId of recipients) {
    await db.collection(ENTRIES).insertOne({ accountId, messageId, folder: 'inbox', read: false, createdAt: at });
  }
  return ok({ id: messageId });
}

const idsOf = (input) => (Array.isArray(input?.ids) ? input.ids.map(String).slice(0, 100) : []);

/**
 * POST .../move { ids, folder } where folder is inbox, sent, drafts, trash or a
 * mailbox id; { ids, read } marks them instead.
 */
async function move(db, phone, account, me, input) {
  const set = {};
  if (typeof input?.read === 'boolean') set.read = input.read;
  if (input?.folder !== undefined) {
    const folder = String(input.folder);
    if (!FOLDERS.includes(folder) && !(account.mailboxes || []).some((m) => m.id === folder)) return invalid('No such folder.');
    set.folder = folder;
  }
  if (!Object.keys(set).length || !idsOf(input).length) return invalid('Nothing to change.');
  await db.collection(ENTRIES).updateMany({ accountId: account.accountId, messageId: { $in: idsOf(input) } }, { $set: set });
  return ok({});
}

/** POST .../delete { ids } or { emptyTrash: true }: gone for this account only. */
async function remove(db, phone, account, me, input) {
  const filter = { accountId: account.accountId, ...(input?.emptyTrash ? { folder: 'trash' } : { messageId: { $in: idsOf(input) } }) };
  await db.collection(ENTRIES).deleteMany(filter);
  return ok({});
}

async function saveMailbox(db, phone, account, me, input) {
  const name = line(input?.name, 20);
  const mailboxes = account.mailboxes || [];
  if (!name) return invalid('Give the folder a name.');
  if (mailboxes.length >= MAX_MAILBOXES) return fail(409, 'mailbox_limit', 'Too many folders.');
  const mailbox = { id: newId('box'), name };
  await db.collection('app_accounts').updateOne({ accountId: account.accountId }, { $set: { mailboxes: [...mailboxes, mailbox] } });
  return ok({ mailbox });
}

/** Its messages go to the trash. */
async function deleteMailbox(db, phone, account, me, id) {
  await db.collection(ENTRIES).updateMany({ accountId: account.accountId, folder: String(id) }, { $set: { folder: 'trash' } });
  await db
    .collection('app_accounts')
    .updateOne({ accountId: account.accountId }, { $set: { mailboxes: (account.mailboxes || []).filter((m) => m.id !== String(id)) } });
  return ok({});
}

const run = (action) => accounts.asAccount('mail', action);

module.exports = {
  list: run(list),
  get: run(get),
  saveDraft: run(saveDraft),
  send: run(send),
  move: run(move),
  remove: run(remove),
  saveMailbox: run(saveMailbox),
  deleteMailbox: run(deleteMailbox),
};
