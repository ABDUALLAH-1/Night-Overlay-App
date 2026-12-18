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

// ─── Shapes the dashboard reads (docs/ROLES-PERMISSIONS.md sections 8 to 10) ───
// Readers below accept a few spellings, so a field the server names a little
// differently shows as missing instead of crashing the dashboard.

export interface RankRef {
  rankId: string;
  label: string;
  labelAr?: string;
  level: number;
  color?: string;
}

export interface Overview {
  staff: { rankId: string; label: string; labelAr?: string; level: number; count: number }[];
  departments: {
    jobId: string;
    label: string;
    labelAr?: string;
    category: string;
    members: number;
    grades: { grade: number; label: string; labelAr?: string; count: number }[];
  }[];
  gangs: { gangId: string; label: string; labelAr?: string; members: number }[];
  citizens: number;
  characters: number;
  onlineNow: number | null;
}

export interface PlayerSummary {
  accountId: string;
  username: string;
  displayName?: string;
  robloxId?: string;
  discordId?: string;
  staffRank?: RankRef | null;
  characters?: number;
  banned?: boolean;
  warnLevel?: number;
  functions?: string[];
  onVacation?: boolean;
  staffWarn?: number;
  lastSeenAt?: string;
}

export interface PlayerCharacter {
  citizenId: string;
  name: string;
  job?: { name: string; grade: number; label?: string; gradeLabel?: string; units?: string[] } | null;
  gang?: { name: string; grade: number; label?: string; gradeLabel?: string } | null;
  cash?: number;
  bank?: number;
  inventory?: (InventoryItem | null)[];
  vehicles?: { plate: string; model: string; state?: string }[];
  licences?: string[];
}

export interface AuditEntry {
  id?: string;
  actor?: { accountId?: string; username?: string };
  action: string;
  target?: { type?: string; id?: string; label?: string };
  reason?: string;
  before?: unknown;
  after?: unknown;
  createdAt: string;
}

export interface PlayerDetail extends PlayerSummary {
  discordUsername?: string;
  createdAt?: string;
  badges?: string[];
  licences?: string[];
  records?: { warn?: number; staffWarn?: number; pdWarn?: number };
  notes?: { text: string; by?: string; createdAt?: string }[];
  ban?: { reason?: string; until?: string | null; by?: string; createdAt?: string } | null;
  characterList: PlayerCharacter[];
  audit: AuditEntry[];
}

type Json = Record<string, unknown>;
const asArray = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Lists or `{ id: count }` maps, both accepted (Backend PR 29 sends maps). */
function countRows(value: unknown, idField: string): Json[] {
  if (Array.isArray(value)) return value as Json[];
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).map(([id, n]) => ({ [idField]: id, count: n }));
  }
  return [];
}

export interface Labels {
  staffRanks: Map<string, { label: string; labelAr?: string; level: number; color?: string }>;
  jobs: Map<string, { label: string; labelAr?: string; category?: string }>;
  gangs: Map<string, { label: string; labelAr?: string }>;
}

function readLabels(body: Json): Labels {
  const out: Labels = { staffRanks: new Map(), jobs: new Map(), gangs: new Map() };
  for (const r of asArray<Json>(body.staffRanks)) {
    out.staffRanks.set(String(r.rankId), {
      label: String(r.label ?? r.rankId),
      labelAr: typeof r.labelAr === 'string' ? r.labelAr : undefined,
      level: num(r.level),
      color: typeof r.color === 'string' ? r.color : undefined,
    });
  }
  for (const j of asArray<Json>(body.jobs)) {
    out.jobs.set(String(j.jobId), {
      label: String(j.label ?? j.jobId),
      labelAr: typeof j.labelAr === 'string' ? j.labelAr : undefined,
      category: typeof j.category === 'string' ? j.category : undefined,
    });
  }
  for (const g of asArray<Json>(body.gangs)) {
    out.gangs.set(String(g.gangId), { label: String(g.label ?? g.gangId), labelAr: typeof g.labelAr === 'string' ? g.labelAr : undefined });
  }
  return out;
}

