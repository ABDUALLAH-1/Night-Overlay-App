import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { motion } from 'framer-motion';
import { Activity, Briefcase, ClipboardList, KeyRound, LayoutDashboard, Link2, Package, Shield, Swords, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTranslation, type TranslationKey } from '@/i18n';
import { usePermissions } from '@/lib/permissions';
import { OverviewSection } from './sections/OverviewSection';
import { StaffSection } from './sections/StaffSection';
import { CitizensSection } from './sections/CitizensSection';
import { PlayerPage } from './sections/PlayerPage';
import { useLocalLabel } from './common';
import { AuditSection } from './sections/AuditSection';
import { RolesSection } from './roles/RolesSection';
import { DepartmentsSection } from './sections/DepartmentsSection';
import { GangsSection } from './sections/GangsSection';
import { MappingsSection } from './sections/MappingsSection';
import { ItemsSection } from './sections/ItemsSection';

export type DashboardSectionId = 'overview' | 'staff' | 'citizens' | 'departments' | 'gangs' | 'roles' | 'mapping' | 'items' | 'audit';

interface SectionDef {
  id: DashboardSectionId;
  title: TranslationKey;
  icon: ComponentType<{ className?: string }>;
  /** Shown only with this key (or any of these keys); the server refuses the data anyway. */
  permission: string | readonly string[];
}

/**
 * Dashboard sections in menu order (docs/ROLES-PERMISSIONS.md section 10).
 * Each one appears only for staff whose keys allow it.
 */
export const DASHBOARD_SECTIONS: readonly SectionDef[] = [
  { id: 'overview', title: 'admin.section_overview', icon: LayoutDashboard, permission: 'admin.dashboard' },
  { id: 'staff', title: 'admin.section_staff', icon: Shield, permission: 'admin.players.view' },
  { id: 'citizens', title: 'admin.section_citizens', icon: Users, permission: 'admin.players.view' },
  {
    id: 'departments',
    title: 'admin.section_departments',
    icon: Briefcase,
    permission: ['jobs.assign.any', 'jobs.assign.law_enforcement'],
  },
  { id: 'gangs', title: 'admin.section_gangs', icon: Swords, permission: 'jobs.assign.any' },
  { id: 'roles', title: 'admin.section_roles', icon: KeyRound, permission: 'admin.roles.edit' },
  { id: 'mapping', title: 'admin.section_mapping', icon: Link2, permission: 'admin.mappings.edit' },
  { id: 'items', title: 'admin.section_items', icon: Package, permission: 'admin.items.edit' },
  { id: 'audit', title: 'admin.section_audit', icon: ClipboardList, permission: 'admin.audit.view' },
];

/** Sections the given keys may see, in menu order. */
export function visibleSections(can: (key: string) => boolean): SectionDef[] {
  // No dashboard at all without admin.dashboard (a deny such as vacation removes it).
  if (!can('admin.dashboard')) return [];
  return DASHBOARD_SECTIONS.filter((s) => (typeof s.permission === 'string' ? [s.permission] : s.permission).some(can));
}

export function OwnerDashboard({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const localLabel = useLocalLabel();
  const { can, staffRank } = usePermissions();
  const sections = useMemo(() => visibleSections(can), [can]);
  const [active, setActive] = useState<DashboardSectionId>('overview');
  const [player, setPlayer] = useState<string | null>(null);

  // A section the keys no longer allow falls back to the first one allowed.
  useEffect(() => {
    if (sections.length && !sections.some((s) => s.id === active)) setActive(sections[0].id);
  }, [sections, active]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;
  const openPlayer = (accountId: string) => setPlayer(accountId);
  const current = sections.find((s) => s.id === active);

  return (
    <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center pointer-events-auto select-none font-sans p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-[1100px] max-w-[96vw] h-[86vh] bg-card border border-border text-card-foreground rounded-2xl flex flex-col overflow-hidden shadow-2xl"
      >
        <header className="h-14 shrink-0 px-6 flex items-center justify-between border-b border-border">
          <div className="flex items-center gap-3">
            <div className="size-8 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary">
              <Activity className="size-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-foreground">{t('admin.title')}</h1>
              <p className="text-xs text-muted-foreground">
                {staffRank ? `${localLabel(staffRank)} · ` : ''}
                {t('admin.subtitle')}
              </p>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('admin.close')} className="size-8">
            <X className="size-4" />
          </Button>
        </header>

        <div className="flex-1 min-h-0 flex">
          <nav className="w-52 shrink-0 border-e border-border p-2 flex flex-col gap-0.5 overflow-y-auto">
            {sections.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setActive(s.id);
                  setPlayer(null);
                }}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-start transition-colors ${
                  s.id === active && !player
                    ? 'bg-primary/15 text-primary font-semibold'
                    : 'text-muted-foreground hover:bg-muted/40 hover:text-foreground'
                }`}
              >
                <s.icon className="size-4" />
                {t(s.title)}
              </button>
            ))}
          </nav>

          <main className="flex-1 min-w-0 overflow-y-auto p-6 select-text">
            {sections.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('admin.not_allowed')}</p>
            ) : player ? (
              <PlayerPage accountId={player} onBack={() => setPlayer(null)} />
            ) : (
              <>
                {current && <h2 className="text-lg font-semibold text-foreground mb-4">{t(current.title)}</h2>}
                {active === 'overview' && <OverviewSection />}
                {active === 'staff' && <StaffSection onOpenPlayer={openPlayer} />}
                {active === 'citizens' && <CitizensSection onOpenPlayer={openPlayer} />}
                {active === 'departments' && <DepartmentsSection />}
                {active === 'gangs' && <GangsSection />}
                {active === 'roles' && <RolesSection />}
                {active === 'mapping' && <MappingsSection />}
                {active === 'items' && <ItemsSection />}
                {active === 'audit' && <AuditSection />}
              </>
            )}
          </main>
        </div>
      </motion.div>
    </div>
  );
}
