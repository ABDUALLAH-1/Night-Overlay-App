import { useState } from 'react';
import { useTranslation } from '@/i18n';
import { rolesApi } from '@/lib/adminApi';
import { GroupRoster } from '@/components/roster/GroupRoster';
import { LoadState, useApi, useLocalLabel } from '../common';

/** Gangs: each gang's members and grades. */
export function GangsSection() {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const catalogue = useApi(() => rolesApi.catalogue(), []);
  const gangs = catalogue.data?.gangs ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const gangId = picked ?? gangs[0]?.gangId ?? null;

  return (
    <LoadState loading={catalogue.loading && !catalogue.data} error={catalogue.error} onRetry={catalogue.reload}>
      <div className="flex flex-col gap-3">
        {gangs.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>
        ) : (
          <select
            aria-label={t('admin.roles_pick_gang')}
            value={gangId ?? ''}
            onChange={(e) => setPicked(e.target.value)}
            className="h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground self-start"
          >
            {gangs.map((g) => (
              <option key={g.gangId} value={g.gangId}>
                {label(g)}
              </option>
            ))}
          </select>
        )}
        {gangId && <GroupRoster key={gangId} kind="gang" id={gangId} />}
      </div>
    </LoadState>
  );
}
