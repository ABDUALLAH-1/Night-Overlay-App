import { NightDealership } from '@/components/systems/NightDealership';
import { soundManager } from '@/lib/soundManager';
import type { ModuleRendererProps } from './context';

/** Vehicle dealership (vendored iframe app; unchanged), opened only near the dealer. */
export function VehicleShopModule({ ctx }: ModuleRendererProps) {
  const { t, notify, game } = ctx;
  const { purchaseVehicle } = game;
  const vehicleShopOpen = ctx.isOpen('vehicleShop');
  const setVehicleShopOpen = ctx.set('vehicleShop');
  return (
    <>
      <NightDealership
        isOpen={vehicleShopOpen}
        onClose={() => setVehicleShopOpen(false)}
        onBuy={async (data) => {
          const res = await purchaseVehicle({ model: data.vehicle, paymentType: data.type });

          if (res.success && res.vehicle) {
            soundManager.cash();
            notify({
              title: 'NightDealership',
              description: t('ui.vehicle_shop_module.purchased_label_plate_plate', { label: res.vehicle.label, plate: res.vehicle.plate }),
              type: 'success',
            });
          } else {
            notify({
              title: 'NightDealership',
              description: res.error || t('ui.vehicle_shop_module.transaction_rejected'),
              type: 'error',
            });
          }
        }}
      />
    </>
  );
}
