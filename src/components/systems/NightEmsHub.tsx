import { useCallback, useEffect, useRef, useState } from 'react';
import { Ambulance, MapPin, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useTranslation, type TranslationKey } from '@/i18n';
import { erlcLocationToPercent } from '@/lib/coordinateEngine';
import { emsApi, type EmsCall, type EmsResult } from '@/lib/ems';
import { ErlcToolsTileMap } from './ErlcToolsTileMap';

const POLL_MS = 5000;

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
  isOpen: boolean;
  citizenId: string;
  onClose: () => void;
}

/** The EMS department screen: open medical calls, where they are, and marking a patient treated. */
export function NightEmsHub({ isOpen, citizenId, onClose }: NightEmsHubProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  useRegisterWidgetRect('emsHub', isOpen, containerRef);

  // null until the first answer arrives.
  const [calls, setCalls] = useState<EmsCall[] | null>(null);
  const [listError, setListError] = useState('');
  const [actionError, setActionError] = useState('');
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    const res = await emsApi.calls(citizenId);
    setListError(res.error);
    if (res.ok) setCalls(Array.isArray(res.body.calls) ? (res.body.calls as EmsCall[]) : []);
    else if (res.status === 403) setCalls(null);
  }, [citizenId]);

  useEffect(() => {
    if (!isOpen) return;
    setCalls(null);
    setActionError('');
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [isOpen, load]);

  useEffect(() => {
    if (!isOpen) return;
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', closeOnEscape, { capture: true });
    return () => window.removeEventListener('keydown', closeOnEscape, { capture: true });
  }, [isOpen, onClose]);

  const act = async (id: string, action: (citizenId: string, id: string) => Promise<EmsResult>) => {
    setBusy(id);
    const res = await action(citizenId, id);
    setActionError(res.error);
    await load();
    setBusy('');
  };

  if (!isOpen) return null;

  const errorText = (code: string) => t(ERRORS[code] ?? 'ems.failed');
  const shownError = actionError || listError;

  return (
    <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center pointer-events-auto select-none font-sans p-4">
      <div ref={containerRef} className="w-[980px] max-w-[96vw] h-[70vh] bg-card border border-border text-card-foreground rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        <header className="h-14 shrink-0 px-5 flex items-center justify-between border-b border-border">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Ambulance className="size-4 text-primary" />
            {t('modules.emsHub')}
          </div>
          <Button variant="ghost" size="icon" className="size-8" onClick={onClose} aria-label={t('common.close')}>
            <X className="size-4" />
          </Button>
        </header>
        {shownError && (
          <p role="alert" className="shrink-0 px-5 py-2 text-xs text-destructive border-b border-border">
            {errorText(shownError)}
          </p>
        )}
        <div className="flex-1 min-h-0 flex">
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
          <div className="hidden md:flex w-[46%] shrink-0 items-center justify-center p-4 border-s border-border">
            <div className="relative w-full max-h-full aspect-square" dir="ltr">
              <ErlcToolsTileMap />
              {calls?.map((c) => {
                if (!c.coords) return null;
                const { pctX, pctY } = erlcLocationToPercent(c.coords.x, c.coords.y);
                return (
                  <button
                    key={c.id}
                    type="button"
                    title={c.patient}
                    aria-label={c.patient || t('ems.unknown_patient')}
                    onClick={() => setSelected(c.id)}
                    style={{ left: `${pctX}%`, top: `${pctY}%` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-lg ${selected === c.id ? 'size-4 bg-primary z-10' : 'size-3 bg-destructive'}`}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
