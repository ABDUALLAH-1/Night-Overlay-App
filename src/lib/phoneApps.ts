/**
 * The phone's map, calendar, Weazel News and CityWarn (docs/PHONE.md, part 7a):
 * the server's records in the phone app's words, and what must be announced
 * while the phone is closed.
 */
import { mediaUrl, type MediaPhone } from './phoneMedia';
import { PHONE_SIGNAL_EVENT } from './phoneCall';

type Row = Record<string, unknown>;

/** The server keeps calendar times in seconds; the app shows milliseconds. */
export const toAppEvent = (e: Row) => ({ ...e, startsAt: Number(e.startsAt) * 1000, endsAt: Number(e.endsAt) * 1000 });

/** Article pictures come as media ids; the app draws them from an address. */
export async function toAppArticle(phone: MediaPhone, article: Row) {
  const ids = Array.isArray(article.images) ? (article.images as Row[]).map((i) => String(i.mediaId ?? '')) : [];
  const images = (await Promise.all(ids.map(async (mediaId) => ({ mediaId, url: await mediaUrl(phone, mediaId) })))).filter(
    (i) => i.url
  );
  return { ...article, images, imageMediaId: images[0]?.mediaId ?? null, imageUrl: images[0]?.url ?? null };
}

/** Reads one of the phone's lists now, then on every `everyMs` and server signal. */
function watch(citizenId: string, deviceId: string | undefined, path: string, everyMs: number, read: (body: Row) => void) {
  let stopped = false;
  const query = deviceId ? `?device=${encodeURIComponent(deviceId)}` : '';
  const check = async () => {
    try {
      const res = await fetch(`/api/phone/${encodeURIComponent(citizenId)}/${path}${query}`, {
        headers: { 'x-nightos-client': 'desktop' },
      });
      const body = await res.json().catch(() => null);
      if (!stopped && res.ok && body) read(body);
    } catch {
      // The next round tries again.
    }
  };
  void check();
  const timer = setInterval(() => void check(), everyMs);
  window.addEventListener(PHONE_SIGNAL_EVENT, check);
  return () => {
    stopped = true;
    clearInterval(timer);
    window.removeEventListener(PHONE_SIGNAL_EVENT, check);
  };
}

/** A reminder that fell due this long ago is still worth saying. */
const LATE_MS = 5 * 60_000;
const reminded = new Set<string>();

export const watchReminders = (citizenId: string, deviceId: string | undefined, onDue: (title: string, startsAt: number) => void) =>
  watch(citizenId, deviceId, 'calendar', 30_000, (body) => {
    for (const e of Array.isArray(body.events) ? (body.events as Row[]) : []) {
      if (typeof e.reminderMinutes !== 'number') continue;
      const startsAt = Number(e.startsAt) * 1000;
      const late = Date.now() - (startsAt - e.reminderMinutes * 60_000);
      const key = `${String(e.id)}:${String(e.revision)}`;
      if (late < 0 || late > LATE_MS || reminded.has(key)) continue;
      reminded.add(key);
      onDue(String(e.title ?? ''), startsAt);
    }
  });

/** Tells a company's members when a new request waits for them. */
export function watchRequests(citizenId: string, deviceId: string | undefined, onNew: () => void) {
  let waiting: number | null = null;
  return watch(citizenId, deviceId, 'companies/work', 30_000, (body) => {
    const count = Number((body.context as Row | undefined)?.newCount) || 0;
    if (waiting !== null && count > waiting) onNew();
    waiting = count;
  });
}

/** Tells about city alerts published after it starts. */
export function watchAlerts(citizenId: string, deviceId: string | undefined, onNew: (title: string, text: string) => void) {
  let seen: Set<string> | null = null;
  return watch(citizenId, deviceId, 'alerts', 30_000, (body) => {
    const active = Array.isArray(body.active) ? (body.active as Row[]) : [];
    for (const a of active) {
      if (seen && !seen.has(String(a.id))) onNew(String(a.title ?? ''), String(a.message ?? a.body ?? ''));
    }
    seen = new Set([...(seen ?? []), ...active.map((a) => String(a.id))]);
  });
}
