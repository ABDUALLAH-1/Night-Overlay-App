import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/i18n';
import {
  MAPPING_TYPES,
  configApi,
  rolesApi,
  type MappingType,
  type PermissionCatalogue,
  type RoleMappingRow,
} from '@/lib/adminApi';
import { LoadState, Pill, failureText, useApi, useLocalLabel } from '../common';

const SELECT = 'h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground';

/** One line for what a mapping gives, e.g. `job_grade · police 3`. */
export function describeTarget(type: MappingType | null, target: Record<string, unknown> | null): string {
  if (!type) return '';
  if (!target || Object.keys(target).length === 0) return type;
  const t = target;
  const parts: Record<string, string | undefined> = {
    staff_rank: String(t.rankId ?? ''),
    job_grade: `${t.jobId ?? ''} ${t.grade ?? ''}`,
    job_unit: `${t.jobId ?? t.jobCategory ?? ''} / ${t.unitId ?? ''}${t.lead ? ' ★' : ''}`,
    gang_grade: `${t.gangId ?? ''} ${t.grade ?? ''}`,
    badge: String(t.badge ?? ''),
    licence: String(t.licence ?? ''),
    gate: String(t.gate ?? ''),
    character_slots: String(t.slots ?? ''),
  };
  return `${type} · ${parts[type] ?? JSON.stringify(t)}`;
}

/**
 * Discord role mapping: every role on the Discord server next to what it gives
 * in the app. Changes take effect on each member's next role check, or for
 * everyone at once with Re-sync.
 */
