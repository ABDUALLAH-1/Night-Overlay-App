import { Palmtree } from 'lucide-react';
import { useTranslation } from '@/i18n';
import { dashboardApi, type PlayerSummary } from '@/lib/adminApi';
import { LoadState, Pill, useApi, useLocalLabel } from '../common';

/** Section 2: every staff member, highest rank first. */
export function StaffSection({ onOpenPlayer }: { onOpenPlayer: (accountId: string) => void }) {
  const { t } = useTranslation();
  const localLabel = useLocalLabel();
  const { data, error, loading, reload } = useApi(() => dashboardApi.players({ staffOnly: true }), []);
  const staff = [...(data ?? [])].sort((a, b) => (b.staffRank?.level ?? 0) - (a.staffRank?.level ?? 0));

  return (
    <LoadState loading={loading && !data} error={error} onRetry={reload}>
      {staff.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="text-muted-foreground text-left">
            <tr className="border-b border-border">
              <th className="py-2 font-medium">{t('admin.player_account')}</th>
              <th className="py-2 font-medium">{t('admin.rank')}</th>
              <th className="py-2 font-medium">{t('admin.staff_functions')}</th>
              <th className="py-2 font-medium text-right">{t('admin.staff_warnings')}</th>
            </tr>
          </thead>
          <tbody>
            {staff.map((p: PlayerSummary) => (
              <tr
                key={p.accountId}
                className="border-b border-border/40 hover:bg-muted/30 cursor-pointer"
                onClick={() => onOpenPlayer(p.accountId)}
              >
                <td className="py-2 pr-2">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground">{p.displayName || p.username}</span>
                    {p.onVacation && (
                      <span title={t('admin.staff_vacation')} className="text-amber-400">
                        <Palmtree className="size-3.5" />
                      </span>
                    )}
                  </div>
                  <span className="text-muted-foreground">@{p.username}</span>
                </td>
                <td className="py-2 pr-2">
                  <Pill color={p.staffRank?.color}>
                    {localLabel(p.staffRank) || t('admin.no_rank')}
                  </Pill>
                </td>
                <td className="py-2 pr-2">
                  <div className="flex flex-wrap gap-1">
                    {(p.functions ?? []).map((f) => (
                      <Pill key={f}>{f}</Pill>
                    ))}
                  </div>
                </td>
                <td className="py-2 text-right tabular-nums">{p.staffWarn ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </LoadState>
  );
}
