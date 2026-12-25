/**
 * NightOS Settings & Keybinds Store
 * - Authoritative Single Source of Truth for Keybinds and System Preferences.
 * - Enforces Strict Roleplay Rule: 'E' is permanently locked to ATM & Car Dealership.
 * - Real-time synchronization across overlay React components and the native keyboard hook.
 * - Persistent in localStorage with fallback defaults.
 */

import { useSyncExternalStore } from 'react';
import { sound } from '@/lib/soundManager';
import { toast } from 'sonner';

export type KeybindAction =
  | 'phone'
  | 'inventory'
  | 'radio'
  | 'map'
  | 'policeHub'
  | 'mdt'
  | 'voicePtt'
  | 'radioPtt'
  | 'voiceRange'
  | 'closeActive'
  | 'settings'
  | 'interactMode'
  | 'atm'
  | 'vehicleShop';

export interface KeybindItem {
  id: KeybindAction;
  label: string;
  category: 'general' | 'police' | 'voice' | 'world';
  defaultKey: string;
  currentKey: string;
  isLocked: boolean; // Locked keys cannot be edited (e.g. ATM & Dealership)
  lockReason?: string;
  description: string;
}

export interface SystemPreferences {
  masterVolume: number; // 0 to 1
  uiSounds: boolean;
  radioCues: boolean;
  spatialAudio: boolean;
  zoneAlerts: boolean;
}

export interface SettingsState {
  keybinds: Record<KeybindAction, KeybindItem>;
  preferences: SystemPreferences;
}

const STORAGE_KEY = 'nightos_user_settings_v1';

/**
 * Actions the native keyboard hook may fire while the game is in front.
 * Letter keys and Tab stay window-only (they would fire while typing in
 * Roblox chat), so for these actions they work only while NightOS has focus.
 */
export const GLOBAL_HOTKEY_ACTIONS: KeybindAction[] = [
  'phone',
  'inventory',
  'radio',
  'map',
  'policeHub',
  'mdt',
  'closeActive',
  'settings',
  'interactMode',
];

/**
 * Only F-keys are sent to the native hook. Letters, digits, Space and Tab
 * would fire while the player types in Roblox chat, and Escape belongs to the
 * Roblox menu; those keys keep working while NightOS itself is focused.
 */
export function isGlobalCapableKey(key: string): boolean {
  const match = /^F(\d{1,2})$/.exec(normalizeKey(key));
  return match !== null && Number(match[1]) >= 1 && Number(match[1]) <= 24;
}

/**
 * Roblox handles these itself (F9 developer console, F11 fullscreen, F12
 * reserved); the global hook never swallows keys, so both would fire.
 */
export const ROBLOX_RESERVED_KEYS = ['F9', 'F11', 'F12'];

export function isRobloxReservedKey(key: string): boolean {
  return ROBLOX_RESERVED_KEYS.includes(normalizeKey(key));
}

/**
 * Defaults before the move to F-keys. A stored key still equal to one of
 * these was never customised, so it moves to the new default.
 */
const LEGACY_DEFAULT_KEYS: Partial<Record<KeybindAction, string>> = {
  phone: 'p',
  inventory: 'Tab',
  map: 'm',
  closeActive: 'x',
  radio: 'F9',
  mdt: 'F11',
};

