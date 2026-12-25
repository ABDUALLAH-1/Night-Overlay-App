import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { MapPin, Truck } from 'lucide-react';
import { CallMap } from '@/components/department/CallMap';
import { DepartmentWindow } from '@/components/department/DepartmentWindow';
import { MyCaseLink } from '@/components/department/MyCaseLink';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePolled } from '@/hooks/usePolled';
import { useTranslation, type TranslationKey } from '@/i18n';
import type { DepartmentResult } from '@/lib/department';
import { dotApi, type DotImpound, type DotRequest } from '@/lib/dot';

const ERRORS: Record<string, TranslationKey> = {
  not_dot: 'dot.not_dot',
  off_duty: 'dot.off_duty',
  jailed: 'ems.jailed',
  request_not_found: 'dot.request_not_found',
  held: 'dot.held',
  own_vehicle: 'dot.own_vehicle',
  not_impounded: 'dot.not_impounded',
  already_impounded: 'dot.already_impounded',
  vehicle_not_found: 'dot.vehicle_not_found',
  invalid_plate: 'dot.invalid_plate',
  invalid_amount: 'dot.invalid_amount',
  self_fine: 'dot.self_fine',
  citizen_not_found: 'dot.no_owner',
};

/** The server's impound reasons are stored in English; these only change what is shown. */
const REASONS: Record<string, TranslationKey> = {
  'Illegal parking': 'dot.reason_parking',
  'Reckless driving': 'dot.reason_reckless',
  'Used in a crime': 'dot.reason_crime',
  'Abandoned vehicle': 'dot.reason_abandoned',
  Other: 'dot.reason_other',
};

const fieldClass = 'h-9 rounded-md border border-border bg-card px-2 text-xs text-foreground';
const muted = 'text-[11px] text-muted-foreground';

const clockTime = (ms: number) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

interface ScreenProps {
  citizenId: string;
  /** Reports the latest refusal or failure to the window. */
  onError: (code: string) => void;
}

