import { NightDeath } from '@/components/hud/NightDeath';
import { coordinateEngine } from '@/lib/coordinateEngine';
import type { ModuleRendererProps } from './context';

/**
 * The one place EMS dispatch plugs into later. Until it exists, say so
 * instead of claiming that help is on the way.
 */
function requestEmergencyHelp({ notify, t }: ModuleRendererProps['ctx']) {
  notify({
    title: t('ui.death_module.emergency_services_911'),
    description: t('ui.death_module.dispatch_not_connected'),
    type: 'inform',
  });
}

/** Incapacitation screen (vendored iframe app; unchanged). */
export function DeathModule({ ctx }: ModuleRendererProps) {
  const { t, notify } = ctx;
  const isDead = ctx.isOpen('death');
  const setIsDead = ctx.set('death');
  return (
    <>
      {isDead && (
        <NightDeath
          isOpen={isDead}
          robloxId={ctx.account?.robloxId}
          avatarUrl={ctx.account?.picture}
          onEvent={(event) => {
            if (event === 'callEmergency') {
              requestEmergencyHelp(ctx);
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
