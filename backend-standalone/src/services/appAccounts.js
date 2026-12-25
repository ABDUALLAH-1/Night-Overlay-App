// ============================================================
// Night Town API - Phone app accounts (docs/PHONE.md, part 7c)
// Mail, Picstagram, Feather and DarkChat each have their own username and
// password, one account per character in each app. The app stays signed in on
// the phone, so whoever holds it sees the account. Players only ever see the
// username and profile, never the character behind it.
// ============================================================

const crypto = require('node:crypto');
const { usable } = require('./cityApps');
const mediaStore = require('./mediaStore');
const { hashSecret, verifySecret } = require('./pinHash');

const ACCOUNTS = 'app_accounts';
const SESSIONS = 'app_sessions';
const APPS = ['mail', 'picstagram', 'feather', 'darkchat'];
const USERNAME = /^[a-z0-9_.]{3,24}$/;
const MAX_TRIES = 5;
const LOCK_MS = 15 * 60000;

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const invalid = (message) => fail(400, 'invalid_request', message);
const SIGNED_OUT = () => fail(401, 'app_login_required', 'Sign in to the app first.');
const BAD_LOGIN = () => fail(403, 'wrong_credentials', 'Wrong username or password.');

let now = () => Date.now();
/** Tests only: stand-in for the clock. */
const setClock = (fake) => { now = fake || (() => Date.now()); };

const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
const line = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const usernameOf = (value) => (typeof value === 'string' ? value.trim().toLowerCase().replace(/^@/, '') : '');
const goodPassword = (value) => typeof value === 'string' && value.length >= 6 && value.length <= 64;

/** What other players see of an account. */
const publicView = (doc) =>
  doc
    ? { id: doc.accountId, username: doc.username, displayName: doc.displayName || doc.username, bio: doc.bio || '', avatarMediaId: doc.avatarMediaId || null, private: doc.private === true }
    : { id: null, username: '', displayName: '', bio: '', avatarMediaId: null, private: false };

async function publicViews(db, accountIds) {
  const docs = await db.collection(ACCOUNTS).find({ accountId: { $in: [...new Set(accountIds)] } }).toArray();
  const found = new Map(docs.map((d) => [d.accountId, publicView(d)]));
  return (id) => found.get(id) || publicView(null);
}

const findById = (db, app, accountId) => db.collection(ACCOUNTS).findOne({ app, accountId: String(accountId) });
const findByName = (db, app, username) => db.collection(ACCOUNTS).findOne({ app, username: usernameOf(username) });

/** The account this phone is signed in to in `app`, or null. */
async function signedIn(db, phone, app) {
  const session = await db.collection(SESSIONS).findOne({ deviceId: phone.deviceId, app });
  return session ? findById(db, app, session.accountId) : null;
}

/** Wraps an app action so it runs as the signed-in account: action(db, phone, account, me, ...). */
const asAccount = (app, action) =>
  usable(async (db, phone, me, ...args) => {
    const account = await signedIn(db, phone, app);
    return account ? action(db, phone, account, me, ...args) : SIGNED_OUT();
  });

const signIn = (db, phone, app, accountId) =>
  db.collection(SESSIONS).updateOne(
    { deviceId: phone.deviceId, app },
    { $set: { accountId }, $setOnInsert: { deviceId: phone.deviceId, app, createdAt: new Date(now()) } },
    { upsert: true }
  );

async function session(db, phone, me, app) {
  if (!APPS.includes(app)) return invalid('Unknown app.');
  const [account, mine] = await Promise.all([signedIn(db, phone, app), db.collection(ACCOUNTS).findOne({ app, citizenId: me.ref.citizenId })]);
  return ok({
    account: account ? { ...publicView(account), isMine: account.citizenId === me.ref.citizenId } : null,
    // Lets the holder reset the password of the account they made.
    ownUsername: mine?.username || null,
  });
}

async function register(db, phone, me, app, input) {
  if (!APPS.includes(app)) return invalid('Unknown app.');
  const username = usernameOf(input?.username);
  if (!USERNAME.test(username)) return invalid('A username is 3 to 24 letters, digits, dots or underscores.');
  if (!goodPassword(input.password)) return invalid('A password is 6 to 64 characters.');
  const existing = await db.collection(ACCOUNTS).findOne({ app, citizenId: me.ref.citizenId });
  if (existing?.username) return fail(409, 'account_exists', `You already have an account here: ${existing.username}.`);
  if (await findByName(db, app, username)) return fail(409, 'username_taken', 'This username is taken.');
  const at = new Date(now());
  const doc = {
    accountId: newId('acc'), app, citizenId: me.ref.citizenId, robloxId: me.ref.robloxId, username,
    passwordHash: await hashSecret(input.password), displayName: line(input.displayName, 40) || username,
    createdAt: at, updatedAt: at,
  };
  try {
    await db.collection(ACCOUNTS).insertOne({ ...doc });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    return fail(409, 'username_taken', 'This username is taken.');
  }
  await signIn(db, phone, app, doc.accountId);
  return ok({ account: publicView(doc) });
}

