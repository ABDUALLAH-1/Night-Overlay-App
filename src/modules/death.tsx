import { NightDeath } from '@/components/hud/NightDeath';
import { coordinateEngine } from '@/lib/coordinateEngine';
import type { ModuleRendererProps } from './context';

/** Incapacitation screen (vendored iframe app; unchanged). */
export function DeathModule({ ctx }: ModuleRendererProps) {
  const { t, notify, game } = ctx;
  const playerId = game.activeCharacter?.citizenId || '000';
  const isDead = ctx.isOpen('death');
  const setIsDead = ctx.set('death');
  return (
    <>
      {isDead && (
        <NightDeath
          isOpen={isDead}
          playerId={playerId}
          onEvent={(event) => {
            if (event === 'callEmergency') {
              notify({
                title: t('ui.death_module.emergency_services_911'),
                description: t('ui.death_module.emergency_911_beacon_dispatched_with'),
                type: 'inform',
              });
            } else if (event === 'faceDeath' || event === 'timeExpired') {
              coordinateEngine.resetKillWatermark();
              setIsDead(false);
              notify({
                title: t('ui.death_module.central_medical_center'),
                description: t('ui.death_module.you_have_been_revived_and'),
                type: 'success',
              });
            }
          }}
        />
      )}
    </>
  );
}
