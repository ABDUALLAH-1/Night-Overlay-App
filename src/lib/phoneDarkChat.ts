/**
 * The phone's DarkChat (docs/PHONE.md, part 7c) under the field names the
 * bundled app uses. Players only ever see usernames.
 */
import { mediaBlob, mediaUrl, type MediaPhone } from './phoneMedia';
import type { Row } from './phoneCompanies';

const text = (value: unknown) => String(value ?? '');
const iso = (value: unknown) => (value ? new Date(Number(value)).toISOString() : '');
/** The app colours an avatar from a number. */
const seed = (value: string) => [...value].reduce((sum, c) => sum * 31 + c.charCodeAt(0), 7) % 100_000;

export function toDarkPeer(account: Row) {
  const username = text(account.username);
  return {
    alias: text(account.displayName) || username,
    darkId: `@${username}`,
    avatarSeed: seed(username),
    activityVisible: false,
    isContact: false,
    blocked: false,
  };
}

export const toDarkProfile = (account: Row) => {
  const peer = toDarkPeer(account);
  return { id: text(account.id), ...peer, inviteCode: peer.darkId, notificationMode: 'private' };
};

/** The list shows one line of the last message, or names what kind it was. */
export function toDarkConversation(conversation: Row) {
  const last = conversation.lastMessage as Row | null;
  return {
    id: text(conversation.id),
    peer: toDarkPeer((conversation.with ?? {}) as Row),
    lastMessage: text(last?.body) || (last?.mediaId ? '📎' : ''),
    lastMessageType: 'text',
    lastMessageAt: iso(conversation.lastMessageAt),
    unread: 0,
    disappearingSeconds: 0,
  };
}

/** A file never changes under its id, so its kind is asked for once. */
const kinds = new Map<string, Promise<boolean>>();
const isVoice = (phone: MediaPhone, mediaId: string) => {
  let kind = kinds.get(mediaId);
  if (!kind) {
    kind = mediaBlob(phone, mediaId).then((blob) => {
      if (!blob) kinds.delete(mediaId);
      return Boolean(blob?.type.startsWith('audio/'));
    });
    kinds.set(mediaId, kind);
  }
  return kind;
};

export async function toDarkMessage(phone: MediaPhone, message: Row, all: Row[] = []) {
  const mediaId = text(message.mediaId);
  const voice = mediaId ? await isVoice(phone, mediaId) : false;
  const replied = message.replyToId ? all.find((m) => m.id === message.replyToId) : undefined;
  return {
    id: text(message.id),
    direction: message.isMine ? 'sent' : 'received',
    messageType: !mediaId ? 'text' : voice ? 'voice' : 'image',
    body: text(message.body),
    createdAt: iso(message.createdAt),
    ...(mediaId && !voice ? { mediaPayload: await mediaUrl(phone, mediaId) } : {}),
    ...(voice ? { mediaDurationMs: 0, mediaWaveform: Array(16).fill(0.3) } : {}),
    ...(replied ? { replyToId: replied.id, replyBody: text(replied.body) || '📎' } : {}),
    reactions: {},
  };
}

/** The app's report reasons the server calls something else. */
export const darkReportReason = (reason: unknown) =>
  reason === 'threats' ? 'harassment' : reason === 'illegal' ? 'prohibited' : text(reason);