/** Five wrong passwords lock the account for 15 minutes. */
async function login(db, phone, me, app, input) {
  if (!APPS.includes(app)) return invalid('Unknown app.');
  const doc = await findByName(db, app, input?.username);
  if (!doc?.passwordHash) return BAD_LOGIN();
  const locked = () => fail(429, 'account_locked', 'Too many wrong passwords. Try again later.');
  if (doc.lockedUntil) {
    if (new Date(doc.lockedUntil).getTime() > now()) return locked();
    await db
      .collection(ACCOUNTS)
      .updateOne({ accountId: doc.accountId, lockedUntil: doc.lockedUntil }, { $set: { failedAttempts: 0 }, $unset: { lockedUntil: '' } });
  }
  // The try is counted before the password is checked, so a burst of guesses
  // cannot all slip in ahead of the lock.
  const counted = await db
    .collection(ACCOUNTS)
    .findOneAndUpdate({ accountId: doc.accountId }, { $inc: { failedAttempts: 1 } }, { returnDocument: 'after' });
  if (counted.failedAttempts > MAX_TRIES) return locked();
  if (!(await verifySecret(input.password, doc.passwordHash))) {
    if (counted.failedAttempts >= MAX_TRIES) {
      await db.collection(ACCOUNTS).updateOne({ accountId: doc.accountId }, { $set: { lockedUntil: new Date(now() + LOCK_MS) } });
    }
    return BAD_LOGIN();
  }
  await db.collection(ACCOUNTS).updateOne({ accountId: doc.accountId }, { $set: { failedAttempts: 0 }, $unset: { lockedUntil: '' } });
  await signIn(db, phone, app, doc.accountId);
  return ok({ account: publicView(doc) });
}

async function logout(db, phone, me, app) {
  await db.collection(SESSIONS).deleteOne({ deviceId: phone.deviceId, app: String(app) });
  return ok({});
}

/**
 * The character who made the account sets a new password from any phone they
 * hold. Every other phone is signed out.
 */
async function resetPassword(db, phone, me, app, input) {
  if (!goodPassword(input?.password)) return invalid('A password is 6 to 64 characters.');
  const doc = await db.collection(ACCOUNTS).findOne({ app: String(app), citizenId: me.ref.citizenId });
  if (!doc?.username) return fail(404, 'account_not_found', 'You have no account in this app.');
  await db
    .collection(ACCOUNTS)
    .updateOne({ accountId: doc.accountId }, { $set: { passwordHash: await hashSecret(input.password), failedAttempts: 0, updatedAt: new Date(now()) }, $unset: { lockedUntil: '' } });
  await db.collection(SESSIONS).deleteMany({ app: doc.app, accountId: doc.accountId, deviceId: { $ne: phone.deviceId } });
  await signIn(db, phone, doc.app, doc.accountId);
  return ok({ account: publicView(doc) });
}

/** PUT profile of the signed-in account: only what is sent changes. */
async function updateProfile(db, phone, me, app, input) {
  const account = await signedIn(db, phone, String(app));
  if (!account) return SIGNED_OUT();
  const set = { updatedAt: new Date(now()) };
  if (typeof input?.displayName === 'string') set.displayName = line(input.displayName, 40) || account.username;
  if (typeof input?.bio === 'string') set.bio = line(input.bio, 160);
  if (typeof input?.private === 'boolean') set.private = input.private;
  if (input?.avatarMediaId) {
    const mediaId = String(input.avatarMediaId);
    if (mediaId !== account.avatarMediaId) {
      if ((await mediaStore.sendable(db, phone, mediaId))?.kind !== 'photo') return fail(400, 'invalid_image', 'Pick a photo from this phone.');
      await mediaStore.publish(db, mediaId);
    }
    set.avatarMediaId = mediaId;
  }
  await db.collection(ACCOUNTS).updateOne({ accountId: account.accountId }, { $set: set });
  return ok({ account: publicView({ ...account, ...set }) });
}

module.exports = {
  session: usable(session),
  register: usable(register),
  login: usable(login),
  logout: usable(logout),
  resetPassword: usable(resetPassword),
  updateProfile: usable(updateProfile),
  asAccount,
  signedIn,
  publicView,
  publicViews,
  findById,
  findByName,
  setClock,
};
