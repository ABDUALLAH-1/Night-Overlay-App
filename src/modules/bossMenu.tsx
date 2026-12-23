import { lazy, Suspense } from 'react';
import type { ModuleRendererProps } from './context';

// Bosses only and rarely opened: loaded on demand.
const BossMenu = lazy(() => import('@/components/boss/BossMenu').then((m) => ({ default: m.BossMenu })));

/** A department or gang boss's roster screen (roles plan section 9). */
export function BossMenuModule({ ctx }: ModuleRendererProps) {
  if (!ctx.isOpen('bossMenu')) return null;
  return (
    <Suspense fallback={null}>
      <BossMenu citizenId={ctx.game.activeCharacter.citizenId} onClose={() => ctx.set('bossMenu')(false)} />
    </Suspense>
  );
}