function Requests({ citizenId, onError }: ScreenProps) {
  const { t } = useTranslation();
  const ask = useCallback(() => dotApi.requests(citizenId), [citizenId]);
  const { items, error, load } = usePolled<DotRequest>(ask, 'requests');
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => onError(error), [error, onError]);

  const act = async (id: string, action: (citizenId: string, id: string) => Promise<DepartmentResult>) => {
    setBusy(id);
    const res = await action(citizenId, id);
    await load();
    onError(res.error);
    setBusy('');
  };

  return (
    <>
      <div className="flex-1 min-w-0 overflow-y-auto p-4 flex flex-col gap-2">
        {items === null && !error && <p className={muted}>{t('common.loading')}</p>}
        {items?.length === 0 && <p className={muted}>{t('dot.no_requests')}</p>}
        {items?.map((r) => {
          // A phone request has one holder; several workers can join an in-game call.
          const othersHold = r.source === 'request' && !r.mine && r.takenBy.length > 0;
          return (
            <article
              key={r.id}
              onClick={() => setSelected(r.id)}
              className={`rounded-xl border p-3 flex flex-col gap-2 cursor-pointer ${selected === r.id ? 'border-primary bg-primary/10' : 'border-border bg-muted/20'}`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold">{r.subject}</span>
                <span className="text-muted-foreground">{clockTime(r.time)}</span>
              </div>
              {r.description && <p className="text-xs break-words">{r.description}</p>}
              <p className={muted}>{[r.customer, t(r.source === 'call' ? 'dot.from_game' : 'dot.from_phone')].filter(Boolean).join(' · ')}</p>
              <p className={`${muted} flex items-center gap-1`}>
                <MapPin className="size-3" />
                {[r.street, r.postal].filter(Boolean).join(' · ') || t('ems.unknown_place')}
              </p>
              {r.takenBy.length > 0 && <p className={muted}>{t('ems.responding', { names: r.takenBy.join(', ') })}</p>}
              <div className="flex gap-2">
                {!othersHold && (
                  <Button size="sm" variant={r.mine ? 'secondary' : 'default'} disabled={busy === r.id} onClick={() => void act(r.id, r.mine ? dotApi.drop : dotApi.take)}>
                    {t(r.mine ? 'ems.drop' : 'ems.take')}
                  </Button>
                )}
                {r.mine && (
                  <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => void act(r.id, dotApi.close)}>
                    {t('dot.close_request')}
                  </Button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <CallMap pins={(items ?? []).map((r) => ({ id: r.id, label: r.subject, coords: r.coords }))} selected={selected} onSelect={setSelected} />
    </>
  );
}

function ImpoundCard({ record, children }: { record: DotImpound; children?: React.ReactNode }) {
  const { t } = useTranslation();
  const holdReason: TranslationKey =
    record.hold_type === 'indefinite' ? 'dot.hold_supervisor' : record.hold_seconds_left > 0 ? 'dot.hold_time' : 'dot.hold_unpaid';
  return (
    <article className="rounded-xl border border-border bg-muted/20 p-3 flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold">
          <bdi dir="ltr">{record.plate}</bdi> {record.model}
        </span>
        <span className="text-muted-foreground">{t(record.department === 'dot' ? 'dot.by_dot' : 'dot.by_police')}</span>
      </div>
      <p className="text-xs">{REASONS[record.reason] ? t(REASONS[record.reason]) : record.reason}</p>
      {record.notes && <p className={`${muted} break-words`}>{record.notes}</p>}
      <p className={muted}>{[record.owner_name, record.officer_name, clockTime(record.time)].filter(Boolean).join(' · ')}</p>
      {record.fee > 0 && <p className={muted}>{t(record.fee_paid ? 'dot.fee_paid' : 'dot.fee_unpaid', { fee: record.fee.toLocaleString() })}</p>}
      {record.status === 'released' && record.released_at && <p className={muted}>{t('dot.released_at', { time: clockTime(record.released_at) })}</p>}
      {record.status === 'active' && !record.hold_releasable && <p className={muted}>{t(holdReason)}</p>}
      {children}
    </article>
  );
}

function Impounds({ citizenId, onError }: ScreenProps) {
  const { t } = useTranslation();
  const ask = useCallback(() => dotApi.impounds(citizenId), [citizenId]);
  const { items, error, load } = usePolled<DotImpound>(ask, 'vehicles');
  useEffect(() => onError(error), [error, onError]);

  const [reasons, setReasons] = useState<string[]>([]);
  const [maxFee, setMaxFee] = useState<number>();
  const [plate, setPlate] = useState('');
  const [reason, setReason] = useState('');
  const [fee, setFee] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<TranslationKey | ''>('');
  const [history, setHistory] = useState<{ plate: string; entries: DotImpound[] } | null>(null);

  useEffect(() => {
    let stale = false;
    void dotApi.config(citizenId).then((res) => {
      if (stale || !res.ok) return;
      setReasons(((res.body.reasons as { label: string }[] | undefined) ?? []).map((r) => r.label));
      setMaxFee(Number(res.body.maxFee) || undefined);
    });
    return () => {
      stale = true;
    };
  }, [citizenId]);

  const run = async (action: Promise<DepartmentResult>, success: TranslationKey) => {
    setBusy(true);
    setDone('');
    const res = await action;
    await load();
    onError(res.error);
    if (res.ok) setDone(success);
    setBusy(false);
    return res.ok;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const sent = await run(
      dotApi.impound(citizenId, { plate: plate.trim(), reason, ...(fee ? { fee: Number(fee) } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}) }),
      'dot.impounded'
    );
    if (!sent) return;
    setPlate('');
    setReason('');
    setFee('');
    setNotes('');
    setHistory(null);
  };

  const showHistory = async () => {
    const wanted = plate.trim().toUpperCase();
    const res = await dotApi.history(citizenId, wanted);
    onError(res.error);
    if (res.ok) setHistory({ plate: wanted, entries: (res.body.entries as DotImpound[] | undefined) ?? [] });
  };

  return (
    <>
      <div className="flex-1 min-w-0 overflow-y-auto p-4 flex flex-col gap-2">
        {items === null && !error && <p className={muted}>{t('common.loading')}</p>}
        {items?.length === 0 && <p className={muted}>{t('dot.lot_empty')}</p>}
        {items?.map((v) => (
          <ImpoundCard key={v.id} record={v}>
            {v.hold_releasable && (
              <Button size="sm" variant="outline" className="self-start mt-1" disabled={busy} onClick={() => void run(dotApi.release(citizenId, v.plate), 'dot.released')}>
                {t('dot.release')}
              </Button>
            )}
          </ImpoundCard>
        ))}
      </div>
      <div className="w-[40%] shrink-0 overflow-y-auto p-4 border-s border-border flex flex-col gap-3">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2">
          <p className="text-xs font-semibold">{t('dot.new_impound')}</p>
          <Input dir="ltr" required maxLength={12} value={plate} onChange={(e) => setPlate(e.target.value)} placeholder={t('dot.plate')} aria-label={t('dot.plate')} />
          <select required value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} aria-label={t('dot.reason')}>
            <option value="">{t('dot.reason')}</option>
            {reasons.map((label) => (
              <option key={label} value={label}>
                {REASONS[label] ? t(REASONS[label]) : label}
              </option>
            ))}
          </select>
          <Input type="number" min={0} max={maxFee} step={1} value={fee} onChange={(e) => setFee(e.target.value)} placeholder={t('dot.fee')} aria-label={t('dot.fee')} />
          <Input maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('dot.notes')} aria-label={t('dot.notes')} />
          <div className="flex gap-2">
            <Button size="sm" type="submit" disabled={busy}>
              {t('dot.impound')}
            </Button>
            <Button size="sm" type="button" variant="ghost" disabled={!plate.trim()} onClick={() => void showHistory()}>
              {t('dot.history')}
            </Button>
          </div>
          {done && (
            <p role="status" className="text-xs text-primary">
              {t(done)}
            </p>
          )}
        </form>
        {history && (
          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold">
              {t('dot.history')} <bdi dir="ltr">{history.plate}</bdi>
            </p>
            {history.entries.length === 0 && <p className={muted}>{t('dot.no_history')}</p>}
            {history.entries.map((v) => (
              <ImpoundCard key={v.id} record={v} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

const TABS = ['requests', 'impounds'] as const;

/** The DOT department screen: tow and road work, and the impound lot it shares with the police. */
export function NightDotMdt({ citizenId, onClose, onMyCase }: { citizenId: string; onClose: () => void; onMyCase: () => void }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<(typeof TABS)[number]>('requests');
  const [error, setError] = useState('');

  return (
    <DepartmentWindow
      id="dotMdt"
      icon={<Truck className="size-4 text-primary" />}
      title={t('modules.dotMdt')}
      error={error ? t(ERRORS[error] ?? 'ems.failed') : ''}
      actions={
        <>
          <MyCaseLink citizenId={citizenId} onOpen={onMyCase} />
          {TABS.map((name) => (
            <Button key={name} size="sm" variant={tab === name ? 'secondary' : 'ghost'} aria-pressed={tab === name} onClick={() => setTab(name)}>
              {t(`dot.tab_${name}`)}
            </Button>
          ))}
        </>
      }
      onClose={onClose}
    >
      {tab === 'requests' ? <Requests citizenId={citizenId} onError={setError} /> : <Impounds citizenId={citizenId} onError={setError} />}
    </DepartmentWindow>
  );
}
