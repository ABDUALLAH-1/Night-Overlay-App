import { useEffect, useState } from 'react';
import { Gavel } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/i18n';
import { courtApi, type CourtCaseSummary } from '@/lib/court';

/**
 * F6 opens a police, EMS or DOT character's job screen, so this is their way to
 * a case against them. Shows only when there is one.
 */
export function MyCaseLink({ citizenId, onOpen, className }: { citizenId: string; onOpen: () => void; className?: string }) {
  const { t } = useTranslation();
  const [accused, setAccused] = useState(false);

  useEffect(() => {
    let stale = false;
    void courtApi.cases(citizenId).then((res) => {
      const cases = res.ok ? ((res.body.cases as CourtCaseSummary[] | undefined) ?? []) : [];
      if (!stale) setAccused(cases.some((c) => c.isDefendant));
    });
    return () => {
      stale = true;
    };
  }, [citizenId]);

  if (!accused) return null;
  return (
    <Button type="button" size="sm" variant="outline" className={className} onClick={onOpen}>
      <Gavel className="size-3.5" />
      {t('court.my_case')}
    </Button>
  );
}
