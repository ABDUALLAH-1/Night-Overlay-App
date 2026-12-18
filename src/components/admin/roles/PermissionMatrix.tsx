import { Check, Lock } from 'lucide-react';
import { useTranslation } from '@/i18n';
import type { PermissionGroup } from '@/lib/permissionKeys';
import { useLocalLabel } from '../common';
import type { MatrixColumn } from './matrix';

/**
 * Permission keys (rows, grouped) against holders (columns). A cell is a
 * tick box: filled = the column has the key, dimmed = it gets it from a
 * lower rank, lock = this editor may not change it.
 */
export function PermissionMatrix({
  columns,
  groups,
  canChange,
  dirty,
  onToggle,
}: {
  columns: MatrixColumn[];
  groups: PermissionGroup[];
  canChange: (key: string) => boolean;
  dirty: (columnId: string, key: string) => boolean;
  onToggle: (columnId: string, key: string) => void;
}) {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const sub = (s?: string) =>
    s === 'boss' ? t('admin.roles_boss') : s === 'unit' ? t('admin.roles_unit') : s === 'lead' ? t('admin.roles_unit_lead') : s;

  return (
    <div className="overflow-auto border border-border rounded-xl max-h-[58vh]">
      <table className="text-xs border-separate border-spacing-0">
        <thead>
          <tr>
            <th className="sticky top-0 start-0 z-20 bg-card text-start font-medium text-muted-foreground px-3 py-2 border-b border-border min-w-[240px]">
              {t('admin.roles_permission')}
            </th>
            {columns.map((c) => (
              <th
                key={c.id}
                className="sticky top-0 z-10 bg-card px-2 py-2 border-b border-border font-medium text-foreground align-bottom min-w-[76px]"
              >
                <div className="flex flex-col items-center gap-0.5">
                  {c.color && <span className="size-2 rounded-full" style={{ background: c.color }} />}
                  <span className="text-center leading-tight">{label(c)}</span>
                  {c.sub && <span className="text-[10px] text-muted-foreground">{sub(c.sub)}</span>}
                  {c.locked && <Lock className="size-3 text-muted-foreground" />}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <GroupRows key={g.id} group={g} columns={columns} canChange={canChange} dirty={dirty} onToggle={onToggle} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GroupRows({
  group,
  columns,
  canChange,
  dirty,
  onToggle,
}: {
  group: PermissionGroup;
  columns: MatrixColumn[];
  canChange: (key: string) => boolean;
  dirty: (columnId: string, key: string) => boolean;
  onToggle: (columnId: string, key: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <tr>
        <td
          colSpan={columns.length + 1}
          className="sticky start-0 bg-muted/40 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground border-b border-border"
        >
          {t(group.labelKey)}
        </td>
      </tr>
      {group.keys.map((def) => {
        const changeable = canChange(def.key);
        return (
          <tr key={def.key} className="hover:bg-muted/20">
            <td className="sticky start-0 z-[1] bg-card px-3 py-1.5 border-b border-border/40">
              <div className="flex flex-col">
                <span className="text-foreground">{def.labelKey ? t(def.labelKey) : def.key}</span>
                <span className="font-mono text-[10px] text-muted-foreground">{def.key}</span>
              </div>
            </td>
            {columns.map((c) => {
              const own = c.keys.has('*') || c.keys.has(def.key);
              const inherited = !own && Boolean(c.inherited?.has(def.key) || c.inherited?.has('*'));
              const disabled = c.locked || !changeable;
              const changed = dirty(c.id, def.key);
              return (
                <td key={c.id} className="px-2 py-1 border-b border-border/40 text-center">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={own}
                    aria-label={`${def.key} · ${c.label}`}
                    disabled={disabled}
                    onClick={() => onToggle(c.id, def.key)}
                    className={`size-6 inline-flex items-center justify-center rounded-md border transition-colors ${
                      own
                        ? 'bg-primary border-primary text-primary-foreground'
                        : inherited
                          ? 'bg-primary/15 border-primary/30 text-primary/70'
                          : 'bg-transparent border-border text-transparent'
                    } ${disabled ? 'opacity-50 cursor-not-allowed' : 'hover:border-primary/70 cursor-pointer'} ${
                      changed ? 'ring-2 ring-amber-400/80 ring-offset-1 ring-offset-card' : ''
                    }`}
                  >
                    {(own || inherited) && <Check className="size-3.5" />}
                  </button>
                </td>
              );
            })}
          </tr>
        );
      })}
    </>
  );
}
