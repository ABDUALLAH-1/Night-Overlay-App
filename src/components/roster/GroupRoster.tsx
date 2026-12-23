import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/i18n';
import { rosterApi, type GradeDef, type GroupKind } from '@/lib/adminApi';
import { LoadState, Pill, failureText, useApi, useLocalLabel } from '@/components/admin/common';

const SELECT = 'h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground';
const FIRE = 'fire';

/**
 * A job's or gang's roster with hire, promote, demote and fire. `below` limits
 * the grades a boss can set; the server checks every change.
 */
export function GroupRoster({ kind, id, below, citizenId }: { kind: GroupKind; id: string; below?: number | null; citizenId?: string }) {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const { data, error, loading, reload } = useApi(() => rosterApi.members(kind, id, citizenId), [kind, id, citizenId]);
  const grades = data?.grades ?? [];
  const settable = grades.filter((g) => below === undefined || below === null || g.grade < below);
  const gradeName = (g: number) => {
    const row = grades.find((x) => x.grade === g);
    return row ? label(row) : String(g);
  };

  return (
    <LoadState loading={loading && !data} error={error} onRetry={reload}>
      <div className="flex flex-col gap-3">
        {data && <ChangeForm key={settable.length} kind={kind} id={id} actor={citizenId} grades={settable} onDone={reload} />}
        {(data?.members.length ?? 0) === 0 ? (
          <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>
        ) : (
          <table className="w-full text-xs">
            <thead className="text-muted-foreground text-left">
              <tr className="border-b border-border">
                <th className="py-2 font-medium">{t('admin.dept_member')}</th>
                <th className="py-2 font-medium">{t('admin.char_grade')}</th>
                {kind === 'job' && <th className="py-2 font-medium">{t('admin.dept_units')}</th>}
              </tr>
            </thead>
            <tbody>
              {[...(data?.members ?? [])]
                .sort((a, b) => (b[kind]?.grade ?? 0) - (a[kind]?.grade ?? 0))
                .map((m) => (
                  <tr key={m.citizenId} className="border-b border-border/40">
                    <td className="py-2 pr-2">
                      <span className="font-medium text-foreground">{m.name}</span>{' '}
                      <span className="font-mono text-muted-foreground">#{m.citizenId}</span>
                    </td>
                    <td className="py-2 pr-2">
                      {m[kind]?.gradeLabel || gradeName(m[kind]?.grade ?? 0)}
                      {m[kind]?.source === 'discord' && <Pill>{t('admin.char_from_discord')}</Pill>}
                    </td>
                    {kind === 'job' && (
                    <td className="py-2">
                      <div className="flex flex-wrap gap-1">
                        {(m.job?.units ?? []).map((u) => (
                          <Pill key={u}>{u}</Pill>
                        ))}
                      </div>
                    </td>
                    )}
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
function ChangeForm({
  kind,
  id,
  actor,
  grades,
  onDone,
}: {
  kind: GroupKind;
  id: string;
  actor?: string;
  grades: GradeDef[];
  onDone: () => void;
}) {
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
    const change = { grade: grade === FIRE ? null : Number(grade), reason: reason.trim() };
    const res = await rosterApi.setMember(kind, id, citizenId, change, actor);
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
        <option value={FIRE}>{t(kind === 'job' ? 'admin.dept_fire' : 'admin.gang_remove')}</option>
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
