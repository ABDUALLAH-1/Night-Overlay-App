import { NightMap } from '@/components/systems/NightMap';
import type { ModuleRendererProps } from './context';

/** Liberty County map. */
export function MapModule({ ctx }: ModuleRendererProps) {
  const character = ctx.game.activeCharacter;
  const mapOpen = ctx.isOpen('map');
  const setMapOpen = ctx.set('map');
  return (
    <>
      <NightMap
        isOpen={mapOpen}
        onClose={() => setMapOpen(false)}
        character={character}
      />
    </>
  );
}