// Default Roleplay Keybind Configurations
export const DEFAULT_KEYBINDS: Record<KeybindAction, KeybindItem> = {
  // General
  phone: {
    id: 'phone',
    label: 'Smart Phone',
    category: 'general',
    defaultKey: 'F1',
    currentKey: 'F1',
    isLocked: false,
    description: 'Toggle NightPhone device',
  },
  inventory: {
    id: 'inventory',
    label: 'Inventory & Storage',
    category: 'general',
    defaultKey: 'F2',
    currentKey: 'F2',
    isLocked: false,
    description: 'Toggle player inventory and items',
  },
  radio: {
    id: 'radio',
    label: 'Tactical Radio',
    category: 'general',
    defaultKey: 'F5',
    currentKey: 'F5',
    isLocked: false,
    description: 'Toggle tactical communication radio panel',
  },
  map: {
    id: 'map',
    label: 'City Map',
    category: 'general',
    defaultKey: 'F3',
    currentKey: 'F3',
    isLocked: false,
    description: 'Toggle interactive Los Santos city map',
  },
  closeActive: {
    id: 'closeActive',
    label: 'Close Active Window',
    category: 'general',
    defaultKey: 'F4',
    currentKey: 'F4',
    isLocked: false,
    description: 'Close currently open overlay interface or dialog',
  },
  settings: {
    id: 'settings',
    label: 'System Settings',
    category: 'general',
    defaultKey: 'Escape',
    currentKey: 'Escape',
    isLocked: false,
    description: 'Toggle system preferences and keybindings',
  },
  interactMode: {
    id: 'interactMode',
    label: 'Use Overlay',
    category: 'general',
    defaultKey: 'F8',
    currentKey: 'F8',
    isLocked: false,
    description: 'Take the mouse and keyboard from the game to use NightOS (sign in, type in the phone); press again or Escape to give them back',
  },

  // Police & Emergency
  policeHub: {
    id: 'policeHub',
    label: 'Police Operations Hub',
    category: 'police',
    defaultKey: 'F10',
    currentKey: 'F10',
    isLocked: false,
    description: 'Manage police operations and security permits',
  },
  mdt: {
    id: 'mdt',
    label: 'Mobile Data Terminal',
    category: 'police',
    defaultKey: 'F6',
    currentKey: 'F6',
    isLocked: false,
    description: 'Open your department screen (police MDT, EMS hub, DOT MDT or court)',
  },

  // Voice & Audio
  voicePtt: {
    id: 'voicePtt',
    label: 'Proximity Voice PTT',
    category: 'voice',
    defaultKey: 'v',
    currentKey: 'v',
    isLocked: false,
    description: 'Push to talk in local 3D spatial proximity',
  },
  radioPtt: {
    id: 'radioPtt',
    label: 'Radio Transmit PTT',
    category: 'voice',
    defaultKey: 'g',
    currentKey: 'g',
    isLocked: false,
    description: 'Push to transmit over active radio frequency',
  },
  voiceRange: {
    id: 'voiceRange',
    label: 'Cycle Voice Range',
    category: 'voice',
    defaultKey: 'h',
    currentKey: 'h',
    isLocked: false,
    description: 'Cycle between Whisper (5m), Normal (15m), and Shout (35m)',
  },

  // World Interactions (HARD-LOCKED TO 'E')
  atm: {
    id: 'atm',
    label: 'ATM Interaction',
    category: 'world',
    defaultKey: 'e',
    currentKey: 'e',
    isLocked: true,
    lockReason: 'Key [E] is permanently reserved for ATM interactions.',
    description: 'Interact with ATM terminals to withdraw or deposit cash',
  },
  vehicleShop: {
    id: 'vehicleShop',
    label: 'Dealership Interaction',
    category: 'world',
    defaultKey: 'e',
    currentKey: 'e',
    isLocked: true,
    lockReason: 'Key [E] is permanently reserved for dealership interactions.',
    description: 'Interact with authorized vehicle dealership in the city',
  },
};

const DEFAULT_PREFERENCES: SystemPreferences = {
  masterVolume: 0.8,
  uiSounds: true,
  radioCues: true,
  spatialAudio: true,
  zoneAlerts: true,
};

/**
 * Moves keys still on a pre-F-key default to the new default, unless another
 * action already uses that F-key (then the old key stays, so nothing collides).
 */
function migrateLegacyDefaults(keybinds: Record<KeybindAction, KeybindItem>) {
  for (const [id, legacyKey] of Object.entries(LEGACY_DEFAULT_KEYS) as [KeybindAction, string][]) {
    const item = keybinds[id];
    if (normalizeKey(item.currentKey) !== normalizeKey(legacyKey)) continue;
    const target = normalizeKey(item.defaultKey);
    const taken = Object.values(keybinds).some(
      (other) => other.id !== id && normalizeKey(other.currentKey) === target
    );
    if (!taken) keybinds[id] = { ...item, currentKey: item.defaultKey };
  }
}

