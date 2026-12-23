import { useEffect, useState } from 'react';
import { rosterApi } from '@/lib/adminApi';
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

  // The team button shows only for a character who can manage a job or gang.
  const [isBoss, setIsBoss] = useState(false);
  const citizenId = character.citizenId;
  useEffect(() => {
    if (!pauseMenuOpen) return;
    let current = true;
    void rosterApi.managed(citizenId).then((res) => {
      if (current) setIsBoss(res.ok && res.data.jobs.length + res.data.gangs.length > 0);
    });
    return () => {
      current = false;
    };
  }, [pauseMenuOpen, citizenId]);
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
        onOpenTeam={
          isBoss
            ? () => {
                setPauseMenuOpen(false);
                ctx.request('bossMenu', 'open');
              }
            : undefined
        }
        teamLabel={ctx.t('admin.team_open')}
        onQuitGame={() => {
          setPauseMenuOpen(false);
          setAppState('SELECT_CHARACTER');
        }}
      />
    </>
  );
}
