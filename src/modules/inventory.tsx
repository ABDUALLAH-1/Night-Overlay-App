import { NightInventory } from '@/components/systems/NightInventory';
import type { ModuleRendererProps } from './context';

/** 24-slot drag-and-drop item inventory. */
export function InventoryModule({ ctx }: ModuleRendererProps) {
  const { language, notify, game } = ctx;
  const { hasItem, isPolice } = game;
  if (ctx.appState !== 'IN_GAME') return null;
  return (
    <NightInventory
      isOpen={ctx.isOpen('inventory')}
      onClose={() => ctx.set('inventory')(false)}
      onOpenPhone={() => {
        if (!hasItem('phone')) {
          notify({
            title: 'NightInventory',
            description: language === 'ar' ? 'لا تمتلك هاتف في حقيبتك!' : 'You do not have a phone in your inventory!',
            type: 'error',
          });
          return;
        }
        ctx.set('phone')(true);
      }}
      onOpenRadio={() => {
        if (!hasItem('radio')) {
          notify({
            title: 'NightInventory',
            description: language === 'ar' ? 'لا تمتلك جهاز راديو في حقيبتك!' : 'You do not have a radio in your inventory!',
            type: 'error',
          });
          return;
        }
        ctx.set('radio')(true);
      }}
      onOpenBadge={() => {
        if (!isPolice()) {
          notify({
            title: language === 'ar' ? 'تصريح أمني' : 'Access Denied',
            description: language === 'ar' ? 'شارة الشرطة مخصصة لأفراد جهاز الشرطة فقط!' : 'Police badge is reserved for police officers only!',
            type: 'error',
          });
          return;
        }
        if (!hasItem('police_badge') && !hasItem('id_card')) {
          notify({
            title: 'NightInventory',
            description: language === 'ar' ? 'لا تمتلك شارة الشرطة في حقيبتك!' : 'You do not have a police badge in your inventory!',
            type: 'error',
          });
          return;
        }
        ctx.set('badge')(true);
      }}
    />
  );
}
