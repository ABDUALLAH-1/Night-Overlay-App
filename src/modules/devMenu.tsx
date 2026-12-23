import { lazy, Suspense } from 'react';
import { coordinateEngine } from '@/lib/coordinateEngine';

// Developer-only tools sit behind hotkeys, so players never download them.
const DevMenuBar = lazy(() => import('@/components/dev/DevMenuBar').then((m) => ({ default: m.DevMenuBar })));
import type { ModuleRendererProps } from './context';

/** Developer quick-action bar (Ctrl+Shift+D). */
export function DevMenuModule({ ctx }: ModuleRendererProps) {
  const { appState } = ctx;
  const devMenuOpen = ctx.isOpen('devMenu');
  const isDead = ctx.isOpen('death');
  const setDevMenuOpen = ctx.set('devMenu');
  const setIsDead = ctx.set('death');
  const setAtmOpen = ctx.set('atm');
  const setVehicleShopOpen = ctx.set('vehicleShop');
  const setInventoryOpen = ctx.set('inventory');
  const setMapOpen = ctx.set('map');
  const setSettingsOpen = ctx.set('settings');
  const setPauseMenuOpen = ctx.set('pauseMenu');
  const setMapEditorOpen = ctx.set('mapEditor');
  return (
    <>
      {appState === 'IN_GAME' && devMenuOpen && ctx.can('admin.dashboard') && (
        <Suspense fallback={null}>
          <DevMenuBar
            onClose={() => setDevMenuOpen(false)}
            onToggleATM={() => {
              setAtmOpen((prev) => !prev);
            }}
            onToggleDealership={() => {
              setVehicleShopOpen((prev) => !prev);
            }}
            onTogglePhone={() => ctx.request('phone', 'toggle')}
            onToggleInventory={() => setInventoryOpen((prev) => !prev)}
            onToggleBadge={() => ctx.request('badge', 'toggle')}
            onToggleRadio={() => ctx.request('radio', 'toggle')}
            onTogglePoliceHub={() => ctx.request('policeHub', 'toggle')}
            onToggleMDT={() => ctx.request('mdt', 'toggle')}
            onToggleDeath={() => {
              if (isDead) {
                coordinateEngine.resetKillWatermark();
                setIsDead(false);
              } else {
                coordinateEngine.simulateKill('Suspect_99:77102');
              }
            }}
            onToggleMap={() => setMapOpen((prev) => !prev)}
            onToggleSettings={() => setSettingsOpen((prev) => !prev)}
            onTogglePauseMenu={() => setPauseMenuOpen((prev) => !prev)}
            onToggleMapEditor={() => setMapEditorOpen((prev) => !prev)}
          />
        </Suspense>
      )}
    </>
  );
}
