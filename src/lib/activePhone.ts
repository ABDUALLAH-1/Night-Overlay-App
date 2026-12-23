/**
 * Which phone a character is using. The phone item, not the character, says who
 * holds a number and its data (docs/PHONE.md), and a character may carry several.
 */
import type { CharacterData, InventoryItem } from '@/types';

const key = (citizenId: string) => `nightos_active_phone:${citizenId}`;

export const heldPhones = (char: CharacterData): InventoryItem[] =>
  (char.inventory ?? []).filter((item): item is InventoryItem => item?.name === 'phone');

export const phoneDeviceId = (item: InventoryItem | null): string | undefined =>
  typeof item?.metadata?.deviceId === 'string' ? item.metadata.deviceId : undefined;

/** The phone last used from the inventory, else the first one held. */
export function activePhone(char: CharacterData): InventoryItem | null {
  const phones = heldPhones(char);
  let chosen: string | null = null;
  try {
    chosen = localStorage.getItem(key(char.citizenId));
  } catch {
    // no storage: the first phone
  }
  return phones.find((p) => phoneDeviceId(p) === chosen) ?? phones[0] ?? null;
}

export function choosePhone(citizenId: string, item: InventoryItem): void {
  const deviceId = phoneDeviceId(item);
  if (!deviceId) return;
  try {
    localStorage.setItem(key(citizenId), deviceId);
  } catch {
    // the choice then lasts only until the next open
  }
}
