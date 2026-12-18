import type { GangDef, JobDef, StaffRankDef } from '@/lib/adminApi';

/** One column of the permission matrix: a staff rank, job grade, unit or gang grade. */
export interface MatrixColumn {
  id: string;
  label: string;
  labelAr?: string;
  sub?: string;
  color?: string;
  /** The column's own keys (what Save sends). */
  keys: ReadonlySet<string>;
  /** Keys it gets from elsewhere (lower staff ranks); shown dimmed, not editable here. */
  inherited?: ReadonlySet<string>;
  /** Shown but not editable (a rank at or above the editor's own, or the Owner). */
  locked: boolean;
}

export interface Editor {
  /** Staff level of the person editing. */
  level: number;
  /** The editor holds `*` (the Owner). */
  all: boolean;
  /** Whether the editor holds a key (no granting keys you don't hold). */
  can: (key: string) => boolean;
}

/** Staff ranks lowest first; each inherits every key of the ranks below it. */
export function staffColumns(ranks: readonly StaffRankDef[], editor: Editor): MatrixColumn[] {
  const sorted = [...ranks].sort((a, b) => a.level - b.level);
  const below = new Set<string>();
  return sorted.map((r) => {
    const col: MatrixColumn = {
      id: r.rankId,
      label: r.label,
      labelAr: r.labelAr,
      sub: String(r.level),
      color: r.color,
      keys: new Set(r.permissions),
      inherited: new Set(below),
      // The Owner's `*` is never editable, so the Owner can't be locked out.
      locked:
        r.permissions.includes('*') ||
        (!editor.all && (r.level >= editor.level || !editor.can('admin.roles.edit'))),
    };
    for (const key of r.permissions) below.add(key);
    return col;
  });
}

/** A job's grades (lowest first), then each unit and its lead. */
export function jobColumns(job: JobDef, editor: Editor): MatrixColumn[] {
  const locked = !editor.all && !editor.can('admin.jobs.edit');
  return [
    ...job.grades.map((g) => ({
      id: `grade:${g.id}`,
      label: g.label,
      labelAr: g.labelAr,
      sub: g.isBoss ? 'boss' : String(g.grade),
      keys: new Set(g.permissions),
      locked,
    })),
    ...job.units.flatMap((u) => [
      { id: `unit:${u.unitId}`, label: u.label, labelAr: u.labelAr, sub: 'unit', keys: new Set(u.permissions), locked },
      {
        id: `lead:${u.unitId}`,
        label: u.label,
        labelAr: u.labelAr,
        sub: 'lead',
        keys: new Set(u.leadPermissions),
        locked,
      },
    ]),
  ];
}

export function gangColumns(gang: GangDef, editor: Editor): MatrixColumn[] {
  const locked = !editor.all && !editor.can('admin.jobs.edit');
  return gang.grades.map((g) => ({
    id: `grade:${g.id}`,
    label: g.label,
    labelAr: g.labelAr,
    sub: g.isBoss ? 'boss' : String(g.grade),
    keys: new Set(g.permissions),
    locked,
  }));
}

/** Whether the editor may tick or untick this key in an unlocked column. */
export function canChangeKey(editor: Editor, key: string): boolean {
  return editor.all || editor.can(key);
}

/** A job with one column's keys replaced (columns are grade:, unit: or lead:). */
export function applyToJob(job: JobDef, columnId: string, keys: string[]): JobDef {
  const [kind, id] = splitId(columnId);
  if (kind === 'grade') return { ...job, grades: job.grades.map((g) => (g.id === id ? { ...g, permissions: keys } : g)) };
  if (kind === 'unit') return { ...job, units: job.units.map((u) => (u.unitId === id ? { ...u, permissions: keys } : u)) };
  if (kind === 'lead') return { ...job, units: job.units.map((u) => (u.unitId === id ? { ...u, leadPermissions: keys } : u)) };
  return job;
}

export function applyToGang(gang: GangDef, columnId: string, keys: string[]): GangDef {
  const [, id] = splitId(columnId);
  return { ...gang, grades: gang.grades.map((g) => (g.id === id ? { ...g, permissions: keys } : g)) };
}

function splitId(columnId: string): [string, string] {
  const i = columnId.indexOf(':');
  return [columnId.slice(0, i), columnId.slice(i + 1)];
}

/** Ticks one key in a column's draft (sorted, so saves are stable). */
export function toggleKey(keys: ReadonlySet<string>, key: string): string[] {
  const next = new Set(keys);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return [...next].sort();
}
