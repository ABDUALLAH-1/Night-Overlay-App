import { NightBadge } from '@/components/systems/NightBadge';
import type { ModuleRendererProps } from './context';

/** Identity / police badge card. */
export function BadgeModule({ ctx }: ModuleRendererProps) {
  const { activeCharacter: character, isPolice } = ctx.game;
  const badgeOpen = ctx.isOpen('badge');
  const setBadgeOpen = ctx.set('badge');
  return (
    <>
      {character && (
        <NightBadge
          isOpen={badgeOpen}
          character={character}
          photoUrl={ctx.account?.picture}
          isPolice={isPolice()}
          onClose={() => setBadgeOpen(false)}
        />
      )}
    </>
  );
}
