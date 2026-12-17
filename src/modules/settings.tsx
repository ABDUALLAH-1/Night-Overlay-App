import { NightSettings } from '@/components/systems/NightSettings';
import type { ModuleRendererProps } from './context';

/** Settings, keybinds and account. */
export function SettingsModule({ ctx }: ModuleRendererProps) {
  const { robloxSession, account } = ctx;
  const character = ctx.game.activeCharacter;
  const settingsOpen = ctx.isOpen('settings');
  const setSettingsOpen = ctx.set('settings');
  const handleLogout = async () => ctx.onLogout();
  const handleLogoutEverywhere = async () => ctx.onLogoutEverywhere();
  return (
    <>
      <NightSettings
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        robloxSession={robloxSession}
        character={character}
        account={account}
        onLogout={() => {
          void handleLogout();
        }}
        onLogoutEverywhere={() => {
          void handleLogoutEverywhere();
        }}
      />
    </>
  );
}
