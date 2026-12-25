/**
 * The phone's Mail app (docs/PHONE.md, part 7c). The bundled app wants numeric
 * ids and addresses; the server has string ids and plain usernames.
 */
import type { Row } from './phoneCompanies';

const DOMAIN = '@ifruit.com';

export const mailAddress = (username: unknown) => (username ? `${String(username)}${DOMAIN}` : '');
export const mailUsername = (address: unknown) => String(address ?? '').trim().toLowerCase().split('@')[0];

/** Gives each server id a number the app can keep. */
export class MailIds {
  private readonly ids: string[] = [];
  num(value: unknown): number {
    const sid = String(value);
    const at = this.ids.indexOf(sid);
    return at >= 0 ? at + 1 : this.ids.push(sid);
  }
  /** The server id behind a number or a `mailbox:N` folder name; folders pass through. */
  str(value: unknown): string {
    const text = String(value ?? '');
    const n = Number(text.startsWith('mailbox:') ? text.slice(8) : text);
    return Number.isInteger(n) && n > 0 ? (this.ids[n - 1] ?? '') : text;
  }
}

export function toAppMail(ids: MailIds, m: Row) {
  const body = String(m.body ?? '');
  const folder = String(m.folder ?? 'inbox');
  return {
    id: ids.num(m.id),
    sender: mailAddress((m.from as Row | undefined)?.username),
    recipients: (Array.isArray(m.to) ? m.to : []).map(mailAddress),
    subject: String(m.subject ?? ''),
    body,
    preview: body.slice(0, 120),
    is_read: m.read === true,
    folder: folder.startsWith('box_') ? `mailbox:${ids.num(folder)}` : folder,
    created_at: m.createdAt,
    // What the app offers Restore by.
    trashed_at: folder === 'trash' ? m.createdAt : null,
  };
}

/** The server has no search or filters, so they apply to the page it returned. */
export function matchesMail(mail: ReturnType<typeof toAppMail>, own: string, search: unknown, filters: Row = {}) {
  const needle = String(search ?? '').trim().toLowerCase();
  if (needle && ![mail.sender, ...mail.recipients, mail.subject, mail.body].some((v) => v.toLowerCase().includes(needle))) return false;
  if (filters.read === 'unread' && mail.is_read) return false;
  if (filters.read === 'read' && !mail.is_read) return false;
  if (filters.address === 'to-me' && !mail.recipients.includes(own)) return false;
  if (filters.address === 'from-me' && mail.sender !== own) return false;
  if (filters.direction === 'inbox' && mail.sender === own) return false;
  if (filters.direction === 'sent' && mail.sender !== own) return false;
  if (filters.today && new Date(Number(mail.created_at)).toDateString() !== new Date().toDateString()) return false;
  return true;
}
