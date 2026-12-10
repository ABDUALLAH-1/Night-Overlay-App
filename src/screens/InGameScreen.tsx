import type { ZoneType } from '@/types';

export interface InGameScreenProps {
  onBack: () => void;
  currentZone: ZoneType;
  onSetZone?: (zone: ZoneType) => void;
  nearATM: boolean;
  onToggleATM: () => void;
  onOpenATM: () => void;
  phoneOpen: boolean;
  onTogglePhone: () => void;
  inventoryOpen: boolean;
  onToggleInventory: () => void;
  radioOpen: boolean;
  onToggleRadio: () => void;
  policeHubOpen: boolean;
  onTogglePoliceHub: () => void;
  mdtOpen: boolean;
  onToggleMDT: () => void;
  badgeOpen?: boolean;
  onToggleBadge?: () => void;
  onToggleDead: () => void;
  onHoverPanel: (hovered: boolean) => void;
}

/**
 * InGameScreen Component
 * In-game mode is 100% clean and transparent for seamless game immersion,
 * driven by global hotkeys:
 * - M / F8: Night Phone
 * - Tab / I / F7: Inventory
 * - E / F6: ATM Banking (vrp_Jsfour-atm)
 * - B / F3: Police Badge & ID Card (policebadge-web)
 * - F9: Tactical Radio
 * - F10: Police Hub
 * - F11: MDT Terminal
 * - F5: Character Selection & Creation (stg_charcreator)
 * - F4: Death Screen
 */
export function InGameScreen(_props: InGameScreenProps) {
  return null;
}