export function MappingsSection() {
  const { t } = useTranslation();
  const view = useApi(() => configApi.mappings(), []);
  const catalogue = useApi(() => rolesApi.catalogue(), []);
  const [filter, setFilter] = useState('');
  const [unmappedOnly, setUnmappedOnly] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [resync, setResync] = useState<{ ok: boolean; text: string } | null>(null);

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (view.data?.roles ?? []).filter(
      (r) => (!unmappedOnly || !r.mapped) && (!q || r.discordRoleName.toLowerCase().includes(q))
    );
  }, [view.data, filter, unmappedOnly]);

  const doResync = async () => {
    const res = await configApi.resync();
    setResync(
      res.ok
        ? { ok: true, text: t('admin.map_resynced', { count: res.data.sessions ?? 0 }) }
        : { ok: false, text: failureText(t, res) }
    );
  };

  return (
    <LoadState loading={view.loading && !view.data} error={view.error} onRetry={view.reload}>
      <div className="flex flex-col gap-3">
        {view.data && !view.data.rolesAvailable && (
          <p className="text-xs text-amber-400">{t('admin.map_roles_unavailable')}</p>
        )}
        <div className="flex flex-wrap gap-2 items-center">
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('admin.map_search')}
            className="h-8 text-xs w-56"
          />
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={unmappedOnly} onChange={(e) => setUnmappedOnly(e.target.checked)} />
            {t('admin.map_unmapped_only', { count: (view.data?.roles ?? []).filter((r) => !r.mapped).length })}
          </label>
          <Button size="sm" variant="outline" className="h-8 text-xs ms-auto" onClick={() => void doResync()}>
            <RefreshCw className="size-3.5" /> {t('admin.map_resync')}
          </Button>
          {resync && <span className={`text-xs ${resync.ok ? 'text-emerald-400' : 'text-destructive'}`}>{resync.text}</span>}
        </div>

        <table className="w-full text-xs">
          <thead className="text-muted-foreground text-left">
            <tr className="border-b border-border">
              <th className="py-2 font-medium">{t('admin.map_role')}</th>
              <th className="py-2 font-medium">{t('admin.map_gives')}</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <MappingRow
                key={r.discordRoleId ?? r.discordRoleName}
                row={r}
                open={editing === r.discordRoleId}
                onToggle={() => setEditing(editing === r.discordRoleId ? null : r.discordRoleId)}
                catalogue={catalogue.data}
                onSaved={() => {
                  setEditing(null);
                  void view.reload();
                }}
              />
            ))}
          </tbody>
        </table>

        {(view.data?.missing.length ?? 0) > 0 && (
          <section className="flex flex-col gap-1">
            <p className="text-xs font-semibold text-amber-400">{t('admin.map_missing')}</p>
            <ul className="text-xs text-muted-foreground">
              {view.data!.missing.map((m, i) => (
                <li key={i}>
                  {m.discordRoleName} · {describeTarget(m.type, m.target)}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </LoadState>
  );
}

function MappingRow({
  row,
  open,
  onToggle,
  catalogue,
  onSaved,
}: {
  row: RoleMappingRow;
  open: boolean;
  onToggle: () => void;
  catalogue: PermissionCatalogue | null;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <tr className="border-b border-border/40">
        <td className="py-2 pr-2 text-foreground">{row.discordRoleName}</td>
        <td className="py-2 pr-2">
          {row.mapped ? (
            <span className="font-mono">{describeTarget(row.type, row.target)}</span>
          ) : (
            <Pill color="#f59e0b">{t('admin.map_unmapped')}</Pill>
          )}
        </td>
        <td className="py-2 text-right">
          {row.discordRoleId && (
            <Button size="sm" variant={open ? 'secondary' : 'ghost'} className="h-7 text-xs" onClick={onToggle}>
              {t('admin.map_edit')}
            </Button>
          )}
        </td>
      </tr>
      {open && row.discordRoleId && (
        <tr>
          <td colSpan={3} className="pb-3">
            <MappingForm roleId={row.discordRoleId} row={row} catalogue={catalogue} onSaved={onSaved} />
          </td>
        </tr>
      )}
    </>
  );
}

/** Fields shown as selects; every other type edits its target as JSON. */
const STRUCTURED: MappingType[] = ['staff_rank', 'job_grade', 'job_unit', 'gang_grade', 'ignore'];

function MappingForm({
  roleId,
  row,
  catalogue,
  onSaved,
}: {
  roleId: string;
  row: RoleMappingRow;
  catalogue: PermissionCatalogue | null;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const [type, setType] = useState<MappingType>(row.type ?? 'ignore');
  const [target, setTarget] = useState<Record<string, unknown>>(row.target ?? {});
  const [json, setJson] = useState(JSON.stringify(row.target ?? {}));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const structured = STRUCTURED.includes(type);
  let parsed: Record<string, unknown> | null = null;
  if (structured) parsed = type === 'ignore' ? {} : target;
  else {
    try {
      const v = JSON.parse(json || '{}');
      parsed = v && typeof v === 'object' && !Array.isArray(v) ? v : null;
    } catch {
      parsed = null;
    }
  }
  const set = (k: string, v: unknown) => setTarget((prev) => ({ ...prev, [k]: v }));
  const job = catalogue?.jobs.find((j) => j.jobId === target.jobId);
  const gang = catalogue?.gangs.find((g) => g.gangId === target.gangId);

  const submit = async () => {
    if (!parsed) return;
    setBusy(true);
    const res = await configApi.saveMapping(roleId, { type, target: parsed, reason: reason.trim() });
    setBusy(false);
    if (res.ok) onSaved();
    else setResult({ ok: false, text: failureText(t, res) });
  };

  return (
    <form
      className="flex flex-col gap-2 p-3 rounded-lg border border-border bg-muted/20"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-wrap gap-2 items-center">
        <select
          aria-label={t('admin.map_type')}
          value={type}
          onChange={(e) => {
            setType(e.target.value as MappingType);
            setTarget({});
            setJson('{}');
          }}
          className={SELECT}
        >
          {MAPPING_TYPES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        {type === 'staff_rank' && (
          <select aria-label="rank" value={String(target.rankId ?? '')} onChange={(e) => set('rankId', e.target.value)} className={SELECT}>
            <option value="" disabled>
              —
            </option>
            {(catalogue?.staffRanks ?? []).map((r) => (
              <option key={r.rankId} value={r.rankId}>
                {label(r)}
              </option>
            ))}
          </select>
        )}

        {(type === 'job_grade' || type === 'job_unit') && (
          <select
            aria-label={t('admin.player_job')}
            value={String(target.jobId ?? '')}
            onChange={(e) => setTarget({ jobId: e.target.value })}
            className={SELECT}
          >
            <option value="" disabled>
              —
            </option>
            {(catalogue?.jobs ?? []).map((j) => (
              <option key={j.jobId} value={j.jobId}>
                {label(j)}
              </option>
            ))}
          </select>
        )}
        {type === 'job_grade' && job && (
          <select aria-label={t('admin.char_grade')} value={String(target.grade ?? '')} onChange={(e) => set('grade', Number(e.target.value))} className={SELECT}>
            <option value="" disabled>
              —
            </option>
            {job.grades.map((g) => (
              <option key={g.grade} value={g.grade}>
                {label(g)}
              </option>
            ))}
          </select>
        )}
        {type === 'job_unit' && job && (
          <>
            <select aria-label={t('admin.dept_units')} value={String(target.unitId ?? '')} onChange={(e) => set('unitId', e.target.value)} className={SELECT}>
              <option value="" disabled>
                —
              </option>
              {job.units.map((u) => (
                <option key={u.unitId} value={u.unitId}>
                  {label(u)}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={target.lead === true} onChange={(e) => set('lead', e.target.checked)} />
              {t('admin.roles_unit_lead')}
            </label>
          </>
        )}

        {type === 'gang_grade' && (
          <>
            <select
              aria-label={t('admin.player_gang')}
              value={String(target.gangId ?? '')}
              onChange={(e) => setTarget({ gangId: e.target.value })}
              className={SELECT}
            >
              <option value="" disabled>
                —
              </option>
              {(catalogue?.gangs ?? []).map((g) => (
                <option key={g.gangId} value={g.gangId}>
                  {label(g)}
                </option>
              ))}
            </select>
            {gang && (
              <select aria-label={t('admin.char_grade')} value={String(target.grade ?? '')} onChange={(e) => set('grade', Number(e.target.value))} className={SELECT}>
                <option value="" disabled>
                  —
                </option>
                {gang.grades.map((g) => (
                  <option key={g.grade} value={g.grade}>
                    {label(g)}
                  </option>
                ))}
              </select>
            )}
          </>
        )}
      </div>

      {!structured && (
        <textarea
          aria-label={t('admin.map_target_json')}
          value={json}
          onChange={(e) => setJson(e.target.value)}
          rows={2}
          className="w-full rounded-md border border-border bg-card p-2 font-mono text-xs text-foreground"
        />
      )}
      {!structured && !parsed && <p className="text-xs text-destructive">{t('admin.map_bad_json')}</p>}

      <div className="flex flex-wrap gap-2 items-center">
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t('admin.reason')}
          className="h-8 text-xs flex-1 min-w-[200px]"
        />
        <Button type="submit" size="sm" className="h-8 text-xs" disabled={busy || !parsed || reason.trim().length < 3}>
          {t('admin.confirm')}
        </Button>
        {result && <span className="text-xs text-destructive">{result.text}</span>}
      </div>
    </form>
  );
}
