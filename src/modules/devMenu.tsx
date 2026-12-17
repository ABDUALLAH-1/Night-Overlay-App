import { lazy, Suspense } from 'react';
import { coordinateEngine } from '@/lib/coordinateEngine';

// Developer-only tools sit behind hotkeys, so players never download them.
const DevMenuBar = lazy(() => import('@/components/dev/DevMenuBar').then((m) => ({ default: m.DevMenuBar })));
import type { ModuleRendererProps } from './context';

/** Developer quick-action bar (Ctrl+Shift+D). */
export function DevMenuModule({ ctx }: ModuleRendererProps) {
  const { appState, language, notify, game } = ctx;
  const { hasItem, isPolice } = game;
  const devMenuOpen = ctx.isOpen('devMenu');
  const isDead = ctx.isOpen('death');
  const setDevMenuOpen = ctx.set('devMenu');
  const setIsDead = ctx.set('death');
  const setAtmOpen = ctx.set('atm');
  const setVehicleShopOpen = ctx.set('vehicleShop');
  const setPhoneOpen = ctx.set('phone');
  const setInventoryOpen = ctx.set('inventory');
  const setBadgeOpen = ctx.set('badge');
  const setRadioOpen = ctx.set('radio');
  const setPoliceHubOpen = ctx.set('policeHub');
  const setMdtOpen = ctx.set('mdt');
  const setMapOpen = ctx.set('map');
  const setSettingsOpen = ctx.set('settings');
  const setPauseMenuOpen = ctx.set('pauseMenu');
  const setMapEditorOpen = ctx.set('mapEditor');
  return (
    <>
      {appState === 'IN_GAME' && devMenuOpen && (
        <Suspense fallback={null}>
          <DevMenuBar
            onClose={() => setDevMenuOpen(false)}
            onToggleATM={() => {
              setAtmOpen((prev) => !prev);
            }}
            onToggleDealership={() => {
              setVehicleShopOpen((prev) => !prev);
            }}
            onTogglePhone={() => {
              if (!hasItem('phone')) {
                notify({
                  title: 'NightInventory',
                  description: language === 'ar' ? 'لا تمتلك هاتف NightPhone في حقيبتك!' : 'You do not have a NightPhone in your inventory!',
                  type: 'error',
                });
                return;
              }
              setPhoneOpen((prev) => !prev);
            }}
            onToggleInventory={() => setInventoryOpen((prev) => !prev)}
            onToggleBadge={() => {
              if (!isPolice()) {
                notify({
                  title: language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied',
                  description: language === 'ar' ? 'شارة NightBadge مخصصة لقوات الشرطة فقط!' : 'NightBadge is restricted to police officers only!',
                  type: 'error',
                });
                return;
              }
              if (!hasItem('police_badge') && !hasItem('id_card')) {
                notify({
                  title: 'NightInventory',
                  description: language === 'ar' ? 'لا تمتلك شارة NightBadge في حقيبتك!' : 'You do not have a NightBadge in your inventory!',
                  type: 'error',
                });
                return;
              }
              setBadgeOpen((prev) => !prev);
            }}
            onToggleRadio={() => {
              if (!hasItem('radio')) {
                notify({
                  title: 'NightInventory',
                  description: language === 'ar' ? 'لا تمتلك جهاز NightRadio في حقيبتك!' : 'You do not have a NightRadio in your inventory!',
                  type: 'error',
                });
                return;
              }
              setRadioOpen((prev) => !prev);
            }}
            onTogglePoliceHub={() => {
              if (!isPolice()) {
                notify({
                  title: language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied',
                  description: language === 'ar' ? 'نظام NightPoliceHub مصرح لقوات الشرطة فقط!' : 'NightPoliceHub is restricted to police officers only!',
                  type: 'error',
                });
                return;
              }
              setPoliceHubOpen((prev) => !prev);
            }}
            onToggleMDT={() => {
              if (!isPolice()) {
                notify({
                  title: language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied',
                  description: language === 'ar' ? 'حاسوب العمليات (NightMDT) مصرح لقوات الشرطة فقط!' : 'NightMDT Terminal is restricted to police officers only!',
                  type: 'error',
                });
                return;
              }
              setMdtOpen((prev) => !prev);
            }}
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
