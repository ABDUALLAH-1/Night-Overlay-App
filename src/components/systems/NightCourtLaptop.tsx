import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Gavel } from 'lucide-react';
import { DepartmentWindow } from '@/components/department/DepartmentWindow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePolled } from '@/hooks/usePolled';
import { useTranslation, type TranslationKey } from '@/i18n';
import { courtApi, type CourtCase, type CourtCaseSummary, type CourtPerson, type CourtRole, type CourtWarrant } from '@/lib/court';
import type { DepartmentResult } from '@/lib/department';

const ERRORS: Record<string, TranslationKey> = {
  not_judge: 'court.not_judge',
  case_not_found: 'court.case_not_found',
  case_closed: 'court.case_closed',
  own_case: 'court.own_case',
  case_full: 'court.case_full',
  sentence_ended: 'court.sentence_ended',
  rank_too_high: 'court.rank_too_high',
  busy: 'court.busy',
  lawyer_not_found: 'court.lawyer_not_found',
  warrant_not_found: 'court.warrant_not_found',
};

const VERDICTS: Record<string, TranslationKey> = {
  sentence: 'court.verdict_sentence',
  jail_reduced: 'court.verdict_jail_reduced',
  jail_cancelled: 'court.verdict_jail_cancelled',
  fine_reduced: 'court.verdict_fine_reduced',
  fine_cancelled: 'court.verdict_fine_cancelled',
};

const FINE_STATUS: Record<string, TranslationKey> = {
  unpaid: 'court.fine_unpaid',
  paying: 'court.fine_paying',
  paid: 'court.fine_paid',
  void: 'court.fine_void',
};

const muted = 'text-[11px] text-muted-foreground';
const box = 'rounded-xl border border-border bg-muted/20 p-3 flex flex-col gap-1';
const date = (ms: number) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** A judge's action that cannot be taken back asks a second time. */
function ConfirmButton({ label, disabled, onConfirm }: { label: string; disabled?: boolean; onConfirm: () => void }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant={asking ? 'destructive' : 'outline'}
      disabled={disabled}
      onBlur={() => setAsking(false)}
      onClick={() => {
        if (asking) onConfirm();
        setAsking(!asking);
      }}
    >
      {asking ? t('common.confirm') : label}
    </Button>
  );
}

/** A new, lower number for a sentence or fine; 0 cancels it. */
function Reduce({ current, label, busy, onApply }: { current: number; label: string; busy: boolean; onApply: (value: number) => void }) {
  const { t } = useTranslation();
  const [value, setValue] = useState('');
  const next = Number(value);
  const valid = value !== '' && Number.isInteger(next) && next >= 0 && next < current;
  return (
    <div className="flex items-center gap-2 mt-1">
      <Input type="number" min={0} max={current - 1} value={value} onChange={(e) => setValue(e.target.value)} placeholder={label} aria-label={label} className="w-56" />
      <ConfirmButton label={t(valid && next === 0 ? 'court.cancel_it' : 'court.reduce')} disabled={busy || !valid} onConfirm={() => onApply(next)} />
    </div>
  );
}

function Section({ title, empty, children }: { title: string; empty: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold">{title}</h3>
      {empty ? <p className={muted}>{t('court.none')}</p> : children}
    </section>
  );
}

interface CaseProps {
  citizenId: string;
  caseId: string;
  onError: (code: string, message: string) => void;
  onChanged: () => Promise<void>;
}

