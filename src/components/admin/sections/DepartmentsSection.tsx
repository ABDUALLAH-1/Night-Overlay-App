import { useState } from 'react';
import { useTranslation } from '@/i18n';
import { usePermissions } from '@/lib/permissions';
import { useGameStore } from '@/lib/gameStore';
import { rolesApi } from '@/lib/adminApi';
import { GroupRoster } from '@/components/roster/GroupRoster';
import { LoadState, useApi, useLocalLabel } from '../common';

const SELECT = 'h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground';

/**
 * Departments: a job's roster, with hire, promote, demote and fire. Staff with
 * `jobs.assign.any` see every job; `jobs.assign.law_enforcement` sees police
 * jobs only. The server checks the grade rules and the Discord floor.
 */
export function DepartmentsSection() {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const { can } = usePermissions();
  // Law-enforcement access depends on the character the staff member is playing.
  const citizenId = useGameStore().activeCharacter.citizenId;
  const catalogue = useApi(() => rolesApi.catalogue(), []);
  const jobs = (catalogue.data?.jobs ?? []).filter(
    (j) => j.jobId !== 'unemployed' && (can('jobs.assign.any') || j.category === 'police')
  );
  const [picked, setPicked] = useState<string | null>(null);
  const jobId = picked ?? jobs[0]?.jobId ?? null;

  return (
    <LoadState loading={catalogue.loading && !catalogue.data} error={catalogue.error} onRetry={catalogue.reload}>
      <div className="flex flex-col gap-3">
        {jobs.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>
        ) : (
          <select
            aria-label={t('admin.roles_pick_job')}
            value={jobId ?? ''}
            onChange={(e) => setPicked(e.target.value)}
            className={`${SELECT} self-start`}
          >
            {jobs.map((j) => (
              <option key={j.jobId} value={j.jobId}>
                {label(j)}
              </option>
            ))}
          </select>
        )}
        {jobId && <GroupRoster key={jobId} kind="job" id={jobId} citizenId={citizenId || undefined} />}
      </div>
    </LoadState>
  );
}
