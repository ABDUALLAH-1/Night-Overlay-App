import { Download, X } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { useTranslation } from '@/i18n';

/** Shown when the backend retired a route this build still uses (HTTP 410). */
export function NightUpdateRequired() {
  const { t } = useTranslation();

  const quit = () => {
    if (window.nightosAPI?.quit) window.nightosAPI.quit();
    else window.close();
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-background/95 p-4 text-foreground pointer-events-auto">
      <Card className="flex w-full max-w-sm flex-col items-center gap-3 rounded-2xl border-border bg-card p-6 text-center shadow-2xl">
        <div className="flex size-11 items-center justify-center rounded-xl border border-primary/30 bg-primary/15 text-primary">
          <Download className="size-5" />
        </div>
        <h1 className="text-lg font-bold">{t('auth.update_title')}</h1>
        <p className="text-xs leading-relaxed text-muted-foreground">{t('auth.update_body')}</p>
        <button
          type="button"
          onClick={quit}
          className="mt-2 flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300"
        >
          <X className="size-3.5" />
          {t('auth.quit')}
        </button>
      </Card>
    </div>
  );
}
