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
import { normalizeKey, GLOBAL_HOTKEY_ACTIONS } from '@/lib/settingsStore';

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
const VK_TAB = 0x09;
const VK_CAPSLOCK = 0x14;
const VK_ESCAPE = 0x1b;
const VK_E = 0x45;
const VK_BY_NAME: Record<string, number> = {
  Tab: VK_TAB,
  Space: 0x20,
  CapsLock: VK_CAPSLOCK,
  Escape: VK_ESCAPE,
};

let lastKeybinds: Record<string, string> | null = null;
let interactAvailable = false;

function keyToVk(key: string | undefined): number | null {
  const k = normalizeKey(key ?? '');
  if (/^[a-z]$/.test(k)) return k.toUpperCase().charCodeAt(0);
  if (/^[0-9]$/.test(k)) return k.charCodeAt(0);
  const fn = /^F(\d{1,2})$/.exec(k);
  if (fn) {
    const n = Number(fn[1]);
    return n >= 1 && n <= 24 ? 0x6f + n : null;
  }
  return VK_BY_NAME[k] ?? null;
}

const isLetterVk = (vk: number) => vk >= 0x41 && vk <= 0x5a;

// Letters and Tab would fire while the player types in Roblox chat, and a
// global Escape would open the pause menu with Roblox's own menu. Those keys
// keep working through the window keydown handlers while the overlay is focused.
function sendKeybinds() {
  if (!isTauriEnvironment || !lastKeybinds) return;
  const binds = lastKeybinds;

  const bindings: { vk: number; system: string }[] = [];
  for (const system of GLOBAL_HOTKEY_ACTIONS) {
    const vk = keyToVk(binds[system]);
    if (vk === null || vk === VK_ESCAPE || vk === VK_TAB || isLetterVk(vk)) continue;
    bindings.push({ vk, system });
  }
  if (interactAvailable) bindings.push({ vk: VK_E, system: 'interact' });

  const radioPttVk = keyToVk(binds.radioPtt);
  const pttVk = radioPttVk === null || isLetterVk(radioPttVk) ? VK_CAPSLOCK : radioPttVk;

  invoke('set_keybinds', { bindings, pttVk }).catch(() => {});
}

export const tauriApi: NightOSOverlayAPI = {
  hideOverlay: () => {
    try {
      getCurrentWebviewWindow().hide();
    } catch {
      // Ignored if window handle not ready
    }
  },

  showOverlay: () => {
    try {
      getCurrentWebviewWindow().show();
    } catch {
      // Ignored if window handle not ready
    }
  },

  getScreenSize: async () => {
    try {
      const config = await invoke<DisplayConfig>('get_display_config');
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

  getDisplays: async (): Promise<DisplayConfig> => {
    return invoke('get_display_config');
  },

  setDisplay: async () => {
    return invoke('get_display_config');
  },

  onDisplaysChanged: (callback: (config: DisplayConfig) => void) => {
    const unlistenPromise = listen<DisplayConfig>('displays-changed', (event) => {
      callback(event.payload);
    });
    return () => {
      unlistenPromise.then((unlisten) => unlisten());
    };
  },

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

  onGameSessionUpdate: (callback: (session: GameSessionPayload) => void) => {
    const unlistenPromise = listen<GameSessionPayload>('game-session-update', (event) => {
      callback(event.payload);
    });
    return () => {
      unlistenPromise.then((unlisten) => unlisten());
    };
  },

  onHotkeyToggle: (callback: (system: string) => void) => {
    const unlistenPromise = listen<string>('hotkey-toggle', (event) => {
      callback(event.payload);
    });
    return () => {
      unlistenPromise.then((unlisten) => unlisten());
    };
  },

  onVoiceHotkey: (callback: (event: HotkeyIPCEvent) => void) => {
    const unlistenPromise = listen<boolean>('radio-ptt-state', (event) => {
      callback({
        action: event.payload ? 'radio-down' : 'radio-up',
        timestamp: Date.now(),
      });
    });
    return () => {
      unlistenPromise.then((unlisten) => unlisten());
    };
  },

  quit: () => {
    try {
      invoke('exit_app').catch(() => {
        getCurrentWebviewWindow().close();
      });
    } catch {
      // Fallback
    }
  },

  forceOverlay: () => {
    invoke('force_overlay').catch(() => {});
  },

  focusWindow: () => {
    try {
      invoke('focus_window').catch(() => {
        getCurrentWebviewWindow().setFocus().catch(() => {});
      });
    } catch {
      // Fallback
    }
  },

  restorePreviousFocus: () => {
    if (!isTauriEnvironment) return;
    invoke('restore_previous_focus').catch(() => {});
  },

  onForceOverlay: (callback: () => void) => {
    const unlistenPromise = listen('night:force-overlay', () => {
      callback();
    });
    return () => {
      unlistenPromise.then((unlisten) => unlisten());
    };
  },

  updateKeybinds: (binds: Record<string, string>) => {
    lastKeybinds = binds;
    sendKeybinds();
  },

  setInteractAvailable: (available: boolean) => {
    if (available === interactAvailable) return;
    interactAvailable = available;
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
    updateMoney: async (citizenId: string, cash: number, bank: number) => {
      try {
        const res = await fetch(`/api/player/character/${citizenId}/money`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
          body: JSON.stringify({ cash, bank }),
        });
        if (res.ok) {
          const data = await res.json();
          return { success: true, cash: data.cash ?? cash, bank: data.bank ?? bank };
        }
      } catch {}
      return { success: true, cash, bank };
    },
    updateInventory: async (citizenId: string, items: any[]) => {
      try {
        const res = await fetch(`/api/player/character/${citizenId}/inventory`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
          body: JSON.stringify({ items }),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
    addVehicle: async (citizenId: string, vehicle: any) => {
      try {
        const res = await fetch(`/api/player/character/${citizenId}/vehicle`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
          body: JSON.stringify(vehicle),
        });
        return res.ok;
      } catch {
        return false;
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
  (window as unknown as { nightosAPI: NightOSOverlayAPI; electronAPI: NightOSOverlayAPI }).nightosAPI = tauriApi;
  if (isTauriEnvironment || !window.electronAPI) {
    (window as unknown as { nightosAPI: NightOSOverlayAPI; electronAPI: NightOSOverlayAPI }).electronAPI = tauriApi;
  }
}
