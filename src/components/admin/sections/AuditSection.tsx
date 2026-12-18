import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/i18n';
import { dashboardApi, type AuditEntry } from '@/lib/adminApi';
import { LoadState, failureText, formatDate, useApi } from '../common';

/** Section 9: every staff action, newest first, filterable. */
export function AuditSection({ target }: { target?: string }) {
  const { t, language } = useTranslation();
  const [filter, setFilter] = useState({ actor: '', target: target ?? '', action: '' });
  const [applied, setApplied] = useState(filter);
  const [more, setMore] = useState<AuditEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const { data, error, loading, reload } = useApi(async () => {
    const res = await dashboardApi.audit(applied);
    setMore([]);
    setCursor(res.ok ? res.data.nextCursor : null);
    return res;
  }, [applied]);

  const loadMore = async () => {
    if (!cursor) return;
    const res = await dashboardApi.audit({ ...applied, cursor });
    if (!res.ok) return setMoreError(failureText(t, res));
    setMore((m) => [...m, ...res.data.entries]);
    setCursor(res.data.nextCursor);
  };

  const entries = [...(data?.entries ?? []), ...more];
  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(filter);
        }}
      >
        {(['actor', 'target', 'action'] as const).map((k) => (
          <Input
            key={k}
            value={filter[k]}
            onChange={(e) => setFilter((f) => ({ ...f, [k]: e.target.value }))}
            placeholder={t(`admin.audit_${k}`)}
            className="h-8 w-44 text-xs"
          />
        ))}
        <Button type="submit" size="sm" variant="secondary" className="h-8 text-xs">
          {t('admin.filter')}
        </Button>
      </form>
      <LoadState loading={loading && !data} error={error} onRetry={reload}>
        {entries.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>
        ) : (
          <table className="w-full text-xs">
            <thead className="text-muted-foreground text-left">
              <tr className="border-b border-border">
                <th className="py-2 font-medium">{t('admin.audit_when')}</th>
                <th className="py-2 font-medium">{t('admin.audit_actor')}</th>
                <th className="py-2 font-medium">{t('admin.audit_action')}</th>
                <th className="py-2 font-medium">{t('admin.audit_target')}</th>
                <th className="py-2 font-medium">{t('admin.audit_reason')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e, i) => (
                <tr key={e.id ?? `${e.createdAt}-${i}`} className="border-b border-border/40 align-top">
                  <td className="py-1.5 pr-2 whitespace-nowrap text-muted-foreground">{formatDate(e.createdAt, language)}</td>
                  <td className="py-1.5 pr-2">{e.actor?.username ?? e.actor?.accountId ?? '—'}</td>
                  <td className="py-1.5 pr-2 font-mono">{e.action}</td>
                  <td className="py-1.5 pr-2">{e.target?.label ?? e.target?.id ?? '—'}</td>
                  <td className="py-1.5 text-muted-foreground">{e.reason ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {moreError && <p className="text-xs text-destructive">{moreError}</p>}
        {cursor && (
          <Button size="sm" variant="outline" className="self-start h-8 text-xs" onClick={() => void loadMore()}>
            {t('admin.load_more')}
          </Button>
        )}
      </LoadState>
    </div>
  );
}
