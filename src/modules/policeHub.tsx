import { NightPoliceHub } from '@/components/systems/NightPoliceHub';
import type { ModuleRendererProps } from './context';

/** Police department hub and roster. */
export function PoliceHubModule({ ctx }: ModuleRendererProps) {
  const { appState } = ctx;
  const policeHubOpen = ctx.isOpen('policeHub');
  const setPoliceHubOpen = ctx.set('policeHub');
  return (
    <>
      {appState === 'IN_GAME' && (
        <NightPoliceHub
          isOpen={policeHubOpen}
          onClose={() => setPoliceHubOpen(false)}
        />
      )}
    </>
  );
}
