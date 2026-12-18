import type { AppState } from '@/types';
import type { Account } from '@/lib/authApi';
import type { Language, TranslationKey } from '@/i18n';
import type { useGameStore } from '@/lib/gameStore';
import type { useVoiceEngine } from '@/hooks/useVoiceEngine';
import type { notify } from '@/lib/notify';
import type { ModuleId } from './manifest';
import type { PanelControls, PanelSetter } from './usePanels';

/** Everything a module may read or call. Built once per render by App. */
export interface ModuleContext {
  appState: AppState;
  setAppState: (state: AppState) => void;
  game: ReturnType<typeof useGameStore>;
  voice: ReturnType<typeof useVoiceEngine>;
  account: Account | null;
  robloxSession: { robloxId?: string; robloxUsername?: string };
  language: Language;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  notify: typeof notify;
  /** Permission keys from the server (display only; the server checks again). */
  can: (key: string) => boolean;
  panels: PanelControls;
  isOpen: (id: ModuleId) => boolean;
  set: (id: ModuleId) => PanelSetter;
  /** Opens or toggles a module through its roleplay rules (toast on refusal). */
  request: (id: ModuleId, how: 'open' | 'toggle', options?: { silent?: boolean }) => void;
  onLogout: () => void;
  onLogoutEverywhere: () => void;
}

export interface ModuleRendererProps {
  ctx: ModuleContext;
}