function CaseView({ citizenId, caseId, onError, onChanged }: CaseProps) {
  const { t } = useTranslation();
  const [data, setData] = useState<{ role: CourtRole; record: CourtCase } | null>(null);
  const [lawyers, setLawyers] = useState<CourtPerson[]>([]);
  const [lawyer, setLawyer] = useState('');
  const [months, setMonths] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  const load = useCallback(async () => {
    const res = await courtApi.case(citizenId, caseId);
    if (res.ok) setData({ role: res.body.role as CourtRole, record: res.body.case as CourtCase });
    else onError(res.error, String(res.body.message || ''));
  }, [citizenId, caseId, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const picksLawyer = Boolean(data?.record.isDefendant && data.record.status === 'open');
  useEffect(() => {
    if (!picksLawyer) return;
    let stale = false;
    void courtApi.lawyers(citizenId).then((res) => {
      if (!stale && res.ok) setLawyers((res.body.lawyers as CourtPerson[] | undefined) ?? []);
    });
    return () => {
      stale = true;
    };
  }, [citizenId, picksLawyer]);

  const run = async (action: Promise<DepartmentResult>, success: (body: Record<string, unknown>) => string) => {
    setBusy(true);
    setDone('');
    const res = await action;
    onError(res.error, String(res.body.message || ''));
    if (res.ok) setDone(success(res.body));
    await Promise.all([load(), onChanged()]);
    setBusy(false);
    return res.ok;
  };

  if (!data) return <p className={muted}>{t('common.loading')}</p>;
  const { record } = data;
  // A judge decides open cases that are not about them; the server checks again.
  const decides = data.role === 'judge' && record.status === 'open' && !record.isDefendant;
  const wanted = Number(months);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-sm font-semibold">{record.title}</p>
        <p className={muted}>
          {[
            t('court.defendant', { name: record.defendant.name }),
            record.lawyer ? t('court.lawyer_is', { name: record.lawyer.name }) : t('court.no_lawyer'),
            t('court.sent_by', { name: record.sentBy }),
            date(record.createdAt),
          ].join(' · ')}
        </p>
        {record.content && <p className="text-xs mt-2 break-words">{record.content}</p>}
      </div>
      {done && (
        <p role="status" className="text-xs text-primary">
          {done}
        </p>
      )}

      {picksLawyer && (
        <div className="flex gap-2">
          <select value={lawyer} onChange={(e) => setLawyer(e.target.value)} aria-label={t('court.pick_lawyer')} className="h-9 rounded-md border border-border bg-card px-2 text-xs text-foreground">
            <option value="">{t('court.pick_lawyer')}</option>
            {lawyers.map((l) => (
              <option key={l.citizenId} value={l.citizenId}>
                {l.name}
              </option>
            ))}
          </select>
          <Button size="sm" disabled={busy || !lawyer} onClick={() => void run(courtApi.pickLawyer(citizenId, record.id, lawyer), () => t('court.lawyer_picked'))}>
            {t('common.confirm')}
          </Button>
        </div>
      )}

      <Section title={t('court.charges')} empty={record.charges.length === 0}>
        {record.charges.map((c, i) => (
          <div key={i} className={box}>
            <p className="text-xs">
              {c.charge} <bdi dir="ltr">×{c.count}</bdi>
            </p>
            <p className={muted}>{t('court.charge_cost', { months: c.time, fine: c.fine.toLocaleString() })}</p>
          </div>
        ))}
      </Section>

      <Section title={t('court.evidence')} empty={record.evidence.length === 0}>
        {record.evidence.map((e, i) => (
          <div key={i} className={box}>
            <p className="text-xs">{[e.title, e.type].filter(Boolean).join(' · ')}</p>
            {e.notes && <p className={`${muted} break-words`}>{e.notes}</p>}
            {e.images
              .filter((src) => /^https:\/\//i.test(src))
              .map((src) => (
                <img key={src} src={src} alt={e.title || ''} referrerPolicy="no-referrer" className="max-h-40 self-start rounded-md" />
              ))}
          </div>
        ))}
      </Section>

      <Section title={t('court.sentences')} empty={record.sentences.length === 0}>
        {record.sentences.map((s) => (
          <div key={s.id} className={box}>
            <p className="text-xs">{t('court.months', { months: s.months })}</p>
            <p className={muted}>
              {[t(s.source === 'court' ? 'court.from_court' : 'court.from_police'), t(s.active ? 'court.running' : 'court.ended')].join(' · ')}
            </p>
            {decides && s.active && (
              <Reduce
                current={s.months}
                label={t('court.new_months')}
                busy={busy}
                onApply={(value) => void run(courtApi.changeSentence(citizenId, record.id, s.id, value, note), () => t('court.sentence_changed'))}
              />
            )}
          </div>
        ))}
      </Section>

      <Section title={t('court.fines')} empty={record.fines.length === 0}>
        {record.fines.map((f) => (
          <div key={f.id} className={box}>
            <p className="text-xs">
              <bdi dir="ltr">${f.amount.toLocaleString()}</bdi> · {f.reason}
            </p>
            <p className={muted}>{FINE_STATUS[f.status] ? t(FINE_STATUS[f.status]) : f.status}</p>
            {decides && f.status !== 'void' && (
              <Reduce
                current={f.amount}
                label={t('court.new_amount')}
                busy={busy}
                onApply={(value) =>
                  void run(courtApi.changeFine(citizenId, record.id, f.id, value, note), (body) =>
                    Number(body.refunded) > 0 ? t('court.fine_refunded', { amount: Number(body.refunded).toLocaleString() }) : t('court.fine_changed')
                  )
                }
              />
            )}
          </div>
        ))}
      </Section>

      <Section title={t('court.verdicts')} empty={record.verdicts.length === 0}>
        {record.verdicts.map((v, i) => (
          <div key={i} className={box}>
            <p className="text-xs">
              {VERDICTS[v.type] ? t(VERDICTS[v.type], { months: v.months ?? 0, amount: (v.amount ?? 0).toLocaleString() }) : v.type}
            </p>
            {v.note && <p className={`${muted} break-words`}>{v.note}</p>}
            <p className={muted}>{[v.judge, date(v.createdAt)].filter(Boolean).join(' · ')}</p>
          </div>
        ))}
      </Section>

      {decides && (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <Input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('court.note')} aria-label={t('court.note')} />
          <div className="flex items-center gap-2">
            <Input type="number" min={1} max={1000} value={months} onChange={(e) => setMonths(e.target.value)} placeholder={t('court.months_label')} aria-label={t('court.months_label')} className="w-40" />
            <ConfirmButton
              label={t('court.pass_sentence')}
              disabled={busy || !(Number.isInteger(wanted) && wanted >= 1 && wanted <= 1000)}
              onConfirm={() =>
                void run(courtApi.sentence(citizenId, record.id, wanted, note), () => t('court.sentenced')).then((sent) => {
                  if (sent) setMonths('');
                })
              }
            />
            <ConfirmButton label={t('court.close_case')} disabled={busy} onConfirm={() => void run(courtApi.close(citizenId, record.id), () => t('court.closed_now'))} />
          </div>
        </div>
      )}
    </div>
  );
}

interface ScreenProps {
  citizenId: string;
  onError: (code: string, message: string) => void;
}

function Cases({ citizenId, onError }: ScreenProps) {
  const { t } = useTranslation();
  const ask = useCallback(() => courtApi.cases(citizenId), [citizenId]);
  const { items, error, load } = usePolled<CourtCaseSummary>(ask, 'cases');
  const [selected, setSelected] = useState('');
  useEffect(() => onError(error, ''), [error, onError]);

  return (
    <>
      <div className="w-[34%] shrink-0 overflow-y-auto p-4 flex flex-col gap-2 border-e border-border">
        {items === null && !error && <p className={muted}>{t('common.loading')}</p>}
        {items?.length === 0 && <p className={muted}>{t('court.no_cases')}</p>}
        {items?.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={selected === c.id}
            onClick={() => setSelected(c.id)}
            className={`rounded-xl border p-3 text-start flex flex-col gap-1 ${selected === c.id ? 'border-primary bg-primary/10' : 'border-border bg-muted/20'}`}
          >
            <span className="text-xs font-semibold">{c.title}</span>
            <span className={muted}>{[c.defendant.name, t(c.status === 'open' ? 'court.open' : 'court.closed')].join(' · ')}</span>
          </button>
        ))}
      </div>
      <div className="flex-1 min-w-0 overflow-y-auto p-4">
        {selected ? (
          <CaseView key={selected} citizenId={citizenId} caseId={selected} onError={onError} onChanged={load} />
        ) : (
          <p className={muted}>{t('court.pick_case')}</p>
        )}
      </div>
    </>
  );
}

