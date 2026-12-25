// ============================================================
// Night Town API - Phone photos and voice notes (docs/PHONE.md, part 4)
// Files live on the server's disk, records in phone_media. A sent file stays
// readable for the phone it was sent to.
// ============================================================

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const logger = require('../logger');
const { jailed } = require('./giveRules');

const MEDIA = 'phone_media';
const MAX_BYTES = 1024 * 1024;
/** What one phone may keep, so one player cannot fill the server. */
const PHONE_BYTES = 20 * 1024 * 1024;
/** Only files older than this make room when the disk cap is reached. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const LIST_SIZE = 200;
const MAX_SHARED = 100;

const TYPES = {
  'image/jpeg': { kind: 'photo', ext: 'jpg', is: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/webp': { kind: 'photo', ext: 'webp', is: (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  'audio/webm': { kind: 'voice', ext: 'webm', is: (b) => b.length > 4 && b.readUInt32BE(0) === 0x1a45dfa3 },
  'audio/ogg': { kind: 'voice', ext: 'ogg', is: (b) => b.toString('ascii', 0, 4) === 'OggS' },
};

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const NOT_FOUND = () => fail(404, 'media_not_found', 'No such photo or voice note.');

let now = () => Date.now();
let settings = () => ({
  dir: path.resolve(process.env.PHONE_MEDIA_DIR || path.join(process.cwd(), 'phone-media')),
  maxBytes: (Number(process.env.PHONE_MEDIA_MAX_MB) || 200) * 1024 * 1024,
});
/** Tests only: a stand-in clock, folder and cap. */
const setClock = (fake) => { now = fake || (() => Date.now()); };
const setSettings = (fake) => { settings = fake; };

// Uploads run one at a time, so two cannot both take the last free space.
let queue = Promise.resolve();
const inTurn = (task) => {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
};

/** Refuses a locked phone and a jailed holder. */
const usable = (action) => async (db, phone, ...args) => {
  if (phone.locked) return fail(423, 'passcode_required', 'Unlock this phone first.');
  const character = await db.collection('characters').findOne({ citizenId: phone.citizenId }, { projection: { robloxId: 1 } });
  if (!character || (await jailed(db, character.robloxId))) return fail(403, 'jailed', 'You cannot use a phone while jailed.');
  return action(db, phone, ...args);
};

const view = (media) => ({
  mediaId: media.mediaId,
  kind: media.kind,
  source: media.source,
  mime: media.mime,
  bytes: media.bytes,
  width: media.width,
  height: media.height,
  durationMs: media.durationMs,
  waveform: media.waveform,
  title: media.title || '',
  favorite: Boolean(media.favorite),
  expired: media.stored === false,
  createdAt: media.createdAt,
});

const whole = (value, max) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
};
const cleanTitle = (title) => (typeof title === 'string' ? title.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100) : '');
const totalBytes = (list) => list.reduce((sum, m) => sum + m.bytes, 0);

async function removeFile(db, media, set) {
  await fs.rm(path.join(settings().dir, path.basename(media.file)), { force: true });
  await db.collection(MEDIA).updateOne({ mediaId: media.mediaId }, { $set: { stored: false, ...set } });
}

/** Removes old files, oldest first, until `bytes` more fit. False when they cannot. */
async function makeRoom(db, bytes) {
  const { maxBytes } = settings();
  const stored = await db
    .collection(MEDIA)
    .find({ stored: true }, { projection: { mediaId: 1, file: 1, bytes: 1, createdAt: 1 } })
    .sort({ createdAt: 1 })
    .toArray();
  let over = totalBytes(stored) + bytes - maxBytes;
  if (over <= 0) return true;
  const old = stored.filter((m) => now() - new Date(m.createdAt).getTime() > KEEP_MS);
  if (totalBytes(old) < over) return false;
  for (const media of old) {
    if (over <= 0) break;
    await removeFile(db, media, { purgedAt: new Date(now()) });
    over -= media.bytes;
  }
  return true;
}

/** POST .../media?kind=&source=&width=&height=&durationMs=&waveform=&title= with the file as the body. */
async function upload(db, phone, { mime, data, query = {} }) {
  const type = Object.hasOwn(TYPES, mime) ? TYPES[mime] : null;
  if (!type || !Buffer.isBuffer(data) || !data.length || !type.is(data)) {
    return fail(415, 'unsupported_file', 'Send a JPEG or WebP photo, or a WebM or Ogg voice note.');
  }
  if (data.length > MAX_BYTES) return fail(413, 'file_too_large', 'A file can be at most 1 MB.');
  const { kind, source } = query;
  if (kind !== type.kind) return fail(400, 'invalid_input', 'The file does not match its kind.');
  const sources = kind === 'photo' ? ['camera', 'message'] : ['memo', 'message'];
  if (!sources.includes(source)) return fail(400, 'invalid_input', 'Unknown source.');

  return inTurn(async () => {
    const mine = await db.collection(MEDIA).find({ deviceId: phone.deviceId, stored: true }, { projection: { bytes: 1 } }).toArray();
    if (totalBytes(mine) + data.length > PHONE_BYTES) {
      return fail(409, 'phone_full', 'This phone is full. Delete some photos or voice notes.');
    }
    if (!(await makeRoom(db, data.length))) return fail(507, 'storage_full', 'The server has no room for new files right now.');

    const mediaId = `med_${crypto.randomBytes(8).toString('hex')}`;
    const file = `${mediaId}.${type.ext}`;
    const width = whole(query.width, 4096);
    const height = whole(query.height, 4096);
    const durationMs = whole(query.durationMs, 300_000);
    const waveform = String(query.waveform || '').split(',').filter(Boolean).slice(0, 64).map(Number).filter(Number.isFinite);
    const media = {
      mediaId,
      deviceId: phone.deviceId,
      citizenId: phone.citizenId,
      kind,
      source,
      file,
      mime,
      bytes: data.length,
      ...(kind === 'photo' && width ? { width } : {}),
      ...(kind === 'photo' && height ? { height } : {}),
      ...(kind === 'voice' && durationMs !== undefined ? { durationMs } : {}),
      ...(kind === 'voice' && waveform.length ? { waveform } : {}),
      title: cleanTitle(query.title),
      favorite: false,
      sharedWith: [],
      stored: true,
      createdAt: new Date(now()),
    };
    const { dir } = settings();
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, file), data);
    try {
      await db.collection(MEDIA).insertOne({ ...media });
    } catch (err) {
      await fs.rm(path.join(dir, file), { force: true });
      throw err;
    }
    return ok({ media: view(media) });
  });
}

