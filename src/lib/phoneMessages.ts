/** Text messages of one handset (/api/phone/:citizenId/messages), in the phone app's words. */
import { PHONE_SIGNAL_EVENT } from '@/lib/phoneCall';

/** Sent to the running phone app's host when a new message arrived. */
export const NEW_MESSAGE_EVENT = 'night:phone-message';
const POLL_MS = 30_000;

/** The phone app keys everything by the number's digits. */
export const digits = (value: unknown) => String(value ?? '').replace(/\D/g, '');

export interface Conversation {
  conversationId: string;
  number: string;
  unread: number;
  lastMessage: { mine: boolean; text: string; type?: MessageType; createdAt: string } | null;
  lastAt: string;
}

type MessageType = 'text' | 'photo' | 'voice';
/** The phone app calls a photo an image. */
const appType = (type: unknown) => (type === 'photo' ? 'image' : type === 'voice' ? 'voice' : 'text');

/** A conversation as a row of the phone app's list. */
export const toAppConversation = (c: Conversation) => ({
  phoneNumber: digits(c.number),
  unread: c.unread,
  lastMessage: c.lastMessage?.text ?? '',
  lastMessageType: appType(c.lastMessage?.type),
  lastMessageAt: c.lastAt,
});

/** A message as the phone app's thread shows it. */
export const toAppMessage = (m: Record<string, unknown>, ownNumber: string, otherNumber: string) => ({
  id: String(m.messageId ?? ''),
  direction: m.mine ? 'sent' : 'received',
  message_type: appType(m.type),
  media_asset_id: m.mediaId ? String(m.mediaId) : null,
  // A voice note's length and bars, shown before it is played.
  media_duration_ms: typeof m.durationMs === 'number' ? m.durationMs : null,
  media_waveform: Array.isArray(m.waveform) ? m.waveform : null,
  body: String(m.text ?? ''),
  created_at: String(m.createdAt ?? ''),
  sender_number: m.mine ? ownNumber : otherNumber,
  recipient_number: m.mine ? otherNumber : ownNumber,
  read_at: null,
});

/**
 * Tells about messages that arrive after it starts, on the server's signal and
 * on a slow poll. Listing conversations does not mark anything read.
 */
export function watchInbox(citizenId: string, deviceId: string | undefined, onNew: (from: string, text: string) => void): () => void {
  const seen = new Map<string, string>();
  let started = false;
  let stopped = false;
  const query = deviceId ? `?device=${encodeURIComponent(deviceId)}` : '';
  const check = async () => {
    try {
      const res = await fetch(`/api/phone/${encodeURIComponent(citizenId)}/messages${query}`, {
        headers: { 'x-nightos-client': 'desktop' },
      });
      const body = await res.json().catch(() => null);
      if (stopped || !res.ok || !Array.isArray(body?.conversations)) return;
      for (const c of body.conversations as Conversation[]) {
        const fresh = started && c.unread > 0 && c.lastMessage && !c.lastMessage.mine && seen.get(c.conversationId) !== c.lastAt;
        seen.set(c.conversationId, c.lastAt);
        if (fresh) onNew(c.number, c.lastMessage!.text);
      }
      started = true;
    } catch {
      // Offline: the next poll asks again.
    }
  };
  const poll = () => void check();
  poll();
  const timer = setInterval(poll, POLL_MS);
  window.addEventListener(PHONE_SIGNAL_EVENT, poll);
  return () => {
    stopped = true;
    clearInterval(timer);
    window.removeEventListener(PHONE_SIGNAL_EVENT, poll);
  };
}
