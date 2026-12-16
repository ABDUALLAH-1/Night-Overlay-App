/**
 * Tauri v2 Bridge Adapter for NightOS Overlay
 * Provides 100% drop-in compatibility with window.electronAPI.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import type {
  WidgetRect,
  DisplayConfig,
  GameSessionPayload,
  NightOSOverlayAPI,
  HotkeyIPCEvent,
  Diagnostics,
} from '@/overlayApi';
import { normalizeKey, GLOBAL_HOTKEY_ACTIONS, isGlobalCapableKey } from '@/lib/settingsStore';

// Only the top-level overlay page owns the native bridge. A copy of the app
// loaded inside an iframe must not drive the window, focus or hit-test.
const isTopLevelWindow = (() => {
  if (typeof window === 'undefined') return false;
  try {
    return window.top === window;
  } catch {
    return false;
  }
})();

export const isTauriEnvironment =
  isTopLevelWindow && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);

const localWidgetRects = new Map<string, WidgetRect>();

// ─── Global keybinds (see docs/REVIVAL-CONTRACT.md) ───────────────────────
const VK_CAPSLOCK = 0x14;

let lastKeybinds: Record<string, string> | null = null;

/** Virtual-key code of an F-key (F1 = 0x70), or null for any other key. */
function functionKeyVk(key: string | undefined): number | null {
  if (!key || !isGlobalCapableKey(key)) return null;
  return 0x6f + Number(normalizeKey(key).slice(1));
}

function sendKeybinds() {
  if (!isTauriEnvironment || !lastKeybinds) return;
  const binds = lastKeybinds;

  const bindings: { vk: number; system: string }[] = [];
  for (const system of GLOBAL_HOTKEY_ACTIONS) {
    const vk = functionKeyVk(binds[system]);
    if (vk !== null) bindings.push({ vk, system });
  }

  // Push-to-talk is held, not typed: CapsLock unless the radio key is an F-key.
  const pttVk = functionKeyVk(binds.radioPtt) ?? VK_CAPSLOCK;

  invoke('set_keybinds', { bindings, pttVk }).catch(() => {});
}

/** The browser preview has no Rust side, so it reports the screen it runs on. */
function browserDisplayConfig(): DisplayConfig {
  return {
    currentDisplayId: 'auto',
    activeDisplayId: 0,
    displays: [
      {
        id: 0,
        name: 'Browser',
        bounds: { x: 0, y: 0, width: window.screen.width, height: window.screen.height },
        scaleFactor: window.devicePixelRatio,
        isPrimary: true,
        isSelected: true,
      },
    ],
  };
}

function getDisplayConfig(): Promise<DisplayConfig> {
  if (!isTauriEnvironment) return Promise.resolve(browserDisplayConfig());
  return invoke<DisplayConfig>('get_display_config');
}

/**
 * Subscribes to a Rust event. In the browser preview (`npm run dev:web`) there
 * is no Tauri runtime, so this is a no-op instead of an unhandled rejection.
 */
function onTauriEvent<T>(event: string, handler: (payload: T) => void): () => void {
  if (!isTauriEnvironment) return () => {};
  const unlistenPromise = listen<T>(event, (e) => handler(e.payload));
  return () => {
    unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
  };
}

