/** The EMS routes (backend-standalone/src/routes/ems.js). The server checks job, duty and distance. */
export interface EmsCall {
  id: string;
  message: string;
  coords?: { x: number; y: number };
  street?: string;
  postal?: string;
  time?: number | string;
  units: { citizenId: string; name: string }[];
  patient: string;
  mine: boolean;
}

/** Sent by the voice room when the server says this character was treated. */
export const EMS_SIGNAL_EVENT = 'night:ems-signal';

export interface EmsResult {
  ok: boolean;
  status: number;
  body: Record<string, unknown>;
  /** The server's error code, or `request_failed`. */
  error: string;
}

async function ems(citizenId: string, path: string, method = 'GET', data?: unknown): Promise<EmsResult> {
  try {
    const res = await fetch(`/api/ems/${encodeURIComponent(citizenId)}/${path}`, {
      method,
      headers: { 'x-nightos-client': 'desktop', ...(data ? { 'Content-Type': 'application/json' } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const ok = res.ok && body.success === true;
    return { ok, status: res.status, body, error: ok ? '' : String(body.error || 'request_failed') };
  } catch {
    return { ok: false, status: 0, body: {}, error: 'request_failed' };
  }
}

const call = (id: string) => `calls/${encodeURIComponent(id)}`;

export const emsApi = {
  calls: (citizenId: string) => ems(citizenId, 'calls'),
  take: (citizenId: string, id: string) => ems(citizenId, `${call(id)}/take`, 'POST'),
  drop: (citizenId: string, id: string) => ems(citizenId, `${call(id)}/take`, 'DELETE'),
  treated: (citizenId: string, id: string) => ems(citizenId, `${call(id)}/treated`, 'POST'),
  down: (citizenId: string, message: string) => ems(citizenId, 'down', 'POST', { message }),
  treatment: (citizenId: string, since: number) => ems(citizenId, `treatment?since=${since}`),
};
