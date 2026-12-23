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
  body?: unknown,
  /** The active character, for routes that act as it (boss menus). */
  citizenId?: string | null
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(citizenId ? { 'X-NightOS-Citizen': citizenId } : {}),
      },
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

export interface PublicItem {
  itemId: string;
  label: string;
  labelAr?: string;
  category: string;
}

export interface InventoryAnswer {
  items?: (InventoryItem | null)[];
  revision?: string | null;
}

export const adminApi = {
  /** A character's 24 slots (`admin.players.view`). */
  characterItems: (citizenId: string) =>
    apiRequest<InventoryAnswer>('GET', `/api/admin/characters/${enc(citizenId)}/items`),

  /** The item catalogue, readable by any session. */
  catalogue: () => apiRequest<{ items: PublicItem[] }>('GET', '/api/items'),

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
  discordUsername?: string;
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
  job?: { name: string; grade: number; label?: string; labelAr?: string; gradeLabel?: string; units?: string[]; source?: string } | null;
  gang?: { name: string; grade: number; label?: string; labelAr?: string; gradeLabel?: string; source?: string } | null;
  cash?: number;
  bank?: number;
  inventory?: (InventoryItem | null)[];
  vehicles?: { plate: string; model: string; state?: string }[];
  licences?: string[];
}

export interface AuditEntry {
  id?: string;
  actor?: { type?: string; accountId?: string | null; username?: string };
  action: string;
  target?: { type?: string; id?: string; label?: string };
  reason?: string;
  before?: unknown;
  after?: unknown;
  createdAt: string;
}

