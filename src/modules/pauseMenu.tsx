import { NightPauseMenu } from '@/components/systems/NightPauseMenu';
import type { ModuleRendererProps } from './context';

/** In-game pause menu. */
export function PauseMenuModule({ ctx }: ModuleRendererProps) {
  const { setAppState } = ctx;
  const character = ctx.game.activeCharacter;
  const pauseMenuOpen = ctx.isOpen('pauseMenu');
  const setPauseMenuOpen = ctx.set('pauseMenu');
  const setSettingsOpen = ctx.set('settings');
  const setMapOpen = ctx.set('map');
  return (
    <>
      <NightPauseMenu
        isOpen={pauseMenuOpen}
        onClose={() => setPauseMenuOpen(false)}
        character={character}
        onOpenSettings={() => {
          setPauseMenuOpen(false);
          setSettingsOpen(true);
        }}
        onOpenMap={() => {
          setPauseMenuOpen(false);
          setMapOpen(true);
        }}
        onOpenHUD={() => {
          setPauseMenuOpen(false);
          setSettingsOpen(true);
        }}
        onOpenDashboard={
          ctx.can('admin.dashboard')
            ? () => {
                setPauseMenuOpen(false);
                ctx.request('adminDashboard', 'open');
              }
            : undefined
        }
        dashboardLabel={ctx.t('admin.open')}
        onQuitGame={() => {
          setPauseMenuOpen(false);
          setAppState('SELECT_CHARACTER');
        }}
      />
    </>
  );
}
