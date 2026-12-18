import type { TranslationKey } from '@/i18n';
import type { KeybindAction } from '@/lib/settingsStore';

type Setter = (val: boolean | ((prev: boolean) => boolean)) => void;

export interface SystemSetters {
  setPhoneOpen: Setter;
  setInventoryOpen: Setter;
  setRadioOpen: Setter;
  setPoliceHubOpen: Setter;
  setMdtOpen: Setter;
  setMapOpen?: Setter;
}

/** A panel that a keybind toggles in game, with the roleplay rule that gates it. */
export interface OverlaySystem {
  action: KeybindAction;
  setter: (s: SystemSetters) => Setter | undefined;
  /** Inventory item the player must carry. */
  requiresItem?: string;
  policeOnly?: boolean;
  /** Toast shown when the rule refuses the key. */
  denied?: { title: TranslationKey; description: TranslationKey };
}

// Checked in this order, so a legacy duplicate key keeps opening the same system.
export const OVERLAY_SYSTEMS: readonly OverlaySystem[] = [
  {
    action: 'phone',
    setter: (s) => s.setPhoneOpen,
    requiresItem: 'phone',
    denied: { title: 'systems.inventory_title', description: 'systems.no_phone' },
  },
  { action: 'inventory', setter: (s) => s.setInventoryOpen },
  {
    action: 'radio',
    setter: (s) => s.setRadioOpen,
    requiresItem: 'radio',
    denied: { title: 'systems.inventory_title', description: 'systems.no_radio' },
  },
  { action: 'map', setter: (s) => s.setMapOpen },
  {
    action: 'policeHub',
    setter: (s) => s.setPoliceHubOpen,
    policeOnly: true,
    denied: { title: 'systems.access_denied', description: 'systems.police_hub_only' },
  },
  {
    action: 'mdt',
    setter: (s) => s.setMdtOpen,
    policeOnly: true,
    denied: { title: 'systems.access_denied', description: 'systems.mdt_only' },
  },
];
