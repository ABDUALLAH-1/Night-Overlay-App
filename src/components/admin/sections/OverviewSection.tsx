import { useTranslation } from '@/i18n';
import { dashboardApi } from '@/lib/adminApi';
import { LoadState, Pill, SectionTitle, StatCard, useApi, useLocalLabel } from '../common';

/** Section 1: who is in Night Town, at a glance. */
export function OverviewSection() {
  const { t } = useTranslation();
  const { data, error, loading, reload } = useApi(() => dashboardApi.overview(), []);
  const label = useLocalLabel();
  const staffTotal = data?.staff.reduce((n, s) => (s.level > 0 ? n + s.count : n), 0) ?? 0;
  const maxMembers = Math.max(1, ...(data?.departments.map((d) => d.members) ?? [0]));

  return (
    <LoadState loading={loading && !data} error={error} onRetry={reload}>
      {data && (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label={t('admin.overview_staff')} value={staffTotal} />
            <StatCard label={t('admin.overview_citizens')} value={data.citizens} />
            <StatCard label={t('admin.overview_characters')} value={data.characters} />
            <StatCard label={t('admin.overview_online')} value={data.onlineNow ?? '—'} />
          </div>

          <section className="flex flex-col gap-3">
            <SectionTitle>{t('admin.overview_members_by_department')}</SectionTitle>
            {data.departments.length === 0 && <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>}
            <ul className="flex flex-col gap-2">
              {data.departments.map((d) => (
                <li key={d.jobId} className="grid grid-cols-[minmax(0,180px)_1fr_auto] items-center gap-3 text-xs">
                  <span className="truncate text-foreground">{label(d)}</span>
                  <span className="h-2 rounded-full bg-muted/40 overflow-hidden">
                    <span
                      className="block h-full rounded-full bg-primary"
                      style={{ width: `${Math.round((d.members / maxMembers) * 100)}%` }}
                    />
                  </span>
                  <span className="tabular-nums text-muted-foreground">{d.members}</span>
                </li>
              ))}
            </ul>
          </section>

          <div className="grid md:grid-cols-2 gap-5">
            <section className="flex flex-col gap-3">
              <SectionTitle>{t('admin.section_staff')}</SectionTitle>
              <div className="flex flex-wrap gap-1.5">
                {data.staff
                  .filter((s) => s.level > 0)
                  .sort((a, b) => b.level - a.level)
                  .map((s) => (
                    <Pill key={s.rankId}>
                      {label(s)} · {s.count}
                    </Pill>
                  ))}
              </div>
            </section>
            <section className="flex flex-col gap-3">
              <SectionTitle>{t('admin.overview_gangs')}</SectionTitle>
              <div className="flex flex-wrap gap-1.5">
                {data.gangs.length === 0 && <span className="text-xs text-muted-foreground">{t('admin.empty')}</span>}
                {data.gangs.map((g) => (
                  <Pill key={g.gangId}>
                    {g.label} · {g.members}
                  </Pill>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}
    </LoadState>
  );
}