export interface PlayerDetail extends PlayerSummary {
  createdAt?: string;
  badges?: string[];
  licences?: string[];
  records?: { warn?: number; staffWarn?: number; pdWarn?: number };
  notes?: { text: string; by?: string; createdAt?: string }[];
  ban?: { reason?: string; until?: string | null; by?: string; createdAt?: string } | null;
  characterList: PlayerCharacter[];
  audit: AuditEntry[];
  /** Grades the player's Discord roles give: `{ jobId: grade }`. */
  discordJobs?: Record<string, number>;
  discordGangs?: Record<string, number>;
  /** Which character holds each Discord-given job or gang: `{ 'job:police': citizenId }`. */
  roleCharacters?: Record<string, string>;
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

/** A staff rank sent as an id (Backend PR 31) or as an object, with its label from the catalogue. */
function rankRef(value: unknown, labels?: Labels): RankRef | null {
  if (value && typeof value === 'object') return value as RankRef;
  if (typeof value !== 'string' || !value) return null;
  const l = labels?.staffRanks.get(value);
  return { rankId: value, label: l?.label ?? value, labelAr: l?.labelAr, level: l?.level ?? (value === 'player' ? 0 : 1), color: l?.color };
}

const when = (o: Json) => String(o.createdAt ?? o.at ?? '');
const discordName = (p: Json) =>
  typeof p.discordUsername === 'string' ? p.discordUsername : (((p.discord ?? {}) as Json).username as string | undefined);

function readSummary(p: Json, labels?: Labels): PlayerSummary {
  return {
    ...(p as unknown as PlayerSummary),
    accountId: String(p.accountId ?? ''),
    username: String(p.username ?? ''),
    discordUsername: discordName(p),
    staffRank: rankRef(p.staffRank, labels),
    banned: p.banned === true || p.status === 'banned',
    staffWarn: num(p.staffWarnings ?? p.staffWarn),
  };
}

function readCharacter(c: Json, labels?: Labels): PlayerCharacter {
  const job = c.job as Json | null | undefined;
  const gang = c.gang as Json | null | undefined;
  const group = (g: Json | null | undefined, l?: { label: string; labelAr?: string }) =>
    g && g.name && g.name !== 'unemployed'
      ? {
          name: String(g.name),
          grade: num(g.grade),
          label: String(g.label ?? l?.label ?? g.name),
          labelAr: l?.labelAr,
          gradeLabel: typeof g.gradeLabel === 'string' ? g.gradeLabel : typeof g.gradeName === 'string' ? g.gradeName : undefined,
          source: typeof g.source === 'string' ? g.source : undefined,
        }
      : null;
  const j = group(job, job ? labels?.jobs.get(String(job.name)) : undefined);
  return {
    ...(c as unknown as PlayerCharacter),
    citizenId: String(c.citizenId ?? ''),
    name: String(c.name ?? ''),
    job: j
      ? {
          ...j,
          units: asArray<unknown>(job?.units).map((u) =>
            typeof u === 'string' ? u : String((u as Json)?.unitId ?? '') + ((u as Json)?.lead ? ' ★' : '')
          ),
        }
      : null,
    gang: group(gang, gang ? labels?.gangs.get(String(gang.name)) : undefined),
    cash: num(c.cash),
    bank: num(c.bank),
  };
}

function readPlayerDetail(body: Json, labels?: Labels): PlayerDetail {
  const p = ((body.player ?? body) as Json) || {};
  const characters = asArray<Json>(p.characterList ?? p.characters);
  const warnings = asArray<Json>(p.warnings);
  return {
    ...readSummary(p, labels),
    characterList: characters.map((c) => readCharacter(c, labels)),
    characters: characters.length,
    warnLevel: warnings.length || num(((p.records ?? {}) as Json).warn),
    audit: asArray<Json>(p.history ?? p.audit).map((e) => ({ ...(e as unknown as AuditEntry), createdAt: when(e) })),
    notes: asArray<Json>(p.notes).map((n) => ({
      text: String(n.text ?? n.reason ?? ''),
      by: typeof n.by === 'string' ? n.by : undefined,
      createdAt: when(n),
    })),
    ban: p.ban
      ? {
          reason: String((p.ban as Json).reason ?? ''),
          until: ((p.ban as Json).until as string | null) ?? null,
          by: (p.ban as Json).by as string | undefined,
          createdAt: when(p.ban as Json),
        }
      : null,
    discordJobs: (p.discordJobs ?? {}) as Record<string, number>,
    discordGangs: (p.discordGangs ?? {}) as Record<string, number>,
    roleCharacters: (p.roleCharacters ?? {}) as Record<string, string>,
  };
}

const map = <A, B>(r: ApiResult<A>, f: (a: A) => B): ApiResult<B> => (r.ok ? { ok: true, data: f(r.data) } : r);

/** Names for ids (ranks, jobs, gangs) from the permissions catalogue; undefined if it can't be read. */
async function loadLabels(): Promise<Labels | undefined> {
  const res = await apiRequest<Json>('GET', '/api/admin/permissions');
  return res.ok ? readLabels(res.data) : undefined;
}

export const dashboardApi = {
  /** Counts, with names from the permissions catalogue (the overview sends ids only). */
  overview: async () => {
    const [counts, labels] = await Promise.all([apiRequest<Json>('GET', '/api/admin/overview'), loadLabels()]);
    return map(counts, (b) => readOverview(b, labels));
  },

  /**
   * Search accounts (2 characters or more). `staffOnly` asks for every staff
   * member (Staff section); the server needs `?staff=1` for that.
   */
  players: async (query: { q?: string; staffOnly?: boolean } = {}) => {
    const params = new URLSearchParams();
    if (query.q) params.set('q', query.q);
    if (query.staffOnly) params.set('staff', '1');
    const qs = params.toString();
    const [res, labels] = await Promise.all([apiRequest<Json>('GET', `/api/admin/players${qs ? `?${qs}` : ''}`), loadLabels()]);
    return map(res, (b) => asArray<Json>(b.players ?? b.items).map((p) => readSummary(p, labels)));
  },

  player: async (accountId: string) => {
    const [res, labels] = await Promise.all([apiRequest<Json>('GET', `/api/admin/players/${enc(accountId)}`), loadLabels()]);
    return map(res, (b) => readPlayerDetail(b, labels));
  },

  /** warn / kick / ban / unban / notes. A reason (3+ characters) is always required; ban `days` left out = permanent. */
  moderate: (
    accountId: string,
    action: 'warn' | 'kick' | 'ban' | 'unban' | 'notes',
    input: { reason: string; days?: number }
  ) => apiRequest<Json>('POST', `/api/admin/players/${enc(accountId)}/${action}`, input),

  /** jobs.assign.any: set a character's job or gang. `id` null = civilian / no gang. */
  assignGroup: (
    citizenId: string,
    kind: 'job' | 'gang',
    input: { id: string | null; grade: number; units?: string[]; reason: string }
  ) =>
    apiRequest<Json>('POST', `/api/admin/characters/${enc(citizenId)}/${kind}`, {
      [kind === 'job' ? 'jobId' : 'gangId']: input.id,
      grade: input.grade,
      ...(kind === 'job' && input.units ? { units: input.units } : {}),
      reason: input.reason,
    }),

  /** money.adjust: whole amount, negative takes money (never below zero). */
  adjustMoney: (citizenId: string, input: { account: 'cash' | 'bank'; amount: number; reason: string }) =>
    apiRequest<{ cash: number; bank: number }>('POST', `/api/admin/characters/${enc(citizenId)}/money`, input),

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

// ─── Roles & permissions (section 10.6) ─────────────────────────────────────

export interface StaffRankDef {
  rankId: string;
  label: string;
  labelAr?: string;
  level: number;
  color?: string;
  /** The rank's own keys; a rank also holds every key of the ranks below it. */
  permissions: string[];
}

export interface GradeDef {
  grade: number;
  id: string;
  label: string;
  labelAr?: string;
  salary?: number;
  isBoss?: boolean;
  permissions: string[];
}

export interface UnitDef {
  unitId: string;
  label: string;
  labelAr?: string;
  permissions: string[];
  leadPermissions: string[];
}

export interface JobDef {
  jobId: string;
  label: string;
  labelAr?: string;
  category?: string;
  grades: GradeDef[];
  units: UnitDef[];
}

export interface GangDef {
  gangId: string;
  label: string;
  labelAr?: string;
  grades: GradeDef[];
}

const strs = (v: unknown) => asArray<unknown>(v).filter((x): x is string => typeof x === 'string');
const readGrade = (g: Json): GradeDef => ({
  grade: num(g.grade),
  id: String(g.id ?? g.grade ?? ''),
  label: String(g.label ?? g.id ?? g.grade ?? ''),
  labelAr: typeof g.labelAr === 'string' ? g.labelAr : undefined,
  salary: typeof g.salary === 'number' ? g.salary : undefined,
  isBoss: Boolean(g.isBoss),
  permissions: strs(g.permissions),
});

export interface PermissionCatalogue {
  /** Every key the server knows (commands and per-category item keys included). */
  keys: string[];
  staffRanks: StaffRankDef[];
  jobs: JobDef[];
  gangs: GangDef[];
  /** The caller: ranks at or above `level` are read only unless `owner`. */
  me: { rankId: string | null; level: number; owner: boolean };
}

const readRank = (r: Json): StaffRankDef => ({
  rankId: String(r.rankId ?? ''),
  label: String(r.label ?? r.rankId ?? ''),
  labelAr: typeof r.labelAr === 'string' ? r.labelAr : undefined,
  level: num(r.level),
  color: typeof r.color === 'string' ? r.color : undefined,
  permissions: strs(r.permissions),
});
const readJob = (j: Json): JobDef => ({
  jobId: String(j.jobId ?? ''),
  label: String(j.label ?? j.jobId ?? ''),
  labelAr: typeof j.labelAr === 'string' ? j.labelAr : undefined,
  category: typeof j.category === 'string' ? j.category : undefined,
  grades: asArray<Json>(j.grades).map(readGrade).sort((a, b) => a.grade - b.grade),
  units: asArray<Json>(j.units).map((u) => ({
    unitId: String(u.unitId ?? ''),
    label: String(u.label ?? u.unitId ?? ''),
    labelAr: typeof u.labelAr === 'string' ? u.labelAr : undefined,
    permissions: strs(u.permissions),
    leadPermissions: strs(u.leadPermissions),
  })),
});
const readGang = (g: Json): GangDef => ({
  gangId: String(g.gangId ?? ''),
  label: String(g.label ?? g.gangId ?? ''),
  labelAr: typeof g.labelAr === 'string' ? g.labelAr : undefined,
  grades: asArray<Json>(g.grades).map(readGrade).sort((a, b) => a.grade - b.grade),
});

export const rolesApi = {
  /** GET /api/admin/permissions: the whole matrix in one answer (Backend PR 29). */
  catalogue: async () =>
    map(await apiRequest<Json>('GET', '/api/admin/permissions'), (b): PermissionCatalogue => {
      const me = (b.me ?? {}) as Json;
      return {
        keys: asArray<unknown>(b.keys)
          .map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? (x as Json).key : null))
          .filter((x): x is string => typeof x === 'string'),
        staffRanks: asArray<Json>(b.staffRanks).map(readRank),
        jobs: asArray<Json>(b.jobs).map(readJob),
        gangs: asArray<Json>(b.gangs).map(readGang),
        me: { rankId: typeof me.rankId === 'string' ? me.rankId : null, level: num(me.level), owner: Boolean(me.owner) },
      };
    }),
  saveStaffRank: (rankId: string, permissions: string[], reason: string) =>
    apiRequest<Json>('PUT', `/api/admin/staff-ranks/${enc(rankId)}`, { permissions, reason }),

