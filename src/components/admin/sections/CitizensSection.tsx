import { useState } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/i18n';
import { dashboardApi, type ApiResult, type PlayerSummary } from '@/lib/adminApi';
import { LoadState, Pill, useLocalLabel } from '../common';

/** Section 5: search players; a result opens the player page. */
export function CitizensSection({ onOpenPlayer }: { onOpenPlayer: (accountId: string) => void }) {
  const { t } = useTranslation();
  const localLabel = useLocalLabel();
  const [q, setQ] = useState('');
  const [result, setResult] = useState<ApiResult<PlayerSummary[]> | null>(null);
  const [loading, setLoading] = useState(false);

  const search = async () => {
    setLoading(true);
    setResult(await dashboardApi.players({ q: q.trim() }));
    setLoading(false);
  };

  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('admin.search_placeholder')}
          className="h-9 text-xs flex-1"
          autoFocus
        />
        <Button type="submit" size="sm" className="h-9 text-xs">
          <Search className="size-3.5" /> {t('admin.search')}
        </Button>
      </form>
      {(loading || result) && (
        <LoadState loading={loading} error={result && !result.ok ? result : null} onRetry={() => void search()}>
          {result?.ok && result.data.length === 0 && <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>}
          <ul className="flex flex-col divide-y divide-border/40">
            {result?.ok &&
              result.data.map((p) => (
                <li key={p.accountId}>
                  <button
                    type="button"
                    onClick={() => onOpenPlayer(p.accountId)}
                    className="w-full text-left py-2 px-1 flex items-center gap-3 hover:bg-muted/30 rounded-md text-xs"
                  >
                    <span className="flex-1 min-w-0">
                      <span className="font-medium text-foreground">{p.displayName || p.username}</span>{' '}
                      <span className="text-muted-foreground">@{p.username}</span>
                      {p.robloxId && <span className="text-muted-foreground"> · {p.robloxId}</span>}
                    </span>
                    {p.banned && <Pill color="#e74c3c">{t('admin.banned')}</Pill>}
                    {!!p.warnLevel && <Pill color="#e67e22">{t('admin.warn_level', { count: p.warnLevel })}</Pill>}
                    {p.staffRank && p.staffRank.level > 0 && (
                      <Pill color={p.staffRank.color}>{localLabel(p.staffRank)}</Pill>
                    )}
                    {typeof p.characters === 'number' && (
                      <span className="text-muted-foreground">{t('admin.characters_count', { count: p.characters })}</span>
                    )}
                  </button>
                </li>
              ))}
          </ul>
        </LoadState>
      )}
    </div>
  );
}
