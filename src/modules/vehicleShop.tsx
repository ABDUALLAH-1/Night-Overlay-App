import { NightDealership } from '@/components/systems/NightDealership';
import { soundManager } from '@/lib/soundManager';
import type { ModuleRendererProps } from './context';

/** Vehicle dealership (vendored iframe app; unchanged), opened only near the dealer. */
export function VehicleShopModule({ ctx }: ModuleRendererProps) {
  const { language, notify, game } = ctx;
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
              description: language === 'ar'
                ? `تم شراء ${res.vehicle.label} بنجاح! رقم اللوحة: ${res.vehicle.plate}`
                : `Purchased ${res.vehicle.label}! Plate: ${res.vehicle.plate}`,
              type: 'success',
            });
          } else {
            notify({
              title: 'NightDealership',
              description: res.error || (language === 'ar' ? 'تم رفض العملية' : 'Transaction rejected'),
              type: 'error',
            });
          }
        }}
      />
    </>
  );
}
