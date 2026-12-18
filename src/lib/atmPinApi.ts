/**
 * Bank PIN, checked and stored only on the server (salted hash, lockout after
 * 5 wrong PINs). The renderer never holds the PIN after sending it.
 * Contract: backend-standalone/src/routes/characters.js (`.../pin`).
 * The session header comes from apiClient's fetch wrapper.
 */

export interface PinState {
  pinSet: boolean;
  locked: boolean;
  lockedUntil: string | null;
}

export type PinFailure =
  | { error: 'invalid_pin' }
  | { error: 'pin_incorrect'; attemptsLeft: number | null }
  | { error: 'pin_locked'; lockedUntil: string | null; retryAfterSeconds: number | null }
  | { error: 'pin_not_set' }
  | { error: 'offline' | 'unknown'; message?: string };

export type PinResult<T> = ({ ok: true } & T) | ({ ok: false } & PinFailure);

const HEADERS = { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' };
const pinPath = (citizenId: string) => `/api/player/character/${encodeURIComponent(citizenId)}/pin`;

async function call<T>(path: string, init?: RequestInit): Promise<PinResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    return { ok: false, error: 'offline' };
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && body?.success !== false) return { ok: true, ...(body as T) };

  const error = typeof body?.error === 'string' ? body.error : '';
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  switch (error) {
    case 'invalid_pin':
    case 'pin_not_set':
      return { ok: false, error };
    case 'pin_incorrect':
      return { ok: false, error, attemptsLeft: num(body?.attemptsLeft) };
    case 'pin_locked':
      return {
        ok: false,
        error,
        lockedUntil: typeof body?.lockedUntil === 'string' ? body.lockedUntil : null,
        retryAfterSeconds: num(body?.retryAfterSeconds),
      };
    default:
      return { ok: false, error: 'unknown', message: typeof body?.message === 'string' ? body.message : undefined };
  }
}

export const atmPinApi = {
  /** Whether a PIN is set and whether it is locked. */
  state: (citizenId: string) => call<PinState>(pinPath(citizenId)),

  /** First PIN (no currentPin), or a change (currentPin required once set). */
  set: (citizenId: string, pin: string, currentPin?: string) =>
    call<{ pinSet: true; revision?: string | null }>(pinPath(citizenId), {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify(currentPin ? { pin, currentPin } : { pin }),
    }),

  /** Opens a 5-minute ATM session on a match. */
  verify: (citizenId: string, pin: string) =>
    call<{ atmSessionUntil: string }>(`${pinPath(citizenId)}/verify`, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ pin }),
    }),
};
