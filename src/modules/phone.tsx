import { NightPhone } from '@/components/systems/NightPhone';
import { dispatchPhoneNotification } from '@/components/systems/DynamicIslandNotification';
import { soundManager } from '@/lib/soundManager';
import type { ModuleRendererProps } from './context';

/** Night Phone (vendored iframe app; unchanged). */
export function PhoneModule({ ctx }: ModuleRendererProps) {
  const { appState, language, notify, voice, game } = ctx;
  const { activeCharacter: character, payValetFee, setVehicleState, withdrawMoney, depositMoney, transferMoney, payFine } = game;
  const phoneOpen = ctx.isOpen('phone');
  const setPhoneOpen = ctx.set('phone');
  return (
    <>
      {appState === 'IN_GAME' && (
        <NightPhone
          isOpen={phoneOpen}
          onClose={() => setPhoneOpen(false)}
          character={character}
          onStartCall={voice.startPhoneCall}
          onEndCall={voice.endPhoneCall}
          onValetRequest={async (plate) => {
            const res = await payValetFee();
            if (!res.success) {
              notify({ title: 'Valet Service', description: res.error || 'Could not pay the $250 valet fee', type: 'error' });
              return { success: false, error: res.error };
            }
            setVehicleState(plate, 'out');
            notify({ title: 'Valet Service', description: `Vehicle [${plate}] dispatched to your location ($250 fee paid).`, type: 'success' });
            return { success: true };
          }}
          onTransaction={async (type, amount, target) => {
            if (type === 'withdraw') {
              const res = await withdrawMoney(amount);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: language === 'ar' ? `تم سحب $${amount.toLocaleString()} من البنك` : `Withdrew $${amount.toLocaleString()} from Bank`,
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: language === 'ar' ? 'سحب نقدي' : 'Cash Withdrawal',
                  subtitle: language === 'ar' ? `تم سحب $${amount.toLocaleString()} من حسابك بنجاح` : `Withdrew $${amount.toLocaleString()} from account`,
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || (language === 'ar' ? 'فشلت عملية السحب' : 'Withdrawal failed'),
                  type: 'error',
                });
                return { success: false, error: res.error };
              }
            } else if (type === 'deposit') {
              const res = await depositMoney(amount);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: language === 'ar' ? `تم إيداع $${amount.toLocaleString()} في البنك` : `Deposited $${amount.toLocaleString()} to Bank`,
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: language === 'ar' ? 'إيداع بنكي' : 'Bank Deposit',
                  subtitle: language === 'ar' ? `تم إيداع $${amount.toLocaleString()} في حسابك البنكي` : `Deposited $${amount.toLocaleString()} to bank account`,
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || (language === 'ar' ? 'فشلت عملية الإيداع' : 'Deposit failed'),
                  type: 'error',
                });
                return { success: false, error: res.error };
              }
            } else if (type === 'transfer' && target) {
              const res = await transferMoney(amount, target);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: language === 'ar' ? `تم تحويل $${amount.toLocaleString()} إلى المواطن #${target}` : `Transferred $${amount.toLocaleString()} to Citizen #${target}`,
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: language === 'ar' ? 'حوالة بنكية صادرة' : 'Outgoing Wire Transfer',
                  subtitle: language === 'ar' ? `تم تحويل $${amount.toLocaleString()} إلى المواطن #${target}` : `Transferred $${amount.toLocaleString()} to Citizen #${target}`,
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || (language === 'ar' ? 'فشلت عملية التحويل' : 'Transfer failed'),
                  type: 'error',
                });
                return { success: false, error: res.error };
              }
            }
            return { success: false, error: 'unknown_type' };
          }}
          onPayFine={async (fineId) => {
            const res = await payFine(fineId);
            if (res.success && res.fine) {
              soundManager.cash();
              notify({
                title: language === 'ar' ? 'سداد مخالفة' : 'Citation Paid',
                description: language === 'ar'
                  ? `تم سداد المخالفة بنجاح: "${res.fine.reason}" بقيمة $${res.fine.amount.toLocaleString()}`
                  : `Successfully paid citation: "${res.fine.reason}" for $${res.fine.amount.toLocaleString()}`,
                type: 'success',
              });
              dispatchPhoneNotification({
                app: 'banking',
                title: language === 'ar' ? 'سداد فاتورة' : 'Invoice Paid',
                subtitle: language === 'ar'
                  ? `تم خصم $${res.fine.amount.toLocaleString()} لسداد المخالفة`
                  : `Deducted $${res.fine.amount.toLocaleString()} for citation payment`,
              });
              return { success: true };
            } else {
              notify({
                title: language === 'ar' ? 'خطأ في السداد' : 'Payment Failed',
                description: res.error || (language === 'ar' ? 'فشل سداد المخالفة' : 'Could not pay citation'),
                type: 'error',
              });
              return { success: false, error: res.error };
            }
          }}
        />
      )}
    </>
  );
}
