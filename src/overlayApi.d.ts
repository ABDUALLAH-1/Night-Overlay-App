/**
 * NightOS Overlay API Type Declarations
 * Provided natively by Tauri v2 + Rust Core via src/lib/tauriApi.ts.
 */

export interface GameSessionPayload {
  placeId: string | null;
  serverJobId?: string | null;
  isInGame: boolean;
  gameActive: boolean;
  isTargetActive: boolean;
  robloxId?: string;
  robloxUsername?: string;
}

export interface WidgetRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayInfo {
  id: number;
  name: string;
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
  isPrimary: boolean;
  isSelected: boolean;
}

export interface DisplayConfig {
  currentDisplayId: number | 'auto';
  activeDisplayId: number;
  displays: DisplayInfo[];
}

export interface Diagnostics {
  version: string;
  /** App log directory used by tauri-plugin-log (empty if unknown) */
  logDir: string;
  displays: DisplayConfig;
}

export type HotkeyAction =
  | 'ptt-down'
  | 'ptt-up'
  | 'radio-down'
  | 'radio-up'
  | 'toggle-voice-range'
  | 'toggle-speakerphone';

export interface HotkeyIPCEvent {
  action: HotkeyAction;
  timestamp: number;
}

export interface NightOSOverlayAPI {
  /** Hide the overlay window (send app to background) */
  hideOverlay: () => void;
  /** Show the overlay window */
  showOverlay: () => void;
  /** Get primary screen resolution */
  getScreenSize: () => Promise<{ width: number; height: number }>;
  /** Get all available displays and current selection */
  getDisplays?: () => Promise<DisplayConfig>;
  /** Set the target display (or 'auto' to follow cursor/game) */
  setDisplay?: (displayId: number | 'auto') => Promise<DisplayConfig>;
  /** Listen for display topology or DPI changes */
  onDisplaysChanged?: (callback: (config: DisplayConfig) => void) => () => void;
  /** Get application version string */
  getVersion: () => Promise<string>;
  /** Version, log directory and display config for support reports */
  getDiagnostics?: () => Promise<Diagnostics>;
  /** Dynamic mouse click-through toggle */
  setIgnoreMouseEvents: (ignore: boolean) => void;
  /** Query current game session */
  getGameSession: () => Promise<GameSessionPayload>;
  /** Listen for live game session changes */
  onGameSessionUpdate: (callback: (session: GameSessionPayload) => void) => () => void;
  /** Listen for hotkey:toggle IPC events from global shortcuts */
  onHotkeyToggle: (callback: (system: string) => void) => () => void;
  /** Listen for low-level voice hotkeys captured by native OS hook */
  onVoiceHotkey: (callback: (event: HotkeyIPCEvent) => void) => () => void;
  /** @deprecated Roblox log death detection removed; deaths are driven by ER:LC Server API KillLogs */
  onPlayerDeath?: (callback: (data: unknown) => void) => () => void;
  /** Quit the application */
  quit: () => void;
  /** Request OS window focus */
  focusWindow?: () => void;
  /** Give focus back to the window that was in front before `focusWindow` (no-op outside Tauri) */
  restorePreviousFocus?: () => void;
  /** Force the overlay to show / wake up (bypassing Roblox place detection) */
  forceOverlay?: () => void;
  /** Listen for force overlay event from System Tray */
  onForceOverlay?: (callback: () => void) => () => void;
  /** Dynamically synchronize keybind mappings with native engine */
  updateKeybinds: (binds: Record<string, string>) => void;
  /** Whether [E] should be a global hotkey (player is near an ATM or the dealership) */
  setInteractAvailable?: (available: boolean) => void;

  // ─── Precision OS-Level Hit-Test Engine ──────────────────────────────
  /** Register an active interactive widget bounding box */
  registerWidgetRect: (rect: WidgetRect) => void;
  /** Unregister an interactive widget bounding box */
  unregisterWidgetRect: (id: string) => void;
  /** Set whether the overlay is currently in gameplay mode or onboarding menu */
  setInGameMode: (inGame: boolean) => void;

  // ─── Real MongoDB Atlas Database Bridge ──────────────────────────────
  db?: {
    getStatus: () => Promise<{ connected: boolean; database: string; error: string | null }>;
    getCharacters: (robloxId?: string) => Promise<any[]>;
    createCharacter: (charData: any, robloxId?: string) => Promise<any>;
    deleteCharacter: (citizenId: string) => Promise<boolean>;
    updateMoney: (
      citizenId: string,
      cash: number,
      bank: number,
      transaction?: any
    ) => Promise<{ success: boolean; cash: number; bank: number }>;
    updateInventory: (citizenId: string, items: any[]) => Promise<boolean>;
    addVehicle: (citizenId: string, vehicle: any) => Promise<boolean>;
    updateVehicleState: (
      plate: string,
      state: 'stored' | 'out' | 'impounded',
      garage?: string
    ) => Promise<boolean>;
    getRegions?: () => Promise<any[]>;
    saveRegion?: (region: any) => Promise<boolean>;
    deleteRegion?: (id: string) => Promise<boolean>;
    getInteractives?: () => Promise<any[]>;
    saveInteractive?: (interactive: any) => Promise<boolean>;
    deleteInteractive?: (id: string) => Promise<boolean>;
    updateCharacterPin?: (citizenId: string, newPin: string) => Promise<boolean>;
    getDevice?: (deviceId: string) => Promise<any>;
    saveDevice?: (deviceData: any) => Promise<boolean>;
    registerUser?: (robloxId: string, robloxUsername: string) => Promise<boolean>;
    transferItem?: (
      fromCitizenId: string,
      toCitizenId: string,
      fromSlotIndex: number,
      amount?: number
    ) => Promise<{ success: boolean; error?: string }>;
    updateCharacter?: (citizenId: string, updates: any) => Promise<boolean>;
    updateCharacterIban?: (citizenId: string, newIban: string) => Promise<boolean>;
    resetDatabase?: () => Promise<{ success: boolean; dropped: string[]; error?: string }>;
  };
  setPlayerIdentity?: (username?: string, id?: string) => void;
  captureScreen?: (rect?: { x: number; y: number; width: number; height: number }) => Promise<string | null>;
  takeCameraPhoto?: () => Promise<string>;
  auth?: {
    getHwid: () => Promise<string>;
    openExternal: (url: string) => void;
  };
}

export type ElectronAPI = NightOSOverlayAPI;

declare global {
  interface Window {
    nightosAPI?: NightOSOverlayAPI;
    electronAPI?: NightOSOverlayAPI;
  }
}

export {};
