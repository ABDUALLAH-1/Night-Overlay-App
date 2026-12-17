import { AnimatePresence } from 'framer-motion';
import { NightATM } from '@/components/systems/NightATM';
import { dispatchPhoneNotification } from '@/components/systems/DynamicIslandNotification';
import type { ModuleRendererProps } from './context';

/** Banking ATM, opened only near an ATM. */
export function AtmModule({ ctx }: ModuleRendererProps) {
  const { language, notify, game } = ctx;
  const { activeCharacter: character, updatePin, withdrawMoney, depositMoney, transferMoney } = game;
  const atmOpen = ctx.isOpen('atm');
  const setAtmOpen = ctx.set('atm');
  return (
    <>
      <AnimatePresence>
        {atmOpen && (
          <NightATM
            key="atm-modal"
            balance={character?.bank ?? 0}
            cash={character?.cash ?? 0}
            characterName={character?.name ?? 'Citizen'}
            citizenId={character?.citizenId ?? '000'}
            iban={character?.iban}
            pin={character?.pin || '1234'}
            onClose={() => setAtmOpen(false)}
            onPinChange={(newPin) => {
              updatePin(newPin);
              notify({
                title: 'NightATM',
                description: language === 'ar' ? `تم حفظ وتحديث الرقم السري للبطاقة بنجاح (${newPin})` : `Card PIN updated successfully (${newPin})`,
                type: 'success',
              });
            }}
            onTransaction={async (type, amount, targetId) => {
              if (type === 'withdraw') {
                const res = await withdrawMoney(amount);
                if (res.success) {
                  notify({
                    title: 'NightATM',
                    description: language === 'ar' ? `تم سحب $${amount.toLocaleString()} بنجاح` : `Withdrew $${amount.toLocaleString()} successfully`,
                    type: 'success',
                  });
                  dispatchPhoneNotification({
                    app: 'banking',
                    title: language === 'ar' ? 'سحب نقدي من الصراف' : 'ATM Cash Withdrawal',
                    subtitle: language === 'ar' ? `تم سحب $${amount.toLocaleString()} من بطاقة الصراف الآلي` : `Withdrew $${amount.toLocaleString()} from ATM card`,
                  });
                } else {
                  notify({
                    title: 'NightATM',
                    description: res.error || (language === 'ar' ? 'فشلت عملية السحب' : 'Withdrawal failed'),
                    type: 'error',
                  });
                }
              } else if (type === 'deposit') {
                const res = await depositMoney(amount);
                if (res.success) {
                  notify({
                    title: 'NightATM',
                    description: language === 'ar' ? `تم إيداع $${amount.toLocaleString()} بنجاح` : `Deposited $${amount.toLocaleString()} successfully`,
                    type: 'success',
                  });
                  dispatchPhoneNotification({
                    app: 'banking',
                    title: language === 'ar' ? 'إيداع صراف آلي' : 'ATM Bank Deposit',
                    subtitle: language === 'ar' ? `تم إيداع $${amount.toLocaleString()} في حسابك البنكي` : `Deposited $${amount.toLocaleString()} to your bank account`,
                  });
                } else {
                  notify({
                    title: 'NightATM',
                    description: res.error || (language === 'ar' ? 'فشلت عملية الإيداع' : 'Deposit failed'),
                    type: 'error',
                  });
                }
              } else if (type === 'transfer') {
                if (!targetId) {
                  notify({
                    title: 'NightATM',
                    description: language === 'ar' ? 'يرجى إدخال رقم آيبان أو هوية صحيحة للمستلم' : 'Please enter a valid recipient IBAN or Citizen ID',
                    type: 'error',
                  });
                  return;
                }
                const res = await transferMoney(amount, targetId);
                if (res.success) {
                  notify({
                    title: 'NightATM',
                    description: language === 'ar' ? `تم تحويل $${amount.toLocaleString()} إلى المواطن #${targetId} بنجاح` : `Transferred $${amount.toLocaleString()} to citizen #${targetId} successfully`,
                    type: 'success',
                  });
                  dispatchPhoneNotification({
                    app: 'banking',
                    title: language === 'ar' ? 'حوالة مصرفية صادرة' : 'Outgoing ATM Wire',
                    subtitle: language === 'ar' ? `تم تحويل $${amount.toLocaleString()} إلى الحساب #${targetId}` : `Transferred $${amount.toLocaleString()} to account #${targetId}`,
                  });
                } else {
                  notify({
                    title: 'NightATM',
                    description: res.error || (language === 'ar' ? 'فشلت عملية التحويل البنكي' : 'Wire transfer failed'),
                    type: 'error',
                  });
                }
              }
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}
