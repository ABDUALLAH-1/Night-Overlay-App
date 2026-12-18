import type { ComponentProps } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Settings } from 'lucide-react';
import type { AppState } from '@/types';
import { NightLoadingScreen } from '@/screens/NightLoadingScreen';
import { NightAuth } from '@/screens/NightAuth';
import { NightCharacters } from '@/screens/NightCharacters';

type AuthProps = ComponentProps<typeof NightAuth>;
type CharacterProps = ComponentProps<typeof NightCharacters>;

export interface PreGameRouterProps extends Omit<CharacterProps, 'onPlay'> {
  appState: AppState;
  /** The overlay is interactive, so the screens may take the mouse and keyboard. */
  visible: boolean;
  onLoadingReady: ComponentProps<typeof NightLoadingScreen>['onReady'];
  authReason: AuthProps['reason'];
  onAuthenticated: AuthProps['onAuthenticated'];
  onEnterTown: CharacterProps['onPlay'];
  onOpenSettings: () => void;
}

/** Loading → sign-in → character select, shown only while the overlay is interactive. */
export function PreGameRouter({
  appState,
  visible,
  onLoadingReady,
  authReason,
  onAuthenticated,
  onEnterTown,
  onOpenSettings,
  ...characterProps
}: PreGameRouterProps) {
  const choosingCharacter = appState === 'SELECT_CHARACTER' || appState === 'CREATE_CHARACTER';

  return (
    <>
      {/* Identity, keybinds and voice must be reachable before spawning so the
          player can fix a missing Roblox identity. */}
      {visible && choosingCharacter && (
        <button
          type="button"
          onClick={onOpenSettings}
          className="fixed top-4 right-4 z-[9995] pointer-events-auto flex items-center gap-2 rounded-lg border border-white/10 bg-[#0b0e14]/90 px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-white/25 hover:text-white"
          title="Settings (Escape)"
        >
          <Settings className="size-4" />
          <span>Settings</span>
        </button>
      )}

      <AnimatePresence mode="sync">
        {appState === 'LOADING' && (
          <NightLoadingScreen key="loading" active={visible} onReady={onLoadingReady} />
        )}

        {visible && appState === 'SIGN_IN' && (
          <NightAuth key="auth" reason={authReason} onAuthenticated={onAuthenticated} />
        )}

        {visible && choosingCharacter && (
          <NightCharacters key="charcreator" {...characterProps} onPlay={onEnterTown} />
        )}
      </AnimatePresence>
    </>
  );
}
