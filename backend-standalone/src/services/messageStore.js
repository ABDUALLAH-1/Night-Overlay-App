// ============================================================
// Night Town API - Text messages between phones (docs/PHONE.md, part 3)
// One conversation per pair of phones; whoever holds a phone item reads it.
// Nothing is removed from the database: deleting only hides from that phone.
// ============================================================

const crypto = require('node:crypto');
const logger = require('../logger');
const phoneStore = require('./phoneStore');
const { jailed } = require('./giveRules');
const livekitService = require('./livekitService');
const media = require('./mediaStore');

const CONVERSATIONS = 'phone_conversations';
const MESSAGES = 'phone_messages';
const PAGE = 50;
const MAX_TEXT = 1000;
const PREVIEW = 100;
const MAX_CONVERSATIONS = 200;

const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const LOCKED = () => fail(423, 'passcode_required', 'Unlock this phone first.');
const NOT_FOUND = () => fail(404, 'conversation_not_found', 'No such conversation.');

let now = () => Date.now();
let hint = (citizenId) => livekitService.sendHint('night-town-main', `citizen-${citizenId}`, 'phone', { type: 'message' });
/** Tests only: a stand-in clock and push channel. */
const setClock = (fake) => { now = fake || (() => Date.now()); };
const setHint = (fake) => { hint = fake; };

const digitsOf = (number) => String(number ?? '').replace(/\D/g, '');
const newId = (prefix) => `${prefix}_${crypto.randomBytes(12).toString('hex')}`;

/** Refuses a locked phone and a jailed holder. */
const usable = (action) => async (db, phone, ...args) => {
  if (phone.locked) return LOCKED();
  const character = await db.collection('characters').findOne({ citizenId: phone.citizenId }, { projection: { robloxId: 1 } });
  if (!character || (await jailed(db, character.robloxId))) return fail(403, 'jailed', 'You cannot use a phone while jailed.');
  return action(db, phone, ...args);
};

function notify(db, deviceId) {
  phoneStore
    .holderOf(db, deviceId)
    .then((inventory) => {
      const citizenId = inventory && (inventory.citizenId ?? inventory.characterCitizenId);
      return citizenId && hint(String(citizenId));
    })
    .catch((err) => logger.debug?.('[Messages] Push hint failed:', { error: err.message }));
}

/** The conversation if this phone is in it, with the phone's own member entry. */
async function mine(db, phone, conversationId) {
  const conversation = await db.collection(CONVERSATIONS).findOne({ conversationId: String(conversationId) });
  const index = conversation?.members.findIndex((m) => m.deviceId === phone.deviceId) ?? -1;
  return index < 0 ? null : { conversation, index, member: conversation.members[index] };
}

const isCleared = (member, at) => Boolean(member.clearedAt) && new Date(member.clearedAt) >= new Date(at);

// `voice` is the media record of a voice note: the bubble needs its length before playing.
const messageView = (message, deviceId, voice) => ({
  messageId: message.messageId,
  mine: message.fromDeviceId === deviceId,
  type: message.type,
  text: message.text,
  ...(message.mediaId ? { mediaId: message.mediaId } : {}),
  ...(voice?.durationMs !== undefined ? { durationMs: voice.durationMs } : {}),
  ...(voice?.waveform ? { waveform: voice.waveform } : {}),
  createdAt: message.createdAt,
});

/** GET .../messages */
async function conversations(db, phone) {
  const docs = await db
    .collection(CONVERSATIONS)
    .find({ 'members.deviceId': phone.deviceId })
    .sort({ lastAt: -1 })
    .limit(MAX_CONVERSATIONS)
    .toArray();
  const list = [];
  for (const conversation of docs) {
    const member = conversation.members.find((m) => m.deviceId === phone.deviceId);
    const other = conversation.members.find((m) => m.deviceId !== phone.deviceId);
    if (!member || !other) continue;
    // A send the other phone blocked is remembered on the sender's side only.
    const own = member.lastAt && new Date(member.lastAt) >= new Date(conversation.lastAt);
    const { lastMessage: last, lastAt } = own ? member : conversation;
    if (isCleared(member, lastAt)) continue;
    list.push({
      conversationId: conversation.conversationId,
      number: other.number,
      unread: member.unread,
      lastMessage: last ? { mine: last.fromDeviceId === phone.deviceId, type: last.type || 'text', text: last.text, createdAt: last.createdAt } : null,
      lastAt,
    });
  }
  list.sort((a, b) => new Date(b.lastAt) - new Date(a.lastAt));
  return ok({ conversations: list });
}

/** GET .../messages/:conversationId?before=, newest first; reading clears the unread count. */
async function thread(db, phone, conversationId, before) {
  const found = await mine(db, phone, conversationId);
  if (!found) return NOT_FOUND();
  const range = {};
  if (found.member.clearedAt) range.$gt = new Date(found.member.clearedAt);
  const until = before ? new Date(String(before)) : null;
  if (until && !Number.isNaN(until.getTime())) range.$lt = until;
  const messages = await db
    .collection(MESSAGES)
    .find({
      conversationId: found.conversation.conversationId,
      deletedFor: { $ne: phone.deviceId },
      ...(Object.keys(range).length ? { createdAt: range } : {}),
    })
    .sort({ createdAt: -1 })
    .limit(PAGE)
    .toArray();
  if (!until && found.member.unread) {
    await db
      .collection(CONVERSATIONS)
      .updateOne({ conversationId: found.conversation.conversationId }, { $set: { [`members.${found.index}.unread`]: 0 } });
  }
  const voiceIds = messages.filter((m) => m.type === 'voice').map((m) => m.mediaId);
  const voices = voiceIds.length
    ? await db.collection('phone_media').find({ mediaId: { $in: voiceIds } }, { projection: { mediaId: 1, durationMs: 1, waveform: 1 } }).toArray()
    : [];
  const byId = new Map(voices.map((v) => [v.mediaId, v]));
  return ok({ messages: messages.map((m) => messageView(m, phone.deviceId, byId.get(m.mediaId))) });
}