function Warrants({ citizenId, onError }: ScreenProps) {
  const { t } = useTranslation();
  const ask = useCallback(() => courtApi.warrants(citizenId), [citizenId]);
  const { items, error, load } = usePolled<CourtWarrant>(ask, 'warrants');
  const [busy, setBusy] = useState(false);
  useEffect(() => onError(error, ''), [error, onError]);

  const decide = async (id: string, approve: boolean) => {
    setBusy(true);
    const res = await courtApi.decideWarrant(citizenId, id, approve);
    onError(res.error, String(res.body.message || ''));
    await load();
    setBusy(false);
  };

  return (
    <div className="flex-1 min-w-0 overflow-y-auto p-4 flex flex-col gap-2">
      {items === null && !error && <p className={muted}>{t('common.loading')}</p>}
      {items?.length === 0 && <p className={muted}>{t('court.no_warrants')}</p>}
      {items?.map((w) => (
        <article key={w.id} className={box}>
          <p className="text-xs font-semibold">{w.name}</p>
          <p className={muted}>{[t('court.requested_by', { name: w.requestedBy }), date(w.createdAt)].join(' · ')}</p>
          <div className="flex gap-2 mt-1">
            <ConfirmButton label={t('court.approve')} disabled={busy} onConfirm={() => void decide(w.id, true)} />
            <ConfirmButton label={t('court.reject')} disabled={busy} onConfirm={() => void decide(w.id, false)} />
          </div>
        </article>
      ))}
    </div>
  );
}

/** The court screen: a judge's cases and warrants, a lawyer's clients, or one's own cases. */
export function NightCourtLaptop({ citizenId, onClose }: { citizenId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [role, setRole] = useState<CourtRole | null>(null);
  const [tab, setTab] = useState<'cases' | 'warrants'>('cases');
  const [error, setError] = useState({ code: '', message: '' });
  const onError = useCallback((code: string, message: string) => setError({ code, message }), []);

  useEffect(() => {
    let stale = false;
    void courtApi.me(citizenId).then((res) => {
      if (stale) return;
      if (res.ok) setRole(res.body.role as CourtRole);
      else onError(res.error, String(res.body.message || ''));
    });
    return () => {
      stale = true;
    };
  }, [citizenId, onError]);

  const shown = error.code ? (ERRORS[error.code] ? t(ERRORS[error.code]) : error.message || t('ems.failed')) : '';

  return (
    <DepartmentWindow
      id="courtLaptop"
      icon={<Gavel className="size-4 text-primary" />}
      title={t('modules.courtLaptop')}
      error={shown}
      actions={
        role === 'judge' &&
        (['cases', 'warrants'] as const).map((name) => (
          <Button key={name} size="sm" variant={tab === name ? 'secondary' : 'ghost'} aria-pressed={tab === name} onClick={() => setTab(name)}>
            {t(`court.tab_${name}`)}
          </Button>
        ))
      }
      onClose={onClose}
    >
      {tab === 'warrants' && role === 'judge' ? <Warrants citizenId={citizenId} onError={onError} /> : <Cases citizenId={citizenId} onError={onError} />}
    </DepartmentWindow>
  );
}
