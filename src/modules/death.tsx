import { NightDeath } from '@/components/hud/NightDeath';
import { activePhone, phoneDeviceId } from '@/lib/activePhone';
import { coordinateEngine } from '@/lib/coordinateEngine';
import type { ModuleRendererProps } from './context';

/**
 * The death screen's button: a real 911 report to dispatch, sent from the phone
 * the character carries. EMS takes these over once it exists.
 */
export async function requestEmergencyHelp({ notify, t, game }: ModuleRendererProps['ctx']) {
  const title = t('ui.death_module.emergency_services_911');
  const tell = (key: Parameters<typeof t>[0], type: 'success' | 'error' = 'error') => notify({ title, description: t(key), type });
  const character = game.activeCharacter;
  const phone = activePhone(character);
  if (!phone) return tell('ui.death_module.no_phone');
  const deviceId = phoneDeviceId(phone);
  const query = deviceId ? `?device=${encodeURIComponent(deviceId)}` : '';
  try {
    const res = await fetch(`/api/phone/${encodeURIComponent(character.citizenId)}/911${query}`, {
      method: 'POST',
      headers: { 'x-nightos-client': 'desktop', 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: t('ui.death_module.report_message') }),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.success) return tell('ui.incoming_call.emergency_sent', 'success');
    if (res.status === 429) return tell('ui.incoming_call.emergency_wait');
    return tell(body?.error === 'jailed' ? 'ui.incoming_call.jailed' : 'ui.incoming_call.emergency_failed');
  } catch {
    return tell('ui.incoming_call.emergency_failed');
  }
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
