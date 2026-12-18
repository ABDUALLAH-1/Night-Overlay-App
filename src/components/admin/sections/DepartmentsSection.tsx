import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/i18n';
import { usePermissions } from '@/lib/permissions';
import { dashboardApi, rolesApi, type GradeDef } from '@/lib/adminApi';
import { LoadState, Pill, failureText, useApi, useLocalLabel } from '../common';

const SELECT = 'h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground';
const FIRE = 'fire';

/**
 * Departments: a job's roster, with hire, promote, demote and fire. Staff with
 * `jobs.assign.any` see every job; `jobs.assign.law_enforcement` sees police
 * jobs only. The server checks the grade rules and the Discord floor.
 */
export function DepartmentsSection() {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const { can } = usePermissions();
  const catalogue = useApi(() => rolesApi.catalogue(), []);
  const jobs = (catalogue.data?.jobs ?? []).filter(
    (j) => j.jobId !== 'unemployed' && (can('jobs.assign.any') || j.category === 'police')
  );
  const [picked, setPicked] = useState<string | null>(null);
  const jobId = picked ?? jobs[0]?.jobId ?? null;

  return (
    <LoadState loading={catalogue.loading && !catalogue.data} error={catalogue.error} onRetry={catalogue.reload}>
      <div className="flex flex-col gap-3">
        {jobs.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>
        ) : (
          <select
            aria-label={t('admin.roles_pick_job')}
            value={jobId ?? ''}
            onChange={(e) => setPicked(e.target.value)}
            className={`${SELECT} self-start`}
          >
            {jobs.map((j) => (
              <option key={j.jobId} value={j.jobId}>
                {label(j)}
              </option>
            ))}
          </select>
        )}
        {jobId && <Roster key={jobId} jobId={jobId} />}
      </div>
    </LoadState>
  );
}

function Roster({ jobId }: { jobId: string }) {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const { data, error, loading, reload } = useApi(() => dashboardApi.jobMembers(jobId), [jobId]);
  const grades = data?.grades ?? [];
  const gradeName = (g: number) => {
    const row = grades.find((x) => x.grade === g);
    return row ? label(row) : String(g);
  };

  return (
    <LoadState loading={loading && !data} error={error} onRetry={reload}>
      <div className="flex flex-col gap-3">
        {data && <ChangeForm key={grades.length} jobId={jobId} grades={grades} onDone={reload} />}
        {(data?.members.length ?? 0) === 0 ? (
          <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>
        ) : (
          <table className="w-full text-xs">
            <thead className="text-muted-foreground text-left">
              <tr className="border-b border-border">
                <th className="py-2 font-medium">{t('admin.dept_member')}</th>
                <th className="py-2 font-medium">{t('admin.char_grade')}</th>
                <th className="py-2 font-medium">{t('admin.dept_units')}</th>
              </tr>
            </thead>
            <tbody>
              {[...(data?.members ?? [])]
                .sort((a, b) => (b.job?.grade ?? 0) - (a.job?.grade ?? 0))
                .map((m) => (
                  <tr key={m.citizenId} className="border-b border-border/40">
                    <td className="py-2 pr-2">
                      <span className="font-medium text-foreground">{m.name}</span>{' '}
                      <span className="font-mono text-muted-foreground">#{m.citizenId}</span>
                    </td>
                    <td className="py-2 pr-2">
                      {m.job?.gradeLabel || gradeName(m.job?.grade ?? 0)}
                      {m.job?.source === 'discord' && <Pill>{t('admin.char_from_discord')}</Pill>}
                    </td>
                    <td className="py-2">
                      <div className="flex flex-wrap gap-1">
                        {(m.job?.units ?? []).map((u) => (
                          <Pill key={u}>{u}</Pill>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </div>
    </LoadState>
  );
}

/** Hire or change one member by citizen ID: a grade, or fire. */
function ChangeForm({ jobId, grades, onDone }: { jobId: string; grades: GradeDef[]; onDone: () => void }) {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const [citizenId, setCitizenId] = useState('');
  const [grade, setGrade] = useState<string>(grades[0] ? String(grades[0].grade) : '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const valid = /^\d{1,9}$/.test(citizenId) && grade !== '' && reason.trim().length >= 3;

  const submit = async () => {
    setBusy(true);
    const res = await dashboardApi.setJobMember(jobId, citizenId, {
      grade: grade === FIRE ? null : Number(grade),
      reason: reason.trim(),
    });
    setBusy(false);
    setResult(res.ok ? { ok: true, text: t('admin.done') } : { ok: false, text: failureText(t, res) });
    if (res.ok) {
      setCitizenId('');
      setReason('');
      onDone();
    }
  };

  return (
    <form
      className="flex flex-wrap gap-2 items-center p-3 rounded-lg border border-border bg-muted/20"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) void submit();
      }}
    >
      <Input
        value={citizenId}
        onChange={(e) => setCitizenId(e.target.value.replace(/\D/g, ''))}
        placeholder={t('admin.dept_citizen_id')}
        className="h-8 text-xs w-36"
        inputMode="numeric"
      />
      <select
        aria-label={t('admin.char_grade')}
        value={grade}
        onChange={(e) => setGrade(e.target.value)}
        className={SELECT}
      >
        {grades.map((g) => (
          <option key={g.grade} value={String(g.grade)}>
            {label(g)}
          </option>
        ))}
        <option value={FIRE}>{t('admin.dept_fire')}</option>
      </select>
      <Input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t('admin.reason')}
        className="h-8 text-xs flex-1 min-w-[180px]"
      />
      <Button type="submit" size="sm" className="h-8 text-xs" disabled={busy || !valid}>
        {t('admin.confirm')}
      </Button>
      {result && <span className={`text-xs ${result.ok ? 'text-emerald-400' : 'text-destructive'}`}>{result.text}</span>}
    </form>
  );
}
