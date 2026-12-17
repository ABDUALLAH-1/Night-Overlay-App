import { NightRadio } from '@/components/systems/NightRadio';
import type { ModuleRendererProps } from './context';

/** Tactical LiveKit radio (vendored iframe app; unchanged). */
export function RadioModule({ ctx }: ModuleRendererProps) {
  const { appState, voice } = ctx;
  const radioOpen = ctx.isOpen('radio');
  const setRadioOpen = ctx.set('radio');
  return (
    <>
      {appState === 'IN_GAME' && (
        <NightRadio
          isOpen={radioOpen}
          onClose={() => setRadioOpen(false)}
          pttActive={voice.isRadioPttActive}
        />
      )}
    </>
  );
}