export const tauriApi: NightOSOverlayAPI = {
  hideOverlay: () => {
    if (!isTauriEnvironment) return;
    try {
      getCurrentWebviewWindow().hide();
    } catch {
      // Ignored if window handle not ready
    }
  },

  showOverlay: () => {
    if (!isTauriEnvironment) return;
    try {
      getCurrentWebviewWindow().show();
    } catch {
      // Ignored if window handle not ready
    }
  },

  getScreenSize: async () => {
    try {
      const config = await getDisplayConfig();
      const primary = config.displays.find((d) => d.isPrimary) || config.displays[0];
      return {
        width: primary?.bounds.width ?? window.innerWidth,
        height: primary?.bounds.height ?? window.innerHeight,
      };
    } catch {
      return {
        width: window.innerWidth,
        height: window.innerHeight,
      };
    }
  },

  getDisplays: getDisplayConfig,

  setDisplay: getDisplayConfig,

  onDisplaysChanged: (callback: (config: DisplayConfig) => void) =>
    onTauriEvent<DisplayConfig>('displays-changed', callback),

  getVersion: async () => '1.0.0-tauri-v2',

  getDiagnostics: async (): Promise<Diagnostics> => {
    return invoke('get_diagnostics');
  },

  setIgnoreMouseEvents: (ignore: boolean) => {
    invoke('set_ignore_mouse_events', { ignore }).catch(() => {});
  },

  getGameSession: async (): Promise<GameSessionPayload> => {
    return invoke('get_game_session');
  },

  onGameSessionUpdate: (callback: (session: GameSessionPayload) => void) =>
    onTauriEvent<GameSessionPayload>('game-session-update', callback),

  onHotkeyToggle: (callback: (system: string) => void) =>
    onTauriEvent<string>('hotkey-toggle', callback),

  onVoiceHotkey: (callback: (event: HotkeyIPCEvent) => void) =>
    onTauriEvent<boolean>('radio-ptt-state', (pressed) =>
      callback({ action: pressed ? 'radio-down' : 'radio-up', timestamp: Date.now() })
    ),

  quit: () => {
    if (!isTauriEnvironment) return;
    invoke('exit_app').catch(() => {
      getCurrentWebviewWindow().close().catch(() => {});
    });
  },

  forceOverlay: () => {
    invoke('force_overlay').catch(() => {});
  },

  focusWindow: () => {
    if (!isTauriEnvironment) return;
    invoke('focus_window').catch(() => {
      getCurrentWebviewWindow().setFocus().catch(() => {});
    });
  },

  restorePreviousFocus: () => {
    if (!isTauriEnvironment) return;
    invoke('restore_previous_focus').catch(() => {});
  },

  onForceOverlay: (callback: () => void) => onTauriEvent('night:force-overlay', () => callback()),

  updateKeybinds: (binds: Record<string, string>) => {
    lastKeybinds = binds;
    sendKeybinds();
  },

  registerWidgetRect: (rect: WidgetRect) => {
    localWidgetRects.set(rect.id, rect);
    invoke('set_widget_rects', {
      source: 'renderer',
      rects: Array.from(localWidgetRects.values()),
    }).catch(() => {});
  },

  unregisterWidgetRect: (id: string) => {
    localWidgetRects.delete(id);
    invoke('set_widget_rects', {
      source: 'renderer',
      rects: Array.from(localWidgetRects.values()),
    }).catch(() => {});
  },

  setInGameMode: (inGame: boolean) => {
    invoke('set_game_mode', { inGame }).catch(() => {});
  },

  setPlayerIdentity: (username?: string, id?: string) => {
    invoke('set_player_identity', { robloxUsername: username, robloxId: id }).catch(() => {});
  },

  takeCameraPhoto: async (): Promise<string> => {
    return invoke<string>('take_camera_photo');
  },

  captureScreen: async (): Promise<string | null> => {
    try {
      return await invoke<string>('take_camera_photo');
    } catch {
      return null;
    }
  },

  auth: {
    getHwid: async () => {
      return invoke('get_device_hwid');
    },
    openExternal: (url: string) => {
      window.open(url, '_blank');
    },
  },

  db: {
    getStatus: async () => ({ connected: true, database: 'night_town_rp', error: null }),
    getCharacters: async (robloxId?: string) => {
      try {
        if (!robloxId) return [];
        const res = await fetch(`/api/player/${robloxId}/characters`, {
          headers: { 'x-nightos-client': 'desktop' },
        });
        if (res.ok) {
          const data = await res.json();
          return Array.isArray(data.characters) ? data.characters : [];
        }
      } catch (err) {
        console.warn('[tauriApi.db] getCharacters offline fallback:', err);
      }
      return [];
    },
    createCharacter: async (charData: any, robloxId?: string) => {
      try {
        if (!robloxId) return null;
        const res = await fetch(`/api/player/${robloxId}/characters`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
          body: JSON.stringify(charData),
        });
        if (res.ok) {
          const data = await res.json();
          return data.character;
        }
      } catch (err) {
        console.warn('[tauriApi.db] createCharacter error:', err);
      }
      return null;
    },
    deleteCharacter: async (citizenId: string) => {
      try {
        const res = await fetch(`/api/player/character/${citizenId}`, {
          method: 'DELETE',
          headers: { 'x-nightos-client': 'desktop' },
        });
        return res.ok;
      } catch {
        return false;
      }
    },
    updateCharacter: async (citizenId: string, updates: any) => {
      try {
        const res = await fetch(`/api/player/character/${citizenId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
          body: JSON.stringify(updates),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
    updateInventory: async (citizenId: string, items: any[], revision?: string | null) => {
      try {
        const res = await fetch(`/api/player/character/${encodeURIComponent(citizenId)}/inventory`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
          body: JSON.stringify(revision === undefined ? { items } : { items, revision }),
        });
        const body = await res.json().catch(() => ({}));
        return {
          success: res.ok,
          conflict: res.status === 409 && body.error === 'inventory_changed',
          items: Array.isArray(body.items) ? body.items : undefined,
          revision: typeof body.revision === 'string' || body.revision === null ? body.revision : undefined,
        };
      } catch {
        return { success: false };
      }
    },
    updateVehicleState: async (
      plate: string,
      state: 'stored' | 'out' | 'impounded',
      garage?: string
    ) => {
      try {
        const res = await fetch(`/api/player/vehicle/${plate}/state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
          body: JSON.stringify({ state, garage }),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
    updateCharacterPin: async (citizenId: string, newPin: string) => {
      try {
        const res = await fetch(`/api/player/character/${encodeURIComponent(citizenId)}/pin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
          body: JSON.stringify({ pin: newPin }),
        });
        const body = await res.json().catch(() => ({}));
        return { success: res.ok, revision: typeof body.revision === 'string' ? body.revision : undefined };
      } catch {
        return { success: false };
      }
    },
    transferItem: async (fromCitizenId: string, toCitizenId: string, fromSlotIndex: number, amount = 1) => {
      try {
        const res = await fetch(`/api/player/character/${encodeURIComponent(fromCitizenId)}/inventory/give`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
          body: JSON.stringify({ slot: fromSlotIndex, amount, targetCitizenId: toCitizenId }),
        });
        const body = await res.json().catch(() => ({}));
        return res.ok
          ? {
              success: true,
              items: Array.isArray(body.items) ? body.items : undefined,
              revision: typeof body.revision === 'string' ? body.revision : undefined,
            }
          : { success: false, error: body.message || body.error || 'Transfer failed' };
      } catch {
        return { success: false, error: 'Server unreachable' };
      }
    },
    registerUser: async (robloxId: string, robloxUsername: string) => {
      try {
        const res = await fetch('/api/auth/roblox-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
          body: JSON.stringify({ robloxId, robloxUsername }),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
  },
};

// Mount window.nightosAPI & backward-compatible window.electronAPI
if (isTopLevelWindow) {
  const target = window as unknown as { nightosAPI: NightOSOverlayAPI; electronAPI: NightOSOverlayAPI };
  target.nightosAPI = tauriApi;
  if (isTauriEnvironment || !window.electronAPI) target.electronAPI = tauriApi;
}
