import { useEffect, useRef } from 'react';
import { Ambulance, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useTranslation } from '@/i18n';

/** The EMS department screen. Medical calls arrive with the EMS server routes. */
export function NightEmsHub({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  useRegisterWidgetRect('emsHub', isOpen, containerRef);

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

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center pointer-events-auto select-none font-sans p-4">
      <div ref={containerRef} className="w-[760px] max-w-[96vw] h-[70vh] bg-card border border-border text-card-foreground rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        <header className="h-14 shrink-0 px-5 flex items-center justify-between border-b border-border">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Ambulance className="size-4 text-primary" />
            {t('modules.emsHub')}
          </div>
          <Button variant="ghost" size="icon" className="size-8" onClick={onClose} aria-label={t('admin.cancel')}>
            <X className="size-4" />
          </Button>
        </header>
        <div className="flex-1 overflow-y-auto p-5">
          <p className="text-xs text-muted-foreground">{t('ems.not_connected')}</p>
        </div>
      </div>
    </div>
  );
}
