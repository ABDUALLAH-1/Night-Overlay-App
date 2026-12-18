/**
 * Every permission key the dashboard offers (docs/ROLES-PERMISSIONS.md
 * section 6), grouped for the Roles & permissions page. Names live in the
 * translation files (`perm.<key with _>`, `perm_group.<id>`). Keys the server
 * lists that are not here still get a row, named by the key itself.
 */
import type { TranslationKey } from '@/i18n';

export interface PermissionKeyDef {
  key: string;
  /** Translation of the name; missing for keys only the server knows. */
  labelKey?: TranslationKey;
}

export interface PermissionGroup {
  id: string;
  labelKey: TranslationKey;
  keys: PermissionKeyDef[];
}

const k = (key: string): PermissionKeyDef => ({ key, labelKey: `perm.${key.replace(/\./g, '_')}` as TranslationKey });

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    id: 'dashboard',
    labelKey: 'perm_group.dashboard',
    keys: ['admin.dashboard', 'admin.players.view', 'admin.audit.view', 'admin.notes', 'admin.warn', 'admin.kick', 'admin.ban', 'admin.unban'].map(k),
  },
  {
    id: 'config',
    labelKey: 'perm_group.config',
    keys: ['admin.roles.edit', 'admin.mappings.edit', 'admin.jobs.edit', 'admin.items.edit'].map(k),
  },
  {
    id: 'characters',
    labelKey: 'perm_group.characters',
    keys: ['characters.edit', 'money.adjust'].map(k),
  },
  {
    id: 'jobs',
    labelKey: 'perm_group.jobs',
    keys: ['jobs.assign.any', 'jobs.assign.own', 'jobs.assign.law_enforcement', 'gang.manage', 'gang.stash'].map(k),
  },
  {
    id: 'items',
    labelKey: 'perm_group.items',
    keys: ['items.grant.any', 'items.remove.any', 'items.grant.basic', 'items.grant.medical', 'items.grant.police_equipment', 'items.grant.swat_equipment'].map(k),
  },
  {
    id: 'erlc',
    labelKey: 'perm_group.erlc',
    keys: ['server.command.basic', 'server.command.police', 'server.command.admin'].map(k),
  },
  {
    id: 'law',
    labelKey: 'perm_group.law',
    keys: ['police.powers', 'police.supervise', 'mdt.read', 'mdt.write', 'mdt.warrant.issue', 'mdt.warrant.approve', 'fines.issue', 'dispatch.console', 'ia.investigate'].map(k),
  },
  {
    id: 'departments',
    labelKey: 'perm_group.departments',
    keys: ['ems.powers', 'dot.powers', 'bank.manage', 'news.publish', 'news.draft', 'court.verdict', 'court.appeal'].map(k),
  },
  {
    id: 'other',
    labelKey: 'perm_group.other',
    keys: ['dev.tools', 'events.host', 'events.manage', 'applications.review', 'app.beta', 'priority.request'].map(k),
  },
];

const GROUP_BY_PREFIX: [string, string][] = [
  ['admin.roles', 'config'], ['admin.mappings', 'config'], ['admin.jobs', 'config'], ['admin.items', 'config'],
  ['admin.', 'dashboard'], ['characters.', 'characters'], ['money.', 'characters'],
  ['jobs.', 'jobs'], ['gang.', 'jobs'], ['items.', 'items'], ['server.', 'erlc'],
  ['police.', 'law'], ['mdt.', 'law'], ['fines.', 'law'], ['dispatch.', 'law'], ['ia.', 'law'],
  ['ems.', 'departments'], ['dot.', 'departments'], ['bank.', 'departments'], ['news.', 'departments'], ['court.', 'departments'],
];

function groupFor(key: string): string {
  return GROUP_BY_PREFIX.find(([prefix]) => key.startsWith(prefix))?.[1] ?? 'other';
}

/**
 * The listed groups plus every key the server knows or the data holds, each
 * in the group of its domain, so nothing stored or offered is hidden.
 */
export function groupsWithExtraKeys(found: Iterable<string>): PermissionGroup[] {
  const known = new Set(PERMISSION_GROUPS.flatMap((g) => g.keys.map((d) => d.key)));
  const extra = [...new Set(found)].filter((key) => key && key !== '*' && !known.has(key)).sort();
  if (extra.length === 0) return PERMISSION_GROUPS;
  return PERMISSION_GROUPS.map((g) => {
    const mine = extra.filter((key) => groupFor(key) === g.id);
    return mine.length ? { ...g, keys: [...g.keys, ...mine.map((key) => ({ key }))] } : g;
  });
}
