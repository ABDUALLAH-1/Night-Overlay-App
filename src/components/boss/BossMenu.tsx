import { useEffect, useState } from 'react';
import { Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/i18n';
import { rosterApi, type GroupKind } from '@/lib/adminApi';
import { LoadState, useApi, useLocalLabel } from '@/components/admin/common';
import { GroupRoster } from '@/components/roster/GroupRoster';

/**
 * The boss's own screen: the departments and gangs the active character can
 * manage (GET /api/me/managed), without the staff dashboard.
 */
export function BossMenu({ citizenId, onClose }: { citizenId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const { data, error, loading, reload } = useApi(() => rosterApi.managed(citizenId), [citizenId]);
  const groups = [
    ...(data?.jobs ?? []).map((g) => ({ ...g, kind: 'job' as GroupKind })),
    ...(data?.gangs ?? []).map((g) => ({ ...g, kind: 'gang' as GroupKind })),
  ];
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const current = groups.find((g) => `${g.kind}:${g.id}` === picked) ?? groups[0];

  return (
    <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center pointer-events-auto select-none font-sans p-4">
      <div className="w-[760px] max-w-[96vw] h-[70vh] bg-card border border-border text-card-foreground rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        <header className="h-14 shrink-0 px-5 flex items-center justify-between border-b border-border">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Users className="size-4 text-primary" />
            {t('admin.team_title')}
          </div>
          <Button variant="ghost" size="icon" className="size-8" onClick={onClose} aria-label={t('admin.cancel')}>
            <X className="size-4" />
          </Button>
        </header>
        <div className="flex-1 overflow-y-auto p-5">
          <LoadState loading={loading && !data} error={error} onRetry={reload}>
            <div className="flex flex-col gap-3">
              {!current ? (
                <p className="text-xs text-muted-foreground">{t('admin.team_none')}</p>
              ) : (
                <>
                  <select
                    aria-label={t('admin.team_title')}
                    value={`${current.kind}:${current.id}`}
                    onChange={(e) => setPicked(e.target.value)}
                    className="h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground self-start"
                  >
                    {groups.map((g) => (
                      <option key={`${g.kind}:${g.id}`} value={`${g.kind}:${g.id}`}>
                        {label(g)}
                      </option>
                    ))}
                  </select>
                  <GroupRoster
                    key={`${current.kind}:${current.id}`}
                    kind={current.kind}
                    id={current.id}
                    below={current.below}
                    citizenId={citizenId}
                  />
                </>
              )}
            </div>
          </LoadState>
        </div>
      </div>
    </div>
  );
}
