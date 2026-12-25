/** Shared by the department screens: one JSON call, and the server's error code when it refuses. */
export interface DepartmentResult {
  ok: boolean;
  status: number;
  body: Record<string, unknown>;
  /** The server's error code, or `request_failed`. */
  error: string;
}

export async function departmentRequest(url: string, method = 'GET', data?: unknown): Promise<DepartmentResult> {
  try {
    const res = await fetch(url, {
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