function readOverview(body: Json, labels?: Labels): Overview {
  const o = ((body.overview ?? body) as Json) || {};
  return {
    staff: countRows(o.staff, 'rankId').map((r) => {
      const l = labels?.staffRanks.get(String(r.rankId));
      return {
        rankId: String(r.rankId ?? ''),
        label: String(r.label ?? l?.label ?? r.rankId ?? ''),
        labelAr: typeof r.labelAr === 'string' ? r.labelAr : l?.labelAr,
        level: typeof r.level === 'number' ? r.level : (l?.level ?? (r.rankId === 'player' ? 0 : 1)),
        count: num(r.count),
      };
    }),
    departments: countRows(o.departments ?? o.jobs, 'jobId')
      .filter((d) => d.jobId !== 'unemployed')
      .map((d) => {
        const l = labels?.jobs.get(String(d.jobId));
        return {
          jobId: String(d.jobId ?? ''),
          label: String(d.label ?? l?.label ?? d.jobId ?? ''),
          labelAr: typeof d.labelAr === 'string' ? d.labelAr : l?.labelAr,
          category: String(d.category ?? l?.category ?? ''),
          members: num(d.members ?? d.count),
          grades: asArray<Overview['departments'][number]['grades'][number]>(d.grades),
        };
      }),
    gangs: countRows(o.gangs, 'gangId').map((g) => {
      const l = labels?.gangs.get(String(g.gangId));
      return {
        gangId: String(g.gangId ?? ''),
        label: String(g.label ?? l?.label ?? g.gangId ?? ''),
        labelAr: typeof g.labelAr === 'string' ? g.labelAr : l?.labelAr,
        members: num(g.members ?? g.count),
      };
    }),
    citizens: num(o.citizens ?? o.accounts),
    characters: num(o.characters),
    onlineNow: typeof o.onlineNow === 'number' ? o.onlineNow : null,
  };
}

function readPlayerDetail(body: Json): PlayerDetail {
  const p = ((body.player ?? body) as Json) || {};
  const characters = p.characterList ?? p.characters;
  return {
    ...(p as unknown as PlayerSummary),
    accountId: String(p.accountId ?? ''),
    username: String(p.username ?? ''),
    characterList: asArray<PlayerCharacter>(characters),
    characters: Array.isArray(characters) ? characters.length : num(p.characters),
    audit: asArray<AuditEntry>(p.audit),
    notes: asArray(p.notes),
  };
}

const map = <A, B>(r: ApiResult<A>, f: (a: A) => B): ApiResult<B> => (r.ok ? { ok: true, data: f(r.data) } : r);

export const dashboardApi = {
  /** Counts, with names from the permissions catalogue (the overview sends ids only). */
  overview: async () => {
    const [counts, catalogue] = await Promise.all([
      apiRequest<Json>('GET', '/api/admin/overview'),
      apiRequest<Json>('GET', '/api/admin/permissions'),
    ]);
    const labels = catalogue.ok ? readLabels(catalogue.data) : undefined;
    return map(counts, (b) => readOverview(b, labels));
  },

  /** Search accounts. `staffOnly` lists every staff member (Staff section). */
  players: async (query: { q?: string; staffOnly?: boolean } = {}) => {
    const params = new URLSearchParams();
    if (query.q) params.set('q', query.q);
    if (query.staffOnly) params.set('staff', '1');
    const qs = params.toString();
    return map(await apiRequest<Json>('GET', `/api/admin/players${qs ? `?${qs}` : ''}`), (b) =>
      asArray<PlayerSummary>(b.players ?? b.items)
    );
  },

  player: async (accountId: string) =>
    map(await apiRequest<Json>('GET', `/api/admin/players/${enc(accountId)}`), readPlayerDetail),

  /** warn / kick / ban / unban / notes. A reason is always required. */
  moderate: (
    accountId: string,
    action: 'warn' | 'kick' | 'ban' | 'unban' | 'notes',
    input: { reason: string; durationHours?: number | null; text?: string }
  ) => apiRequest<Json>('POST', `/api/admin/players/${enc(accountId)}/${action}`, input),

  /** Newest first; `cursor` is the previous page's nextCursor (sent as `before`). */
  audit: async (filter: { actor?: string; target?: string; action?: string; cursor?: string } = {}) => {
    const params = new URLSearchParams();
    const { cursor, ...rest } = filter;
    for (const [k, v] of Object.entries(rest)) if (v) params.set(k, v);
    if (cursor) params.set('before', cursor);
    params.set('limit', '50');
    const qs = params.toString();
    return map(await apiRequest<Json>('GET', `/api/admin/audit${qs ? `?${qs}` : ''}`), (b) => ({
      entries: asArray<AuditEntry>(b.entries ?? b.items),
      nextCursor: typeof b.nextCursor === 'string' || typeof b.nextCursor === 'number' ? String(b.nextCursor) : null,
    }));
  },
};