  saveJob: (job: JobDef, reason: string) =>
    apiRequest<Json>('PUT', `/api/admin/jobs/${enc(job.jobId)}`, { grades: job.grades, units: job.units, reason }),

  saveGang: (gang: GangDef, reason: string) =>
    apiRequest<Json>('PUT', `/api/admin/gangs/${enc(gang.gangId)}`, { grades: gang.grades, reason }),
};

// ─── Discord role mappings and the item catalogue (sections 10.7, 10.8) ─────

export const MAPPING_TYPES = [
  'staff_rank',
  'staff_function',
  'job_grade',
  'job_unit',
  'gang_grade',
  'modifier',
  'record',
  'gate',
  'licence',
  'entitlement',
  'character_slots',
  'badge',
  'ignore',
] as const;
export type MappingType = (typeof MAPPING_TYPES)[number];

export interface RoleMappingRow {
  discordRoleId: string | null;
  discordRoleName: string;
  mapped: boolean;
  type: MappingType | null;
  target: Record<string, unknown> | null;
}

export interface RoleMappingView {
  roles: RoleMappingRow[];
  /** Mappings whose Discord role no longer exists (or has no id yet). */
  missing: RoleMappingRow[];
  /** False when the bot can't read the server's roles. */
  rolesAvailable: boolean;
}

