/**
 * Permissions in the app (docs/ROLES-PERMISSIONS.md, sections 2 and 6).
 *
 * The server computes the effective permission keys (staff rank + the active
 * character's job, units and gang + licences + overrides, minus denies) and
 * sends them with GET /api/auth/me. The app uses them only to show or hide
 * things; every route checks again on the server.
 */
import { useMemo, useSyncExternalStore } from 'react';

export interface StaffRank {
  rankId: string;
  label: string;
  labelAr?: string;
  level: number;
}

export interface DiscordGroup {
  kind: 'job' | 'gang';
  id: string;
  label: string;
  labelAr?: string;
  grade: number;
  gradeLabel?: string;
  gradeLabelAr?: string;
}

export interface PermissionState {
  /** Keys as the server sent them, e.g. `admin.dashboard`, `police.*`, `*`. */
  permissions: readonly string[];
  /** Keys the server says are denied (suspension, vacation, fired). A deny always wins. */
  deny: readonly string[];
  staffRank: StaffRank | null;
  badges: readonly string[];
  licences: readonly string[];
  records: Readonly<Record<string, number>>;
  /** Grades the Discord roles give, `{ police: 1 }`, and the same for gangs. */
  discordJobs: Readonly<Record<string, number>>;
  discordGangs: Readonly<Record<string, number>>;
  /** Which of the player's characters holds each one: `{ 'job:police': '1234' }`. */
  roleCharacters: Readonly<Record<string, string>>;
  /** The same jobs and gangs with their names and grade names (Backend #31 `discordGroups`). */
  discordGroups: readonly DiscordGroup[];
  /** How many characters the account may have (1 or 2). */
  characterSlots: number;
  /** The character the keys were computed for, if any. */
  citizenId: string | null;
}

/** The persona screen has two places; a server that sends no number means two. */
export const MAX_CHARACTER_SLOTS = 2;
const readSlots = (v: unknown) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 ? Math.min(v, MAX_CHARACTER_SLOTS) : MAX_CHARACTER_SLOTS;

const EMPTY: PermissionState = {
  permissions: [],
  deny: [],
  staffRank: null,
  badges: [],
  licences: [],
  records: {},
  discordJobs: {},
  discordGangs: {},
  roleCharacters: {},
  discordGroups: [],
  characterSlots: MAX_CHARACTER_SLOTS,
  citizenId: null,
};

/**
 * True when `keys` holds `key` itself, `*`, or a wildcard over one of its
 * prefixes (`admin.*` covers `admin.players.view`).
 */
export function matchesKey(keys: readonly string[], key: string): boolean {
  if (keys.includes('*') || keys.includes(key)) return true;
  const parts = key.split('.');
  for (let i = parts.length - 1; i > 0; i--) {
    if (keys.includes(`${parts.slice(0, i).join('.')}.*`)) return true;
  }
  return false;
}

/** Granted and not denied (an explicit deny always wins, as on the server). */
export function hasPermission(granted: readonly string[], key: string, deny: readonly string[] = []): boolean {
  return matchesKey(granted, key) && !matchesKey(deny, key);
}

/** Reads the permission fields of an account answer, ignoring anything malformed. */
function readGroups(value: unknown): DiscordGroup[] {
  if (!Array.isArray(value)) return [];
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  return value.flatMap((g): DiscordGroup[] => {
    const o = (g ?? {}) as Record<string, unknown>;
    if ((o.kind !== 'job' && o.kind !== 'gang') || typeof o.id !== 'string') return [];
    return [{
      kind: o.kind,
      id: o.id,
      label: str(o.label) ?? o.id,
      labelAr: str(o.labelAr),
      grade: typeof o.grade === 'number' ? o.grade : 0,
      gradeLabel: str(o.gradeLabel),
      gradeLabelAr: str(o.gradeLabelAr),
    }];
  });
}

export function readPermissionFields(source: unknown): Omit<PermissionState, 'citizenId'> {
  const src = (source ?? {}) as Record<string, unknown>;
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string' && k.length > 0) : [];
  const permissions = strings(src.permissions);
  const deny = strings(src.deny);
  const badges = strings(src.badges);
  const licences = strings(src.licences);
  const numbers = (v: unknown) => {
    const out: Record<string, number> = {};
    if (v && typeof v === 'object') {
      for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (typeof n === 'number' && Number.isFinite(n)) out[k] = n;
    }
    return out;
  };
  const records = numbers(src.records);
  const roleCharacters: Record<string, string> = {};
  if (src.roleCharacters && typeof src.roleCharacters === 'object') {
    for (const [k, v] of Object.entries(src.roleCharacters as Record<string, unknown>)) if (typeof v === 'string') roleCharacters[k] = v;
  }
  const rank = src.staffRank as Record<string, unknown> | string | null | undefined;
  let staffRank: StaffRank | null = null;
  if (typeof rank === 'string' && rank) staffRank = { rankId: rank, label: rank, level: 0 };
  else if (rank && typeof rank === 'object' && typeof rank.rankId === 'string') {
    staffRank = {
      rankId: rank.rankId,
      label: typeof rank.label === 'string' ? rank.label : rank.rankId,
      labelAr: typeof rank.labelAr === 'string' ? rank.labelAr : undefined,
      level: typeof rank.level === 'number' ? rank.level : 0,
    };
  }
  return {
    permissions,
    deny,
    staffRank,
    badges,
    licences,
    records,
    discordJobs: numbers(src.discordJobs),
    discordGangs: numbers(src.discordGangs),
    roleCharacters,
    discordGroups: readGroups(src.discordGroups),
    characterSlots: readSlots(src.characterSlots),
  };
}

let state: PermissionState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
let refreshSeq = 0;

export const permissionStore = {
  get: () => state,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  can: (key: string) => hasPermission(state.permissions, key, state.deny),
  /** A Discord modifier (Jail, a suspension) takes this away, whatever else is granted. */
  denies: (key: string) => matchesKey(state.deny, key),

  /** From the account answer at sign-in (account-level keys). */
  setFromAccount(account: unknown, citizenId: string | null = null) {
    state = { ...readPermissionFields(account), citizenId };
    emit();
  },

  /** Asks the server again, for the active character's job and gang keys. */
  async refresh(citizenId?: string | null): Promise<void> {
    const seq = ++refreshSeq;
    const query = citizenId ? `?citizenId=${encodeURIComponent(citizenId)}` : '';
    try {
      const res = await fetch(`/api/auth/me${query}`);
      if (!res.ok) return;
      const body = (await res.json().catch(() => null)) as { account?: unknown } | null;
      if (seq !== refreshSeq || !body?.account) return;
      permissionStore.setFromAccount(body.account, citizenId ?? null);
    } catch {
      // Offline: keep the last keys; the server refuses anything they don't allow.
    }
  },

  clear() {
    refreshSeq++;
    state = EMPTY;
    emit();
  },
};

/** The current keys, re-rendering when they change. */
export function usePermissions() {
  const current = useSyncExternalStore(permissionStore.subscribe, permissionStore.get, permissionStore.get);
  const can = useMemo(
    () => (key: string) => hasPermission(current.permissions, key, current.deny),
    [current.permissions, current.deny]
  );
  return { ...current, can };
}
