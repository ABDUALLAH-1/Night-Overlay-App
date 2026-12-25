import { NightDotMdt } from '@/components/systems/NightDotMdt';
import type { ModuleRendererProps } from './context';

/** DOT department screen. */
export function DotMdtModule({ ctx }: ModuleRendererProps) {
  const setOpen = ctx.set('dotMdt');
  if (ctx.appState !== 'IN_GAME' || !ctx.isOpen('dotMdt')) return null;
  return (
    <NightDotMdt
      citizenId={ctx.game.activeCharacter.citizenId}
      onClose={() => setOpen(false)}
      onMyCase={() => {
        setOpen(false);
        ctx.set('courtLaptop')(true);
      }}
    />
  );
}
