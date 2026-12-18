import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/i18n';
import { usePermissions } from '@/lib/permissions';
import { dashboardApi, rolesApi, type PlayerCharacter } from '@/lib/adminApi';
import { failureText, useApi, useLocalLabel } from '../common';

type Mode = 'job' | 'gang' | 'money';
const NONE = '';
const SELECT = 'h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground';

/**
 * Staff actions on one character: set job, set gang (`jobs.assign.any`) and
 * adjust money (`money.adjust`). The server checks the keys, the grade and
 * the balance; this only collects the input and shows the answer.
 */
export function CharacterActions({ c, onDone }: { c: PlayerCharacter; onDone: () => void }) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const [mode, setMode] = useState<Mode | null>(null);
  const modes = (['job', 'gang', 'money'] as Mode[]).filter((m) => can(m === 'money' ? 'money.adjust' : 'jobs.assign.any'));
  if (modes.length === 0) return null;

  return (
    <div className="flex flex-col gap-2 pt-1">
      <div className="flex flex-wrap gap-1.5">
        {modes.map((m) => (
          <Button
            key={m}
            size="sm"
            variant={mode === m ? 'secondary' : 'outline'}
            className="h-7 text-xs"
            onClick={() => setMode(mode === m ? null : m)}
          >
            {t(`admin.char_set_${m}`)}
          </Button>
        ))}
      </div>
      {mode === 'money' && <MoneyForm c={c} onDone={onDone} onCancel={() => setMode(null)} />}
      {(mode === 'job' || mode === 'gang') && (
        <GroupForm key={mode} kind={mode} c={c} onDone={onDone} onCancel={() => setMode(null)} />
      )}
    </div>
  );
}

function useSubmit(onDone: () => void) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (call: () => Promise<{ ok: true } | { ok: false; status: number; error: string; message?: string }>) => {
    setBusy(true);
    const res = await call();
    setBusy(false);
    setResult(res.ok ? { ok: true, text: t('admin.done') } : { ok: false, text: failureText(t, res) });
    if (res.ok) onDone();
  };
  return { busy, result, run };
}

function FormShell({
  children,
  busy,
  canSubmit,
  result,
  onSubmit,
  onCancel,
}: {
  children: React.ReactNode;
  busy: boolean;
  canSubmit: boolean;
  result: { ok: boolean; text: string } | null;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <form
      className="flex flex-col gap-2 p-2 rounded-lg border border-border bg-muted/20"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="flex flex-wrap gap-2 items-center">{children}</div>
      <div className="flex gap-2 items-center">
        <Button type="submit" size="sm" className="h-7 text-xs" disabled={busy || !canSubmit}>
          {t('admin.confirm')}
        </Button>
        <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={onCancel}>
          {t('admin.cancel')}
        </Button>
        {result && <span className={`text-xs ${result.ok ? 'text-emerald-400' : 'text-destructive'}`}>{result.text}</span>}
      </div>
    </form>
  );
}

function GroupForm({
  kind,
  c,
  onDone,
  onCancel,
}: {
  kind: 'job' | 'gang';
  c: PlayerCharacter;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const { data } = useApi(() => rolesApi.catalogue(), []);
  const current = kind === 'job' ? c.job : c.gang;
  const [id, setId] = useState<string>(current?.name ?? NONE);
  const [grade, setGrade] = useState<number>(current?.grade ?? 0);
  const [reason, setReason] = useState('');
  const { busy, result, run } = useSubmit(onDone);

  const groups = (kind === 'job' ? data?.jobs.map((j) => ({ id: j.jobId, ...j })) : data?.gangs.map((g) => ({ id: g.gangId, ...g }))) ?? [];
  const selected = groups.find((g) => g.id === id);
  const grades = selected?.grades ?? [];

  return (
    <FormShell
      busy={busy}
      canSubmit={reason.trim().length >= 3 && (id === NONE || grades.some((g) => g.grade === grade))}
      result={result}
      onCancel={onCancel}
      onSubmit={() =>
        void run(() =>
          dashboardApi.assignGroup(c.citizenId, kind, { id: id === NONE ? null : id, grade, reason: reason.trim() })
        )
      }
    >
      <select
        aria-label={t(kind === 'job' ? 'admin.player_job' : 'admin.player_gang')}
        value={id}
        onChange={(e) => {
          setId(e.target.value);
          const next = groups.find((g) => g.id === e.target.value);
          setGrade(next?.grades[0]?.grade ?? 0);
        }}
        className={SELECT}
      >
        <option value={NONE}>{t(kind === 'job' ? 'admin.char_civilian' : 'admin.char_no_gang')}</option>
        {groups
          .filter((g) => g.id !== 'unemployed')
          .map((g) => (
            <option key={g.id} value={g.id}>
              {label(g)}
            </option>
          ))}
      </select>
      {id !== NONE && (
        <select aria-label={t('admin.char_grade')} value={grade} onChange={(e) => setGrade(Number(e.target.value))} className={SELECT}>
          {grades.map((g) => (
            <option key={g.grade} value={g.grade}>
              {label(g)}
            </option>
          ))}
        </select>
      )}
      <Input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t('admin.reason')}
        className="h-8 text-xs flex-1 min-w-[180px]"
      />
    </FormShell>
  );
}

function MoneyForm({ c, onDone, onCancel }: { c: PlayerCharacter; onDone: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const [account, setAccount] = useState<'cash' | 'bank'>('bank');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const { busy, result, run } = useSubmit(onDone);
  const value = Number(amount);
  const valid = /^-?\d+$/.test(amount) && value !== 0;

  return (
    <FormShell
      busy={busy}
      canSubmit={valid && reason.trim().length >= 3}
      result={result}
      onCancel={onCancel}
      onSubmit={() => void run(() => dashboardApi.adjustMoney(c.citizenId, { account, amount: value, reason: reason.trim() }))}
    >
      <select
        aria-label={t('admin.char_money_account')}
        value={account}
        onChange={(e) => setAccount(e.target.value === 'cash' ? 'cash' : 'bank')}
        className={SELECT}
      >
        <option value="bank">{t('admin.char_bank')}</option>
        <option value="cash">{t('admin.char_cash')}</option>
      </select>
      <Input
        value={amount}
        onChange={(e) => setAmount(e.target.value.replace(/[^\d-]/g, ''))}
        placeholder={t('admin.char_amount')}
        className="h-8 text-xs w-40"
        inputMode="numeric"
      />
      <Input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t('admin.reason')}
        className="h-8 text-xs flex-1 min-w-[180px]"
      />
    </FormShell>
  );
}
