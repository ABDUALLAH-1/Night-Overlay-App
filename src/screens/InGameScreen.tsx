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
 * In-game mode is 100% clean and transparent for seamless game immersion.
 * Systems open from the keybinds in settingsStore (defaults: F1 phone,
 * F2 inventory, F3 map, F4 close, F5 radio, F6 MDT, F10 police hub).
 */
export function InGameScreen(_props: InGameScreenProps) {
  return null;
}
