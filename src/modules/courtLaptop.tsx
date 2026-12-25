import { NightCourtLaptop } from '@/components/systems/NightCourtLaptop';
import type { ModuleRendererProps } from './context';

/** Court screen for judges, lawyers and anyone with a case. */
export function CourtLaptopModule({ ctx }: ModuleRendererProps) {
  const setOpen = ctx.set('courtLaptop');
  if (ctx.appState !== 'IN_GAME' || !ctx.isOpen('courtLaptop')) return null;
  return <NightCourtLaptop citizenId={ctx.game.activeCharacter.citizenId} onClose={() => setOpen(false)} />;
}
