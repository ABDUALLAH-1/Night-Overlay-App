import type { InventoryItem } from '@/types';

/**
 * The client may only rearrange an inventory: move, swap, split and merge
 * stacks. Items enter and leave through server actions (use, give, grant,
 * remove), never through an inventory save. The server enforces the same
 * rule (`403 inventory_items_changed`); this check only stops the app from
 * sending a save it would refuse.
 */

/** Two stacks can merge only when they are the same item with the same metadata. */
export function sameKind(a: InventoryItem, b: InventoryItem): boolean {
  return a.name === b.name && stableJson(a.metadata ?? null) === stableJson(b.metadata ?? null);
}

/** True when `next` holds exactly the same items, amounts and metadata as `prev`. */
export function isRearrange(
  prev: readonly (InventoryItem | null)[],
  next: readonly (InventoryItem | null)[]
): boolean {
  if (prev.length !== next.length) return false;
  const a = totals(prev);
  const b = totals(next);
  if (!a || !b || a.size !== b.size) return false;
  for (const [key, count] of a) {
    if (b.get(key) !== count) return false;
  }
  return true;
}

function totals(slots: readonly (InventoryItem | null)[]): Map<string, number> | null {
  const out = new Map<string, number>();
  for (const slot of slots) {
    if (!slot) continue;
    if (!Number.isInteger(slot.count) || slot.count <= 0) return null;
    const key = `${slot.name}\u0000${stableJson(slot.metadata ?? null)}`;
    out.set(key, (out.get(key) ?? 0) + slot.count);
  }
  return out;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
}
