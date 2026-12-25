import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useTranslation } from '@/i18n';

interface DepartmentWindowProps {
  id: string;
  icon: ReactNode;
  title: string;
  /** A refusal or failure, shown under the header. */
  error?: string;
  /** Extra header controls, before the close button. */
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

/** The window of a department screen; mounted only while open. Escape closes it. */
export function DepartmentWindow({ id, icon, title, error, actions, onClose, children }: DepartmentWindowProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  useRegisterWidgetRect(id, true, containerRef);

  useEffect(() => {
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', closeOnEscape, { capture: true });
    return () => window.removeEventListener('keydown', closeOnEscape, { capture: true });
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center pointer-events-auto select-none font-sans p-4">
      <div ref={containerRef} className="w-[980px] max-w-[96vw] h-[70vh] bg-card border border-border text-card-foreground rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        <header className="h-14 shrink-0 px-5 flex items-center justify-between gap-3 border-b border-border">
          <div className="flex items-center gap-2 text-sm font-semibold">
            {icon}
            {title}
          </div>
          <div className="flex items-center gap-2">
            {actions}
            <Button variant="ghost" size="icon" className="size-8" onClick={onClose} aria-label={t('common.close')}>
              <X className="size-4" />
            </Button>
          </div>
        </header>
        {error && (
          <p role="alert" className="shrink-0 px-5 py-2 text-xs text-destructive border-b border-border">
            {error}
          </p>
        )}
        <div className="flex-1 min-h-0 flex">{children}</div>
      </div>
    </div>
  );
}
