import { useCallback, useState } from 'react';
import { Ambulance, MapPin } from 'lucide-react';
import { CallMap } from '@/components/department/CallMap';
import { DepartmentWindow } from '@/components/department/DepartmentWindow';
import { MyCaseLink } from '@/components/department/MyCaseLink';
import { Button } from '@/components/ui/button';
import { usePolled } from '@/hooks/usePolled';
import { useTranslation, type TranslationKey } from '@/i18n';
import type { DepartmentResult } from '@/lib/department';
import { emsApi, type EmsCall } from '@/lib/ems';

const ERRORS: Record<string, TranslationKey> = {
  not_ems: 'ems.not_ems',
  off_duty: 'ems.off_duty',
  jailed: 'ems.jailed',
  not_nearby: 'ems.not_nearby',
  self: 'ems.self',
  position_unavailable: 'ems.position_unavailable',
  call_not_found: 'ems.call_not_found',
};

interface NightEmsHubProps {
  citizenId: string;
  onClose: () => void;
  onMyCase: () => void;
}

/** The EMS department screen: open medical calls, where they are, and marking a patient treated. */
export function NightEmsHub({ citizenId, onClose, onMyCase }: NightEmsHubProps) {
  const { t } = useTranslation();
  const ask = useCallback(() => emsApi.calls(citizenId), [citizenId]);
  const { items: calls, error: listError, load } = usePolled<EmsCall>(ask, 'calls');
  const [actionError, setActionError] = useState('');
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState('');

  const act = async (id: string, action: (citizenId: string, id: string) => Promise<DepartmentResult>) => {
    setBusy(id);
    const res = await action(citizenId, id);
    setActionError(res.error);
    await load();
    setBusy('');
  };

  const shownError = actionError || listError;

  return (
    <DepartmentWindow
      id="emsHub"
      icon={<Ambulance className="size-4 text-primary" />}
      title={t('modules.emsHub')}
      error={shownError ? t(ERRORS[shownError] ?? 'ems.failed') : ''}
      actions={<MyCaseLink citizenId={citizenId} onOpen={onMyCase} />}
      onClose={onClose}
    >
      <div className="flex-1 min-w-0 overflow-y-auto p-4 flex flex-col gap-2">
        {calls === null && !listError && <p className="text-xs text-muted-foreground">{t('common.loading')}</p>}
        {calls?.length === 0 && <p className="text-xs text-muted-foreground">{t('ems.no_calls')}</p>}
        {calls?.map((c) => (
          <article
            key={c.id}
            onClick={() => setSelected(c.id)}
            className={`rounded-xl border p-3 flex flex-col gap-2 cursor-pointer ${selected === c.id ? 'border-primary bg-primary/10' : 'border-border bg-muted/20'}`}
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold">{c.patient || t('ems.unknown_patient')}</span>
              {c.time !== undefined && (
                <span className="text-muted-foreground">{new Date(c.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              )}
            </div>
            <p className="text-xs break-words">{c.message}</p>
            <p className="text-[11px] text-muted-foreground flex items-center gap-1">
              <MapPin className="size-3" />
              {[c.street, c.postal].filter(Boolean).join(' · ') || t('ems.unknown_place')}
            </p>
            {c.units.length > 0 && (
              <p className="text-[11px] text-muted-foreground">{t('ems.responding', { names: c.units.map((u) => u.name).join(', ') })}</p>
            )}
            <div className="flex gap-2">
              <Button size="sm" variant={c.mine ? 'secondary' : 'default'} disabled={busy === c.id} onClick={() => void act(c.id, c.mine ? emsApi.drop : emsApi.take)}>
                {t(c.mine ? 'ems.drop' : 'ems.take')}
              </Button>
              <Button size="sm" variant="outline" disabled={busy === c.id} onClick={() => void act(c.id, emsApi.treated)}>
                {t('ems.treated')}
              </Button>
            </div>
          </article>
        ))}
      </div>
      <CallMap
        pins={(calls ?? []).map((c) => ({ id: c.id, label: c.patient || t('ems.unknown_patient'), coords: c.coords }))}
        selected={selected}
        onSelect={setSelected}
      />
    </DepartmentWindow>
  );
}
