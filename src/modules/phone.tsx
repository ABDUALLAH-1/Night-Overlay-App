import { NightPhone } from '@/components/systems/NightPhone';
import { dispatchPhoneNotification } from '@/components/systems/DynamicIslandNotification';
import { soundManager } from '@/lib/soundManager';
import { permissionStore } from '@/lib/permissions';
import { heldPhones } from '@/lib/activePhone';
import { useEffect } from 'react';
import type { ModuleRendererProps } from './context';

/** Night Phone (vendored iframe app; unchanged). */
export function PhoneModule({ ctx }: ModuleRendererProps) {
  const { appState, t, notify, voice, game } = ctx;
  const { activeCharacter: character, withdrawMoney, depositMoney, transferMoney, payFine } = game;
  const phoneOpen = ctx.isOpen('phone');
  const setPhoneOpen = ctx.set('phone');
  // Given away or taken: the phone closes with the item.
  const lost = phoneOpen && heldPhones(character).length === 0;
  useEffect(() => {
    if (lost) setPhoneOpen(false);
  }, [lost, setPhoneOpen]);
  // Jail and the like: the role's deny, said out loud.
  const blocked = (key: string) => {
    if (!permissionStore.denies(key)) return false;
    notify({ title: 'Night Phone', description: t('ui.phone_module.blocked_by_role'), type: 'error' });
    return true;
  };
  return (
    <>
      {appState === 'IN_GAME' && (
        <NightPhone
          isOpen={phoneOpen}
          onClose={() => setPhoneOpen(false)}
          character={character}
          onStartCall={(number) => {
            if (blocked('phone.call')) return false;
            voice.startPhoneCall(number);
            return true;
          }}
          onEndCall={voice.endPhoneCall}
          onTransaction={async (type, amount, target) => {
            if (type === 'withdraw') {
              const res = await withdrawMoney(amount);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: t('ui.phone_module.withdrew_amount_from_bank', { amount: amount.toLocaleString() }),
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: t('ui.phone_module.cash_withdrawal'),
                  subtitle: t('ui.phone_module.withdrew_amount_from_account', { amount: amount.toLocaleString() }),
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || t('ui.phone_module.withdrawal_failed'),
                  type: 'error',
                });
                return { success: false, error: res.error };
              }
            } else if (type === 'deposit') {
              const res = await depositMoney(amount);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: t('ui.phone_module.deposited_amount_to_bank', { amount: amount.toLocaleString() }),
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: t('ui.phone_module.bank_deposit'),
                  subtitle: t('ui.phone_module.deposited_amount_to_bank_account', { amount: amount.toLocaleString() }),
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || t('ui.phone_module.deposit_failed'),
                  type: 'error',
                });
                return { success: false, error: res.error };
              }
            } else if (type === 'transfer' && target) {
              const res = await transferMoney(amount, target);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: t('ui.phone_module.transferred_amount_to_citizen_target', { amount: amount.toLocaleString(), target }),
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: t('ui.phone_module.outgoing_wire_transfer'),
                  subtitle: t('ui.phone_module.transferred_amount_to_citizen_target', { amount: amount.toLocaleString(), target }),
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || t('ui.phone_module.transfer_failed'),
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
                title: t('ui.phone_module.citation_paid'),
                description: t('ui.phone_module.successfully_paid_citation_reason_for', { reason: res.fine.reason, amount: res.fine.amount.toLocaleString() }),
                type: 'success',
              });
              dispatchPhoneNotification({
                app: 'banking',
                title: t('ui.phone_module.invoice_paid'),
                subtitle: t('ui.phone_module.deducted_amount_for_citation_payment', { amount: res.fine.amount.toLocaleString() }),
              });
              return { success: true };
            } else {
              notify({
                title: t('ui.phone_module.payment_failed'),
                description: res.error || t('ui.phone_module.could_not_pay_citation'),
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