const readMappingRow = (r: Json, mapped?: boolean): RoleMappingRow => ({
  discordRoleId: r.discordRoleId == null ? null : String(r.discordRoleId),
  discordRoleName: String(r.discordRoleName ?? ''),
  mapped: mapped ?? Boolean(r.mapped),
  type: (MAPPING_TYPES as readonly string[]).includes(String(r.type)) ? (r.type as MappingType) : null,
  target: r.target && typeof r.target === 'object' ? (r.target as Record<string, unknown>) : null,
});

export interface CatalogueItem {
  itemId: string;
  label: string;
  labelAr: string;
  category: string;
  stackable: boolean;
  maxStack: number;
  unique: boolean;
  usable: boolean;
  starter: boolean;
  active: boolean;
}

const readItem = (i: Json): CatalogueItem => ({
  itemId: String(i.itemId ?? ''),
  label: String(i.label ?? ''),
  labelAr: String(i.labelAr ?? ''),
  category: String(i.category ?? ''),
  stackable: Boolean(i.stackable),
  maxStack: num(i.maxStack, 1),
  unique: Boolean(i.unique),
  usable: Boolean(i.usable),
  starter: Boolean(i.starter),
  active: i.active !== false,
});

export const configApi = {
  mappings: async () =>
    map(await apiRequest<Json>('GET', '/api/admin/role-mappings'), (b): RoleMappingView => ({
      roles: asArray<Json>(b.roles).map((r) => readMappingRow(r)),
      missing: asArray<Json>(b.missing).map((r) => readMappingRow(r, true)),
      rolesAvailable: b.rolesAvailable !== false,
    })),

  saveMapping: (discordRoleId: string, input: { type: MappingType; target: Record<string, unknown>; reason: string }) =>
    apiRequest<Json>('PUT', `/api/admin/role-mappings/${enc(discordRoleId)}`, input),

  /** Every signed-in member re-reads their Discord roles on their next request. */
  resync: () => apiRequest<{ sessions?: number }>('POST', '/api/admin/role-mappings/resync', {}),

  items: async () =>
    map(await apiRequest<Json>('GET', '/api/admin/items'), (b) =>
      asArray<Json>(b.items).map(readItem).sort((a, z) => a.category.localeCompare(z.category) || a.itemId.localeCompare(z.itemId))
    ),

  saveItem: (item: CatalogueItem, reason: string) => {
    const { itemId, ...fields } = item;
    return apiRequest<Json>('PUT', `/api/admin/items/${enc(itemId)}`, { ...fields, reason });
  },
};

// ─── Rosters: a job's or gang's members, for staff and bosses ───────────────

export type GroupKind = 'job' | 'gang';

export interface ManagedGroup {
  id: string;
  label: string;
  labelAr?: string;
  /** Only grades lower than this can be set; null means any grade. */
  below: number | null;
}

const readManaged = (idKey: 'jobId' | 'gangId') => (g: Json): ManagedGroup => ({
  id: String(g[idKey] ?? ''),
  label: String(g.label ?? g[idKey] ?? ''),
  labelAr: typeof g.labelAr === 'string' ? g.labelAr : undefined,
  below: typeof g.below === 'number' ? g.below : null,
});

export const rosterApi = {
  /** The jobs and gangs the active character can manage. */
  managed: async (citizenId?: string) =>
    map(await apiRequest<Json>('GET', '/api/me/managed', undefined, citizenId), (b) => ({
      jobs: asArray<Json>(b.jobs).map(readManaged('jobId')),
      gangs: asArray<Json>(b.gangs).map(readManaged('gangId')),
    })),

  members: async (kind: GroupKind, id: string, citizenId?: string) =>
    map(await apiRequest<Json>('GET', `/api/${kind}s/${enc(id)}/members`, undefined, citizenId), (b) => ({
      grades: asArray<Json>(((b[kind] ?? {}) as Json).grades).map(readGrade).sort((a, z) => a.grade - z.grade),
      members: asArray<Json>(b.items).map((c) => readCharacter(c)),
    })),

  /** Hire, promote or demote (grade), or fire (grade null). */
  setMember: (kind: GroupKind, id: string, target: string, input: { grade: number | null; reason: string }, citizenId?: string) =>
    apiRequest<Json>('POST', `/api/${kind}s/${enc(id)}/members/${enc(target)}`, input, citizenId),
};
