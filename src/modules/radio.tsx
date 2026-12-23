import { useEffect, useState } from 'react';
import { NightRadio } from '@/components/systems/NightRadio';
import type { ModuleRendererProps } from './context';

/** Tactical LiveKit radio (vendored iframe app). */
export function RadioModule({ ctx }: ModuleRendererProps) {
  const { appState, voice, game } = ctx;
  const radioOpen = ctx.isOpen('radio');
  const setRadioOpen = ctx.set('radio');
  const inGame = appState === 'IN_GAME';

  // Closing only hides the radio, so it stays on its channel. Unmounting it is
  // what disconnects: sign-out, leaving the game, or losing the radio item.
  const [tunedIn, setTunedIn] = useState(false);
  const mayStay = inGame && game.hasItem('radio');
  if (radioOpen && mayStay && !tunedIn) setTunedIn(true);
  if (tunedIn && !mayStay) setTunedIn(false);

  useEffect(
    () =>
      window.nightosAPI?.onGameSessionUpdate?.((session) => {
        if (session.isTargetActive) return;
        setTunedIn(false);
        setRadioOpen(false);
      }),
    [setRadioOpen]
  );

  return (
    <>
      {inGame && (radioOpen || tunedIn) && (
        <NightRadio
          key={game.activeCharacter?.citizenId}
          isOpen={radioOpen}
          onClose={() => setRadioOpen(false)}
          pttActive={voice.isRadioPttActive}
        />
      )}
    </>
  );
}
