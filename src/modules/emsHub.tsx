import { NightEmsHub } from '@/components/systems/NightEmsHub';
import type { ModuleRendererProps } from './context';

/** EMS department screen. */
export function EmsHubModule({ ctx }: ModuleRendererProps) {
  const setOpen = ctx.set('emsHub');
  if (ctx.appState !== 'IN_GAME' || !ctx.isOpen('emsHub')) return null;
  return (
    <NightEmsHub
      citizenId={ctx.game.activeCharacter.citizenId}
      onClose={() => setOpen(false)}
      onMyCase={() => {
        setOpen(false);
        ctx.set('courtLaptop')(true);
      }}
    />
  );
}