/** GET .../media?kind=photo (gallery) or kind=voice (memos). */
async function list(db, phone, { kind } = {}) {
  if (kind !== 'photo' && kind !== 'voice') return fail(400, 'invalid_input', 'Choose photo or voice.');
  const media = await db
    .collection(MEDIA)
    .find({ deviceId: phone.deviceId, kind, ...(kind === 'voice' ? { source: 'memo' } : {}), deletedAt: { $exists: false } })
    .sort({ createdAt: -1 })
    .limit(LIST_SIZE)
    .toArray();
  return ok({ media: media.map(view) });
}

const owned = (db, phone, mediaId) =>
  db.collection(MEDIA).findOne({ mediaId: String(mediaId), deviceId: phone.deviceId, deletedAt: { $exists: false } });

/** GET .../media/:mediaId: { status, file, mime } for the owner or a phone it was sent to. */
async function read(db, phone, mediaId) {
  const media = await db.collection(MEDIA).findOne({ mediaId: String(mediaId) });
  const readable = media
    && (media.public
      || (media.deviceId === phone.deviceId && !media.deletedAt)
      || (media.sharedWith || []).includes(phone.deviceId));
  if (!readable) return NOT_FOUND();
  const expired = () => fail(410, 'media_expired', 'This file has expired.');
  if (!media.stored) return expired();
  try {
    return { status: 200, mime: media.mime, file: await fs.readFile(path.join(settings().dir, path.basename(media.file))) };
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    logger.warn('[Media] A stored file is missing from disk', { mediaId: media.mediaId });
    return expired();
  }
}

/** PUT .../media/:mediaId { title?, favorite? } */
async function update(db, phone, mediaId, { title, favorite } = {}) {
  const set = {
    ...(typeof title === 'string' ? { title: cleanTitle(title) } : {}),
    ...(typeof favorite === 'boolean' ? { favorite } : {}),
  };
  if (!Object.keys(set).length) return fail(400, 'invalid_input', 'Nothing to change.');
  if (!(await owned(db, phone, mediaId))) return NOT_FOUND();
  await db.collection(MEDIA).updateOne({ mediaId: String(mediaId) }, { $set: set });
  return ok({});
}

/** DELETE .../media/:mediaId: gone from this phone; the file stays if it was sent. */
async function remove(db, phone, mediaId) {
  if (!(await owned(db, phone, mediaId))) return NOT_FOUND();
  await db.collection(MEDIA).updateOne({ mediaId: String(mediaId) }, { $set: { deletedAt: new Date(now()) } });
  const media = await db.collection(MEDIA).findOne({ mediaId: String(mediaId) });
  if (media.stored && !media.public && !(media.sharedWith || []).length) await removeFile(db, media, {});
  return ok({});
}

/** A picture in a post: anyone may read it, and it outlives the gallery copy. */
const publish = (db, mediaId) => db.collection(MEDIA).updateOne({ mediaId }, { $set: { public: true } });

/** For sending: the phone's own file that is still there, or null. */
async function sendable(db, phone, mediaId) {
  const media = await owned(db, phone, mediaId);
  return media?.stored ? media : null;
}

/** Lets the receiving phone read a sent file. False when the file was just deleted. */
async function share(db, mediaId, toDeviceId) {
  const media = await db.collection(MEDIA).findOne({ mediaId });
  if ((media?.sharedWith || []).includes(toDeviceId)) return true;
  if ((media?.sharedWith || []).length >= MAX_SHARED) return false;
  const result = await db
    .collection(MEDIA)
    .updateOne({ mediaId, deletedAt: { $exists: false } }, { $push: { sharedWith: toDeviceId } });
  return result.matchedCount > 0;
}

module.exports = {
  upload: usable(upload),
  list: usable(list),
  read: usable(read),
  update: usable(update),
  remove: usable(remove),
  sendable,
  share,
  publish,
  setClock,
  setSettings,
  MAX_BYTES,
  MIME_TYPES: Object.keys(TYPES),
};
