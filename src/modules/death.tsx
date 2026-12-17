import { NightDeath } from '@/components/hud/NightDeath';
import { coordinateEngine } from '@/lib/coordinateEngine';
import type { ModuleRendererProps } from './context';

/** Incapacitation screen (vendored iframe app; unchanged). */
export function DeathModule({ ctx }: ModuleRendererProps) {
  const { language, notify, game } = ctx;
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
                title: language === 'ar' ? 'خدمات الطوارئ' : 'Emergency Services (911)',
                description: language === 'ar' ? 'تم إرسال نداء استغاثة 911 إلى فرق الإسعاف مع إحداثيات موقعك!' : 'Emergency 911 beacon dispatched with your coordinates!',
                type: 'inform',
              });
            } else if (event === 'faceDeath' || event === 'timeExpired') {
              coordinateEngine.resetKillWatermark();
              setIsDead(false);
              notify({
                title: language === 'ar' ? 'المستشفى المركزي' : 'Central Medical Center',
                description: language === 'ar' ? 'تم إنعاشك ونقلك إلى المركز الطبي.' : 'You have been revived and transferred to the Medical Center.',
                type: 'success',
              });
            }
          }}
        />
      )}
    </>
  );
}
