import { useEffect, useRef } from 'react';
import { NightDeath } from '@/components/hud/NightDeath';
import { coordinateEngine } from '@/lib/coordinateEngine';
import { EMS_SIGNAL_EVENT, emsApi } from '@/lib/ems';
import type { ModuleRendererProps } from './context';

const TREATMENT_POLL_MS = 5000;

/** The death screen's button: a medical 911 call to EMS. No phone needed. */
export async function requestEmergencyHelp({ notify, t, game }: ModuleRendererProps['ctx']) {
  const title = t('ui.death_module.emergency_services_911');
  const tell = (key: Parameters<typeof t>[0], type: 'success' | 'error' = 'error') => notify({ title, description: t(key), type });
  const res = await emsApi.down(game.activeCharacter.citizenId, t('ui.death_module.report_message'));
  if (res.ok) return tell('ui.incoming_call.emergency_sent', 'success');
  if (res.status === 429) return tell('ui.incoming_call.emergency_wait');
  return tell(res.error === 'jailed' ? 'ui.incoming_call.jailed' : 'ui.incoming_call.emergency_failed');
}

/** Incapacitation screen (vendored iframe app; unchanged). */
export function DeathModule({ ctx }: ModuleRendererProps) {
  const { t, notify } = ctx;
  const isDead = ctx.isOpen('death');
  const setIsDead = ctx.set('death');
  const citizenId = ctx.game.activeCharacter?.citizenId;
  // The context is rebuilt every render; the watcher below must not restart with it.
  const latest = useRef({ t, notify });
  useEffect(() => {
    latest.current = { t, notify };
  });

  // While down, ask whether EMS has treated this character; the voice room also hints it.
  useEffect(() => {
    if (!isDead || !citizenId) return;
    const since = Date.now();
    let done = false;
    const check = async () => {
      const res = await emsApi.treatment(citizenId, since);
      if (done || !res.ok || res.body.treated !== true) return;
      done = true;
      coordinateEngine.resetKillWatermark();
      setIsDead(false);
      const { t, notify } = latest.current;
      notify({
        title: t('ui.death_module.central_medical_center'),
        description: t('ui.death_module.treated_by', { name: String(res.body.by || 'EMS') }),
        type: 'success',
      });
    };
    const onSignal = () => void check();
    const timer = window.setInterval(onSignal, TREATMENT_POLL_MS);
    window.addEventListener(EMS_SIGNAL_EVENT, onSignal);
    return () => {
      done = true;
      window.clearInterval(timer);
      window.removeEventListener(EMS_SIGNAL_EVENT, onSignal);
    };
  }, [isDead, citizenId, setIsDead]);

  return (
    <>
      {isDead && (
        <NightDeath
          isOpen={isDead}
          robloxId={ctx.account?.robloxId}
          avatarUrl={ctx.account?.picture}
          onEvent={(event) => {
            if (event === 'callEmergency') {
              void requestEmergencyHelp(ctx);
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
