import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTranslation, type TranslationKey } from '@/i18n';
import type { ApiResult } from '@/lib/adminApi';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

/** Loads once on mount (and on `reload`), ignoring answers that arrive after a newer request. */
export function useApi<T>(load: () => Promise<ApiResult<T>>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    const res = await run();
    if (mine !== seq.current) return;
    setLoading(false);
    if (res.ok) {
      setData(res.data);
      setError(null);
    } else {
      setError(res);
    }
  }, [run]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

/** The server's refusal in plain words. */
export function failureText(t: (k: TranslationKey, p?: Record<string, string | number>) => string, f: Failure): string {
  if (f.status === 0) return t('admin.error_offline');
  // Escalation guards (Backend PR 29): say why in plain words.
  if (f.error === 'rank_too_high') return t('admin.error_rank_too_high');
  if (f.error === 'permission_not_held') return t('admin.error_permission_not_held');
  if (f.error === 'rank_locked') return t('admin.error_rank_locked');
  // Backend PR 31 guards.
  const known: Record<string, TranslationKey> = {
    query_too_short: 'admin.error_query_too_short',
    reason_required: 'admin.error_reason_required',
    not_yourself: 'admin.error_not_yourself',
    own_character: 'admin.error_own_character',
    discord_floor: 'admin.error_discord_floor',
    insufficient_funds: 'admin.error_insufficient_funds',
    has_other_job: 'admin.error_has_other_job',
    boss_required: 'admin.error_boss_required',
    account_not_found: 'admin.error_not_found',
    target_not_found: 'admin.error_not_found',
  };
  if (known[f.error]) return t(known[f.error]);
  if (f.status === 401 || f.status === 403) return t('admin.error_forbidden');
  if (f.status === 404) return t('admin.error_not_ready');
  return t('admin.error_generic', { error: f.message || f.error });
}

export function LoadState({
  loading,
  error,
  onRetry,
  children,
}: {
  loading: boolean;
  error: Failure | null;
  onRetry: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (error) {
    return (
      <div className="p-4 rounded-lg border border-destructive/30 bg-destructive/10 text-xs text-destructive flex items-center gap-3">
        <AlertTriangle className="size-4 shrink-0" />
        <span className="flex-1">{failureText(t, error)}</span>
        <Button size="sm" variant="outline" onClick={onRetry} className="h-7 text-xs">
          <RefreshCw className="size-3" /> {t('admin.retry')}
        </Button>
      </div>
    );
  }
  if (loading) {
    return (
      <div className="p-6 flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> {t('admin.loading')}
      </div>
    );
  }
  return <>{children}</>;
}

export function StatCard({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-muted/20 p-3.5 flex flex-col gap-1 min-w-0">
      <span className="text-[11px] uppercase tracking-wide text-muted-foreground truncate">{label}</span>
      <span className="text-2xl font-semibold tabular-nums text-foreground">{value}</span>
      {hint && <span className="text-[11px] text-muted-foreground truncate">{hint}</span>}
    </div>
  );
}

export function Pill({ children, color }: { children: ReactNode; color?: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border text-[10px] font-medium text-foreground/90 whitespace-nowrap"
      style={color ? { borderColor: `${color}66`, background: `${color}1f` } : undefined}
    >
      {children}
    </span>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 pb-1 border-b border-border/50">
      <h3 className="text-sm font-semibold text-foreground">{children}</h3>
      {action}
    </div>
  );
}

export function formatDate(iso: string | undefined, language: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Server data carries `label` and, often, `labelAr`: show the one for the current language. */
export function useLocalLabel() {
  const { language } = useTranslation();
  return (o: { label: string; labelAr?: string } | null | undefined): string => {
    if (!o) return '';
    const localized = language === 'en' ? undefined : o.labelAr;
    return localized || o.label;
  };
}