/** POST .../messages { number, text?, mediaId? }: starts the conversation when there is none. */
async function send(db, phone, { number, text, mediaId } = {}) {
  const clean = typeof text === 'string' ? text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '';
  // A photo or voice note may go without a caption.
  if ((!clean && !mediaId) || clean.length > MAX_TEXT) return fail(400, 'invalid_text', `A message is 1 to ${MAX_TEXT} characters.`);
  const attached = mediaId ? await media.sendable(db, phone, mediaId) : null;
  if (mediaId && !attached) return fail(404, 'media_not_found', 'No such photo or voice note on this phone.');
  const type = attached ? attached.kind : 'text';
  const digits = digitsOf(number);
  if (!digits || digits.length > 20) return fail(400, 'invalid_number', 'The number must be up to 20 digits or dashes.');
  if (digits === digitsOf(phone.phoneNumber)) return fail(400, 'own_number', 'That is this phone.');
  const device = await db
    .collection('devices')
    .findOne({ phoneNumber: { $in: [digits, `${digits.slice(0, 3)}-${digits.slice(3)}`] } });
  if (!device) return fail(404, 'number_not_found', 'No phone has that number.');
  const toDeviceId = String(device.deviceId ?? device._id);

  // A blocked sender sees the message go; the other phone never does.
  const blocked = (await phoneStore.readList(db, { deviceId: toDeviceId }, 'blocked')).list.some(
    (e) => e.number === digitsOf(phone.phoneNumber)
  );
  const at = new Date(now());
  const pairKey = [phone.deviceId, toDeviceId].sort().join('|');
  const collection = db.collection(CONVERSATIONS);
  let conversation = await collection.findOne({ pairKey });
  if (!conversation) {
    const created = {
      conversationId: newId('conv'),
      pairKey,
      members: [
        { deviceId: phone.deviceId, number: phone.phoneNumber, unread: 0 },
        // Cleared up to now, so a first message from a blocked number lists nothing.
        { deviceId: toDeviceId, number: device.phoneNumber, unread: 0, ...(blocked ? { clearedAt: at } : {}) },
      ],
      lastAt: at,
      createdAt: at,
    };
    try {
      await collection.insertOne({ ...created });
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
    conversation = await collection.findOne({ pairKey });
  }

  const message = {
    messageId: newId('msg'),
    conversationId: conversation.conversationId,
    fromDeviceId: phone.deviceId,
    type,
    text: clean,
    ...(attached ? { mediaId: attached.mediaId } : {}),
    createdAt: at,
    ...(blocked ? { deletedFor: [toDeviceId] } : {}),
  };
  if (attached && !blocked && !(await media.share(db, attached.mediaId, toDeviceId))) {
    return fail(409, 'media_unavailable', 'That file can no longer be sent.');
  }
  await db.collection(MESSAGES).insertOne({ ...message });
  const last = { fromDeviceId: phone.deviceId, type, text: clean.slice(0, PREVIEW), createdAt: at };
  if (blocked) {
    // The sender's own list looks as it would for a delivered message.
    const from = conversation.members.findIndex((m) => m.deviceId === phone.deviceId);
    await collection.updateOne(
      { conversationId: conversation.conversationId },
      { $set: { [`members.${from}.lastMessage`]: last, [`members.${from}.lastAt`]: at } }
    );
  } else {
    const to = conversation.members.findIndex((m) => m.deviceId === toDeviceId);
    await collection.updateOne(
      { conversationId: conversation.conversationId },
      {
        $set: { lastMessage: last, lastAt: at },
        $inc: { [`members.${to}.unread`]: 1 },
      }
    );
    notify(db, toDeviceId);
  }
  return ok({ conversationId: conversation.conversationId, message: messageView(message, phone.deviceId, type === 'voice' ? attached : null) });
}

/** DELETE .../messages/:conversationId: empties it on this phone only. */
async function deleteConversation(db, phone, conversationId) {
  const found = await mine(db, phone, conversationId);
  if (!found) return NOT_FOUND();
  await db.collection(CONVERSATIONS).updateOne(
    { conversationId: found.conversation.conversationId },
    { $set: { [`members.${found.index}.clearedAt`]: new Date(now()), [`members.${found.index}.unread`]: 0 } }
  );
  return ok({});
}

/** DELETE .../messages/:conversationId/:messageId: hides one message on this phone. */
async function deleteMessage(db, phone, conversationId, messageId) {
  const found = await mine(db, phone, conversationId);
  if (!found) return NOT_FOUND();
  const filter = { messageId: String(messageId), conversationId: found.conversation.conversationId };
  if (!(await db.collection(MESSAGES).findOne(filter))) return fail(404, 'message_not_found', 'No such message.');
  await db.collection(MESSAGES).updateOne({ ...filter, deletedFor: { $ne: phone.deviceId } }, { $push: { deletedFor: phone.deviceId } });
  return ok({});
}

module.exports = {
  conversations: usable(conversations),
  thread: usable(thread),
  send: usable(send),
  deleteConversation: usable(deleteConversation),
  deleteMessage: usable(deleteMessage),
  setClock,
  setHint,
};
