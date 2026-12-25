import { useEffect, useRef } from 'react';
import { Ambulance, Shield } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useTranslation } from '@/i18n';

export type EmergencyService = 'police' | 'medical';

/** Asked when the phone dials 911: police or ambulance. */
export function EmergencyChoice({ onPick, onCancel }: { onPick: (service: EmergencyService) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  useRegisterWidgetRect('emergencyChoice', true, containerRef);

  useEffect(() => {
    const cancelOnEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', cancelOnEscape, { capture: true });
    return () => window.removeEventListener('keydown', cancelOnEscape, { capture: true });
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/60 pointer-events-auto select-none font-sans p-4">
      <div ref={containerRef} role="dialog" className="w-[320px] max-w-full rounded-2xl border border-border bg-card text-card-foreground p-5 flex flex-col gap-3 shadow-2xl">
        <p className="text-sm font-semibold text-center">{t('ems.choose_service')}</p>
        <Button onClick={() => onPick('police')}>
          <Shield className="size-4" />
          {t('ems.police')}
        </Button>
        <Button onClick={() => onPick('medical')}>
          <Ambulance className="size-4" />
          {t('ems.ambulance')}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}
