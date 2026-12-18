import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/i18n';
import { usePermissions } from '@/lib/permissions';
import { rolesApi, type GangDef, type JobDef, type StaffRankDef } from '@/lib/adminApi';
import { groupsWithExtraKeys } from '@/lib/permissionKeys';
import { LoadState, failureText, useApi, useLocalLabel } from '../common';
import { PermissionMatrix } from './PermissionMatrix';
import {
  applyToGang,
  applyToJob,
  canChangeKey,
  gangColumns,
  jobColumns,
  staffColumns,
  toggleKey,
  type Editor,
  type MatrixColumn,
} from './matrix';

type Tab = 'staff' | 'jobs' | 'gangs';

/**
 * Section 6: tick any permission key for every staff rank, job grade, unit
 * and gang grade. Changes are kept as a draft until Save, which needs a
 * reason (it goes to the audit log). The server refuses anything the editor
 * may not change.
 */
export function RolesSection() {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const { staffRank, can } = usePermissions();
  const [tab, setTab] = useState<Tab>('staff');
  const catalogue = useApi(() => rolesApi.catalogue(), []);
  const data = catalogue.data;
  // The server's view of the caller wins; the app's own keys are the fallback.
  const myLevel = data?.me.level ?? staffRank?.level ?? 0;
  const owner = data ? data.me.owner : can('*');
  const editor: Editor = useMemo(() => ({ level: myLevel, all: owner, can }), [myLevel, owner, can]);
  const savedRanks = data?.staffRanks ?? [];

  // Drafts: staff rank keys by rankId; one job and one gang at a time.
  const [rankDraft, setRankDraft] = useState<Record<string, string[]>>({});
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobDraft, setJobDraft] = useState<JobDef | null>(null);
  const [gangId, setGangId] = useState<string | null>(null);
  const [gangDraft, setGangDraft] = useState<GangDef | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const jobList = data?.jobs ?? [];
  const gangList = data?.gangs ?? [];
  const selectedJob = jobList.find((j) => j.jobId === (jobId ?? jobList.find((x) => x.jobId !== 'unemployed')?.jobId)) ?? null;
  const selectedGang = gangList.find((g) => g.gangId === (gangId ?? gangList[0]?.gangId)) ?? null;
  const job = jobDraft && jobDraft.jobId === selectedJob?.jobId ? jobDraft : selectedJob;
  const gang = gangDraft && gangDraft.gangId === selectedGang?.gangId ? gangDraft : selectedGang;

  const rankRows: StaffRankDef[] = savedRanks.map((r) => ({ ...r, permissions: rankDraft[r.rankId] ?? r.permissions }));

  // Columns for the current tab and their saved versions (for the dirty marks).
  let columns: MatrixColumn[] = [];
  let saved: MatrixColumn[] = [];
  if (tab === 'staff') {
    columns = staffColumns(rankRows, editor);
    saved = staffColumns(savedRanks, editor);
  } else if (tab === 'jobs' && job && selectedJob) {
    columns = jobColumns(job, editor);
    saved = jobColumns(selectedJob, editor);
  } else if (tab === 'gangs' && gang && selectedGang) {
    columns = gangColumns(gang, editor);
    saved = gangColumns(selectedGang, editor);
  }
  const savedById = new Map(saved.map((c) => [c.id, c]));
  const dirty = (columnId: string, key: string) => {
    const now = columns.find((c) => c.id === columnId);
    const was = savedById.get(columnId);
    return Boolean(now && was && now.keys.has(key) !== was.keys.has(key));
  };
  const changeCount = columns.reduce((n, c) => {
    const was = savedById.get(c.id);
    if (!was) return n;
    const all = new Set([...c.keys, ...was.keys]);
    return n + [...all].filter((k) => c.keys.has(k) !== was.keys.has(k)).length;
  }, 0);

  const allKeys = [
    ...(data?.keys ?? []),
    ...savedRanks.flatMap((r) => r.permissions),
    ...jobList.flatMap((j) => [...j.grades.flatMap((g) => g.permissions), ...j.units.flatMap((u) => [...u.permissions, ...u.leadPermissions])]),
    ...gangList.flatMap((g) => g.grades.flatMap((x) => x.permissions)),
  ];
  const groups = groupsWithExtraKeys(allKeys);

  const toggle = (columnId: string, key: string) => {
    setStatus(null);
    const col = columns.find((c) => c.id === columnId);
    if (!col || col.locked || !canChangeKey(editor, key)) return;
    const next = toggleKey(col.keys, key);
    if (tab === 'staff') setRankDraft((d) => ({ ...d, [columnId]: next }));
    if (tab === 'jobs' && job) setJobDraft(applyToJob(job, columnId, next));
    if (tab === 'gangs' && gang) setGangDraft(applyToGang(gang, columnId, next));
  };

  const discard = () => {
    if (tab === 'staff') setRankDraft({});
    if (tab === 'jobs') setJobDraft(null);
    if (tab === 'gangs') setGangDraft(null);
    setStatus(null);
  };

  const save = async () => {
    if (!reason.trim() || changeCount === 0) return;
    setBusy(true);
    let failure: string | null = null;
    if (tab === 'staff') {
      for (const r of savedRanks) {
        const draft = rankDraft[r.rankId];
        if (!draft) continue;
        const res = await rolesApi.saveStaffRank(r.rankId, draft, reason.trim());
        if (!res.ok) {
          failure = `${r.label}: ${failureText(t, res)}`;
          break;
        }
        setRankDraft((d) => {
          const { [r.rankId]: _done, ...rest } = d;
          return rest;
        });
      }
      await catalogue.reload();
    } else if (tab === 'jobs' && job) {
      const res = await rolesApi.saveJob(job, reason.trim());
      if (res.ok) setJobDraft(null);
      else failure = failureText(t, res);
      await catalogue.reload();
    } else if (tab === 'gangs' && gang) {
      const res = await rolesApi.saveGang(gang, reason.trim());
      if (res.ok) setGangDraft(null);
      else failure = failureText(t, res);
      await catalogue.reload();
    }
    setBusy(false);
    setStatus(failure ? { ok: false, text: t('admin.roles_save_failed', { error: failure }) } : { ok: true, text: t('admin.roles_saved') });
    if (!failure) setReason('');
  };

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    discard();
    setTab(next);
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">{t('admin.roles_hint')}</p>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 p-1 bg-muted/40 border border-border rounded-xl">
          {(['staff', 'jobs', 'gangs'] as const).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => switchTab(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                tab === id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {t(`admin.roles_tab_${id}`)}
            </button>
          ))}
        </div>
        {tab === 'jobs' && jobList.length > 0 && (
          <select
            aria-label={t('admin.roles_pick_job')}
            value={selectedJob?.jobId ?? ''}
            onChange={(e) => {
              setJobDraft(null);
              setJobId(e.target.value);
            }}
            className="h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground"
          >
            {jobList.map((j) => (
              <option key={j.jobId} value={j.jobId}>
                {label(j)}
              </option>
            ))}
          </select>
        )}
        {tab === 'gangs' && gangList.length > 0 && (
          <select
            aria-label={t('admin.roles_pick_gang')}
            value={selectedGang?.gangId ?? ''}
            onChange={(e) => {
              setGangDraft(null);
              setGangId(e.target.value);
            }}
            className="h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground"
          >
            {gangList.map((g) => (
              <option key={g.gangId} value={g.gangId}>
                {label(g)}
              </option>
            ))}
          </select>
        )}
        <Legend />
      </div>

      <LoadState loading={catalogue.loading && !data} error={catalogue.error} onRetry={catalogue.reload}>
        {columns.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>
        ) : (
          <PermissionMatrix
            columns={columns}
            groups={groups}
            canChange={(key) => canChangeKey(editor, key)}
            dirty={dirty}
            onToggle={toggle}
          />
        )}
      </LoadState>

      {(changeCount > 0 || status) && (
        <form
          className="flex flex-wrap items-center gap-2 p-3 rounded-xl border border-amber-400/30 bg-amber-500/5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {changeCount > 0 && (
            <>
              <span className="text-xs font-semibold text-amber-300">{t('admin.roles_unsaved', { count: changeCount })}</span>
              <Input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t('admin.roles_reason')}
                className="h-8 text-xs flex-1 min-w-[220px]"
              />
              <Button type="submit" size="sm" className="h-8 text-xs" disabled={busy || !reason.trim()}>
                {t('admin.roles_save')}
              </Button>
              <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={discard}>
                {t('admin.roles_discard')}
              </Button>
            </>
          )}
          {status && (
            <span className={`text-xs basis-full ${status.ok ? 'text-emerald-400' : 'text-destructive'}`}>{status.text}</span>
          )}
        </form>
      )}
    </div>
  );
}

function Legend() {
  const { t } = useTranslation();
  const box = 'size-3.5 rounded border inline-block align-middle me-1';
  return (
    <div className="ms-auto flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
      <span>
        <span className={`${box} bg-primary border-primary`} /> {t('admin.roles_legend_own')}
      </span>
      <span>
        <span className={`${box} bg-primary/15 border-primary/30`} /> {t('admin.roles_legend_inherited')}
      </span>
      <span>
        <span className={`${box} border-border opacity-50`} /> {t('admin.roles_legend_locked')}
      </span>
    </div>
  );
}
