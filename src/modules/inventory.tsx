import { NightInventory } from '@/components/systems/NightInventory';
import type { ModuleRendererProps } from './context';

/** 24-slot drag-and-drop item inventory. */
export function InventoryModule({ ctx }: ModuleRendererProps) {
  if (ctx.appState !== 'IN_GAME') return null;
  return (
    <NightInventory
      isOpen={ctx.isOpen('inventory')}
      onClose={() => ctx.set('inventory')(false)}
      onOpenPhone={() => ctx.request('phone', 'open')}
      onOpenRadio={() => ctx.request('radio', 'open')}
      onOpenBadge={() => ctx.request('badge', 'open')}
      isDead={ctx.isOpen('death')}
    />
  );
}
