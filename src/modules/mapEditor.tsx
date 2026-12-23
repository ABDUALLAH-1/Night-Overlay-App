import { lazy, Suspense, useState } from 'react';
import type { ModuleRendererProps } from './context';

// Developer-only tool behind Ctrl+Shift+M, so players never download it.
const NightMapEditor = lazy(() =>
  import('@/components/dev/NightMapEditor').then((m) => ({ default: m.NightMapEditor }))
);

/** Admin / dev map and region editor (polygons, safe/red zones, ATMs, dealerships). */
export function MapEditorModule({ ctx }: ModuleRendererProps) {
  const mapEditorOpen = ctx.isOpen('mapEditor');
  const setMapEditorOpen = ctx.set('mapEditor');
  // Stays mounted after the first open so an unsaved drawing survives closing it.
  const [mapEditorLoaded, setMapEditorLoaded] = useState(false);
  if (mapEditorOpen && !mapEditorLoaded) setMapEditorLoaded(true);
  if (!mapEditorLoaded || !ctx.can('admin.dashboard')) return null;
  return (
    <Suspense fallback={null}>
      <NightMapEditor isOpen={mapEditorOpen} onClose={() => setMapEditorOpen(false)} />
    </Suspense>
  );
}
