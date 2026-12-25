import type { TranslationKey } from '@/i18n';
import type { KeybindAction } from '@/lib/settingsStore';

/**
 * Module contract: what a feature declares about itself. This file is plain
 * data, so CI can check it without rendering anything; the drawing lives in
 * `registry.tsx`, keyed by the same id.
 *
 * Adding a feature = one entry here + one renderer in `src/modules/<id>.tsx`
 * registered in `registry.tsx`.
 */
export type ModuleKind = 'modal' | 'widget' | 'hud' | 'page';

export interface DeniedMessage {
  title: TranslationKey;
  description: TranslationKey;
}

export interface ModuleRequirements {
  /** The police team (checked first). */
  police?: boolean;
  /** The EMS job. */
  ems?: boolean;
  /** The DOT job. */
  dot?: boolean;
  /** The player must carry at least one of these inventory items. */
  anyItem?: readonly string[];
  /** A permission key the server sent (docs/ROLES-PERMISSIONS.md section 6). */
  permission?: string;
}

export interface ModuleManifest {
  id: string;
  kind: ModuleKind;
  /** Name shown when the module fails, in both languages. */
  title: TranslationKey;
  /** Keybind that toggles the module in game (gated by `requires`). */
  keybind?: KeybindAction;
  requires?: ModuleRequirements;
  /** Toast shown when a rule refuses the player, per rule. */
  denied?: { police?: DeniedMessage; ems?: DeniedMessage; dot?: DeniedMessage; item?: DeniedMessage; permission?: DeniedMessage };
  /** While open, the overlay takes the mouse and keyboard. */
  takesInput?: boolean;
  /** While open, the game is covered by the dark full-screen backdrop. */
  backdrop?: boolean;
  /** Closed by the "close active window" key and "Use Overlay" release. */
  closeWithAll?: boolean;
  /** Closed when the session ends and sign-in shows again. */
  closeOnSignOut?: boolean;
  /** Rendered after the pre-game screens (developer tools). */
  late?: boolean;
}

const NO_PHONE: DeniedMessage = { title: 'systems.inventory_title', description: 'systems.no_phone' };
const NO_RADIO: DeniedMessage = { title: 'systems.inventory_title', description: 'systems.no_radio' };

/** Every module, in render order. */
export const MODULE_MANIFEST = [
  {
    id: 'inventory',
    kind: 'modal',
    title: 'modules.inventory',
    keybind: 'inventory',
    takesInput: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'phone',
    kind: 'widget',
    title: 'modules.phone',
    keybind: 'phone',
    requires: { anyItem: ['phone'] },
    denied: { item: NO_PHONE },
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'radio',
    kind: 'widget',
    title: 'modules.radio',
    keybind: 'radio',
    requires: { anyItem: ['radio'] },
    denied: { item: NO_RADIO },
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'policeHub',
    kind: 'modal',
    title: 'modules.policeHub',
    keybind: 'policeHub',
    requires: { police: true },
    denied: { police: { title: 'systems.access_denied', description: 'systems.police_hub_only' } },
    takesInput: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'mdt',
    kind: 'modal',
    title: 'modules.mdt',
    keybind: 'mdt',
    requires: { police: true },
    denied: { police: { title: 'systems.access_denied', description: 'systems.mdt_only' } },
    takesInput: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'emsHub',
    kind: 'modal',
    title: 'modules.emsHub',
    // The department key: the screen of the character's job opens.
    keybind: 'mdt',
    requires: { ems: true },
    denied: { ems: { title: 'systems.access_denied', description: 'systems.ems_hub_only' } },
    takesInput: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'dotMdt',
    kind: 'modal',
    title: 'modules.dotMdt',
    keybind: 'mdt',
    requires: { dot: true },
    denied: { dot: { title: 'systems.access_denied', description: 'systems.dot_mdt_only' } },
    takesInput: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'courtLaptop',
    kind: 'modal',
    title: 'modules.courtLaptop',
    // Last on the department key and open to everyone else: the accused picks
    // a lawyer here, and the server decides what each caller sees.
    keybind: 'mdt',
    takesInput: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'death',
    kind: 'hud',
    title: 'modules.death',
    backdrop: true,
  },
  {
    id: 'badge',
    kind: 'widget',
    title: 'modules.badge',
    requires: { police: true, anyItem: ['police_badge', 'id_card'] },
    denied: {
      police: { title: 'systems.badge_denied_title', description: 'systems.badge_police_only' },
      item: { title: 'systems.inventory_title', description: 'systems.no_badge' },
    },
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'atm',
    kind: 'modal',
    title: 'modules.atm',
    takesInput: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'vehicleShop',
    kind: 'modal',
    title: 'modules.vehicleShop',
    takesInput: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'map',
    kind: 'page',
    title: 'modules.map',
    keybind: 'map',
    takesInput: true,
    backdrop: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'pauseMenu',
    kind: 'page',
    title: 'modules.pauseMenu',
    takesInput: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'settings',
    kind: 'page',
    title: 'modules.settings',
    takesInput: true,
    backdrop: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'adminDashboard',
    kind: 'page',
    title: 'modules.adminDashboard',
    requires: { permission: 'admin.dashboard' },
    denied: { permission: { title: 'systems.access_denied', description: 'admin.not_allowed' } },
    takesInput: true,
    backdrop: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'bossMenu',
    kind: 'page',
    title: 'modules.bossMenu',
    takesInput: true,
    backdrop: true,
    closeWithAll: true,
    closeOnSignOut: true,
  },
  {
    id: 'devMenu',
    kind: 'widget',
    title: 'modules.devMenu',
    takesInput: true,
    closeOnSignOut: true,
    late: true,
  },
  {
    id: 'mapEditor',
    kind: 'page',
    title: 'modules.mapEditor',
    takesInput: true,
    backdrop: true,
    closeOnSignOut: true,
    late: true,
  },
] as const satisfies readonly ModuleManifest[];

export type ModuleId = (typeof MODULE_MANIFEST)[number]['id'];

export const MODULE_IDS: readonly ModuleId[] = MODULE_MANIFEST.map((m) => m.id);

const BY_ID = new Map<string, ModuleManifest>(MODULE_MANIFEST.map((m) => [m.id, m]));

export function getModule(id: ModuleId): ModuleManifest {
  return BY_ID.get(id)!;
}

/**
 * Keybind lookup order. A legacy duplicate key keeps opening the same
 * system it always did, so this order must not change.
 */
export const KEYBIND_ORDER: readonly ModuleId[] = ['phone', 'inventory', 'radio', 'map', 'policeHub', 'mdt', 'emsHub', 'dotMdt', 'courtLaptop'];
