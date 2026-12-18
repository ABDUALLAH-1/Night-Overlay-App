/**
 * Client for the staff and roles routes (docs/ROLES-PERMISSIONS.md, section 9).
 * The server checks every permission; a refusal comes back as `ok: false`
 * with the server's error code, and the UI only shows it.
 * The session token is added to every /api call by apiClient.
 */
import type { InventoryItem } from '@/types';

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string; message?: string };

export async function apiRequest<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, error: 'offline' };
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || json.success === false) {
    return {
      ok: false,
      status: res.status,
      error: typeof json.error === 'string' ? json.error : `http_${res.status}`,
      message: typeof json.message === 'string' ? json.message : undefined,
    };
  }
  return { ok: true, data: json as T };
}

const enc = encodeURIComponent;

export interface InventoryAnswer {
  items?: (InventoryItem | null)[];
  revision?: string | null;
}

export const adminApi = {
  /** Staff: give or take items (`items.grant.<category>` / `items.remove.<category>`). */
  changeItems: (
    citizenId: string,
    action: 'grant' | 'remove',
    input: { itemId: string; amount: number; reason: string }
  ) => apiRequest<InventoryAnswer>('POST', `/api/admin/characters/${enc(citizenId)}/items/${action}`, input),
};