function loadStoredSettings(): SettingsState {
  if (typeof window === 'undefined') {
    return { keybinds: DEFAULT_KEYBINDS, preferences: DEFAULT_PREFERENCES };
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { keybinds: DEFAULT_KEYBINDS, preferences: DEFAULT_PREFERENCES };
    }
    const parsed = JSON.parse(raw);
    const keybinds = { ...DEFAULT_KEYBINDS };

    if (parsed.keybinds && typeof parsed.keybinds === 'object') {
      for (const [id, item] of Object.entries(parsed.keybinds as Record<string, Partial<KeybindItem>>)) {
        if (id in keybinds) {
          const action = id as KeybindAction;
          // STRICT RULE: If the item is locked (ATM or vehicleShop), enforce 'e' permanently!
          // Copy the item: assigning into the shared default object would make
          // "Reset to defaults" restore the stored keys instead.
          if (keybinds[action].isLocked) {
            keybinds[action] = { ...keybinds[action], currentKey: 'e' };
          } else if (item.currentKey && typeof item.currentKey === 'string') {
            keybinds[action] = { ...keybinds[action], currentKey: item.currentKey };
          }
        }
      }
      migrateLegacyDefaults(keybinds);
    }

    const preferences: SystemPreferences = {
      ...DEFAULT_PREFERENCES,
      ...(parsed.preferences || {}),
    };

    return { keybinds, preferences };
  } catch (err) {
    console.warn('[settingsStore] Failed to load stored settings, using defaults:', err);
    return { keybinds: DEFAULT_KEYBINDS, preferences: DEFAULT_PREFERENCES };
  }
}

// Global in-memory state
let currentState: SettingsState = loadStoredSettings();
const listeners = new Set<() => void>();

function notifySubscribers() {
  listeners.forEach((listener) => listener());
  saveToStorage();
  syncWithNative();
}

function saveToStorage() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentState));
  } catch (err) {
    console.warn('[settingsStore] Failed to save settings to localStorage:', err);
  }
}

function syncWithNative() {
  if (typeof window === 'undefined') return;
  const api = window.nightosAPI;
  if (!api) return;

  const rawKeyMap: Record<string, string> = {};
  for (const [id, item] of Object.entries(currentState.keybinds)) {
    rawKeyMap[id] = item.currentKey;
  }

  if (typeof (api as any).updateKeybinds === 'function') {
    (api as any).updateKeybinds(rawKeyMap);
  }
}

/**
 * Format key string for clear visual presentation in the UI.
 */
