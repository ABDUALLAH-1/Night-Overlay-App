// ============================================================
// M2: remove the Electron-era login records from `devices`
// Approved by the owner on 16 December 2026.
//
// Before login tokens moved to auth_devices, the Electron build stored them
// in `devices`, the same collection as in-game phones. The current backend
// never reads them. A login record has every LOGIN field and no PHONE field;
// a document with fields of both kinds stops the migration, and documents of
// neither kind are reported and left alone.
// ============================================================

const ID = 'm2-remove-electron-logins';
const COLLECTIONS = ['devices'];

const LOGIN_FIELDS = ['hwid', 'tokenHash', 'user'];
const PHONE_FIELDS = [
  'deviceId',
  'imei',
  'phoneNumber',
  'originalOwnerCitizenId',
  'passcode',
  'contacts',
  'messages',
  'notes',
  'apps',
  'settings',
  'isLocked',
];

function classify(doc) {
  const login = LOGIN_FIELDS.filter((f) => doc[f] !== undefined);
  const phone = PHONE_FIELDS.filter((f) => doc[f] !== undefined);
  const isLogin =
    login.length === LOGIN_FIELDS.length &&
    typeof doc.hwid === 'string' &&
    typeof doc.tokenHash === 'string' &&
    doc.user !== null &&
    typeof doc.user === 'object' &&
    typeof doc.user.robloxId === 'string';
  if (isLogin && phone.length === 0) return 'login';
  if (login.length > 0 && phone.length > 0) return 'ambiguous';
  if (phone.length > 0 && login.length === 0) return 'phone';
  return 'other';
}

// The delete filter repeats the signature, so even a document changed since
// the plan was made cannot be deleted unless it is still a pure login record.
function deleteFilter(ids) {
  const filter = { _id: { $in: ids } };
  for (const f of LOGIN_FIELDS) filter[f] = { $exists: true };
  for (const f of PHONE_FIELDS) filter[f] = { $exists: false };
  return filter;
}

async function plan(db) {
  const docs = await db.collection('devices').find({}).toArray();
  const groups = { login: [], phone: [], ambiguous: [], other: [] };
  for (const doc of docs) groups[classify(doc)].push(doc._id);
  return { scanned: docs.length, ...groups, filter: deleteFilter(groups.login) };
}

async function touched(db, result) {
  return { devices: await db.collection('devices').find({ _id: { $in: result.login } }).toArray() };
}

async function apply(db, result) {
  if (result.ambiguous.length > 0) {
    throw new Error(`Refusing to run: ${result.ambiguous.length} document(s) have both login and phone fields.`);
  }
  if (result.login.length === 0) return { deleted: 0 };
  const { deletedCount } = await db.collection('devices').deleteMany(deleteFilter(result.login));
  return { deleted: deletedCount };
}

function describe(result) {
  return [
    `signature: all of [${LOGIN_FIELDS.join(', ')}] (hwid/tokenHash strings, user.robloxId string) and none of [${PHONE_FIELDS.join(', ')}]`,
    `devices scanned: ${result.scanned}`,
    `login records to delete: ${result.login.length}`,
    `phone devices (kept): ${result.phone.length}`,
    `other (kept): ${result.other.length}`,
    `ambiguous (stops the run): ${result.ambiguous.length}`,
    `delete filter: ${JSON.stringify({ ...result.filter, _id: { $in: `[${result.login.length} ids]` } })}`,
  ].join('\n');
}

module.exports = { ID, COLLECTIONS, plan, touched, apply, describe, classify, LOGIN_FIELDS, PHONE_FIELDS };
