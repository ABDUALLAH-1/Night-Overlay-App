import { NightEmsHub } from '@/components/systems/NightEmsHub';
import type { ModuleRendererProps } from './context';

/** EMS department screen. */
export function EmsHubModule({ ctx }: ModuleRendererProps) {
  const setOpen = ctx.set('emsHub');
  if (ctx.appState !== 'IN_GAME') return null;
  return <NightEmsHub isOpen={ctx.isOpen('emsHub')} citizenId={ctx.game.activeCharacter.citizenId} onClose={() => setOpen(false)} />;
}