export function formatKeyDisplay(keyStr: string): string {
  if (!keyStr) return 'NONE';
  // KeyboardEvent.key for the space bar is " ", which trim() would erase.
  if (keyStr === ' ') return 'SPACE';
  const trimmed = keyStr.trim();
  if (trimmed.length === 1) return trimmed.toUpperCase();

  const lower = trimmed.toLowerCase();
  if (lower === 'escape') return 'ESC';
  if (lower === 'tab') return 'TAB';
  if (lower === 'space') return 'SPACE';
  if (lower === 'capslock') return 'CAPS';
  if (lower === 'control') return 'CTRL';
  if (lower === 'alt') return 'ALT';
  if (lower === 'shift') return 'SHIFT';
  if (lower === 'backspace') return 'BACKSPACE';
  if (lower === 'enter') return 'ENTER';
  if (/^f\d+$/i.test(trimmed)) return trimmed.toUpperCase();

  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Normalize key for safe string comparison.
 */
export function normalizeKey(keyStr: string): string {
  if (!keyStr) return '';
  if (keyStr === ' ') return 'Space';
  const trimmed = keyStr.trim();
  if (trimmed.length === 1) return trimmed.toLowerCase();
  if (trimmed.toLowerCase() === 'escape') return 'Escape';
  if (trimmed.toLowerCase() === 'tab') return 'Tab';
  if (trimmed.toLowerCase() === 'space') return 'Space';
  if (/^f\d+$/i.test(trimmed)) return trimmed.toUpperCase();
  return trimmed;
}

/**
 * Keys that close a focused panel beyond its own Escape/X handling: the
 * "close" key and, when given, the panel's own toggle key. Read at key time,
 * so rebinding applies at once, inside iframes too.
 */
export function isPanelKeybind(e: KeyboardEvent, own?: KeybindAction): boolean {
  const pressed = normalizeKey(e.key);
  if (!pressed) return false;
  if (pressed === normalizeKey(settingsStore.getKey('closeActive'))) return true;
  return own !== undefined && pressed === normalizeKey(settingsStore.getKey(own));
}

export const settingsStore = {
  getSnapshot(): SettingsState {
    return currentState;
  },

  subscribe(callback: () => void): () => void {
    listeners.add(callback);
    return () => listeners.delete(callback);
  },

  getKey(action: KeybindAction): string {
    return currentState.keybinds[action]?.currentKey ?? DEFAULT_KEYBINDS[action].defaultKey;
  },

  getAllKeybinds(): KeybindItem[] {
    return Object.values(currentState.keybinds);
  },

  getPreferences(): SystemPreferences {
    return currentState.preferences;
  },

  /**
   * Push the current keybinds to the native layer. Changes sync on their own;
   * this covers the first send at startup.
   */
  syncKeybinds(): void {
    syncWithNative();
  },

  /**
   * Update a specific keybind with strict validation rules.
   */
  setKeybind(action: KeybindAction, rawNewKey: string): { success: boolean; message?: string } {
    const item = currentState.keybinds[action];
    if (!item) {
      return { success: false, message: 'Selected action does not exist.' };
    }

    // ─── STRICT RULE 1: Locked items (ATM, Dealership) CANNOT be changed ───
    if (item.isLocked) {
      sound.error();
      return {
        success: false,
        message: item.lockReason || 'This keybind is permanently reserved and cannot be modified.',
      };
    }

    const newKey = normalizeKey(rawNewKey);
    if (!newKey) {
      sound.error();
      return { success: false, message: 'Invalid key.' };
    }

    // ─── STRICT RULE 2: No other action can ever be bound to 'e' / 'E' ───
    if (newKey === 'e') {
      sound.error();
      return {
        success: false,
        message: 'Key [E] is permanently reserved for ATM and world interactions.',
      };
    }

    if (isRobloxReservedKey(newKey)) {
      sound.error();
      return {
        success: false,
        message: `Key [${formatKeyDisplay(newKey)}] is used by Roblox itself (F9 console, F11 fullscreen, F12), so both would react.`,
      };
    }

    // ─── Conflict Check: Is this key already assigned to another action? ───
    for (const [otherId, otherItem] of Object.entries(currentState.keybinds)) {
      if (otherId !== action && normalizeKey(otherItem.currentKey) === newKey) {
        sound.error();
        return {
          success: false,
          message: `Key [${formatKeyDisplay(newKey)}] is already assigned to "${otherItem.label}".`,
        };
      }
    }

    // Apply update
    currentState = {
      ...currentState,
      keybinds: {
        ...currentState.keybinds,
        [action]: {
          ...item,
          currentKey: newKey,
        },
      },
    };

    sound.success();
    notifySubscribers();
    return { success: true };
  },

  /**
   * Reset a single keybind to its default key.
   */
  resetKeybind(action: KeybindAction): void {
    const defaultItem = DEFAULT_KEYBINDS[action];
    if (defaultItem) {
      this.setKeybind(action, defaultItem.defaultKey);
    }
  },

  /**
   * Reset all keybinds to roleplay defaults.
   */
  resetKeybindsToDefaults(): void {
    const resetKeybinds: Record<KeybindAction, KeybindItem> = { ...DEFAULT_KEYBINDS };
    currentState = {
      ...currentState,
      keybinds: resetKeybinds,
    };
    sound.click();
    notifySubscribers();
    toast.success('Keybindings Reset', {
      description: 'All keybindings restored to default values.',
    });
  },

  /**
   * Update system preferences (volume, audio cues, etc.)
   */
  setPreferences(updates: Partial<SystemPreferences>): void {
    currentState = {
      ...currentState,
      preferences: {
        ...currentState.preferences,
        ...updates,
      },
    };

    if (updates.masterVolume !== undefined) {
      sound.setMasterVolume(updates.masterVolume);
    }

    notifySubscribers();
  },
};

/**
 * React hook to consume settingsStore reactively.
 */
export function useSettingsStore(): SettingsState {
  return useSyncExternalStore(
    settingsStore.subscribe,
    settingsStore.getSnapshot,
    settingsStore.getSnapshot
  );
}
