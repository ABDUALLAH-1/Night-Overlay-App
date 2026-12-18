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

export interface PermissionState {
  /** Keys as the server sent them, e.g. `admin.dashboard`, `police.*`, `*`. */
  permissions: readonly string[];
  staffRank: StaffRank | null;
  badges: readonly string[];
  /** The character the keys were computed for, if any. */
  citizenId: string | null;
}

const EMPTY: PermissionState = { permissions: [], staffRank: null, badges: [], citizenId: null };

/**
 * True when `granted` holds `key` itself, `*`, or a wildcard over one of its
 * prefixes (`admin.*` covers `admin.players.view`).
 */
export function hasPermission(granted: readonly string[], key: string): boolean {
  if (granted.includes('*') || granted.includes(key)) return true;
  const parts = key.split('.');
  for (let i = parts.length - 1; i > 0; i--) {
    if (granted.includes(`${parts.slice(0, i).join('.')}.*`)) return true;
  }
  return false;
}

/** Reads the permission fields of an account answer, ignoring anything malformed. */
export function readPermissionFields(source: unknown): Omit<PermissionState, 'citizenId'> {
  const src = (source ?? {}) as Record<string, unknown>;
  const permissions = Array.isArray(src.permissions)
    ? src.permissions.filter((k): k is string => typeof k === 'string' && k.length > 0)
    : [];
  const badges = Array.isArray(src.badges) ? src.badges.filter((b): b is string => typeof b === 'string') : [];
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
  return { permissions, staffRank, badges };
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
  can: (key: string) => hasPermission(state.permissions, key),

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
  const can = useMemo(() => (key: string) => hasPermission(current.permissions, key), [current.permissions]);
  return { ...current, can };
}
